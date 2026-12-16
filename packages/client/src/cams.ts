// Camera cards with the Low Tide look for every casino table: the camera (or the seat-coloured initial and
// "camera off"), a name bar with the mic state, a border in the seat colour that turns thick green while the
// player talks.
//
// Where they sit: on the card tables (Velvet Ace, Showdown) each camera takes the name plate's place at that
// seat on the felt, and Velvet Nine (shared spots, no seats on the felt) gets a row of cameras along the rail.
// Domeroll and Rollhouse have no seats on the felt, so their cameras sit in the side-panel seat cards above
// each player's bets, plus a strip of small cameras over the felt on phones.
//
// Each card owns its own <video> playing the same MediaStream as voice.ts's hidden element, so the same camera
// can show in more than one place and the cards survive re-renders: a card element is kept per place and seat
// and moved back into the fresh markup, synchronously, so its video never pauses or flashes.
import { fmt, type TableView } from '@paper-moon/rules';
import { esc, modal } from './ui.js';
import { voice } from './voice.js';

type Seat = NonNullable<TableView['seats'][number]>;
type Mic = 'on' | 'off' | 'muted' | 'none';
export type Place = 'rail' | 'strip' | 'seat';

/** Tables whose cameras sit at the seats on the felt (Cade, 2026-12-07). */
export const FELT_GAMES = new Set(['velvet-ace', 'velvet-nine', 'showdown', 'tidewheel']);
/** Players whose camera you hid from the big view (this browser only, until you reload). */
const hidden = new Set<string>();

/** Development-only stand-ins (see dev-cams.ts): fake cameras and mic states for layout work. */
export const dev: { on: boolean; feed?: (s: Seat, me: boolean) => MediaStream | null; mic?: (s: Seat, me: boolean) => Mic; talk?: (s: Seat, me: boolean) => boolean } = { on: false };

function feed(s: Seat, me: boolean): MediaStream | null {
  if (dev.on && dev.feed) return dev.feed(s, me);
  if (s.bot || !s.id || !voice.room) return null;
  if (!me && (voice.blocked.has(s.id) || hidden.has(s.id))) return null;
  const src = (me ? voice.localVideo : voice.videos.get(s.id))?.srcObject;
  return src instanceof MediaStream ? src : null;
}

function micState(s: Seat, me: boolean): Mic {
  if (dev.on && dev.mic) return dev.mic(s, me);
  if (s.bot || !s.id || !voice.room) return 'none';
  if (me) return voice.micOn ? 'on' : 'off';
  if (voice.blocked.has(s.id) || voice.mutedByMe.has(s.id)) return 'muted';
  const p = voice.room.remoteParticipants.get(s.id);
  return !p ? 'none' : p.isMicrophoneEnabled ? 'on' : 'off';
}

function talking(s: Seat, me: boolean) {
  if (dev.on && dev.talk) return dev.talk(s, me);
  return !s.bot && !!s.id && !!voice.room && voice.isTalking(s.id, me);
}

const MIC_TEXT: Record<Mic, string> = { on: 'mic on', off: 'mic off', muted: 'muted by you', none: '' };
const CLS: Record<Place, string> = { rail: 'cam', strip: 'cam mini', seat: 'cam fcam' };

const tiles = new Map<string, HTMLElement>();
let view: TableView | null = null;
/** The table's bet names ("Pass line", "Twins"), for the big view. */
let betName: (k: string) => string = k => k;
export const setBetNames = (f: (k: string) => string) => { betName = f; };

function tile(key: string): HTMLElement {
  let el = tiles.get(key);
  if (!el) {
    const b = document.createElement('button');
    b.type = 'button';
    el = b;
    el.innerHTML = '<div class="media"></div><span class="rdy">✓ Ready</span><div class="cbar"><b></b><span class="mic"></span></div>';
    el.addEventListener('click', () => { const i = Number(el!.dataset.seat); if (view?.seats[i]) openBig(view, i); });
    tiles.set(key, el);
  }
  return el;
}

