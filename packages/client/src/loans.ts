// Paper Moon Bank on the casino floor: borrow up to 100,000 chips (5% added once), repay any time, and 10% of
// every win pays the loan down. The loan board is public: everyone sees who owes the bank and how much.
import { LOAN_RULES, loanInterest, type LoanLogEntry, type LoanRow } from '@paper-moon/rules';
import { app } from './app.js';
import { bridge } from './launcher-bridge.js';
import { $, $$, esc, fmt, modal, toast } from './ui.js';
import type { Wallet } from './hub.js';

export const loanIcon = '<svg class="bankic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 10l9-6 9 6M5 10v8M19 10v8M9 10v8M15 10v8M3 20h18"/></svg>';
const k = (n: number) => (n >= 100000 ? `${Math.round(n / 1000)}K` : n >= 1000 ? `${Math.round(n / 100) / 10}K` : String(n));
/** The small public "owes 21K" tag for seat cards, chip boards and table lists. */
export const owesTag = (owes?: number, long = false) => (owes ? `<span class="owes" title="Owes the Paper Moon Bank ${fmt(owes)} chips">${long ? `Owes ${fmt(owes)}` : `owes ${k(owes)}`}</span>` : '');

let history: LoanLogEntry[] = [];
let send: (type: string, msg?: unknown) => void = () => {};
let wallet: () => Wallet | null = () => null;

export function initLoans(opts: { send: (type: string, msg?: unknown) => void; wallet: () => Wallet | null }) {
  send = opts.send; wallet = opts.wallet;
  $('#loanBox').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-loan]'); if (!b) return;
    if (b.dataset.loan === 'borrow') borrowModal(); else repayModal();
  });
  $('#owePill').addEventListener('click', () => (wallet()?.loan?.owed ? repayModal() : borrowModal()));
}

export function onLoanHistory(h: LoanLogEntry[]) { history = h; renderLoan(); }
export function onLoaned(r: { ok: boolean; error?: string; action: string; amount: number; interest: number; owed: number }) {
  if (!r.ok) return toast(r.error ?? 'The bank said no.', { error: true });
  toast(r.action === 'borrow' ? `+${fmt(r.amount)} chips added. You owe ${fmt(r.owed)}.` : r.owed ? `Repaid ${fmt(r.amount)}. You owe ${fmt(r.owed)}.` : 'Loan paid off. You are off the Loan board.', { ms: 3600 });
  send('loanHistory');
}

