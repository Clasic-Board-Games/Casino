// Showdown Hold'em: hold'em against the house on a half-moon table with six seats. Per seat (NJ layout) Trips
// nearest the dealer, Ante = Blind side by side, Play nearest the player. Check / Play 4x-3x before the flop,
// Check / Play 2x on the flop, Fold / Play 1x on the river; 40 second decisions; optional suggested play.
import { LIMITS, type TableView } from '@paper-moon/rules';
import { card } from '../cards.js';
import { saveSetting, settings } from '../launcher.js';
import { V, send, seatChips } from '../table.js';
import { esc, toast } from '../ui.js';
import type { Felt } from './index.js';
import { dealt, fit, patch, q, resetDealt } from './util.js';

const W = 1000; const H = 620;
/** A wider, flatter stage for a phone held sideways (short screens), so the table fills the felt. */
const SW = 1600; const SH = 540;
let short = false;
const LABEL: Record<string, string> = { ante: 'Ante', blind: 'Blind', trips: 'Trips', play: 'Play' };
const BTN: Record<string, string> = { check: 'Check', play4: 'Play 4×', play3: 'Play 3×', play2: 'Play 2×', play1: 'Play 1×', fold: 'Fold' };
const LEGAL: Record<string, string[]> = { pre: ['check', 'play3', 'play4'], flop: ['check', 'play2'], river: ['fold', 'play1'] };

function seatPos(i: number, n: number) {
  const a = (32 + (116 * i) / (n - 1)) * Math.PI / 180;
  if (short) return { x: SW / 2 + 700 * Math.cos(a), y: -30 + 440 * Math.sin(a), rot: 0 };
  return { x: W / 2 + 430 * Math.cos(a), y: -60 + 520 * Math.sin(a), rot: (a * 180) / Math.PI - 90 };
}

function seatHtml(v: TableView, i: number) {
  const s = v.seats[i];
  const p = seatPos(i, v.seats.length);
  const mine = i === v.you;
  const h = v.holdem!.seats[i];
  const from = h?.hole ? dealt(`he-${v.roomId}-${v.round}-${i}`, h.hole.length) : 0;
  const ante = s?.bets.ante ?? 0;
  const blindGhost = !s?.bets.blind && ante && v.phase === 'betting';
  const res = h?.result;
  return `<div class="heseat${mine ? ' me' : ''}${h?.folded ? ' folded' : ''}${s ? '' : ' open'}" style="left:${p.x}px;top:${p.y}px;--rot:${p.rot}deg;--seat:${s?.color ?? '#e0b04f'}">
    <div class="hespots">
      <div class="sp trips" ${mine ? 'data-spot="trips"' : ''}><span class="lbl">TRIPS</span>${seatChips(i, 'trips', 24)}</div>
      <div class="pair">
        <div class="sp ante" ${mine ? 'data-spot="ante"' : ''}><span class="lbl">ANTE</span>${seatChips(i, 'ante', 28)}</div>
        <span class="eq">=</span>
        <div class="sp blind" ${mine ? 'data-spot="ante"' : ''}><span class="lbl">BLIND</span>${seatChips(i, 'blind', 28)}${blindGhost ? `<span class="ghost">${ante.toLocaleString('en-US')}</span>` : ''}</div>
      </div>
      <div class="sp play"><span class="lbl">PLAY</span>${seatChips(i, 'play', 28)}</div>
    </div>
    <div class="hecol"><div class="hole">${h?.hole ? h.hole.map((c, j) => card(c, 44, j >= from ? 'deal' : '', j)).join('') : ''}</div>
    ${res ? `<div class="heres ${res.net > 0 ? 'win' : res.net < 0 ? 'loss' : ''}"><b>${esc(res.hand)}</b>${res.outcome === 'fold' ? ' · fold' : ''}</div>` : h?.acted && !h.folded && v.holdem!.street !== 'show' ? '<div class="heres">✓</div>' : ''}
    </div><div class="plate">${s ? esc(s.name) + (s.bot ? ' · bot' : '') : 'Open seat'}</div>
  </div>`;
}

