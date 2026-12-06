import { config } from './config.js';
import { createApp } from './app.js';
import { bank } from './bank.js';

const { gameServer } = createApp();
await bank.start();
await gameServer.listen(config.port);
console.log(`Paper Moon Casino server on :${config.port}${config.devAuth ? ' (DEV_AUTH on: unsigned dev tokens accepted)' : ''}${config.launcher.apiUrl ? '' : ' (no launcher: in-memory chip bank)'}`);

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, async () => {
    bank.stop();
    await bank.flush().catch(() => {});
    await gameServer.gracefullyShutdown(false).catch(() => {});
    process.exit(0);
  });
}
