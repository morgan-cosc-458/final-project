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

export function createAuth({ db, secret, sendCode, secure, now = () => Math.floor(Date.now() / 1000) }) {
  const codeDigest = (email, code) => createHmac('sha256', secret).update(email + ':' + code).digest('hex');
  const cookie = (token, age) =>
    `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;

  return {
    user(req) {
      const token = readToken(req);
      if (!token) return null;
      return db.prepare(`
        SELECT users.id, users.email FROM sessions JOIN users ON users.id = sessions.user_id
        WHERE sessions.digest = ? AND sessions.expires_at > ?
      `).get(tokenDigest(token), now()) ?? null;
    },

    async request(body) {
      const email = normalizeMorganEmail(body?.email);
      if (!email) return [400, { error: 'Enter a valid @morgan.edu email address.' }];
      const time = now();
      const code = String(randomInt(1_000_000)).padStart(6, '0');
      const digest = codeDigest(email, code);
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('DELETE FROM email_codes WHERE expires_at <= ?').run(time);
        const change = db.prepare(`
          INSERT INTO email_codes VALUES (?, ?, ?, ?, 0)
          ON CONFLICT(email) DO UPDATE SET digest=excluded.digest, expires_at=excluded.expires_at,
            sent_at=excluded.sent_at, attempts=0 WHERE email_codes.sent_at <= ?
        `).run(email, digest, time + codeLifetime, time, time - resendDelay);
        if (!change.changes) {
          db.exec('ROLLBACK');
          return [429, { error: 'Wait one minute before requesting another code.' }];
        }
        const budget = db.prepare(`
          INSERT INTO email_delivery_budget VALUES (1, ?, 1)
          ON CONFLICT(id) DO UPDATE SET
            window_start = CASE WHEN window_start <= ? THEN excluded.window_start ELSE window_start END,
            attempts = CASE WHEN window_start <= ? THEN 1 ELSE attempts + 1 END
          WHERE window_start <= ? OR attempts < ?
        `).run(time, time - deliveryWindow, time - deliveryWindow, time - deliveryWindow, deliveryLimit);
        if (!budget.changes) {
          db.exec('ROLLBACK');
          return [429, { error: 'Too many sign-in codes were requested. Try again in a few minutes.' }];
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      try {
        await sendCode(email, code);
      } catch {
        db.prepare('DELETE FROM email_codes WHERE email = ? AND digest = ?').run(email, digest);
        return [503, { error: 'Email delivery is unavailable. Try again shortly.' }];
      }
      return [200, { sent: true }];
    },

    verify(body) {
      const email = normalizeMorganEmail(body?.email);
      const code = body?.code;
      const error = [400, { error: 'This code is invalid or expired. Request a new code if needed.' }];
      if (!email || typeof code !== 'string' || !/^\d{6}$/.test(code)) return error;
      const time = now();
      const saved = db.prepare('SELECT * FROM email_codes WHERE email = ?').get(email);
      if (!saved || saved.expires_at <= time || saved.attempts >= maxAttempts) return error;
      if (!timingSafeEqual(Buffer.from(saved.digest), Buffer.from(codeDigest(email, code)))) {
        db.prepare('UPDATE email_codes SET attempts = attempts + 1 WHERE email = ?').run(email);
        return error;
      }
      const token = randomBytes(32).toString('hex');
      db.exec('BEGIN IMMEDIATE');
      try {
        const deleted = db.prepare('DELETE FROM email_codes WHERE email = ? AND digest = ? AND attempts < ?')
          .run(email, saved.digest, maxAttempts);
        if (!deleted.changes) {
          db.exec('ROLLBACK');
          return error;
        }
        const user = db.prepare(`
          INSERT INTO users(email, verified_at) VALUES (?, ?)
          ON CONFLICT(email) DO UPDATE SET verified_at=excluded.verified_at RETURNING id
        `).get(email, time);
        db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(time);
        db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(tokenDigest(token), user.id, time + sessionLifetime);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return [200, { verified: true }, cookie(token, sessionLifetime)];
    },

    logout(req) {
      const token = readToken(req);
      if (token) db.prepare('DELETE FROM sessions WHERE digest = ?').run(tokenDigest(token));
      return [200, { verified: false }, cookie('', 0)];
    }
  };
}
