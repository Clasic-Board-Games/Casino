// The table screen every casino game shares: top bar, timer, felt, chip rack, seat list with everyone's bets,
// chat, voice, bet placing and taking down (tap a spot to bet; drag a bet to the rack or off the table to take it
// down; right-click or long-press takes one chip off; Undo and Clear; locked bets shake with a lock).
import { GAME_INFO, LIMITS, chipStack, fmt, type GameId, type TableView, rackChips } from '@paper-moon/rules';
import type { Room } from 'colyseus.js';
import { app } from './app.js';
import { stack, rackChip } from './chips.js';
import { felts, type Felt } from './felt/index.js';
import { getWallet } from './hub.js';
import { av } from './launcher-av.js';
import { bridge } from './launcher-bridge.js';
import { saveSetting, settings } from './launcher.js';
import { authed, forget, remember } from './net.js';
import { $, $$, esc, modal, onLongPress, signed, toast } from './ui.js';
import { loanIcon, owesTag } from './loans.js';
import { applyCasinoLooks, chipLookOf, onCasinoLooks } from './looks.js';
import { voice } from './voice.js';
import { FELT_GAMES, dev as devCams, setBetNames, camSlot, clearCams, fillCams, placeFeltCams } from './cams.js';
import { RoomEvent } from 'livekit-client';

let room: Room | null = null;
export let V: TableView | null = null;
let felt: Felt | null = null;
let chip = settings.chip || 25;
/** This round's bets in the order placed, for Undo. */
let undo: { spot: string; amount: number }[] = [];
let lastRound = -1;
let chat: { id: string; name: string; text: string; sys?: boolean }[] = [];
let timerT = 0;

export const tableRoom = () => room;
export const send = (type: string, m?: unknown) => room?.send(type, m);
export const mySeat = () => (V && V.you != null ? V.seats[V.you] : null);

let joinSeq = 0;
export async function openTable(roomId: string, watch = false) {
  if (room?.roomId === roomId) { location.hash = 'table'; return; }
  // Only the latest open wins: a double tap or two seat replies must never leave two table connections
  // running, or views from both interleave and your bets seem to vanish and come back.
  const my = ++joinSeq;
  await leaveTable();
  let r: Room;
  try {
    r = await authed().joinById(roomId, { watch });
  } catch (e: any) { if (my === joinSeq) toast(e.message ?? 'Could not join that table.', { error: true }); return; }
  if (my !== joinSeq || room) { void r.leave(true).catch(() => {}); return; }
  room = r;
  attach(room);
  location.hash = 'table';
}

export async function resumeTable(r: Room) { room = r; attach(r); location.hash = 'table'; }

function attach(r: Room) {
  remember(r);
  chat = []; undo = []; V = null; felt = null; lastRound = -1;
  $('#felt').innerHTML = ''; $('#tchat').innerHTML = '';
  r.onMessage('view', (v: TableView) => { if (room === r) onView(v); });
  r.onMessage('toast', (m: { text: string; error?: boolean; spot?: string; broke?: boolean }) => {
    toast(m.text, { error: m.error });
    if (m.spot) shake(m.spot, false);
    if (m.broke) offerBank();
  });
  r.onMessage('locked', (m: { spot: string; text: string }) => { shake(m.spot, true); toast(m.text, { error: true }); });
  r.onMessage('chat:history', (l: any[]) => { chat = l; renderChat(); });
  r.onMessage('chat', (l: any) => { chat.push(l); if (chat.length > 120) chat.shift(); renderChat(); if (!document.body.classList.contains('talk') && !l.sys) $('#chatBtn').classList.add('ping'); });
  r.onMessage('pong', () => {});
  r.onLeave(async code => {
    if (room !== r) return;
    // A dropped connection (phone locked, app switched, Wi-Fi blip): rejoin the same seat with the reconnection
    // token while the server still holds it, so the seat and every bet on it stay yours.
    if (code > 1000 && code !== 4000 && await rejoin(r)) return;
    if (room !== r) return;
    room = null; V = null; forget(); bridge.setTable(null); clearCams(); void voice.leave();
    if (code > 1000 && code !== 4000) toast('Lost the table connection.', { error: true });
    location.hash = 'floor';
  });
}

