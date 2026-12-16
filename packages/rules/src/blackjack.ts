// Velvet Ace blackjack. 6 decks (reshuffle at 25% left), dealer peeks, stands on soft 17 (hit soft 17 is a
// table option), blackjack 3 to 2 (6 to 5 option), double on any two cards and after splits, split to 4 hands,
// split aces get one card, late surrender, insurance 2 to 1.
// Side bets: Twins (pairs: mixed 6, coloured 12, perfect 25) and Flash (your two cards plus the dealer's
// upcard: flush 5, straight 10, three of a kind 30, straight flush 40, suited trips 100).
import { LIMITS, type Tier } from './common.js';
import { isRed, type Card } from './cards.js';

export interface BjRules { decks: number; h17: boolean; bjPays: '3:2' | '6:5'; surrender: boolean }
export const BJ_RULES: BjRules = { decks: 6, h17: false, bjPays: '3:2', surrender: true };

export interface BjHand { cards: Card[]; bet: number; doubled: boolean; done: boolean; fromSplit: boolean; splitAces: boolean; surrendered: boolean; res?: BjOutcome }
export type BjOutcome = 'blackjack' | 'win' | 'push' | 'lose' | 'bust' | 'surrender';
export type BjAction = 'hit' | 'stand' | 'double' | 'split' | 'surrender';

export const cardValue = (c: Card) => (c.r === 1 ? 11 : Math.min(10, c.r));
/** Hand total and whether it is soft (an ace still counted as 11). */
export function total(cards: Card[]): { t: number; soft: boolean } {
  let t = 0; let aces = 0;
  for (const c of cards) { t += cardValue(c); if (c.r === 1) aces++; }
  while (t > 21 && aces) { t -= 10; aces--; }
  return { t, soft: aces > 0 };
}
export const isBlackjack = (h: Pick<BjHand, 'cards' | 'fromSplit'>) => !h.fromSplit && h.cards.length === 2 && total(h.cards).t === 21;
export const isPair = (h: BjHand) => h.cards.length === 2 && cardValue(h.cards[0]) === cardValue(h.cards[1]);

export function newHand(bet: number): BjHand {
  return { cards: [], bet, doubled: false, done: false, fromSplit: false, splitAces: false, surrendered: false };
}

/** Which actions this hand can take now. `hands` is how many hands the seat has; `bank` the chips it can still add. */
export function legalActions(r: BjRules, h: BjHand, hands: number, bank: number): BjAction[] {
  if (h.done) return [];
  const out: BjAction[] = ['hit', 'stand'];
  const two = h.cards.length === 2;
  if (two && bank >= h.bet) out.push('double');
  if (two && isPair(h) && hands < 4 && bank >= h.bet) out.push('split');
  if (two && hands === 1 && !h.fromSplit && r.surrender) out.push('surrender');
  return out;
}

/** Apply one player action. `draw` deals the next card. Returns the new hands for the seat. */
export function act(r: BjRules, hands: BjHand[], idx: number, a: BjAction, draw: () => Card): BjHand[] {
  const hs = hands.map(h => ({ ...h, cards: h.cards.slice() }));
  const h = hs[idx];
  switch (a) {
    case 'hit':
      h.cards.push(draw());
      if (total(h.cards).t >= 21) { h.done = true; if (total(h.cards).t > 21) h.res = 'bust'; }
      break;
    case 'stand': h.done = true; break;
    case 'double':
      h.bet *= 2; h.doubled = true; h.cards.push(draw()); h.done = true;
      if (total(h.cards).t > 21) h.res = 'bust';
      break;
    case 'surrender': h.surrendered = true; h.done = true; h.res = 'surrender'; break;
    case 'split': {
      const aces = h.cards[0].r === 1;
      const a2: BjHand = { ...newHand(h.bet), cards: [h.cards[1]], fromSplit: true, splitAces: aces };
      h.cards = [h.cards[0]]; h.fromSplit = true; h.splitAces = aces;
      h.cards.push(draw()); a2.cards.push(draw());
      // Split aces get one card each and are done.
      if (aces) { h.done = true; a2.done = true; }
      else { if (total(h.cards).t === 21) h.done = true; if (total(a2.cards).t === 21) a2.done = true; }
      hs.splice(idx + 1, 0, a2);
      break;
    }
  }
  return hs;
}

/** Dealer draws to 17 (hits soft 17 when the table says so). */
export function dealerPlay(r: BjRules, cards: Card[], draw: () => Card): Card[] {
  const c = cards.slice();
  for (;;) {
    const { t, soft } = total(c);
    if (t < 17 || (t === 17 && soft && r.h17)) c.push(draw()); else break;
  }
  return c;
}

