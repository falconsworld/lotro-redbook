-- A private account's actions are still logged, but only that account sees them in the Activity log. falcon's is private.
ALTER TABLE users ADD COLUMN private_log BOOLEAN NOT NULL DEFAULT false;
UPDATE users SET private_log = true WHERE lower(username) = 'falcon';