/** Try to get back into a dropped table for about 50 seconds (the server holds the seat for 60). */
async function rejoin(r: Room): Promise<boolean> {
  toast('Connection lost. Reconnecting…');
  for (const wait of [500, 1000, 2000, 3000, 5000, 8000, 13000, 18000]) {
    await new Promise(res => setTimeout(res, wait));
    if (room !== r) return true; // you left or opened another table meanwhile
    try {
      const nr = await authed().reconnect(r.reconnectionToken);
      if (room !== r) { void nr.leave(true).catch(() => {}); return true; }
      room = nr;
      attach(nr);
      toast('Back at the table.');
      return true;
    } catch { /* not back yet */ }
  }
  return false;
}

export async function leaveTable() {
  if (!room) return;
  const r = room; room = null; V = null;
  forget(); bridge.setTable(null); clearCams();
  await voice.leave();
  await r.leave(true).catch(() => {});
}

function onView(v: TableView) {
  const fresh = !V || V.game !== v.game;
  V = v;
  if (fresh) setupGame(v.game);
  if (v.round !== lastRound && v.phase === 'betting') { undo = []; lastRound = v.round; }
  document.body.dataset.game = v.game;
  applyCasinoLooks(v);
  document.body.classList.toggle('watching', v.watching);
  renderTop(v);
  felt!.render(v, $('#felt'));
  renderRack(v);
  renderSeats(v);
  void syncVoice(v);
  bridge.setTable({ id: v.roomId, name: v.name, status: v.phase === 'betting' ? 'waiting' : 'playing', openSeats: v.seats.filter(s => !s).length });
  // Roulette shows its own winnings pop-up after the number is revealed.
  if (v.you != null && v.phase === 'result' && v.results && v.game !== 'tidewheel') showResults(v);
}

/** Every felt redraw (views, hints, phone tabs, resizes) puts the seat cameras straight back. */
function withCams(f: Felt) {
  if ((f as any).__cams) return f;
  const draw = f.render.bind(f);
  f.render = (v, el) => { draw(v, el); if (FELT_GAMES.has(v.game)) placeFeltCams(el, v); };
  (f as any).__cams = true;
  return f;
}

function setupGame(game: GameId) {
  felt = withCams(felts[game]);
  const g = GAME_INFO[game];
  $('#tlogo').innerHTML = `<img src="./art/${game}.jpg" alt="">`;
  $('#tname').textContent = g.name;
  $('#felt').className = `felt felt-${game}`;
  $('#felt').innerHTML = '';
  felt.setup($('#felt'));
}

function renderTop(v: TableView) {
  const lim = LIMITS[v.tier];
  $('#tsub').textContent = `${v.name} · ${lim.label} · bets ${fmt(lim.min)} to ${fmt(lim.max)}`;
  $('#tmsg').textContent = v.message;
  $('#tsub2').textContent = v.sub.startsWith('shown:') ? '' : v.sub;
  const me = mySeat();
  $('#tbank').textContent = me ? fmt(me.bank) : getWallet() ? fmt(getWallet()!.chips) : '—';
  clearInterval(timerT);
  const ring = $('#timer');
  const tick = () => {
    if (!V?.deadline) { ring.hidden = true; return; }
    const left = Math.max(0, Math.ceil((V.deadline - Date.now()) / 1000));
    const total = V.phase === 'betting' ? V.betSeconds : V.game === 'showdown' ? 40 : V.rl ? V.rl.resultMs / 1000 : 30;
    ring.hidden = false;
    ring.style.setProperty('--p', String(Math.min(1, left / total)));
    $('b', ring).textContent = String(left);
    ring.classList.toggle('low', left <= 5);
  };
  tick(); timerT = window.setInterval(tick, 250);
}