const when = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function renderLoan() {
  const w = wallet(); const box = $('#loanBox'); const pill = $('#owePill');
  const l = w?.loan;
  if (!w || w.allowed === false || w.error || !l) { box.hidden = true; pill.hidden = true; return; }
  box.hidden = false;
  pill.hidden = !l.owed; $('b', pill).textContent = fmt(l.owed);
  const principal = Math.ceil(l.owed / (1 + l.rate));
  const pct = Math.min(100, (100 * principal) / l.limit);
  box.innerHTML = `<div class="lhead">${loanIcon}<h2>Paper Moon Bank</h2><span class="note">Borrow up to ${fmt(l.limit)} chips. ${Math.round(l.rate * 100)}% added once.</span><span class="grow"></span>
      <button class="gold" data-loan="borrow"${l.room < l.min ? ' disabled' : ''}>Borrow chips</button><button data-loan="repay"${l.owed ? '' : ' disabled'}>Repay</button></div>
    <div class="lgrid">
      <div class="lowe">
        ${l.owed ? `<div class="eyebrow coral">YOU OWE THE BANK</div><div class="lamt">${fmt(l.owed)}</div>`
          : `<div class="eyebrow">NO LOAN</div><div class="lamt dim">0</div>`}
        <div class="lmeta"><span>Borrowed ${fmt(principal)} of ${fmt(l.limit)}</span><span>${fmt(l.room)} left to borrow</span></div>
        <div class="lbar"><i style="width:${pct.toFixed(1)}%"></i></div>
        ${l.owed ? `<div class="lauto">${autoIcon}<span>Auto-repay is on: <b>${Math.round(l.autoRepay * 100)}% of every win</b> pays this down until it's cleared.</span></div>
          <div class="note">Everyone can see your loan on the Loan board until it's paid.</div>`
          : `<div class="note" style="margin-top:10px">Take a loan when you need chips. It shows on the public Loan board, and ${Math.round(l.autoRepay * 100)}% of each win pays it back.</div>`}
      </div>
      <div class="lhist"><h3>Loan history</h3>${history.length ? history.slice(0, 5).map(h => `<div class="hrow"><div class="grow"><b>${esc(h.note ?? h.kind)}</b><div class="note">${when(h.at)} · owed after ${fmt(h.owedAfter)}</div></div><b class="${h.kind === 'borrow' ? 'coralt' : 'win'}">${h.kind === 'borrow' ? '+' : '−'}${fmt(h.amount)}</b></div>`).join('') : '<p class="note">No loans yet.</p>'}</div>
    </div>`;
}
const autoIcon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#5fe08b" stroke-width="2" aria-hidden="true"><path d="M4 12a8 8 0 0 1 14-5M20 12a8 8 0 0 1-14 5M18 3v4h-4M6 21v-4h4"/></svg>';

function amountModal(o: { title: string; note: string; pills: [string, number][]; start: number; rows: (a: number) => [string, string, string?][]; check: (a: number) => string; go: (a: number) => string; foot: (a: number) => string; send: (a: number) => void }) {
  const { el, close } = modal(`<h2>${esc(o.title)}</h2><p class="note">${esc(o.note)}</p>
    <div class="lpills">${o.pills.map(([l, v]) => `<button data-v="${v}">${esc(l)}</button>`).join('')}</div>
    <label class="field"><span>Amount</span><input id="lAmt" type="number" min="1" step="100" inputmode="numeric" value="${o.start}"></label>
    <div class="lsum" id="lSum"></div><div class="warn" id="lWarn" hidden></div><p class="note" id="lFoot"></p>
    <div class="row"><button class="soft grow" data-x>Cancel</button><button class="gold grow" id="lGo" style="flex:2"></button></div>`);
  const inp = $<HTMLInputElement>('#lAmt', el);
  const upd = () => {
    const a = Math.max(0, Math.trunc(Number(inp.value) || 0));
    $$('[data-v]', el).forEach(b => b.classList.toggle('on', Number(b.dataset.v) === a));
    $('#lSum', el).innerHTML = o.rows(a).map(([k2, v, c]) => `<div class="kv"><span>${esc(k2)}</span><b class="${c ?? ''}">${esc(v)}</b></div>`).join('');
    const err = o.check(a);
    $('#lWarn', el).hidden = !err; $('#lWarn', el).textContent = err;
    const go = $<HTMLButtonElement>('#lGo', el); go.textContent = o.go(a); go.disabled = !!err;
    $('#lFoot', el).textContent = o.foot(a);
  };
  el.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-v],[data-x],#lGo'); if (!b) return;
    if (b.dataset.v) { inp.value = b.dataset.v; upd(); }
    else if (b.dataset.x != null) close();
    else { const a = Math.trunc(Number(inp.value) || 0); if (!o.check(a)) { o.send(a); close(); } }
  });
  inp.addEventListener('input', upd);
  upd();
}

function borrowModal() {
  const w = wallet(); const l = w?.loan; if (!w || !l) return;
  if (l.room < l.min) return toast(`You are at the ${fmt(l.limit)} loan limit. Pay some back first.`, { error: true });
  const pills: [string, number][] = [1000, 5000, 10000, 25000, 50000].filter(v => v <= l.room).map(v => [fmt(v), v]);
  pills.push([`Max ${fmt(l.room)}`, l.room]);
  amountModal({
    title: 'Borrow chips', note: `The bank adds ${Math.round(l.rate * 100)}% once. Pay it back any time, and ${Math.round(l.autoRepay * 100)}% of each win pays it down for you.`,
    pills, start: Math.min(10000, l.room),
    rows: a => [['Chips added to your bank', `+${fmt(a)}`, 'win'], [`Interest (${Math.round(l.rate * 100)}%, added once)`, `+${fmt(loanInterest(a))}`, 'coralt'],
      ['Total you will owe', fmt(l.owed + a + loanInterest(a))], ['Left to borrow after', fmt(Math.max(0, l.room - a))]],
    check: a => (a < l.min ? `Borrow at least ${fmt(l.min)} chips.` : a > l.room ? `That is over the ${fmt(l.limit)} limit. You can borrow up to ${fmt(l.room)} more right now.` : ''),
    go: a => `Take ${fmt(a)} chips`,
    foot: a => `Your loan shows on the public Loan board as "${app.me?.name ?? 'You'} owes ${fmt(l.owed + a + loanInterest(a))}" until it's paid.`,
    send: a => send('loan', { action: 'borrow', amount: a }),
  });
}

