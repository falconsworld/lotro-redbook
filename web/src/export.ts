/**
 * The Red Book's standard export: a Lua file that LOTRO plugins (Lua 5.1) can load. Every table exports the same way:
 *
 *   local data = {
 *     ["format"] = "LOTRO Red Book export", ["formatVersion"] = 1,
 *     ["table"] = "StableMasters", ["exportedAt"] = "...", ["exportedBy"] = "...",
 *     ["columns"] = { "rbId", "npcName", ... },     -- the columns chosen, in order
 *     ["order"]   = { "RB000801", ... },            -- RB numbers, in the order the page listed them
 *     ["rows"]    = { ["RB000801"] = { ["rbId"] = "RB000801", ["npcName"] = "...", ... }, ... },
 *   }
 *   RedBook = RedBook or {}
 *   RedBook.StableMasters = data
 *   return data
 *
 * So a plugin can `import` it (then read RedBook.StableMasters) or load it with loadfile/dofile (it returns the table).
 * Rows are keyed by their RB number, which every export includes. Empty values are left out, because Lua tables can't
 * hold nil. The file is plain ASCII: other characters are written as Lua byte escapes, so names like "Esteldín" load the
 * same whatever encoding a plugin or editor expects.
 */

export const FORMAT_VERSION = 1;

export type LuaValue = string | number | boolean | null | undefined | LuaValue[] | { [k: string]: LuaValue };

const utf8 = new TextEncoder();

/** A Lua 5.1 string literal: printable ASCII as is, everything else as \ddd byte escapes. */
export function luaString(s: string): string {
  let out = '"';
  for (const b of utf8.encode(s)) {
    if (b === 0x22) out += '\\"';
    else if (b === 0x5c) out += '\\\\';
    else if (b === 0x0a) out += '\\n';
    else if (b >= 0x20 && b < 0x7f) out += String.fromCharCode(b);
    else out += `\\${b.toString().padStart(3, '0')}`;
  }
  return out + '"';
}

const isEmpty = (v: LuaValue) => v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v));

/** Writes a value as Lua source. Keys are always ["quoted"], so any key is safe. */
export function luaValue(v: LuaValue, indent = ''): string {
  if (isEmpty(v)) return 'nil';
  if (typeof v === 'string') return luaString(v);
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(15)));
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  const inner = indent + '  ';
  if (Array.isArray(v)) {
    const items = v.filter((x) => !isEmpty(x));
    if (!items.length) return '{}';
    // Short lists of plain values stay on one line.
    if (items.every((x) => typeof x !== 'object') && items.length <= 12) return `{ ${items.map((x) => luaValue(x)).join(', ')} }`;
    return `{\n${items.map((x) => `${inner}${luaValue(x, inner)},`).join('\n')}\n${indent}}`;
  }
  const entries = Object.entries(v).filter(([, x]) => !isEmpty(x));
  if (!entries.length) return '{}';
  return `{\n${entries.map(([k, x]) => `${inner}[${luaString(k)}] = ${luaValue(x, inner)},`).join('\n')}\n${indent}}`;
}

export interface ExportColumn<R> { key: string; label: string; mandatory?: boolean; get: (row: R) => LuaValue }

/** Builds the export file for `rows` with the chosen columns. `tableName` is a Lua identifier, e.g. "StableMasters". */
export function luaExport<R>(opts: {
  tableName: string; title: string; exportedBy: string; columns: ExportColumn<R>[]; rows: R[]; rbId: (r: R) => string;
  meta?: Record<string, LuaValue>;
}): string {
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const rows: Record<string, LuaValue> = {};
  const order: string[] = [];
  for (const r of opts.rows) {
    const id = opts.rbId(r);
    const rec: Record<string, LuaValue> = {};
    for (const c of opts.columns) rec[c.key] = c.get(r);
    rows[id] = rec;
    order.push(id);
  }
  const data: Record<string, LuaValue> = {
    format: 'LOTRO Red Book export', formatVersion: FORMAT_VERSION, table: opts.tableName, title: opts.title,
    exportedAt: now, exportedBy: opts.exportedBy, ...opts.meta,
    columns: opts.columns.map((c) => c.key), count: order.length, order, rows,
  };
  const comment = (s: string) => `-- ${s.replace(/[^\x20-\x7e]/g, '?')}`;
  return [
    comment(`LOTRO Red Book export: ${opts.title}`),
    comment(`Exported ${now} by ${opts.exportedBy}. ${order.length} rows.`),
    comment(`Columns: ${opts.columns.map((c) => `${c.key} (${c.label})`).join(', ')}`),
    '--',
    '-- Load it in a plugin either way:',
    `--   import "You.YourPlugin.ThisFileWithoutDotLua"   -- then use RedBook.${opts.tableName}`,
    '--   local data = dofile("path/to/this/file.lua")    -- returns the same table',
    '-- Rows are keyed by RB number: data.rows["RB000123"]. data.order lists them in page order.',
    '-- Empty values are left out of a row.',
    '',
    `local data = ${luaValue(data)}`,
    '',
    'RedBook = RedBook or {}',
    `RedBook.${opts.tableName} = data`,
    'return data',
    '',
  ].join('\n');
}

/**
 * Asks where to save `text` with the browser's save dialog (Chrome and Edge), or downloads it where the browser has no
 * save dialog. Returns false if the person cancelled.
 */
export async function saveFile(text: string, suggestedName: string): Promise<boolean> {
  const blob = new Blob([text], { type: 'text/plain' });
  const picker = (window as any).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({ suggestedName, types: [{ description: 'Lua file', accept: { 'text/plain': ['.lua'] } }] });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return false;
      throw e;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = suggestedName;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return true;
}
