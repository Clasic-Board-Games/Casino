// The Paper Moon Casino floor: the live list of tables (Colyseus' lobby), your chip bank (daily streak, top-up,
// rescue), chip boards, floor chat, and Quick Seat (your family's or friends' table first, else a new table).
import { LobbyRoom, matchMaker, type AuthContext, type Client } from '@colyseus/core';
import { GAMES, GAME_INFO, TIERS, loanRoom, type GameId, type TableMeta, type Tier } from '@paper-moon/rules';
import { verifyPlayerToken, type Player } from '../auth.js';
import { bank } from '../bank.js';

interface Line { at: number; id: string; name: string; text: string; sys?: boolean }
const fmtN = (n: number) => Math.round(n).toLocaleString('en-US');

export class Hub extends LobbyRoom {
  online = new Map<string, Player>();
  chat: Line[] = [];
  lastChat = new Map<string, number>();

  async onCreate(options: any) {
    await super.onCreate(options);
    this.onMessage('wallet', c => void this.sendWallet(c, false));
    this.onMessage('claim', async (c, m: { kind: string }) => {
      const p = this.online.get(c.sessionId); if (!p) return;
      try {
        const r = await bank.claim(p.id, m?.kind === 'rescue' ? 'rescue' : 'topup');
        c.send('claimed', { ok: r.ok, error: r.error, added: (r as any).added ?? 0, kind: m?.kind });
      } catch (e: any) { c.send('claimed', { ok: false, error: 'The chip bank is busy. Try again in a moment.' }); console.warn('[hub] claim', e?.message); }
      void this.sendWallet(c, false);
    });
    this.onMessage('board', async (c, m: { board?: string; scope?: string }) => {
      const p = this.online.get(c.sessionId); if (!p) return;
      const board = m?.board === 'win' ? 'win' : 'chips'; const scope = m?.scope === 'site' ? 'site' : 'family';
      try { c.send('board', { board, scope, ...(await bank.backend.leaderboard(p.id, board, scope)) }); } catch { c.send('board', { board, scope, rows: [], error: true }); }
    });
    this.onMessage('history', async c => {
      const p = this.online.get(c.sessionId); if (!p) return;
      try { c.send('history', await bank.backend.history(p.id)); } catch { c.send('history', []); }
    });
    // Paper Moon Bank: borrow or repay, the public loan board, your loan history.
    this.onMessage('loan', async (c, m: { action?: string; amount?: number }) => {
      const p = this.online.get(c.sessionId); if (!p) return;
      const action = m?.action === 'repay' ? 'repay' : 'borrow';
      const amount = Math.trunc(Number(m?.amount) || 0);
      try {
        const r = await bank.loan(p.id, action, amount);
        c.send('loaned', { ok: r.ok, error: r.error, action, amount: action === 'borrow' ? r.borrowed ?? 0 : r.paid ?? 0, interest: r.interest ?? 0, owed: bank.owed(p.id) });
        if (r.ok) {
          const owed = bank.owed(p.id);
          if (action === 'borrow') this.sysLine(`Bank: ${p.name} borrowed ${fmtN(r.borrowed ?? amount)} chips (owes ${fmtN(owed)})`);
          else if (!owed) this.sysLine(`Bank: ${p.name} paid off a loan`);
          this.broadcast('loansChanged', {});
        }
      } catch (e: any) { c.send('loaned', { ok: false, action, error: 'The bank is busy. Try again in a moment.' }); console.warn('[hub] loan', e?.message); }
      void this.sendWallet(c, false, true);
    });
    this.onMessage('loans', async c => {
      try { c.send('loans', await bank.backend.loans()); } catch { c.send('loans', []); }
    });
    this.onMessage('loanHistory', async c => {
      const p = this.online.get(c.sessionId); if (!p) return;
      try { c.send('loanHistory', await bank.backend.loanHistory(p.id)); } catch { c.send('loanHistory', []); }
    });
    this.onMessage('quickSeat', async (c, m: { game: GameId; tier?: Tier; friends?: string[]; crapless?: boolean; wheel?: 'euro' | 'amer' }) => {
      const p = this.online.get(c.sessionId); if (!p) return;
      try { c.send('seat', { roomId: await this.quickSeat(p, m) }); } catch (e: any) { c.send('seat', { error: e.message }); }
    });
    this.onMessage('create', async (c, m: { game: GameId; options?: Record<string, unknown> }) => {
      const p = this.online.get(c.sessionId); if (!p) return;
      if (!GAMES.includes(m?.game)) return c.send('seat', { error: 'Pick a table game.' });
      const room = await matchMaker.createRoom(m.game, { ...(m.options ?? {}) });
      c.send('seat', { roomId: room.roomId });
    });
    this.onMessage('chat', (c, m: { text: string }) => {
      const p = this.online.get(c.sessionId);
      const text = String(m?.text ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 300);
      if (!p || !text || Date.now() - (this.lastChat.get(c.sessionId) ?? 0) < 700) return;
      this.lastChat.set(c.sessionId, Date.now());
      const l = { at: Date.now(), id: p.id, name: p.name, text };
      this.chat.push(l); if (this.chat.length > 150) this.chat.shift();
      this.broadcast('chat', l);
    });
    bank.on('changed', this.onBank);
  }

