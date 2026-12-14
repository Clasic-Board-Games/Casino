// The Paper Moon Casino floor: chip bank, Low/Mid/High rooms, friends' tables, game cards with Quick Seat,
// live tables, chip boards and floor chat.
import { CHIP_VALUES, GAMES, GAME_INFO, LIMITS, TIERS, fmt, type GameId, type TableMeta, type Tier } from '@paper-moon/rules';
import type { Room } from 'colyseus.js';
import { app } from './app.js';
import { chipFace } from './chips.js';
import { bridge } from './launcher-bridge.js';
import { authed } from './net.js';
import { $, $$, esc, modal, signed, toast } from './ui.js';

interface Listing { roomId: string; name: string; clients: number; metadata?: TableMeta }
export interface Wallet {
  allowed?: boolean; error?: string; chips: number; onFelt: number; streak: number; checkedInToday: boolean; nextStreakBonus: number; streakTable: number[];
  canTopUp: boolean; topUpTo: number; toppedUpToday: boolean; canRescue: boolean; rescue: number; rescuedToday: boolean; checkin?: { bonus: number; day: number } | null;
}

let hub: Room | null = null;
const rooms = new Map<string, Listing>();
let wallet: Wallet | null = null;
let tier: Tier = (localStorage.getItem('pm-tier') as Tier) || 'low';
let board: { board: 'chips' | 'win'; scope: 'family' | 'site' } = { board: 'chips', scope: 'family' };
let boardRows: { playerId: string; displayName: string; familyName: string; value: number }[] = [];
let chat: { id: string; name: string; text: string }[] = [];
let online: { id: string; name: string; fam: string | null }[] = [];
let shownCheckin = false;
let onSeat: ((roomId: string) => void) | null = null;

export const getWallet = () => wallet;
export const hubRoom = () => hub;

export async function connectHub(seat: (roomId: string) => void) {
  onSeat = seat;
  try {
    hub = await authed().joinOrCreate('hub');
  } catch (e: any) {
    $('#hubState').textContent = `Can't reach the casino: ${e.message ?? e}. Retrying…`;
    setTimeout(() => void connectHub(seat), 4000);
    return;
  }
  $('#hubState').textContent = '';
  hub.onMessage('rooms', (list: Listing[]) => { rooms.clear(); list.forEach(r => rooms.set(r.roomId, r)); renderTables(); });
  hub.onMessage('+', ([id, r]: [string, Listing]) => { rooms.set(id, r); renderTables(); });
  hub.onMessage('-', (id: string) => { rooms.delete(id); renderTables(); });
  hub.onMessage('me', () => {});
  hub.onMessage('wallet', (w: Wallet) => {
    wallet = w;
    if (w.checkin && !shownCheckin) { shownCheckin = true; toast(`Day ${w.checkin.day} streak bonus: +${fmt(w.checkin.bonus)} chips`, { ms: 4200 }); }
    renderBank();
    document.dispatchEvent(new CustomEvent('wallet', { detail: w }));
  });
  hub.onMessage('claimed', (r: { ok: boolean; error?: string; added: number; kind: string }) => {
    if (r.ok) toast(r.kind === 'rescue' ? `Rescue grant added: +${fmt(r.added)}` : `Topped up: +${fmt(r.added)}`); else toast(r.error ?? 'Not available right now.', { error: true });
  });
  hub.onMessage('board', (b: any) => { boardRows = b.rows ?? []; renderBoard(); });
  hub.onMessage('history', (h: any[]) => showHistory(h));
  hub.onMessage('seat', (r: { roomId?: string; error?: string }) => { seatPending = 0; if (r.roomId) onSeat?.(r.roomId); else toast(r.error ?? 'No seat right now.', { error: true }); });
  hub.onMessage('chatHistory', (l: any[]) => { chat = l; renderChat(); });
  hub.onMessage('chat', (l: any) => { chat.push(l); if (chat.length > 100) chat.shift(); renderChat(); });
  hub.onMessage('online', (l: any[]) => { online = l; renderOnline(); renderTables(); });
  hub.onLeave(() => { hub = null; setTimeout(() => void connectHub(seat), 3000); });
  hub.send('board', board);
}

