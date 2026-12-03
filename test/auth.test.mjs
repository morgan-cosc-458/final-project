import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';
import { openDatabase } from '../server/db.mjs';

test('HTTP password authentication gates protected endpoints and revokes sessions', async (t) => {
  const db = openDatabase(':memory:');
  const app = createApp({
    db,
    features: [({ url, reply, user }) => {
      if (url.pathname !== '/api/test') return false;
      reply(200, { email: user.email });
      return true;
    }]
  }).listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(async () => {
    await new Promise((done) => app.close(done));
    db.close();
  });
  const base = 'http://127.0.0.1:' + app.address().port;
  const email = 'Demo@example.com';
  const password = 'fixture-password';
  const post = (path, body, headers = {}) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body)
  });
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await fetch(base + '/api/test')).status, 401);
  assert.equal((await post('/api/auth/register', { email: 'invalid', password })).status, 400);
  assert.equal((await post('/api/auth/register', { email, password: 'short' })).status, 400);
  const registered = await post('/api/auth/register', { email, password });
  assert.equal(registered.status, 201);
  const setCookie = registered.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly; SameSite=Lax/);
  const cookie = setCookie.split(';')[0];
  assert.equal((await post('/api/auth/register', { email, password })).status, 409);
  assert.equal((await post('/api/auth/login', { email, password: 'wrong-password' })).status, 401);
  assert.equal((await post('/api/auth/login', { email, password })).status, 200);
  assert.equal((await post('/api/auth/set-password', { password }, { cookie })).status, 409);
  const hash = db.prepare('SELECT password_hash FROM users WHERE email = ?').get('demo@example.com').password_hash;
  assert.match(hash, /^[a-f0-9]{32}:[a-f0-9]{128}$/);
  assert.equal((await post('/api/auth/request-code', { email })).status, 401);
  assert.deepEqual(await (await fetch(base + '/api/session', { headers: { cookie } })).json(), { verified: true });
  assert.deepEqual(await (await fetch(base + '/api/test', { headers: { cookie } })).json(), { email: 'demo@example.com' });
  assert.equal((await post('/api/auth/logout', {}, { cookie })).status, 200);
  assert.equal((await fetch(base + '/api/test', { headers: { cookie } })).status, 401);
});
