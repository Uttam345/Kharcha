import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { SignJWT, jwtVerify } from 'jose';

const scryptP = promisify(scrypt);
const N = 32768, R = 8, P = 1, KEYLEN = 64;
const maxmem = n => 128 * n * R * 2;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptP(password, salt, KEYLEN, { N, r: R, p: P, maxmem: maxmem(N) });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [alg, n, r, p, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const key = await scryptP(password, Buffer.from(salt, 'base64'), expected.length, { N: +n, r: +r, p: +p, maxmem: maxmem(+n) });
  return timingSafeEqual(key, expected);
}

let dummy;
/** Same cost as a real check, so an unknown username takes as long as a wrong password. */
export async function burnPasswordCheck(password) {
  dummy ||= await hashPassword('not-a-real-password');
  await verifyPassword(password, dummy);
}

const keyOf = cfg => new TextEncoder().encode(cfg.jwtSecret);

export function signToken(cfg, user) {
  return new SignJWT({ tv: user.tv || 0 })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(user._id))
    .setIssuedAt()
    .setExpirationTime(`${cfg.tokenDays}d`)
    .sign(keyOf(cfg));
}

export async function readToken(cfg, header) {
  const m = /^Bearer\s+(\S+)$/.exec(header || '');
  if (!m) return null;
  try {
    const { payload } = await jwtVerify(m[1], keyOf(cfg), { algorithms: ['HS256'] });
    return { id: payload.sub, tv: payload.tv || 0 };
  } catch { return null; }
}

export const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
export const cleanUsername = v => String(v ?? '').trim().toLowerCase();
export const goodPassword = v => typeof v === 'string' && v.length >= 8 && v.length <= 128;
