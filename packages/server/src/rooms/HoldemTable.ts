// Showdown Hold'em: everyone plays their own hand against the dealer. Ante = Blind, Trips on every table,
// Play 4x/3x before the flop, 2x after it, 1x or fold at the river. 40-second decisions. Bots sit in only
// when someone is playing alone; family tables are people only.
import type { Client } from '@colyseus/core';
import { holdem, Shoe, type Card, type GameId, type TableView } from '@paper-moon/rules';
import { bank } from '../bank.js';
import { CasinoTable, sleep, type CreateOptions, type Seat } from './CasinoTable.js';
import { config } from '../config.js';

const DECISION_MS = 40_000;
type Street = 'bet' | 'pre' | 'flop' | 'river' | 'show';

interface HSeat { hole: Card[]; folded: boolean; play: number; acted: boolean; decision?: holdem.HoldemAction; result?: { outcome: string; hand: string; net: number; lines: string[] } }

export class HoldemTable extends CasinoTable {
  game: GameId = 'showdown';
  shoe!: Shoe;
  street: Street = 'bet';
  board: Card[] = [];
  dealer: Card[] = [];
  showDealer = false;
  hs = new Map<number, HSeat>();
  private staked = new Map<number, number>();
  dealerHand: string | null = null;
  qualifies: boolean | null = null;
  wantBots = 2;

  protected configure(_o: CreateOptions) {
    this.shoe = new Shoe(1, this.r, 1);
    this.betSeconds = 20;
  }
  /** Bots only when one person plays alone. */
  protected botTarget() { return this.people().filter(s => !s.leaving).length <= 1 ? Math.min(this.wantBots, this.seatCount - this.people().length) : 0; }
  protected cannotBet(s: Seat, spot: string, amount: number) {
    if (spot !== 'ante' && spot !== 'trips') return 'Not a bet on this table.';
    const why = holdem.holdemCannotBet({ ante: s.bets.ante ?? 0, trips: s.bets.trips ?? 0 }, spot, amount, this.tier);
    if (why) return why;
    // The Blind matches the Ante when betting closes, so keep enough chips for it.
    if (spot === 'ante' && !s.bot && bank.available(s.id!) < amount * 2) return 'You need chips for the Blind too (it matches your Ante).';
    return null;
  }
  protected lockReason() { return null; }
  protected minimumSpots() { return ['ante']; }
  protected botBets(_s: Seat) {
    const b: Record<string, number> = { ante: this.limits.min * [1, 1, 2][Math.floor(this.r() * 3)] };
    if (this.r() < 0.6) b.trips = 5;
    return b;
  }
  protected onBettingOpens() {
    super.onBettingOpens();
    this.street = 'bet'; this.board = []; this.dealer = []; this.showDealer = false; this.hs.clear(); this.dealerHand = null; this.qualifies = null;
  }
  protected onGameMessage(_c: Client, s: Seat | null, type: string, m: any) {
    if (type !== 'decide' || !s) return;
    const h = this.hs.get(s.seat);
    if (!h || h.acted || h.folded || h.play || this.street === 'bet' || this.street === 'show') return;
    const a = String(m?.action) as holdem.HoldemAction;
    if (!holdem.legalHoldem(this.street).includes(a)) return;
    h.decision = a;
    this.changed();
  }
  private take(s: Seat, amount: number) {
    const ok = s.bot ? s.botBank >= amount : bank.stake(s.id!, amount);
    if (!ok) return false;
    if (s.bot) s.botBank -= amount;
    this.staked.set(s.seat, (this.staked.get(s.seat) ?? 0) + amount);
    return true;
  }