/** Bring one card up to date: video or camera off, name, mic, talking ring. */
function update(el: HTMLElement, v: TableView, i: number, place: Place) {
  const s = v.seats[i]!;
  const me = i === v.you;
  const talk = talking(s, me);
  const mic = micState(s, me);
  el.className = `${CLS[place]}${talk ? ' talk' : ''}${s.ready ? ' ready' : ''}`;
  el.style.setProperty('--seat', s.color);
  el.dataset.seat = String(i);
  el.setAttribute('aria-label', `${me ? 'Your' : `${s.name}'s`} camera. Open it big.`);
  const media = el.firstElementChild as HTMLElement;
  const stream = feed(s, me);
  if (stream) {
    let vid = media.querySelector('video');
    if (!vid) {
      vid = document.createElement('video');
      vid.muted = true; vid.playsInline = true; vid.autoplay = true;
      media.replaceChildren(vid); media.dataset.off = '';
    }
    if (vid.srcObject !== stream) vid.srcObject = stream;
    vid.classList.toggle('mirror', me);
    if (vid.paused) void vid.play().catch(() => {});
  } else {
    const why = s.bot && !dev.on ? 'bot' : s.id && hidden.has(s.id) ? 'camera hidden' : 'camera off';
    const sig = `${s.color}|${s.initials}|${why}`;
    if (media.dataset.off !== sig) {
      media.dataset.off = sig;
      media.innerHTML = `<div class="camoff"><span class="cav" style="background:${s.color}">${esc(s.initials)}</span><i>${why}</i></div>`;
    }
  }
  (el.querySelector('.cbar b') as HTMLElement).textContent = me ? 'You' : s.name;
  const m = el.querySelector('.cbar .mic') as HTMLElement;
  m.className = `mic ${mic}`; m.textContent = MIC_TEXT[mic];
}

/** Markup placeholder for a card; fillCams swaps in the live card. */
export const camSlot = (place: Place, seat: number) => `<i class="camslot" data-cam="${place}:${seat}"></i>`;

/** Swap every placeholder under root for its live card. */
export function fillCams(root: ParentNode, v: TableView) {
  view = v;
  root.querySelectorAll<HTMLElement>('i.camslot[data-cam]').forEach(slot => {
    const key = slot.dataset.cam!;
    const [place, n] = key.split(':') as [Place, string];
    const i = Number(n);
    if (!v.seats[i]) { slot.remove(); return; }
    const el = tile(key);
    update(el, v, i, place);
    slot.replaceWith(el);
  });
}

/** Cards at the seats on the felt: under each seat on blackjack and hold'em, a row along the rail on baccarat and roulette. */
export function placeFeltCams(felt: HTMLElement, v: TableView) {
  view = v;
  felt.querySelectorAll<HTMLElement>('.bjseat, .heseat').forEach((seatEl, i) => {
    const el = tile(`seat:${i}`);
    if (!v.seats[i]) { if (el.parentElement === seatEl) el.remove(); return; }
    update(el, v, i, 'seat');
    if (el.parentElement !== seatEl) seatEl.appendChild(el);
  });
  // Baccarat and roulette: one row of cameras along the rail.
  const bac = felt.querySelector<HTMLElement>('.bac, .rl');
  if (bac) {
    let row = bac.querySelector<HTMLElement>(':scope > .bacams');
    if (!row) { row = document.createElement('div'); row.className = 'bacams'; bac.appendChild(row); }
    v.seats.forEach((s, i) => {
      let el: HTMLElement;
      if (s) { el = tile(`seat:${i}`); update(el, v, i, 'seat'); } else {
        el = row!.querySelector<HTMLElement>(`.camempty[data-seat="${i}"]`) ?? Object.assign(document.createElement('div'), { className: 'cam fcam camempty', innerHTML: `<div class="camoff"><i>Seat ${i + 1}</i></div>` });
        el.dataset.seat = String(i);
      }
      if (row!.children[i] !== el) row!.insertBefore(el, row!.children[i] ?? null);
    });
    while (row.children.length > v.seats.length) row.lastElementChild!.remove();
  }
}

/** Forget every card (leaving a table). */
export function clearCams() { tiles.forEach(t => t.remove()); tiles.clear(); view = null; }

/** Tap a camera: see it big, with that player's bets, and mute them or hide their camera. */
function openBig(v: TableView, i: number) {
  const s = v.seats[i]!;
  const me = i === v.you;
  const bets = Object.entries(s.bets).filter(([, a]) => a > 0);
  const id = s.id ?? '';
  const canMute = !me && !s.bot && !!id && !!voice.room;
  const { el, close } = modal(`<div class="bigcam" style="--seat:${s.color}"><div class="bigmedia"></div>
    <div class="bighead"><b>${esc(me ? 'You' : s.name)}</b><span class="note">${bets.length ? bets.map(([k, a]) => `${esc(betName(k))} ${fmt(a)}`).join(' · ') : 'No bets'}</span></div>
    ${canMute ? `<div class="row"><button class="soft" data-mute>${voice.mutedByMe.has(id) ? 'Unmute' : 'Mute'} ${esc(s.name)}</button><button class="soft" data-hide>${hidden.has(id) ? 'Show' : 'Hide'} camera</button></div>` : ''}</div>`);
  const stream = feed(s, me);
  const box = el.querySelector('.bigmedia') as HTMLElement;
  if (stream) {
    const vid = Object.assign(document.createElement('video'), { muted: true, playsInline: true, autoplay: true, srcObject: stream });
    vid.classList.toggle('mirror', me);
    box.appendChild(vid); void vid.play().catch(() => {});
  } else box.innerHTML = `<div class="camoff"><span class="cav" style="background:${s.color}">${esc(s.initials)}</span><i>camera off</i></div>`;
  el.querySelector('[data-mute]')?.addEventListener('click', () => { voice.setMuted(id, !voice.mutedByMe.has(id)); close(); });
  el.querySelector('[data-hide]')?.addEventListener('click', () => { hidden.has(id) ? hidden.delete(id) : hidden.add(id); close(); voice.reapply(); });
}
