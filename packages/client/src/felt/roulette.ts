// Tidewheel: the 3D wheel beside a midnight-felt layout (desktop), or the wheel on top of an upright layout (phone).
// Every inside bet sits on a line or corner of the numbers. When betting closes the table dims, a big wheel spins
// for about eight seconds, the number lands in a gold medallion, and then a pop-up shows what each bet paid.
import { fmt, roulette, type TableView } from '@paper-moon/rules';
import { V, spotChips } from '../table.js';
import { esc, signed } from '../ui.js';
import { loanIcon } from '../loans.js';
import type { Felt } from './index.js';
import { fit, patch, q } from './util.js';
import { wheelHtml } from './wheel.js';

type Box = { x: number; y: number; w: number; h: number };
type Mode = 'wide' | 'tall';
const REVEAL_MS = 3200;

/** Where each spot sits on the layout. Wide: numbers run left to right with 0 on the left. Tall: top to bottom. */
function place(s: roulette.Spot, w: roulette.Wheel, mode: Mode): Box {
  if (mode === 'wide') {
    const W = 56, H = 74, X0 = 56;
    const cx = (a: number) => X0 + a * W + W / 2, cy = (b: number) => (2 - b) * H + H / 2;
    switch (s.kind) {
      case 'num': return { x: cx(s.a) - W / 2, y: cy(s.b) - H / 2, w: W, h: H };
      case 'zero': return w === 'euro' ? { x: 0, y: 0, w: X0, h: 3 * H } : s.label === '0' ? { x: 0, y: 1.5 * H, w: X0, h: 1.5 * H } : { x: 0, y: 0, w: X0, h: 1.5 * H };
      case 'zsplit': return { x: X0 / 2 - 10, y: 1.5 * H - 10, w: 20, h: 20 };
      case 'split': return s.a % 1 !== 0 ? { x: cx(s.a) - 9, y: cy(s.b) - H * 0.3, w: 18, h: H * 0.6 } : { x: cx(s.a) - W * 0.3, y: cy(s.b) - 9, w: W * 0.6, h: 18 };
      case 'corner': return { x: cx(s.a) - 10, y: cy(s.b) - 10, w: 20, h: 20 };
      case 'street': return { x: cx(s.a) - W * 0.3, y: 3 * H - 9, w: W * 0.6, h: 18 };
      case 'six': return { x: cx(s.a) - 9, y: 3 * H - 9, w: 18, h: 18 };
      case 'col': return { x: X0 + 12 * W, y: cy(s.b) - H / 2, w: 64, h: H };
      case 'dozen': return { x: X0 + 4 * s.a * W, y: 3 * H + 10, w: 4 * W, h: 48 };
      case 'even': return { x: X0 + 2 * s.a * W, y: 3 * H + 64, w: 2 * W, h: 48 };
    }
  }
  const EW = 46, DW = 40, XN = 86, CW = 96, Z = 40, RH = 32;
  const cx = (b: number) => XN + b * CW + CW / 2, cy = (a: number) => Z + a * RH + RH / 2;
  switch (s.kind) {
    case 'num': return { x: cx(s.b) - CW / 2, y: cy(s.a) - RH / 2, w: CW, h: RH };
    case 'zero': return w === 'euro' ? { x: XN, y: 0, w: 3 * CW, h: Z } : s.label === '0' ? { x: XN, y: 0, w: 1.5 * CW, h: Z } : { x: XN + 1.5 * CW, y: 0, w: 1.5 * CW, h: Z };
    case 'zsplit': return { x: XN + 1.5 * CW - 10, y: Z / 2 - 10, w: 20, h: 20 };
    case 'split': return s.a % 1 !== 0 ? { x: cx(s.b) - CW * 0.3, y: cy(s.a) - 8, w: CW * 0.6, h: 16 } : { x: cx(s.b) - 8, y: cy(s.a) - RH * 0.3, w: 16, h: RH * 0.6 };
    case 'corner': return { x: cx(s.b) - 10, y: cy(s.a) - 10, w: 20, h: 20 };
    case 'street': return { x: XN - 8, y: cy(s.a) - RH * 0.3, w: 16, h: RH * 0.6 };
    case 'six': return { x: XN - 8, y: cy(s.a) - 8, w: 16, h: 16 };
    case 'col': return { x: cx(s.b) - CW / 2, y: Z + 12 * RH, w: CW, h: 34 };
    case 'dozen': return { x: EW, y: Z + 4 * s.a * RH, w: DW, h: 4 * RH };
    case 'even': return { x: 0, y: Z + 2 * s.a * RH, w: EW, h: 2 * RH };
  }
}

