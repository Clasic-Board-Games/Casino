// Craps rules shared by Domeroll (glass-dome dice, everyone bets the same roll) and Rollhouse
// (live-style craps with a shooter). Classic or Crapless, plus the Climb side bet
// (Low Climb 2-6 pays 34 to 1, High Climb 8-12 pays 34 to 1, Full Climb all ten pays 175 to 1).
//
// Bets are a flat map of spot -> chips, so the table can draw a stack on every spot:
//   pass passOdds dp dpOdds come dc field big6 big8 any7 anyCraps p2 p3 p11 p12 horn ce small tall all
//   place<N> buy<N> lay<N> hard<N> comePt<N> comeOdds<N> dcPt<N> dcOdds<N>
import { LIMITS, type Tier } from './common.js';

export type Bets = Record<string, number>;
export type OddsMode = '345' | '2x' | '10x';

export interface CrapsRules {
  crapless: boolean;
  odds: OddsMode;
  /** Field pays this many to 1 on a 12 (2 always pays double). Domeroll 3, Rollhouse 2. */
  fieldTwelve: number;
  /** Buy and lay bets (5% commission on wins only), horn and C & E. Rollhouse only. */
  buyLay: boolean;
  /** Place and buy bets keep working on the come-out roll (Domeroll) or are off (Rollhouse). */
  placeWorksOnComeOut: boolean;
}

export const DOMEROLL_RULES: CrapsRules = { crapless: false, odds: '345', fieldTwelve: 3, buyLay: false, placeWorksOnComeOut: false };
export const ROLLHOUSE_RULES: CrapsRules = { crapless: false, odds: '345', fieldTwelve: 2, buyLay: true, placeWorksOnComeOut: false };

export interface CrapsState {
  point: number | null;
  /** Numbers rolled since the last 7, for the Climb. */
  climb: number[];
}

export const TRUE: Record<number, [number, number]> = { 2: [6, 1], 3: [3, 1], 4: [2, 1], 5: [3, 2], 6: [6, 5], 8: [6, 5], 9: [3, 2], 10: [2, 1], 11: [3, 1], 12: [6, 1] };
export const PLACE: Record<number, [number, number]> = { 2: [11, 2], 3: [11, 4], 4: [9, 5], 5: [7, 5], 6: [7, 6], 8: [7, 6], 9: [7, 5], 10: [9, 5], 11: [11, 4], 12: [11, 2] };
export const HARD: Record<number, number> = { 4: 7, 6: 9, 8: 9, 10: 7 };
export const HOPS: Record<string, [number, number]> = { p2: [2, 30], p3: [3, 15], p11: [11, 15], p12: [12, 30] };
export const CLIMB: Record<'small' | 'tall' | 'all', { nums: number[]; pays: number; label: string }> = {
  small: { nums: [2, 3, 4, 5, 6], pays: 34, label: 'Low Climb' },
  tall: { nums: [8, 9, 10, 11, 12], pays: 34, label: 'High Climb' },
  all: { nums: [2, 3, 4, 5, 6, 8, 9, 10, 11, 12], pays: 175, label: 'Full Climb' },
};
export const pay = (a: number, r: [number, number]) => Math.floor((a * r[0]) / r[1]);
const vig = (w: number) => w - Math.floor(w * 0.05);

/** Point numbers: classic 4 5 6 8 9 10; crapless adds 2 3 11 12. */
export const pointNumbers = (r: CrapsRules) => (r.crapless ? [2, 3, 4, 5, 6, 8, 9, 10, 11, 12] : [4, 5, 6, 8, 9, 10]);

/** Most odds you can take behind a flat bet on that number. 3-4-5x: 4/10 3x, 5/9 4x, 6/8 5x (other crapless numbers 3x). */
export function oddsMultiple(r: CrapsRules, n: number) {
  if (r.odds === '2x') return 2;
  if (r.odds === '10x') return 10;
  return n === 6 || n === 8 ? 5 : n === 5 || n === 9 ? 4 : 3;
}