// ---- chip rack ---------------------------------------------------------------------------
function renderRack(v: TableView) {
  const me = mySeat();
  const lim = LIMITS[v.tier];
  const chips: number[] = rackChips(lim.min, lim.max);
  if (!chips.includes(chip)) chip = chips.find(c => c >= lim.min) ?? chips[0];
  const betting = v.phase === 'betting';
  const felt$ = me ? Object.values(me.bets).reduce((a, b) => a + b, 0) : 0;
  const ready = felt!.readyButton?.(v) ?? 'Ready';
  // Tables that share Ready (Domeroll): show how many people pressed it.
  const ppl = v.seats.filter(s => s && s.connected);
  const nReady = ppl.filter(s => s!.ready).length;
  const readyBtn = !betting || !ready ? ''
    : me?.ready ? `<button class="pri isready" disabled>✓ Ready</button>${ppl.length > 1 ? `<span class="readyct">${nReady} of ${ppl.length} ready</span>` : ''}`
    : `<button class="pri" data-r="ready">${esc(ready)}</button>${nReady ? `<span class="readyct">${nReady} of ${ppl.length} ready</span>` : ''}`;
  $('#rack').innerHTML = v.you == null
    ? `<div class="rackmsg">${v.watching ? 'Watching this table.' : ''}</div>${v.seats.some(s => !s) ? '<button class="pri" data-r="sit">Take a seat</button>' : v.game === 'velvet-ace' ? '<button class="pri" data-r="queue">Join the queue</button>' : '<span class="note">Table full</span>'}`
    : `<div class="rackbtns">
        <button data-r="undo" ${betting && undo.length ? '' : 'disabled'}>Undo</button>
        <button data-r="clear" ${betting && felt$ ? '' : 'disabled'}>Clear bets</button>
        <button data-r="rebet" ${betting && !felt$ ? '' : 'disabled'}>Same bet</button>
        <button data-r="double" ${betting && !felt$ ? '' : 'disabled'}>Same ×2</button>
      </div>
      <div class="chips" role="radiogroup" aria-label="Chip">${chips.map(c => rackChip(c, innerHeight < 500 ? 42 : 60, c === chip, chipLookOf(v.you))).join('')}</div>
      <div class="rackright">${readyBtn}<div class="acts" id="acts">${felt!.actions?.(v) ?? ''}</div></div>`;
}

function initRack() {
  $('#rack').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-chip],[data-r],[data-act]');
    if (!b || !V) return;
    if (b.dataset.chip) { chip = Number(b.dataset.chip); saveSetting('chip', chip); renderRack(V); return; }
    if (b.dataset.act) { felt?.onAction?.(b.dataset.act, b, V); return; }
    switch (b.dataset.r) {
      case 'undo': { const u = undo.pop(); if (u) send('remove', u); break; }
      case 'clear': send('clear'); undo = []; break;
      case 'rebet': send('rebet', {}); break;
      case 'double': send('rebet', { double: true }); break;
      case 'ready': felt?.onReady ? felt.onReady(V) : send('ready'); break;
      case 'sit': send('sit', {}); break;
      case 'queue': send('queue'); toast('You are in the queue. You sit down when a seat opens.'); break;
    }
  });
  // Rack is also a drop target for taking bets down.
}

// ---- betting on the felt -------------------------------------------------------------------
function initFelt() {
  const f = $('#felt');
  f.addEventListener('click', e => {
    if (dragged) return;
    const sp = (e.target as HTMLElement).closest<HTMLElement>('[data-spot]');
    if (!sp || !V || V.you == null) return;
    if (felt?.tapBet?.(e.target as HTMLElement, V)) return;
    const spot = felt?.spotFor?.(sp.dataset.spot!, V) ?? sp.dataset.spot!;
    if (!spot) return;
    send('bet', { spot, amount: chip });
    undo.push({ spot, amount: chip });
  });
  // Right-click / long-press on your own bet takes one chip off.
  f.addEventListener('contextmenu', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.mybet[data-bet]');
    if (!b) return;
    e.preventDefault();
    oneChipOff(b.dataset.bet!);
  });
  let pressT = 0;
  f.addEventListener('touchstart', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.mybet[data-bet]');
    if (!b) return;
    pressT = window.setTimeout(() => { pressT = 0; oneChipOff(b.dataset.bet!); suppressClick(); }, 480);
  }, { passive: true });
  const cancel = () => { if (pressT) clearTimeout(pressT); pressT = 0; };
  f.addEventListener('touchend', cancel); f.addEventListener('touchcancel', cancel);
  initDrag(f);
}

