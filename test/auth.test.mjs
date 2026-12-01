import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';
import { openDatabase } from '../server/db.mjs';

test('HTTP email sign-in gates protected endpoints and revokes sessions', async (t) => {
  const db = openDatabase(':memory:');
  let time = 10000;
  let code;
  const app = createApp({
    db, secret: 'test-secret', now: () => time,
    sendCode: async (_email, value) => { code = value; },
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
  const email = 'Demo@morgan.edu';
  const post = (path, body, headers = {}) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body)
  });
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await fetch(base + '/api/test')).status, 401);
  for (const invalid of ['user@gmail.com', 'user@notmorgan.edu', 'user@morgan.edu.example.com']) {
    assert.equal((await post('/api/auth/request-code', { email: invalid })).status, 400);
  }
  assert.equal((await post('/api/auth/request-code', { email })).status, 200);
  assert.equal((await post('/api/auth/request-code', { email })).status, 429);
  const wrongCode = code === '000000' ? '000001' : '000000';
  assert.equal((await post('/api/auth/verify-code', { email, code: wrongCode })).status, 400);
  time += 601;
  assert.equal((await post('/api/auth/verify-code', { email, code })).status, 400);
  assert.equal((await post('/api/auth/request-code', { email })).status, 200);
  const verified = await post('/api/auth/verify-code', { email, code });
  assert.equal(verified.status, 200);
  const setCookie = verified.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly; SameSite=Lax/);
  const cookie = setCookie.split(';')[0];
  assert.equal((await post('/api/auth/verify-code', { email, code })).status, 400);
  assert.deepEqual(await (await fetch(base + '/api/session', { headers: { cookie } })).json(), { verified: true });
  assert.deepEqual(await (await fetch(base + '/api/test', { headers: { cookie } })).json(), { email: 'demo@morgan.edu' });
  assert.equal((await post('/api/auth/logout', {}, { cookie })).status, 200);
  assert.equal((await fetch(base + '/api/test', { headers: { cookie } })).status, 401);
});
