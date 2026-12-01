import { sendAvatar } from './account.mjs';

const participant = ' (c.buyer_id = ? OR c.seller_id = ?) ';
const threadColumns = `
  c.id, c.listing_id AS "listingId", c.listing_title AS "listingTitle",
  COALESCE(u.display_name, CASE WHEN c.buyer_id = ? THEN 'Seller' ELSE 'Buyer' END) AS "participantName",
  u.avatar IS NOT NULL AS "hasAvatar"
`;
const participantJoin = 'JOIN users u ON u.id = CASE WHEN c.buyer_id = ? THEN c.seller_id ELSE c.buyer_id END';

async function findThread(db, id, userId) {
  return db.get(`
    SELECT ${threadColumns}, u.bio AS "participantBio" FROM conversations c ${participantJoin}
    WHERE c.id = ? AND ${participant}
  `, userId, userId, id, userId, userId);
}

async function readMessages(db, conversationId, userId) {
  return (await db.all(`
    SELECT id, sender_id = ? AS "sentByMe", body, created_at AS "createdAt"
    FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 100
  `, userId, conversationId)).reverse().map(message => ({
    ...message,
    sentByMe: Boolean(message.sentByMe)
  }));
}

export async function messaging({ req, res, url, db, user, json, reply }) {
  const { pathname } = url;
  if (pathname === '/api/conversations' && req.method === 'GET') {
    const conversations = await db.all(`
      SELECT ${threadColumns},
        (SELECT body FROM messages WHERE conversation_id = c.id ORDER BY id DESC LIMIT 1) AS preview,
        (SELECT created_at FROM messages WHERE conversation_id = c.id ORDER BY id DESC LIMIT 1) AS "lastMessageAt",
        EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.sender_id <> ?
          AND m.id > CASE WHEN c.buyer_id = ? THEN c.buyer_read_id ELSE c.seller_read_id END) AS unread
      FROM conversations c ${participantJoin}
      WHERE ${participant}
      ORDER BY (SELECT max(id) FROM messages WHERE conversation_id = c.id) DESC, c.id DESC
      LIMIT 100
    `, user.id, user.id, user.id, user.id, user.id, user.id);
    reply(200, { conversations: conversations.map(thread => ({ ...thread, unread: Boolean(thread.unread) })) });
    return true;
  }

  const contact = /^\/api\/listings\/(\d+)\/contact$/.exec(pathname);
  if ((pathname === '/api/conversations' || contact) && req.method === 'POST') {
    const listingId = contact ? Number(contact[1]) : ((await json()) ?? {}).listingId;
    if (!Number.isSafeInteger(listingId) || listingId <= 0) {
      reply(400, { error: 'Choose a valid listing.' });
      return true;
    }
    const listing = await db.get('SELECT id, title, seller_id FROM listings WHERE id = ?', listingId);
    if (!listing) reply(404, { error: 'Listing not found.' });
    else if (listing.seller_id === user.id) reply(400, { error: 'You own this listing.' });
    else {
      const conversation = await db.get(`
        INSERT INTO conversations (listing_id, listing_title, buyer_id, seller_id)
        VALUES (?, ?, ?, ?) ON CONFLICT(listing_id, buyer_id) DO UPDATE SET listing_id = excluded.listing_id
        RETURNING id
      `, listing.id, listing.title, user.id, listing.seller_id);
      reply(200, { conversation });
    }
    return true;
  }

  const match = /^\/api\/conversations\/(\d+)(?:\/(messages|read|avatar))?$/.exec(pathname);
  if (!match) return false;
  const action = match[2];
  const method = req.method;
  if (action === 'avatar' ? !['GET', 'HEAD'].includes(method) :
    method !== (action ? 'POST' : 'GET')) return false;

  const id = Number(match[1]);
  const conversation = Number.isSafeInteger(id) && await findThread(db, id, user.id);
  if (!conversation) {
    reply(404, { error: 'Conversation not found.' });
  } else if (action === 'avatar') {
    const row = await db.get(`
      SELECT u.avatar, u.avatar_mime FROM conversations c ${participantJoin}
      WHERE c.id = ? AND ${participant}
    `, user.id, id, user.id, user.id);
    if (row?.avatar) sendAvatar(req, res, row);
    else reply(404, { error: 'No profile photo.' });
  } else if (action === 'read') {
    const { messageId } = (await json(1024)) ?? {};
    if (!Number.isSafeInteger(messageId) || messageId <= 0) {
      reply(400, { error: 'Choose a valid message.' });
      return true;
    }
    const message = await db.get('SELECT id FROM messages WHERE id = ? AND conversation_id = ?', messageId, id);
    if (!message) {
      reply(404, { error: 'Message not found.' });
      return true;
    }
    await db.run(`
      UPDATE conversations SET
        buyer_read_id = CASE WHEN buyer_id = ? AND buyer_read_id < ? THEN ? ELSE buyer_read_id END,
        seller_read_id = CASE WHEN seller_id = ? AND seller_read_id < ? THEN ? ELSE seller_read_id END
      WHERE id = ? AND (buyer_id = ? OR seller_id = ?)
    `, user.id, messageId, messageId, user.id, messageId, messageId, id, user.id, user.id);
    reply(200, { read: true });
  } else if (!action) {
    reply(200, { conversation, messages: await readMessages(db, id, user.id) });
  } else {
    const { body } = (await json(8192)) ?? {};
    const message = typeof body === 'string' ? body.trim() : '';
    if (!message || message.length > 1000) reply(400, { error: 'Enter a message of 1–1,000 characters.' });
    else {
      await db.run('INSERT INTO messages(conversation_id, sender_id, body) VALUES (?, ?, ?)', id, user.id, message);
      reply(201, { conversation, messages: await readMessages(db, id, user.id) });
    }
  }
  return true;
}
