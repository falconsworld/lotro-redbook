-- Per-user permissions (see server/src/permissions.ts), disabled accounts, and the last sign-in time.
ALTER TABLE users ADD COLUMN permissions   TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN disabled      BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN last_login_at TIMESTAMPTZ;

-- Accounts made before permissions existed were admins.
UPDATE users SET permissions = ARRAY['users.manage', 'data.view', 'data.edit'];