const STAGE: Record<Mode, { w: number; h: number; wheel: Box; grid: { x: number; y: number }; head: Box; hist: Box }> = {
  wide: { w: 1320, h: 500, wheel: { x: 14, y: 22, w: 456, h: 456 }, grid: { x: 512, y: 96 }, head: { x: 512, y: 10, w: 792, h: 76 }, hist: { x: 512, y: 446, w: 792, h: 44 } },
  tall: { w: 390, h: 652, wheel: { x: 2, y: 0, w: 184, h: 184 }, grid: { x: 8, y: 188 }, head: { x: 192, y: 8, w: 192, h: 70 }, hist: { x: 192, y: 84, w: 192, h: 96 } },
};

const cls = (n: number) => (roulette.isZero(n) ? 'g' : roulette.REDS.has(n) ? 'r' : 'k');
const px = (b: Box) => `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`;

let built = '';
let mode: Mode = 'wide';
/** Wheel angles now, the spin they show, and what you had on the layout for that spin. */
let wheelSt = { seq: -2, rot: 0, ball: 0 };
let spinBets: Record<string, number> = {};
let revealed = -1, popped = -1;
let revealT = 0;

function spotHtml(s: roulette.Spot, w: roulette.Wheel) {
  const b = place(s, w, mode);
  const num = s.kind === 'num' || s.kind === 'zero';
  const dia = s.key === 'rd' || s.key === 'bk';
  const lbl = !s.label ? '' : dia ? `<span class="lb dia ${s.key}" aria-hidden="true"></span>` : `<span class="lb">${esc(s.label)}</span>`;
  return `<div class="sp ${s.kind}${num ? ` ${cls(s.nums[0])}` : ''}" data-spot="${s.key}" role="button" tabindex="0" aria-label="${esc(s.name)}, pays ${s.pay} to 1" style="${px(b)}">${lbl}<span class="cz" data-chips="${s.key}"></span></div>`;
}

function build(el: HTMLElement, v: TableView) {
  const w = v.rl!.wheel;
  const S = STAGE[mode];
  const box = el.querySelector<HTMLElement>('.rlbox')!;
  box.innerHTML = `<div class="rlstage ${mode}">
    <div class="wb" style="${px(S.wheel)};--f:${(S.wheel.w / 400).toFixed(4)}px" role="img" aria-label="Roulette wheel">${wheelHtml(w, 'rs')}</div>
    <div class="rlhead" style="${px(S.head)}"><div class="rlname">${w === 'euro' ? 'Single zero' : 'Double zero'}<span>${w === 'euro' ? `37 pockets${v.rl!.partage ? ' · La Partage on' : ''}` : '38 pockets · 0 and 00'}</span></div><div class="rlmsg" data-msg></div></div>
    <div class="rlhist" style="${px(S.hist)}"><b>LAST SPINS</b><div data-hist></div></div>
    <div class="rlgrid" style="left:${S.grid.x}px;top:${S.grid.y}px">${roulette.spots(w).map(s => spotHtml(s, w)).join('')}<div class="dolly" data-dolly hidden></div></div>
  </div>`;
  const over = el.querySelector<HTMLElement>('.rlover')!;
  over.innerHTML = `<div class="halo"></div><div class="wb big" role="img" aria-label="The wheel spinning">${wheelHtml(w, 'rb')}</div><div class="medal" data-medal></div><div class="omsg" data-omsg></div>`;
  built = `${w}:${mode}`;
  wheelSt.seq = -2;
}

