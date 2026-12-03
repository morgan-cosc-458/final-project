import { readFile } from 'node:fs/promises';

export async function ensureProfileSchema(db) {
  await db.transaction(async (tx, client) => {
    await tx.run('SELECT pg_advisory_xact_lock(841763)');
    const installed = await tx.get(`
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'bear_marketplace' AND table_name = 'conversations' AND column_name = 'seller_read_id'
    `);
    if (!installed) await client.query(await readFile(new URL('../database/002_profiles.sql', import.meta.url), 'utf8'));
  });
}

export async function ensurePasswordSchema(db) {
  await db.transaction(async (tx, client) => {
    await tx.run('SELECT pg_advisory_xact_lock(841763)');
    const installed = await tx.get(`
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'bear_marketplace' AND table_name = 'users' AND column_name = 'password_hash'
    `);
    if (!installed) await client.query(await readFile(new URL('../database/003_password_auth.sql', import.meta.url), 'utf8'));
  });
}
