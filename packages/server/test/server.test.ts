import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, type Room } from 'colyseus.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config } from '../src/config.js';

let port = 0;
let shutdown: () => Promise<void>;

beforeAll(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'paper-moon-'));
  Object.assign(config, { devAuth: true, dataDir: dir, pace: 0.02, reconnectSeconds: 1 });
  Object.assign(config.launcher, { apiUrl: '' });
  const { bank } = await import('../src/bank.js');
  (bank as any).dir = path.join(dir, 'chips');
  await bank.start(100);
  const { createApp } = await import('../src/app.js');
  const { gameServer } = createApp();
  port = 30000 + Math.floor(Math.random() * 20000);
  await gameServer.listen(port);
  shutdown = async () => { bank.stop(); await gameServer.gracefullyShutdown(false); };
});
afterAll(async () => { await shutdown?.(); });

function client(name: string) {
  const c = new Client(`ws://127.0.0.1:${port}`);
  c.auth.token = `dev:${name}`;
  return c;
}
const next = <T = any>(room: Room, type: string, pred: (m: T) => boolean = () => true, ms = 15000) => new Promise<T>((res, rej) => {
  const t = setTimeout(() => rej(new Error(`timeout waiting for ${type}`)), ms);
  const off = room.onMessage(type, (m: T) => { if (pred(m)) { clearTimeout(t); off(); res(m); } });
});
const ignore = (room: Room, ...types: string[]) => types.forEach(t => room.onMessage(t, () => {}));