/** Point the rotor and the ball; with `ms` they turn there over that long. */
function setWheel(root: HTMLElement, ms: number) {
  for (const wb of root.querySelectorAll<HTMLElement>('.wb')) {
    const rot = q(wb, '.rot')!, ring = q(wb, '.bring')!;
    rot.style.transition = ms ? `transform ${ms}ms cubic-bezier(.1,.62,.2,1)` : 'none';
    ring.style.transition = ms ? `transform ${ms}ms cubic-bezier(.04,.5,.14,1)` : 'none';
    if (!ms) void rot.offsetWidth;
    rot.style.transform = `rotate(${wheelSt.rot}deg)`;
    ring.style.transform = `rotate(${wheelSt.ball}deg)`;
  }
}
function ballState(root: HTMLElement, state: 'rest' | 'spin' | 'win', ms = 0) {
  for (const wb of root.querySelectorAll<HTMLElement>('.wb')) {
    for (const [sel, base] of [['.ball', 'ball'], ['.bsh', 'bsh']] as const) {
      const b = q(wb, sel)!;
      b.className = `${base} ${state === 'spin' ? 'spin' : 'rest'}${state === 'win' && base === 'ball' ? ' win' : ''}`;
      b.style.animationDuration = ms ? `${ms}ms` : '';
    }
    const t = q(wb, '.trail')!;
    t.className = `trail${state === 'spin' ? ' spin' : ''}`;
    t.style.animationDuration = ms ? `${ms}ms` : '';
    q(wb, '.rot')!.classList.toggle('fast', state === 'spin');
  }
}

/** Put the wheel on a pocket with no animation (a fresh table, or joining mid-spin). */
function jumpTo(root: HTMLElement, w: roulette.Wheel, pocket: number) {
  const order = roulette.ORDER[w];
  const i = Math.max(0, order.indexOf(pocket));
  wheelSt.rot = -i * (360 / order.length);
  wheelSt.ball = 0;
  setWheel(root, 0);
  ballState(root, 'rest');
}

/** Spin to the winning pocket: the rotor turns clockwise 3+ times, the ball runs 5+ times the other way. */
function spinTo(root: HTMLElement, w: roulette.Wheel, pocket: number, ms: number) {
  const order = roulette.ORDER[w];
  const step = 360 / order.length;
  const i = Math.max(0, order.indexOf(pocket));
  const rot = wheelSt.rot + 360 * 3 + Math.floor(Math.random() * 360);
  const base = rot + i * step;
  const k = Math.ceil((base - (wheelSt.ball - 360 * 5)) / 360);
  wheelSt.rot = rot; wheelSt.ball = base - 360 * k;
  ballState(root, 'rest');
  for (const wb of root.querySelectorAll<HTMLElement>('.wb')) for (const el of wb.querySelectorAll<HTMLElement>('.ball,.bsh,.trail')) void el.offsetWidth;
  ballState(root, 'spin', ms);
  setWheel(root, ms);
}

function medal(n: number, big: boolean) {
  return `<div class="resn ${cls(n)}${big ? ' big' : ''}">${roulette.label(n)}<span>${roulette.colorName(n)}</span></div>`;
}

function showOverlay(el: HTMLElement, on: boolean, camera = false) {
  const over = q(el, '.rlover')!;
  if (on) {
    const r = el.getBoundingClientRect();
    const size = Math.max(200, Math.min(r.width * 0.86, r.height * 1.05, 660));
    const wb = q(over, '.wb')!;
    wb.style.width = wb.style.height = `${size}px`;
    wb.style.setProperty('--f', `${(size / 400).toFixed(4)}px`);
    const halo = q(over, '.halo')!;
    halo.style.width = halo.style.height = `${size * 1.2}px`;
  }
  over.hidden = !on;
  q(over, '.wt')!.classList.toggle('tilt', on && camera);
}

