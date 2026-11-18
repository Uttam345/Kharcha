import { loadConfig } from './src/config.js';
import { openDb } from './src/db.js';
import { createApp } from './src/app.js';

const cfg = loadConfig();
const dbh = await openDb(cfg);
const app = createApp({ getDb: () => dbh, cfg });
const server = app.listen(cfg.port, () => console.log(`kharcha-api listening on :${cfg.port}`));
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => server.close(() => dbh.close().finally(() => process.exit(0))));
}
