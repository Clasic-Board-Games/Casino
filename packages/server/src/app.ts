import { Server, matchMaker } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import cors from 'cors';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { bearer, verifyPlayerToken } from './auth.js';
import { bank } from './bank.js';
import { config } from './config.js';
import { BaccaratTable } from './rooms/BaccaratTable.js';
import { BlackjackTable } from './rooms/BlackjackTable.js';
import { DomerollTable, RollhouseTable } from './rooms/DiceTable.js';
import { HoldemTable } from './rooms/HoldemTable.js';
import { Hub } from './rooms/Hub.js';
import { RouletteTable } from './rooms/RouletteTable.js';
import { voiceEnabled, voiceToken } from './voice.js';
import { report } from './report.js';

/** One server runs every casino table: one container to update. */
export function createApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(cors({ origin: config.clientOrigins.length ? config.clientOrigins : true }));
  app.use(express.json({ limit: '32kb' }));

  app.get('/health', async (_req, res) => {
    res.json({ ok: true, rooms: (await matchMaker.query({})).length, chipsPending: await bank.pending(), voice: voiceEnabled(), launcher: !!config.launcher.apiUrl });
  });

  /** LiveKit token for floor or table voice. Body: { room: "lobby" | "table:<roomId>" }. */
  app.post('/api/voice-token', async (req, res) => {
    try {
      const player = await verifyPlayerToken(bearer(req.header('authorization')));
      res.json(await voiceToken(player, String(req.body?.room ?? '')));
    } catch (err: any) {
      res.status(err.status ?? 401).json({ error: err.message });
    }
  });

  /** Report a player (stored, and sent to the launcher). */
  app.post('/api/report', async (req, res) => {
    try {
      const player = await verifyPlayerToken(bearer(req.header('authorization')));
      await report(player, req.body ?? {});
      res.json({ ok: true });
    } catch (err: any) { res.status(err.status ?? 401).json({ error: err.message }); }
  });

  if (config.clientDir) {
    app.use(express.static(config.clientDir, { index: false, maxAge: '7d', setHeaders: (res, file) => { if (/(index\.html|sw\.js|manifest\.webmanifest)$/.test(file)) res.setHeader('cache-control', 'no-cache'); } }));
    app.get('/', (_req, res) => { res.setHeader('cache-control', 'no-cache'); res.sendFile(path.join(config.clientDir, 'index.html')); });
  }

  const server = http.createServer(app);
  const gameServer = new Server({ transport: new WebSocketTransport({ server, pingInterval: 5000, pingMaxRetries: 4 }) });
  gameServer.define('hub', Hub);
  gameServer.define('domeroll', DomerollTable).enableRealtimeListing();
  gameServer.define('rollhouse', RollhouseTable).enableRealtimeListing();
  gameServer.define('velvet-nine', BaccaratTable).enableRealtimeListing();
  gameServer.define('velvet-ace', BlackjackTable).enableRealtimeListing();
  gameServer.define('showdown', HoldemTable).enableRealtimeListing();
  gameServer.define('tidewheel', RouletteTable).enableRealtimeListing();
  return { app, server, gameServer };
}
