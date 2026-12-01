import { readFileSync } from 'node:fs';
import { openDatabase } from './db.mjs';
import { demoListings, demoSellers } from './demo-listings.mjs';

if (process.env.NODE_ENV === 'production') throw new Error('The seed is for local development only.');
const db = openDatabase(process.env.DB_PATH || 'data/bear.sqlite');
const pickupAreas = ['legacy-hall', 'baldwin-hall', 'blount-towers', 'enolia-apartments', 'rawlings-hall'];
db.exec('BEGIN IMMEDIATE');
try {
  const addSeller = db.prepare(`
    INSERT INTO users(email, verified_at, display_name) VALUES (?, unixepoch(), ?)
    ON CONFLICT(email) DO UPDATE SET display_name = excluded.display_name RETURNING id
  `);
  const findDemo = db.prepare(`
    SELECT listings.id FROM listings JOIN users ON users.id = seller_id
    WHERE title = ? AND (seller_id = ? OR (
      users.email = 'demo-seller@morgan.edu' AND description = 'Synthetic listing for local integration.'
    ))
  `);
  const addListing = db.prepare(`
    INSERT INTO listings(seller_id,title,description,category,condition,term,type,price_cents,trade_terms,pickup_area,photo,photo_mime)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,'image/jpeg')
  `);
  const updateDemo = db.prepare(`
    UPDATE listings SET seller_id=?, title=?, description=?, category=?, condition=?, term=?, type=?,
      price_cents=?, trade_terms=?, pickup_area=?, photo=?, photo_mime='image/jpeg' WHERE id=?
  `);
  const sellers = demoSellers.map((name, index) => addSeller.get('demo-seller-' + (index + 1) + '@morgan.edu', name));
  demoListings.forEach(([title, category, term, type, price, description, tradeTerms = null], index) => {
    const sellerId = sellers[index % sellers.length].id;
    const filename = String(index + 1).padStart(2, '0') + '.jpg';
    const photo = readFileSync(new URL('./demo-photos/' + filename, import.meta.url));
    const values = [sellerId, title, description, category, index % 3 ? 'good' : 'like-new',
      term, type, price, tradeTerms, pickupAreas[index % pickupAreas.length], photo];
    const existing = findDemo.get(title, sellerId);
    if (existing) updateDemo.run(...values, existing.id);
    else addListing.run(...values);
  });
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
} finally {
  db.close();
}