export function initHub() {
  $('#tiers').innerHTML = TIERS.map(t => `<button data-tier="${t}" role="tab"><b>${LIMITS[t].label}</b><span>${fmt(LIMITS[t].min)} to ${fmt(LIMITS[t].max)}</span></button>`).join('');
  $('#tiers').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tier]'); if (!b) return;
    tier = b.dataset.tier as Tier; localStorage.setItem('pm-tier', tier); renderTables();
  });
  $('#gameCards').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-quick],[data-create]'); if (!b) return;
    if (b.dataset.quick) quickSeat(b.dataset.quick as GameId);
    else createTable(b.dataset.create as GameId);
  });
  for (const id of ['#friendTables', '#liveTables']) $(id).addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-join],[data-watch]'); if (!b) return;
    document.dispatchEvent(new CustomEvent('open-table', { detail: { roomId: b.dataset.join ?? b.dataset.watch, watch: !!b.dataset.watch } }));
  });
  $('#bankBox').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-claim],[data-history],[data-earn]'); if (!b) return;
    if (b.dataset.claim) hub?.send('claim', { kind: b.dataset.claim });
    if (b.dataset.history != null) hub?.send('history');
    if (b.dataset.earn != null) howToEarn();
  });
  $('#boardTabs').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-scope],[data-board]'); if (!b) return;
    if (b.dataset.scope) board.scope = b.dataset.scope as 'family' | 'site';
    if (b.dataset.board) board.board = b.dataset.board as 'chips' | 'win';
    hub?.send('board', board); renderBoard();
  });
  $('#fsay').addEventListener('submit', e => {
    e.preventDefault(); const i = $<HTMLInputElement>('#fmsg'); const t = i.value.trim();
    if (t) hub?.send('chat', { text: t }); i.value = '';
  });
  bridge.onChange(renderTables);
  renderBank(); renderTables(); renderBoard();
}

let seatPending = 0;
function quickSeat(game: GameId, crapless?: boolean, wheel?: 'euro' | 'amer') {
  if (!hub) return toast('Connecting to the casino…', { error: true });
  if (GAME_INFO[game].kind === 'dice' && crapless === undefined) return pickCraps(game);
  if (GAME_INFO[game].kind === 'roulette' && wheel === undefined) return pickWheel(game);
  if (Date.now() < seatPending) return; // one Quick Seat at a time (a double tap made two tables)
  seatPending = Date.now() + 4000;
  const friends = bridgeFriends();
  hub.send('quickSeat', { game, tier, friends, ...(crapless === undefined ? {} : { crapless }), ...(wheel === undefined ? {} : { wheel }) });
  toast(`Finding you a seat at ${GAME_INFO[game].name}…`, { ms: 1800 });
}

/** Craps Quick Seat asks which game first: Classic or Crapless. */
function pickCraps(game: GameId) {
  const last = localStorage.getItem('pm-crapless') === '1';
  const { el, close } = modal(`<h2>${esc(GAME_INFO[game].name)} Quick Seat</h2><p class="note">Which craps game would you like?</p>
    <div class="pickcraps">
      <button class="${last ? '' : 'pri'}" data-pick="classic"><b>Classic</b><span>2, 3 and 12 are craps, 7 or 11 wins on the come-out.</span></button>
      <button class="${last ? 'pri' : ''}" data-pick="crapless"><b>Crapless</b><span>Only 7 wins on the come-out. 2, 3, 11 and 12 become points.</span></button>
    </div>`);
  el.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pick]'); if (!b) return;
    const crapless = b.dataset.pick === 'crapless';
    localStorage.setItem('pm-crapless', crapless ? '1' : '0');
    close(); quickSeat(game, crapless);
  });
}

/** Roulette Quick Seat asks which wheel first: Single zero or Double zero. */
function pickWheel(game: GameId) {
  const last = localStorage.getItem('pm-wheel') === 'amer';
  const { el, close } = modal(`<h2>${esc(GAME_INFO[game].name)} Quick Seat</h2><p class="note">Which wheel would you like?</p>
    <div class="pickcraps">
      <button class="${last ? '' : 'pri'}" data-pick="euro"><b>Single zero</b><span>37 pockets. La Partage: even-money bets get half back on 0.</span></button>
      <button class="${last ? 'pri' : ''}" data-pick="amer"><b>Double zero</b><span>38 pockets with 0 and 00. Top line bet pays 6 to 1.</span></button>
    </div>`);
  el.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pick]'); if (!b) return;
    const wheel = b.dataset.pick === 'amer' ? 'amer' : 'euro';
    localStorage.setItem('pm-wheel', wheel);
    close(); quickSeat(game, undefined, wheel);
  });
}

/** People the launcher counts as family or friends (it sends them for avatars and invites). */
function bridgeFriends(): string[] {
  const ids = new Set<string>();
  for (const s of online) if (s.fam && s.fam === app.me?.fam && s.id !== app.me?.id) ids.add(s.id);
  for (const id of (bridge as any).memberIds?.() ?? []) ids.add(String(id));
  return [...ids];
}