function popup(el: HTMLElement, v: TableView, pocket: number) {
  const pop = q(el, '.rlpop')!;
  const r = roulette.settle(v.rl!.wheel, v.rl!.partage, spinBets, pocket);
  if (!r.staked || v.you == null) { pop.hidden = true; return; }
  const table = v.seats.filter(s => s && s.seat !== v.you && s.lastNet != null).map(s => `<span class="tw ${s!.lastNet! > 0 ? 'w' : 'l'}"><i style="background:${s!.color}">${esc(s!.initials)}</i>${esc(s!.name)} ${signed(s!.lastNet!)}</span>`).join('');
  const win = r.net > 0;
  const fall = win ? Array.from({ length: 14 }, (_, i) => `<i class="fall" style="left:${5 + i * 6.7}%;animation-delay:${(i % 5) * 0.12}s;--c:${['#c8102e', '#1f5fd1', '#178a43', '#1b1d22', '#f2c230'][i % 5]}"></i>`).join('') : '';
  pop.innerHTML = `${fall}<div class="ph">${medal(pocket, false)}<div><div class="ptitle ${win ? 'w' : r.net === 0 ? '' : 'l'}">${win ? `You won ${fmt(r.net)}` : r.net === 0 ? 'You broke even' : 'No win this spin'}</div><div class="note">${esc(roulette.describe(pocket))}</div></div></div>
    ${r.wins.length ? `<div class="wins">${r.wins.map(x => `<div class="wrow"><span>${esc(x.name)}</span><span class="note">${fmt(x.bet)}</span><span class="note">${x.pay}</span><b>+${fmt(x.win)}${x.partage ? ' back' : ''}</b></div>`).join('')}</div>`
      : `<p class="note">Your ${fmt(r.staked)} on the layout was swept. Same bet puts it back in one tap.</p>`}
    <div class="ptot"><span>On the layout <b>${fmt(r.staked)}</b></span><span>Paid back <b>${fmt(r.back)}</b></span><span>Net <b class="${r.net > 0 ? 'win' : r.net < 0 ? 'loss' : ''}">${signed(r.net)}</b></span></div>
    ${v.seats[v.you]?.repaid ? `<div class="loanpaid">${loanIcon}<span><b>${fmt(v.seats[v.you]!.repaid!)}</b> went to your bank loan · you owe <b>${fmt(v.seats[v.you]!.owes ?? 0)}</b></span></div>` : ''}
    ${table ? `<div class="rlwho">${table}</div>` : ''}
    <div class="row"><button class="pri" data-closepop>Back to the table</button><span class="note">Next spin in about ${Math.round(v.rl!.resultMs / 1000 - REVEAL_MS / 1000)} seconds, then ${v.betSeconds} to bet</span></div>`;
  pop.hidden = false;
}