/** Settle one hand against the dealer: outcome and chips back (stake + winnings). */
export function settleHand(r: BjRules, h: BjHand, dealer: Card[]): { res: BjOutcome; back: number } {
  if (h.surrendered) return { res: 'surrender', back: Math.floor(h.bet / 2) };
  const p = total(h.cards).t;
  if (p > 21) return { res: 'bust', back: 0 };
  const dBj = dealer.length === 2 && total(dealer).t === 21;
  if (isBlackjack(h)) return dBj ? { res: 'push', back: h.bet } : { res: 'blackjack', back: h.bet + Math.floor(h.bet * (r.bjPays === '3:2' ? 1.5 : 1.2)) };
  if (dBj) return { res: 'lose', back: 0 };
  const d = total(dealer).t;
  if (d > 21 || p > d) return { res: 'win', back: h.bet * 2 };
  if (p === d) return { res: 'push', back: h.bet };
  return { res: 'lose', back: 0 };
}

/** Twins: your first two cards are a pair. Returns pays-to-1 (0 = lost) and the name. */
export function twins(a: Card, b: Card): { m: number; name: string } {
  if (a.r !== b.r) return { m: 0, name: 'Twins lost' };
  if (a.s === b.s) return { m: 25, name: 'Perfect twins' };
  if (isRed(a) === isRed(b)) return { m: 12, name: 'Coloured twins' };
  return { m: 6, name: 'Mixed twins' };
}

/** Flash: a three-card poker hand from your two cards and the dealer's upcard. */
export function flash(a: Card, b: Card, up: Card): { m: number; name: string } {
  const cs = [a, b, up];
  const ord = (r: number) => (r === 1 ? 14 : r);
  const v = cs.map(c => ord(c.r)).sort((p, q) => p - q);
  const fl = cs.every(c => c.s === cs[0].s);
  const trips = v[0] === v[2];
  const str = (v[1] === v[0] + 1 && v[2] === v[1] + 1) || (v[0] === 2 && v[1] === 3 && v[2] === 14);
  if (trips && fl) return { m: 100, name: 'Suited trips' };
  if (str && fl) return { m: 40, name: 'Straight flush' };
  if (trips) return { m: 30, name: 'Three of a kind' };
  if (str) return { m: 10, name: 'Straight' };
  if (fl) return { m: 5, name: 'Flush' };
  return { m: 0, name: 'Flash lost' };
}

export type BjSpot = 'main' | 'twins' | 'flash';
export function bjCannotBet(cur: { main: number; twins: number; flash: number }, spot: BjSpot, add: number, tier: Tier): string | null {
  const lim = LIMITS[tier];
  if (add <= 0) return 'Pick a chip first.';
  const after = cur[spot] + add;
  const max = spot === 'main' ? lim.max : lim.side;
  if (after > max) return `Table limit there is ${max.toLocaleString('en-US')}.`;
  return null;
}

/**
 * Basic strategy for multi-deck, dealer stands on soft 17, double after split, late surrender.
 * Returns the best action among those legal. Used for the gold hint glow and for seats that are away.
 */
export function basicStrategy(h: BjHand, up: Card, legal: BjAction[]): BjAction {
  const d = up.r === 1 ? 11 : Math.min(10, up.r);
  const can = (a: BjAction) => legal.includes(a);
  const { t, soft } = total(h.cards);
  if (can('split') && isPair(h)) {
    const p = cardValue(h.cards[0]);
    const split =
      p === 11 || p === 8 ||
      (p === 9 && ![7, 10, 11].includes(d)) ||
      (p === 7 && d <= 7) || (p === 6 && d <= 6) ||
      (p === 4 && (d === 5 || d === 6)) || ((p === 2 || p === 3) && d <= 7);
    if (split) return 'split';
  }
  if (can('surrender') && !soft) {
    if ((t === 16 && d >= 9) || (t === 15 && d === 10)) return 'surrender';
  }
  if (soft) {
    if (t >= 20) return 'stand';
    if (t === 19) return d === 6 && can('double') ? 'double' : 'stand';
    if (t === 18) { if (d >= 2 && d <= 6) return can('double') ? 'double' : 'stand'; return d <= 8 ? 'stand' : 'hit'; }
    if (t === 17) return d >= 3 && d <= 6 && can('double') ? 'double' : 'hit';
    if (t === 15 || t === 16) return d >= 4 && d <= 6 && can('double') ? 'double' : 'hit';
    if (t === 13 || t === 14) return d >= 5 && d <= 6 && can('double') ? 'double' : 'hit';
    return 'hit';
  }
  if (t >= 17) return 'stand';
  if (t >= 13) return d <= 6 ? 'stand' : 'hit';
  if (t === 12) return d >= 4 && d <= 6 ? 'stand' : 'hit';
  if (t === 11) return can('double') ? 'double' : 'hit';
  if (t === 10) return d <= 9 && can('double') ? 'double' : 'hit';
  if (t === 9) return d >= 3 && d <= 6 && can('double') ? 'double' : 'hit';
  return 'hit';
}