function renderBank() {
  const w = wallet;
  const box = $('#bankBox');
  if (!w) { box.innerHTML = '<p class="note">Opening your chip bank…</p>'; return; }
  if (w.allowed === false) { document.body.classList.add('locked'); return; }
  if (w.error) { box.innerHTML = `<p class="note">${esc(w.error)}</p>`; return; }
  const doneTo = Math.min(7, w.streak);
  const days = w.streakTable.map((a, i) => {
    const n = i + 1; const done = n <= doneTo; const next = !done && n === Math.min(7, w.streak + 1);
    return `<div class="day${done ? ' done' : ''}${next ? ' next' : ''}"><span>DAY ${n}</span><b>+${fmt(a)}</b></div>`;
  }).join('');
  box.innerHTML = `
    <div class="bankTop">${moonLogo(54)}<div><div class="eyebrow">CHIP BANK</div><div class="bankAmt">${fmt(w.chips)}</div>${w.onFelt ? `<div class="note">${fmt(w.onFelt)} on the felt</div>` : ''}</div>
      <div class="grow"></div><div class="streakNote">${w.streak ? `${w.streak}-day streak` : 'Start a streak today'}<br><b>+${fmt(w.nextStreakBonus)}</b> ${w.checkedInToday ? 'tomorrow' : 'today'}</div></div>
    ${w.canRescue ? `<div class="warn">You're out of chips. Take a rescue grant to keep playing. Once a day.</div><button class="gold big" data-claim="rescue">Take rescue grant (+${fmt(w.rescue)})</button>`
      : w.canTopUp ? `<button class="gold big" data-claim="topup">Claim free daily top-up (+${fmt(w.topUpTo - w.chips)})</button>`
      : `<div class="ok">${w.toppedUpToday ? `Topped up today. Next top-up tomorrow.` : w.rescuedToday && w.chips === 0 ? 'Rescue grant used today. Next one tomorrow.' : `Top-up is for banks under ${fmt(w.topUpTo)}.`}</div>`}
    <div class="streak">${days}</div>
    <div class="row"><button class="link" data-history>Chip history</button><button class="link" data-earn>How to earn chips</button><span class="grow"></span><span class="note">Play chips only. Never bought, sold or cashed out.</span></div>`;
  $$('[data-bank]').forEach(el => { el.textContent = fmt(w.chips); });
}

export function moonLogo(size = 40) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 160 160" role="img" aria-label="Paper Moon Casino"><circle cx="80" cy="80" r="70" fill="#ffc94a"/><circle cx="80" cy="80" r="70" fill="none" stroke="#0b1024" stroke-width="10" stroke-dasharray="18 18"/><circle cx="80" cy="80" r="50" fill="#0b1024"/><circle cx="80" cy="80" r="44" fill="none" stroke="#ffc94a" stroke-width="2" stroke-dasharray="2 6"/><path d="M92 46a36 36 0 1 0 20 62a29 29 0 1 1 -20 -62z" fill="#ffc94a"/><circle cx="104" cy="62" r="3" fill="#fffdf7"/><circle cx="112" cy="80" r="2" fill="#fffdf7"/></svg>`;
}

function isFriend(s: { id: string | null; fam: string | null; bot: boolean }) {
  if (s.bot || !s.id || s.id === app.me?.id) return false;
  if (app.me?.fam && s.fam === app.me.fam) return true;
  return bridgeFriends().includes(s.id);
}

function tableRow(r: Listing, friend: boolean) {
  const m = r.metadata!;
  const g = GAME_INFO[m.game];
  const ppl = m.seats.map(s => `<span class="who${s.bot ? ' bot' : ''}${isFriend(s) ? ' fr' : ''}">${s.bot ? '' : bridge.avatarImg(s.id ?? '', s.name, 20)}${esc(s.name)}${s.bot ? ' (bot)' : ''}</span>`).join('');
  return `<div class="trow${friend ? ' friend' : ''}"><img src="./art/${m.game}.jpg" alt="" class="tthumb"><div class="grow"><b>${esc(m.name)}</b>
    <div class="note">${esc(g.name)} · ${LIMITS[m.tier].label} ${fmt(LIMITS[m.tier].min)}–${fmt(LIMITS[m.tier].max)}${m.crapless ? ' · Crapless' : ''}${m.wheel ? (m.wheel === 'amer' ? ' · Double zero' : ' · Single zero') : ''} · ${m.open} open seat${m.open === 1 ? '' : 's'}</div><div class="whos">${ppl}</div></div>
    <div class="col">${m.open > 0 ? `<button class="pri" data-join="${r.roomId}">Join</button>` : ''}<button data-watch="${r.roomId}">Watch</button></div></div>`;
}

