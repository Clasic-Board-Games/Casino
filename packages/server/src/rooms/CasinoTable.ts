// What every casino table shares: seats (people and bots), the chip bank, the betting window, placing and taking
// down bets, chat, voice seats, the hub listing and the round loop. Each game adds its own rules on top.
import { Room, type AuthContext, type Client } from '@colyseus/core';
import {
  TIERS, GAME_INFO, LIMITS, SEAT_COLORS, initials, rng, toChip,
  type GameId, type Phase, type SeatView, type TableMeta, type TableView, type Tier,
} from '@paper-moon/rules';
import { randomUUID } from 'node:crypto';
import { verifyPlayerToken, type Player } from '../auth.js';
import { bank } from '../bank.js';
import { config } from '../config.js';
import { seatRegistry } from '../registry.js';

export interface Seat {
  seat: number;
  id: string | null;
  name: string;
  bot: boolean;
  color: string;
  fam: string | null;
  sessionId: string | null;
  connected: boolean;
  /** Left the table while bets were still locked on the felt: the seat plays them out, then frees up. */
  leaving: boolean;
  /** Bots carry their own play stack; people use the chip bank. */
  botBank: number;
  bets: Record<string, number>;
  lastNet: number | null;
  /** Spot -> net chips for the last round (for the result toasts). */
  results: Record<string, number> | null;
  /** Last round's bets, for "Same bet". */
  lastBets: Record<string, number>;
  lastChat: number;
  style: 'right' | 'dark' | 'wild';
  /** Craps Bets On/Off call: null = table default, true = working (even on the come-out), false = off. */
  working?: boolean | null;
}

export interface ChatLine { at: number; id: string; name: string; text: string; sys?: boolean }

export interface CreateOptions {
  tier?: Tier;
  name?: string;
  bots?: number;
  betSeconds?: number;
  [k: string]: unknown;
}

const BOT_NAMES = ['Mom', 'Jake', 'Grandpa', 'Nana Jo', 'Grandpa Lou', 'Mia', 'Aunt Liz', 'Uncle Ray', 'Rosa', 'Theo'];
export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, Math.max(0, ms * config.pace)));

/** Friendly default names for tables nobody named. */
const TABLE_NAMES = ['Crescent', 'Starlight', 'Lantern', 'Comet', 'Harbor', 'Orchid', 'Juniper', 'Moonbeam', 'Aurora', 'Nightjar', 'Velvet', 'Meteor', 'Lucky Seven', 'Silver', 'Twilight', 'Halo'];

export abstract class CasinoTable extends Room {
  abstract game: GameId;
  tier: Tier = 'low';
  tableName = '';
  seats: (Seat | null)[] = [];
  watchers = new Map<string, Player>();
  phase: Phase = 'betting';
  deadline: number | null = null;
  betSeconds = 20;
  round = 0;
  message = 'Place your bets';
  sub = '';
  chat: ChatLine[] = [];
  hostId = '';
  wantBots = 2;
  r = rng(Date.now() ^ Math.floor(Math.random() * 1e9));
  protected loopRunning = false;
  protected roundId = '';
  private lastMeta = '';
  private betTimer: NodeJS.Timeout | null = null;
  private broadcastQueued = false;

  /** How many seats this table has. */
  get seatCount() { return GAME_INFO[this.game].seats; }
  get limits() { return LIMITS[this.tier]; }

  // ---- hooks for each game ---------------------------------------------------
  /** Read game options from Create table. */
  protected abstract configure(o: CreateOptions): void;
  /** Can this spot take more chips now? Returns a reason when not. */
  protected abstract cannotBet(seat: Seat, spot: string, amount: number): string | null;
  /** Is this bet rule-locked (can't be taken down)? */
  protected abstract lockReason(seat: Seat, spot: string): string | null;
  /** Bets the bots add this betting window. */
  protected abstract botBets(seat: Seat): Record<string, number>;
  /** Play one round after betting closes; must settle with settleRound(). */
  protected abstract playRound(): Promise<void>;
  /** The game-specific part of the view. */
  protected abstract gameView(you: number | null): Partial<TableView>;
  /** Spots that must reach the table minimum when betting closes (others may be smaller). */
  protected minimumSpots(seat: Seat): string[] { void seat; return []; }
  /** Rounds only start once someone has a bet down (card games); dice keep rolling while players sit. */
  protected needsBetsToStart = true;
  /** How long the result stays up before the next betting window (ms). */
  protected resultMs = 3200;
  /** Extra messages a game listens to. */
  protected onGameMessage(_client: Client, _seat: Seat | null, _type: string, _m: any): void { /* none */ }