function oneChipOff(spot: string) {
  const me = mySeat(); if (!me) return;
  const have = me.bets[spot] ?? 0; if (!have) return;
  const cs = chipStack(have, 50);
  send('remove', { spot, amount: cs[cs.length - 1] });
}

let dragged = false;
function suppressClick() { dragged = true; setTimeout(() => { dragged = false; }, 350); }

/** Drag your bet off its spot onto the chip rack or off the table to take it down. */
function initDrag(f: HTMLElement) {
  let drag: { spot: string; ghost: HTMLElement; x0: number; y0: number; moved: boolean } | null = null;
  f.addEventListener('pointerdown', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.mybet[data-bet]');
    if (!b || e.button === 2) return;
    const ghost = b.cloneNode(true) as HTMLElement;
    ghost.className = 'dragghost'; document.body.appendChild(ghost);
    drag = { spot: b.dataset.bet!, ghost, x0: e.clientX, y0: e.clientY, moved: false };
    ghost.style.left = `${e.clientX}px`; ghost.style.top = `${e.clientY}px`; ghost.hidden = true;
  });
  addEventListener('pointermove', e => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 12) { drag.moved = true; drag.ghost.hidden = false; document.body.classList.add('dragging'); }
    if (drag.moved) { drag.ghost.style.left = `${e.clientX}px`; drag.ghost.style.top = `${e.clientY}px`; }
  });
  addEventListener('pointerup', e => {
    if (!drag) return;
    const d = drag; drag = null;
    d.ghost.remove(); document.body.classList.remove('dragging');
    if (!d.moved) return;
    suppressClick();
    const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const onSpot = under?.closest('[data-spot]') as HTMLElement | null;
    // Dropped on the rack, or anywhere that isn't a betting spot: take it down.
    if (!onSpot || onSpot.dataset.spot !== d.spot) send('remove', { spot: d.spot });
  });
}

function shake(spot: string, lock: boolean) {
  for (const el of $$(`[data-spot="${spot}"], [data-bet="${spot}"]`, $('#felt'))) {
    el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
    if (lock) el.classList.add('lockshow');
    setTimeout(() => el.classList.remove('shake', 'lockshow'), 1400);
  }
}

/** Stacks for one spot: your bet (draggable, shows the amount), others' chips with their colour and initials. */
export function spotChips(spot: string, size = 34, max = 4) {
  if (!V) return '';
  let html = '';
  const others = V.seats.filter(s => s && s.seat !== V!.you && s.bets[spot]);
  for (const s of others.slice(0, max)) html += `<span class="obet" title="${esc(s!.name)} ${fmt(s!.bets[spot])}">${stack(s!.bets[spot], Math.round(size * 0.78), { initials: s!.initials, color: s!.color, look: chipLookOf(s!.seat) })}</span>`;
  if (others.length > max) html += `<span class="more">+${others.length - max}</span>`;
  const me = mySeat();
  if (me?.bets[spot]) html += `<span class="mybet" data-bet="${spot}" title="Your bet: ${fmt(me.bets[spot])}. Drag off to take it down; right-click or long-press for one chip.">${stack(me.bets[spot], size, { look: chipLookOf(me.seat) })}<i class="lk" aria-hidden="true">🔒</i></span>`;
  return html ? `<span class="stacks">${html}</span>` : '';
}

