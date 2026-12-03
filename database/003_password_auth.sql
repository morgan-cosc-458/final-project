ALTER TABLE bear_marketplace.users DROP CONSTRAINT IF EXISTS users_email_check;
ALTER TABLE bear_marketplace.users ADD COLUMN IF NOT EXISTS password_hash text;
