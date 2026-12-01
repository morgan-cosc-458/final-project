
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';
import { asDataStore } from '../server/data-store.mjs';
import { openDatabase } from '../server/db.mjs';
import { handleListingWrites } from '../server/listing-writes.mjs';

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
    base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW9sAAAAASUVORK5CYII='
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

test('item assets, ownership, protected photos and the contact alias work together', async t => {
  const { base, signIn } = await startTestApp(t);
  const owner = { cookie: await signIn('owner@morgan.edu'), 'Content-Type': 'application/json' };
  const buyer = { cookie: await signIn('buyer@morgan.edu'), 'Content-Type': 'application/json' };
  const create = await fetch(base + '/api/listings', {
    method: 'POST', headers: owner, body: JSON.stringify(sampleListing)
  });
  assert.equal(create.status, 201);
  const { listing } = await create.json();
  const path = base + '/api/listings/' + listing.id;
  assert.equal((await fetch(base + '/item.html?id=' + listing.id)).status, 200);
  assert.equal((await fetch(base + '/item.js')).status, 200);
  assert.equal((await fetch(path)).status, 401);
  assert.equal((await fetch(path + '/photo')).status, 401);
  const photo = await fetch(path + '/photo', { method: 'HEAD', headers: buyer });
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await (await fetch(path, { headers: owner })).json(), { listing });
  const detail = (await (await fetch(path, { headers: buyer })).json()).listing;
  assert.equal(detail.isOwner, false);
  assert.equal(JSON.stringify(detail).includes('@morgan.edu'), false);

  const contact = headers => fetch(path + '/contact', { method: 'POST', headers });
  assert.equal((await contact()).status, 401);
  assert.equal((await contact(owner)).status, 400);
  const started = await contact(buyer);
  assert.equal(started.status, 200);
  const again = await fetch(base + '/api/conversations', {
    method: 'POST', headers: buyer, body: JSON.stringify({ listingId: listing.id })
  });
  assert.deepEqual(await started.json(), await again.json());
  assert.equal((await fetch(path, { method: 'DELETE', headers: owner })).status, 200);
  const replacement = await fetch(base + '/api/listings', {
    method: 'POST', headers: owner, body: JSON.stringify({ ...sampleListing, title: 'Replacement' })
  });
  assert.equal(replacement.status, 201);
  const replacementListing = (await replacement.json()).listing;
  assert.ok(replacementListing.id > listing.id);
  assert.equal((await fetch(path, { headers: buyer })).status, 404);
  const replacementDetail = await fetch(base + '/api/listings/' + replacementListing.id, { headers: buyer });
  assert.equal((await replacementDetail.json()).listing.title, 'Replacement');
  assert.equal((await fetch(path + '/photo', { headers: buyer })).status, 404);
  assert.equal((await contact(buyer)).status, 404);
});

test('rejects arbitrary, truncated, and mislabeled photo bytes', async t => {
  const { base, signIn } = await startTestApp(t);
  const headers = { cookie: await signIn('photo@morgan.edu'), 'Content-Type': 'application/json' };
  for (const photo of [
    { mime: 'image/png', base64: Buffer.from('test photo').toString('base64') },
    { mime: 'image/png', base64: Buffer.from(sampleListing.photo.base64, 'base64').subarray(0, 40).toString('base64') },
    { ...sampleListing.photo, mime: 'image/jpeg' }
  ]) {
    const response = await fetch(base + '/api/listings', {
      method: 'POST', headers, body: JSON.stringify({ ...sampleListing, photo })
    });
    assert.equal(response.status, 400);
  }
});

test('new trade and free listings appear under their respective filters', async t => {
  const { base, signIn } = await startTestApp(t);
  const headers = { cookie: await signIn('types@morgan.edu'), 'Content-Type': 'application/json' };
  for (const type of ['trade', 'free']) {
    const created = await fetch(base + '/api/listings', {
      method: 'POST', headers,
      body: JSON.stringify({ ...sampleListing, type, tradeTerms: type === 'trade' ? 'A lab manual' : null })
    });
    assert.equal(created.status, 201);
    const { listing } = await created.json();
    const feed = await fetch(base + '/api/listings?type=' + type, { headers });
    assert.deepEqual(await feed.json(), { listings: [listing] });
    assert.equal(listing.priceCents, null);
  }
});

test('a stale edit cannot overwrite a replacement created while its body is being read', async () => {
  const db = openDatabase(':memory:');
  const store = asDataStore(db);
  try {
    db.prepare('INSERT INTO users(email, verified_at) VALUES (?, unixepoch())').run('race@morgan.edu');
    const user = { id: 1 };
    let status;
    let result;
    const reply = (code, body) => { status = code; result = body; };
    await handleListingWrites({
      req: { method: 'POST' }, url: new URL('http://localhost/api/listings'),
      db: store, user, json: async () => sampleListing, reply
    });
    assert.equal(status, 201);
    const url = new URL('http://localhost/api/listings/' + result.listing.id);
    await handleListingWrites({
      req: { method: 'PATCH' }, url, db: store, user, reply,
      json: async () => {
        await handleListingWrites({ req: { method: 'DELETE' }, url, db: store, user, reply });
        assert.equal(status, 200);
        await handleListingWrites({
          req: { method: 'POST' }, url: new URL('http://localhost/api/listings'),
          db: store, user, json: async () => ({ ...sampleListing, title: 'Replacement' }), reply
        });
        assert.equal(status, 201);
        return { ...sampleListing, title: 'Stale edit' };
      }
    });
    assert.equal(status, 404);
    assert.equal(db.prepare('SELECT title FROM listings').get().title, 'Replacement');
  } finally {
    db.close();
  }
});
