-- Protected accounts: nobody can change their permissions, rename them, reset their password, turn them off or delete
-- them, and they always hold every permission (the server tops them up at each start, so new permissions reach them).
-- Only the database can mark or unmark one. The owner's account, falcon, is protected.
ALTER TABLE users ADD COLUMN protected BOOLEAN NOT NULL DEFAULT false;
UPDATE users SET protected = true WHERE lower(username) = 'falcon';
