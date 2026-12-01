// Person 3: discovery tests for GET /api/listings and the marketplace assets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';
import { openDatabase } from '../server/db.mjs';
import { listingReads, feedLimit } from '../server/listing-reads.mjs';

const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7NUAAAAASUVORK5CYII=', 'base64');

function insertListing(db, sellerId, fields) {
  const row = {
    description: 'Synthetic test listing.', category: 'other', condition: 'good', term: 'fall',
    type: 'free', price: null, trade: null, pickup: null, created: 1_700_000_000, ...fields
  };
  return Number(db.prepare(`
    INSERT INTO listings(seller_id,title,description,category,condition,term,type,price_cents,trade_terms,
      pickup_area,photo,photo_mime,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?, 'image/png', ?)
  `).run(sellerId, row.title, row.description, row.category, row.condition, row.term, row.type,
    row.price, row.trade, row.pickup, photo, row.created).lastInsertRowid);
}

async function startApp(t) {
  const db = openDatabase(':memory:');
  const codes = new Map();
  const app = createApp({
    db, secret: 'test-secret',
    sendCode: async (email, code) => { codes.set(email, code); },
    features: [listingReads]
  }).listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(async () => {
    await new Promise((done) => app.close(done));
    db.close();
  });
  const base = 'http://127.0.0.1:' + app.address().port;
  const post = (path, body) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  async function signIn(email) {
    assert.equal((await post('/api/auth/request-code', { email })).status, 200);
    const response = await post('/api/auth/verify-code', { email, code: codes.get(email) });
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie').split(';')[0];
    const { id } = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    const get = async (query = '') => {
      const res = await fetch(base + '/api/listings' + query, { headers: { cookie } });
      return { status: res.status, body: await res.json() };
    };
    return { id, cookie, get };
  }
  return { db, base, signIn };
}

const titles = (body) => body.listings.map((listing) => listing.title);

async function seededMarket(t) {
  const ctx = await startApp(t);
  const alice = await ctx.signIn('alice@morgan.edu');
  const bob = await ctx.signIn('bob@morgan.edu');
  const add = (seller, fields) => insertListing(ctx.db, seller.id, fields);
  add(alice, { title: 'Calculus textbook', category: 'textbooks', term: 'fall', type: 'sale', price: 3500, created: 100 });
  add(alice, { title: 'Desk lamp', category: 'dorm-furniture', term: 'spring', type: 'free', pickup: 'legacy-hall', created: 200 });
  add(bob, { title: 'Chemistry textbook', description: 'Lab manual included.', category: 'textbooks', term: 'spring', type: 'trade', trade: 'Swap for a physics book.', created: 300 });
  add(bob, { title: 'Box fan', category: 'dorm-furniture', term: 'summer', type: 'free', created: 400 });
  add(bob, { title: 'Hoodie 100% cotton', category: 'clothing', term: 'summer', type: 'sale', price: 1200, created: 400 });
  return { ...ctx, alice, bob };
}

test('listing reads require a verified session', async (t) => {
  const { base } = await startApp(t);
  const response = await fetch(base + '/api/listings');
  assert.equal(response.status, 401);
  assert.ok((await response.json()).error);
});

test('feed returns public fields only, newest first with a stable tie-break', async (t) => {
  const { alice } = await seededMarket(t);
  const { status, body } = await alice.get();
  assert.equal(status, 200);
  // Same created_at (400) falls back to id DESC, so the hoodie (inserted last) comes first.
  assert.deepEqual(titles(body), ['Hoodie 100% cotton', 'Box fan', 'Chemistry textbook', 'Desk lamp', 'Calculus textbook']);
  const listing = body.listings.find((l) => l.title === 'Desk lamp');
  assert.deepEqual(Object.keys(listing).sort(), ['category', 'condition', 'createdAt', 'description', 'id', 'isOwner', 'photoUrl',
    'pickupArea', 'priceCents', 'sellerName', 'term', 'title', 'tradeTerms', 'type'].sort());
  assert.equal(listing.photoUrl, `/api/listings/${listing.id}/photo`);
  assert.equal(listing.pickupArea, 'legacy-hall');
  assert.equal(listing.priceCents, null);
  assert.equal(listing.createdAt, new Date(200_000).toISOString());
  const raw = JSON.stringify(body);
  assert.doesNotMatch(raw, /@morgan\.edu/);
  assert.doesNotMatch(raw, /sellerId|seller_id|sellerEmail|@morgan\.edu/i);
  assert.doesNotMatch(raw, /iVBOR/);
});

test('each term filters to that term only', async (t) => {
  const { alice } = await seededMarket(t);
  assert.deepEqual(titles((await alice.get('?term=fall')).body), ['Calculus textbook']);
  assert.deepEqual(titles((await alice.get('?term=spring')).body), ['Chemistry textbook', 'Desk lamp']);
  assert.deepEqual(titles((await alice.get('?term=summer')).body), ['Hoodie 100% cotton', 'Box fan']);
});

