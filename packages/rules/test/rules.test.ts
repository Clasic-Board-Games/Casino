import { describe, expect, it } from 'vitest';
import { chipStack, rackChips, rng, craps, baccarat, blackjack, holdem, roulette, MemoryChipBank, loanRoom, autoRepayOf, type Card } from '../src/index.js';

const C = (s: string): Card => { const r = { A: 1, T: 10, J: 11, Q: 12, K: 13 }[s[0]] ?? Number(s[0]); return { r, s: s[1] as Card['s'] }; };
const cards = (s: string) => s.split(' ').map(C);

describe('chips', () => {
  it('breaks amounts into the casino chips', () => {
    expect(chipStack(6630)).toEqual([5000, 1000, 500, 100, 25, 5]);
    expect(chipStack(15)).toEqual([10, 5]);
    expect(chipStack(160060)).toEqual([100000, 10000, 10000, 10000, 10000, 10000, 10000, 50, 10]);
    expect(rackChips(5, 500)).toEqual([5, 10, 25, 50, 100, 500]);
    expect(rackChips(100, 10000)).toEqual([50, 100, 500, 1000, 5000, 10000]);
    expect(rackChips(1000, 100000)).toEqual([500, 1000, 5000, 10000, 100000]);
  });
});

describe('craps', () => {
  const R = craps.ROLLHOUSE_RULES;
  const off = { point: null, climb: [] };
  it('pays the pass line on a come-out 7 and sets a point', () => {
    const r = craps.resolveRoll(R, off, { pass: 25, dp: 25 }, 3, 4);
    expect(r.back).toBe(50);
    expect(r.state.point).toBeNull();
    const p = craps.resolveRoll(R, off, { pass: 25 }, 2, 2);
    expect(p.state.point).toBe(4);
    expect(p.bets.pass).toBe(25);
  });
  it('pays true odds and the place bets, and loses everything on a seven out', () => {
    const on = { point: 6, climb: [6] };
    const hit = craps.resolveRoll(R, on, { pass: 10, passOdds: 50, place8: 30 }, 4, 2);
    expect(hit.madePoint).toBe(true);
    expect(hit.back).toBe(10 + 10 + 50 + 60);
    const out = craps.resolveRoll(R, on, { pass: 10, passOdds: 50, place8: 30, dp: 10, dpOdds: 60 }, 3, 4);
    expect(out.sevenOut).toBe(true);
    expect(out.back).toBe(20 + 60 + 50);
    expect(out.bets).toEqual({});
  });
  it('moves come bets, pays field doubles, hardways and the Climb', () => {
    const on = { point: 5, climb: [5] };
    const r = craps.resolveRoll(R, on, { come: 10, field: 10, hard8: 5 }, 4, 4);
    expect(r.bets.comePt8).toBe(10);
    expect(r.bets.hard8).toBe(5);
    expect(r.back).toBe(5 * 9);
    const f12 = craps.resolveRoll(craps.DOMEROLL_RULES, off, { field: 10 }, 6, 6);
    expect(f12.back).toBe(40);
    const climb = craps.resolveRoll(R, { point: null, climb: [2, 3, 4, 5] }, { small: 5 }, 3, 3);
    expect(climb.back).toBe(5 + 5 * 34);
  });
  it('treats 2, 3, 11 and 12 as points on a crapless table', () => {
    const r = craps.resolveRoll({ ...R, crapless: true }, off, { pass: 10 }, 5, 6);
    expect(r.state.point).toBe(11);
    expect(craps.cannotBet({ ...R, crapless: true }, off, {}, 'dp', 10, 'low')).toMatch(/Crapless/);
  });
  it('pays true odds behind the line on every crapless point', () => {
    // point, dice that make it, odds win on a 10 bet: 2/12 6:1, 3/11 3:1, 4/10 2:1, 5/9 3:2, 6/8 6:5
    const cases: [number, number, number, number][] = [[2, 1, 1, 60], [12, 6, 6, 60], [3, 1, 2, 30], [11, 5, 6, 30],
      [4, 2, 2, 20], [10, 4, 6, 20], [5, 2, 3, 15], [9, 4, 5, 15], [6, 2, 4, 12], [8, 3, 5, 12]];
    for (const rules of [craps.ROLLHOUSE_RULES, craps.DOMEROLL_RULES]) {
      for (const [pt, d1, d2, win] of cases) {
        const r = craps.resolveRoll({ ...rules, crapless: true }, { point: pt, climb: [pt] }, { pass: 10, passOdds: 10 }, d1, d2);
        expect(r.back).toBe(10 + 10 + 10 + win);
      }
    }
  });
  it('locks pass after the point and limits odds', () => {
    const on = { point: 4, climb: [4] };
    expect(craps.lockedReason(on, { pass: 10 }, 'pass')).toMatch(/locked/);
    expect(craps.lockedReason(on, { passOdds: 10 }, 'passOdds')).toBeNull();
    expect(craps.cannotBet(R, on, { pass: 10 }, 'passOdds', 30, 'low')).toBeNull();
    expect(craps.cannotBet(R, on, { pass: 10 }, 'passOdds', 35, 'low')).toMatch(/3x/);
    expect(craps.cannotBet(R, on, {}, 'pass', 10, 'low')).toMatch(/come-out/);
    expect(craps.cannotBet(R, off, {}, 'pass', 600, 'low')).toMatch(/limit/);
  });
  it('buys with 5% on wins only, lays always work', () => {
    const r = craps.resolveRoll(R, { point: 6, climb: [] }, { buy4: 100, lay10: 100 }, 2, 2);
    expect(r.back).toBe(190);
    expect(r.bets.buy4).toBe(100);
    const s = craps.resolveRoll(R, { point: null, climb: [] }, { lay10: 100 }, 3, 4);
    expect(s.back).toBe(48);
  });
  it('horn takes any amount, extra chips go to 12, then 2, then 3', () => {
    expect(craps.hornSplit(20)).toEqual({ 2: 5, 3: 5, 11: 5, 12: 5 });
    expect(craps.hornSplit(25)).toEqual({ 2: 6, 3: 6, 11: 6, 12: 7 });
    expect(craps.hornSplit(30)).toEqual({ 2: 8, 3: 7, 11: 7, 12: 8 });
    expect(craps.hornSplit(35)).toEqual({ 2: 9, 3: 9, 11: 8, 12: 9 });
    expect(craps.cannotBet(R, { point: null, climb: [] }, {}, 'horn', 25, 'low')).toBeNull();
    const st = { point: null, climb: [] };
    // 20 on the horn, 12 rolls: 5 on 12 pays 30 to 1 = 150, the other 15 lose. Back 155, net +135.
    const h12 = craps.resolveRoll(R, st, { horn: 20 }, 6, 6);
    expect(h12.back).toBe(155); expect(h12.events[0].amt).toBe(135);
    // 25 on the horn (12 gets 7), 12 rolls: 7 + 210 back.
    expect(craps.resolveRoll(R, st, { horn: 25 }, 6, 6).back).toBe(217);
    // 25 on the horn, 11 rolls: 6 on 11 pays 15 to 1: 6 + 90 back.
    expect(craps.resolveRoll(R, st, { horn: 25 }, 5, 6).back).toBe(96);
    // A 7 loses it all.
    const h7 = craps.resolveRoll(R, st, { horn: 25 }, 3, 4);
    expect(h7.back).toBe(0); expect(h7.events[0].amt).toBe(-25);
  });
  it('bets On/Off: off bets stay put, on bets work on the come-out', () => {
    const on = { point: 6, climb: [] };
    const off = craps.resolveRoll(R, on, { place8: 30, hard8: 5, big8: 10, lay4: 40 }, 3, 4, false);
    expect(off.back).toBe(0); expect(off.bets).toEqual({ place8: 30, hard8: 5, big8: 10, lay4: 40 });
    const hit = craps.resolveRoll(R, on, { place8: 30, hard8: 5 }, 4, 4, false);
    expect(hit.back).toBe(0); expect(hit.bets).toEqual({ place8: 30, hard8: 5 });
    const out = { point: null, climb: [] };
    const work = craps.resolveRoll(R, out, { place8: 30, hard8: 5, comePt8: 10, comeOdds8: 20 }, 4, 4, true);
    // place 8 pays 35 (stays), hard 8 pays 45 (stays), come 8 wins 10 + 10 back, odds 20 + 24 back.
    expect(work.back).toBe(35 + 45 + 20 + 44);
    expect(work.bets).toEqual({ place8: 30, hard8: 5 });
    const dflt = craps.resolveRoll(R, out, { place8: 30, comePt8: 10, comeOdds8: 20 }, 4, 4);
    expect(dflt.back).toBe(20 + 20); expect(dflt.bets).toEqual({ place8: 30 });
  });
  it('crapless come bets travel to the number rolled', () => {
    const C = { ...R, crapless: true };
    for (const [d1, d2] of [[1, 1], [1, 2], [2, 2], [5, 6], [6, 6], [4, 5]]) {
      const r = craps.resolveRoll(C, { point: 6, climb: [] }, { come: 10 }, d1, d2);
      expect(r.bets).toEqual({ [`comePt${d1 + d2}`]: 10 });
    }
  });
  it('house edge on the pass line is about 1.4%', () => {
    const r = rng(7); let net = 0; const N = 200000;
    let st = { point: null as number | null, climb: [] as number[] };
    let bets: craps.Bets = {};
    for (let i = 0; i < N; i++) {
      if (st.point == null && !bets.pass) { bets.pass = 10; net -= 10; }
      const x = craps.resolveRoll(R, st, bets, 1 + Math.floor(r() * 6), 1 + Math.floor(r() * 6));
      net += x.back; bets = x.bets; st = x.state;
    }
    const decided = N / 3.376;
    expect(net / (decided * 10)).toBeGreaterThan(-0.03);
    expect(net / (decided * 10)).toBeLessThan(0.005);
  });
});

