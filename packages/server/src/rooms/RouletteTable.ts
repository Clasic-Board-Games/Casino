// Tidewheel: roulette with a betting window before each spin (30 seconds by default), an 8-second spin that every
// screen watches, then a long result pause so people can see the number and their winnings before the next round.
// Single zero (La Partage on by default) or double zero, picked at Quick Seat or Create table.
import { roulette, type GameId, type TableMeta, type TableView } from '@paper-moon/rules';
import { CasinoTable, sleep, type CreateOptions, type Seat } from './CasinoTable.js';
import { config } from '../config.js';

export const SPIN_MS = 8200;
export const RESULT_MS = 12000;

export class RouletteTable extends CasinoTable {
  game: GameId = 'tidewheel';
  wheel: roulette.Wheel = 'euro';
  partage = true;
  spin: { pocket: number; seq: number } | null = null;
  history: number[] = [];
  protected needsBetsToStart = false;
  protected resultMs = RESULT_MS;

  protected configure(o: CreateOptions) {
    this.wheel = o.wheel === 'amer' ? 'amer' : 'euro';
    this.partage = this.wheel === 'euro' && o.partage !== false && o.partage !== '0';
    this.betSeconds = [15, 20, 30, 45].includes(Number(o.betSeconds)) ? Number(o.betSeconds) : 30;
    // A made-up recent history so the board isn't empty at a new table.
    this.history = Array.from({ length: 10 }, () => roulette.spin(this.wheel, this.r));
  }

  protected cannotBet(s: Seat, spot: string, amount: number) { return roulette.cannotBet(this.wheel, s.bets, spot, amount, this.tier); }
  protected lockReason() { return null; }
  protected minimumSpots(s: Seat) { return roulette.belowMinimum(this.wheel, s.bets); }
  protected botBets(s: Seat) { return roulette.botBets(this.wheel, this.tier, s.botBank, this.r, s.style); }

  protected onBettingOpens() { this.message = 'Place your bets'; this.sub = `No more bets in ${this.betSeconds} seconds`; }

  protected async playRound() {
    this.phase = 'dealing';
    const pocket = roulette.spin(this.wheel, this.r);
    this.spin = { pocket, seq: this.round };
    this.message = 'No more bets';
    this.sub = 'The ball is spinning';
    this.changed();
    await sleep(SPIN_MS + 400);
    const rows = [];
    for (const s of this.seats) {
      if (!s) continue;
      const feltBefore = this.feltOf(s);
      if (!feltBefore) continue;
      const r = roulette.settle(this.wheel, this.partage, s.bets, pocket);
      s.bets = {};
      rows.push({ seat: s, feltBefore, back: r.back, results: r.results, note: `${this.tableName} · ${roulette.label(pocket)}` });
    }
    this.history = [pocket, ...this.history].slice(0, 30);
    this.message = roulette.describe(pocket).split(' · ')[0];
    this.sub = `Next spin in ${Math.round(this.resultMs / 1000)} seconds`;
    // Seat cards show last round's net; clear it for seats that sat this spin out.
    for (const s of this.seats) if (s && !rows.some(r => r.seat === s)) { s.lastNet = null; s.results = null; }
    await this.settleRound(rows);
    this.deadline = Date.now() + this.resultMs * config.pace;
    for (const s of this.seats) if (s?.bot && s.lastNet && s.lastNet >= this.limits.min * 10 && this.r() < 0.5) this.botSay(s, ['Yes!', 'Pay me!', 'Lucky number!'][Math.floor(this.r() * 3)]);
  }

  protected gameView(): Partial<TableView> {
    return { rl: { wheel: this.wheel, partage: this.partage, spin: this.spin, spinMs: SPIN_MS, resultMs: this.resultMs, history: this.history.slice(0, 18) } };
  }
  protected metaExtra(): Partial<TableMeta> { return { wheel: this.wheel }; }
}