  onDispose() { bank.off('changed', this.onBank); }

  private sysLine(text: string) {
    const l: Line = { at: Date.now(), id: '', name: 'Bank', text, sys: true };
    this.chat.push(l); if (this.chat.length > 150) this.chat.shift();
    this.broadcast('chat', l);
  }

  private onBank = (ids: string[]) => {
    for (const c of this.clients) { const p = this.online.get(c.sessionId); if (p && ids.includes(p.id)) void this.sendWallet(c, false, true); }
  };

  async onAuth(_c: Client, _o: any, ctx: AuthContext) { return verifyPlayerToken(ctx.token); }

  async onJoin(client: Client, options: any, player?: Player) {
    super.onJoin(client, options);
    const p = (player ?? client.auth) as Player;
    this.online.set(client.sessionId, p);
    if ((bank.backend as any).names) (bank.backend as any).names.set(p.id, { name: p.name, fam: p.fam });
    client.send('me', p);
    client.send('chatHistory', this.chat.slice(-80));
    await this.sendWallet(client, true);
    this.sendOnline();
  }

  onLeave(client: Client) {
    super.onLeave(client);
    this.online.delete(client.sessionId);
    this.sendOnline();
  }

  private async sendWallet(c: Client, checkin: boolean, cached = false) {
    const p = this.online.get(c.sessionId); if (!p) return;
    try {
      const s = cached && bank.summaries.has(p.id) ? bank.summaries.get(p.id)! : (await bank.load([p.id], checkin))[p.id];
      if (!s?.allowed) return c.send('wallet', { allowed: false });
      const owed = bank.owed(p.id);
      const loan = s.loan ? { ...s.loan, owed, room: loanRoom(owed), borrowed: owed ? s.loan.borrowed : 0, paid: owed ? s.loan.paid : 0 } : undefined;
      c.send('wallet', { ...s, chips: bank.available(p.id), onFelt: bank.felt(p.id), loan });
    } catch (e: any) {
      c.send('wallet', { error: 'The chip bank is not answering. Your chips are safe; try again in a moment.' });
      console.warn('[hub] wallet', e?.message);
    }
  }

  private sendOnline() {
    const seen = new Map<string, Player>();
    this.online.forEach(p => seen.set(p.id, p));
    this.broadcast('online', [...seen.values()].map(p => ({ id: p.id, name: p.name, fam: p.fam })));
  }

  /**
   * Quick Seat: the best open table for this game and room (a family member or friend sitting there first,
   * then the most people), or a new table. Craps games match Classic or Crapless as picked, roulette matches Single or Double zero.
   */
  async quickSeat(p: Player, m: { game: GameId; tier?: Tier; friends?: string[]; crapless?: boolean; wheel?: 'euro' | 'amer' }): Promise<string> {
    if (!GAMES.includes(m?.game)) throw new Error('Pick a table game.');
    const tier = TIERS.includes(m.tier as Tier) ? (m.tier as Tier) : 'low';
    const dice = GAME_INFO[m.game].kind === 'dice';
    const crapless = dice && m.crapless === true;
    const wheelGame = GAME_INFO[m.game].kind === 'roulette';
    const wheel = m.wheel === 'amer' ? 'amer' : 'euro';
    const friends = new Set((Array.isArray(m.friends) ? m.friends : []).map(String).slice(0, 500));
    const rooms = await matchMaker.query({ name: m.game });
    let best: { id: string; score: number } | null = null;
    for (const r of rooms) {
      const md = r.metadata as TableMeta | undefined;
      if (!md || md.tier !== tier || md.open <= 0 || r.locked) continue;
      if (dice && !!md.crapless !== crapless) continue;
      if (wheelGame && (md.wheel ?? 'euro') !== wheel) continue;
      if (md.seats.some(s => s.id === p.id)) return r.roomId;
      const fam = md.seats.some(s => ((p.fam && s.fam === p.fam) || (s.id && friends.has(s.id))));
      const score = (fam ? 1000 : 0) + md.humans * 10 + md.open;
      if (!best || score > best.score) best = { id: r.roomId, score };
    }
    if (best && best.score >= 1000) return best.id;
    // No family or friends table: a fresh table, so you can play right away (alone is fine).
    const room = await matchMaker.createRoom(m.game, { tier, ...(dice ? { crapless } : {}), ...(wheelGame ? { wheel } : {}) });
    return room.roomId;
  }
}
