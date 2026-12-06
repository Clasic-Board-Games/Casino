// Velvet Nine: no-commission Punto Banco on claret velvet. Player and Banker card boxes, the five betting spots
// (Player pair, Player, Tie, Banker, Banker pair), the squeeze for the biggest bettor on each side, the big road
// on the felt and every road in the Roads sheet.
import { baccarat, type TableView } from '@paper-moon/rules';
import { card } from '../cards.js';
import { V, send, spotChips } from '../table.js';
import { modal } from '../ui.js';
import type { Felt } from './index.js';
import { dealt, patch, q, resetDealt } from './util.js';

const LABEL: Record<string, string> = { P: 'Player', B: 'Banker', T: 'Tie', PP: 'Player pair', BP: 'Banker pair', insurance: 'Insurance' };
let peeled: Record<string, number> = {};

function spot(id: string, title: string, pays: string, cls: string) {
  return `<div class="sp bac-${cls}" data-spot="${id}"><span class="lbl">${title}</span><span class="sub">${pays}</span><span class="cz" data-chips="${id}"></span></div>`;
}

function cards(v: TableView, side: 'P' | 'B') {
  const b = v.bac!;
  const cs = b[side];
  const from = dealt(`bac-${v.roomId}-${v.round}-${side}`, cs.length);
  return cs.map((c, i) => card(c, 62, `${i === 2 ? 'side' : ''}${i >= from ? ' deal' : ''}${peeled[side] && i < 2 && !c.r ? ' peel' : ''}`, i)).join('');
}

function roadGrid(cells: { x: number; y: number; html: string }[], cols: number, rows = 6) {
  const shift = Math.max(0, Math.max(0, ...cells.map(c => c.x)) - cols + 1);
  return `<div class="road" style="--c:${cols};--r:${rows}">${cells.filter(c => c.x >= shift && c.y < rows).map(c => `<i style="grid-column:${c.x - shift + 1};grid-row:${c.y + 1}">${c.html}</i>`).join('')}</div>`;
}
function bigRoadHtml(v: TableView, cols: number) {
  return roadGrid(baccarat.bigRoad(v.bac!.hist).map(c => ({ x: c.x, y: c.y, html: `<b class="ring ${c.w}">${c.ties ? `<s>${c.ties > 1 ? c.ties : ''}</s>` : ''}${c.pp ? '<u class="pp"></u>' : ''}${c.bp ? '<u class="bp"></u>' : ''}</b>` })), cols);
}
function beadHtml(v: TableView) {
  return roadGrid(v.bac!.hist.map((h, i) => ({ x: Math.floor(i / 6), y: i % 6, html: `<b class="bead ${h.w}">${h.w === 'T' ? h.pt : h.w === 'P' ? h.pt : h.bt}</b>` })), 14);
}
function derivedHtml(v: TableView, k: 1 | 2 | 3) {
  const cls = k === 1 ? 'eye' : k === 2 ? 'small' : 'roach';
  return roadGrid(baccarat.derivedRoad(v.bac!.hist, k).map(c => ({ x: c.x, y: c.y, html: `<b class="${cls} ${c.red ? 'red' : 'blue'}"></b>` })), 24);
}