export function label(spot: string): string {
  const n = /\d+$/.exec(spot)?.[0] ?? '';
  const base = spot.replace(/\d+$/, '');
  const names: Record<string, string> = {
    pass: 'Pass line', passOdds: 'Pass odds', dp: "Don't pass", dpOdds: 'Lay odds', come: 'Come', dc: "Don't come", field: 'Field',
    big: 'Big', any7: 'Any 7', anyCraps: 'Any craps', p: 'Hop', horn: 'Horn', ce: 'C & E', small: 'Low Climb', tall: 'High Climb', all: 'Full Climb',
    place: 'Place', buy: 'Buy', lay: 'Lay', hard: 'Hard', comePt: 'Come', comeOdds: 'Come odds', dcPt: "Don't come", dcOdds: "Don't come odds",
  };
  return `${names[base] ?? base}${n ? ' ' + n : ''}`;
}

const ONE_ROLL = new Set(['field', 'any7', 'anyCraps', 'p2', 'p3', 'p11', 'p12', 'horn', 'ce']);
const SIDE = new Set([...ONE_ROLL, 'small', 'tall', 'all', 'hard4', 'hard6', 'hard8', 'hard10']);

export const total = (b: Bets) => Object.values(b).reduce((s, v) => s + (v || 0), 0);

/** Why a spot can't take more chips right now, or null when it can. */
export function cannotBet(r: CrapsRules, st: CrapsState, bets: Bets, spot: string, add: number, tier: Tier): string | null {
  const lim = LIMITS[tier];
  const now = bets[spot] ?? 0;
  const after = now + add;
  const n = Number(/\d+$/.exec(spot)?.[0] ?? 0);
  const base = spot.replace(/\d+$/, '');
  const pts = pointNumbers(r);
  if (add <= 0) return 'Pick a chip first.';
  if (r.crapless && ['dp', 'dpOdds', 'dc', 'dcOdds', 'dcPt', 'lay'].includes(base)) return "Crapless tables have no don't bets.";
  if (!r.buyLay && ['buy', 'lay', 'horn', 'ce'].includes(base)) return 'That bet is on the Rollhouse table.';
  const max = SIDE.has(spot) ? lim.side : lim.max;
  if (after > max) return `Table limit on that spot is ${max.toLocaleString('en-US')}.`;
  switch (base) {
    case 'pass': case 'dp':
      if (st.point != null) return base === 'pass' ? 'Pass bets go down on the come-out roll. Try Come.' : "Don't pass goes down on the come-out roll. Try Don't come.";
      break;
    case 'come': case 'dc':
      if (st.point == null) return base === 'come' ? 'Come bets open once a point is on. Bet the Pass line now.' : "Don't come opens once a point is on.";
      break;
    case 'passOdds':
      if (st.point == null || !bets.pass) return 'Odds open once a point is on and you have a Pass line bet.';
      if (after > bets.pass * oddsMultiple(r, st.point)) return `Odds are up to ${oddsMultiple(r, st.point)}x your Pass line bet.`;
      return null;
    case 'dpOdds':
      if (st.point == null || !bets.dp) return "Lay odds open once a point is on and you have a Don't pass bet.";
      if (after > layMax(r, st.point, bets.dp)) return `Lay odds are up to ${layMax(r, st.point, bets.dp).toLocaleString('en-US')} here.`;
      return null;
    case 'comeOdds':
      if (!bets[`comePt${n}`]) return 'Come odds go behind a come bet on that number.';
      if (after > bets[`comePt${n}`] * oddsMultiple(r, n)) return `Odds are up to ${oddsMultiple(r, n)}x your come bet.`;
      return null;
    case 'dcOdds':
      if (!bets[`dcPt${n}`]) return "Lay odds go behind a don't come bet on that number.";
      if (after > layMax(r, n, bets[`dcPt${n}`])) return `Lay odds are up to ${layMax(r, n, bets[`dcPt${n}`]).toLocaleString('en-US')} here.`;
      return null;
    case 'comePt': case 'dcPt': return 'Come bets move to their number by themselves.';
    case 'place': case 'buy': case 'lay':
      if (!pts.includes(n) || (!r.crapless && (n === 7))) return 'No such number.';
      break;
    case 'hard': if (!HARD[n]) return 'Hardways are 4, 6, 8 and 10.'; break;
    case 'big': if (n !== 6 && n !== 8) return 'Big 6 and Big 8 only.'; break;
    case 'small': case 'tall': case 'all':
      if (st.climb.length) return 'The Climb opens after a seven, before the next roll.';
      break;
    case 'field': case 'any7': case 'anyCraps': case 'p': case 'horn': case 'ce': break;
    default: return 'Not a bet on this table.';
  }
  if (!SIDE.has(spot) && after < lim.min && !['passOdds', 'dpOdds', 'comeOdds', 'dcOdds'].includes(base)) {
    // Allowed to build up to the minimum chip by chip; the round checks minimums when betting closes.
  }
  if (base === 'ce' && after % 2) return 'C & E goes in twos (half on craps, half on 11).';
  return null;
}