export const holdemFelt: Felt = {
  setup(el) {
    resetDealt('he-');
    el.innerHTML = `<div class="felt-he"><div class="stage he" data-stage>
      <div class="hedealer"><div class="hand" data-dealer></div><span class="dhand" data-dhand></span></div>
      <div class="board" data-board></div>
      <div class="hecall" data-hecall></div>
      <div class="shuffler" aria-hidden="true"></div><div class="discard" aria-hidden="true"></div><div class="tray" aria-hidden="true"></div>
      <div class="limitsign" data-limit></div>
      <div class="arcs"><b>DEALER QUALIFIES WITH A PAIR OR BETTER</b><span>Blind pays: Royal 500 · Straight flush 50 · Quads 10 · Full house 3 · Flush 3 to 2 · Straight 1 to 1</span></div>
      <div data-seats></div>
    </div></div>`;
  },
  render(v, el) {
    const he = v.holdem!;
    const box = q(el, '.felt-he')!; const stage = q(el, '[data-stage]')!;
    const wasShort = short;
    short = box.clientHeight < 340 && box.clientWidth > box.clientHeight * 2;
    stage.classList.toggle('short', short);
    if (short !== wasShort) q(el, '[data-seats]')!.innerHTML = '';
    fit(box, stage, short ? SW : W, short ? SH : H);
    const dc = he.dealer ?? [];
    const df = dealt(`he-${v.roomId}-${v.round}-dealer`, dc.filter(c => c.r).length);
    patch(q(el, '[data-dealer]'), dc.map((c, j) => card(c, 52, c.r && j >= df ? 'flip' : '', j)).join(''));
    patch(q(el, '[data-dhand]'), he.dealerHand ? `${esc(he.dealerHand)}${he.qualifies === false ? ' · does not qualify' : ''}` : '');
    const bf = dealt(`he-${v.roomId}-${v.round}-board`, he.board.length);
    patch(q(el, '[data-board]'), Array.from({ length: 5 }, (_, j) => he.board[j] ? card(he.board[j], 58, j >= bf ? 'deal' : '', j - bf) : '<div class="slot"></div>').join(''));
    patch(q(el, '[data-hecall]'), he.street === 'pre' ? 'Before the flop' : he.street === 'flop' ? 'The flop' : he.street === 'river' ? 'Turn and river' : '');
    patch(q(el, '[data-seats]'), v.seats.map((_, i) => seatHtml(v, i)).join(''));
    patch(q(el, '[data-limit]'), `<b>${LIMITS[v.tier].label.toUpperCase()}</b><span>Trips on every table</span>`);
  },
  actions(v) {
    const he = v.holdem!;
    const tog = `<label class="hinttog"><input type="checkbox" data-act="suggest" ${settings.suggest ? 'checked' : ''}> Suggested play</label>`;
    if (v.you == null) return '';
    const h = he.seats[v.you];
    const l = LEGAL[he.street];
    if (!h || !l || h.folded || h.play || h.acted) return tog;
    const sug = settings.suggest ? he.suggest : null;
    return l.map(a => `<button data-act="d-${a}" class="${a.startsWith('play') ? 'coral' : ''}${a === sug ? ' hint' : ''}">${BTN[a]}</button>`).join('') + tog;
  },
  onAction(act, b) {
    if (act.startsWith('d-')) { send('decide', { action: act.slice(2) }); b.closest('#acts')?.querySelectorAll('button').forEach(x => ((x as HTMLButtonElement).disabled = true)); }
    if (act === 'suggest') { const on = (b as HTMLInputElement).checked; saveSetting('suggest', on); toast(on ? 'Suggested play on: the suggested button glows gold.' : 'Suggested play off.'); document.dispatchEvent(new Event('rerack')); }
    void V;
  },
  readyButton: () => 'Deal',
  betLabel: k => LABEL[k] ?? k,
  rules: () => `<h2>Showdown Hold'em rules</h2>
    <p>Hold'em against the dealer. Put out an Ante and an equal Blind (tap the Ante; the Blind matches it), plus an optional Trips bet. You and the dealer each get two cards and share five board cards.</p>
    <h3>Decisions</h3><p>Before the flop: Check, or Play 3× or 4× your Ante. After the flop (if you checked): Check or Play 2×. After the turn and river (if you checked twice): Play 1× or Fold. You get 40 seconds for each decision.</p>
    <h3>Showdown</h3><p>Best five-card hand wins. The dealer needs a pair or better to qualify; if not, the Ante pushes. Play pays 1 to 1 when you win. The Blind pays only when you win: royal flush 500 to 1, straight flush 50 to 1, four of a kind 10 to 1, full house 3 to 1, flush 3 to 2, straight 1 to 1, anything else pushes. Ties push everything except Trips.</p>
    <h3>Trips</h3><p>Pays on your final hand win or lose: royal 50, straight flush 40, quads 30, full house 8, flush 7, straight 4, three of a kind 3 to 1.</p>
    <h3>Suggested play</h3><p>Turn it on to see the suggested move glow gold.</p>
    <p class="note">Play chips only.</p>`,
};
