const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(String(v)));

export function loadConfig(env = process.env) {
  const need = k => {
    if (!env[k]) throw new Error(`Missing environment variable ${k}. See .env.example.`);
    return env[k];
  };
  const jwtSecret = need('JWT_SECRET');
  if (jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters.');
  return {
    mongoUri: need('MONGODB_URI'),
    dbName: env.MONGODB_DB || 'kharcha',
    jwtSecret,
    port: Number(env.PORT) || 8080,
    origins: (env.CORS_ORIGINS || 'https://localhost,http://localhost,capacitor://localhost').split(',').map(s => s.trim()).filter(Boolean),
    allowSignup: bool(env.ALLOW_SIGNUP, true),
    maxUsers: Number(env.MAX_USERS) || 3,
    tokenDays: Number(env.TOKEN_DAYS) || 60
  };
}