  // ---- lifecycle -------------------------------------------------------------
  onCreate(o: CreateOptions) {
    this.tier = TIERS.includes(o?.tier as Tier) ? (o.tier as Tier) : 'low';
    this.betSeconds = Math.max(8, Math.min(60, Math.round(Number(o?.betSeconds) || this.betSeconds)));
    this.wantBots = Math.max(0, Math.min(this.seatCount - 1, Math.round(Number(o?.bots ?? this.wantBots))));
    this.seats = Array.from({ length: this.seatCount }, () => null);
    this.configure(o ?? {});
    const n = String(o?.name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
    this.tableName = n || `${TABLE_NAMES[[...this.roomId].reduce((a, ch) => a + ch.charCodeAt(0), 0) % TABLE_NAMES.length]} table`;
    this.maxClients = this.seatCount + 12;
    this.autoDispose = true;
    this.fillBots();

    this.onMessage('bet', (c, m: { spot: string; amount: number }) => this.placeBet(c, m));
    this.onMessage('press', (c, m: { spot: string }) => this.pressBet(c, m));
    this.onMessage('remove', (c, m: { spot: string; amount?: number }) => this.removeBet(c, m));
    this.onMessage('clear', c => this.clearBets(c));
    this.onMessage('undo', (c, m: { spot: string; amount: number }) => this.removeBet(c, m));
    this.onMessage('rebet', (c, m: { double?: boolean }) => this.rebet(c, !!m?.double));
    this.onMessage('sit', (c, m: { seat?: number }) => this.sitDown(c, m?.seat));
    this.onMessage('stand', c => this.standUp(c));
    this.onMessage('chat', (c, m: { text: string }) => this.say(c, m?.text));
    this.onMessage('ready', c => { const s = this.seatOf(c); if (s && this.phase === 'betting') { this.ready.add(s.id!); this.changed(); } });
    this.onMessage('ping', c => c.send('pong', Date.now()));
    this.onMessage('*', (c, type, m) => this.onGameMessage(c, this.seatOf(c), String(type), m));
    bank.on('changed', this.onBank);
    this.changed();
  }

  onDispose() {
    bank.off('changed', this.onBank);
    seatRegistry.remove(this.roomId);
    if (this.betTimer) clearTimeout(this.betTimer);
  }

  private onBank = (ids: string[]) => { if (this.seats.some(s => s && !s.bot && ids.includes(s.id!))) this.changed(); };

  async onAuth(_c: Client, _o: any, ctx: AuthContext): Promise<Player> {
    return verifyPlayerToken(ctx.token);
  }

  async onJoin(client: Client, options: { watch?: boolean; seat?: number }, player: Player) {
    const existing = this.seats.find(s => s && !s.bot && s.id === player.id);
    if (existing) {
      existing.sessionId = client.sessionId; existing.connected = true; existing.leaving = false;
      this.system(`${existing.name} is back.`);
    } else {
      this.watchers.set(client.sessionId, player);
      if (!options?.watch) await this.trySit(client, player, options?.seat).catch(e => client.send('toast', { text: e.message, error: true }));
    }
    if (!this.hostId) this.hostId = player.id;
    client.send('chat:history', this.chat.slice(-80));
    this.changed();
    this.kick();
  }

  async onLeave(client: Client, consented: boolean) {
    const seat = this.seats.find(s => s?.sessionId === client.sessionId) ?? null;
    this.watchers.delete(client.sessionId);
    if (!seat) return this.changed();
    seat.connected = false;
    if (!consented) {
      this.changed();
      try {
        const back = await this.allowReconnection(client, config.reconnectSeconds);
        seat.sessionId = back.sessionId; seat.connected = true;
        return this.changed();
      } catch { /* gone */ }
      // Only the connection that dropped gives up the seat. If the player already sat back down on a new
      // connection (onJoin moved the seat to it), leaving now would take down their live bets and seat.
      if (seat.sessionId !== client.sessionId || !this.seats.includes(seat)) return this.changed();
    }
    this.leaveSeat(seat);
  }

  // ---- seats -----------------------------------------------------------------
  protected async trySit(client: Client, player: Player, want?: number) {
    if (this.seats.some(s => s && !s.bot && s.id === player.id)) return;
    const w = (await bank.load([player.id], false))[player.id];
    if (!w?.allowed) throw new Error('A parent needs to switch the casino on for you.');
    let i = typeof want === 'number' && want >= 0 && want < this.seatCount && (!this.seats[want] || this.seats[want]!.bot) ? want : -1;
    if (i < 0) i = this.seats.findIndex(s => !s);
    if (i < 0) i = this.seats.findIndex(s => s?.bot && !Object.keys(s.bets).length);
    if (i < 0) throw new Error('This table is full. You can watch until a seat opens.');
    if (this.seats[i]?.bot) {
      const b = this.seats[i]!;
      if (Object.keys(b.bets).length) throw new Error('That seat is still in this round. Try again in a moment.');
      this.system(`${b.name} gives up the seat.`);
    }
    this.seats[i] = this.newSeat(i, player, client.sessionId);
    this.watchers.delete(client.sessionId);
    this.system(`${player.name} sat down.`);
    this.registerSeats();
  }

  private async sitDown(client: Client, seat?: number) {
    const player = this.watchers.get(client.sessionId);
    if (!player) return;
    try { await this.trySit(client, player, seat); } catch (e: any) { client.send('toast', { text: e.message, error: true }); }
    this.changed(); this.kick();
  }

  private standUp(client: Client) {
    const s = this.seatOf(client);
    if (!s) return;
    const player: Player = { id: s.id!, name: s.name, fam: s.fam };
    this.leaveSeat(s);
    if (!this.seats.includes(s)) this.watchers.set(client.sessionId, player);
    this.changed();
  }

  /** A person leaves: take down every bet that isn't locked; locked bets stay until the round settles them. */
  protected leaveSeat(s: Seat) {
    for (const k of Object.keys(s.bets)) {
      if (this.phase === 'betting' && !this.lockReason(s, k)) { bank.unstake(s.id!, s.bets[k]); delete s.bets[k]; }
    }
    if (Object.keys(s.bets).length || this.phase !== 'betting') {
      s.leaving = true; s.connected = false; s.sessionId = null;
      this.system(`${s.name} is leaving after this round.`);
    } else {
      this.seats[s.seat] = null;
      this.system(`${s.name} left.`);
    }
    if (s.id === this.hostId) this.hostId = this.people().find(p => p !== s)?.id ?? '';
    this.registerSeats();
    this.fillBots();
    this.changed();
  }

  protected newSeat(i: number, p: Player, sessionId: string | null): Seat {
    return { seat: i, id: p.id, name: this.uniqueName(p.name), bot: false, color: SEAT_COLORS[i % SEAT_COLORS.length], fam: p.fam, sessionId, connected: true, leaving: false, botBank: 0, bets: {}, lastNet: null, results: null, lastBets: {}, lastChat: 0, style: 'right' };
  }

  protected botSeat(i: number): Seat {
    const used = new Set(this.seats.filter(Boolean).map(s => s!.name));
    const name = BOT_NAMES.find(n => !used.has(n)) ?? `Guest ${i + 1}`;
    const style = (['right', 'right', 'dark', 'wild'] as const)[Math.floor(this.r() * 4)];
    return { seat: i, id: null, name, bot: true, color: SEAT_COLORS[i % SEAT_COLORS.length], fam: null, sessionId: null, connected: true, leaving: false, botBank: this.limits.min * (200 + Math.floor(this.r() * 400)), bets: {}, lastNet: null, results: null, lastBets: {}, lastChat: 0, style };
  }

  /** Keep `wantBots` bots at the table while there are free seats (games can change who gets bots). */
  protected fillBots() {
    const bots = this.seats.filter(s => s?.bot).length;
    const want = this.botTarget();
    if (bots < want) {
      for (let i = 0, added = 0; i < this.seatCount && added < want - bots; i++) if (!this.seats[i]) { this.seats[i] = this.botSeat(i); added++; }
    } else if (bots > want) {
      for (let i = this.seatCount - 1, removed = 0; i >= 0 && removed < bots - want; i--) {
        const s = this.seats[i];
        if (s?.bot && !Object.keys(s.bets).length) { this.seats[i] = null; removed++; }
      }
    }
  }
  protected botTarget() { return Math.min(this.wantBots, this.seatCount - this.people().length); }

  people(): Seat[] { return this.seats.filter((s): s is Seat => !!s && !s.bot); }
  activePeople(): Seat[] { return this.people().filter(s => s.connected); }
  seatOf(c: Client): Seat | null { return this.seats.find(s => s?.sessionId === c.sessionId) ?? null; }

  private uniqueName(name: string) {
    const taken = new Set(this.seats.filter(Boolean).map(s => s!.name));
    let n = name; let k = 2;
    while (taken.has(n)) n = `${name} ${k++}`;
    return n;
  }

  private registerSeats() { seatRegistry.set(this.roomId, this.people().filter(s => !s.leaving).map(s => s.id!)); }

  // ---- bets ------------------------------------------------------------------
  protected bettingOpen(seat: Seat) { void seat; return this.phase === 'betting'; }

  private placeBet(c: Client, m: { spot: string; amount: number }) {
    const s = this.seatOf(c);
    if (!s) return c.send('toast', { text: 'Sit down to bet.', error: true });
    const spot = String(m?.spot ?? '');
    const amount = toChip(Number(m?.amount));
    if (!this.bettingOpen(s)) return c.send('toast', { text: 'Bets are closed for this round.', error: true, spot });
    const why = this.cannotBet(s, spot, amount);
    if (why) return c.send('toast', { text: why, error: true, spot });
    if (!bank.stake(s.id!, amount)) return c.send('toast', { text: 'Not enough chips in your bank for that.', error: true, spot, broke: true });
    s.bets[spot] = (s.bets[spot] ?? 0) + amount;
    this.changed();
    this.kick();
  }

  /** "Press it": double one of your bets (the same chips again on that spot). */
  private pressBet(c: Client, m: { spot: string }) {
    const s = this.seatOf(c);
    if (!s) return;
    const spot = String(m?.spot ?? '');
    const have = s.bets[spot] ?? 0;
    if (!have) return c.send('toast', { text: 'Tap one of your own bets to press it.', error: true, spot });
    if (!this.bettingOpen(s)) return c.send('toast', { text: 'Bets are closed for this round.', error: true, spot });
    const why = this.cannotBet(s, spot, have);
    if (why) return c.send('toast', { text: why, error: true, spot });
    if (!bank.stake(s.id!, have)) return c.send('toast', { text: 'Not enough chips in your bank to press that.', error: true, spot, broke: true });
    s.bets[spot] = have * 2;
    c.send('toast', { text: `Pressed: ${have.toLocaleString('en-US')} more on that bet.`, spot });
    this.changed();
    this.kick();
  }

  private removeBet(c: Client, m: { spot: string; amount?: number }) {
    const s = this.seatOf(c);
    if (!s) return;
    const spot = String(m?.spot ?? '');
    const have = s.bets[spot] ?? 0;
    if (!have) return;
    const lock = this.lockReason(s, spot) ?? (this.bettingOpen(s) ? null : 'Bets are locked once the round starts.');
    if (lock) return c.send('locked', { spot, text: lock });
    const amt = m?.amount == null ? have : Math.min(have, toChip(Number(m.amount)));
    if (amt <= 0) return;
    s.bets[spot] = have - amt;
    if (!s.bets[spot]) delete s.bets[spot];
    bank.unstake(s.id!, amt);
    this.changed();
  }

  private clearBets(c: Client) {
    const s = this.seatOf(c);
    if (!s || !this.bettingOpen(s)) return;
    let kept = 0;
    for (const k of Object.keys(s.bets)) {
      if (this.lockReason(s, k)) { kept++; continue; }
      bank.unstake(s.id!, s.bets[k]); delete s.bets[k];
    }
    if (kept) c.send('locked', { spot: Object.keys(s.bets)[0], text: 'Locked bets stay on the table.' });
    this.changed();
  }

  private rebet(c: Client, double: boolean) {
    const s = this.seatOf(c);
    if (!s || !this.bettingOpen(s)) return;
    const mult = double ? 2 : 1;
    for (const [k, v] of Object.entries(s.lastBets)) {
      const amt = v * mult;
      if (this.cannotBet(s, k, amt)) continue;
      if (!bank.stake(s.id!, amt)) { c.send('toast', { text: 'Not enough chips for the whole bet.', error: true, broke: true }); break; }
      s.bets[k] = (s.bets[k] ?? 0) + amt;
    }
    this.changed();
    this.kick();
  }

  /** Chips a seat can still bet. */
  protected bankOf(s: Seat) { return s.bot ? s.botBank : bank.available(s.id!); }
  protected feltOf(s: Seat) { return Object.values(s.bets).reduce((a, b) => a + b, 0); }

  /** Bots put their chips down. */
  protected placeBotBets() {
    for (const s of this.seats) {
      if (!s?.bot) continue;
      if (s.botBank < this.limits.min * 4) s.botBank += this.limits.min * 200; // bots never run dry
      const add = this.botBets(s);
      for (const [k, v] of Object.entries(add)) { if (v > 0 && v <= s.botBank) { s.bets[k] = (s.bets[k] ?? 0) + v; s.botBank -= v; } }
    }
  }

  /** When betting closes: under-minimum bets go back to the player. */
  protected enforceMinimums() {
    for (const s of this.seats) {
      if (!s) continue;
      for (const k of this.minimumSpots(s)) {
        const a = s.bets[k];
        if (a && a < this.limits.min) {
          delete s.bets[k];
          if (s.bot) s.botBank += a; else { bank.unstake(s.id!, a); this.toSeat(s, { text: `Table minimum is ${this.limits.min}. Your ${k} bet came back.`, error: true }); }
        }
      }
    }
  }

  /**
   * Settle the round. For each seat, feltBefore = chips on the felt when the round started, back = chips returned,
   * the seat's bets afterwards are whatever is still riding. Sends people's results to the chip bank.
   */
  protected async settleRound(rows: { seat: Seat; feltBefore: number; back: number; results: Record<string, number>; note?: string }[]) {
    const out: { playerId: string; feltBefore: number; feltAfter: number; back: number; note?: string }[] = [];
    for (const r of rows) {
      const feltAfter = this.feltOf(r.seat);
      const net = r.back + feltAfter - r.feltBefore;
      r.seat.lastNet = net; r.seat.results = r.results;
      if (r.seat.bot) r.seat.botBank += r.back;
      else out.push({ playerId: r.seat.id!, feltBefore: r.feltBefore, feltAfter, back: r.back, note: r.note });
    }
    await bank.settle(`${this.roomId}-${this.roundId}`, out);
    // People who left wait only for their locked bets.
    for (const s of this.seats) if (s?.leaving && !Object.keys(s.bets).length) { this.seats[s.seat] = null; this.system(`${s.name} left.`); }
    this.registerSeats();
    this.fillBots();
  }

  // ---- round loop ----------------------------------------------------------------
  /** Start the loop if it isn't running. */
  protected kick() {
    if (this.loopRunning) return;
    if (!this.activePeople().length) return;
    if (this.needsBetsToStart && !this.people().some(s => this.feltOf(s) > 0)) return;
    this.loopRunning = true;
    void this.loop().catch(e => console.error(`[${this.game}] loop`, e)).finally(() => { this.loopRunning = false; this.kick(); });
  }

  private async loop() {
    while (this.activePeople().length || this.people().some(s => this.feltOf(s) > 0)) {
      // Betting window.
      this.phase = 'betting';
      this.round++;
      this.roundId = `${this.round}-${randomUUID().slice(0, 8)}`;
      this.ready.clear();
      this.onBettingOpens();
      this.deadline = Date.now() + this.betSeconds * 1000 * config.pace;
      this.changed();
      await this.betWindow();
      this.placeBotBets();
      this.enforceMinimums();
      this.deadline = null;
      if (this.needsBetsToStart && !this.people().some(s => this.feltOf(s) > 0)) {
        // Nobody bet: give the bots' chips back and wait for a bet.
        for (const s of this.seats) if (s?.bot) { s.botBank += this.feltOf(s); s.bets = {}; }
        this.message = 'Place your bets'; this.sub = 'The round starts when someone bets.';
        this.changed();
        return;
      }
      for (const s of this.seats) if (s && !s.bot) s.lastBets = { ...s.bets };
      await this.playRound();
      this.phase = 'result';
      this.changed();
      await sleep(this.resultMs);
      for (const s of this.seats) if (s) s.results = null;
    }
    this.phase = 'betting'; this.deadline = null; this.message = 'Place your bets'; this.sub = '';
    this.changed();
  }

  protected onBettingOpens() { this.message = 'Place your bets'; this.sub = `Bets close in ${this.betSeconds} seconds`; }

  /** Wait for the betting timer, or until every person at the table pressed Ready ("done" message). */
  protected betWindow() {
    return new Promise<void>(resolve => {
      const check = () => {
        if (!this.deadline || Date.now() >= this.deadline || this.readyAll()) { clearInterval(iv); resolve(); }
      };
      const iv = setInterval(check, 200);
    });
  }
  ready = new Set<string>();
  /** Send who pressed Ready to every seat (seat cards and cameras show a Ready badge). */
  protected showReady = false;
  protected readyAll() {
    const ppl = this.activePeople();
    return ppl.length > 0 && ppl.every(s => this.ready.has(s.id!)) && ppl.some(s => this.feltOf(s) > 0);
  }

  // ---- chat ------------------------------------------------------------------
  private say(c: Client, text: unknown) {
    const s = this.seatOf(c);
    const p = s ? { id: s.id!, name: s.name } : this.watchers.get(c.sessionId);
    const t = String(text ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 300);
    if (!p || !t) return;
    if (s) { if (Date.now() - s.lastChat < 600) return; s.lastChat = Date.now(); }
    this.pushChat({ at: Date.now(), id: p.id, name: p.name, text: t });
  }
  protected system(text: string) { this.pushChat({ at: Date.now(), id: '', name: '', text, sys: true }); }
  protected botSay(s: Seat, text: string) { this.pushChat({ at: Date.now(), id: '', name: s.name, text }); }
  private pushChat(l: ChatLine) { this.chat.push(l); if (this.chat.length > 200) this.chat.shift(); this.broadcast('chat', l); }
  protected toSeat(s: Seat, msg: any) { const c = this.clients.find(x => x.sessionId === s.sessionId); c?.send('toast', msg); }

  // ---- views -----------------------------------------------------------------
  /** Something changed: send everyone their view (batched per tick) and update the hub listing. */
  protected changed() {
    if (this.broadcastQueued) return;
    this.broadcastQueued = true;
    setTimeout(() => { this.broadcastQueued = false; this.sendViews(); void this.publishMeta(); }, 0);
  }

  protected seatView(s: Seat): SeatView {
    return {
      seat: s.seat, id: s.id, name: s.name, bot: s.bot, color: s.color, initials: initials(s.name),
      bank: this.bankOf(s), connected: s.connected, bets: s.bets, lastNet: s.lastNet, fam: s.fam, working: s.working ?? null,
      ...(this.showReady && !s.bot && this.phase === 'betting' && this.ready.has(s.id!) ? { ready: true } : {}),
    };
  }

  protected sendViews() {
    for (const c of this.clients) {
      const s = this.seatOf(c);
      const you = s ? s.seat : null;
      const v: TableView = {
        roomId: this.roomId, game: this.game, tier: this.tier, name: this.tableName, phase: this.phase, deadline: this.deadline, betSeconds: this.betSeconds,
        round: this.round, you, watching: !s, seats: this.seats.map(x => (x ? this.seatView(x) : null)), dealer: GAME_INFO[this.game].dealer,
        message: this.message, sub: this.sub, results: s?.results ?? null, hostId: this.hostId,
        ...this.gameView(you),
      };
      c.send('view', v);
    }
  }

  private async publishMeta() {
    const meta: TableMeta = {
      game: this.game, tier: this.tier, name: this.tableName, phase: this.phase,
      seats: this.seats.filter(Boolean).map(s => ({ id: s!.id, name: s!.name, bot: s!.bot, fam: s!.fam })),
      open: this.seats.filter(s => !s || (s.bot && !Object.keys(s.bets).length)).length,
      humans: this.people().filter(s => !s.leaving).length, createdBy: this.hostId, ...this.metaExtra(),
    };
    const key = JSON.stringify(meta);
    if (key === this.lastMeta) return;
    this.lastMeta = key;
    await this.setMetadata(meta);
  }
  protected metaExtra(): Partial<TableMeta> { return {}; }
}
