import './style.css';
import { app } from './app.js';
import { devLogin, readLaunchToken, type Me } from './auth.js';
import { DEV_LOGIN } from './config.js';
import { DEV } from './device.js';
import { connectHub, getWallet, hubRoom, initHub, moonLogo } from './hub.js';
import { av } from './launcher-av.js';
import { bridge } from './launcher-bridge.js';
import { loadSettings } from './launcher.js';
import { resume } from './net.js';
import { initTable, leaveTable, openTable, resumeTable, tableRoom } from './table.js';
import { $, $$, fmt, modal } from './ui.js';

function route() {
  const h = location.hash.slice(1);
  const v = h === 'table' && tableRoom() ? 'table' : 'floor';
  $$('.view').forEach(s => s.classList.toggle('on', s.id === v));
  document.body.dataset.view = v;
  if (v === 'floor') document.body.classList.remove('talk');
}

async function signIn(): Promise<Me> {
  const me = readLaunchToken();
  if (me) return me;
  const box = $('#login');
  box.hidden = false;
  if (!DEV_LOGIN) return new Promise(() => {});
  $('#devLogin').hidden = false;
  $('#loginMsg').textContent = 'No launcher sign-in found. This build allows a quick dev sign-in with just a name.';
  return new Promise(res => {
    $('#devLogin').addEventListener('submit', async e => {
      e.preventDefault();
      const n = $<HTMLInputElement>('#devName').value.trim();
      if (!n) return;
      try { const m = await devLogin(n); box.hidden = true; res(m); } catch (err: any) { $('#loginMsg').textContent = err.message; }
    });
  });
}

function offerBank() {
  const w = getWallet(); if (!w) return;
  const { close } = modal(`<h2>Out of chips?</h2>
    <p>${w.canRescue ? `Your bank is empty. Take today's rescue grant of <b>${fmt(w.rescue)}</b> chips.` : `Your bank is under ${fmt(w.topUpTo)}. Claim today's free top-up.`}</p>
    <button class="gold big" id="obClaim">${w.canRescue ? `Take +${fmt(w.rescue)}` : `Top up to ${fmt(w.topUpTo)}`}</button>`);
  $('#obClaim').addEventListener('click', () => { hubRoom()?.send('claim', { kind: w.canRescue ? 'rescue' : 'topup' }); close(); });
}

async function boot() {
  const orient = () => {
    const b = document.body;
    b.classList.toggle('portrait', matchMedia('(orientation: portrait)').matches);
    (['phone', 'tablet', 'desktop'] as const).forEach(k => b.classList.toggle('lay-' + k, DEV.kind === k));
    b.classList.toggle('touch', DEV.input === 'touch');
  };
  addEventListener('resize', orient);
  orient();
  $$('[data-moon]').forEach(el => { el.innerHTML = moonLogo(Number(el.dataset.moon) || 40); });
  app.me = await signIn();
  av.useAccount(await loadSettings());
  $('#meName').textContent = app.me.name;
  initHub(); initTable();
  addEventListener('hashchange', route);
  addEventListener('auth-expired', () => { $('#login').hidden = false; $('#loginMsg').textContent = 'Your sign-in expired. Open the casino from your launcher again.'; });
  document.addEventListener('open-table', e => { const d = (e as CustomEvent).detail; void openTable(d.roomId, d.watch); });
  document.addEventListener('offer-bank', offerBank);
  document.addEventListener('wallet', e => {
    const w = (e as CustomEvent).detail;
    $$('[data-bank]').forEach(el => { el.textContent = fmt(w.chips); });
  });
  $('#floorAv').addEventListener('click', () => av.open());
  $('#rotateGo').addEventListener('click', () => { document.body.classList.add('rotok'); });
  route();
  const r = await resume();
  // A friend's invite (#join=<roomId>) wins over the table you were at.
  const join = bridge.takeJoin();
  void connectHub(id => void openTable(id));
  if (join) { if (r) await r.leave(true).catch(() => {}); await openTable(join); }
  else if (r) await resumeTable(r);
  route();
  addEventListener('beforeunload', () => { void leaveTable; });
  // Stand-in cameras for layout work (development builds only, ?camdemo).
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('camdemo')) void import('./dev-cams.js');
  if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => {});
}

void boot();
