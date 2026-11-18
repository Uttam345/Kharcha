// Vercel entry point. Other hosts use server.js.
import { loadConfig } from '../src/config.js';
import { sharedDb } from '../src/db.js';
import { createApp } from '../src/app.js';

const cfg = loadConfig();
export default createApp({ getDb: () => sharedDb(cfg), cfg });
