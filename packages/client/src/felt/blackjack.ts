// Velvet Ace: six-deck blackjack on red velvet. Seven seats on the arc (first base on the dealer's left), each
// with its main circle and the Twins and Flash side spots. Hit / Stand / Double / Split / Surrender, insurance on
// an ace, basic-strategy hints (on for kids and for a player's first 50 hands), watch + queue when full.
import { type TableView } from '@paper-moon/rules';
import { card } from '../cards.js';
import { hintsOn, saveSetting, settings } from '../launcher.js';
import { V, send, seatChips } from '../table.js';
import { esc, toast } from '../ui.js';
import type { Felt } from './index.js';
import { dealt, fit, patch, q, resetDealt } from './util.js';

const W = 1000; const H = 580;
const LABEL: Record<string, string> = { main: 'Bet', twins: 'Twins', flash: 'Flash', insurance: 'Insurance', double: 'Double', split: 'Split' };
const ACT: Record<string, string> = { hit: 'Hit', stand: 'Stand', double: 'Double', split: 'Split', surrender: 'Surrender' };
const RES: Record<string, string> = { blackjack: 'Blackjack!', win: 'Win', push: 'Push', lose: 'Lose', bust: 'Bust', surrender: 'Surrendered' };
let insAnswered = -1;

function seatPos(i: number, n: number) {
  const a = (35 + (110 * i) / (n - 1)) * Math.PI / 180;
  return { x: W / 2 + 455 * Math.cos(a), y: -110 + 560 * Math.sin(a) };
}

/** Moves the seat at `you` legal right now (mirrors the server's rules; the server has the last word). */
function legal(v: TableView): string[] {
  const bj = v.bj!;
  if (!bj.turn || bj.turn.seat !== v.you) return [];
  const hs = bj.hands[v.you!] ?? [];
  const h = hs[bj.turn.hand];
  if (!h || h.done) return [];
  const out = ['hit', 'stand'];
  const two = h.cards.length === 2;
  const bank = v.seats[v.you!]?.bank ?? 0;
  const val = (r: number) => (r === 1 ? 11 : Math.min(10, r));
  if (two && bank >= h.bet) out.push('double');
  if (two && val(h.cards[0].r) === val(h.cards[1].r) && hs.length < 4 && bank >= h.bet) out.push('split');
  if (two && hs.length === 1 && bj.rules.surrender) out.push('surrender');
  return out;
}

function seatHtml(v: TableView, i: number) {
  const bj = v.bj!;
  const s = v.seats[i];
  const p = seatPos(i, v.seats.length);
  const mine = i === v.you;
  const hs = bj.hands[i] ?? [];
  const turn = bj.turn?.seat === i;
  const hands = hs.map((h, k) => {
    const from = dealt(`bj-${v.roomId}-${v.round}-${i}-${k}`, h.cards.length);
    const active = turn && bj.turn!.hand === k;
    return `<div class="bjh${active ? ' active' : ''}${h.res ? ` r-${h.res}` : ''}">
      <span class="tot${h.total > 21 ? ' bust' : ''}">${h.total ? (h.soft && h.total < 21 && !h.done ? `${h.total - 10}/${h.total}` : h.total) : ''}${h.res ? ` · ${RES[h.res] ?? h.res}` : ''}</span>
      <div class="hand fan">${h.cards.map((c, j) => card(c, 46, `${j >= from ? 'deal' : ''}${h.doubled && j === 2 ? ' sideways' : ''}`, j)).join('')}</div>
      ${hs.length > 1 ? `<span class="hbet">${h.bet.toLocaleString('en-US')}</span>` : ''}</div>`;
  }).join('');
  const side = bj.side[i]?.msg;
  return `<div class="bjseat${mine ? ' me' : ''}${turn ? ' turn' : ''}${s ? '' : ' open'}" style="left:${p.x}px;top:${p.y}px;--seat:${s?.color ?? '#e7c56b'}">
    <div class="bjhands">${hands}</div>
    <div class="bjspots">
      <div class="sp side tw" ${mine ? 'data-spot="twins"' : ''}><span class="lbl">TWINS</span>${seatChips(i, 'twins', 22)}</div>
      <div class="sp main" ${mine ? 'data-spot="main"' : ''}><span class="lbl">${mine && !s?.bets.main ? 'BET' : ''}</span>${seatChips(i, 'main', 34)}${seatChips(i, 'insurance', 20) ? `<span class="ins">${seatChips(i, 'insurance', 20)}</span>` : ''}</div>
      <div class="sp side fl" ${mine ? 'data-spot="flash"' : ''}><span class="lbl">FLASH</span>${seatChips(i, 'flash', 22)}</div>
    </div>
    ${side ? `<div class="sidemsg">${esc(side)}</div>` : ''}
    <div class="plate">${s ? esc(s.name) + (s.bot ? ' · bot' : '') : 'Open seat'}</div>
  </div>`;
}

