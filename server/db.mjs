import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  if (db.prepare('PRAGMA user_version').get().user_version === 0) {
    db.exec(`
      BEGIN;
      CREATE TABLE users (
        id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, verified_at INTEGER NOT NULL,
        CHECK (email LIKE '%@morgan.edu')
      );
      CREATE TABLE email_codes (
        email TEXT PRIMARY KEY, digest TEXT NOT NULL, expires_at INTEGER NOT NULL,
        sent_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE sessions (
        digest TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX sessions_expiry ON sessions(expires_at);
      CREATE TABLE listings (
        id INTEGER PRIMARY KEY, seller_id INTEGER NOT NULL REFERENCES users(id),
        title TEXT NOT NULL, description TEXT NOT NULL,
        category TEXT NOT NULL CHECK(category IN ('textbooks','electronics','dorm-furniture','supplies','clothing','other')),
        condition TEXT NOT NULL CHECK(condition IN ('new','like-new','good','fair')),
        term TEXT NOT NULL CHECK(term IN ('fall','spring','summer')),
        type TEXT NOT NULL CHECK(type IN ('sale','trade','free')),
        price_cents INTEGER, trade_terms TEXT, pickup_area TEXT,
        photo BLOB NOT NULL, photo_mime TEXT NOT NULL,
        created_at INTEGER NOT NULL DEFAULT (unixepoch()),
        CHECK ((type = 'sale' AND price_cents IS NOT NULL AND price_cents > 0) OR
               (type <> 'sale' AND price_cents IS NULL)),
        CHECK (type = 'trade' OR trade_terms IS NULL),
        CHECK (photo_mime IN ('image/jpeg','image/png','image/webp')),
        CHECK (length(photo) BETWEEN 1 AND 1048576)
      ) STRICT;
      CREATE INDEX listings_feed ON listings(created_at DESC, id DESC);
      CREATE INDEX listings_seller ON listings(seller_id, created_at DESC);
      PRAGMA user_version = 1;
      COMMIT;
    `);
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 1) {
    db.exec(`
      BEGIN;
      CREATE TABLE email_delivery_budget (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        window_start INTEGER NOT NULL,
        attempts INTEGER NOT NULL
      ) STRICT;
      PRAGMA user_version = 2;
      COMMIT;
    `);
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 2) {
    db.exec(`
      BEGIN;
      ALTER TABLE users ADD COLUMN display_name TEXT;
      CREATE TABLE conversations (
        id INTEGER PRIMARY KEY,
        listing_id INTEGER REFERENCES listings(id) ON DELETE SET NULL,
        listing_title TEXT NOT NULL,
        buyer_id INTEGER NOT NULL REFERENCES users(id),
        seller_id INTEGER NOT NULL REFERENCES users(id),
        CHECK (buyer_id <> seller_id),
        UNIQUE (listing_id, buyer_id)
      ) STRICT;
      CREATE INDEX conversations_buyer ON conversations(buyer_id);
      CREATE INDEX conversations_seller ON conversations(seller_id);
      CREATE TABLE messages (
        id INTEGER PRIMARY KEY,
        conversation_id INTEGER NOT NULL REFERENCES conversations(id),
        sender_id INTEGER NOT NULL REFERENCES users(id),
        body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
        created_at INTEGER NOT NULL DEFAULT (unixepoch())
      ) STRICT;
      CREATE INDEX messages_thread ON messages(conversation_id, id);
      PRAGMA user_version = 3;
      COMMIT;
    `);
  }
  return db;
}
