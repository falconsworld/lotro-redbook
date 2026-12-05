-- People can ask for an account from the sign-in page. Their account waits (status 'pending') until someone with
-- "Approve access requests" approves it (status 'active') or declines it (the account is deleted). Only active
-- accounts can sign in.
ALTER TABLE users ADD COLUMN status       TEXT NOT NULL DEFAULT 'active';   -- pending | active
ALTER TABLE users ADD COLUMN request_note TEXT;                             -- what they wrote when asking
ALTER TABLE users ADD COLUMN requested_at TIMESTAMPTZ;

-- App-wide settings, one row per setting.
CREATE TABLE app_settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO app_settings (key, value) VALUES ('registration', '{"enabled": true}');

-- New permission: approve or decline access requests. Everyone who can add users gets it.
UPDATE users SET permissions = array_append(permissions, 'users.approve')
WHERE 'users.add' = ANY(permissions) AND NOT 'users.approve' = ANY(permissions);
