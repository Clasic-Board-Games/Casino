// Domeroll (glass dome: everyone bets the same roll; the dome pops once every seat pressed Ready) and Rollhouse
// (a shooter throws the dice when ready, and the dice pass on a seven out). Neither table has a roll timer.
import type { Client } from '@colyseus/core';
import { craps, die, THROW_TIMING, type GameId, type TableMeta, type TableView, type ThrowPath } from '@paper-moon/rules';
import { simulateThrow, throwMs } from '../throw.js';
import { CasinoTable, sleep, type CreateOptions, type Seat } from './CasinoTable.js';

abstract class DiceTable extends CasinoTable {
  rules!: craps.CrapsRules;
  st: craps.CrapsState = { point: null, climb: [] };
  roll: { d1: number; d2: number; total: number; call: string; seq: number } | null = null;
  history: number[] = [];
  /** Rollhouse: the 3D throw of the current roll (every seat plays the same one). */
  path: ThrowPath | null = null;
  /** Rollhouse throws the dice down a 3D tub; Domeroll pops them in the dome. */
  protected throws3d = false;
  protected needsBetsToStart = false;
  protected timedBetting = false;

  protected configure(o: CreateOptions) {
    this.rules = { ...this.baseRules(), crapless: !!o.crapless, odds: (['345', '2x', '10x'] as craps.OddsMode[]).includes(o.odds as craps.OddsMode) ? (o.odds as craps.OddsMode) : '345' };
  }
  protected abstract baseRules(): craps.CrapsRules;

  protected cannotBet(s: Seat, spot: string, amount: number) { return craps.cannotBet(this.rules, this.st, s.bets, spot, amount, this.tier); }
  protected lockReason(s: Seat, spot: string) { return craps.lockedReason(this.st, s.bets, spot); }
  protected minimumSpots(s: Seat) { return craps.belowMinimum(s.bets, this.tier); }

  /** Throw the dice and settle everyone's bets for this roll. */
  protected async throwDice(shooter: Seat | null) {
    this.phase = 'dealing';
    const d1 = die(this.r); const d2 = die(this.r);
    const before = this.st;
    const callText = craps.call(d1, d2, before.point, this.rules.crapless);
    this.message = shooter ? `${shooter.name} rolls…` : 'The dome pops…';
    this.sub = '';
    this.roll = { d1, d2, total: d1 + d2, call: callText, seq: this.round };
    this.path = this.throws3d ? simulateThrow(this.round) : null;
    this.changed();
    // The dice tumble on every screen: Rollhouse swoops the camera overhead, plays the throw and zooms onto the dice.
    await sleep(this.path ? THROW_TIMING.swoop + throwMs(this.path) + THROW_TIMING.zoom : 2600);
    this.path = null;
    const rows = [];
    let result: craps.RollResult | null = null;
    for (const s of this.seats) {
      if (!s) continue;
      const feltBefore = this.feltOf(s);
      const r = craps.resolveRoll(this.rules, before, s.bets, d1, d2, s.working ?? null);
      result = r;
      s.bets = r.bets;
      const res: Record<string, number> = {};
      for (const e of r.events) res[e.spot] = (res[e.spot] ?? 0) + e.amt;
      if (feltBefore || r.back) rows.push({ seat: s, feltBefore, back: r.back, results: res, note: `${this.tableName} · ${d1 + d2}` });
    }
    if (!result) result = craps.resolveRoll(this.rules, before, {}, d1, d2);
    this.st = result.state;
    this.history = [d1 + d2, ...this.history].slice(0, 30);
    this.message = callText;
    this.sub = this.st.point ? `Point is ${this.st.point}` : 'Coming out';
    await this.settleRound(rows);
    return result;
  }

  protected gameView(): Partial<TableView> {
    return { dice: { crapless: this.rules.crapless, odds: this.rules.odds, fieldTwelve: this.rules.fieldTwelve, buyLay: this.rules.buyLay, point: this.st.point, climb: this.st.climb, shooter: this.shooterSeat(), roll: this.roll, history: this.history, throw: this.phase === 'dealing' ? this.path : null } };
  }
  protected shooterSeat(): number | null { return null; }
  /** Bets On/Off: { on: true | false | null } (null goes back to the table default). */
  protected onGameMessage(_c: Client, s: Seat | null, type: string, m?: any) {
    if (type !== 'working' || !s) return;
    s.working = m?.on === true ? true : m?.on === false ? false : null;
    this.changed();
  }
  protected metaExtra(): Partial<TableMeta> { return { crapless: this.rules.crapless }; }
}

export class DomerollTable extends DiceTable {
  game: GameId = 'domeroll';
  protected showReady = true;
  protected baseRules() { return craps.DOMEROLL_RULES; }
  protected onBettingOpens() { this.message = 'Place your bets'; this.sub = 'The dome pops when everyone presses Ready'; }
  protected async playRound() { await this.throwDice(null); }
}

export class RollhouseTable extends DiceTable {
  game: GameId = 'rollhouse';
  shooter: number | null = null;
  protected throws3d = true;
  private rollNow = false;
  protected baseRules() { return craps.ROLLHOUSE_RULES; }
  protected shooterSeat() { return this.shooter; }
  /** Next seat round the table that is here to shoot (connected, not leaving). */
  private nextShooter() {
    const order = this.seats.filter(s => s && s.connected && !s.leaving).map(s => s!.seat);
    if (!order.length) { this.shooter = null; return; }
    const after = order.find(i => this.shooter == null || i > this.shooter);
    this.shooter = after ?? order[0];
  }
  /** The shooter is gone for good (stood up, or their reconnection window ran out). */
  private shooterGone() {
    const sh = this.shooter != null ? this.seats[this.shooter] : null;
    return !sh || sh.leaving;
  }
  private announceShooter() {
    const sh = this.shooter != null ? this.seats[this.shooter] : null;
    this.message = sh ? `${sh.name} has the dice` : 'Place your bets';
    this.sub = 'Shooter rolls when ready';
  }
  protected onBettingOpens() {
    if (this.shooterGone()) this.nextShooter();
    this.rollNow = false;
    this.announceShooter();
  }
  /** No roll timer, so never wait on a shooter who left: hand the dice on. A shooter whose connection only
   *  dropped keeps the dice through the reconnection window. */
  protected whileBetting() {
    if (this.phase !== 'betting' || !this.shooterGone()) return;
    const was = this.shooter;
    this.nextShooter();
    if (this.shooter === was) return;
    this.announceShooter();
    const n = this.shooter != null ? this.seats[this.shooter] : null;
    if (n) this.sub = `Dice pass to ${n.name}. Shooter rolls when ready`;
    this.changed();
  }
  protected readyAll() { return this.rollNow || super.readyAll(); }
  protected onGameMessage(c: Client, s: Seat | null, type: string, m?: any) {
    super.onGameMessage(c, s, type, m);
    if (type === 'roll' && s && s.seat === this.shooter && this.phase === 'betting') { this.rollNow = true; }
  }
  protected async playRound() {
    const sh = this.shooter != null ? this.seats[this.shooter] : null;
    const r = await this.throwDice(sh);
    if (r.sevenOut) {
      this.nextShooter();
      const n = this.shooter != null ? this.seats[this.shooter] : null;
      if (n) this.sub = `Dice pass to ${n.name}`;
    }
  }
}
