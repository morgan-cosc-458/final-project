
import {
  categories,
  conditions,
  terms,
  listingTypes,
  pickupAreas
} from '../../public/catalog.mjs';

const MAX_PHOTO_BYTES = 1024 * 1024;
const allowedPhotoTypes = new Set([
  'image/jpeg',
  'image/png',
  'image/webp'
]);

function invalid(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function validateText(value, name, maxLength, required = true) {
  if (typeof value !== 'string') {
    if (!required && (value === null || value === undefined || value === '')) {
      return null;
    }
    throw invalid(`${name} is required.`);
  }

  const result = value.trim();

  if (required && !result) {
    throw invalid(`${name} is required.`);
  }

  if (result.length > maxLength) {
    throw invalid(`${name} is too long.`);
  }

  return result || null;
}

function validateListing(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw invalid('Enter valid listing information.');
  }

  const title = validateText(body.title, 'Title', 100);
  const description = validateText(body.description, 'Description', 2000);

  const category = body.category;
  const condition = body.condition;
  const term = body.term;
  const type = body.type;

  if (!categories.includes(category)) {
    throw invalid('Choose a valid category.');
  }

  if (!conditions.includes(condition)) {
    throw invalid('Choose a valid condition.');
  }

  if (!terms.includes(term)) {
    throw invalid('Choose a valid semester.');
  }

  if (!listingTypes.includes(type)) {
    throw invalid('Choose sale, trade, or free.');
  }

  const pickupArea = validateText(
    body.pickupArea,
    'Pickup location',
    80,
    false
  );

  if (pickupArea && !Object.hasOwn(pickupAreas, pickupArea)) {
    throw invalid('Choose a valid pickup location.');
  }

  let priceCents = null;
  let tradeTerms = null;

  if (type === 'sale') {
    if (!Number.isSafeInteger(body.priceCents) || body.priceCents <= 0) {
      throw invalid('Enter a valid price greater than zero.');
    }

    priceCents = body.priceCents;
  }

  if (type === 'trade') {
    tradeTerms = validateText(body.tradeTerms, 'Trade details', 500);
  }

  return {
    title,
    description,
    category,
    condition,
    term,
    type,
    priceCents,
    tradeTerms,
    pickupArea
  };
}

function validatePhoto(photo) {
  if (!photo || typeof photo !== 'object' || Array.isArray(photo)) {
    throw invalid('Choose a listing photo.');
  }

  if (!allowedPhotoTypes.has(photo.mime) || typeof photo.base64 !== 'string') {
    throw invalid('Use a JPEG, PNG, or WebP photo.');
  }

  const encoded = photo.base64;

  if (
    !encoded ||
    encoded.length > Math.ceil(MAX_PHOTO_BYTES * 4 / 3) + 4 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)
  ) {
    throw invalid('Photo must be no larger than 1 MB.');
  }

  const bytes = Buffer.from(encoded, 'base64');

  if (
    !bytes.length ||
    bytes.length > MAX_PHOTO_BYTES ||
    bytes.toString('base64') !== encoded
  ) {
    throw invalid('Photo must be no larger than 1 MB.');
  }

  return {
    bytes,
    mime: photo.mime
  };
}

function runTransaction(db, work) {
  db.exec('BEGIN IMMEDIATE');

  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export async function handleListingWrites({
  req,
  url,
  db,
  user,
  json,
  reply
}) {
  const match = url.pathname.match(/^\/api\/listings\/(\d+)$/);
  const isCollection = url.pathname === '/api/listings';

  // Create a new listing
  if (req.method === 'POST' && isCollection) {
    const body = await json();
    const listing = validateListing(body);
    const photo = validatePhoto(body.photo);

    const result = runTransaction(db, () =>
      db.prepare(`
        INSERT INTO listings (
          seller_id,
          title,
          description,
          category,
          condition,
          term,
          type,
          price_cents,
          trade_terms,
          pickup_area,
          photo,
          photo_mime
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        user.id,
        listing.title,
        listing.description,
        listing.category,
        listing.condition,
        listing.term,
        listing.type,
        listing.priceCents,
        listing.tradeTerms,
        listing.pickupArea,
        photo.bytes,
        photo.mime
      )
    );

    return reply(201, {
      listing: {
        id: Number(result.lastInsertRowid),
        ...listing
      }
    }) || true;
  }

  // Handle editing and deleting an existing listing
  if (!match || !['PATCH', 'DELETE'].includes(req.method)) {
    return false;
  }

  const id = Number(match[1]);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return reply(404, { error: 'Listing not found.' }) || true;
  }

  // Verify that this listing belongs to the signed-in seller
  const existing = db.prepare(`
    SELECT id
    FROM listings
    WHERE id = ? AND seller_id = ?
  `).get(id, user.id);

  if (!existing) {
    return reply(404, { error: 'Listing not found.' }) || true;
  }

  // Delete a listing
  if (req.method === 'DELETE') {
    db.prepare(`
      DELETE FROM listings
      WHERE id = ? AND seller_id = ?
    `).run(id, user.id);

    return reply(200, { deleted: true }) || true;
  }

  // Update a listing
  const body = await json();
  const listing = validateListing(body);

  // If no new photo is supplied, keep the existing photo
  const photo = body.photo === undefined
    ? null
    : validatePhoto(body.photo);

  runTransaction(db, () => {
    if (photo) {
      db.prepare(`
        UPDATE listings
        SET
          title = ?,
          description = ?,
          category = ?,
          condition = ?,
          term = ?,
          type = ?,
          price_cents = ?,
          trade_terms = ?,
          pickup_area = ?,
          photo = ?,
          photo_mime = ?
        WHERE id = ? AND seller_id = ?
      `).run(
        listing.title,
        listing.description,
        listing.category,
        listing.condition,
        listing.term,
        listing.type,
        listing.priceCents,
        listing.tradeTerms,
        listing.pickupArea,
        photo.bytes,
        photo.mime,
        id,
        user.id
      );
    } else {
      db.prepare(`
        UPDATE listings
        SET
          title = ?,
          description = ?,
          category = ?,
          condition = ?,
          term = ?,
          type = ?,
          price_cents = ?,
          trade_terms = ?,
          pickup_area = ?
        WHERE id = ? AND seller_id = ?
      `).run(
        listing.title,
        listing.description,
        listing.category,
        listing.condition,
        listing.term,
        listing.type,
        listing.priceCents,
        listing.tradeTerms,
        listing.pickupArea,
        id,
        user.id
      );
    }
  });

  return reply(200, {
    listing: {
      id,
      ...listing
    }
  }) || true;
}
