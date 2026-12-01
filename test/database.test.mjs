import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createAuth } from '../server/auth.mjs';
import { openDatabase } from '../server/db.mjs';

test('seed data survives reopening SQLite and seeding again', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bear-db-'));
  const path = join(dir, 'market.sqlite');
  const env = { ...process.env, DB_PATH: path, NODE_ENV: 'development' };
  for (let run = 0; run < 2; run++) {
    execFileSync(process.execPath, [fileURLToPath(new URL('../server/seed.mjs', import.meta.url))], { env });
  }
  const db = openDatabase(path);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  assert.deepEqual(db.prepare("SELECT type || ':' || term AS label FROM listings ORDER BY id")
    .all().slice(0, 3).map(({ label }) => label), ['sale:fall', 'trade:spring', 'free:summer']);
  assert.equal(db.prepare('SELECT count(*) AS count FROM listings').get().count, 25);
  assert.equal(db.prepare(`SELECT count(*) AS count FROM listings JOIN users ON users.id = seller_id
    WHERE display_name IS NOT NULL AND photo_mime = 'image/jpeg' AND length(photo) > 1000`).get().count, 25);
  assert.throws(() => db.exec("UPDATE listings SET price_cents = NULL WHERE type = 'sale'"), /constraint/i);
  assert.throws(() => db.exec('UPDATE listings SET seller_id = -1'), /foreign key/i);
});

test('delivery budget survives reinitializing authentication and resets after its window', async (t) => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  let time = 10000;
  let delivered = 0;
  const options = { db, secret: 'test-secret', sendCode: async () => { delivered++; }, now: () => time };
  const auth = createAuth(options);
  for (let i = 0; i < 30; i++) {
    assert.equal((await auth.request({ email: 'user' + i + '@morgan.edu' }))[0], 200);
  }
  const restarted = createAuth(options);
  assert.equal((await restarted.request({ email: 'new@morgan.edu' }))[0], 429);
  assert.equal(delivered, 30);
  time += 600;
  assert.equal((await restarted.request({ email: 'new@morgan.edu' }))[0], 200);
  assert.equal(delivered, 31);
});

test('upgrading version 3 preserves listing IDs, photos, accounts, sessions, and message links', t => {
  const dir = mkdtempSync(join(tmpdir(), 'bear-upgrade-'));
  const path = join(dir, 'market.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const legacy = new DatabaseSync(path);
  legacy.exec(readFileSync(new URL('./fixtures/schema-v3.sql', import.meta.url), 'utf8'));
  legacy.exec("INSERT INTO users VALUES (1, 'seller@morgan.edu', 10, 'Seller'), (2, 'buyer@morgan.edu', 11, 'Buyer')");
  legacy.exec("INSERT INTO sessions VALUES ('fixture-digest', 2, 9999999999)");
  const listing = legacy.prepare(
    "INSERT INTO listings(id,seller_id,title,description,category,condition,term,type,photo,photo_mime) " +
    "VALUES (?,1,?,'Description','other','good','fall','free',?,'image/jpeg')"
  );
  listing.run(44, 'Current', Buffer.from([1, 2, 3]));
  listing.run(45, 'Already deleted', Buffer.from([4]));
  legacy.exec("INSERT INTO conversations VALUES (4,44,'Current',2,1), (5,45,'Already deleted',2,1)");
  legacy.exec("INSERT INTO messages VALUES (7,4,2,'Is this available?',10), (8,5,1,'Thanks!',11)");
  legacy.exec('DELETE FROM listings WHERE id = 45');
  const records = ['listings', 'users', 'sessions', 'conversations', 'messages'];
  const snapshot = db => records.map(table => {
    const columns = {
      users: 'id,email,verified_at,display_name',
      conversations: 'id,listing_id,listing_title,buyer_id,seller_id'
    };
    return db.prepare('SELECT ' + (columns[table] || '*') + ' FROM ' + table + ' ORDER BY 1').all();
  });
  const before = snapshot(legacy);
  legacy.close();

  let db = openDatabase(path);
  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 5);
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.deepEqual(snapshot(db), before);
    assert.equal(db.prepare('SELECT bio FROM users WHERE id = 1').get().bio, '');
    assert.equal(db.prepare('SELECT seller_read_id FROM conversations WHERE id = 4').get().seller_read_id, 0);
    db.exec('DELETE FROM listings WHERE id = 44');
    const added = db.prepare(
      "INSERT INTO listings(seller_id,title,description,category,condition,term,type,photo,photo_mime) " +
      "VALUES (1,'Replacement','Description','other','good','fall','free',?,'image/jpeg')"
    );
    const created = added.run(Buffer.from([5])).lastInsertRowid;
    assert.ok(created > 45);
    assert.equal(db.prepare('SELECT listing_id FROM conversations WHERE id = 4').get().listing_id, null);
    assert.deepEqual(db.prepare('SELECT body FROM messages ORDER BY id').all().map(row => row.body),
      ['Is this available?', 'Thanks!']);
    db.prepare('DELETE FROM listings WHERE id = ?').run(created);
    db.close();
    db = openDatabase(path);
    const next = db.prepare(
      "INSERT INTO listings(seller_id,title,description,category,condition,term,type,photo,photo_mime) " +
      "VALUES (1,'Next','Description','other','good','fall','free',?,'image/jpeg')"
    ).run(Buffer.from([6])).lastInsertRowid;
    assert.ok(next > created);
  } finally {
    if (db.isOpen) db.close();
  }
});

test('fresh databases use version 5 and never recycle the last allocated listing ID', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 5);
  db.exec("INSERT INTO users(id,email,verified_at) VALUES (1,'fresh@morgan.edu',10)");
  const insert = db.prepare(
    "INSERT INTO listings(seller_id,title,description,category,condition,term,type,photo,photo_mime) " +
    "VALUES (1,'Item','Description','other','good','fall','free',?,'image/jpeg')"
  );
  assert.equal(insert.run(Buffer.from([1])).lastInsertRowid, 1);
  db.exec('DELETE FROM listings');
  assert.equal(insert.run(Buffer.from([2])).lastInsertRowid, 2);
});