describe('baccarat', () => {
  it('follows the third card rule', () => {
    expect(baccarat.bankerDraws(3, C('8S'))).toBe(false);
    expect(baccarat.bankerDraws(6, C('7S'))).toBe(true);
    expect(baccarat.bankerDraws(5, null)).toBe(true);
    expect(baccarat.bankerDraws(6, null)).toBe(false);
  });
  it('pays no commission, Banker 6 pays half', () => {
    const deck = cards('2S 3H 4D 3C').reverse();
    const r = baccarat.playRound(() => deck.pop()!);
    expect([r.pt, r.bt]).toEqual([6, 6]);
    const b6 = { P: [], B: [], pt: 5, bt: 6, natural: false, w: 'B', pp: false, bp: false, order: [] } as baccarat.BacRound;
    expect(baccarat.bacPayout('B', 100, b6)).toBe(150);
    expect(baccarat.bacPayout('T', 10, { ...b6, w: 'T' })).toBe(90);
    expect(baccarat.bacPayout('P', 10, { ...b6, w: 'T' })).toBe(10);
  });
  it('builds the big road with a dragon tail', () => {
    const h = Array.from({ length: 8 }, () => ({ w: 'B' as const, pp: false, bp: false, pt: 0, bt: 0 }));
    const road = baccarat.bigRoad(h);
    expect(road[5]).toMatchObject({ x: 0, y: 5 });
    expect(road[6]).toMatchObject({ x: 1, y: 5 });
  });
});

