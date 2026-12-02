/** A start-up problem the person can fix. `hint` says how. */
export class ConfigError extends Error {
  constructor(message, hint) {
    super(message);
    this.name = 'ConfigError';
    this.hint = hint;
  }
}

const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(String(v)));

/**
 * Cleans the usual copy-paste slips (quotes, a leading "MONGODB_URI=", stray whitespace) and
 * rejects strings that can never connect, with a message that says what to change.
 */
export function normalizeMongoUri(raw) {
  const s = String(raw ?? '')
    .trim()
    .replace(/^MONGODB_URI\s*=\s*/i, '')
    .trim()
    .replace(/^(['"])([\s\S]*)\1$/, '$2')
    .trim();
  if (!/^mongodb(\+srv)?:\/\//i.test(s)) {
    throw new ConfigError(
      'MONGODB_URI must start with mongodb+srv:// (or mongodb://).',
      'In Atlas open Connect > Drivers and copy the whole string. Paste only the string: no quotes, no "MONGODB_URI=".'
    );
  }
  if (/<[^>]*>/.test(s)) {
    throw new ConfigError(
      'MONGODB_URI still contains a <placeholder>.',
      'Replace <db_password> (angle brackets included) with the password of your database user.'
    );
  }
  return s;
}

/** "cluster0.abc.mongodb.net" for logs. Never prints credentials, and prints nothing it cannot recognise as a host. */
export function describeMongoTarget(uri) {
  const rest = String(uri).replace(/^mongodb(\+srv)?:\/\//i, '');
  const authority = rest.split(/[/?]/)[0];
  const host = authority.slice(authority.lastIndexOf('@') + 1);
  return /^[a-z0-9.-]+(:\d+)?(,[a-z0-9.-]+(:\d+)?)*$/i.test(host) ? host : '(host hidden)';
}

export function loadConfig(env = process.env) {
  const need = (k, hint) => {
    if (!env[k] || !String(env[k]).trim()) throw new ConfigError(`Missing environment variable ${k}.`, hint || 'See backend/.env.example.');
    return String(env[k]).trim();
  };
  const jwtSecret = need('JWT_SECRET', 'Any 32+ character random string, e.g.  node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64url\'))"  (render.yaml generates one for you).');
  if (jwtSecret.length < 32) throw new ConfigError('JWT_SECRET must be at least 32 characters.', 'Generate a longer one with the command in .env.example.');
  const mongoUri = normalizeMongoUri(need('MONGODB_URI', 'Set it in the host\'s environment settings (Render: service > Environment). Value: the string from Atlas > Connect > Drivers, with your password in it.'));
  const dbName = (env.MONGODB_DB || 'kharcha').trim();
  if (!/^[A-Za-z0-9_-]{1,38}$/.test(dbName)) throw new ConfigError(`MONGODB_DB "${dbName}" is not a valid database name.`, 'Use letters, digits, - and _ only, e.g. kharcha.');
  return {
    mongoUri,
    dbName,
    jwtSecret,
    port: Number(env.PORT) || 8080,
    origins: (env.CORS_ORIGINS || 'https://localhost,http://localhost,capacitor://localhost').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean),
    allowSignup: bool(env.ALLOW_SIGNUP, true),
    maxUsers: Number(env.MAX_USERS) || 3,
    tokenDays: Number(env.TOKEN_DAYS) || 60
  };
}
