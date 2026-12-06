// Every permission a user can be given, one per action, grouped by area. A new feature adds lines here (key
// "<area>.<action>") and the admin page lists them automatically, under their group.
export const PERMISSIONS = [
  { key: 'stablemasters.view', group: 'Stable-masters', short: 'View', label: 'View stable-masters', description: 'Open the Stable-masters page.' },
  { key: 'stablemasters.export', group: 'Stable-masters', short: 'Export', label: 'Export stable-masters', description: 'Export stable-masters to a Lua file for LOTRO plugins.' },
  { key: 'stablemasters.import', group: 'Stable-masters', short: 'Import', label: 'Import stable-masters', description: 'Use the stable-masters importer on the Importers page, which updates that data from the game files.' },

  { key: 'users.view', group: 'Users', short: 'View', label: 'See users', description: 'Open User Maintenance and see every user and their permissions.' },
  { key: 'users.add', group: 'Users', short: 'Add', label: 'Add users', description: 'Add new users. Without Set permissions, new users start with no permissions.' },
  { key: 'users.approve', group: 'Users', short: 'Approve', label: 'Approve access requests', description: 'See requests from the sign-in page, approve them (with their permissions) or decline them, and turn requests on or off.' },
  { key: 'users.rename', group: 'Users', short: 'Rename', label: 'Rename users', description: "Change other users' usernames." },
  { key: 'users.password', group: 'Users', short: 'Password', label: 'Reset passwords', description: 'Give another user a new password, which signs them out everywhere.' },
  { key: 'users.disable', group: 'Users', short: 'Turn off', label: 'Turn accounts off and on', description: 'Stop a user signing in without deleting the account, and turn it back on.' },
  { key: 'users.delete', group: 'Users', short: 'Delete', label: 'Delete users', description: 'Delete other users for good. Their past actions stay in the activity log.' },
  { key: 'users.permissions', group: 'Users', short: 'Permissions', label: 'Set permissions', description: 'Give and take away any permission, this one included. At least one active user always keeps it.' },

  { key: 'logs.data', group: 'Activity log', short: 'Data', label: 'See data changes', description: 'See imports, exports and other data changes, with every record they added, changed or removed, and who viewed the stable-masters.' },
  { key: 'logs.users', group: 'Activity log', short: 'Users', label: 'See user changes', description: 'See users being added, changed and deleted, who did it, and who viewed the user list.' },
  { key: 'logs.signins', group: 'Activity log', short: 'Sign-ins', label: 'See sign-ins', description: 'See sign-ins, sign-outs, failed sign-ins, password changes, and who looked at the Activity log.' },
] as const;

export type Permission = (typeof PERMISSIONS)[number]['key'];
export const ALL_PERMISSIONS: Permission[] = PERMISSIONS.map((p) => p.key);

/** Keeps only known permissions, without duplicates, in the list's order. */
export function cleanPermissions(input: unknown): Permission[] {
  const want = new Set(Array.isArray(input) ? input.map(String) : []);
  return ALL_PERMISSIONS.filter((p) => want.has(p));
}

/** Which Activity log permission lets a user see an event, by the event's action. */
export function logPermissionFor(action: string): Permission {
  if (action.startsWith('auth.')) return 'logs.signins';
  if (action.startsWith('user.')) return 'logs.users';
  return 'logs.data';
}