/**
 * How a Horn bet splits across 2, 3, 11 and 12. Any amount works: each number gets a quarter, and chips that
 * don't divide by four go to 12 first, then 2, then 3 (a "horn high" on the extra), like a dealer would set it.
 */
export function hornSplit(a: number): Record<2 | 3 | 11 | 12, number> {
  const q = Math.floor(a / 4); const r = a - q * 4;
  return { 2: q + (r >= 2 ? 1 : 0), 3: q + (r >= 3 ? 1 : 0), 11: q, 12: q + (r >= 1 ? 1 : 0) };
}

/** Horn result for a roll: chips back off the felt (winning share + its payout) and net profit. */
export function hornPays(a: number, t: number): { back: number; profit: number } {
  const s = hornSplit(a) as Record<number, number>;
  if (![2, 3, 11, 12].includes(t) || !s[t]) return { back: 0, profit: -a };
  const m = t === 2 || t === 12 ? 30 : 15;
  const back = s[t] + s[t] * m;
  return { back, profit: back - a };
}

const layMax = (r: CrapsRules, n: number, flat: number) => Math.floor((flat * oddsMultiple(r, n) * TRUE[n][0]) / TRUE[n][1] / 5) * 5;

/** Why a bet can't be taken down (rule-locked bets shake with a lock), or null. */
export function lockedReason(st: CrapsState, bets: Bets, spot: string): string | null {
  if (!bets[spot]) return null;
  if (spot === 'pass' && st.point != null) return 'Pass line bets are locked once a point is on.';
  if (/^comePt\d+$/.test(spot)) return 'Come bets are locked once they move to a number.';
  if (['small', 'tall', 'all'].includes(spot) && st.climb.length) return 'The Climb is locked once it starts.';
  return null;
}

/** Bets under the table minimum when betting closes go back to the player. */
export function belowMinimum(bets: Bets, tier: Tier): string[] {
  const min = LIMITS[tier].min;
  return Object.keys(bets).filter(k => {
    const a = bets[k];
    if (!a) return false;
    const base = k.replace(/\d+$/, '');
    if (SIDE.has(k) || ['passOdds', 'dpOdds', 'comeOdds', 'dcOdds', 'comePt', 'dcPt'].includes(base)) return false;
    return a < min;
  });
}

export interface CrapsEvent { spot: string; label: string; amt: number; win: boolean | null }
export interface RollResult {
  bets: Bets;
  /** Chips that come off the felt back to the player: returned stakes plus winnings. */
  back: number;
  events: CrapsEvent[];
  state: CrapsState;
  total: number;
  hard: boolean;
  sevenOut: boolean;
  madePoint: boolean;
  newPoint: number | null;
}

