// Tidewheel roulette: the single-zero wheel (37 pockets, La Partage on by default) and the double-zero wheel
// (38 pockets). Every inside and outside bet, real payouts, bot bets and the table limits.
// Pockets are numbers; 37 stands for "00" on the double-zero wheel.
import { LIMITS, type Tier } from './common.js';

export type Wheel = 'euro' | 'amer';
export type Bets = Record<string, number>;
export const DOUBLE_ZERO = 37;

/** Pocket order clockwise from the top, as on a real wheel. */
export const ORDER: Record<Wheel, number[]> = {
  euro: [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26],
  amer: [0, 28, 9, 26, 30, 11, 7, 20, 32, 17, 5, 22, 34, 15, 3, 24, 36, 13, 1, 37, 27, 10, 25, 29, 12, 8, 19, 31, 18, 6, 21, 33, 16, 4, 23, 35, 14, 2],
};
export const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export const isZero = (n: number) => n === 0 || n === DOUBLE_ZERO;
export const label = (n: number) => (n === DOUBLE_ZERO ? '00' : String(n));
export const color = (n: number): 'red' | 'black' | 'green' => (isZero(n) ? 'green' : REDS.has(n) ? 'red' : 'black');
export const colorName = (n: number) => ({ red: 'Red', black: 'Black', green: 'Green' })[color(n)];

export type Kind = 'num' | 'zero' | 'split' | 'zsplit' | 'corner' | 'street' | 'six' | 'col' | 'dozen' | 'even';
/** One betting spot. a = row along the layout (0..11, -1 = zero box), b = column (0..2); halves sit on lines. */
export interface Spot { key: string; nums: number[]; pay: number; kind: Kind; a: number; b: number; label: string; name: string }

const OUTSIDE = new Set<Kind>(['col', 'dozen', 'even']);
export const isOutside = (s: Spot) => OUTSIDE.has(s.kind);

function build(wheel: Wheel): Spot[] {
  const L: Spot[] = [];
  const add = (key: string, nums: number[], pay: number, kind: Kind, a: number, b: number, lbl = '', name = '') => L.push({ key, nums, pay, kind, a, b, label: lbl, name: name || lbl });
  const N = (a: number, b: number) => a * 3 + b + 1;
  for (let a = 0; a < 12; a++) for (let b = 0; b < 3; b++) add(`n${N(a, b)}`, [N(a, b)], 35, 'num', a, b, String(N(a, b)), `${N(a, b)} straight up`);
  if (wheel === 'euro') add('n0', [0], 35, 'zero', -1, 1, '0', '0 straight up');
  else { add('n0', [0], 35, 'zero', -1, 0.25, '0', '0 straight up'); add('n00', [DOUBLE_ZERO], 35, 'zero', -1, 1.75, '00', '00 straight up'); }
  for (let a = 0; a < 12; a++) for (let b = 0; b < 3; b++) {
    const n = N(a, b);
    if (b < 2) add(`s${n}-${n + 1}`, [n, n + 1], 17, 'split', a, b + 0.5, '', `Split ${n}/${n + 1}`);
    if (a < 11) add(`s${n}-${n + 3}`, [n, n + 3], 17, 'split', a + 0.5, b, '', `Split ${n}/${n + 3}`);
    if (a < 11 && b < 2) add(`c${n}`, [n, n + 1, n + 3, n + 4], 8, 'corner', a + 0.5, b + 0.5, '', `Corner ${n}-${n + 4}`);
  }
  for (let a = 0; a < 12; a++) {
    add(`t${a}`, [N(a, 0), N(a, 1), N(a, 2)], 11, 'street', a, -0.5, '', `Street ${N(a, 0)}-${N(a, 2)}`);
    if (a < 11) add(`x${a}`, [0, 1, 2, 3, 4, 5].map(i => N(a, 0) + i), 5, 'six', a + 0.5, -0.5, '', `Six line ${N(a, 0)}-${N(a, 0) + 5}`);
  }
  if (wheel === 'euro') {
    add('s0-1', [0, 1], 17, 'split', -0.5, 0, '', 'Split 0/1');
    add('s0-2', [0, 2], 17, 'split', -0.5, 1, '', 'Split 0/2');
    add('s0-3', [0, 3], 17, 'split', -0.5, 2, '', 'Split 0/3');
    add('b012', [0, 1, 2], 11, 'corner', -0.5, 0.5, '', 'Trio 0-1-2');
    add('b023', [0, 2, 3], 11, 'corner', -0.5, 1.5, '', 'Trio 0-2-3');
    add('f4', [0, 1, 2, 3], 8, 'corner', -0.5, -0.5, '', 'First four');
  } else {
    add('s0-1', [0, 1], 17, 'split', -0.5, 0, '', 'Split 0/1');
    add('s00-3', [DOUBLE_ZERO, 3], 17, 'split', -0.5, 2, '', 'Split 00/3');
    add('s0-00', [0, DOUBLE_ZERO], 17, 'zsplit', -1, 1, '', 'Split 0/00');
    add('b012', [0, 1, 2], 11, 'corner', -0.5, 0.5, '', 'Basket 0-1-2');
    add('b0002', [0, DOUBLE_ZERO, 2], 11, 'corner', -0.5, 1, '', 'Basket 0-00-2');
    add('b0023', [DOUBLE_ZERO, 2, 3], 11, 'corner', -0.5, 1.5, '', 'Basket 00-2-3');
    add('tl', [0, DOUBLE_ZERO, 1, 2, 3], 6, 'corner', -0.5, -0.5, '', 'Top line');
  }
  for (let b = 0; b < 3; b++) add(`col${b}`, Array.from({ length: 12 }, (_, a) => N(a, b)), 2, 'col', 12, b, '2 to 1', `${['1st', '2nd', '3rd'][b]} column`);
  for (let k = 0; k < 3; k++) add(`d${k}`, Array.from({ length: 12 }, (_, i) => k * 12 + i + 1), 2, 'dozen', k, 0, ['1st 12', '2nd 12', '3rd 12'][k]);
  const all = Array.from({ length: 36 }, (_, i) => i + 1);
  ([['lo', '1 to 18', all.filter(n => n <= 18)], ['ev', 'Even', all.filter(n => n % 2 === 0)], ['rd', 'Red', all.filter(n => REDS.has(n))],
    ['bk', 'Black', all.filter(n => !REDS.has(n))], ['od', 'Odd', all.filter(n => n % 2 === 1)], ['hi', '19 to 36', all.filter(n => n > 18)]] as const)
    .forEach(([k, l, ns], i) => add(k, [...ns], 1, 'even', i, 0, l));
  return L;
}