  protected async playRound() {
    const players = this.seats.filter((s): s is Seat => !!s && (s.bets.ante ?? 0) > 0);
    for (const s of this.seats) if (s && !(s.bets.ante > 0) && this.feltOf(s)) { const a = this.feltOf(s); s.bets = {}; if (s.bot) s.botBank += a; else bank.unstake(s.id!, a); }
    this.staked = new Map(players.map(s => [s.seat, this.feltOf(s)]));
    // Blind = Ante.
    for (const s of players) {
      if (this.take(s, s.bets.ante)) s.bets.blind = s.bets.ante;
      else { const a = this.feltOf(s); s.bets = {}; if (s.bot) s.botBank += a; else bank.unstake(s.id!, a); this.staked.delete(s.seat); this.toSeat(s, { text: 'Not enough chips for the Blind. Your bets came back.', error: true }); }
    }
    const inHand = players.filter(s => s.bets.ante);
    this.shoe.reshuffle();
    this.phase = 'dealing'; this.message = 'Dealing'; this.sub = '';
    for (const s of inHand) this.hs.set(s.seat, { hole: [], folded: false, play: 0, acted: false });
    for (let i = 0; i < 2; i++) {
      for (const s of inHand) { this.hs.get(s.seat)!.hole.push(this.shoe.draw()); this.changed(); await sleep(220); }
      this.dealer.push(this.shoe.draw()); this.changed(); await sleep(220);
    }
    this.phase = 'playing';
    await this.decide('pre', inHand);
    this.board.push(this.shoe.draw(), this.shoe.draw(), this.shoe.draw());
    this.message = 'The flop'; this.changed(); await sleep(1200);
    await this.decide('flop', inHand);
    this.board.push(this.shoe.draw()); this.message = 'The turn'; this.changed(); await sleep(800);
    this.board.push(this.shoe.draw()); this.message = 'The river'; this.changed(); await sleep(1000);
    await this.decide('river', inHand);
    // Showdown.
    this.street = 'show'; this.showDealer = true;
    const d = holdem.bestHand([...this.dealer, ...this.board]);
    this.dealerHand = d.name; this.qualifies = d.cat >= 1;
    this.message = `Dealer has ${d.name}`; this.sub = this.qualifies ? 'Dealer qualifies' : 'Dealer does not qualify: Antes push';
    this.changed(); await sleep(1300);
    const rows = [];
    for (const s of inHand) {
      const h = this.hs.get(s.seat)!;
      const x = holdem.settleHoldem(h.hole, this.dealer, this.board, { ante: s.bets.ante ?? 0, blind: s.bets.blind ?? 0, trips: s.bets.trips ?? 0, play: s.bets.play ?? 0 }, h.folded);
      const back = x.back.ante + x.back.blind + x.back.trips + x.back.play;
      const res: Record<string, number> = {};
      for (const k of ['ante', 'blind', 'trips', 'play'] as const) if (s.bets[k]) res[k] = x.back[k] - s.bets[k];
      const st = this.staked.get(s.seat)!;
      h.result = { outcome: x.outcome, hand: x.player.name, net: back - st, lines: x.lines };
      s.bets = {};
      rows.push({ seat: s, feltBefore: st, back, results: res, note: `${this.tableName} · ${x.outcome === 'fold' ? 'fold' : x.player.name}` });
    }
    this.changed();
    await this.settleRound(rows);
  }

  /** Everyone still deciding gets 40 seconds; bots and anyone away follow the suggested play. */
  private async decide(street: 'pre' | 'flop' | 'river', inHand: Seat[]) {
    this.street = street;
    const waiting = inHand.filter(s => { const h = this.hs.get(s.seat)!; return !h.folded && !h.play; });
    if (!waiting.length) return;
    for (const s of waiting) { const h = this.hs.get(s.seat)!; h.acted = false; h.decision = undefined; }
    this.message = street === 'pre' ? 'Check, or Play 3x or 4x' : street === 'flop' ? 'Check, or Play 2x' : 'Play 1x, or fold';
    this.deadline = Date.now() + DECISION_MS * config.pace;
    // Bots think for a moment.
    for (const s of waiting) if (s.bot || s.leaving || !s.connected) this.hs.get(s.seat)!.decision = holdem.suggestHoldem(street, this.hs.get(s.seat)!.hole, this.board);
    this.changed();
    while (Date.now() < this.deadline && waiting.some(s => !this.hs.get(s.seat)!.decision && s.connected && !s.leaving)) await sleep(150);
    this.deadline = null;
    for (const s of waiting) {
      const h = this.hs.get(s.seat)!;
      // Timed out: check, or fold at the river.
      const a = h.decision ?? (street === 'river' ? 'fold' : 'check');
      h.acted = true;
      if (a === 'fold') { h.folded = true; continue; }
      const m = holdem.playMultiple(a);
      if (m) {
        const amt = (s.bets.ante ?? 0) * m;
        if (this.take(s, amt)) { h.play = amt; s.bets.play = amt; }
        else if (street === 'river') h.folded = true;
      }
    }
    this.changed();
    await sleep(600);
  }

  protected gameView(you: number | null): Partial<TableView> {
    const seats: Record<number, any> = {};
    for (const [k, h] of this.hs) {
      const mine = k === you || this.street === 'show';
      seats[k] = { hole: mine ? h.hole : h.hole.map(() => ({ r: 0, s: 'S' })), folded: h.folded, acted: h.acted || !!h.decision, play: h.play, result: h.result };
    }
    let suggest: string | null = null;
    if (you != null && this.hs.has(you) && ['pre', 'flop', 'river'].includes(this.street)) {
      const h = this.hs.get(you)!;
      if (!h.folded && !h.play) suggest = holdem.suggestHoldem(this.street as 'pre', h.hole, this.board);
    }
    return { holdem: { street: this.street, board: this.board, dealer: this.showDealer ? this.dealer : this.dealer.length ? this.dealer.map(() => ({ r: 0, s: 'S' as const })) : null, dealerHand: this.dealerHand, qualifies: this.qualifies, seats, suggest } };
  }
}