test('keyword, category, term, and type combine with AND', async (t) => {
  const { alice } = await seededMarket(t);
  assert.deepEqual(titles((await alice.get('?q=textbook')).body), ['Chemistry textbook', 'Calculus textbook']);
  assert.deepEqual(titles((await alice.get('?q=TEXTBOOK&category=textbooks&term=spring')).body), ['Chemistry textbook']);
  assert.deepEqual(titles((await alice.get('?q=textbook&category=textbooks&term=spring&type=sale')).body), []);
  // Keywords also match the description, and multiple words must all match.
  assert.deepEqual(titles((await alice.get('?q=lab%20manual')).body), ['Chemistry textbook']);
  assert.deepEqual(titles((await alice.get('?q=lab%20lamp')).body), []);
  assert.deepEqual(titles((await alice.get('?category=dorm-furniture&type=free')).body), ['Box fan', 'Desk lamp']);
  // Empty values mean "no filter".
  assert.equal((await alice.get('?q=&category=&term=&type=')).body.listings.length, 5);
});

test('Free/Donate isolation returns only free listings', async (t) => {
  const { alice } = await seededMarket(t);
  const { body } = await alice.get('?type=free');
  assert.deepEqual(titles(body), ['Box fan', 'Desk lamp']);
  assert.ok(body.listings.every((l) => l.type === 'free' && l.priceCents === null));
  assert.deepEqual(titles((await alice.get('?type=free&q=textbook')).body), []);
  assert.deepEqual(titles((await alice.get('?type=trade')).body), ['Chemistry textbook']);
});

test('mine=1 is scoped to the session account', async (t) => {
  const { alice, bob } = await seededMarket(t);
  assert.deepEqual(titles((await alice.get('?mine=1')).body), ['Desk lamp', 'Calculus textbook']);
  assert.deepEqual(titles((await bob.get('?mine=1')).body), ['Hoodie 100% cotton', 'Box fan', 'Chemistry textbook']);
  assert.deepEqual(titles((await bob.get('?mine=1&type=free')).body), ['Box fan']);
  assert.equal((await alice.get('?mine=2')).status, 400);
  assert.equal((await alice.get('?mine=true')).status, 400);
});

test('invalid filters are rejected with 400 and JSON errors', async (t) => {
  const { alice } = await seededMarket(t);
  for (const query of ['?category=furniture', '?term=winter', '?type=auction', '?type=FREE',
    '?q=' + 'a'.repeat(101)]) {
    const { status, body } = await alice.get(query);
    assert.equal(status, 400, query);
    assert.equal(typeof body.error, 'string', query);
  }
});

test('search input is bound, not interpolated: SQL text and LIKE wildcards match literally', async (t) => {
  const { alice } = await seededMarket(t);
  assert.deepEqual(titles((await alice.get('?q=' + encodeURIComponent("' OR 1=1 --"))).body), []);
  assert.deepEqual(titles((await alice.get('?q=%25')).body), ['Hoodie 100% cotton']);
  assert.deepEqual(titles((await alice.get('?q=_')).body), []);
  assert.equal((await alice.get('?category=' + encodeURIComponent("textbooks' OR '1'='1"))).status, 400);
});

test('feed is bounded and a newly added listing appears first', async (t) => {
  const { db, alice, bob } = await seededMarket(t);
  for (let i = 0; i < feedLimit + 10; i++) {
    insertListing(db, bob.id, { title: 'Bulk item ' + i, created: 1000 + i });
  }
  const { body } = await alice.get();
  assert.equal(body.listings.length, feedLimit);
  assert.equal(body.listings[0].title, 'Bulk item ' + (feedLimit + 9));
  // Simulates the seller workflow inserting a listing; it must lead the feed and keep its ID for /item.html?id=ID.
  const id = insertListing(db, alice.id, { title: 'Fresh post', type: 'sale', price: 500, created: 9_999 });
  const fresh = (await alice.get()).body.listings[0];
  assert.equal(fresh.id, id);
  assert.equal(fresh.title, 'Fresh post');
  assert.equal(fresh.priceCents, 500);
});

test('marketplace page, script, and shared styles are served', async (t) => {
  const { base } = await startApp(t);
  for (const [path, type] of [['/marketplace.html', 'text/html'], ['/marketplace.js', 'text/javascript'],
    ['/marketplace-state.mjs', 'text/javascript'], ['/labels.mjs', 'text/javascript'],
    ['/nav.mjs', 'text/javascript'], ['/styles.css', 'text/css']]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type'), new RegExp(type), path);
  }
  const page = await (await fetch(base + '/marketplace.html')).text();
  assert.match(page, /<script type="module" src="\/marketplace.js">/);
  const script = await (await fetch(base + '/marketplace.js')).text();
  assert.doesNotMatch(script, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
});
