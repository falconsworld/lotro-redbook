-- 1. Red Book numbers ---------------------------------------------------------------------------------------------
-- Every record gets its own number, RB000001, RB000002, ..., from one counter shared by all tables. A number is never
-- reused: a record that is removed keeps its number in the activity log, and anything added later gets a new one.
CREATE SEQUENCE rb_id_seq;
CREATE FUNCTION rb_next_id() RETURNS TEXT LANGUAGE sql AS $$ SELECT 'RB' || lpad(nextval('rb_id_seq')::text, 6, '0') $$;

ALTER TABLE users            ADD COLUMN rb_id TEXT;
ALTER TABLE travel_locations ADD COLUMN rb_id TEXT;
ALTER TABLE travel_npcs      ADD COLUMN rb_id TEXT;
ALTER TABLE travel_routes    ADD COLUMN rb_id TEXT;

-- Number what's already there in a fixed order: users, then places, NPCs and routes.
UPDATE users u SET rb_id = 'RB' || lpad(x.n::text, 6, '0')
  FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM users) x WHERE x.id = u.id;
UPDATE travel_locations t SET rb_id = 'RB' || lpad(x.n::text, 6, '0')
  FROM (SELECT id, (SELECT count(*) FROM users) + row_number() OVER (ORDER BY name, id) AS n FROM travel_locations) x WHERE x.id = t.id;
UPDATE travel_npcs t SET rb_id = 'RB' || lpad(x.n::text, 6, '0')
  FROM (SELECT id, (SELECT count(*) FROM users) + (SELECT count(*) FROM travel_locations)
                   + row_number() OVER (ORDER BY name, id) AS n FROM travel_npcs) x WHERE x.id = t.id;
UPDATE travel_routes t SET rb_id = 'RB' || lpad(x.n::text, 6, '0')
  FROM (SELECT id, (SELECT count(*) FROM users) + (SELECT count(*) FROM travel_locations) + (SELECT count(*) FROM travel_npcs)
                   + row_number() OVER (ORDER BY id) AS n FROM travel_routes) x WHERE x.id = t.id;
SELECT setval('rb_id_seq', greatest(1, (SELECT count(*) FROM users) + (SELECT count(*) FROM travel_locations)
                                     + (SELECT count(*) FROM travel_npcs) + (SELECT count(*) FROM travel_routes)),
              (SELECT count(*) FROM users) + (SELECT count(*) FROM travel_locations)
              + (SELECT count(*) FROM travel_npcs) + (SELECT count(*) FROM travel_routes) > 0);

ALTER TABLE users            ALTER COLUMN rb_id SET DEFAULT rb_next_id(), ALTER COLUMN rb_id SET NOT NULL, ADD CONSTRAINT users_rb_id UNIQUE (rb_id);
ALTER TABLE travel_locations ALTER COLUMN rb_id SET DEFAULT rb_next_id(), ALTER COLUMN rb_id SET NOT NULL, ADD CONSTRAINT travel_locations_rb_id UNIQUE (rb_id);
ALTER TABLE travel_npcs      ALTER COLUMN rb_id SET DEFAULT rb_next_id(), ALTER COLUMN rb_id SET NOT NULL, ADD CONSTRAINT travel_npcs_rb_id UNIQUE (rb_id);
ALTER TABLE travel_routes    ALTER COLUMN rb_id SET DEFAULT rb_next_id(), ALTER COLUMN rb_id SET NOT NULL, ADD CONSTRAINT travel_routes_rb_id UNIQUE (rb_id);

-- Imports now update records in place (so they keep their numbers); routes are matched on web + route.
ALTER TABLE travel_routes ADD CONSTRAINT travel_routes_web_route UNIQUE (web_id, route_id);