export const baccaratFelt: Felt = {
  setup(el) {
    peeled = {};
    resetDealt('bac-');
    el.innerHTML = `<div class="velvet bac">
      <div class="bac-top">
        <div class="shoe" aria-hidden="true"><span></span></div>
        <div class="bac-box P"><div class="bh">PLAYER <b data-pt></b></div><div class="bcards" data-cards="P"></div><div class="sq" data-sq="P"></div></div>
        <div class="bac-mid"><div class="seal">9</div><div class="bac-call" data-call></div></div>
        <div class="bac-box B"><div class="bh">BANKER <b data-bt></b></div><div class="bcards" data-cards="B"></div><div class="sq" data-sq="B"></div></div>
        <div class="discard" aria-hidden="true"></div>
      </div>
      <div class="bac-spots">
        ${spot('PP', 'P PAIR', '11 to 1', 'pp')}
        ${spot('P', 'PLAYER', '1 to 1', 'p')}
        ${spot('T', 'TIE', '8 to 1', 't')}
        ${spot('B', 'BANKER', '1 to 1 · 6 pays half', 'b')}
        ${spot('BP', 'B PAIR', '11 to 1', 'bp')}
      </div>
      <div class="bac-roads"><div data-bigroad></div><button class="soft" data-roads>Roads</button><div class="tally" data-tally></div></div>
    </div>`;
    q(el, '[data-roads]')!.addEventListener('click', () => {
      const v = V;
      if (!v?.bac) return;
      modal(`<h2>Roads</h2><h3>Bead plate</h3>${beadHtml(v)}<h3>Big road</h3>${bigRoadHtml(v, 24)}<h3>Big eye boy</h3>${derivedHtml(v, 1)}<h3>Small road</h3>${derivedHtml(v, 2)}<h3>Cockroach road</h3>${derivedHtml(v, 3)}<p class="note">Roads only show what happened. Every hand is a fresh deal from the shoe.</p>`);
    });
    el.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-squeeze]");
      if (!b) return;
      const side = b.dataset.squeeze as 'P' | 'B';
      peeled[side] = 1;
      b.disabled = true;
      el.querySelectorAll(`[data-cards="${side}"] .card`).forEach(c => c.classList.add('peel'));
      setTimeout(() => send('squeeze', { side }), 900);
    });
  },
  render(v, el) {
    const b = v.bac!;
    if (b.shown === 0 && !b.P.length) peeled = {};
    patch(q(el, '[data-cards="P"]'), cards(v, 'P'));
    patch(q(el, '[data-cards="B"]'), cards(v, 'B'));
    patch(q(el, '[data-pt]'), b.pt == null ? '' : String(b.pt));
    patch(q(el, '[data-bt]'), b.bt == null ? '' : String(b.bt));
    q(el, '.bac-box.P')!.classList.toggle('win', b.w === 'P');
    q(el, '.bac-box.B')!.classList.toggle('win', b.w === 'B');
    patch(q(el, '[data-call]'), b.w ? `<b class="${b.w}">${b.w === 'T' ? 'TIE' : b.w === 'P' ? 'PLAYER' : 'BANKER'}</b>` : b.lastHand ? '<span>Last hand</span>' : '');
    for (const side of ['P', 'B'] as const) {
      const who = b.squeezer[side];
      const turning = v.sub === `shown:${side}`;
      const name = who != null ? v.seats[who]?.name : null;
      patch(q(el, `[data-sq="${side}"]`), turning && who === v.you && !peeled[side]
        ? `<button class="gold" data-squeeze="${side}">Squeeze the ${side === 'P' ? 'Player' : 'Banker'} cards</button>`
        : name && v.phase !== 'betting' ? `<span class="note">Squeeze: ${name}</span>` : '');
    }
    for (const cz of el.querySelectorAll<HTMLElement>('[data-chips]')) patch(cz, spotChips(cz.dataset.chips!, 34, 6));
    const wide = el.clientWidth > 700;
    patch(q(el, '[data-bigroad]'), bigRoadHtml(v, wide ? 30 : 16));
    const n = { P: 0, B: 0, T: 0 }; for (const h of b.hist) n[h.w]++;
    patch(q(el, '[data-tally]'), `<span class="P">P ${n.P}</span><span class="B">B ${n.B}</span><span class="T">T ${n.T}</span>`);
  },
  betLabel: k => LABEL[k] ?? k,
  rules: () => `<h2>Velvet Nine rules</h2>
    <p>Bet on the Player hand, the Banker hand or a Tie. Cards count at face value, tens and pictures count zero, aces one; only the last digit of the total counts. Closest to 9 wins.</p>
    <h3>Payouts (no commission)</h3><p>Player 1 to 1. Banker 1 to 1, except a Banker win with 6 pays half. Tie 8 to 1 (Player and Banker bets push on a tie). Player pair and Banker pair (first two cards) 11 to 1.</p>
    <h3>Third card</h3><p>A natural 8 or 9 on either side stands. Player draws on 0 to 5. If the Player stood, Banker draws on 0 to 5. If the Player drew, Banker follows the standard table: draws on 0-2; on 3 unless the Player's third card was 8; on 4 against 2-7; on 5 against 4-7; on 6 against 6-7; stands on 7.</p>
    <h3>The squeeze</h3><p>The biggest bettor on Player squeezes the Player cards, and the biggest Banker bettor squeezes the Banker cards. Tap Squeeze to peel them open, or the dealer turns them after a few seconds.</p>
    <h3>Shoe and roads</h3><p>Eight decks, cut card near the end. The big road on the felt and the Roads button (bead plate, big eye boy, small road, cockroach road) only record past hands.</p>
    <h3>Taking bets down</h3><p>Drag a bet to the chip rack or off the table. Right-click or long-press takes one chip. Bets lock once the cards come out.</p>
    <p class="note">Play chips only.</p>`,
};
