// Stand-in for the Game Launcher while developing Paper Moon Casino. Implements the launcher side of
// docs/launcher-sync.md: player tokens, settings, and the signed chip bank calls. Data lives in memory
// (chips) and ./data/launcher.json (settings). Never run this in production.
import { MemoryChipBank } from '@paper-moon/rules';
import cors from 'cors';
import express from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SignJWT, jwtVerify } from 'jose';
import { mockLook } from './looks.js';

const PORT = Number(process.env.PORT ?? 4000);
const JWT_SECRET = new TextEncoder().encode(process.env.LAUNCHER_JWT_SECRET ?? 'dev-launcher-secret');
const RESULT_SECRET = process.env.LAUNCHER_RESULT_SECRET ?? 'dev-result-secret';
const AUDIENCE = 'paper-moon';
const ISSUER = 'paper-moon-dev-launcher';
const FILE = path.resolve(process.env.DATA_FILE ?? './data/launcher.json');

interface PlayerRec { id: string; name: string; fam: string; shared: Record<string, unknown>; game: Record<string, unknown> }
const db: { players: Record<string, PlayerRec>; reports: unknown[] } = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { players: {}, reports: [] };
const save = () => { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(db, null, 1)); };
const chips = new MemoryChipBank();

const player = (id: string, name = 'Player'): PlayerRec =>
  (db.players[id] ??= { id, name, fam: 'dev', shared: { micVolume: 80, speakerVolume: 70, noiseSuppression: true }, game: {} });

const app = express();
app.use(cors({ origin: true }));
app.use(express.json({ limit: '64kb', verify: (req: any, _res, buf) => { req.rawBody = buf.toString('utf8'); } }));

async function auth(req: express.Request): Promise<PlayerRec> {
  const h = req.header('authorization');
  if (!h?.startsWith('Bearer ')) throw new Error('missing token');
  const { payload } = await jwtVerify(h.slice(7), JWT_SECRET, { audience: AUDIENCE, issuer: ISSUER });
  return player(payload.sub!, String(payload.name));
}
const guard = (fn: (req: express.Request, res: express.Response, p: PlayerRec) => unknown) =>
  async (req: express.Request, res: express.Response) => {
    let p: PlayerRec;
    try { p = await auth(req); } catch { return res.status(401).json({ error: 'Sign in again' }); }
    try { await fn(req, res, p); } catch (e: any) { res.status(400).json({ error: e.message }); }
  };

const issue = (p: PlayerRec) => new SignJWT({ name: p.name, fam: p.fam }).setProtectedHeader({ alg: 'HS256' }).setSubject(p.id).setIssuer(ISSUER).setAudience(AUDIENCE)
  .setIssuedAt().setExpirationTime('1h').sign(JWT_SECRET);

/* dev sign-in (the real launcher has its own accounts) */
app.post('/dev/login', async (req, res) => {
  const name = String(req.body?.name ?? '').trim().slice(0, 24);
  if (!name) return res.status(400).json({ error: 'name required' });
  const p = player('p_' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name);
  p.name = name; save();
  chips.name(p.id, p.name, p.fam);
  res.json({ token: await issue(p), player: { id: p.id, name: p.name } });
});

app.post('/v1/games/:game/token', guard(async (_req, res, p) => res.json({ token: await issue(p) })));
app.get('/v1/me', guard((_req, res, p) => res.json({ id: p.id, displayName: p.name })));
app.get('/v1/looks', guard((req, res) => {
  const ids = String(req.query.ids ?? '').split(',').filter(Boolean).slice(0, 20);
  res.json({ looks: Object.fromEntries(ids.map((id) => [id, mockLook(id, (db.players as Record<string, { name?: string }>)[id]?.name ?? id)])) });
}));
app.get('/v1/me/settings', guard((_req, res, p) => res.json({ shared: p.shared, game: p.game })));
app.put('/v1/me/settings', guard((req, res, p) => {
  if (req.body?.shared) Object.assign(p.shared, req.body.shared);
  if (req.body?.game) Object.assign(p.game, req.body.game);
  save();
  res.json({ shared: p.shared, game: p.game });
}));

/* signed calls from the casino server */
function verifySignature(req: any): boolean {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(req.header('x-game-signature') ?? ''));
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > 300) return false;
  const want = createHmac('sha256', RESULT_SECRET).update(`${m[1]}.${req.rawBody}`).digest();
  return timingSafeEqual(want, Buffer.from(m[2], 'hex'));
}
const signed = (fn: (req: express.Request, res: express.Response) => unknown) => (req: express.Request, res: express.Response) => {
  if (!verifySignature(req)) return res.status(401).json({ error: 'bad signature' });
  return fn(req, res);
};

app.post('/v1/casino/wallets', signed((req, res) => {
  const wallets: Record<string, unknown> = {};
  for (const id of (req.body?.playerIds ?? []).map(String)) wallets[id] = { ...chips.summary(id), checkin: req.body.checkin ? chips.checkin(id) : null };
  res.json({ wallets });
}));
app.post('/v1/casino/claim', signed((req, res) => {
  const id = String(req.body?.playerId); const r = chips.claim(id, String(req.body?.kind));
  res.status(r.ok ? 200 : 409).json({ ...r, wallet: chips.summary(id) });
}));
app.post('/v1/casino/settle', signed((req, res) => {
  const r = chips.settle(String(req.body?.ref), (req.body?.entries ?? []).map((e: any) => ({ playerId: String(e.playerId), delta: Number(e.delta), note: e.note })));
  res.status(r.duplicate ? 200 : 201).json({ ref: req.body?.ref, balances: r.balances, loans: r.loans, repaid: r.repaid });
}));
app.post('/v1/casino/loan', signed((req, res) => {
  const id = String(req.body?.playerId); const action = req.body?.action;
  if (action !== 'borrow' && action !== 'repay') return res.status(422).json({ error: 'action must be borrow or repay.' });
  const r = action === 'borrow' ? chips.borrow(id, Number(req.body?.amount)) : chips.repay(id, Number(req.body?.amount));
  res.status(r.ok ? 200 : 409).json({ ...r, wallet: chips.summary(id) });
}));
app.post('/v1/casino/loans', signed((_req, res) => res.json({ rows: chips.loanBoard() })));
app.post('/v1/casino/leaderboard', signed((req, res) => {
  const id = String(req.body?.playerId);
  res.json({ rows: chips.leaderboard(req.body?.board === 'win' ? 'win' : 'chips', req.body?.scope === 'family' ? db.players[id]?.fam ?? null : null), familyName: 'Dev family' });
}));
app.post('/v1/casino/history', signed((req, res) => res.json({ entries: chips.history(String(req.body?.playerId)), loans: chips.loanHistory(String(req.body?.playerId)) })));
app.post('/v1/reports', signed((req, res) => { db.reports.push(req.body); save(); res.status(202).json({ ok: true }); }));

app.listen(PORT, () => console.log(`Dev launcher on :${PORT} (dev secrets unless set)`));