-- 2. Activity log -------------------------------------------------------------------------------------------------
-- One row per thing someone did (sign-in, added a user, imported data...), and who did it.
CREATE TABLE audit_events (
  id       BIGSERIAL PRIMARY KEY,
  at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id  INTEGER,                 -- no foreign key: the log keeps a user's actions after the user is deleted
  username TEXT NOT NULL,           -- as it was at the time
  action   TEXT NOT NULL,           -- e.g. user.add, data.import, auth.login
  summary  TEXT NOT NULL,
  ip       TEXT,
  details  JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_events_at ON audit_events (at DESC);

-- One row per record added, changed or removed, filled in by the triggers below, so nothing can change a record
-- without it showing here: not the app, not a migration, not someone typing SQL into the database.
CREATE TABLE audit_changes (
  id         BIGSERIAL PRIMARY KEY,
  event_id   BIGINT NOT NULL REFERENCES audit_events(id),
  table_name TEXT NOT NULL,
  rb_id      TEXT NOT NULL,
  label      TEXT,                  -- the record's name, for reading the log
  op         TEXT NOT NULL,         -- added | changed | removed
  before     JSONB,                 -- changed: only the fields that changed; removed: the whole record
  after      JSONB                  -- changed: only the fields that changed; added: the whole record
);
CREATE INDEX audit_changes_event ON audit_changes (event_id);
CREATE INDEX audit_changes_rb ON audit_changes (rb_id);

-- The app opens an event at the start of each transaction (redbook.event). Changes made with no event open (SQL typed
-- into the database, or an update to the app) get an event of their own: the app's updates name themselves with
-- redbook.actor, .action and .summary; anything else shows the database user.
CREATE FUNCTION audit_row() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ev      BIGINT := nullif(current_setting('redbook.event', true), '')::bigint;
  o       JSONB := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  n       JSONB := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  -- Fields that never go in the log: bookkeeping that changes on its own, and secrets.
  skip    TEXT[] := ARRAY['rb_id', 'imported_at', 'last_login_at', 'password_hash'];
  b       JSONB := '{}';
  a       JSONB := '{}';
  k       TEXT;
  rec     JSONB := coalesce(n, o);
BEGIN
  IF TG_OP = 'UPDATE' THEN
    FOR k IN SELECT jsonb_object_keys(n) LOOP
      IF NOT k = ANY(skip) AND (o -> k) IS DISTINCT FROM (n -> k) THEN
        b := b || jsonb_build_object(k, o -> k);
        a := a || jsonb_build_object(k, n -> k);
      END IF;
    END LOOP;
    IF (o ->> 'password_hash') IS DISTINCT FROM (n ->> 'password_hash') THEN
      b := b || '{"password": "(old)"}';
      a := a || '{"password": "(new)"}';
    END IF;
    IF b = '{}' THEN RETURN NULL; END IF;
  END IF;
  IF ev IS NULL THEN
    INSERT INTO audit_events (username, action, summary)
    VALUES (coalesce(nullif(current_setting('redbook.actor', true), ''), 'database user ' || current_user),
            coalesce(nullif(current_setting('redbook.action', true), ''), 'database'),
            coalesce(nullif(current_setting('redbook.summary', true), ''), 'Changed records directly in the database'))
    RETURNING id INTO ev;
    PERFORM set_config('redbook.event', ev::text, true);
  END IF;
  INSERT INTO audit_changes (event_id, table_name, rb_id, label, op, before, after)
  VALUES (ev, TG_TABLE_NAME, rec ->> 'rb_id', coalesce(rec ->> 'name', rec ->> 'username'),
          CASE TG_OP WHEN 'INSERT' THEN 'added' WHEN 'UPDATE' THEN 'changed' ELSE 'removed' END,
          CASE TG_OP WHEN 'UPDATE' THEN b WHEN 'DELETE' THEN o - skip END,
          CASE TG_OP WHEN 'UPDATE' THEN a WHEN 'INSERT' THEN n - skip END);
  RETURN NULL;
END $$;

CREATE TRIGGER users_audit            AFTER INSERT OR UPDATE OR DELETE ON users            FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER travel_locations_audit AFTER INSERT OR UPDATE OR DELETE ON travel_locations FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER travel_npcs_audit      AFTER INSERT OR UPDATE OR DELETE ON travel_npcs      FOR EACH ROW EXECUTE FUNCTION audit_row();
CREATE TRIGGER travel_routes_audit    AFTER INSERT OR UPDATE OR DELETE ON travel_routes    FOR EACH ROW EXECUTE FUNCTION audit_row();

-- The log can only grow: rows can't be edited or deleted.
CREATE FUNCTION audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'The activity log can''t be changed or deleted'; END $$;
CREATE TRIGGER audit_events_locked  BEFORE UPDATE OR DELETE ON audit_events  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
CREATE TRIGGER audit_changes_locked BEFORE UPDATE OR DELETE ON audit_changes FOR EACH ROW EXECUTE FUNCTION audit_append_only();