const CACHE: Record<Wheel, { list: Spot[]; map: Map<string, Spot> }> = {
  euro: (() => { const list = build('euro'); return { list, map: new Map(list.map(s => [s.key, s])) }; })(),
  amer: (() => { const list = build('amer'); return { list, map: new Map(list.map(s => [s.key, s])) }; })(),
};
export const spots = (w: Wheel) => CACHE[w].list;
export const spot = (w: Wheel, key: string) => CACHE[w].map.get(key) ?? null;
/** A spot's name on either wheel (for chat, seat cards and the winnings list). */
export const betName = (key: string) => (CACHE.amer.map.get(key) ?? CACHE.euro.map.get(key))?.name ?? key;

/** Can this spot take `add` more chips? */
export function cannotBet(w: Wheel, bets: Bets, key: string, add: number, tier: Tier): string | null {
  const s = spot(w, key);
  if (!s) return 'That is not a spot on this wheel.';
  if (add <= 0) return 'Pick a chip first.';
  const max = LIMITS[tier].max;
  if ((bets[key] ?? 0) + add > max) return `Table limit on one spot is ${max.toLocaleString('en-US')}.`;
  return null;
}

/** Outside bets (columns, dozens, even money) must each reach the table minimum; inside chips can be any size. */
export const belowMinimum = (w: Wheel, bets: Bets) => Object.keys(bets).filter(k => { const s = spot(w, k); return !!s && isOutside(s); });

export function spin(w: Wheel, rnd: () => number) { const o = ORDER[w]; return o[Math.floor(rnd() * o.length) % o.length]; }

export interface Win { key: string; name: string; bet: number; pay: string; win: number; partage?: boolean }
export interface Settled { back: number; staked: number; net: number; results: Record<string, number>; wins: Win[] }

/** Pay every bet for one spin. La Partage (single zero only): even-money bets get half back on 0. */
export function settle(w: Wheel, partage: boolean, bets: Bets, pocket: number): Settled {
  let back = 0, staked = 0;
  const results: Record<string, number> = {};
  const wins: Win[] = [];
  for (const [k, amt] of Object.entries(bets)) {
    const s = spot(w, k);
    if (!s || amt <= 0) continue;
    staked += amt;
    if (s.nums.includes(pocket)) {
      back += amt * (s.pay + 1); results[k] = amt * s.pay;
      wins.push({ key: k, name: s.name, bet: amt, pay: `${s.pay} to 1`, win: amt * s.pay });
    } else if (partage && w === 'euro' && pocket === 0 && s.kind === 'even') {
      const half = Math.floor(amt / 2);
      back += half; results[k] = half - amt;
      wins.push({ key: k, name: `${s.name} (half back on 0)`, bet: amt, pay: 'La Partage', win: half, partage: true });
    } else results[k] = -amt;
  }
  return { back, staked, net: back - staked, results, wins };
}

/** Words for the result: "17 Red · Odd · 1 to 18 · 2nd 12 · 2nd column". */
export function describe(n: number) {
  if (isZero(n)) return `${label(n)} Green`;
  return [`${n} ${colorName(n)}`, n % 2 ? 'Odd' : 'Even', n <= 18 ? '1 to 18' : '19 to 36', `${['1st', '2nd', '3rd'][Math.floor((n - 1) / 12)]} 12`, `${['1st', '2nd', '3rd'][(n - 1) % 3]} column`].join(' · ');
}

/** What a bot bets: a few favourite spots per style, in table chips. */
export function botBets(w: Wheel, tier: Tier, bank: number, rnd: () => number, style: 'right' | 'dark' | 'wild' = 'right'): Bets {
  const lim = LIMITS[tier];
  const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length) % a.length];
  const unit = lim.min * pick([1, 1, 2, 4]);
  const out: Bets = {};
  const put = (k: string, amt: number) => { if (spot(w, k) && amt <= bank) { out[k] = (out[k] ?? 0) + amt; bank -= amt; } };
  if (style === 'right') { put(pick(['rd', 'bk', 'ev', 'od', 'lo', 'hi']), unit * 2); if (rnd() < 0.6) put(pick(['d0', 'd1', 'd2', 'col0', 'col1', 'col2']), unit); }
  else if (style === 'dark') { put(`n${1 + Math.floor(rnd() * 36)}`, lim.min); put(`n${pick([7, 17, 23, 32])}`, lim.min); if (rnd() < 0.5) put(pick(['n0', 'c13', 'c25', 's8-11']), lim.min); }
  else { put(pick(['c13', 'c25', 'x5', 't6', 's17-20', 'c1']), lim.min * 2); put(pick(['rd', 'bk', 'd1']), unit); if (rnd() < 0.4) put(`n${pick([0, 17, 26, 32])}`, lim.min); }
  return out;
}
