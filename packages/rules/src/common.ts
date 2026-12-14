/** Paper Moon Casino: shared table rules. Play money only: chips are never sold, bought or cashed out. */

export type GameId = 'domeroll' | 'rollhouse' | 'velvet-nine' | 'velvet-ace' | 'showdown' | 'tidewheel';
export const GAMES: GameId[] = ['domeroll', 'rollhouse', 'velvet-nine', 'velvet-ace', 'showdown', 'tidewheel'];

export interface GameInfo {
  id: GameId; name: string; kind: 'dice' | 'baccarat' | 'blackjack' | 'holdem' | 'roulette';
  blurb: string; seats: number; accent: string; dealer: string;
}

export const GAME_INFO: Record<GameId, GameInfo> = {
  domeroll: { id: 'domeroll', name: 'Domeroll', kind: 'dice', blurb: 'Glass-dome dice, every seat bets the same roll. Classic or Crapless, with the Climb.', seats: 8, accent: '#4fe0ff', dealer: 'Luna' },
  rollhouse: { id: 'rollhouse', name: 'Rollhouse', kind: 'dice', blurb: 'Live-style craps with a shooter. Classic or Crapless, Buy and Lay, and the Climb side bet.', seats: 8, accent: '#f2c14e', dealer: 'Stick' },
  'velvet-nine': { id: 'velvet-nine', name: 'Velvet Nine', kind: 'baccarat', blurb: 'Baccarat: Player, Banker or Tie, no commission. The biggest bettor squeezes the cards.', seats: 7, accent: '#e7c56b', dealer: 'Remy' },
  'velvet-ace': { id: 'velvet-ace', name: 'Velvet Ace', kind: 'blackjack', blurb: 'Blackjack: beat the dealer to 21. Split, double, surrender, Twins and Flash side bets.', seats: 7, accent: '#e3b04b', dealer: 'Celeste' },
  showdown: { id: 'showdown', name: "Showdown Hold'em", kind: 'holdem', blurb: "Hold'em against the house. Ante and Blind, Trips on every table, raise 4x before the flop.", seats: 6, accent: '#e0b04f', dealer: 'Vance' },
  tidewheel: { id: 'tidewheel', name: 'Tidewheel', kind: 'roulette', blurb: 'Roulette under the moon. Single zero with La Partage, or double zero. Every inside and outside bet.', seats: 7, accent: '#ffc94a', dealer: 'Marisol' },
};

/** Low, Mid and High rooms: table limits keep a big bank from taking over a family table. */
export type Tier = 'low' | 'mid' | 'high' | 'roller';
export const TIERS: Tier[] = ['low', 'mid', 'high', 'roller'];
export interface Limits { min: number; max: number; side: number; label: string }
export const LIMITS: Record<Tier, Limits> = {
  low: { min: 5, max: 500, side: 100, label: 'Low' },
  mid: { min: 25, max: 2500, side: 500, label: 'Mid' },
  high: { min: 100, max: 10000, side: 1000, label: 'High' },
  roller: { min: 1000, max: 100000, side: 10000, label: 'High Roller' },
};
export const tierLabel = (t: Tier) => `${LIMITS[t].label} ${fmt(LIMITS[t].min)} to ${fmt(LIMITS[t].max)}`;

/** The casino chip palette: 5 red, 10 blue, 25 green, 50 orange, 100 black, 500 purple, 1K yellow, 5K brown,
 *  10K teal, 100K pink. */
export const CHIPS = [
  { v: 5, color: '#c8102e', ink: '#c8102e' },
  { v: 10, color: '#1f5fd1', ink: '#1f5fd1' },
  { v: 25, color: '#178a43', ink: '#178a43' },
  { v: 50, color: '#ef7d1a', ink: '#b35500' },
  { v: 100, color: '#1b1d22', ink: '#1b1d22' },
  { v: 500, color: '#6a3fc8', ink: '#6a3fc8' },
  { v: 1000, color: '#f2c230', ink: '#7a5a00' },
  { v: 5000, color: '#7b4a26', ink: '#7b4a26' },
  { v: 10000, color: '#22a8b8', ink: '#0d6e7a' },
  { v: 100000, color: '#e0559b', ink: '#a8246a' },
] as const;
/** The chips a room's rack offers: from about half the minimum up to the table maximum. */
export const rackChips = (min: number, max: number) => CHIPS.map(c => c.v as number).filter(v => v * 2.5 >= min && v <= max);
export const CHIP_VALUES = CHIPS.map(c => c.v);

/** Break an amount into chips, biggest first (what a stack on the felt looks like). */
export function chipStack(amount: number, maxChips = 12): number[] {
  const out: number[] = [];
  let a = Math.floor(amount);
  for (let i = CHIPS.length - 1; i >= 0 && out.length < maxChips; i--) {
    while (a >= CHIPS[i].v && out.length < maxChips) { out.push(CHIPS[i].v); a -= CHIPS[i].v; }
  }
  if (!out.length && amount > 0) out.push(5);
  return out;
}

export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
export const shortAmt = (n: number) => (n >= 1000 ? `${Math.round(n / 100) / 10}K` : String(Math.round(n)));

/** Seat colours: other players' chips carry their colour and initials. */
export const SEAT_COLORS = ['#ff8a65', '#4fc3f7', '#c792ea', '#e7c56b', '#7fe0a4', '#f78fb3', '#9fa8ff', '#ffb74d'];
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';

/** Small seeded random number generator (mulberry32), so tests and replays are repeatable. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export type Rng = () => number;
export const die = (r: Rng) => 1 + Math.floor(r() * 6);

/** Round down to the table's smallest chip (5). */
export const toChip = (n: number) => Math.max(0, Math.floor(n / 5) * 5);