export const blackjackFelt: Felt = {
  setup(el) {
    resetDealt('bj-');
    insAnswered = -1;
    el.innerHTML = `<div class="velvet bjbox"><div class="stage bj" data-stage>
      <div class="bjdealer"><div class="hand" data-dealer></div><span class="tot" data-dtot></span></div>
      <div class="shoe" aria-hidden="true"><span></span></div><div class="discard" aria-hidden="true"></div><div class="tray" aria-hidden="true"></div>
      <div class="arcs"><b data-bjpays></b><span data-bjrule></span><i>Insurance pays 2 to 1</i></div>
      <div data-seats></div>
      <div class="bjqueue" data-queue></div>
    </div></div>`;
  },
  render(v, el) {
    const bj = v.bj!;
    const box = q(el, '.bjbox')!; const stage = q(el, '[data-stage]')!;
    fit(box, stage, W, H);
    const df = dealt(`bj-${v.roomId}-${v.round}-dealer`, bj.dealer.length);
    patch(q(el, '[data-dealer]'), bj.dealer.map((c, j) => card(c, 58, j >= df ? 'deal' : '', j)).join(''));
    patch(q(el, '[data-dtot]'), bj.dealerTotal != null && bj.dealer.length ? String(bj.dealerTotal) : '');
    patch(q(el, '[data-bjpays]'), `BLACKJACK PAYS ${bj.rules.bjPays.replace(':', ' TO ')}`);
    patch(q(el, '[data-bjrule]'), `Dealer ${bj.rules.h17 ? 'hits' : 'stands on all'} soft 17 · ${bj.rules.decks} decks`);
    patch(q(el, '[data-seats]'), v.seats.map((_, i) => seatHtml(v, i)).join(''));
    patch(q(el, '[data-queue]'), bj.queue.length ? `Queue: ${bj.queue.map(esc).join(', ')}` : '');
    // Hint glow on the suggested button.
    const hint = hintsOn() && bj.hint ? bj.hint : null;
    document.querySelectorAll<HTMLElement>('#acts [data-act]').forEach(b => b.classList.toggle('hint', b.dataset.act === `act-${hint}`));
    if (v.phase === 'betting') insAnswered = -1;
  },
  actions(v) {
    const bj = v.bj!;
    if (v.you == null) return '';
    if (bj.insurance && v.seats[v.you]?.bets.main && insAnswered !== v.round && bj.insured[v.you] == null) {
      return `<span class="note">Dealer shows an ace.</span><button class="gold" data-act="ins-yes">Insurance</button><button data-act="ins-no">No insurance</button>`;
    }
    const l = legal(v);
    const hint = hintsOn() && bj.hint ? bj.hint : null;
    const tog = `<label class="hinttog"><input type="checkbox" data-act="hints" ${hintsOn() ? 'checked' : ''}> Hints</label>`;
    if (!l.length) return tog;
    return l.map(a => `<button data-act="act-${a}" class="${a === 'hit' || a === 'stand' ? 'big' : ''}${a === hint ? ' hint' : ''}">${ACT[a]}</button>`).join('') + tog;
  },
  onAction(act, b, v) {
    if (act.startsWith('act-')) { send('act', { action: act.slice(4) }); b.closest('#acts')?.querySelectorAll('button').forEach(x => ((x as HTMLButtonElement).disabled = true)); }
    if (act === 'ins-yes' || act === 'ins-no') { insAnswered = v.round; send('insurance', { take: act === 'ins-yes' }); document.dispatchEvent(new Event('rerack')); }
    if (act === 'hints') { const on = (b as HTMLInputElement).checked; saveSetting('hints', on); toast(on ? 'Hints on: the suggested move glows gold.' : 'Hints off.'); if (V) blackjackFelt.render(V, document.querySelector('#felt')!); }
    void settings;
  },
  readyButton: () => 'Deal me in',
  betLabel: k => LABEL[k] ?? k,
  rules: v => {
    const r = v.bj!.rules;
    return `<h2>Velvet Ace rules</h2>
    <p>Beat the dealer without going over 21. Pictures count 10, aces 1 or 11. ${r.decks} decks, reshuffled at the cut card.</p>
    <h3>Table rules</h3><p>Blackjack pays ${r.bjPays.replace(':', ' to ')}. Dealer ${r.h17 ? 'hits' : 'stands on'} soft 17 and peeks for blackjack with an ace or ten showing. Double on any first two cards, also after a split. Split pairs up to four hands; split aces get one card each. ${r.surrender ? 'Late surrender gives back half your bet.' : ''} Insurance (half your bet) pays 2 to 1 when the dealer shows an ace.</p>
    <h3>Twins</h3><p>Your first two cards are a pair: mixed colour 6 to 1, same colour 12 to 1, same suit 25 to 1.</p>
    <h3>Flash</h3><p>Your two cards plus the dealer's upcard as a poker hand: flush 5 to 1, straight 10 to 1, three of a kind 30 to 1, straight flush 40 to 1, suited trips 100 to 1.</p>
    <h3>Hints</h3><p>With Hints on, the basic-strategy move glows gold. They start on for kid accounts and a player's first 50 hands.</p>
    <h3>Full table</h3><p>Watch and join the queue; you sit down when a seat opens.</p>
    <p class="note">Play chips only.</p>`;
  },
};