/**
 * Resolve one roll for one player's bets.
 * `working` is the player's Bets On/Off call for place, buy, lay, hardway, Big 6/8 and come odds bets:
 * null keeps the table default (off on the come-out roll, on once a point is set), true works them this roll
 * (even on the come-out), false turns them off (they stay on the felt and neither win nor lose).
 */
export function resolveRoll(r: CrapsRules, st: CrapsState, bets0: Bets, d1: number, d2: number, working: boolean | null = null): RollResult {
  const b: Bets = { ...bets0 };
  const t = d1 + d2;
  const hard = d1 === d2;
  const pt = st.point;
  const cl = r.crapless;
  const ev: CrapsEvent[] = [];
  let back = 0;
  const take = (k: string) => { const a = b[k] ?? 0; delete b[k]; return a; };
  const win = (spot: string, stake: number, profit: number, stays: boolean) => { back += profit + (stays ? 0 : stake); ev.push({ spot, label: label(spot), amt: profit, win: true }); };
  const lose = (spot: string, stake: number) => { ev.push({ spot, label: label(spot), amt: -stake, win: false }); };
  const push = (spot: string, stake: number, text: string) => { back += stake; ev.push({ spot, label: text, amt: 0, win: null }); };

  // One-roll bets.
  if (b.field) { const a = take('field'); const m = t === 2 ? 2 : t === 12 ? r.fieldTwelve : [3, 4, 9, 10, 11].includes(t) ? 1 : 0; if (m) win('field', a, a * m, false); else lose('field', a); }
  if (b.any7) { const a = take('any7'); if (t === 7) win('any7', a, a * 4, false); else lose('any7', a); }
  if (b.anyCraps) { const a = take('anyCraps'); if ([2, 3, 12].includes(t)) win('anyCraps', a, a * 7, false); else lose('anyCraps', a); }
  for (const k of Object.keys(HOPS)) if (b[k]) { const a = take(k); const [n, m] = HOPS[k]; if (t === n) win(k, a, a * m, false); else lose(k, a); }
  if (b.horn) { const a = take('horn'); const h = hornPays(a, t); if (h.back) { back += h.back; ev.push({ spot: 'horn', label: label('horn'), amt: h.profit, win: h.profit >= 0 }); } else lose('horn', a); }
  if (b.ce) { const a = take('ce'); const h = a / 2; if ([2, 3, 12].includes(t)) win('ce', a, Math.floor(h * 7 - h), false); else if (t === 11) win('ce', a, Math.floor(h * 15 - h), false); else lose('ce', a); }

  // Big 6/8 and lay bets work unless the player turned their bets off.
  const alwaysOn = working !== false;
  for (const n of [6, 8]) { const k = `big${n}`; if (alwaysOn && b[k]) { if (t === 7) lose(k, take(k)); else if (t === n) win(k, b[k], b[k], true); } }
  if (alwaysOn) for (const k of Object.keys(b).filter(k => /^lay\d+$/.test(k))) {
    const n = Number(k.slice(3)); const a = b[k];
    if (t === 7) win(k, a, vig(pay(a, [TRUE[n][1], TRUE[n][0]])), true);
    else if (t === n) lose(k, take(k));
  }
  // Place, buy and hardways: off on the come-out roll unless the table says otherwise (hardways always off).
  const placeOn = working ?? (pt != null || r.placeWorksOnComeOut);
  if (placeOn) {
    for (const k of Object.keys(b).filter(k => /^place\d+$/.test(k))) { const n = Number(k.slice(5)); const a = b[k]; if (t === 7) lose(k, take(k)); else if (t === n) win(k, a, pay(a, PLACE[n]), true); }
    for (const k of Object.keys(b).filter(k => /^buy\d+$/.test(k))) { const n = Number(k.slice(3)); const a = b[k]; if (t === 7) lose(k, take(k)); else if (t === n) win(k, a, vig(pay(a, TRUE[n])), true); }
  }
  if (working ?? pt != null) {
    for (const k of Object.keys(b).filter(k => /^hard\d+$/.test(k))) { const n = Number(k.slice(4)); const a = b[k]; if (t === 7 || (t === n && !hard)) lose(k, take(k)); else if (t === n && hard) win(k, a, a * HARD[n], true); }
  }

  // Come points already on numbers. Their odds are off on the come-out roll (returned on a 7 or a hit).
  const oddsOn = working ?? pt != null;
  for (const k of Object.keys(b).filter(k => /^comePt\d+$/.test(k))) {
    const n = Number(k.slice(6)); const flat = b[k]; const ok = `comeOdds${n}`; const odds = b[ok] ?? 0;
    if (t === n) { win(k, take(k), flat, false); if (odds) { take(ok); if (oddsOn) win(ok, odds, pay(odds, TRUE[n]), false); else push(ok, odds, `Come odds ${n} returned`); } }
    else if (t === 7) { lose(k, take(k)); if (odds) { take(ok); if (oddsOn) lose(ok, odds); else push(ok, odds, `Come odds ${n} returned`); } }
  }
  for (const k of Object.keys(b).filter(k => /^dcPt\d+$/.test(k))) {
    const n = Number(k.slice(4)); const flat = b[k]; const ok = `dcOdds${n}`; const odds = b[ok] ?? 0;
    if (t === 7) { win(k, take(k), flat, false); if (odds) { take(ok); win(ok, odds, pay(odds, [TRUE[n][1], TRUE[n][0]]), false); } }
    else if (t === n) { lose(k, take(k)); if (odds) { take(ok); lose(ok, odds); } }
  }
  // New come / don't come bets act like their own come-out roll.
  if (b.come) {
    const a = take('come');
    if (t === 7 || (!cl && t === 11)) win('come', a, a, false);
    else if (!cl && [2, 3, 12].includes(t)) lose('come', a);
    else { b[`comePt${t}`] = (b[`comePt${t}`] ?? 0) + a; ev.push({ spot: `comePt${t}`, label: `Come moves to ${t}`, amt: 0, win: null }); }
  }
  if (b.dc) {
    const a = take('dc');
    if (t === 2 || t === 3) win('dc', a, a, false);
    else if (t === 12) push('dc', a, "Don't come push on 12");
    else if (t === 7 || t === 11) lose('dc', a);
    else { b[`dcPt${t}`] = (b[`dcPt${t}`] ?? 0) + a; ev.push({ spot: `dcPt${t}`, label: `Don't come moves to ${t}`, amt: 0, win: null }); }
  }

  // Line bets.
  let point = pt;
  let sevenOut = false; let madePoint = false; let newPoint: number | null = null;
  if (pt == null) {
    if (t === 7 || (!cl && t === 11)) {
      if (b.pass) win('pass', take('pass'), bets0.pass, false);
      if (b.dp) lose('dp', take('dp'));
    } else if (!cl && [2, 3, 12].includes(t)) {
      if (b.pass) lose('pass', take('pass'));
      if (b.dp) { const a = take('dp'); if (t === 12) push('dp', a, "Don't pass push on 12"); else win('dp', a, a, false); }
    } else { point = t; newPoint = t; }
  } else if (t === pt) {
    madePoint = true; point = null;
    if (b.pass) win('pass', take('pass'), bets0.pass, false);
    if (b.passOdds) { const a = take('passOdds'); win('passOdds', a, pay(a, TRUE[t]), false); }
    if (b.dp) lose('dp', take('dp'));
    if (b.dpOdds) lose('dpOdds', take('dpOdds'));
  } else if (t === 7) {
    sevenOut = true; point = null;
    if (b.pass) lose('pass', take('pass'));
    if (b.passOdds) lose('passOdds', take('passOdds'));
    if (b.dp) win('dp', take('dp'), bets0.dp, false);
    if (b.dpOdds) { const a = take('dpOdds'); win('dpOdds', a, pay(a, [TRUE[pt][1], TRUE[pt][0]]), false); }
  }

  // The Climb.
  let climb = st.climb.slice();
  if (t === 7) {
    for (const k of ['small', 'tall', 'all'] as const) if (b[k]) lose(k, take(k));
    climb = [];
  } else {
    if (!climb.includes(t)) climb.push(t);
    for (const k of ['small', 'tall', 'all'] as const) if (b[k] && CLIMB[k].nums.every(n => climb.includes(n))) { const a = take(k); win(k, a, a * CLIMB[k].pays, false); }
  }
  for (const k of Object.keys(b)) if (!b[k]) delete b[k];
  return { bets: b, back, events: ev, state: { point, climb }, total: t, hard, sevenOut, madePoint, newPoint };
}

