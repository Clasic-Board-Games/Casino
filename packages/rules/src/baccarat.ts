// Velvet Nine: Punto Banco baccarat, no commission (Banker pays 1 to 1, a winning Banker 6 pays half).
// 8 decks, burn by the first card's value, cut card near the end, the exact third-card tableau.
// Side bets: Tie 8 to 1, Player pair 11 to 1, Banker pair 11 to 1.
import { LIMITS, type Tier } from './common.js';
import { shuffle, freshDeck, type Card } from './cards.js';
import type { Rng } from './common.js';

export type BacSpot = 'P' | 'B' | 'T' | 'PP' | 'BP';
export const BAC_SPOTS: BacSpot[] = ['P', 'B', 'T', 'PP', 'BP'];
export const BAC_LABEL: Record<BacSpot, string> = { P: 'Player', B: 'Banker', T: 'Tie', PP: 'Player pair', BP: 'Banker pair' };
export type BacBets = Partial<Record<BacSpot, number>>;

export const pointValue = (c: Card) => (c.r >= 10 ? 0 : c.r);
export const handTotal = (h: Card[]) => h.reduce((t, c) => t + pointValue(c), 0) % 10;

/** Does the Banker draw a third card? p3 = the Player's third card, or null if the Player stood. */
export function bankerDraws(bt: number, p3: Card | null): boolean {
  if (p3 == null) return bt <= 5;
  const v = pointValue(p3);
  if (bt <= 2) return true;
  if (bt === 3) return v !== 8;
  if (bt === 4) return v >= 2 && v <= 7;
  if (bt === 5) return v >= 4 && v <= 7;
  if (bt === 6) return v === 6 || v === 7;
  return false;
}

export interface BacRound {
  P: Card[]; B: Card[]; pt: number; bt: number; natural: boolean;
  w: 'P' | 'B' | 'T'; pp: boolean; bp: boolean;
  /** Order the cards were dealt: side and index, for the deal animation. */
  order: { side: 'P' | 'B'; i: number }[];
}

export function playRound(draw: () => Card): BacRound {
  const P = [draw()]; const B = [draw()]; P.push(draw()); B.push(draw());
  const order: BacRound['order'] = [{ side: 'P', i: 0 }, { side: 'B', i: 0 }, { side: 'P', i: 1 }, { side: 'B', i: 1 }];
  let pt = handTotal(P); let bt = handTotal(B);
  const natural = pt >= 8 || bt >= 8;
  let p3: Card | null = null;
  if (!natural) {
    if (pt <= 5) { p3 = draw(); P.push(p3); order.push({ side: 'P', i: 2 }); }
    if (bankerDraws(bt, p3)) { B.push(draw()); order.push({ side: 'B', i: 2 }); }
  }
  pt = handTotal(P); bt = handTotal(B);
  return { P, B, pt, bt, natural, w: pt > bt ? 'P' : bt > pt ? 'B' : 'T', pp: P[0].r === P[1].r, bp: B[0].r === B[1].r, order };
}

/** Chips back to the player for one spot (stake + winnings); 0 means the bet lost. */
export function bacPayout(spot: BacSpot, amt: number, r: BacRound): number {
  if (!amt) return 0;
  switch (spot) {
    case 'P': return r.w === 'P' ? amt * 2 : r.w === 'T' ? amt : 0;
    case 'B': return r.w === 'T' ? amt : r.w !== 'B' ? 0 : r.bt === 6 ? Math.floor(amt * 1.5) : amt * 2;
    case 'T': return r.w === 'T' ? amt * 9 : 0;
    case 'PP': return r.pp ? amt * 12 : 0;
    case 'BP': return r.bp ? amt * 12 : 0;
  }
}

export function bacCannotBet(bets: BacBets, spot: BacSpot, add: number, tier: Tier): string | null {
  const lim = LIMITS[tier];
  if (!BAC_SPOTS.includes(spot)) return 'Not a bet on this table.';
  if (add <= 0) return 'Pick a chip first.';
  const after = (bets[spot] ?? 0) + add;
  const max = spot === 'P' || spot === 'B' ? lim.max : lim.side;
  if (after > max) return `Table limit on ${BAC_LABEL[spot]} is ${max.toLocaleString('en-US')}.`;
  return null;
}

export function bacBelowMinimum(bets: BacBets, tier: Tier): BacSpot[] {
  return (['P', 'B'] as const).filter(k => (bets[k] ?? 0) > 0 && (bets[k] ?? 0) < LIMITS[tier].min);
}

