// Domeroll (glass dome: everyone bets the same roll, a betting window before each roll) and Rollhouse (a shooter
// throws the dice; the shooter rolls when ready or when the roll timer ends, and the dice pass on a seven out).
import type { Client } from '@colyseus/core';
import { craps, die, type GameId, type TableMeta, type TableView } from '@paper-moon/rules';
import { CasinoTable, sleep, type CreateOptions, type Seat } from './CasinoTable.js';
import { config } from '../config.js';

abstract class DiceTable extends CasinoTable {
  rules!: craps.CrapsRules;
  st: craps.CrapsState = { point: null, climb: [] };
  roll: { d1: number; d2: number; total: number; call: string; seq: number } | null = null;
  history: number[] = [];
  protected needsBetsToStart = false;

  protected configure(o: CreateOptions) {
    this.rules = { ...this.baseRules(), crapless: !!o.crapless, odds: (['345', '2x', '10x'] as craps.OddsMode[]).includes(o.odds as craps.OddsMode) ? (o.odds as craps.OddsMode) : '345' };
  }
  protected abstract baseRules(): craps.CrapsRules;

  protected cannotBet(s: Seat, spot: string, amount: number) { return craps.cannotBet(this.rules, this.st, s.bets, spot, amount, this.tier); }
  protected lockReason(s: Seat, spot: string) { return craps.lockedReason(this.st, s.bets, spot); }
  protected minimumSpots(s: Seat) { return craps.belowMinimum(s.bets, this.tier); }
  protected botBets(s: Seat) { return craps.botBets(this.rules, this.st, s.bets, this.tier, s.botBank, this.r, s.style); }

  /** Throw the dice and settle everyone's bets for this roll. */
  protected async throwDice(shooter: Seat | null) {
    this.phase = 'dealing';
    const d1 = die(this.r); const d2 = die(this.r);
    const before = this.st;
    const callText = craps.call(d1, d2, before.point, this.rules.crapless);
    this.message = shooter ? `${shooter.name} rolls…` : 'The dome pops…';
    this.sub = '';
    this.roll = { d1, d2, total: d1 + d2, call: callText, seq: this.round };
    this.changed();
    await sleep(2600); // the dice tumble on every screen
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
    for (const s of this.seats) if (s?.bot && s.lastNet && Math.abs(s.lastNet) >= this.limits.min * 8 && this.r() < 0.5) this.botSay(s, s.lastNet > 0 ? ['Yes!', 'Pay me!', 'Hot dice!'][Math.floor(this.r() * 3)] : ['Ouch.', 'Next one.', 'Come on, dice.'][Math.floor(this.r() * 3)]);
    return result;
  }

  protected gameView(): Partial<TableView> {
    return { dice: { crapless: this.rules.crapless, odds: this.rules.odds, fieldTwelve: this.rules.fieldTwelve, buyLay: this.rules.buyLay, point: this.st.point, climb: this.st.climb, shooter: this.shooterSeat(), roll: this.roll, history: this.history } };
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
  protected configure(o: CreateOptions) {
    super.configure(o);
    // Betting window 20 s by default, 8 or 12 to play faster.
    this.betSeconds = [8, 12, 20].includes(Number(o.betSeconds)) ? Number(o.betSeconds) : 20;
  }
  protected async playRound() { await this.throwDice(null); }
}

export class RollhouseTable extends DiceTable {
  game: GameId = 'rollhouse';
  shooter: number | null = null;
  /** Roll timer: 0 = the shooter rolls when ready (bots after a short pause). */
  rollTimer = 20;
  private rollNow = false;
  protected baseRules() { return craps.ROLLHOUSE_RULES; }
  protected configure(o: CreateOptions) {
    super.configure(o);
    this.rollTimer = [0, 20, 40].includes(Number(o.rollTimer)) ? Number(o.rollTimer) : 20;
    this.betSeconds = this.rollTimer || 60;
  }
  protected shooterSeat() { return this.shooter; }
  private nextShooter() {
    const order = this.seats.filter(Boolean).map(s => s!.seat);
    if (!order.length) { this.shooter = null; return; }
    const after = order.find(i => this.shooter == null || i > this.shooter);
    this.shooter = after ?? order[0];
  }
  protected onBettingOpens() {
    if (this.shooter == null || !this.seats[this.shooter] || this.seats[this.shooter]!.leaving) this.nextShooter();
    const sh = this.shooter != null ? this.seats[this.shooter] : null;
    this.rollNow = false;
    this.message = sh ? `${sh.name} has the dice` : 'Place your bets';
    this.sub = this.rollTimer ? `Dice roll in ${this.rollTimer} seconds` : sh?.bot ? 'Shooter rolls when bets are down' : 'Shooter rolls when ready';
    // A bot shooter, or no timer and a bot: roll after a short pause.
    if (sh?.bot && !this.rollTimer) setTimeout(() => { this.rollNow = true; }, 7000 * config.pace);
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
