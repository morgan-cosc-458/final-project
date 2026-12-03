import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { ensurePasswordSchema, ensureProfileSchema } from '../server/profile-schema.mjs';
import { connectPostgres, databaseUrlFromEnv } from '../server/data-store.mjs';

const tables = {
  users: ['id', 'email', 'verified_at', 'display_name', 'bio', 'avatar', 'avatar_mime', 'password_hash'],
  listings: ['id', 'seller_id', 'title', 'description', 'category', 'condition', 'term', 'type',
    'price_cents', 'trade_terms', 'pickup_area', 'photo', 'photo_mime', 'created_at'],
  conversations: ['id', 'listing_id', 'listing_title', 'buyer_id', 'seller_id', 'buyer_read_id', 'seller_read_id'],
  messages: ['id', 'conversation_id', 'sender_id', 'body', 'created_at']
};

const addedDefaults = { bio: '', avatar: null, avatar_mime: null, buyer_read_id: 0, seller_read_id: 0 };

export function readSqliteSnapshot(path) {
  const source = new DatabaseSync(path, { readOnly: true });
  try {
    source.exec('BEGIN');
    return Object.fromEntries(Object.entries(tables).map(([table, columns]) => {
      const available = new Set(source.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name));
      const selected = columns.filter(column => available.has(column));
      return [table, source.prepare(`SELECT ${selected.join(', ')} FROM ${table} ORDER BY id`).all()];
    }));
  } finally {
    source.close();
  }
}

export async function applySchema(store) {
  const schema = await readFile(new URL('./001_supabase.sql', import.meta.url), 'utf8');
  await store.transaction(async (_tx, client) => {
    await client.query("SELECT pg_advisory_xact_lock(841763)");
    await client.query(schema);
  });
  await ensureProfileSchema(store);
  await ensurePasswordSchema(store);
}

export async function importSnapshot(store, snapshot) {
  return store.transaction(async tx => {
    await tx.run('SELECT pg_advisory_xact_lock(841763)');
    const existingImport = await tx.get('SELECT source FROM data_imports WHERE source = ?', 'sqlite');
    if (existingImport) throw new Error('This database already has a completed SQLite import.');
    for (const table of Object.keys(tables)) {
      if (await tx.get(`SELECT id FROM ${table} LIMIT 1`)) {
        throw new Error('The target contains marketplace data. Use a fresh Supabase project for this import.');
      }
    }
    const counts = {};
    for (const [table, columns] of Object.entries(tables)) {
      const rows = snapshot[table];
      const placeholders = columns.map(() => '?').join(', ');
      for (const row of rows) {
        const values = columns.map(column => {
          const value = row[column] ?? addedDefaults[column] ?? null;
          return value !== null && ['photo', 'avatar'].includes(column) ? Buffer.from(value) : value;
        });
        await tx.run(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`, ...values);
      }
      if (rows.length) {
        await tx.run(`ALTER TABLE ${table} ALTER COLUMN id RESTART WITH ${rows.at(-1).id + 1}`);
      }
      const { count } = await tx.get(`SELECT count(*)::integer AS count FROM ${table}`);
      if (count !== rows.length) throw new Error('Row count mismatch for ' + table);
      counts[table] = count;
    }
    await tx.run('INSERT INTO data_imports(source) VALUES (?)', 'sqlite');
    return counts;
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const url = process.env.DATABASE_URL;
  const file = process.argv[2];
  if (!url || !file) {
    console.error('Set DATABASE_URL and pass an existing SQLite file path.');
    process.exitCode = 1;
  } else {
    let store;
    try {
      const snapshot = readSqliteSnapshot(file);
      store = connectPostgres(databaseUrlFromEnv(process.env));
      await applySchema(store);
      console.log('Verified import counts:', await importSnapshot(store, snapshot));
    } catch (error) {
      console.error('Import failed:', error.code || error.name,
        error.message.replaceAll(url, '[DATABASE_URL]'));
      process.exitCode = 1;
    } finally {
      await store?.close();
    }
  }
}
