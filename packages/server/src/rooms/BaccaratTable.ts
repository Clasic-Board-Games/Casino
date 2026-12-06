// Velvet Nine: Punto Banco, no commission. The biggest bettor on each side squeezes that side's cards.
import type { Client } from '@colyseus/core';
import { baccarat, type Card, type GameId, type TableView } from '@paper-moon/rules';
import { CasinoTable, sleep, type CreateOptions, type Seat } from './CasinoTable.js';
import { config } from '../config.js';

const SQUEEZE_MS = 6000;

export class BaccaratTable extends CasinoTable {
  game: GameId = 'velvet-nine';
  shoe = new baccarat.BacShoe(this.r);
  hand: baccarat.BacRound | null = null;
  shown = 0;
  squeezer: { P: number | null; B: number | null } = { P: null, B: null };
  hist: baccarat.RoadEntry[] = [];
  private squeezed = new Set<'P' | 'B'>();
  wantBots = 3;

  protected configure(o: CreateOptions) {
    this.betSeconds = [10, 15, 20].includes(Number(o.betSeconds)) ? Number(o.betSeconds) : 20;
    this.wantBots = Math.max(0, Math.min(6, Math.round(Number(o.bots ?? 3))));
  }
  protected cannotBet(s: Seat, spot: string, amount: number) { return baccarat.bacCannotBet(s.bets, spot as baccarat.BacSpot, amount, this.tier); }
  protected lockReason() { return null; }
  protected minimumSpots() { return ['P', 'B']; }
  protected botBets(s: Seat) { return baccarat.bacBotBets(this.hist, this.tier, s.botBank, this.r) as Record<string, number>; }
  protected onBettingOpens() {
    super.onBettingOpens();
    this.hand = null; this.shown = 0; this.squeezer = { P: null, B: null };
    if (this.shoe.lastHand) this.sub = 'Last hand of this shoe';
  }
  protected onGameMessage(_c: Client, s: Seat | null, type: string, m: any) {
    if (type === 'squeeze' && s && (m?.side === 'P' || m?.side === 'B') && this.squeezer[m.side as 'P' | 'B'] === s.seat) this.squeezed.add(m.side);
  }

  private biggest(side: 'P' | 'B'): number | null {
    let best: Seat | null = null;
    for (const s of this.seats) if (s && (s.bets[side] ?? 0) > (best?.bets[side] ?? 0)) best = s;
    return best ? best.seat : null;
  }

  protected async playRound() {
    if (this.shoe.lastHand) { this.shoe.reshuffle(); this.hist = []; this.system('New shoe.'); }
    this.phase = 'dealing';
    this.squeezer = { P: this.biggest('P'), B: this.biggest('B') };
    const h = baccarat.playRound(this.shoe.draw);
    this.hand = h; this.shown = 0;
    this.message = 'Cards out'; this.sub = '';
    this.changed();
    // First four face down, then each side is squeezed open (a person squeezing gets a few seconds; bots are quick).
    for (let i = 0; i < 4; i++) { await sleep(450); this.shown = 0; this.changed(); }
    this.squeezed.clear();
    for (const side of ['P', 'B'] as const) {
      const sq = this.squeezer[side] != null ? this.seats[this.squeezer[side]!] : null;
      this.message = sq ? `${sq.name} squeezes the ${side === 'P' ? 'Player' : 'Banker'} cards` : `Dealer turns the ${side === 'P' ? 'Player' : 'Banker'} cards`;
      this.sub = side === 'P' ? 'shown:P' : 'shown:B';
      this.changed();
      const until = Date.now() + (sq && !sq.bot ? SQUEEZE_MS : 1600) * config.pace;
      while (Date.now() < until && !this.squeezed.has(side)) await sleep(100);
      this.shown = side === 'P' ? 1 : 2;
      this.changed();
      await sleep(700);
    }
    // Third cards.
    if (h.P.length === 3 || h.B.length === 3) { this.shown = 3; this.message = 'Third card'; this.changed(); await sleep(1300); }
    this.shown = 4;
    const name = { P: 'Player', B: 'Banker', T: 'Tie' }[h.w];
    this.message = h.w === 'T' ? `Tie, ${h.pt} all` : `${name} wins ${Math.max(h.pt, h.bt)} to ${Math.min(h.pt, h.bt)}`;
    this.sub = [h.natural ? 'Natural' : '', h.pp ? 'Player pair' : '', h.bp ? 'Banker pair' : ''].filter(Boolean).join(' · ');
    this.hist.push({ w: h.w, pp: h.pp, bp: h.bp, pt: h.pt, bt: h.bt });
    if (this.hist.length > 80) this.hist.shift();
    const rows = [];
    for (const s of this.seats) {
      if (!s) continue;
      const feltBefore = this.feltOf(s);
      if (!feltBefore) continue;
      let back = 0; const res: Record<string, number> = {};
      for (const k of Object.keys(s.bets) as baccarat.BacSpot[]) { const p = baccarat.bacPayout(k, s.bets[k], h); back += p; res[k] = p - s.bets[k]; }
      s.bets = {};
      rows.push({ seat: s, feltBefore, back, results: res, note: `${this.tableName} · ${this.message}` });
    }
    await this.settleRound(rows);
  }

  protected gameView(): Partial<TableView> {
    const h = this.hand;
    // Cards are only revealed as they are turned: shown 0 none, 1 Player, 2 both, 3 third cards, 4 all.
    const hide = (cs: Card[], side: 'P' | 'B') => cs.map((c, i) => {
      const open = this.shown >= 4 || (i < 2 && (this.shown >= (side === 'P' ? 1 : 2))) || (i === 2 && this.shown >= 3);
      return open ? c : { r: 0, s: 'S' as const };
    });
    return {
      bac: {
        P: h ? hide(h.P, 'P') : [], B: h ? hide(h.B, 'B') : [],
        pt: h && this.shown >= 1 ? baccarat.handTotal(this.shown >= 3 ? h.P : h.P.slice(0, 2)) : null,
        bt: h && this.shown >= 2 ? baccarat.handTotal(this.shown >= 3 ? h.B : h.B.slice(0, 2)) : null,
        w: h && this.shown >= 4 ? h.w : null, shown: this.shown, squeezer: this.squeezer, hist: this.hist, lastHand: this.shoe.lastHand,
      },
    };
  }
}
