import { asDataStore } from './data-store.mjs';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const cookieName = 'bear_session';
const sessionLifetime = 8 * 60 * 60;
const codeLifetime = 10 * 60;
const resendDelay = 60;
const maxAttempts = 5;
const deliveryWindow = 10 * 60;
const deliveryLimit = 30;

export function normalizeMorganEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@morgan\.edu$/.test(email)
    ? email : null;
}

function tokenDigest(token) {
  return createHash('sha256').update(token).digest('hex');
}

function readToken(req) {
  return req.headers.cookie?.match(/(?:^|;\s*)bear_session=([a-f0-9]{64})(?:;|$)/)?.[1];
}

class RejectedRequest extends Error {
  constructor(response) { super(); this.response = response; }
}

export function createAuth({ db, secret, sendCode, secure, now = () => Math.floor(Date.now() / 1000) }) {
  db = asDataStore(db);
  const codeDigest = (email, code) => createHmac('sha256', secret).update(email + ':' + code).digest('hex');
  const cookie = (token, age) =>
    `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;

  return {
    async user(req) {
      const token = readToken(req);
      if (!token) return null;
      return await db.get(`
        SELECT users.id, users.email FROM sessions JOIN users ON users.id = sessions.user_id
        WHERE sessions.digest = ? AND sessions.expires_at > ?
      `, tokenDigest(token), now()) ?? null;
    },

    async request(body) {
      const email = normalizeMorganEmail(body?.email);
      if (!email) return [400, { error: 'Enter a valid @morgan.edu email address.' }];
      const time = now();
      const code = String(randomInt(1_000_000)).padStart(6, '0');
      const digest = codeDigest(email, code);
      try {
        await db.transaction(async tx => {
          await tx.run('DELETE FROM email_codes WHERE expires_at <= ?', time);
          const change = await tx.run(`
            INSERT INTO email_codes VALUES (?, ?, ?, ?, 0)
            ON CONFLICT(email) DO UPDATE SET digest=excluded.digest, expires_at=excluded.expires_at,
              sent_at=excluded.sent_at, attempts=0 WHERE email_codes.sent_at <= ?
          `, email, digest, time + codeLifetime, time, time - resendDelay);
          if (!change.changes) {
            throw new RejectedRequest([429, { error: 'Wait one minute before requesting another code.' }]);
          }
          const budget = await tx.run(`
            INSERT INTO email_delivery_budget VALUES (1, ?, 1)
            ON CONFLICT(id) DO UPDATE SET
              window_start = CASE WHEN email_delivery_budget.window_start <= ? THEN excluded.window_start ELSE email_delivery_budget.window_start END,
              attempts = CASE WHEN email_delivery_budget.window_start <= ? THEN 1 ELSE email_delivery_budget.attempts + 1 END
            WHERE email_delivery_budget.window_start <= ? OR email_delivery_budget.attempts < ?
          `, time, time - deliveryWindow, time - deliveryWindow, time - deliveryWindow, deliveryLimit);
          if (!budget.changes) {
            throw new RejectedRequest([429, { error: 'Too many sign-in codes were requested. Try again in a few minutes.' }]);
          }
        });
      } catch (error) {
        if (error instanceof RejectedRequest) return error.response;
        throw error;
      }
      try {
        await sendCode(email, code);
      } catch {
        await db.run('DELETE FROM email_codes WHERE email = ? AND digest = ?', email, digest);
        return [503, { error: 'Email delivery is unavailable. Try again shortly.' }];
      }
      return [200, { sent: true }];
    },

    async verify(body) {
      const email = normalizeMorganEmail(body?.email);
      const code = body?.code;
      const error = [400, { error: 'This code is invalid or expired. Request a new code if needed.' }];
      if (!email || typeof code !== 'string' || !/^\d{6}$/.test(code)) return error;
      const time = now();
      const saved = await db.get('SELECT * FROM email_codes WHERE email = ?', email);
      if (!saved || saved.expires_at <= time || saved.attempts >= maxAttempts) return error;
      if (!timingSafeEqual(Buffer.from(saved.digest), Buffer.from(codeDigest(email, code)))) {
        await db.run('UPDATE email_codes SET attempts = attempts + 1 WHERE email = ? AND digest = ?', email, saved.digest);
        return error;
      }
      const token = randomBytes(32).toString('hex');
      const verified = await db.transaction(async tx => {
        const deleted = await tx.run('DELETE FROM email_codes WHERE email = ? AND digest = ? AND attempts < ? AND expires_at > ?',
          email, saved.digest, maxAttempts, now());
        if (!deleted.changes) return false;
        const user = await tx.get(`
          INSERT INTO users(email, verified_at) VALUES (?, ?)
          ON CONFLICT(email) DO UPDATE SET verified_at=excluded.verified_at RETURNING id
        `, email, time);
        await tx.run('DELETE FROM sessions WHERE expires_at <= ?', time);
        await tx.run('INSERT INTO sessions VALUES (?, ?, ?)', tokenDigest(token), user.id, time + sessionLifetime);
        return true;
      });
      return verified ? [200, { verified: true }, cookie(token, sessionLifetime)] : error;
    },

    async logout(req) {
      const token = readToken(req);
      if (token) await db.run('DELETE FROM sessions WHERE digest = ?', tokenDigest(token));
      return [200, { verified: false }, cookie('', 0)];
    }
  };
}
