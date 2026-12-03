import { validatePhoto } from './listing-writes.mjs';

export function sendAvatar(req, res, row) {
  res.writeHead(200, {
    'Content-Type': row.avatar_mime,
    'Content-Length': row.avatar.length,
    'Cache-Control': 'private, no-store'
  });
  res.end(req.method === 'HEAD' ? undefined : row.avatar);
}

export async function account({ req, res, url, user, db, json, reply }) {
  if (url.pathname === '/api/account/avatar' && ['GET', 'HEAD'].includes(req.method)) {
    const row = await db.get('SELECT avatar, avatar_mime FROM users WHERE id = ?', user.id);
    if (row?.avatar) sendAvatar(req, res, row);
    else reply(404, { error: 'No profile photo.' });
    return true;
  }
  if (url.pathname !== '/api/account') return false;
  if (req.method === 'PATCH') {
    const data = await json();
    const name = typeof data?.name === 'string' ? data.name.trim() : '';
    const bio = typeof data?.bio === 'string' ? data.bio.trim() : null;
    if (!name || name.length > 60 || bio === null || bio.length > 300) {
      reply(400, { error: 'Enter a name of 1–60 characters and a bio of up to 300 characters.' });
      return true;
    }
    if (data.photo === undefined) {
      await db.run('UPDATE users SET display_name = ?, bio = ? WHERE id = ?', name, bio, user.id);
    } else {
      const photo = data.photo === null ? null : validatePhoto(data.photo);
      await db.run('UPDATE users SET display_name = ?, bio = ?, avatar = ?, avatar_mime = ? WHERE id = ?',
        name, bio, photo?.bytes ?? null, photo?.mime ?? null, user.id);
    }
  } else if (req.method !== 'GET') return false;
  const row = await db.get('SELECT display_name, bio, avatar IS NOT NULL AS has_avatar, password_hash IS NOT NULL AS has_password FROM users WHERE id = ?', user.id);
  reply(200, { profile: {
    hasPassword: Boolean(row.has_password), email: user.email, name: row.display_name ?? '', bio: row.bio,
    photoUrl: row.has_avatar ? '/api/account/avatar' : null
  } });
  return true;
}
