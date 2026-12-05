-- Permissions split per action (see server/src/permissions.ts). Everyone keeps the access they had:
--   View data       -> View stable-masters
--   Import data     -> Import stable-masters
--   Manage users    -> every Users permission, and every Activity log permission
--   Add and edit data did nothing yet and goes away.
UPDATE users SET permissions =
     (CASE WHEN 'data.view'    = ANY(permissions) THEN ARRAY['stablemasters.view']   ELSE '{}'::text[] END)
  || (CASE WHEN 'data.import'  = ANY(permissions) THEN ARRAY['stablemasters.import'] ELSE '{}'::text[] END)
  || (CASE WHEN 'users.manage' = ANY(permissions) THEN ARRAY[
        'users.view', 'users.add', 'users.rename', 'users.password', 'users.disable', 'users.delete', 'users.permissions',
        'logs.data', 'logs.users', 'logs.signins'] ELSE '{}'::text[] END);