describe('blackjack', () => {
  const R = blackjack.BJ_RULES;
  it('totals soft and hard hands', () => {
    expect(blackjack.total(cards('AS 6H'))).toEqual({ t: 17, soft: true });
    expect(blackjack.total(cards('AS 6H TD'))).toEqual({ t: 17, soft: false });
  });
  it('pays 3 to 2 for blackjack and settles against the dealer', () => {
    const h = { ...blackjack.newHand(100), cards: cards('AS KH') };
    expect(blackjack.settleHand(R, h, cards('TS 7H')).back).toBe(250);
    const h2 = { ...blackjack.newHand(100), cards: cards('TS 9H') };
    expect(blackjack.settleHand(R, h2, cards('TS 6H 5D')).res).toBe('lose');
    expect(blackjack.settleHand(R, h2, cards('TS 6H 9D')).back).toBe(200);
    expect(blackjack.settleHand(R, { ...h2, surrendered: true }, cards('TS 7H')).back).toBe(50);
  });
  it('dealer stands on soft 17 unless H17', () => {
    const deck = cards('5S').reverse();
    expect(blackjack.dealerPlay(R, cards('AS 6H'), () => deck.pop()!)).toHaveLength(2);
    expect(blackjack.dealerPlay({ ...R, h17: true }, cards('AS 6H'), () => C('2S'))).toHaveLength(3);
  });
  it('splits aces with one card each', () => {
    const deck = cards('9S TD').reverse();
    const hs = blackjack.act(R, [{ ...blackjack.newHand(10), cards: cards('AS AH') }], 0, 'split', () => deck.pop()!);
    expect(hs).toHaveLength(2);
    expect(hs.every(h => h.done)).toBe(true);
    expect(blackjack.isBlackjack(hs[1])).toBe(false);
  });
  it('scores Twins and Flash', () => {
    expect(blackjack.twins(C('7H'), C('7H')).m).toBe(25);
    expect(blackjack.twins(C('7H'), C('7D')).m).toBe(12);
    expect(blackjack.twins(C('7H'), C('7S')).m).toBe(6);
    expect(blackjack.flash(C('QH'), C('KH'), C('AH')).m).toBe(40);
    expect(blackjack.flash(C('5H'), C('5H'), C('5H')).m).toBe(100);
    expect(blackjack.flash(C('2H'), C('9H'), C('KH')).m).toBe(5);
  });
  it('basic strategy splits eights and doubles 11', () => {
    const all: blackjack.BjAction[] = ['hit', 'stand', 'double', 'split', 'surrender'];
    expect(blackjack.basicStrategy({ ...blackjack.newHand(10), cards: cards('8S 8H') }, C('TS'), all)).toBe('split');
    expect(blackjack.basicStrategy({ ...blackjack.newHand(10), cards: cards('6S 5H') }, C('6S'), all)).toBe('double');
    expect(blackjack.basicStrategy({ ...blackjack.newHand(10), cards: cards('TS 6H') }, C('TS'), all)).toBe('surrender');
  });
});

