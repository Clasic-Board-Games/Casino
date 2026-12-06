// Velvet Ace blackjack: up to 7 seats, dealer bot, Twins and Flash side bets, insurance, split, double,
// late surrender. New players sit between rounds; a full table can watch and join the queue.
import type { Client } from '@colyseus/core';
import { blackjack, Shoe, type Card, type GameId, type TableView } from '@paper-moon/rules';
import { bank } from '../bank.js';
import { CasinoTable, sleep, type CreateOptions, type Seat } from './CasinoTable.js';
import { config } from '../config.js';

const DECISION_MS = 30_000;
const INSURANCE_MS = 10_000;

export class BlackjackTable extends CasinoTable {
  game: GameId = 'velvet-ace';
  rules: blackjack.BjRules = { ...blackjack.BJ_RULES };
  shoe!: Shoe;
  dealer: Card[] = [];
  holeOpen = false;
  hands = new Map<number, blackjack.BjHand[]>();
  side = new Map<number, { twins: number; flash: number; msg: string }>();
  insured = new Map<number, number>();
  turn: { seat: number; hand: number } | null = null;
  insurancePhase = false;
  queue: { id: string; name: string }[] = [];
  private pending: { seat: number; action?: blackjack.BjAction; insurance?: boolean } | null = null;
  private insuranceAnswers = new Map<number, boolean>();
  wantBots = 2;

  protected configure(o: CreateOptions) {
    this.rules = { decks: [1, 2, 6, 8].includes(Number(o.decks)) ? Number(o.decks) : 6, h17: !!o.h17, bjPays: o.bjPays === '6:5' ? '6:5' : '3:2', surrender: o.surrender !== false };
    this.shoe = new Shoe(this.rules.decks, this.r, 0.25);
    this.betSeconds = [10, 15, 20].includes(Number(o.betSeconds)) ? Number(o.betSeconds) : 15;
  }
  protected cannotBet(s: Seat, spot: string, amount: number) {
    if (!['main', 'twins', 'flash'].includes(spot)) return 'Not a bet on this table.';
    return blackjack.bjCannotBet({ main: s.bets.main ?? 0, twins: s.bets.twins ?? 0, flash: s.bets.flash ?? 0 }, spot as blackjack.BjSpot, amount, this.tier);
  }
  protected lockReason() { return null; }
  protected minimumSpots() { return ['main']; }
  protected botBets(s: Seat) {
    const unit = this.limits.min * [1, 1, 2, 3][Math.floor(this.r() * 4)];
    const b: Record<string, number> = { main: unit };
    if (this.r() < 0.2) b.twins = 5;
    if (this.r() < 0.15) b.flash = 5;
    void s;
    return b;
  }
  protected onBettingOpens() {
    super.onBettingOpens();
    this.dealer = []; this.holeOpen = false; this.hands.clear(); this.side.clear(); this.insured.clear(); this.turn = null;
    if (this.shoe.needsShuffle) { this.shoe.reshuffle(); this.system('Fresh shoe shuffled.'); }
    this.seatQueue();
  }
  /** Seat people from the queue when a seat is free. */
  private seatQueue() {
    while (this.queue.length && this.seats.some(s => !s || (s.bot && !Object.keys(s.bets).length))) {
      const q = this.queue.shift()!;
      const c = this.clients.find(x => this.watchers.get(x.sessionId)?.id === q.id);
      if (c) void this.trySit(c, this.watchers.get(c.sessionId)!).then(() => this.changed()).catch(() => {});
    }
  }

  protected onGameMessage(c: Client, s: Seat | null, type: string, m: any) {
    if (type === 'queue') {
      const p = this.watchers.get(c.sessionId);
      if (p && !this.queue.some(q => q.id === p.id)) { this.queue.push({ id: p.id, name: p.name }); this.changed(); }
      return;
    }
    if (!s) return;
    if (type === 'act' && this.pending && this.pending.seat === s.seat && typeof m?.action === 'string') this.pending.action = m.action;
    if (type === 'insurance' && this.insurancePhase) { this.insuranceAnswers.set(s.seat, !!m?.take); this.changed(); }
  }

  /** Chips each seat put on the felt this round: opening bets plus insurance, doubles and splits. */
  private staked = new Map<number, number>();
  private extra(s: Seat, amount: number): boolean {
    const ok = s.bot ? s.botBank >= amount : bank.stake(s.id!, amount);
    if (!ok) return false;
    if (s.bot) s.botBank -= amount;
    this.staked.set(s.seat, (this.staked.get(s.seat) ?? 0) + amount);
    return true;
  }

