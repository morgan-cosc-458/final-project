import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';


// Version 3 did not record deleted IDs. Move upgraded databases into a separate
// allocation range while retaining every existing ID.
const upgradedListingFloor = 1_000_000_000_000;

function listingTable(table, autoIncrement = '') {
  return `CREATE TABLE ${table} (
        id INTEGER PRIMARY KEY${autoIncrement}, seller_id INTEGER NOT NULL REFERENCES users(id),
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
      ) STRICT;`;
}

function migrateListingIds(db, fresh) {
  // Rebuilding the parent table with FK actions enabled would null live thread links.
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    if (db.prepare('PRAGMA user_version').get().user_version === 3) {
      db.exec(`
        ${listingTable('listings_next', ' AUTOINCREMENT')}
        INSERT INTO listings_next (
          id, seller_id, title, description, category, condition, term, type,
          price_cents, trade_terms, pickup_area, photo, photo_mime, created_at
        )
        SELECT id, seller_id, title, description, category, condition, term, type,
          price_cents, trade_terms, pickup_area, photo, photo_mime, created_at
        FROM listings;
        DROP TABLE listings;
        ALTER TABLE listings_next RENAME TO listings;
        CREATE INDEX listings_feed ON listings(created_at DESC, id DESC);
        CREATE INDEX listings_seller ON listings(seller_id, created_at DESC);
      `);
      if (!fresh) {
        db.prepare("UPDATE sqlite_sequence SET seq = max(seq, ?) WHERE name = 'listings'")
          .run(upgradedListingFloor);
      }
      if (db.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error('Listing migration found an invalid foreign key.');
      }
      db.exec('PRAGMA user_version = 4');
    }
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  const fresh = db.prepare('PRAGMA user_version').get().user_version === 0;
  if (fresh) {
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
      ${listingTable('listings')}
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
  if (db.prepare('PRAGMA user_version').get().user_version === 3) {
    try {
      migrateListingIds(db, fresh);
    } catch (error) {
      db.close();
      throw error;
    }
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 4) {
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '' CHECK (length(bio) <= 300);
      ALTER TABLE users ADD COLUMN avatar BLOB CHECK (length(avatar) BETWEEN 1 AND 1048576);
      ALTER TABLE users ADD COLUMN avatar_mime TEXT CHECK (avatar_mime IN ('image/jpeg','image/png','image/webp'));
      ALTER TABLE conversations ADD COLUMN buyer_read_id INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE conversations ADD COLUMN seller_read_id INTEGER NOT NULL DEFAULT 0;
      PRAGMA user_version = 5;
      COMMIT;
    `);
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 5) {
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      db.exec('BEGIN IMMEDIATE');
      if (db.prepare('PRAGMA user_version').get().user_version === 5) {
        db.exec(`
          CREATE TABLE users_next (
            id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, verified_at INTEGER NOT NULL,
            display_name TEXT, bio TEXT NOT NULL DEFAULT '' CHECK (length(bio) <= 300),
            avatar BLOB CHECK (length(avatar) BETWEEN 1 AND 1048576),
            avatar_mime TEXT CHECK (avatar_mime IN ('image/jpeg','image/png','image/webp')),
            password_hash TEXT
          );
          INSERT INTO users_next (id, email, verified_at, display_name, bio, avatar, avatar_mime)
          SELECT id, email, verified_at, display_name, bio, avatar, avatar_mime FROM users;
          DROP TABLE users;
          ALTER TABLE users_next RENAME TO users;
          PRAGMA user_version = 6;
        `);
        if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Account migration found an invalid foreign key.');
      }
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      db.close();
      throw error;
    }
    db.exec('PRAGMA foreign_keys = ON');
  }
  return db;
}
