// Every permission a user can be given. New features add a line here, and the admin page lists it automatically.
export const PERMISSIONS = [
  { key: 'data.view', label: 'View data', description: 'Read everything in the Red Book.' },
  { key: 'data.edit', label: 'Add and edit data', description: 'Add, change and remove records.' },
  { key: 'data.import', label: 'Import data', description: 'Open the Importers page and replace data with a fresh import from the game files.' },
  { key: 'users.manage', label: 'Manage users', description: 'Open the admin page: add users, set permissions, reset passwords.' },
] as const;

export type Permission = (typeof PERMISSIONS)[number]['key'];
export const ALL_PERMISSIONS: Permission[] = PERMISSIONS.map((p) => p.key);

/** Keeps only known permissions, without duplicates, in the list's order. */
export function cleanPermissions(input: unknown): Permission[] {
  const want = new Set(Array.isArray(input) ? input.map(String) : []);
  return ALL_PERMISSIONS.filter((p) => want.has(p));
}
