// Person 3: verified marketplace reads (GET /api/listings).
// Registered as a feature in createApp({ features }), so the server only calls it
// for API requests that already carry a verified @morgan.edu session.
import { categories, terms, listingTypes } from '../public/catalog.mjs';

export const feedLimit = 60;
export const maxQueryLength = 100;
const maxQueryWords = 6;

// Public listing columns only. Seller ID, seller email, and photo bytes never leave the server.
export const listingColumns = `
  id, title, description, category, condition, term, type,
  price_cents, trade_terms, pickup_area, created_at,
  (SELECT display_name FROM users WHERE users.id = listings.seller_id) AS seller_name, seller_id
`;

export function serializeListing(row, userId) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    category: row.category,
    condition: row.condition,
    term: row.term,
    type: row.type,
    priceCents: row.price_cents ?? null,
    tradeTerms: row.trade_terms ?? null,
    pickupArea: row.pickup_area ?? null,
    sellerName: row.seller_name ?? null,
    isOwner: row.seller_id === userId,
    photoUrl: `/api/listings/${row.id}/photo`,
    createdAt: new Date(row.created_at * 1000).toISOString()
  };
}

class BadRequest extends Error {
  status = 400;
}

function enumFilter(params, name, allowed, label) {
  const value = params.get(name);
  if (value === null || value === '') return null;
  if (!allowed.includes(value)) throw new BadRequest(`Choose a valid ${label}.`);
  return value;
}

// Escape LIKE wildcards so a search for "100%" or "_" matches those characters literally.
const likePattern = (word) => '%' + word.replace(/[\\%_]/g, (c) => '\\' + c) + '%';

export function parseListingQuery(params) {
  const q = (params.get('q') ?? '').trim();
  if (q.length > maxQueryLength) throw new BadRequest(`Keep searches under ${maxQueryLength} characters.`);
  const mine = params.get('mine');
  if (mine !== null && mine !== '' && mine !== '1') throw new BadRequest('Use mine=1 to show only your listings.');
  return {
    words: q ? q.toLowerCase().split(/\s+/).slice(0, maxQueryWords) : [],
    category: enumFilter(params, 'category', categories, 'category'),
    term: enumFilter(params, 'term', terms, 'term'),
    type: enumFilter(params, 'type', listingTypes, 'listing type'),
    mine: mine === '1'
  };
}

export async function findListings(db, filters, userId) {
  const where = [];
  const values = [];
  for (const word of filters.words) {
    where.push(`(lower(title) LIKE ? ESCAPE '\\' OR lower(description) LIKE ? ESCAPE '\\')`);
    values.push(likePattern(word), likePattern(word));
  }
  for (const column of ['category', 'term', 'type']) {
    if (filters[column]) {
      where.push(`${column} = ?`);
      values.push(filters[column]);
    }
  }
  if (filters.mine) {
    where.push('seller_id = ?');
    values.push(userId);
  }
  const sql = `SELECT ${listingColumns} FROM listings
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY created_at DESC, id DESC LIMIT ?`;
  return (await db.all(sql, ...values, feedLimit)).map(row => serializeListing(row, userId));
}

export async function listingReads({ req, res, url, db, user, reply }) {
  if (!['GET', 'HEAD'].includes(req.method)) return false;
  const item = /^\/api\/listings\/(\d+)(\/photo)?$/.exec(url.pathname);
  if (item) {
    const id = Number(item[1]);
    const columns = item[2] ? 'photo, photo_mime' : listingColumns;
    const row = Number.isSafeInteger(id) && await db.get(
      `SELECT ${columns} FROM listings WHERE id = ?`, id
    );
    if (!row) reply(404, { error: 'Listing not found.' });
    else if (item[2]) {
      res.writeHead(200, {
        'Content-Type': row.photo_mime,
        'Content-Length': row.photo.length,
        'Cache-Control': 'private, no-store'
      });
      res.end(req.method === 'HEAD' ? undefined : row.photo);
    } else reply(200, { listing: serializeListing(row, user.id) });
    return true;
  }
  if (url.pathname !== '/api/listings') return false;
  let filters;
  try {
    filters = parseListingQuery(url.searchParams);
  } catch (error) {
    if (!(error instanceof BadRequest)) throw error;
    reply(400, { error: error.message });
    return true;
  }
  reply(200, { listings: await findListings(db, filters, user.id) });
  return true;
}
