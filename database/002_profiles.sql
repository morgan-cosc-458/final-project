ALTER TABLE bear_marketplace.users
  ADD COLUMN IF NOT EXISTS bio text NOT NULL DEFAULT '' CHECK (length(bio) <= 300),
  ADD COLUMN IF NOT EXISTS avatar bytea CHECK (octet_length(avatar) BETWEEN 1 AND 1048576),
  ADD COLUMN IF NOT EXISTS avatar_mime text CHECK (avatar_mime IN ('image/jpeg','image/png','image/webp'));
ALTER TABLE bear_marketplace.conversations
  ADD COLUMN IF NOT EXISTS buyer_read_id integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS seller_read_id integer NOT NULL DEFAULT 0;
