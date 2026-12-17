// The chip bank rules, in memory. The real bank lives in the launcher (Game-Launcher server/casino.js);
// this copy runs the dev launcher (packages/launcher-mock) and the game server when no launcher is set up.
// Play money only: chips are never sold, bought or cashed out.

export const BANK_RULES = { start: 10000, topUpTo: 5000, rescue: 1000, streak: [100, 150, 200, 300, 400, 500, 1000] };
/** Paper Moon Bank: borrow up to `limit` (borrowed and unpaid), `rate` added once, `autoRepay` of each win pays it down. */
export const LOAN_RULES = { limit: 100000, rate: 0.05, autoRepay: 0.1, min: 100 };
/** Chips still borrowed behind what someone owes (without the interest). */
export const loanPrincipal = (owed: number) => Math.ceil(owed / (1 + LOAN_RULES.rate));
/** The most someone owing `owed` can still borrow. */
export const loanRoom = (owed: number) => Math.max(0, LOAN_RULES.limit - loanPrincipal(owed));
export const loanInterest = (amount: number) => Math.round(amount * LOAN_RULES.rate);
/** What a winning result of `win` pays toward a loan of `owed`. */
export const autoRepayOf = (win: number, owed: number) => (win > 0 && owed > 0 ? Math.min(owed, Math.floor(win * LOAN_RULES.autoRepay)) : 0);

export interface LoanSummary { owed: number; borrowed: number; paid: number; since: string | null; room: number; limit: number; rate: number; autoRepay: number; min: number }
export interface LoanLogEntry { kind: 'borrow' | 'repay' | 'auto'; amount: number; owedAfter: number; note: string | null; at: string }
export interface LoanRow { playerId: string; displayName: string; familyName: string; color?: string; owed: number; borrowed: number; paid: number; since: string | null }

export interface WalletSummary {
  allowed: boolean; chips: number; streak: number; checkedInToday: boolean; nextStreakBonus: number; streakTable: number[];
  canTopUp: boolean; topUpTo: number; toppedUpToday: boolean; canRescue: boolean; rescue: number; rescuedToday: boolean;
  checkin?: { bonus: number; day: number } | null;
  /** Paper Moon Bank loan (missing from an older launcher: treat as no loan). */
  loan?: LoanSummary;
}
export interface LedgerEntry { delta: number; balance: number; reason: string; note: string | null; at: string }
export interface BoardRow { playerId: string; displayName: string; familyName: string; value: number; color?: string; owes?: number }

interface W { chips: number; streak: number; lastCheckin: string | null; lastTopup: string | null; lastRescue: string | null; ledger: LedgerEntry[]; name: string; fam: string;
  owed: number; borrowed: number; paid: number; since: string | null; loans: LoanLogEntry[] }

export interface SettleReply { balances: Record<string, number>; loans?: Record<string, number>; repaid?: Record<string, number>; duplicate?: boolean }
const fmtN = (n: number) => Math.round(n).toLocaleString('en-US');

export class MemoryChipBank {
  private w = new Map<string, W>();
  private refs = new Map<string, SettleReply>();
  constructor(private now = () => Date.now()) {}
  private day(offset = 0) { return new Date(this.now() - offset * 864e5).toISOString().slice(0, 10); }
  private get(id: string, name = 'Player', fam = 'Family'): W {
    let x = this.w.get(id);
    if (!x) { x = { chips: BANK_RULES.start, streak: 0, lastCheckin: null, lastTopup: null, lastRescue: null, ledger: [], name, fam, owed: 0, borrowed: 0, paid: 0, since: null, loans: [] }; this.w.set(id, x); this.log(x, BANK_RULES.start, 'welcome', 'First time in the casino'); }
    return x;
  }
  private log(x: W, delta: number, reason: string, note: string | null) { x.ledger.unshift({ delta, balance: x.chips, reason, note, at: new Date(this.now()).toISOString() }); x.ledger.length = Math.min(x.ledger.length, 100); }
  private move(x: W, delta: number, reason: string, note: string | null) { const c = Math.max(0, x.chips + delta); const real = c - x.chips; x.chips = c; if (real) this.log(x, real, reason, note); return real; }
  private bonus(day: number) { const s = BANK_RULES.streak; return s[Math.min(s.length, Math.max(1, day)) - 1]; }

