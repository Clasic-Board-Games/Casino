// Showdown Hold'em: hold'em against the house. Ante and an equal Blind, optional Trips.
// Before the flop: check or Play 4x or 3x the Ante. After the flop: Play 2x or check. After the river:
// Play 1x or fold. Dealer qualifies with a pair or better, otherwise the Ante pushes.
// Blind pays only on a win: royal 500, straight flush 50, quads 10, full house 3, flush 3 to 2, straight 1, else push.
// Trips pays on your final hand whatever the dealer has: 50 / 40 / 30 / 8 / 7 / 4 / 3. Ties push everything but Trips.
import { LIMITS, type Tier } from './common.js';
import type { Card } from './cards.js';

export const CATEGORY = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush', 'Royal flush'] as const;
export interface HandRank { cat: number; ranks: number[]; name: string; best: Card[] }

const hv = (c: Card) => (c.r === 1 ? 14 : c.r);

function rank5(cs: Card[]): { cat: number; ranks: number[] } {
  const v = cs.map(hv).sort((a, b) => b - a);
  const flush = cs.every(c => c.s === cs[0].s);
  const uniq = [...new Set(v)];
  let straightHigh = 0;
  if (uniq.length === 5) {
    if (v[0] - v[4] === 4) straightHigh = v[0];
    else if (v[0] === 14 && v[1] === 5) straightHigh = 5;
  }
  const counts = new Map<number, number>();
  for (const x of v) counts.set(x, (counts.get(x) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const byGroup = groups.map(g => g[0]);
  if (straightHigh && flush) return { cat: straightHigh === 14 ? 9 : 8, ranks: [straightHigh] };
  if (groups[0][1] === 4) return { cat: 7, ranks: byGroup };
  if (groups[0][1] === 3 && groups[1][1] === 2) return { cat: 6, ranks: byGroup };
  if (flush) return { cat: 5, ranks: v };
  if (straightHigh) return { cat: 4, ranks: [straightHigh] };
  if (groups[0][1] === 3) return { cat: 3, ranks: byGroup };
  if (groups[0][1] === 2 && groups[1][1] === 2) return { cat: 2, ranks: byGroup };
  if (groups[0][1] === 2) return { cat: 1, ranks: byGroup };
  return { cat: 0, ranks: v };
}

export function compareRank(a: { cat: number; ranks: number[] }, b: { cat: number; ranks: number[] }): number {
  if (a.cat !== b.cat) return a.cat - b.cat;
  for (let i = 0; i < Math.max(a.ranks.length, b.ranks.length); i++) {
    const d = (a.ranks[i] ?? 0) - (b.ranks[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Best five-card hand from five to seven cards. */
export function bestHand(cards: Card[]): HandRank {
  let best: { cat: number; ranks: number[] } | null = null; let bestCards: Card[] = [];
  const n = cards.length;
  const idx = [0, 1, 2, 3, 4];
  const rec = (start: number, pick: Card[]) => {
    if (pick.length === 5) { const r = rank5(pick); if (!best || compareRank(r, best) > 0) { best = r; bestCards = pick.slice(); } return; }
    for (let i = start; i < n; i++) { pick.push(cards[i]); rec(i + 1, pick); pick.pop(); }
  };
  void idx;
  rec(0, []);
  const b = best as unknown as { cat: number; ranks: number[] };
  return { ...b, name: CATEGORY[b.cat], best: bestCards };
}

export const BLIND_PAYS: Record<number, [number, number]> = { 9: [500, 1], 8: [50, 1], 7: [10, 1], 6: [3, 1], 5: [3, 2], 4: [1, 1] };
export const TRIPS_PAYS: Record<number, number> = { 9: 50, 8: 40, 7: 30, 6: 8, 5: 7, 4: 4, 3: 3 };

export interface HoldemBets { ante: number; blind: number; trips: number; play: number }
export type Street = 'pre' | 'flop' | 'river';
export type HoldemAction = 'check' | 'play4' | 'play3' | 'play2' | 'play1' | 'fold';

export function legalHoldem(street: Street): HoldemAction[] {
  if (street === 'pre') return ['check', 'play3', 'play4'];
  if (street === 'flop') return ['check', 'play2'];
  return ['fold', 'play1'];
}
export const playMultiple = (a: HoldemAction) => ({ play4: 4, play3: 3, play2: 2, play1: 1 } as Record<string, number>)[a] ?? 0;

export interface HoldemSettle {
  player: HandRank; dealer: HandRank; qualifies: boolean;
  outcome: 'win' | 'lose' | 'push' | 'fold';
  /** chips back per spot (stake + winnings), 0 = lost */
  back: { ante: number; blind: number; trips: number; play: number };
  lines: string[];
}

export function settleHoldem(hole: Card[], dealerHole: Card[], board: Card[], b: HoldemBets, folded: boolean): HoldemSettle {
  const player = bestHand([...hole, ...board]);
  const dealer = bestHand([...dealerHole, ...board]);
  const qualifies = dealer.cat >= 1;
  const back = { ante: 0, blind: 0, trips: 0, play: 0 };
  const lines: string[] = [];
  if (b.trips) {
    const m = TRIPS_PAYS[player.cat] ?? 0;
    back.trips = m ? b.trips * (m + 1) : 0;
    lines.push(m ? `Trips: ${player.name} pays ${m} to 1` : 'Trips lost');
  }
  if (folded) return { player, dealer, qualifies, outcome: 'fold', back, lines: ['You folded: Ante and Blind lost', ...lines] };
  const cmp = compareRank(player, dealer);
  let outcome: HoldemSettle['outcome'];
  if (cmp > 0) {
    outcome = 'win';
    back.play = b.play * 2;
    back.ante = qualifies ? b.ante * 2 : b.ante;
    const bp = BLIND_PAYS[player.cat];
    back.blind = bp ? b.blind + Math.floor((b.blind * bp[0]) / bp[1]) : b.blind;
    lines.unshift(`You win with ${player.name}${qualifies ? '' : '. Dealer does not qualify, Ante pushes'}`, bp ? `Blind pays ${bp[0]} to ${bp[1]}` : 'Blind pushes');
  } else if (cmp < 0) {
    outcome = 'lose';
    back.ante = qualifies ? 0 : b.ante;
    lines.unshift(`Dealer wins with ${dealer.name}${qualifies ? '' : '. Dealer does not qualify, Ante pushes'}`);
  } else {
    outcome = 'push';
    back.ante = b.ante; back.blind = b.blind; back.play = b.play;
    lines.unshift(`Tie with ${player.name}: Ante, Blind and Play push`);
  }
  return { player, dealer, qualifies, outcome, back, lines };
}

export type HoldemSpot = 'ante' | 'trips';
export function holdemCannotBet(cur: { ante: number; trips: number }, spot: HoldemSpot, add: number, tier: Tier): string | null {
  const lim = LIMITS[tier];
  if (add <= 0) return 'Pick a chip first.';
  const after = cur[spot] + add;
  // Ante and Blind both go out, and a 4x Play bet can follow: the Ante limit keeps the whole bet inside the table max.
  const max = spot === 'ante' ? Math.floor(lim.max / 5 / 5) * 5 || lim.min : lim.side;
  if (after > max) return `Table limit there is ${max.toLocaleString('en-US')}.`;
  return null;
}

/**
 * Suggested play, a simple, near-optimal guide:
 * pre-flop raise 4x with any ace, any pair 3s or better, K5s+/K-T+, Q6s+/Q8+, J8s+/JT; flop raise with two pair or better,
 * or a hidden pair (not a pair of 2s), or four to a flush with a 10+ in hand; river play with any pair using a hole card
 * or with fewer than 21 dealer outs (approximated as: your best high card beats the board's top two).
 */
export function suggestHoldem(street: Street, hole: Card[], board: Card[]): HoldemAction {
  const [a, b] = hole.map(hv).sort((x, y) => y - x);
  const suited = hole[0].s === hole[1].s;
  if (street === 'pre') {
    if (a === b && a >= 3) return 'play4';
    if (a === 14) return 'play4';
    if (a === 13 && (b >= 10 || (suited && b >= 5))) return 'play4';
    if (a === 12 && (b >= 8 || (suited && b >= 6))) return 'play4';
    if (a === 11 && (b >= 10 || (suited && b >= 8))) return 'play4';
    return 'check';
  }
  const all = [...hole, ...board];
  const r = bestHand(all);
  const boardOnly = board.length >= 5 ? bestHand(board) : null;
  const holeVals = hole.map(hv);
  const pairWithHole = board.some(c => holeVals.includes(hv(c))) || a === b;
  if (street === 'flop') {
    if (r.cat >= 2) return 'play2';
    if (pairWithHole && !(a === b && a === 2) && r.cat >= 1) return 'play2';
    const suits = new Map<string, number>(); for (const c of all) suits.set(c.s, (suits.get(c.s) ?? 0) + 1);
    const fs = [...suits.entries()].find(([, n]) => n >= 4)?.[0];
    if (fs && hole.some(c => c.s === fs && hv(c) >= 10)) return 'play2';
    return 'check';
  }
  if (boardOnly && compareRank(r, boardOnly) > 0 && r.cat >= 1) return 'play1';
  const top = board.map(hv).sort((x, y) => y - x);
  if (a > top[1] && a >= 12) return 'play1';
  return 'fold';
}
