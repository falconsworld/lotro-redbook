-- When each travel record was imported. An import replaces the travel data as a whole, so every row from the same
-- import carries the same time. Rows already loaded get the time of the import they came from.
ALTER TABLE travel_locations ADD COLUMN imported_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE travel_npcs      ADD COLUMN imported_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE travel_routes    ADD COLUMN imported_at TIMESTAMPTZ NOT NULL DEFAULT now();

UPDATE travel_locations SET imported_at = d.imported_at FROM data_imports d WHERE d.source = 'travel';
UPDATE travel_npcs      SET imported_at = d.imported_at FROM data_imports d WHERE d.source = 'travel';
UPDATE travel_routes    SET imported_at = d.imported_at FROM data_imports d WHERE d.source = 'travel';
