-- New permission "data.import" (Importers page). Everyone who can manage users gets it.
UPDATE users SET permissions = array_append(permissions, 'data.import')
WHERE 'users.manage' = ANY(permissions) AND NOT 'data.import' = ANY(permissions);

-- The bundled data file's checksum moved to its own row ('travel-seed'); carry over the one already loaded.
INSERT INTO data_imports (source, checksum, imported_at)
SELECT 'travel-seed', checksum, imported_at FROM data_imports WHERE source = 'travel'
ON CONFLICT (source) DO NOTHING;
