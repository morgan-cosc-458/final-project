import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
