import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';
import { openDatabase } from '../server/db.mjs';

test('only the verified buyer and seller can read and reply to a listing conversation', async (t) => {
  const db = openDatabase(':memory:');
  let code;
  const server = createApp({
    db, secret: 'test-secret', sendCode: async (_email, value) => { code = value; }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const send = (path, data, cookie = '') => fetch(base + path, {
    method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  async function signIn(username) {
    const email = username + '@morgan.edu';
    assert.equal((await send('/api/auth/request-code', { email })).status, 200);
    const response = await send('/api/auth/verify-code', { email, code });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  }

  const seller = await signIn('seller');
  const buyer = await signIn('buyer');
  const other = await signIn('other');
  const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7NUAAAAASUVORK5CYII=', 'base64');
  const accountUrl = base + '/api/account';
  const updateProfile = (cookie, data) => fetch(accountUrl, {
    method: 'PATCH', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  assert.equal((await fetch(accountUrl)).status, 401);
  assert.equal((await updateProfile(seller, { name: '', bio: '' })).status, 400);
  const saved = await updateProfile(seller, {
    name: 'Maya Brooks', bio: 'Books and dorm gear.', email: 'ignored@morgan.edu',
    photo: { mime: 'image/png', base64: photo.toString('base64') }
  });
  assert.deepEqual((await saved.json()).profile, {
    name: 'Maya Brooks', bio: 'Books and dorm gear.', email: 'seller@morgan.edu', photoUrl: '/api/account/avatar'
  });
  assert.equal((await fetch(accountUrl + '/avatar')).status, 401);
  const avatar = await fetch(accountUrl + '/avatar', { headers: { cookie: seller } });
  assert.deepEqual(Buffer.from(await avatar.arrayBuffer()), photo);
  assert.equal((await fetch(accountUrl + '/avatar', { headers: { cookie: other } })).status, 404);
  const owner = db.prepare("SELECT id FROM users WHERE email='seller@morgan.edu'").get();
  db.prepare(`
    INSERT INTO listings (seller_id, title, description, category, condition, term, type, photo, photo_mime)
    VALUES (?, 'Desk lamp', 'White lamp', 'dorm-furniture', 'good', 'fall', 'free', ?, 'image/jpeg')
  `).run(owner.id, Buffer.from([1]));

  assert.equal((await fetch(base + '/messages.html')).status, 200);
  assert.equal((await send('/api/conversations', { listingId: 1 })).status, 401);
  assert.equal((await send('/api/conversations', { listingId: 1 }, seller)).status, 400);
  const created = await send('/api/conversations', { listingId: 1 }, buyer);
  assert.equal(created.status, 200);
  const { conversation } = await created.json();
  const reopened = await send('/api/conversations', { listingId: 1 }, buyer);
  assert.deepEqual(await reopened.json(), { conversation });

  const path = '/api/conversations/' + conversation.id;
  const read = (route, cookie) => fetch(base + route, { headers: { cookie } });
  assert.equal((await read(path, other)).status, 404);
  assert.equal((await send(path + '/messages', { body: 'Hello' }, other)).status, 404);
  assert.equal((await send(path + '/messages', { body: '   ' }, buyer)).status, 400);
  assert.equal((await send(path + '/messages', { body: ' Is it available? ' }, buyer)).status, 201);
  assert.equal((await send(path + '/messages', { body: 'Yes, it is.' }, seller)).status, 201);
  const thread = await (await read(path, buyer)).json();
  assert.equal(thread.conversation.participantName, 'Maya Brooks');
  assert.equal(thread.conversation.participantBio, 'Books and dorm gear.');
  assert.equal((await read(path + '/avatar', other)).status, 404);
  assert.deepEqual(Buffer.from(await (await read(path + '/avatar', buyer)).arrayBuffer()), photo);
  assert.deepEqual(thread.messages.map(({ body, sentByMe }) => [body, sentByMe]),
    [['Is it available?', true], ['Yes, it is.', false]]);
  const inbox = await (await read('/api/conversations', seller)).json();
  assert.equal(inbox.conversations[0].preview, 'Yes, it is.');
  assert.equal(inbox.conversations[0].unread, true);
  const lastId = thread.messages.at(-1).id;
  assert.equal((await send(path + '/read', { messageId: lastId }, other)).status, 404);
  assert.equal((await send(path + '/read', { messageId: lastId + 10 }, seller)).status, 404);
  assert.equal((await send(path + '/read', { messageId: lastId }, seller)).status, 200);
  assert.equal((await (await read('/api/conversations', seller)).json()).conversations[0].unread, false);
  assert.equal((await (await read('/api/conversations', buyer)).json()).conversations[0].unread, true);
  assert.equal((await updateProfile(seller, { name: 'Maya Brooks', bio: '', photo: null })).status, 200);
  assert.equal((await read(path + '/avatar', buyer)).status, 404);
  assert.deepEqual(await (await read('/api/conversations', other)).json(), { conversations: [] });

  db.exec('DELETE FROM listings WHERE id=1');
  const archived = await (await read(path, buyer)).json();
  assert.equal(archived.conversation.listingId, null);
  assert.equal(archived.conversation.listingTitle, 'Desk lamp');
  assert.equal(archived.messages.length, 2);
});