function renderTables() {
  $$('#tiers [data-tier]').forEach(b => { b.classList.toggle('on', b.dataset.tier === tier); b.setAttribute('aria-selected', String(b.dataset.tier === tier)); });
  const list = [...rooms.values()].filter(r => r.metadata && GAMES.includes(r.metadata.game));
  const mine = list.filter(r => r.metadata!.tier === tier);
  // Friends' tables first, every room size.
  const friends = list.filter(r => r.metadata!.seats.some(isFriend));
  $('#friendBox').hidden = !friends.length;
  $('#friendTables').innerHTML = friends.map(r => tableRow(r, true)).join('');
  $('#gameCards').innerHTML = GAMES.map(id => {
    const g = GAME_INFO[id];
    const ts = mine.filter(r => r.metadata!.game === id);
    const playing = ts.reduce((a, r) => a + r.metadata!.humans, 0);
    return `<article class="gcard" style="--accent:${g.accent}"><div class="gart" style="background-image:url(./art/${id}.jpg)"></div>
      <div class="gbody"><h3>${esc(g.name)}</h3><p>${esc(g.blurb)}</p><div class="note">${ts.length ? `${ts.length} table${ts.length === 1 ? '' : 's'} live · ${playing} playing` : 'No tables yet: Quick Seat starts one with bots'}</div>
      <div class="row"><button class="pri" data-quick="${id}">Quick Seat</button><button data-create="${id}">Create table</button></div></div></article>`;
  }).join('');
  const others = mine.filter(r => !friends.includes(r)).sort((a, b) => b.metadata!.humans - a.metadata!.humans);
  $('#liveTables').innerHTML = others.length ? others.map(r => tableRow(r, false)).join('') : `<p class="note">No ${LIMITS[tier].label} tables open. Quick Seat starts one.</p>`;
}

function renderBoard() {
  $$('#boardTabs [data-scope]').forEach(b => b.classList.toggle('on', b.dataset.scope === board.scope));
  $$('#boardTabs [data-board]').forEach(b => b.classList.toggle('on', b.dataset.board === board.board));
  $('#boardList').innerHTML = boardRows.length ? boardRows.slice(0, 12).map((r, i) => `<div class="brow${r.playerId === app.me?.id ? ' me' : ''}"><span class="rank">${i + 1}</span>${bridge.avatarImg(r.playerId, r.displayName, 28)}
    <div class="grow"><b>${esc(r.displayName)}</b><div class="note">${esc(r.familyName ?? '')}</div></div><b class="gold">${fmt(r.value)}</b></div>`).join('')
    : `<p class="note">${board.board === 'win' ? 'No big wins this week yet.' : 'Nobody on the board yet.'}</p>`;
}

function renderChat() {
  const f = $('#fchat');
  f.innerHTML = chat.slice(-60).map(m => `<div><b>${esc(m.name)}</b> ${esc(m.text)}</div>`).join('');
  f.scrollTop = f.scrollHeight;
}
function renderOnline() { $('#online').textContent = online.length ? `On the floor: ${online.map(o => o.name).join(', ')}` : ''; }

function showHistory(h: { delta: number; balance: number; note: string | null; reason: string; at: string }[]) {
  modal(`<h2>Chip history</h2><div class="hist">${h.length ? h.map(x => `<div class="hrow"><div class="grow"><b>${esc(x.note ?? x.reason)}</b><div class="note">${new Date(x.at).toLocaleString()} · bank ${fmt(x.balance)}</div></div><b class="${x.delta >= 0 ? 'win' : 'loss'}">${signed(x.delta)}</b></div>`).join('') : '<p class="note">Nothing yet.</p>'}</div>`);
}

function howToEarn() {
  const rows: [string, string][] = [['First time in the casino', '10,000'], ['Daily top-up if you are under 5,000', 'up to 5,000'], ['Daily streak, days 1 to 7', '100 to 1,000'],
    ['Win any ranked launcher game', '+250'], ['Win a game vs bots', '+50'], ['Rescue grant at zero, once a day', '+1,000']];
  modal(`<h2>How to earn chips</h2>${rows.map(([k, v]) => `<div class="kv"><span>${k}</span><b class="gold">${v}</b></div>`).join('')}
    <p class="note">Chips are for fun. They are never sold, bought or cashed out, and one bank works at every table.</p>
    <div class="chiprow">${CHIP_VALUES.map(v => chipFace(v, 40, { layers: 2 })).join('')}</div>`);
}

