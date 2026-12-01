
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';
import { openDatabase } from '../server/db.mjs';

async function startTestApp(t) {
  const db = openDatabase(':memory:');
  let code;

  const app = createApp({
    db,
    secret: 'test-secret',
    sendCode: async (_email, value) => { code = value; }
  }).listen(0, '127.0.0.1');

  await once(app, 'listening');

  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    db.close();
  });

  const base = `http://127.0.0.1:${app.address().port}`;

  async function signIn(email) {
    await fetch(base + '/api/auth/request-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });

    const response = await fetch(base + '/api/auth/verify-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code })
    });

    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  }

  return { db, base, signIn };
}

const sampleListing = {
  title: 'Operating Systems Textbook',
  description: 'Used textbook in good condition.',
  category: 'textbooks',
  condition: 'good',
  term: 'fall',
  type: 'sale',
  priceCents: 2500,
  tradeTerms: null,
  pickupArea: 'baldwin-hall',
  photo: {
    mime: 'image/png',
    base64: Buffer.from('test photo').toString('base64')
  }
};

test('students can create, edit, and delete only their own listings', async (t) => {
  const { db, base, signIn } = await startTestApp(t);

  const firstCookie = await signIn('seller1@morgan.edu');
  const secondCookie = await signIn('seller2@morgan.edu');

  const created = await fetch(base + '/api/listings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      cookie: firstCookie
    },
    body: JSON.stringify(sampleListing)
  });

  assert.equal(created.status, 201);

  const createdBody = await created.json();
  const id = createdBody.listing.id;
  assert.ok(id);

  assert.equal((await fetch(base + '/seller.html')).status, 200);
  assert.equal((await fetch(base + '/seller.js')).status, 200);
  const buyerHeaders = { cookie: secondCookie };
  const feed = await fetch(base + '/api/listings?term=fall', { headers: buyerHeaders });
  assert.equal((await feed.json()).listings[0].id, id);
  const itemUrl = base + `/api/listings/${id}`;
  const detail = await fetch(itemUrl, { headers: buyerHeaders });
  assert.equal((await detail.json()).listing.title, sampleListing.title);
  assert.equal((await fetch(itemUrl + '/photo')).status, 401);
  const photo = await fetch(itemUrl + '/photo', { headers: buyerHeaders });
  assert.equal(photo.headers.get('content-type'), sampleListing.photo.mime);
  assert.equal(Buffer.from(await photo.arrayBuffer()).toString('base64'), sampleListing.photo.base64);

  const originalPhoto = db.prepare(
    'SELECT photo FROM listings WHERE id = ?'
  ).get(id).photo;

  const editedListing = {
    ...sampleListing,
    title: 'Updated Operating Systems Textbook'
  };
  delete editedListing.photo;

  const edited = await fetch(base + `/api/listings/${id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      cookie: firstCookie
    },
    body: JSON.stringify(editedListing)
  });

  assert.equal(edited.status, 200);

  const saved = db.prepare(
    'SELECT title, photo FROM listings WHERE id = ?'
  ).get(id);

  assert.equal(saved.title, 'Updated Operating Systems Textbook');
  assert.deepEqual(saved.photo, originalPhoto);

  const otherSellerEdit = await fetch(base + `/api/listings/${id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      cookie: secondCookie
    },
    body: JSON.stringify(editedListing)
  });

  assert.equal(otherSellerEdit.status, 404);

  const otherSellerDelete = await fetch(base + `/api/listings/${id}`, {
    method: 'DELETE',
    headers: { cookie: secondCookie }
  });

  assert.equal(otherSellerDelete.status, 404);

  const deleted = await fetch(base + `/api/listings/${id}`, {
    method: 'DELETE',
    headers: { cookie: firstCookie }
  });

  assert.equal(deleted.status, 200);

  assert.equal(
    db.prepare('SELECT id FROM listings WHERE id = ?').get(id),
    undefined
  );
});

test('invalid listing data is rejected', async (t) => {
  const { base, signIn } = await startTestApp(t);
  const cookie = await signIn('invalidtest@morgan.edu');

  const invalidListing = {
    ...sampleListing,
    priceCents: 0
  };

  const response = await fetch(base + '/api/listings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      cookie
    },
    body: JSON.stringify(invalidListing)
  });

  assert.equal(response.status, 400);
});
