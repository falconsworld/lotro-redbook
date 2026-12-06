-- Every sign-in gets its own session ID (S-XXXXXXXX), separate from the secret cookie token. It's written on every
-- Activity log entry that session makes, so several people signed in to one account (the redbook demo) can be told apart.
ALTER TABLE sessions ADD COLUMN session_id   TEXT;
ALTER TABLE sessions ADD COLUMN created_at   TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE sessions ADD COLUMN last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE sessions ADD COLUMN ip           TEXT;
ALTER TABLE sessions ADD COLUMN user_agent   TEXT;
UPDATE sessions SET session_id = 'S-' || upper(substr(md5(token || random()::text), 1, 8)) WHERE session_id IS NULL;
ALTER TABLE sessions ALTER COLUMN session_id SET NOT NULL;
CREATE UNIQUE INDEX sessions_session_id ON sessions (session_id);

ALTER TABLE audit_events ADD COLUMN session_id TEXT;
CREATE INDEX audit_events_session ON audit_events (session_id);

-- The shared demo account (redbook) can't delete users or change any password, its own included, so one visitor
-- can't lock the others out. It has every other permission and stays protected.
ALTER TABLE users ADD COLUMN demo BOOLEAN NOT NULL DEFAULT false;
UPDATE users SET demo = true WHERE lower(username) = 'redbook';
