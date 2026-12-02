import { loadConfig, describeMongoTarget } from './src/config.js';
import { openDb } from './src/db.js';
import { createApp } from './src/app.js';

/** One readable message and a non-zero exit, so the host's deploy log shows the cause instead of a stack trace. */
function fail(e) {
  console.error(`\nkharcha-api could not start: ${e.message}`);
  if (e.hint) console.error(`  -> ${e.hint}`);
  if (!e.hint) console.error(e.stack);
  console.error('');
  process.exit(1);
}

let cfg, dbh;
try {
  cfg = loadConfig();
  console.log(`Connecting to MongoDB at ${describeMongoTarget(cfg.mongoUri)} (database "${cfg.dbName}")...`);
  dbh = await openDb(cfg);
} catch (e) {
  fail(e);
}

const app = createApp({ getDb: () => dbh, cfg });
const server = app.listen(cfg.port, () => {
  console.log(`kharcha-api ready on :${cfg.port} (sign-ups ${cfg.allowSignup ? 'open' : 'closed'})`);
});
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => server.close(() => dbh.close().finally(() => process.exit(0))));
}