// ---- seat list -----------------------------------------------------------------------------
// Card tables show each camera at its seat on the felt (cams.ts), so their seat cards stay compact. Dice tables
// put the camera on top of the seat card, and on phones also in a strip of small cameras over the felt.
function renderSeats(v: TableView) {
  const label = felt!.betLabel ?? ((k: string) => k);
  setBetNames(label);
  const open = v.seats.filter(s => !s).length;
  const onFelt = FELT_GAMES.has(v.game);
  document.body.classList.toggle('feltcams', onFelt);
  const list = $('#seatList');
  list.innerHTML = v.seats.map((s, i) => {
    if (!s) return '';
    const bets = Object.entries(s.bets).filter(([, a]) => a > 0);
    const me = i === v.you;
    const head = onFelt
      ? `<div class="sh">${bridge.avatarImg(s.id!, s.name, 26)}<b>${esc(me ? 'You' : s.name)}</b>${owesTag(s.owes, true)}</div>`
      : `${camSlot('rail', i)}${s.owes ? `<div class="owesline">${owesTag(s.owes, true)}</div>` : ''}`;
    return `<div class="seatcard cseat${onFelt ? ' compact' : ''}${me ? ' me' : ''}${s.connected ? '' : ' away'}${s.ready ? ' ready' : ''}" style="--seat:${s.color}">
      ${head}
      ${s.ready ? `<div class="readytag">✓ ${me ? 'You are' : `${esc(s.name)} is`} ready</div>` : ''}
      <div class="sb">${bets.length ? bets.map(([k, a]) => `<span>${esc(label(k))} <b>${fmt(a)}</b></span>`).join('') : '<span class="note">No bets</span>'}
      ${s.lastNet != null && v.phase === 'result' ? `<span class="${s.lastNet >= 0 ? 'win' : 'loss'}">${signed(s.lastNet)}</span>` : ''}</div>
      ${me ? `<div class="note bk">Bank ${fmt(s.bank)}</div>` : ''}</div>`;
  }).join('') + (open ? `<div class="openseats">${open} open seat${open === 1 ? '' : 's'}</div>` : '') + bridge.invitedHtml(v.roomId, v.seats.filter(Boolean).map(s => s!.id ?? ''), 'seatcard invited') + `<div class="seatfoot">${bridge.inviteButtonHtml('Invite friends', 'soft')}</div>`;
  fillCams(list, v);
  const strip = $('#camStrip');
  strip.innerHTML = onFelt ? '' : v.seats.map((s, i) => s ? camSlot('strip', i) : '').join('');
  fillCams(strip, v);
  if (onFelt) placeFeltCams($('#felt'), v);
}

function showResults(v: TableView) {
  const r = v.results!;
  const me = mySeat();
  if (!me || me.lastNet == null || $('#felt').dataset.shown === `${v.round}`) return;
  $('#felt').dataset.shown = `${v.round}`;
  const label = felt!.betLabel ?? ((k: string) => k);
  const parts = Object.entries(r).filter(([, x]) => x !== 0).map(([k, x]) => `${label(k)} ${signed(x)}`);
  if (me.lastNet !== 0 || parts.length) {
    const b = $('#resultPop');
    b.innerHTML = `<b class="${me.lastNet >= 0 ? 'win' : 'loss'}">${me.lastNet >= 0 ? 'You win ' : 'You lose '}${fmt(Math.abs(me.lastNet))}</b><span>${esc(parts.slice(0, 5).join(' · '))}</span>
      ${me.repaid ? `<div class="loanpaid">${loanIcon}<span><b>${fmt(me.repaid)}</b> went to your bank loan · you owe <b>${fmt(me.owes ?? 0)}</b></span></div>` : ''}`;
    b.hidden = false; b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
    setTimeout(() => { b.hidden = true; }, 3000);
  }
  if (v.game === 'velvet-ace') saveSetting('handsPlayed', (settings.handsPlayed ?? 0) + 1);
}

function offerBank() {
  const w = getWallet();
  if (!w) return;
  if (w.canTopUp || w.canRescue) document.dispatchEvent(new CustomEvent('offer-bank'));
}

// ---- chat and voice ---------------------------------------------------------------------
function renderChat() {
  const f = $('#tchat');
  f.innerHTML = chat.slice(-80).map(m => m.sys ? `<div class="sys">${esc(m.text)}</div>` : voice.blocked.has(m.id) ? '' : `<div><b>${esc(m.name)}</b> ${esc(m.text)}</div>`).join('');
  f.scrollTop = f.scrollHeight;
}

