-- New permission: export stable-masters to a Lua file. Everyone who can view stable-masters gets it, so nobody loses
-- something they could do before; take it away per user on User Maintenance.
UPDATE users SET permissions = array_append(permissions, 'stablemasters.export')
WHERE 'stablemasters.view' = ANY(permissions) AND NOT 'stablemasters.export' = ANY(permissions);