describe('Paper Moon Casino server', () => {
  it('hub: wallet with the daily streak, top-up refused over 5,000, quick seat', async () => {
    const c = client('Ana');
    const hub = await c.joinOrCreate('hub');
    ignore(hub, 'me', 'chatHistory', 'online', 'rooms', '+', '-');
    const w = await next<any>(hub, 'wallet');
    expect(w.chips).toBe(10100);
    expect(w.checkin.bonus).toBe(100);
    hub.send('claim', { kind: 'topup' });
    const cl = await next<any>(hub, 'claimed');
    expect(cl.ok).toBe(false);
    hub.send('quickSeat', { game: 'domeroll', tier: 'low' });
    const seat = await next<any>(hub, 'seat');
    expect(seat.roomId).toBeTruthy();
    await hub.leave();
  });

  it('Paper Moon Bank: borrow, public loan board, 10% of a win auto-repays, repay by hand', async () => {
    const c = client('Lou');
    const hub = await c.joinOrCreate('hub');
    ignore(hub, 'me', 'online', 'rooms', '+', '-', 'loansChanged', 'loanHistory');
    let chatLines: any[] = [];
    hub.onMessage('chatHistory', () => {}); hub.onMessage('chat', (l: any) => chatLines.push(l));
    const w0 = await next<any>(hub, 'wallet');
    expect(w0.loan.owed).toBe(0);
    expect(w0.loan.room).toBe(100000);
    hub.send('loan', { action: 'borrow', amount: 120000 });
    expect((await next<any>(hub, 'loaned')).ok).toBe(false);
    hub.send('loan', { action: 'borrow', amount: 20000 });
    const ok = await next<any>(hub, 'loaned');
    expect([ok.ok, ok.amount, ok.interest, ok.owed]).toEqual([true, 20000, 1000, 21000]);
    const w1p = next<any>(hub, 'wallet', m => m.loan?.owed === 21000);
    hub.send('wallet');
    const w1 = await w1p;
    expect(w1.chips).toBe(w0.chips + 20000);
    expect(w1.loan.room).toBe(80000);
    hub.send('loans');
    const board = await next<any[]>(hub, 'loans');
    expect(board.find(r => r.displayName === 'Lou')?.owed).toBe(21000);
    await new Promise(r => setTimeout(r, 50));
    expect(chatLines.some(l => l.sys && /Lou borrowed 20,000/.test(l.text))).toBe(true);

    // A 2,000 win at a table: 200 pays the loan.
    const { bank } = await import('../src/bank.js');
    const id = [...bank.summaries.keys()].find(k => /lou/.test(k))!;
    const before = bank.available(id);
    const repaid = await bank.settle('test-loan-1', [{ playerId: id, feltBefore: 0, feltAfter: 0, back: 2000 }]);
    expect(repaid[id]).toBe(200);
    expect(bank.owed(id)).toBe(20800);
    expect(bank.available(id)).toBe(before + 1800);
    await bank.flush();
    expect(bank.owed(id)).toBe(20800);
    expect(bank.available(id)).toBe(before + 1800);

    hub.send('loan', { action: 'repay', amount: 20800 });
    const paid = await next<any>(hub, 'loaned');
    expect([paid.ok, paid.amount, paid.owed]).toEqual([true, 20800, 0]);
    hub.send('loans');
    expect((await next<any[]>(hub, 'loans')).some(r => r.displayName === 'Lou')).toBe(false);
    await hub.leave();
  });

  it('Domeroll: a pass line bet rides the dome and settles with the chip bank', async () => {
    const c = client('Ben');
    const hub = await c.joinOrCreate('hub');
    ignore(hub, 'me', 'chatHistory', 'online', 'rooms', '+', '-', 'claimed');
    await next(hub, 'wallet');
    const t = await c.create('domeroll', { tier: 'low', bots: 2, betSeconds: 8 }); // a stale bots option is ignored
    ignore(t, 'chat', 'chat:history', 'pong', 'locked');
    let v = await next<any>(t, 'view', m => m.you != null);
    // No bots: Ben sits alone and plays alone.
    expect(v.seats.filter(Boolean)).toHaveLength(1);
    expect(v.seats[v.you].bot).toBeUndefined();
    t.send('bet', { spot: 'pass', amount: 25 });
    v = await next<any>(t, 'view', m => m.seats[m.you].bets.pass === 25);
    expect(v.seats[v.you].bank).toBe(10100 - 25);
    // Can't take more than the bank, can't exceed the limit.
    t.send('bet', { spot: 'field', amount: 600 });
    const toast = await next<any>(t, 'toast');
    expect(toast.text).toMatch(/limit/);
    t.send('ready');
    const rolled = await next<any>(t, 'view', m => m.dice.roll != null && m.phase === 'result', 20000);
    const me = rolled.seats[rolled.you];
    const felt = Object.values(me.bets as Record<string, number>).reduce((a, b) => a + b, 0);
    expect(me.bank + felt).toBe(10100 + me.lastNet);
    await t.leave();
    await hub.leave();
  });

  it('Domeroll: every seat sees who pressed Ready (classic and crapless)', async () => {
    for (const crapless of [false, true]) {
      const a = client(`Rae-${crapless}`), b = client(`Sol-${crapless}`);
      const ta = await a.create('domeroll', { tier: 'low', betSeconds: 20, crapless });
      ignore(ta, 'chat', 'chat:history', 'pong', 'locked', 'toast');
      await next<any>(ta, 'view', m => m.you != null);
      const tb = await b.joinById(ta.roomId);
      ignore(tb, 'chat', 'chat:history', 'pong', 'locked', 'toast');
      const vb = await next<any>(tb, 'view', m => m.you != null && m.phase === 'betting');
      expect(vb.dice.crapless).toBe(crapless);
      ta.send('bet', { spot: 'pass', amount: 25 });
      ta.send('ready');
      // Sol sees Rae ready, and is not ready yet.
      const seen = await next<any>(tb, 'view', m => m.seats.some((s: any) => s?.ready));
      const rae = seen.seats.find((s: any) => s?.ready);
      expect(rae.name).toMatch(/^Rae/);
      expect(seen.seats[seen.you].ready).toBeUndefined();
      expect(seen.seats.filter(Boolean)).toHaveLength(2);
      // Sol presses Ready: the round starts and Ready clears for the next betting window.
      tb.send('ready');
      await next<any>(ta, 'view', m => m.seats.filter((s: any) => s?.ready).length === 2 || m.phase !== 'betting');
      const after = await next<any>(ta, 'view', m => m.phase !== 'betting', 20000);
      expect(after.seats.some((s: any) => s?.ready)).toBe(false);
      await tb.leave(); await ta.leave();
    }
  }, 60000);

  it('Domeroll: a player who drops and comes back on a new connection keeps their seat', async () => {
    const a = client('Dee'), b = client('Eli');
    const ta = await a.create('domeroll', { tier: 'low' });
    ignore(ta, 'chat', 'chat:history', 'pong', 'locked', 'toast');
    await next<any>(ta, 'view', m => m.you != null);
    const tb = await b.joinById(ta.roomId);
    ignore(tb, 'chat', 'chat:history', 'pong', 'locked', 'toast');
    const first = await next<any>(tb, 'view', m => m.you != null);
    // Eli's phone drops (not a real leave), and the game is reopened on a fresh connection before the
    // reconnection window (1 s in tests) ends.
    await tb.leave(false);
    const tb2 = await client('Eli').joinById(ta.roomId);
    ignore(tb2, 'chat', 'chat:history', 'pong', 'locked', 'toast');
    const back = await next<any>(tb2, 'view', m => m.you != null);
    expect(back.you).toBe(first.you);
    // Once the dropped connection's window runs out, Eli must still own the seat (it used to be taken away,
    // with every bet on it) and can still bet.
    await new Promise(r => setTimeout(r, 1500));
    tb2.send('bet', { spot: 'field', amount: 25 });
    const bet = await next<any>(tb2, 'view', m => m.you != null && m.seats[m.you]?.bets.field === 25);
    expect(bet.you).toBe(first.you);
    expect(bet.seats[bet.you].connected).toBe(true);
    expect(bet.seats.filter(Boolean)).toHaveLength(2);
    await tb2.leave(); await ta.leave();
  }, 15000);

  it('Domeroll has no timer: the dome waits for every Ready (classic and crapless)', async () => {
    for (const crapless of [false, true]) {
      const a = client(`Kit-${crapless}`), b = client(`Lu-${crapless}`);
      const ta = await a.create('domeroll', { tier: 'low', crapless, betSeconds: 8 }); // a stale timer option is ignored
      ignore(ta, 'chat', 'chat:history', 'pong', 'locked', 'toast');
      const v0 = await next<any>(ta, 'view', m => m.you != null);
      expect(v0.deadline).toBeNull();
      const tb = await b.joinById(ta.roomId);
      ignore(tb, 'chat', 'chat:history', 'pong', 'locked', 'toast');
      await next<any>(tb, 'view', m => m.you != null);
      ta.send('bet', { spot: 'pass', amount: 25 });
      ta.send('ready');
      // Well past the old 8 s window (pace 0.02 made that 160 ms): still betting, nothing rolled.
      await new Promise(r => setTimeout(r, 800));
      tb.send('bet', { spot: 'field', amount: 25 });
      const v = await next<any>(tb, 'view', m => m.seats[m.you]?.bets.field === 25);
      expect(v.phase).toBe('betting');
      expect(v.deadline).toBeNull();
      expect(v.dice.roll).toBeNull();
      expect(v.seats.filter((s: any) => s?.ready)).toHaveLength(1);
      tb.send('ready');
      await next<any>(ta, 'view', m => m.dice.roll != null && m.phase === 'result', 20000);
      await tb.leave(); await ta.leave();
    }
  }, 60000);

  it('Rollhouse has no roll timer: the shooter rolls, and the dice pass when the shooter leaves', async () => {
    for (const crapless of [false, true]) {
      const a = client(`Max-${crapless}`), b = client(`Ned-${crapless}`);
      const ta = await a.create('rollhouse', { tier: 'low', crapless, rollTimer: 20 }); // a stale timer option is ignored
      ignore(ta, 'chat', 'chat:history', 'pong', 'locked', 'toast');
      const v0 = await next<any>(ta, 'view', m => m.you != null && m.dice.shooter != null);
      expect(v0.deadline).toBeNull();
      expect(v0.dice.shooter).toBe(v0.you);
      const tb = await b.joinById(ta.roomId);
      ignore(tb, 'chat', 'chat:history', 'pong', 'locked', 'toast');
      await next<any>(tb, 'view', m => m.you != null);
      await new Promise(r => setTimeout(r, 800));
      ta.send('bet', { spot: 'pass', amount: 25 });
      const wait = await next<any>(tb, 'view', m => m.seats[v0.you]?.bets.pass === 25);
      expect(wait.phase).toBe('betting');
      expect(wait.dice.roll).toBeNull();
      // Only the shooter can roll.
      tb.send('roll');
      await new Promise(r => setTimeout(r, 400));
      ta.send('roll');
      const r1 = await next<any>(tb, 'view', m => m.dice.roll != null && m.phase === 'result', 20000);
      expect(r1.dice.roll.total).toBeGreaterThanOrEqual(2);
      // The shooter stands up: Ned gets the dice without anyone waiting on a timer.
      await next<any>(tb, 'view', m => m.phase === 'betting', 20000);
      await ta.leave();
      const passed = await next<any>(tb, 'view', m => m.phase === 'betting' && m.dice.shooter === m.you, 20000);
      expect(passed.deadline).toBeNull();
      tb.send('roll');
      await next<any>(tb, 'view', m => m.dice.roll != null && m.dice.roll.seq !== r1.dice.roll.seq && m.phase === 'result', 20000);
      await tb.leave();
    }
  }, 60000);

  it('Rollhouse: every seat gets the same 3D throw while the dice fly, and it hits the back wall (classic and crapless)', async () => {
    for (const crapless of [false, true]) {
      const a = client(`Oz-${crapless}`), b = client(`Pia-${crapless}`);
      const ta = await a.create('rollhouse', { tier: 'low', crapless });
      ignore(ta, 'chat', 'chat:history', 'pong', 'locked', 'toast');
      await next<any>(ta, 'view', m => m.you != null && m.dice.shooter === m.you);
      const tb = await b.joinById(ta.roomId);
      ignore(tb, 'chat', 'chat:history', 'pong', 'locked', 'toast');
      await next<any>(tb, 'view', m => m.you != null);
      const seenA = next<any>(ta, 'view', m => m.phase === 'dealing' && !!m.dice.throw, 20000);
      const seenB = next<any>(tb, 'view', m => m.phase === 'dealing' && !!m.dice.throw, 20000);
      ta.send('roll');
      const [va, vb] = await Promise.all([seenA, seenB]);
      expect(va.dice.throw).toEqual(vb.dice.throw);
      const p = va.dice.throw;
      expect(p.seq).toBe(va.dice.roll.seq);
      expect(p.f.length).toBe(p.frames * 14);
      expect(p.up.every((u: number) => u >= 0 && u < 6)).toBe(true);
      // Both dice bank off the diamond wall (kind 2) and finish flat on the felt inside the tub.
      for (const die of [0, 1]) expect(p.hits.some((_: number, i: number) => i % 4 === 0 && p.hits[i + 1] === 2 && p.hits[i + 2] === die)).toBe(true);
      const last = p.f.slice(-14);
      expect(last[1]).toBeLessThan(56); expect(last[8]).toBeLessThan(56);
      // The path is dropped once the roll settles.
      const done = await next<any>(tb, 'view', m => m.phase === 'result', 20000);
      expect(done.dice.throw).toBeNull();
      await tb.leave(); await ta.leave();
    }
  }, 60000);

  it('Velvet Nine, Velvet Ace and Showdown play full rounds', async () => {
    for (const [game, spot] of [['velvet-nine', 'B'], ['velvet-ace', 'main'], ['showdown', 'ante']] as const) {
      const c = client(`Cy-${game}`);
      const t = await c.create(game, { tier: 'low' });
      ignore(t, 'chat', 'chat:history', 'pong', 'locked', 'toast');
      await next<any>(t, 'view', m => m.you != null);
      t.send('bet', { spot, amount: 25 });
      await next<any>(t, 'view', m => m.seats[m.you].bets[spot] === 25);
      // Play along: stand in blackjack, check/fold in hold'em, decline insurance.
      t.onMessage('view', (m: any) => {
        if (m.bj?.insurance) t.send('insurance', { take: false });
        if (m.bj?.turn?.seat === m.you) t.send('act', { action: 'stand' });
        if (m.holdem && ['pre', 'flop', 'river'].includes(m.holdem.street) && !m.holdem.seats[m.you]?.acted) t.send('decide', { action: m.holdem.street === 'river' ? 'play1' : 'check' });
      });
      t.send('ready');
      const done = await next<any>(t, 'view', m => m.phase === 'result' && m.seats[m.you].lastNet != null, 30000);
      const me = done.seats[done.you];
      expect(Object.keys(me.bets)).toHaveLength(0);
      expect(typeof me.lastNet).toBe('number');
      await t.leave();
    }
  }, 60000);
  it('Tidewheel: bets settle after the spin, and Quick Seat keeps single and double zero apart', async () => {
    const c = client('Dee');
    const hub = await c.joinOrCreate('hub');
    ignore(hub, 'me', 'chatHistory', 'online', 'rooms', '+', '-', 'claimed', 'board');
    await next(hub, 'wallet');
    hub.send('quickSeat', { game: 'tidewheel', tier: 'low', wheel: 'amer' });
    const seat = await next<any>(hub, 'seat');
    const t = await c.joinById(seat.roomId);
    ignore(t, 'chat', 'chat:history', 'pong', 'locked');
    let v = await next<any>(t, 'view', m => m.you != null);
    expect(v.rl.wheel).toBe('amer');
    expect(v.rl.partage).toBe(false);
    expect(v.betSeconds).toBe(30);
    t.send('bet', { spot: 'n00', amount: 5 });
    t.send('bet', { spot: 'rd', amount: 25 });
    v = await next<any>(t, 'view', m => m.seats[m.you].bets.rd === 25 && m.seats[m.you].bets.n00 === 5);
    t.send('bet', { spot: 'f4', amount: 5 });
    expect((await next<any>(t, 'toast')).text).toMatch(/not a spot/);
    t.send('ready');
    const spun = await next<any>(t, 'view', m => m.phase === 'dealing' && m.rl.spin != null, 20000);
    const done = await next<any>(t, 'view', m => m.phase === 'result', 20000);
    const pocket = spun.rl.spin.pocket;
    expect(done.rl.history[0]).toBe(pocket);
    const me = done.seats[done.you];
    const want = (pocket === 37 ? 5 * 35 : -5) + ([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36].includes(pocket) ? 25 : -25);
    expect(me.lastNet).toBe(want);
    expect(Object.keys(me.bets)).toHaveLength(0);
    await t.leave();
    await hub.leave();
  }, 40000);
});
