import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../server.mjs';
import { connectPostgres, databaseUrlFromEnv, postgresStore } from '../server/data-store.mjs';
import { applySchema, importSnapshot } from '../database/import-sqlite.mjs';

test('PostgreSQL imports marketplace data and serves the same protected CRUD and messaging', async t => {
  const pg = new PGlite();
  const store = postgresStore({
    connect: async () => ({
      query: (sql, values) => /^(CREATE SCHEMA|ALTER TABLE)/.test(sql) ? pg.exec(sql) : pg.query(sql, values),
      release() {}
    })
  });
  t.after(() => pg.close());
  await applySchema(store);
  await applySchema(store);
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7NUAAAAASUVORK5CYII=', 'base64');
  const snapshot = {
    users: [
      { id: 8, email: 'buyer@morgan.edu', verified_at: 1, display_name: 'Demo Buyer' },
      { id: 12, email: 'seller@morgan.edu', verified_at: 1, display_name: 'Demo Seller' }
    ],
    listings: [{
      id: 31, seller_id: 12, title: 'Demo lamp', description: 'Preview listing', category: 'other',
      condition: 'good', term: 'fall', type: 'sale', price_cents: 1200, trade_terms: null,
      pickup_area: null, photo: image, photo_mime: 'image/png', created_at: 1
    }],
    conversations: [{ id: 9, listing_id: 31, listing_title: 'Demo lamp', buyer_id: 8, seller_id: 12 }],
    messages: [{ id: 4, conversation_id: 9, sender_id: 8, body: 'Is this available?', created_at: 1 }]
  };
  assert.deepEqual(await importSnapshot(store, snapshot), { users: 2, listings: 1, conversations: 1, messages: 1 });
  await assert.rejects(importSnapshot(store, snapshot), /completed SQLite import/);

  const app = createApp({ db: store })
    .listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => new Promise(resolve => app.close(resolve)));
  const base = 'http://127.0.0.1:' + app.address().port;
  const api = (path, { cookie, method = 'GET', data } = {}) => fetch(base + path, {
    method, headers: { ...(cookie ? { cookie } : {}), 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data)
  });

  const password = 'fixture-password';
  async function loginLegacy(id, email) {
    const token = randomBytes(32).toString('hex');
    await store.run('INSERT INTO sessions VALUES (?, ?, ?)', createHash('sha256').update(token).digest('hex'), id, 2_000_000_000);
    const cookie = 'bear_session=' + token;
    assert.equal((await api('/api/auth/set-password', { method: 'POST', cookie, data: { password } })).status, 200);
    const response = await api('/api/auth/login', { method: 'POST', data: { email, password } });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  }

  const buyer = await loginLegacy(8, 'buyer@morgan.edu');
  const seller = await loginLegacy(12, 'seller@morgan.edu');
  const registered = await api('/api/auth/register', { method: 'POST', data: { email: 'third@example.com', password } });
  assert.equal(registered.status, 201);
  const third = registered.headers.get('set-cookie').split(';')[0];
  assert.equal((await api('/api/listings/31/photo')).status, 401);
  const feed = await api('/api/listings?q=lamp&term=fall', { cookie: buyer });
  assert.equal((await feed.json()).listings[0].sellerName, 'Demo Seller');
  const photo = await api('/api/listings/31/photo', { cookie: buyer });
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), image);

  const item = {
    title: 'Textbook', description: 'Some highlighting', category: 'textbooks', condition: 'good',
    term: 'spring', type: 'free', priceCents: null, tradeTerms: null, pickupArea: null,
    photo: { mime: 'image/png', base64: image.toString('base64') }
  };
  const created = await api('/api/listings', { method: 'POST', cookie: seller, data: item });
  assert.equal(created.status, 201);
  const { listing: { id } } = await created.json();
  assert.equal(id, 32);
  const itemPath = '/api/listings/' + id;
  assert.equal((await api(itemPath, { method: 'PATCH', cookie: buyer, data: item })).status, 404);
  assert.equal((await api(itemPath, { method: 'PATCH', cookie: seller, data: { ...item, title: 'Updated textbook' } })).status, 200);
  assert.equal((await (await api(itemPath, { cookie: buyer })).json()).listing.title, 'Updated textbook');
  assert.equal((await api(itemPath, { method: 'DELETE', cookie: seller })).status, 200);
  assert.equal((await api(itemPath, { cookie: buyer })).status, 404);

  const thread = '/api/conversations/9';
  assert.equal((await api(thread, { cookie: third })).status, 404);
  assert.equal((await (await api(thread, { cookie: seller })).json()).messages[0].body, 'Is this available?');
  const reply = await api(thread + '/messages', { method: 'POST', cookie: seller, data: { body: 'Yes.' } });
  assert.equal(reply.status, 201);
  const buyerThread = await (await api(thread, { cookie: buyer })).json();
  assert.equal(buyerThread.conversation.listingTitle, 'Demo lamp');
  assert.equal(buyerThread.conversation.participantName, 'Demo Seller');
  assert.deepEqual(buyerThread.messages.map(row => row.sentByMe), [true, false]);
  assert.equal(typeof buyerThread.messages.at(-1).createdAt, 'number');
  assert.equal(buyerThread.messages.at(-1).body, 'Yes.');
  assert.equal((await (await api('/api/conversations', { cookie: buyer })).json()).conversations[0].unread, true);
  assert.equal((await api(thread + '/read', { cookie: buyer, method: 'POST',
    data: { messageId: buyerThread.messages.at(-1).id } })).status, 200);
  const updatedAccount = await api('/api/account', {
    cookie: seller, method: 'PATCH', data: { name: 'New seller name', bio: 'Collects textbooks.',
      photo: { mime: 'image/png', base64: image.toString('base64') } }
  });
  assert.equal(updatedAccount.status, 200);
  assert.equal((await (await api(thread, { cookie: buyer })).json()).conversation.participantName, 'New seller name');
  assert.deepEqual(Buffer.from(await (await api(thread + '/avatar', { cookie: buyer })).arrayBuffer()), image);
});

test('malformed configuration reports a safe error without the secret URL', () => {
  const bad = 'postgresql://postgres:[sample-secret#x]@example.test:5432/postgres';
  assert.throws(() => connectPostgres(bad), error => {
    assert.equal(error.code, 'DATABASE_URL_INVALID');
    assert.equal(error.input, undefined);
    assert.doesNotMatch(error.stack, /sample-secret/);
    return true;
  });
});

test('separate database password encodes reserved URL characters', () => {
  const base = 'postgresql://postgres.project@pooler.example.test:5432/postgres';
  const password = 'sample#secret%:@/ with+punctuation';
  const url = new URL(databaseUrlFromEnv({ DATABASE_URL: base, DATABASE_PASSWORD: password }));
  assert.equal(decodeURIComponent(url.password), password);
  assert.equal(url.hostname, 'pooler.example.test');
  assert.throws(() => databaseUrlFromEnv({
    DATABASE_URL: 'postgresql://postgres:sample@example.test/postgres', DATABASE_PASSWORD: password
  }), /without a password/);
});
