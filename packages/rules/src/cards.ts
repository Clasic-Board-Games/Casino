import type { Rng } from './common.js';

export type Suit = 'S' | 'H' | 'D' | 'C';
/** rank 1 = ace ... 11 jack, 12 queen, 13 king */
export interface Card { r: number; s: Suit }
export const SUITS: Suit[] = ['S', 'H', 'D', 'C'];
export const SUIT_SYMBOL: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
export const isRed = (c: Card) => c.s === 'H' || c.s === 'D';
export const rankLabel = (r: number) => ({ 1: 'A', 11: 'J', 12: 'Q', 13: 'K' } as Record<number, string>)[r] ?? String(r);
export const cardLabel = (c: Card) => rankLabel(c.r) + SUIT_SYMBOL[c.s];

export function freshDeck(decks = 1): Card[] {
  const out: Card[] = [];
  for (let d = 0; d < decks; d++) for (const s of SUITS) for (let r = 1; r <= 13; r++) out.push({ r, s });
  return out;
}

export function shuffle<T>(a: T[], r: Rng): T[] {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** A shoe of several decks with a cut card: `penetration` is how much is dealt before a reshuffle. */
export class Shoe {
  cards: Card[] = [];
  cutAt = 0;
  size = 0;
  constructor(public decks: number, private r: Rng, public reshufflePct = 0.25) { this.reshuffle(); }
  reshuffle() {
    this.cards = shuffle(freshDeck(this.decks), this.r);
    this.size = this.cards.length;
    this.cutAt = Math.floor(this.size * this.reshufflePct);
  }
  draw(): Card {
    if (!this.cards.length) this.reshuffle();
    return this.cards.pop()!;
  }
  /** The cut card came out: shuffle before the next round. */
  get needsShuffle() { return this.cards.length <= this.cutAt; }
  burn(n: number) { for (let i = 0; i < n && this.cards.length; i++) this.cards.pop(); }
}