/** Create table: room size plus each game's own options. */
function createTable(game: GameId) {
  const g = GAME_INFO[game];
  const opt: Record<GameId, string> = {
    domeroll: `<label class="field"><span>Game</span><select name="crapless"><option value="">Classic</option><option value="1">Crapless</option></select></label>
      <label class="field"><span>Betting window</span><select name="betSeconds"><option value="20">20 seconds</option><option value="12">12 seconds</option><option value="8">8 seconds</option></select></label>
      <label class="field"><span>Odds</span><select name="odds"><option value="345">3-4-5x</option><option value="2x">2x</option><option value="10x">10x</option></select></label>
      <label class="field"><span>Bots</span><select name="bots"><option>0</option><option>1</option><option selected>2</option><option>3</option></select></label>`,
    rollhouse: `<label class="field"><span>Game</span><select name="crapless"><option value="">Classic</option><option value="1">Crapless</option></select></label>
      <label class="field"><span>Roll timer</span><select name="rollTimer"><option value="20">20 seconds</option><option value="40">40 seconds</option><option value="0">Off (shooter rolls)</option></select></label>
      <label class="field"><span>Odds</span><select name="odds"><option value="345">3-4-5x</option><option value="2x">2x</option><option value="10x">10x</option></select></label>
      <label class="field"><span>Bots</span><select name="bots"><option>0</option><option>1</option><option>2</option><option selected>3</option></select></label>`,
    'velvet-nine': `<label class="field"><span>Bet timer</span><select name="betSeconds"><option value="20">20 seconds</option><option value="15">15 seconds</option><option value="10">10 seconds</option></select></label>
      <label class="field"><span>Bots</span><select name="bots"><option>0</option><option>1</option><option>2</option><option selected>3</option><option>5</option></select></label>`,
    'velvet-ace': `<label class="field"><span>Dealer</span><select name="h17"><option value="">Stands on soft 17</option><option value="1">Hits soft 17</option></select></label>
      <label class="field"><span>Blackjack pays</span><select name="bjPays"><option value="3:2">3 to 2</option><option value="6:5">6 to 5</option></select></label>
      <label class="field"><span>Decks</span><select name="decks"><option>6</option><option>8</option><option>2</option><option>1</option></select></label>
      <label class="field"><span>Bots</span><select name="bots"><option>0</option><option>1</option><option selected>2</option><option>3</option></select></label>`,
    tidewheel: `<label class="field"><span>Wheel</span><select name="wheel"><option value="euro">Single zero, La Partage on</option><option value="euro0">Single zero, no La Partage</option><option value="amer">Double zero</option></select></label>
      <label class="field"><span>Betting window</span><select name="betSeconds"><option value="30">30 seconds</option><option value="45">45 seconds</option><option value="20">20 seconds</option><option value="15">15 seconds</option></select></label>
      <label class="field"><span>Bots</span><select name="bots"><option>0</option><option>1</option><option>2</option><option selected>3</option><option>4</option></select></label>`,
    showdown: `<p class="note">Classic Blind pay table, Trips on every table, 40-second decisions. Bots join only when you play alone.</p>`,
  };
  const { el, close } = modal(`<h2>Create a ${esc(g.name)} table</h2>
    <form id="ctForm" class="stack">
      <label class="field"><span>Table name</span><input name="name" maxlength="40" placeholder="${esc(app.me?.name ?? 'My')}'s table"></label>
      <div class="field"><span>Room</span><div class="seg">${TIERS.map(t => `<label><input type="radio" name="tier" value="${t}" ${t === tier ? 'checked' : ''}><b>${LIMITS[t].label}</b> ${fmt(LIMITS[t].min)}–${fmt(LIMITS[t].max)}</label>`).join('')}</div></div>
      ${opt[game]}
      <button class="pri big">Create table</button>
    </form>`);
  $<HTMLFormElement>('#ctForm', el).addEventListener('submit', e => {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const o: Record<string, unknown> = {};
    f.forEach((v, k) => { o[k] = v; });
    o.crapless = o.crapless === '1'; o.h17 = o.h17 === '1';
    if (o.wheel === 'euro0') { o.wheel = 'euro'; o.partage = false; }
    for (const k of ['betSeconds', 'rollTimer', 'bots', 'decks']) if (o[k] != null) o[k] = Number(o[k]);
    hub?.send('create', { game, options: o });
    close();
  });
}
