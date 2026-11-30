import { openDatabase } from './db.mjs';

if (process.env.NODE_ENV === 'production') throw new Error('The seed is for local development only.');
const db = openDatabase(process.env.DB_PATH || 'data/bear.sqlite');
const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7NUAAAAASUVORK5CYII=', 'base64');
db.exec('BEGIN IMMEDIATE');
try {
  db.prepare('INSERT OR IGNORE INTO users(email,verified_at) VALUES (?,unixepoch())').run('demo-seller@morgan.edu');
  const user = db.prepare('SELECT id FROM users WHERE email=?').get('demo-seller@morgan.edu');
  const insert = db.prepare(`
    INSERT INTO listings(seller_id,title,description,category,condition,term,type,price_cents,trade_terms,pickup_area,photo,photo_mime)
    SELECT ?,?,?,?,'good',?,?,?,?,?,?, 'image/png'
    WHERE NOT EXISTS (SELECT 1 FROM listings WHERE seller_id=? AND title=?)
  `);
  for (const [title, category, term, type, price, trade] of [
    ['Mini fridge', 'dorm-furniture', 'fall', 'sale', 4500, null],
    ['Graphing calculator', 'electronics', 'spring', 'trade', null, 'Trade for a scientific calculator.'],
    ['Notebook bundle', 'supplies', 'summer', 'free', null, null]
  ]) {
    insert.run(user.id, title, 'Synthetic listing for local integration.', category, term, type,
      price, trade, 'legacy-hall', photo, user.id, title);
  }
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
} finally {
  db.close();
}
