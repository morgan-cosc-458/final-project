import { readFileSync } from 'node:fs';
import pg from 'pg';

function statements(query) {
  return {
    get: async (sql, ...values) => (await query(sql, values)).rows[0],
    all: async (sql, ...values) => (await query(sql, values)).rows,
    run: async (sql, ...values) => ({ changes: (await query(sql, values)).rowCount })
  };
}

export function postgresStore(pool) {
  async function use(client, work) {
    await client.query('BEGIN');
    try {
      await client.query('SET LOCAL search_path TO bear_marketplace, pg_catalog');
      const result = await work(statements((sql, values) => {
        let index = 0;
        return client.query(sql.replace(/\?/g, () => '$' + ++index), values);
      }), client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
  const transaction = async work => {
    const client = await pool.connect();
    try { return await use(client, work); } finally { client.release(); }
  };
  return {
    get: (...args) => transaction(tx => tx.get(...args)),
    all: (...args) => transaction(tx => tx.all(...args)),
    run: (...args) => transaction(tx => tx.run(...args)),
    transaction,
    close: () => pool.end()
  };
}

export function databaseUrlFromEnv(env) {
  if (!env.DATABASE_PASSWORD) return env.DATABASE_URL;
  let url;
  try {
    url = new URL(env.DATABASE_URL);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.username ||
        url.password || url.hash) throw new Error('Invalid URL template');
  } catch {
    throw Object.assign(new Error(
      'When DATABASE_PASSWORD is set, DATABASE_URL must be a valid PostgreSQL URL without a password.'
    ), { code: 'DATABASE_URL_INVALID' });
  }
  url.password = encodeURIComponent(env.DATABASE_PASSWORD);
  return url.href;
}

export function connectPostgres(url) {
  let connection;
  try {
    connection = new URL(url);
    const password = decodeURIComponent(connection.password);
    if (!['postgres:', 'postgresql:'].includes(connection.protocol) || !connection.hostname ||
        !connection.username || !password || connection.hash || /^\[.*\]$/.test(password)) {
      throw new Error('Invalid PostgreSQL connection settings');
    }
  } catch {
    throw Object.assign(new Error(
      'DATABASE_URL must be a PostgreSQL connection string with a percent-encoded password and no template brackets.'
    ), { code: 'DATABASE_URL_INVALID' });
  }
  for (const option of ['ssl', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert']) {
    connection.searchParams.delete(option);
  }
  const supabase = connection.hostname.endsWith('.pooler.supabase.com') ||
    /^db\.[a-z]+\.supabase\.co$/.test(connection.hostname);
  const ssl = supabase
    ? { ca: readFileSync(new URL('../database/supabase-ca.crt', import.meta.url)), rejectUnauthorized: true }
    : { rejectUnauthorized: true };
  return postgresStore(new pg.Pool({
    connectionString: connection.href,
    ssl,
    connectionTimeoutMillis: 8000,
    max: 5
  }));
}

const sqliteStores = new WeakMap();

export function asDataStore(db) {
  if (db.transaction) return db;
  if (sqliteStores.has(db)) return sqliteStores.get(db);
  let pending = Promise.resolve();
  const schedule = work => {
    const result = pending.then(work);
    pending = result.catch(() => {});
    return result;
  };
  const direct = {
    get: (sql, ...values) => db.prepare(sql).get(...values),
    all: (sql, ...values) => db.prepare(sql).all(...values),
    run: (sql, ...values) => db.prepare(sql).run(...values)
  };
  const store = {
    get: (...args) => schedule(() => direct.get(...args)),
    all: (...args) => schedule(() => direct.all(...args)),
    run: (...args) => schedule(() => direct.run(...args)),
    transaction: work => schedule(async () => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = await work(direct);
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    })
  };
  sqliteStores.set(db, store);
  return store;
}