describe("showdown hold'em", () => {
  it('ranks hands', () => {
    expect(holdem.bestHand(cards('AS KS QS JS TS 2H 3D')).name).toBe('Royal flush');
    expect(holdem.bestHand(cards('AS 2D 3C 4H 5S 9H 9D')).name).toBe('Straight');
    expect(holdem.bestHand(cards('9S 9D 9C 4H 4S 2H 3D')).name).toBe('Full house');
    expect(holdem.compareRank(holdem.bestHand(cards('AS AD KC 4H 3S')), holdem.bestHand(cards('AH AC QC 4D 3D')))).toBeGreaterThan(0);
  });
  it('pays the Blind only on a win, pushes the Ante when the dealer does not qualify', () => {
    const b = { ante: 10, blind: 10, trips: 5, play: 40 };
    const s = holdem.settleHoldem(cards('AS AH'), cards('2C 7D'), cards('AD KS 9C 4H 3S'), b, false);
    expect(s.outcome).toBe('win');
    expect(s.qualifies).toBe(false);
    expect(s.back).toEqual({ ante: 10, blind: 10, play: 80, trips: 20 });
    const f = holdem.settleHoldem(cards('KS KH'), cards('2C 7D'), cards('KD KC 9C 9H 3S'), b, false);
    expect(f.player.name).toBe('Four of a kind');
    expect(f.back.blind).toBe(110);
    expect(f.back.trips).toBe(155);
  });
  it('a tie pushes, a fold keeps Trips', () => {
    const b = { ante: 10, blind: 10, trips: 5, play: 10 };
    const t = holdem.settleHoldem(cards('2S 3H'), cards('2C 3D'), cards('AD AS KC KH QS'), b, false);
    expect(t.outcome).toBe('push');
    const f = holdem.settleHoldem(cards('2S 2H'), cards('AC KD'), cards('2D 2C 9C 4H 3S'), { ...b, play: 0 }, true);
    expect(f.outcome).toBe('fold');
    expect(f.back.trips).toBe(5 * 31);
  });
  it('suggests raising with an ace', () => {
    expect(holdem.suggestHoldem('pre', cards('AS 2D'), [])).toBe('play4');
    expect(holdem.suggestHoldem('pre', cards('7S 2D'), [])).toBe('check');
  });
});