let voiceTried = '';
async function syncVoice(v: TableView) {
  const key = `table:${v.roomId}`;
  if (v.you == null) { if (voice.key.startsWith('table:')) await voice.leave(); renderMedia(); return; }
  if (voice.key !== key && voiceTried !== key) {
    voiceTried = key;
    try { await voice.join(key, { mic: !av.get().joinMuted, cam: true }); } catch { /* voice is optional */ }
  }
  renderMedia();
}
/** Re-draw the cards when a remote player's mic or camera turns on or off (voice.ts reports cameras only). */
const watched = new WeakSet<object>();
function watchRoom() {
  const r = voice.room;
  if (!r || watched.has(r)) return;
  watched.add(r);
  const redraw = () => { if (V) renderSeats(V); };
  r.on(RoomEvent.TrackMuted, redraw).on(RoomEvent.TrackUnmuted, redraw).on(RoomEvent.TrackPublished, redraw).on(RoomEvent.TrackUnpublished, redraw);
}
function renderMedia() {
  watchRoom();
  const live = !!voice.room && V?.you != null;
  const q = new URLSearchParams(location.search);
  const micOn = devCams.on ? !q.has('micoff') : voice.micOn, camOn = devCams.on ? !q.has('camoff') : voice.camOn;
  for (const [id, on, what] of [['#micBtn', micOn, 'Mic'], ['#camBtn', camOn, 'Camera']] as const) {
    const b = $(id);
    b.hidden = !live && !devCams.on;
    b.classList.toggle('on', on); b.classList.toggle('off', !on);
    b.setAttribute('aria-pressed', String(on));
    b.querySelector('span')!.textContent = `${what} ${on ? 'on' : 'off'}`;
  }
}

export function initTable() {
  initRack(); initFelt();
  $('#tback').addEventListener('click', () => { location.hash = 'floor'; });
  $('#leaveBtn').addEventListener('click', async () => { await leaveTable(); location.hash = 'floor'; });
  $('#standBtn').addEventListener('click', () => send('stand'));
  $('#rulesBtn').addEventListener('click', () => V && felt?.rules && modal(felt.rules(V)));
  $('#chatBtn').addEventListener('click', () => { document.body.classList.toggle('talk'); $('#chatBtn').classList.remove('ping'); });
  $('#talkClose').addEventListener('click', () => document.body.classList.remove('talk'));
  $('#micBtn').addEventListener('click', () => void voice.setMic(!voice.micOn).then(renderMedia));
  $('#camBtn').addEventListener('click', () => void voice.setCamera(!voice.camOn).then(renderMedia));
  $('#avBtn').addEventListener('click', () => av.open());
  $('#tsay').addEventListener('submit', e => {
    e.preventDefault(); const i = $<HTMLInputElement>('#tmsgIn'); const t = i.value.trim();
    if (t) send('chat', { text: t }); i.value = '';
  });
  $('#temo').addEventListener('click', e => { const b = (e.target as HTMLElement).closest('button'); if (b) send('chat', { text: b.textContent }); });
  voice.onChange(() => { renderMedia(); if (V) renderSeats(V); });
  document.addEventListener('rerack', () => { if (V) renderRack(V); });
  addEventListener('resize', () => { if (V && felt) { felt.render(V, $('#felt')); renderSeats(V); } });
  // Locker looks (felt, chips, dice, card backs) can land after the first draw.
  onCasinoLooks(() => { if (V && felt) { felt.render(V, $('#felt')); renderRack(V); } });
  void onLongPress; void app;
}

/** One seat's chips on one spot (blackjack and hold'em spots belong to a seat). Your stack is draggable. */
export function seatChips(seat: number, spot: string, size = 34) {
  const s = V?.seats[seat];
  const a = s?.bets[spot];
  if (!s || !a) return '';
  if (seat === V!.you) return `<span class="mybet" data-bet="${spot}" title="Your bet: ${fmt(a)}">${stack(a, size, { look: chipLookOf(seat) })}<i class="lk" aria-hidden="true">🔒</i></span>`;
  return `<span class="obet" title="${esc(s.name)} ${fmt(a)}">${stack(a, Math.round(size * 0.9), { initials: s.initials, color: s.color, look: chipLookOf(seat) })}</span>`;
}
