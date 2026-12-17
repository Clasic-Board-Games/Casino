// One chip bank view for every table on this server. The launcher owns the wallets; this keeps, per player:
//   known   the launcher's last balance
//   unsent  table results queued for the launcher but not confirmed yet
//   onFelt  chips sitting on bets at any table right now
// so available = known + unsent - onFelt, and a player can't bet the same chips at two tables.
// Each finished round is written to disk, then sent to the launcher (signed, idempotent on its ref) until it
// is confirmed, so a launcher restart never loses chips. See docs/launcher-sync.md "Chip bank".
import { MemoryChipBank, autoRepayOf, type BoardRow, type LedgerEntry, type LoanLogEntry, type LoanRow, type SettleReply, type WalletSummary } from '@paper-moon/rules';
import { createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';

export function signBody(body: string, secret: string, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

/** net = what this server expects the wallet to move after auto-repay (kept on disk, ignored by the launcher). */
export interface SettleEntry { playerId: string; delta: number; note?: string; net?: number }
export type LoanReply = { ok: boolean; error?: string; borrowed?: number; interest?: number; owed?: number; paid?: number; wallet: WalletSummary };
export interface Backend {
  wallets(ids: string[], checkin: boolean): Promise<Record<string, WalletSummary>>;
  claim(id: string, kind: string): Promise<{ ok: boolean; error?: string; added?: number; wallet: WalletSummary }>;
  settle(ref: string, entries: SettleEntry[]): Promise<SettleReply>;
  leaderboard(id: string, board: 'chips' | 'win', scope: 'family' | 'site'): Promise<{ rows: BoardRow[]; familyName?: string }>;
  history(id: string): Promise<LedgerEntry[]>;
  loan(id: string, action: 'borrow' | 'repay', amount: number): Promise<LoanReply>;
  loans(): Promise<LoanRow[]>;
  loanHistory(id: string): Promise<LoanLogEntry[]>;
}

export class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

/** The launcher's signed chip bank calls (Game-Launcher docs/LAUNCHER_SYNC.md "Casino chip bank"). */
export class LauncherBackend implements Backend {
  constructor(private apiUrl: string, private secret: string, private gameId: string) {}
  private async post<T>(p: string, payload: unknown): Promise<T> {
    const body = JSON.stringify(payload);
    const r = await fetch(`${this.apiUrl.replace(/\/+$/, '')}/v1/casino/${p}`, {
      method: 'POST', body,
      headers: { 'content-type': 'application/json', 'x-game-id': this.gameId, 'x-game-signature': signBody(body, this.secret) },
      signal: AbortSignal.timeout(10_000),
    });
    const data: any = await r.json().catch(() => ({}));
    if (!r.ok && !((p === 'claim' || p === 'loan') && r.status === 409)) throw new HttpError(r.status, data?.error ?? `Launcher answered ${r.status}`);
    return data as T;
  }
  async wallets(ids: string[], checkin: boolean) { return (await this.post<{ wallets: Record<string, WalletSummary> }>('wallets', { playerIds: ids, checkin })).wallets; }
  claim(id: string, kind: string) { return this.post<any>('claim', { playerId: id, kind }); }
  settle(ref: string, entries: SettleEntry[]) { return this.post<SettleReply>('settle', { ref, entries: entries.map(({ net: _n, ...e }) => e) }); }
  leaderboard(id: string, board: 'chips' | 'win', scope: 'family' | 'site') { return this.post<{ rows: BoardRow[]; familyName?: string }>('leaderboard', { playerId: id, board, scope }); }
  async history(id: string) { return (await this.post<{ entries: LedgerEntry[] }>('history', { playerId: id })).entries; }
  loan(id: string, action: 'borrow' | 'repay', amount: number) { return this.post<LoanReply>('loan', { playerId: id, action, amount }); }
  async loans() { return (await this.post<{ rows: LoanRow[] }>('loans', {})).rows; }
  async loanHistory(id: string) { return (await this.post<{ loans?: LoanLogEntry[] }>('history', { playerId: id })).loans ?? []; }
}

/** No launcher configured (local dev, tests): the same rules in memory. */
export class MemoryBackend implements Backend {
  bank = new MemoryChipBank();
  names = new Map<string, { name: string; fam: string | null }>();
  async wallets(ids: string[], checkin: boolean) {
    const out: Record<string, WalletSummary> = {};
    for (const id of ids) {
      const n = this.names.get(id); if (n) this.bank.name(id, n.name, n.fam ?? undefined);
      const c = checkin ? this.bank.checkin(id) : null;
      out[id] = { ...this.bank.summary(id), checkin: c };
    }
    return out;
  }
  async claim(id: string, kind: string) { return { ...this.bank.claim(id, kind), wallet: this.bank.summary(id) }; }
  async settle(ref: string, entries: SettleEntry[]) { return this.bank.settle(ref, entries); }
  async leaderboard(id: string, board: 'chips' | 'win', scope: 'family' | 'site') {
    const fam = scope === 'family' ? this.names.get(id)?.fam ?? null : null;
    return { rows: this.bank.leaderboard(board, fam) };
  }
  async history(id: string) { return this.bank.history(id); }
  async loan(id: string, action: 'borrow' | 'repay', amount: number) {
    return { ...(action === 'borrow' ? this.bank.borrow(id, amount) : this.bank.repay(id, amount)), wallet: this.bank.summary(id) };
  }
  async loans() { return this.bank.loanBoard(); }
  async loanHistory(id: string) { return this.bank.loanHistory(id); }
}

interface Pending { ref: string; entries: SettleEntry[]; at: number; attempts: number; nextAt: number; seq: number }
const backoff = (n: number) => Math.min(3600_000, 3000 * 2 ** n);

export class Bank extends EventEmitter {
  known = new Map<string, number>();
  unsent = new Map<string, number>();
  onFelt = new Map<string, number>();
  /** What each player owes the bank (launcher's last word, minus auto-repay of unsent wins). */
  owedMap = new Map<string, number>();
  summaries = new Map<string, WalletSummary>();
  private queue: Pending[] = [];
  private seq = 0;
  private dir: string;
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(public backend: Backend, dataDir = config.dataDir) {
    super();
    this.dir = path.join(dataDir, 'chips');
  }

  async start(intervalMs = 2000) {
    await fs.mkdir(path.join(this.dir, 'failed'), { recursive: true });
    for (const f of (await fs.readdir(this.dir)).filter(f => f.endsWith('.json')).sort()) {
      try {
        const p = JSON.parse(await fs.readFile(path.join(this.dir, f), 'utf8')) as Pending;
        p.nextAt = 0; this.seq = Math.max(this.seq, p.seq + 1); this.queue.push(p);
        for (const e of p.entries) this.unsent.set(e.playerId, (this.unsent.get(e.playerId) ?? 0) + (e.net ?? e.delta));
      } catch { /* broken file: leave it for a person */ }
    }
    this.queue.sort((a, b) => a.seq - b.seq);
    this.timer = setInterval(() => void this.flush(), intervalMs);
    void this.flush();
  }
  stop() { if (this.timer) clearInterval(this.timer); }

  available(id: string) { return Math.max(0, (this.known.get(id) ?? 0) + (this.unsent.get(id) ?? 0) - (this.onFelt.get(id) ?? 0)); }
  felt(id: string) { return this.onFelt.get(id) ?? 0; }
  owed(id: string) { return this.owedMap.get(id) ?? 0; }
  private noteWallet(id: string, s: WalletSummary) {
    this.known.set(id, s.chips);
    this.summaries.set(id, s);
    // Unsent wins may still auto-repay; the launcher's figure is the truth once they are confirmed.
    if (!this.queue.some(p => p.entries.some(e => e.playerId === id))) this.owedMap.set(id, s.loan?.owed ?? 0);
  }

  /** Load (and with checkin, pay today's streak bonus for) players' wallets. */
  async load(ids: string[], checkin = false): Promise<Record<string, WalletSummary>> {
    const w = await this.backend.wallets(ids, checkin);
    for (const [id, s] of Object.entries(w)) {
      if (!s.allowed) continue;
      this.noteWallet(id, s);
    }
    this.emit('changed', Object.keys(w));
    return w;
  }

  /** Put chips on the felt. False when the player doesn't have them. */
  stake(id: string, amount: number): boolean {
    if (amount <= 0 || amount > this.available(id)) return false;
    this.onFelt.set(id, this.felt(id) + amount);
    this.emit('changed', [id]);
    return true;
  }
  /** Take chips back off the felt (bet removed, or returned unplayed). */
  unstake(id: string, amount: number) {
    this.onFelt.set(id, Math.max(0, this.felt(id) - amount));
    this.emit('changed', [id]);
  }

  /**
   * Settle one round: for each player, feltBefore = chips they had on the felt going in, feltAfter = chips still on the
   * felt afterwards, back = chips that came back to them. The launcher's balance moves by back + feltAfter - feltBefore.
   */
  async settle(ref: string, rows: { playerId: string; feltBefore: number; feltAfter: number; back: number; note?: string }[]): Promise<Record<string, number>> {
    const entries: SettleEntry[] = [];
    const repaid: Record<string, number> = {};
    for (const r of rows) {
      this.onFelt.set(r.playerId, Math.max(0, this.felt(r.playerId) - r.feltBefore + r.feltAfter));
      const delta = Math.round(r.back + r.feltAfter - r.feltBefore);
      if (!delta) continue;
      // Paper Moon Bank: 10% of a win pays the loan (the launcher does the same when it settles).
      const pay = autoRepayOf(delta, this.owed(r.playerId));
      if (pay) { repaid[r.playerId] = pay; this.owedMap.set(r.playerId, this.owed(r.playerId) - pay); }
      const net = delta - pay;
      entries.push({ playerId: r.playerId, delta, note: r.note, ...(pay ? { net } : {}) });
      this.unsent.set(r.playerId, (this.unsent.get(r.playerId) ?? 0) + net);
    }
    this.emit('changed', rows.map(r => r.playerId));
    if (!entries.length) return repaid;
    const p: Pending = { ref, entries, at: Date.now(), attempts: 0, nextAt: 0, seq: this.seq++ };
    const file = path.join(this.dir, `${String(p.seq).padStart(10, '0')}-${ref.replace(/[^\w.-]/g, '_')}.json`);
    await fs.writeFile(file + '.tmp', JSON.stringify(p)).then(() => fs.rename(file + '.tmp', file)).catch(() => {});
    this.queue.push(p);
    void this.flush();
    return repaid;
  }

  /** Borrow or repay at the Paper Moon Bank. Table results go first so the launcher sees the real bank. */
  async loan(id: string, action: 'borrow' | 'repay', amount: number): Promise<LoanReply> {
    await this.flush();
    if (action === 'repay' && amount > this.available(id)) {
      return { ok: false, error: this.felt(id) ? 'Some of those chips are on the felt. Take bets down or wait for the round.' : 'You don’t have that many chips.', wallet: this.summaries.get(id)! };
    }
    const r = await this.backend.loan(id, action, amount);
    if (r.wallet) this.noteWallet(id, r.wallet);
    this.emit('changed', [id]);
    return r;
  }

  async claim(id: string, kind: 'topup' | 'rescue') {
    // Top-up and rescue look at the launcher's balance, so send any table results first.
    await this.flush();
    if (this.felt(id) > 0 && kind === 'rescue') return { ok: false, error: 'Take your bets down first: the rescue grant is for an empty bank.' };
    const r = await this.backend.claim(id, kind);
    if (r.wallet) this.noteWallet(id, r.wallet);
    this.emit('changed', [id]);
    return r;
  }

  /** Send queued results in order. Retries with back-off; a refused result (4xx) moves to failed/. */
  async flush() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length) {
        const p = this.queue[0];
        if (p.nextAt > Date.now()) break;
        try {
          const r = await this.backend.settle(p.ref, p.entries);
          this.done(p, r.balances, r.loans);
        } catch (e: any) {
          const st = e?.status as number | undefined;
          if (st && st >= 400 && st < 500 && ![408, 425, 429].includes(st)) {
            await this.moveFile(p, true);
            this.queue.shift();
            for (const x of p.entries) this.unsent.set(x.playerId, (this.unsent.get(x.playerId) ?? 0) - (x.net ?? x.delta));
            console.warn(`[bank] launcher refused ${p.ref}: ${e.message}`);
          } else {
            p.attempts++; p.nextAt = Date.now() + backoff(p.attempts);
            break;
          }
        }
      }
    } finally { this.busy = false; }
  }

  async pending() { return this.queue.length; }

  private done(p: Pending, balances: Record<string, number>, loans?: Record<string, number>) {
    this.queue.shift();
    for (const x of p.entries) {
      this.unsent.set(x.playerId, (this.unsent.get(x.playerId) ?? 0) - (x.net ?? x.delta));
      if (balances?.[x.playerId] != null) this.known.set(x.playerId, balances[x.playerId]);
      // An older launcher sends no loans: keep our own figure.
      if (loans?.[x.playerId] != null && !this.queue.some(q => q.entries.some(e => e.playerId === x.playerId))) this.owedMap.set(x.playerId, loans[x.playerId]);
    }
    void this.moveFile(p, false);
    this.emit('changed', p.entries.map(e => e.playerId));
  }
  private async moveFile(p: Pending, failed: boolean) {
    const name = `${String(p.seq).padStart(10, '0')}-${p.ref.replace(/[^\w.-]/g, '_')}.json`;
    if (failed) await fs.rename(path.join(this.dir, name), path.join(this.dir, 'failed', name)).catch(() => {});
    else await fs.rm(path.join(this.dir, name), { force: true }).catch(() => {});
  }
}

export const bank = new Bank(config.launcher.apiUrl
  ? new LauncherBackend(config.launcher.apiUrl, config.launcher.resultSecret, config.gameId)
  : new MemoryBackend());