/** What the stickman calls. */
export function call(d1: number, d2: number, point: number | null, crapless: boolean): string {
  const t = d1 + d2;
  const names: Record<number, string> = { 2: 'Two, aces', 3: 'Three, ace-deuce', 4: 'Four', 5: 'Five, no field five', 6: 'Six', 7: 'Seven', 8: 'Eight', 9: 'Nine, center field nine', 10: 'Ten', 11: 'Yo-leven', 12: 'Twelve, midnight' };
  let s = names[t];
  if (d1 === d2 && [4, 6, 8, 10].includes(t)) s = `${t} the hard way`;
  else if ([4, 6, 8, 10].includes(t)) s += ', easy';
  if (point == null) {
    if (t === 7 || (t === 11 && !crapless)) s += ', winner on the pass!';
    else if ([2, 3, 12].includes(t) && !crapless) s += ', craps!';
    else s += `, the point is ${t}.`;
  } else if (t === point) s += ', winner! Point made.';
  else if (t === 7) s = 'Seven out, line away.';
  return s;
}

/** A simple bot: Pass line with odds, a come bet or two, sometimes the field or a place bet. Returns spots to add. */
export function botBets(r: CrapsRules, st: CrapsState, bets: Bets, tier: Tier, bank: number, rnd: () => number, style: 'right' | 'dark' | 'wild' = 'right'): Bets {
  const unit = LIMITS[tier].min * (rnd() < 0.3 ? 2 : 1);
  const add: Bets = {};
  let budget = Math.max(0, bank);
  const put = (k: string, a: number) => {
    a = Math.floor(a / 5) * 5;
    if (a <= 0 || a > budget) return;
    if (cannotBet(r, st, { ...bets, ...Object.fromEntries(Object.entries(add).map(([x, v]) => [x, (bets[x] ?? 0) + v])) }, k, a, tier)) return;
    add[k] = (add[k] ?? 0) + a; budget -= a;
  };
  const dark = style === 'dark' && !r.crapless;
  if (st.point == null) {
    if (dark) { if (!bets.dp) put('dp', unit); } else if (!bets.pass) put('pass', unit);
    if (!st.climb.length && rnd() < (style === 'wild' ? 0.5 : 0.12)) put(rnd() < 0.5 ? 'small' : 'tall', 5);
  } else {
    if (dark) { if (bets.dp && !bets.dpOdds) put('dpOdds', Math.min(layMax(r, st.point, bets.dp), unit * 2)); }
    else if (bets.pass && !bets.passOdds) put('passOdds', bets.pass * Math.min(2, oddsMultiple(r, st.point)));
    const comes = Object.keys(bets).filter(k => /^comePt/.test(k)).length;
    if (!dark && comes < 2 && rnd() < 0.5) put('come', unit);
    if (!dark) for (const k of Object.keys(bets).filter(k => /^comePt\d+$/.test(k))) { const n = k.slice(6); if (!bets[`comeOdds${n}`]) put(`comeOdds${n}`, bets[k]); }
    if (!dark && rnd() < 0.35) for (const n of [6, 8]) if (!bets[`place${n}`] && st.point !== n) put(`place${n}`, unit);
  }
  if (style === 'wild' && rnd() < 0.4) put('field', unit);
  if (style === 'wild' && st.point != null && rnd() < 0.25) put('hard8', 5);
  return add;
}