  protected async playRound() {
    this.phase = 'dealing';
    const draw = () => this.shoe.draw();
    const players = this.seats.filter((s): s is Seat => !!s && (s.bets.main ?? 0) > 0);
    this.staked = new Map(players.map(s => [s.seat, this.feltOf(s)]));
    // Side bets with no main bet go back.
    for (const s of this.seats) if (s && !(s.bets.main > 0) && this.feltOf(s)) { const a = this.feltOf(s); s.bets = {}; if (s.bot) s.botBank += a; else bank.unstake(s.id!, a); }
    const backs = new Map<number, number>();
    const res = new Map<number, Record<string, number>>();
    for (const s of players) { this.hands.set(s.seat, [blackjack.newHand(s.bets.main)]); backs.set(s.seat, 0); res.set(s.seat, {}); }
    this.message = 'Dealing'; this.sub = '';
    for (let round = 0; round < 2; round++) {
      for (const s of players) { this.hands.get(s.seat)![0].cards.push(draw()); this.changed(); await sleep(260); }
      this.dealer.push(draw()); this.changed(); await sleep(300);
    }
    const up = this.dealer[0];
    // Twins and Flash settle right after the deal.
    for (const s of players) {
      const h = this.hands.get(s.seat)![0];
      const msgs: string[] = []; const r = res.get(s.seat)!;
      if (s.bets.twins) { const t = blackjack.twins(h.cards[0], h.cards[1]); const back = t.m ? s.bets.twins * (t.m + 1) : 0; backs.set(s.seat, backs.get(s.seat)! + back); r.twins = back - s.bets.twins; msgs.push(t.m ? `${t.name} +${(s.bets.twins * t.m).toLocaleString('en-US')}` : 'Twins lost'); delete s.bets.twins; }
      if (s.bets.flash) { const f = blackjack.flash(h.cards[0], h.cards[1], up); const back = f.m ? s.bets.flash * (f.m + 1) : 0; backs.set(s.seat, backs.get(s.seat)! + back); r.flash = back - s.bets.flash; msgs.push(f.m ? `${f.name} +${(s.bets.flash * f.m).toLocaleString('en-US')}` : 'Flash lost'); delete s.bets.flash; }
      if (msgs.length) this.side.set(s.seat, { twins: 0, flash: 0, msg: msgs.join(' · ') });
    }
    this.phase = 'playing';
    // Insurance when the dealer shows an ace.
    if (up.r === 1) {
      this.insurancePhase = true; this.insuranceAnswers.clear();
      this.message = 'Insurance?'; this.sub = 'Dealer shows an ace. Insurance costs half your bet and pays 2 to 1.';
      this.changed();
      const until = Date.now() + INSURANCE_MS * config.pace;
      const asked = players.filter(s => !s.bot && s.connected);
      while (Date.now() < until && asked.some(s => !this.insuranceAnswers.has(s.seat))) await sleep(150);
      for (const s of asked) {
        if (!this.insuranceAnswers.get(s.seat)) continue;
        const cost = Math.floor((s.bets.main ?? 0) / 2);
        if (cost > 0 && this.extra(s, cost)) { this.insured.set(s.seat, cost); s.bets.insurance = cost; }
      }
      this.insurancePhase = false;
    }
    const dealerBj = blackjack.total(this.dealer).t === 21;
    if (up.r === 1 || blackjack.cardValue(up) === 10) {
      this.message = 'Dealer checks for blackjack'; this.changed(); await sleep(900);
    }
    if (dealerBj) {
      this.holeOpen = true; this.message = 'Dealer has blackjack'; this.changed(); await sleep(1200);
    } else {
      if (this.insured.size) { for (const s of players) if (s.bets.insurance) { res.get(s.seat)!.insurance = -s.bets.insurance; delete s.bets.insurance; } }
      // Players act, seat by seat.
      for (const s of players) {
        let hs = this.hands.get(s.seat)!;
        for (let i = 0; i < hs.length; i++) {
          while (!hs[i].done) {
            if (blackjack.isBlackjack(hs[i])) { hs[i].done = true; break; }
            this.turn = { seat: s.seat, hand: i };
            const legal = blackjack.legalActions(this.rules, hs[i], hs.length, this.bankOf(s));
            this.message = `${s.name}${hs.length > 1 ? ` · hand ${i + 1}` : ''}`;
            this.sub = `${blackjack.total(hs[i].cards).t}${blackjack.total(hs[i].cards).soft ? ' soft' : ''} against the dealer's ${up.r === 1 ? 'ace' : blackjack.cardValue(up)}`;
            let a: blackjack.BjAction;
            if (s.bot || s.leaving || !s.connected) {
              this.changed(); await sleep(s.bot ? 900 : 300);
              a = blackjack.basicStrategy(hs[i], up, legal);
            } else {
              this.pending = { seat: s.seat };
              this.deadline = Date.now() + DECISION_MS * config.pace;
              this.changed();
              while (!this.pending.action && Date.now() < this.deadline && s.connected) await sleep(100);
              a = (this.pending.action as blackjack.BjAction) ?? 'stand';
              this.pending = null; this.deadline = null;
              if (!legal.includes(a)) a = legal.includes('stand') ? 'stand' : legal[0];
            }
            if (a === 'double' || a === 'split') { if (!this.extra(s, hs[i].bet)) a = 'hit'; else s.bets.main = (s.bets.main ?? 0) + hs[i].bet; }
            hs = blackjack.act(this.rules, hs, i, a, draw);
            this.hands.set(s.seat, hs);
            this.changed();
            await sleep(450);
          }
        }
      }
      this.turn = null;
      this.holeOpen = true; this.message = 'Dealer turns the hole card'; this.changed(); await sleep(900);
      const live = players.some(s => this.hands.get(s.seat)!.some(h => !h.surrendered && blackjack.total(h.cards).t <= 21 && !blackjack.isBlackjack(h)));
      if (live) {
        const final = blackjack.dealerPlay(this.rules, this.dealer, draw);
        while (this.dealer.length < final.length) { this.dealer.push(final[this.dealer.length]); this.changed(); await sleep(650); }
      }
    }
    // Settle.
    const dt = blackjack.total(this.dealer).t;
    this.message = dealerBj ? 'Dealer blackjack' : dt > 21 ? `Dealer busts with ${dt}` : `Dealer has ${dt}`;
    this.sub = '';
    const rows = [];
    for (const s of players) {
      let back = backs.get(s.seat)!;
      const r = res.get(s.seat)!;
      let main = 0;
      for (const h of this.hands.get(s.seat)!) {
        const x = blackjack.settleHand(this.rules, h, this.dealer);
        h.res = x.res; back += x.back; main += x.back - h.bet;
      }
      r.main = main;
      if (dealerBj && s.bets.insurance) { back += s.bets.insurance * 3; r.insurance = s.bets.insurance * 2; }
      else if (s.bets.insurance) r.insurance = -s.bets.insurance;
      s.bets = {};
      rows.push({ seat: s, feltBefore: this.staked.get(s.seat)!, back, results: r, note: `${this.tableName} · ${this.message}` });
    }
    this.changed();
    await this.settleRound(rows);
    for (const s of players) if (s.bot && s.lastNet && this.r() < 0.25) this.botSay(s, s.lastNet > 0 ? 'Nice!' : 'Bad beat.');
  }

