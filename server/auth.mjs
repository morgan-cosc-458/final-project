import { asDataStore } from './data-store.mjs';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const sessionLifetime = 8 * 60 * 60;
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

export function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^@\s]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(email)
    ? email : null;
}

function validPassword(value) {
  return typeof value === 'string' && value.length >= 12 && Buffer.byteLength(value) <= 256;
}

function tokenDigest(token) {
  return createHash('sha256').update(token).digest('hex');
}

function readToken(req) {
  return req.headers.cookie?.match(/(?:^|;\s*)bear_session=([a-f0-9]{64})(?:;|$)/)?.[1];
}

export function createAuth({ db, secure, now = () => Math.floor(Date.now() / 1000) }) {
  db = asDataStore(db);
  const cookie = (token, age) =>
    `bear_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
  const attempts = new Map();
  let windowEnd = 0;
  let pending = 0;

  async function withPasswordLimit(req, work) {
    const time = now();
    if (windowEnd <= time) {
      attempts.clear();
      windowEnd = time + 60;
    }
    const ip = secure ? req.headers['x-forwarded-for']?.split(',').at(-1)?.trim() : req.socket.remoteAddress;
    const key = ip || req.socket.remoteAddress;
    const count = attempts.get(key) || 0;
    if (count >= 12 || pending >= 4 || (!count && attempts.size >= 2048)) {
      return [429, { error: 'Too many attempts. Try again in a minute.' }];
    }
    attempts.set(key, count + 1);
    pending++;
    try {
      return await work();
    } finally {
      pending--;
    }
  }

  async function startSession(tx, userId, status) {
    const token = randomBytes(32).toString('hex');
    const time = now();
    await tx.run('DELETE FROM sessions WHERE expires_at <= ?', time);
    await tx.run('INSERT INTO sessions VALUES (?, ?, ?)', tokenDigest(token), userId, time + sessionLifetime);
    return [status, { verified: true }, cookie(token, sessionLifetime)];
  }

  async function user(req) {
    const token = readToken(req);
    if (!token) return null;
    return await db.get(`
      SELECT users.id, users.email FROM sessions JOIN users ON users.id = sessions.user_id
      WHERE sessions.digest = ? AND sessions.expires_at > ?
    `, tokenDigest(token), now()) ?? null;
  }

  return {
    user,

    async register(req, body) {
      const email = normalizeEmail(body?.email);
      if (!email || !validPassword(body?.password)) {
        return [400, { error: 'Enter a valid email and a password with at least 12 characters (256 bytes max).' }];
      }
      return withPasswordLimit(req, async () => {
        const salt = randomBytes(16).toString('hex');
        const digest = await derive(body.password, salt, 64, scryptOptions);
        return db.transaction(async tx => {
          const account = await tx.get(`
            INSERT INTO users(email, verified_at, password_hash) VALUES (?, ?, ?)
            ON CONFLICT(email) DO NOTHING RETURNING id
          `, email, now(), salt + ':' + digest.toString('hex'));
          return account
            ? startSession(tx, account.id, 201)
            : [409, { error: 'This email already has an account. Sign in or use a different email.' }];
        });
      });
    },

    async login(req, body) {
      const email = normalizeEmail(body?.email);
      const rejected = [401, { error: 'Email or password is incorrect.' }];
      if (!email || !validPassword(body?.password)) return rejected;
      return withPasswordLimit(req, async () => {
        const account = await db.get('SELECT id, password_hash FROM users WHERE email = ?', email);
        const [salt, expected] = account?.password_hash?.split(':') || ['0'.repeat(32), '0'.repeat(128)];
        const digest = await derive(body.password, salt, 64, scryptOptions);
        if (!timingSafeEqual(digest, Buffer.from(expected, 'hex')) || !account?.password_hash) return rejected;
        return db.transaction(tx => startSession(tx, account.id, 200));
      });
    },

    async setPassword(req, body) {
      const account = await user(req);
      if (!account) return [401, { error: 'Sign in to continue.' }];
      if (!validPassword(body?.password)) return [400, { error: 'Use a password with at least 12 characters (256 bytes max).' }];
      return withPasswordLimit(req, async () => {
        const salt = randomBytes(16).toString('hex');
        const digest = await derive(body.password, salt, 64, scryptOptions);
        const change = await db.run(
          'UPDATE users SET password_hash = ? WHERE id = ? AND password_hash IS NULL',
          salt + ':' + digest.toString('hex'), account.id
        );
        return change.changes ? [200, { saved: true }] : [409, { error: 'This account already has a password.' }];
      });
    },

    async logout(req) {
      const token = readToken(req);
      if (token) await db.run('DELETE FROM sessions WHERE digest = ?', tokenDigest(token));
      return [200, { verified: false }, cookie('', 0)];
    }
  };
}