function repayModal() {
  const w = wallet(); const l = w?.loan; if (!w || !l?.owed) return;
  const max = Math.min(w.chips, l.owed);
  if (max <= 0) return toast(w.onFelt ? 'Your chips are on the felt. Repay when the round is over.' : 'You have no chips to pay back with right now.', { error: true });
  const half = Math.round(max / 2);
  const pills: [string, number][] = [1000, 5000].filter(v => v < max).map(v => [fmt(v), v]);
  if (half > 0 && half < max) pills.push([`Half ${fmt(half)}`, half]);
  pills.push([`${max === l.owed ? 'Pay it all' : 'All I have'} ${fmt(max)}`, max]);
  amountModal({
    title: 'Repay the bank', note: 'Chips come out of your bank. Pay some or all of it, any time.', pills, start: Math.min(5000, max),
    rows: a => [['From your bank', `−${fmt(a)}`, 'coralt'], ['Bank after', fmt(w.chips - a)], ['Still owed after', fmt(Math.max(0, l.owed - a)), l.owed - a <= 0 ? 'win' : '']],
    check: a => (a < 1 ? 'Pick an amount to repay.' : a > w.chips ? `You only have ${fmt(w.chips)} chips to bet with right now.` : a > l.owed ? `You only owe ${fmt(l.owed)}.` : ''),
    go: a => (a >= l.owed ? 'Pay off my loan' : `Repay ${fmt(a)}`),
    foot: () => 'Paid off loans leave the Loan board right away.',
    send: a => send('loan', { action: 'repay', amount: a }),
  });
}

/** The public Loan board (Chip boards panel, Loans tab). */
export function loanBoardHtml(rows: LoanRow[]) {
  if (!rows.length) return '<p class="note">Nobody owes the bank right now.</p>';
  const total = rows.reduce((a, r) => a + r.owed, 0);
  return `<p class="note">Everyone on the site can see who owes the bank. A loan leaves the board once it's paid.</p>
    <div class="lbtop note"><span>${rows.length} ${rows.length === 1 ? 'player' : 'players'} with a loan out</span><b class="coralt">${fmt(total)} owed in all</b></div>
    ${rows.map(r => {
      const pct = Math.min(100, Math.round((100 * r.paid) / Math.max(1, r.paid + r.owed)));
      return `<div class="lrow${r.playerId === app.me?.id ? ' me' : ''}">${bridge.avatarImg(r.playerId, r.displayName, 32)}
        <div class="grow"><div class="row"><b class="grow">${esc(r.displayName)}</b><b class="coralt">${fmt(r.owed)}</b></div>
        <div class="note">${esc(r.familyName ?? '')} · borrowed ${fmt(r.borrowed)}${r.since ? ` · ${new Date(r.since).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : ''}</div>
        <div class="lpaid"><i style="width:${pct}%"></i></div><div class="note tiny">${fmt(r.paid)} paid back</div></div></div>`;
    }).join('')}`;
}
export { LOAN_RULES };