  name(id: string, name: string, fam?: string) { const x = this.get(id, name, fam); x.name = name; if (fam) x.fam = fam; }

  summary(id: string): WalletSummary {
    const x = this.get(id); const t = this.day();
    const streak = x.lastCheckin === t || x.lastCheckin === this.day(1) ? x.streak : 0;
    return {
      allowed: true, chips: x.chips, streak, checkedInToday: x.lastCheckin === t, nextStreakBonus: this.bonus(streak + 1), streakTable: BANK_RULES.streak,
      canTopUp: x.lastTopup !== t && x.chips < BANK_RULES.topUpTo, topUpTo: BANK_RULES.topUpTo, toppedUpToday: x.lastTopup === t,
      canRescue: x.lastRescue !== t && x.chips === 0, rescue: BANK_RULES.rescue, rescuedToday: x.lastRescue === t,
      loan: { owed: x.owed, borrowed: x.borrowed, paid: x.paid, since: x.since, room: loanRoom(x.owed), ...LOAN_RULES },
    };
  }
  private loanLog(x: W, kind: LoanLogEntry['kind'], amount: number, note: string) {
    x.loans.unshift({ kind, amount, owedAfter: x.owed, note, at: new Date(this.now()).toISOString() }); x.loans.length = Math.min(x.loans.length, 100);
  }
  private payLoan(x: W, amount: number, kind: LoanLogEntry['kind'], note: string) {
    const pay = Math.min(Math.max(0, Math.trunc(amount)), x.owed);
    if (!pay) return 0;
    x.owed -= pay; x.paid += pay;
    if (!x.owed) { x.borrowed = 0; x.paid = 0; x.since = null; }
    this.loanLog(x, kind, pay, x.owed ? note : `${note} · paid off`);
    return pay;
  }
  borrow(id: string, amount: number): { ok: boolean; error?: string; borrowed?: number; interest?: number; owed?: number } {
    const x = this.get(id); const a = Math.trunc(Number(amount)); const room = loanRoom(x.owed);
    if (!Number.isFinite(a) || a < LOAN_RULES.min) return { ok: false, error: `Borrow at least ${fmtN(LOAN_RULES.min)} chips.` };
    if (a > room) return { ok: false, error: room ? `You can borrow up to ${fmtN(room)} more right now (limit ${fmtN(LOAN_RULES.limit)}).` : `You are at the ${fmtN(LOAN_RULES.limit)} loan limit. Pay some back first.` };
    const fee = loanInterest(a);
    if (!x.owed) { x.borrowed = 0; x.paid = 0; x.since = new Date(this.now()).toISOString(); }
    x.owed += a + fee; x.borrowed += a;
    this.move(x, a, 'loan', `Borrowed from the bank · owe ${fmtN(a + fee)}`);
    this.loanLog(x, 'borrow', a + fee, `Borrowed ${fmtN(a)} (+${fmtN(fee)} interest)`);
    return { ok: true, borrowed: a, interest: fee, owed: x.owed };
  }
  repay(id: string, amount: number): { ok: boolean; error?: string; paid?: number; owed?: number } {
    const x = this.get(id); const a = Math.trunc(Number(amount));
    if (!x.owed) return { ok: false, error: 'You don’t owe the bank anything.' };
    if (!Number.isFinite(a) || a < 1) return { ok: false, error: 'Pick how much to pay back.' };
    const pay = Math.min(a, x.owed);
    if (pay > x.chips) return { ok: false, error: `You only have ${fmtN(x.chips)} chips in your bank.` };
    this.move(x, -pay, 'repay', 'Paid back to the bank');
    this.payLoan(x, pay, 'repay', 'Repaid by hand');
    return { ok: true, paid: pay, owed: x.owed };
  }
  loanBoard(): LoanRow[] {
    return [...this.w.entries()].filter(([, x]) => x.owed > 0).map(([id, x]) => ({ playerId: id, displayName: x.name, familyName: x.fam, owed: x.owed, borrowed: x.borrowed, paid: x.paid, since: x.since }))
      .sort((a, b) => b.owed - a.owed);
  }
  loanHistory(id: string) { return this.get(id).loans.slice(0, 25); }
  checkin(id: string): { bonus: number; day: number } | null {
    const x = this.get(id); const t = this.day();
    if (x.lastCheckin === t) return null;
    const day = x.lastCheckin === this.day(1) ? x.streak + 1 : 1;
    x.streak = day; x.lastCheckin = t;
    const bonus = this.bonus(day);
    this.move(x, bonus, 'streak', `Daily streak · day ${day}`);
    return { bonus, day };
  }
  claim(id: string, kind: string): { ok: boolean; error?: string; added?: number } {
    const x = this.get(id); const t = this.day();
    if (kind === 'topup') {
      if (x.lastTopup === t) return { ok: false, error: 'You already took today’s top-up. Next one tomorrow.' };
      if (x.chips >= BANK_RULES.topUpTo) return { ok: false, error: 'The top-up is for banks under 5,000.' };
      x.lastTopup = t; return { ok: true, added: this.move(x, BANK_RULES.topUpTo - x.chips, 'topup', 'Daily top-up · back up to 5,000') };
    }
    if (kind === 'rescue') {
      if (x.lastRescue === t) return { ok: false, error: 'You already took today’s rescue grant. Next one tomorrow.' };
      if (x.chips > 0) return { ok: false, error: 'The rescue grant is for when your bank is at zero.' };
      x.lastRescue = t; return { ok: true, added: this.move(x, BANK_RULES.rescue, 'rescue', 'Rescue grant') };
    }
    return { ok: false, error: 'Unknown claim.' };
  }
  settle(ref: string, entries: { playerId: string; delta: number; note?: string }[]): SettleReply {
    const seen = this.refs.get(ref);
    if (seen) return { ...seen, duplicate: true };
    const reply: SettleReply = { balances: {}, loans: {}, repaid: {} };
    for (const e of entries) {
      const x = this.get(e.playerId);
      const win = this.move(x, Math.trunc(e.delta), 'table', e.note ?? null);
      const pay = Math.min(autoRepayOf(win, x.owed), x.chips);
      if (pay > 0) {
        this.move(x, -pay, 'repay', `Auto-repay · 10% of a ${fmtN(win)} win`);
        this.payLoan(x, pay, 'auto', `Auto-repay · 10% of a ${fmtN(win)} win`);
        reply.repaid![e.playerId] = (reply.repaid![e.playerId] ?? 0) + pay;
      }
      reply.balances[e.playerId] = x.chips; reply.loans![e.playerId] = x.owed;
    }
    this.refs.set(ref, reply);
    return reply;
  }
  leaderboard(board: 'chips' | 'win', fam: string | null): BoardRow[] {
    const weekAgo = this.now() - 7 * 864e5;
    return [...this.w.entries()].filter(([, x]) => !fam || x.fam === fam).map(([id, x]) => ({
      playerId: id, displayName: x.name, familyName: x.fam, owes: x.owed,
      value: board === 'chips' ? x.chips : Math.max(0, ...x.ledger.filter(l => l.reason === 'table' && Date.parse(l.at) > weekAgo).map(l => l.delta)),
    })).filter(r => board === 'chips' || r.value > 0).sort((a, b) => b.value - a.value).slice(0, 50);
  }
  history(id: string) { return this.get(id).ledger.slice(0, 25); }
}