/** The shoe: 8 decks, the first card is burned and decides how many more to burn; cut card 14-19 from the end. */
export class BacShoe {
  cards: Card[] = [];
  cut = 0;
  burned = 0;
  burnCard: Card | null = null;
  constructor(private r: Rng) { this.reshuffle(); }
  reshuffle() {
    this.cards = shuffle(freshDeck(8), this.r);
    this.burnCard = this.cards.pop()!;
    const n = pointValue(this.burnCard) || 10;
    this.cards.splice(this.cards.length - n, n);
    this.burned = n + 1;
    this.cut = 14 + Math.floor(this.r() * 6);
  }
  draw = (): Card => { if (!this.cards.length) this.reshuffle(); return this.cards.pop()!; };
  get lastHand() { return this.cards.length <= this.cut; }
}

export interface RoadEntry { w: 'P' | 'B' | 'T'; pp: boolean; bp: boolean; pt: number; bt: number }

/** Big road columns: a new column each time the winner changes; ties mark the last entry. */
export function bigRoad(hist: RoadEntry[]): { w: 'P' | 'B'; ties: number; pp: boolean; bp: boolean; x: number; y: number }[] {
  const seq: { w: 'P' | 'B'; ties: number; pp: boolean; bp: boolean; newCol: boolean }[] = [];
  let last: string | null = null; let lead = 0;
  for (const h of hist) {
    if (h.w === 'T') { if (seq.length) seq[seq.length - 1].ties++; else lead++; continue; }
    seq.push({ w: h.w, ties: lead, pp: h.pp, bp: h.bp, newCol: h.w !== last });
    lead = 0; last = h.w;
  }
  return place(seq);
}

/** Lay entries on a 6-row grid; a run longer than 6 bends right (the dragon tail). */
export function place<T extends { newCol: boolean }>(seq: T[]): (Omit<T, 'newCol'> & { x: number; y: number })[] {
  const occ = new Set<string>(); const out: (Omit<T, 'newCol'> & { x: number; y: number })[] = [];
  let startX = -1; let x = 0; let y = 0;
  for (const e of seq) {
    if (e.newCol || startX < 0) { startX++; x = startX; y = 0; while (occ.has(`${x},${y}`)) x++; }
    else if (y < 5 && !occ.has(`${x},${y + 1}`)) y++;
    else x++;
    occ.add(`${x},${y}`);
    const { newCol: _n, ...rest } = e;
    out.push({ ...(rest as Omit<T, 'newCol'>), x, y });
  }
  return out;
}

/** Derived roads (Big eye boy, Small road, Cockroach pig): red when the pattern repeats, blue when it breaks. */
export function derivedRoad(hist: RoadEntry[], k: 1 | 2 | 3): { red: boolean; x: number; y: number }[] {
  const cols: number[] = [];
  let last: string | null = null;
  const marks: { red: boolean; newCol: boolean }[] = [];
  let lastMark: boolean | null = null;
  for (const h of hist) {
    if (h.w === 'T') continue;
    if (h.w !== last) { cols.push(1); last = h.w; } else cols[cols.length - 1]++;
    const c = cols.length - 1; const row = cols[c];
    if (c < k || (c === k && row < 2)) continue;
    let red: boolean;
    if (row === 1) red = cols[c - 1] === cols[c - 1 - k];
    else { const prevLen = cols[c - k]; red = row <= prevLen || row > prevLen + 1; }
    marks.push({ red, newCol: red !== lastMark });
    lastMark = red;
  }
  return place(marks);
}

/** Bots bet Banker or Player, following the last winner most of the time, with an occasional side bet. */
export function bacBotBets(hist: RoadEntry[], tier: Tier, bank: number, rnd: () => number): BacBets {
  const unit = LIMITS[tier].min * [1, 1, 2, 4][Math.floor(rnd() * 4)];
  if (bank < unit) return {};
  const last = ([...hist].reverse().find(h => h.w !== 'T')?.w ?? 'B') as 'P' | 'B';
  const side: 'P' | 'B' = rnd() < 0.65 ? last : last === 'P' ? 'B' : 'P';
  const b: BacBets = { [side]: unit };
  if (rnd() < 0.12 && bank > unit + 5) b.T = 5;
  if (rnd() < 0.1 && bank > unit + 10) b[side === 'P' ? 'PP' : 'BP'] = 5;
  return b;
}