describe('roulette', () => {
  it('has every bet on both wheels with real payouts', () => {
    const e = roulette.spots('euro'), a = roulette.spots('amer');
    expect(roulette.ORDER.euro).toHaveLength(37);
    expect(roulette.ORDER.amer).toHaveLength(38);
    expect(new Set(roulette.ORDER.amer).size).toBe(38);
    const count = (l: typeof e, k: string) => l.filter(s => s.kind === k).length;
    expect(count(e, 'num')).toBe(36);
    expect(count(e, 'split')).toBe(57 + 3);
    expect(count(e, 'street')).toBe(12);
    expect(count(e, 'six')).toBe(11);
    expect(roulette.spot('euro', 'f4')!.pay).toBe(8);
    expect(roulette.spot('euro', 'tl')).toBeNull();
    expect(roulette.spot('amer', 'tl')!.pay).toBe(6);
    expect(roulette.spot('amer', 's0-00')!.nums).toEqual([0, 37]);
    expect(count(a, 'zero')).toBe(2);
    for (const s of [...e, ...a]) if (s.kind !== 'tl' && s.key !== 'tl') expect(s.pay + 1).toBe(Math.round(36 / s.nums.length));
  });
  it('pays straight ups, corners, outside bets and La Partage', () => {
    const r = roulette.settle('euro', true, { n17: 25, c16: 10, rd: 25, bk: 10, d1: 20 }, 17);
    expect(r.staked).toBe(90);
    expect(r.back).toBe(25 * 36 + 10 * 9 + 0 + 10 * 2 + 20 * 3);
    expect(r.results).toEqual({ n17: 875, c16: 80, rd: -25, bk: 10, d1: 40 });
    const z = roulette.settle('euro', true, { rd: 20, n0: 5 }, 0);
    expect(z.back).toBe(10 + 180);
    expect(z.wins.find(w => w.partage)?.win).toBe(10);
    const noP = roulette.settle('euro', false, { rd: 20 }, 0);
    expect(noP.back).toBe(0);
    const dz = roulette.settle('amer', true, { rd: 20, n00: 5, tl: 10 }, 37);
    expect(dz.back).toBe(180 + 70);
  });
  it('checks spots and limits', () => {
    expect(roulette.cannotBet('euro', {}, 'n00', 5, 'low')).toMatch(/not a spot/);
    expect(roulette.cannotBet('euro', { rd: 500 }, 'rd', 5, 'low')).toMatch(/limit/);
    expect(roulette.cannotBet('amer', {}, 'n00', 5, 'low')).toBeNull();
    expect(roulette.belowMinimum('euro', { n1: 5, rd: 5, d0: 5 }).sort()).toEqual(['d0', 'rd']);
    const r = rng(7);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) seen.add(roulette.spin('amer', r));
    expect(seen.size).toBe(38);
    expect(roulette.describe(17)).toBe('17 Black · Odd · 1 to 18 · 2nd 12 · 2nd column');
    expect(roulette.label(37)).toBe('00');
  });
});

describe('Paper Moon Bank (in-memory copy of the launcher rules)', () => {
  it('5% once, 100K limit, 10% auto-repay, repay, board', () => {
    const b = new MemoryChipBank(() => Date.parse('2026-12-16T18:00:00Z'));
    b.name('a', 'Ana', 'F');
    expect(b.borrow('a', 20000)).toMatchObject({ ok: true, interest: 1000, owed: 21000 });
    expect(b.summary('a').chips).toBe(30000);
    expect(b.summary('a').loan!.room).toBe(80000);
    expect(b.borrow('a', 80001).ok).toBe(false);
    expect(loanRoom(105000)).toBe(0);
    expect(autoRepayOf(2000, 21000)).toBe(200);
    expect(autoRepayOf(-2000, 21000)).toBe(0);
    expect(autoRepayOf(5000, 105)).toBe(105);
    const r = b.settle('r1', [{ playerId: 'a', delta: 2000 }]);
    expect(r.repaid!.a).toBe(200);
    expect(r.loans!.a).toBe(20800);
    expect(r.balances.a).toBe(31800);
    expect(b.leaderboard('win', null)[0].value).toBe(2000);
    expect(b.loanBoard()[0]).toMatchObject({ displayName: 'Ana', owed: 20800, paid: 200 });
    expect(b.repay('a', 999999)).toMatchObject({ ok: true, paid: 20800, owed: 0 });
    expect(b.loanBoard()).toHaveLength(0);
    expect(b.loanHistory('a').map(h => h.kind)).toEqual(['repay', 'auto', 'borrow']);
  });
});