export const rouletteFelt: Felt = {
  setup(el) {
    built = ''; revealed = -1; popped = -1; spinBets = {}; clearTimeout(revealT);
    el.innerHTML = `<div class="rl"><div class="rlbox"></div><div class="rlover" hidden></div><div class="rlpop" role="dialog" aria-label="Spin result" hidden></div></div>`;
    el.addEventListener('click', e => {
      if ((e.target as HTMLElement).closest('[data-closepop]')) q(el, '.rlpop')!.hidden = true;
    });
    el.addEventListener('keydown', e => {
      const sp = (e.target as HTMLElement).closest<HTMLElement>('.sp[data-spot]');
      if (sp && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); sp.click(); }
    });
  },
  render(v, el) {
    const rl = v.rl!;
    const box = q(el, '.rlbox')!;
    const m: Mode = box.clientHeight > box.clientWidth * 1.05 ? 'tall' : 'wide';
    if (m !== mode || built !== `${rl.wheel}:${m}`) { mode = m; build(el, v); }
    const S = STAGE[mode];
    const stage = q(box, '.rlstage')!;
    fit(box, stage, S.w, S.h);

    // ---- the wheel -----------------------------------------------------------------------
    const spin = rl.spin;
    const pocket = spin ? spin.pocket : rl.history[0] ?? 0;
    const me = v.you != null ? v.seats[v.you] : null;
    if (spin && spin.seq !== wheelSt.seq && v.phase === 'dealing') {
      wheelSt.seq = spin.seq;
      spinBets = { ...(me?.bets ?? {}) };
      q(el, '.rlpop')!.hidden = true;
      showOverlay(el, true, true);
      spinTo(el, rl.wheel, spin.pocket, rl.spinMs);
    } else if (wheelSt.seq === -2 || (spin && spin.seq !== wheelSt.seq)) {
      wheelSt.seq = spin?.seq ?? -1;
      jumpTo(el, rl.wheel, pocket);
      if (v.phase === 'result') revealed = popped = wheelSt.seq; // joined after the spin: nothing to reveal
    }
    if (v.phase === 'result' && spin && revealed !== spin.seq) {
      revealed = spin.seq;
      ballState(el, 'win');
      showOverlay(el, true, true);
      clearTimeout(revealT);
      revealT = window.setTimeout(() => {
        showOverlay(el, false);
        if (popped !== spin.seq && V?.rl?.spin?.seq === spin.seq) { popped = spin.seq; popup(el, V, spin.pocket); }
      }, REVEAL_MS);
    }
    if (v.phase === 'betting') {
      if (!q(el, '.rlover')!.hidden) showOverlay(el, false);
      q(el, '.rlpop')!.hidden = true;
      if (spin && wheelSt.seq === spin.seq) ballState(el, 'rest');
    }
    const after = v.phase === 'result' && spin && spin.seq === wheelSt.seq;
    patch(q(el, '[data-medal]'), v.phase === 'result' && spin ? medal(spin.pocket, true) : '');
    patch(q(el, '[data-omsg]'), v.phase === 'dealing' ? '<b class="spin">No more bets</b><span>The ball is spinning</span>'
      : after ? `<b class="res">${esc(roulette.describe(spin!.pocket).split(' · ')[0])}</b><span>${esc(roulette.describe(spin!.pocket).split(' · ').slice(1).join(' · '))}</span>` : '');

    // ---- head, history, layout -----------------------------------------------------------
    patch(q(el, '[data-msg]'), v.phase === 'betting' ? `<b>Place your bets</b>` : v.phase === 'dealing' ? '<b class="spin">No more bets · ball is spinning</b>'
      : `<b class="res">${medal(pocket, false)} ${esc(roulette.describe(pocket).split(' · ')[0])}</b><span>${esc(roulette.describe(pocket).split(' · ').slice(1).join(' · '))}</span>`);
    patch(q(el, '[data-hist]'), rl.history.slice(0, mode === 'wide' ? 18 : 12).map((n, i) => `<i class="hn ${cls(n)}${i === 0 && v.phase === 'result' ? ' new' : ''}">${roulette.label(n)}</i>`).join(''));
    const hitOn = v.phase === 'result' && spin ? spin.pocket : null;
    for (const sp of el.querySelectorAll<HTMLElement>('.rlgrid .sp')) {
      const s = roulette.spot(rl.wheel, sp.dataset.spot!);
      sp.classList.toggle('hit', hitOn != null && !!s?.nums.includes(hitOn));
    }
    for (const cz of el.querySelectorAll<HTMLElement>('.rlgrid [data-chips]')) patch(cz, spotChips(cz.dataset.chips!, mode === 'wide' ? 30 : 24, 3));
    const dolly = q(el, '[data-dolly]')!;
    const ws = hitOn != null ? roulette.spots(rl.wheel).find(s => s.nums.length === 1 && s.nums[0] === hitOn) : null;
    dolly.hidden = !ws;
    if (ws) { const b = place(ws, rl.wheel, mode); dolly.style.left = `${b.x + b.w / 2}px`; dolly.style.top = `${b.y + b.h / 2}px`; }
    q(el, '.rlgrid')!.classList.toggle('closed', v.phase !== 'betting');
  },
  betLabel: k => roulette.betName(k),
  readyButton: () => 'Ready to spin',
  rules: v => `<h2>Tidewheel rules</h2>
    <p>Put chips on the layout while the timer runs (${v.betSeconds} seconds). When the dealer calls no more bets, the wheel spins and the ball drops into one pocket. Every bet that covers that number wins.</p>
    <h3>This table</h3><p>${v.rl!.wheel === 'euro' ? `Single zero: 37 pockets, 1 to 36 and 0.${v.rl!.partage ? ' La Partage is on: on 0, even-money bets (Red, Black, Odd, Even, 1 to 18, 19 to 36) get half back.' : ''}` : 'Double zero: 38 pockets, 1 to 36, 0 and 00.'}</p>
    <h3>Inside bets</h3><p>Straight up (one number) 35 to 1. Split (two numbers, tap the line between them) 17 to 1. Street (three across, tap the outer edge) 11 to 1. Corner (four numbers, tap where they meet) 8 to 1. Six line (two streets) 5 to 1. ${v.rl!.wheel === 'euro' ? 'Trios 0-1-2 and 0-2-3 pay 11 to 1, and First four (0, 1, 2, 3) pays 8 to 1.' : 'Baskets 0-1-2, 0-00-2 and 00-2-3 pay 11 to 1, and the Top line (0, 00, 1, 2, 3) pays 6 to 1.'}</p>
    <h3>Outside bets</h3><p>Columns and dozens 2 to 1. Red, Black, Odd, Even, 1 to 18 and 19 to 36 pay 1 to 1. 0${v.rl!.wheel === 'amer' ? ' and 00 lose' : ' loses'} every outside bet${v.rl!.partage ? ' (half back on even money with La Partage)' : ''}.</p>
    <h3>Table limits</h3><p>Each outside bet must reach the table minimum. Inside chips can be any size. No spot can hold more than the table maximum.</p>
    <h3>Taking bets down</h3><p>Drag a bet to the chip rack or off the layout. Right-click or long-press takes one chip off. Undo, Clear bets, Same bet and Same ×2 sit beside the rack. Bets lock when the dealer calls no more bets.</p>
    <p class="note">Play chips only.</p>`,
};
