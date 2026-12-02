import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { asDataStore, connectPostgres, databaseUrlFromEnv } from './server/data-store.mjs';
import { openDatabase } from './server/db.mjs';
import { createAuth } from './server/auth.mjs';
import { makeEmailSender } from './server/email.mjs';
import { handleListingWrites } from './server/listing-writes.mjs';
import { listingReads } from './server/listing-reads.mjs';

import { createAiFeature } from './server/ai.mjs';
import { account } from './server/account.mjs';
import { ensureProfileSchema } from './server/profile-schema.mjs';
import { messaging } from './server/messages.mjs';

const assets = new Map([
  ['/account.html', ['account.html', 'text/html']],
  ['/account.js', ['account.js', 'text/javascript']],
  ['/account.css', ['account.css', 'text/css']],
  ['/avatar.mjs', ['avatar.mjs', 'text/javascript']],
  ['/item.html', ['item.html', 'text/html']],
  ['/item.js', ['item.js', 'text/javascript']],
  ['/messages.html', ['messages.html', 'text/html']],
  ['/messages.js', ['messages.js', 'text/javascript']],
  ['/messages.css', ['messages.css', 'text/css']],
  ['/', ['index.html', 'text/html']],
  ['/catalog.mjs', ['catalog.mjs', 'text/javascript']],
  ['/sign-in.js', ['sign-in.js', 'text/javascript']],
  ['/morgan-logo.png', ['morgan-logo.png', 'image/png']],
  // Person 3: marketplace, shared styles and navigation
  ['/marketplace.html', ['marketplace.html', 'text/html']],
  ['/marketplace.js', ['marketplace.js', 'text/javascript']],
  ['/marketplace-state.mjs', ['marketplace-state.mjs', 'text/javascript']],
  ['/labels.mjs', ['labels.mjs', 'text/javascript']],
  ['/nav.mjs', ['nav.mjs', 'text/javascript']],
  ['/seller.html', ['seller.html', 'text/html']],
  ['/seller.js', ['seller.js', 'text/javascript']],
  ['/ai-assistant.js', ['ai-assistant.js', 'text/javascript']],
  ['/ai-assistant.css', ['ai-assistant.css', 'text/css']],
  ['/styles.css', ['styles.css', 'text/css']]
]);

function reply(res, status, body, cookie) {
  if (cookie) res.setHeader('Set-Cookie', cookie);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function json(req, limit = 1_500_000) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw Object.assign(new Error('Send a JSON request.'), { status: 415 });
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > limit) throw Object.assign(new Error('Request is too large.'), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw Object.assign(new Error('Invalid JSON.'), { status: 400 });
  }
}

export function createApp({ db, secret, sendCode, secure = false, now, ai = {}, features = [listingReads, handleListingWrites, messaging, account, createAiFeature(ai)] }) {
  db = asDataStore(db);
  const auth = createAuth({ db, secret, sendCode, secure, now });
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const url = new URL(req.url, 'http://localhost');
      const { pathname } = url;
      if (req.method === 'GET' && assets.has(pathname)) {
        const [file, mime] = assets.get(pathname);
        const body = await readFile(new URL('./public/' + file, import.meta.url));
        res.writeHead(200, { 'Content-Type': mime.startsWith('text/') ? mime + '; charset=utf-8' : mime });
        return res.end(body);
      }
      if (!['GET', 'HEAD'].includes(req.method) && req.headers.origin &&
          req.headers.origin !== (secure ? 'https://' : 'http://') + req.headers.host) {
        return reply(res, 403, { error: 'Cross-origin request denied.' });
      }
      if (req.method === 'GET' && pathname === '/api/session') {
        return reply(res, 200, { verified: Boolean(await auth.user(req)) });
      }
      if (req.method === 'POST') {
        if (pathname === '/api/auth/request-code') return reply(res, ...await auth.request(await json(req)));
        if (pathname === '/api/auth/verify-code') return reply(res, ...await auth.verify(await json(req)));
        if (pathname === '/api/auth/logout') return reply(res, ...await auth.logout(req));
      }
      if (pathname.startsWith('/api/')) {
        const user = await auth.user(req);
        if (!user) return reply(res, 401, { error: 'Verify your Morgan email to continue.' });
        for (const feature of features) {
          if (await feature({ req, res, url, db, user, json: limit => json(req, limit),
            reply: (status, body) => reply(res, status, body) })) return;
        }
      }
      return reply(res, 404, { error: 'This route is not available.' });
    } catch (error) {
      if (!res.headersSent) reply(res, error.status || 500, { error: error.status ? error.message : 'Something went wrong.' });
      else res.end();
      if (!error.status) console.error(error.message);
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const env = process.env;
  const secure = env.NODE_ENV === 'production';
  if (secure && (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32)) {
    throw new Error('Set AUTH_SECRET to a random secret of at least 32 characters in production.');
  }
  if (env.RENDER === 'true' && !env.DATABASE_URL?.trim()) {
    throw new Error('Set DATABASE_URL to the Supabase Session pooler URL in Render.');
  }
  let db;
  try {
    const url = databaseUrlFromEnv(env);
    db = url ? connectPostgres(url) : openDatabase(env.DB_PATH || 'data/bear.sqlite');
    if (url) {
      await db.get('SELECT id FROM users LIMIT 1');
      await ensureProfileSchema(db);
    }
  } catch (error) {
    await db?.close();
    if (error.code === 'DATABASE_URL_INVALID') throw error;
    const code = /^[A-Z0-9_]+$/.test(error.code ?? '') ? error.code : 'UNKNOWN';
    throw new Error(`Database startup check failed (${code}). Check the host's database settings.`);
  }
  const host = env.HOST || '127.0.0.1';
  const port = Number(env.PORT || 3000);
  createApp({ db, secret: env.AUTH_SECRET || randomBytes(32), sendCode: makeEmailSender(env), secure, ai: { env } })
    .listen(port, host, () => console.log(`Bear Marketplace listening on ${host}:${port}`));
}
