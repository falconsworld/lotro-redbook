-- Which bundled data file was last loaded, so it only loads again when the file changes.
CREATE TABLE data_imports (
  source      TEXT PRIMARY KEY,
  checksum    TEXT NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  details     JSONB NOT NULL DEFAULT '{}'
);

-- Travel data extracted from the LOTRO client (tools/dat/extract_travel.py -> server/seed/travel.json).
-- Ids are the game's own data ids (0x70......), so they stay the same across extractions.
CREATE TABLE travel_locations (
  id                BIGINT PRIMARY KEY,
  name              TEXT NOT NULL,
  swift             BOOLEAN NOT NULL DEFAULT false,
  allow_paper_items BOOLEAN NOT NULL DEFAULT false
);

-- Stable-masters, dock-masters and other NPCs that sell travel.
CREATE TABLE travel_npcs (
  id                 BIGINT PRIMARY KEY,
  name               TEXT,
  title              TEXT,
  kind               TEXT NOT NULL,          -- stable-master | dock-master | other
  location_id        BIGINT REFERENCES travel_locations(id),
  web_id             BIGINT NOT NULL,        -- the travel web (list of destinations) the NPC sells
  must_be_discovered BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX travel_npcs_web ON travel_npcs (web_id);

CREATE TABLE travel_routes (
  id               SERIAL PRIMARY KEY,
  web_id           BIGINT NOT NULL,
  from_location_id BIGINT REFERENCES travel_locations(id),
  to_location_id   BIGINT REFERENCES travel_locations(id),
  route_id         BIGINT NOT NULL,
  name             TEXT,
  cost_copper      INTEGER,
  min_level        INTEGER
);
CREATE INDEX travel_routes_web ON travel_routes (web_id);