  protected gameView(you: number | null): Partial<TableView> {
    const hands: Record<number, any[]> = {};
    for (const [k, hs] of this.hands) hands[k] = hs.map(h => ({ cards: h.cards, bet: h.bet, doubled: h.doubled, done: h.done, res: h.res, total: blackjack.total(h.cards).t, soft: blackjack.total(h.cards).soft }));
    const dealer = this.holeOpen ? this.dealer : this.dealer.map((c, i) => (i === 1 ? { r: 0, s: 'S' as const } : c));
    let hint: string | null = null;
    if (you != null && this.turn?.seat === you) {
      const s = this.seats[you]!; const hs = this.hands.get(you)!; const h = hs[this.turn.hand];
      hint = blackjack.basicStrategy(h, this.dealer[0], blackjack.legalActions(this.rules, h, hs.length, this.bankOf(s)));
    }
    const side: Record<number, any> = {}; for (const [k, v] of this.side) side[k] = v;
    const insured: Record<number, number> = {}; for (const [k, v] of this.insured) insured[k] = v;
    return {
      bj: {
        dealer, dealerHole: !this.holeOpen && this.dealer.length > 1, dealerTotal: this.holeOpen ? blackjack.total(this.dealer).t : this.dealer.length ? blackjack.total([this.dealer[0]]).t : null,
        hands, side, turn: this.turn, insurance: this.insurancePhase, insured, hint, rules: this.rules,
        queue: this.queue.map(q => q.name), shoeLeft: this.shoe.cards.length,
      },
    };
  }
}
