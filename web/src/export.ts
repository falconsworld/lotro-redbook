/**
 * The Red Book's standard export: a Lua file that LOTRO plugins (Lua 5.1) can load. Every table exports the same way,
 * in one of two encodings:
 *
 *   packed (default): each row is one string, fields split by | and list items by ; (their fields by ,).
 *     ["rows"] = { ["RB000801"] = "RB000801|Breglobor|...|RB001512,Tham Lumren,1500;RB001513,...", ... }
 *   table: each row is a normal Lua table, easy to read by eye.
 *     ["rows"] = { ["RB000801"] = { ["rbId"] = "RB000801", ["npcName"] = "Breglobor", ... }, ... }
 *
 * Around the rows, every file has the same header fields (format, formatVersion, encoding, table, exportedAt,
 * exportedBy, columns, types, sub, count, order) and a get(rbId) function that returns the row as a table in either
 * encoding, so a plugin never needs to care which one it got:
 *
 *   local row = RedBook.StableMasters.get("RB000801")   -- or data.get(...) after dofile
 *
 * A plugin can `import` the file (then read RedBook.<Table>) or load it with loadfile/dofile (it returns the table).
 * Empty values are left out, because Lua tables can't hold nil. The file is plain ASCII: other characters are written
 * as Lua byte escapes, so names like "Esteldín" load the same whatever encoding a plugin or editor expects.
 */

export const FORMAT_VERSION = 2;
export type Encoding = 'packed' | 'table';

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

/** Left out of rows in both encodings: no value, empty text, or a number that isn't one. */
const isEmpty = (v: LuaValue) => v === null || v === undefined || v === '' || (typeof v === 'number' && !Number.isFinite(v));
const num = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(15))));

/** Writes a value as Lua source. Keys are always ["quoted"], so any key is safe. */
export function luaValue(v: LuaValue, indent = ''): string {
  if (isEmpty(v)) return 'nil';
  if (typeof v === 'string') return luaString(v);
  if (typeof v === 'number') return num(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  const inner = indent + '  ';
  if (Array.isArray(v)) {
    const items = v.filter((x) => !isEmpty(x));
    if (!items.length) return '{}';
    // Short lists of plain values stay on one line.
    if (items.every((x) => typeof x !== 'object') && items.length <= 12) return `{ ${items.map((x) => luaValue(x)).join(', ')} }`;
    return `{\n${items.map((x) => `${inner}${luaValue(x, inner)},`).join('\n')}\n${indent}}`;
  }
  const entries = Object.entries(v as Record<string, LuaValue>).filter(([, x]) => !isEmpty(x));
  if (!entries.length) return '{}';
  return `{\n${entries.map(([k, x]) => `${inner}[${luaString(k)}] = ${luaValue(x, inner)},`).join('\n')}\n${indent}}`;
}

// ---- Packed encoding ---------------------------------------------------------------------------------------------
// Types: s = text, n = number, b = boolean (1/0), l = list of records (its own columns and types are in `sub`).
type T = 's' | 'n' | 'b' | 'l';

/** Works out a column's type from its values: all numbers -> n, all booleans -> b, lists of records -> l, else text. */
function typeOf(values: LuaValue[]): T {
  const vs = values.filter((v) => !isEmpty(v));
  if (vs.length && vs.every((v) => typeof v === 'number')) return 'n';
  if (vs.length && vs.every((v) => typeof v === 'boolean')) return 'b';
  if (vs.length && vs.every((v) => Array.isArray(v) && v.every((x) => x && typeof x === 'object' && !Array.isArray(x)))) return 'l';
  return 's';
}

/** The characters that split a packed row, escaped as %XX (and % itself) when they appear in a value. */
const escapeField = (s: string) => s.replace(/[%|;,]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);

function packValue(v: LuaValue, t: T): string {
  if (isEmpty(v)) return '';
  if (t === 'b') return v ? '1' : '0';
  if (t === 'n' && typeof v === 'number') return num(v);
  if (typeof v === 'object') return escapeField(JSON.stringify(v));
  return escapeField(typeof v === 'number' ? num(v) : String(v));
}

interface Sub { columns: string[]; types: T[] }

/** The decoder that goes in every packed file: Lua 5.1, no libraries beyond string. */
const LUA_DECODER = `
-- Decoding packed rows. data.get(rbId) returns a row as a normal table; data.decode(s) decodes one packed string.
local function unescape(s)
  return (string.gsub(s, "%%(%x%x)", function(h) return string.char(tonumber(h, 16)) end))
end
local function split(s, sep)
  local out, start = {}, 1
  while true do
    local i = string.find(s, sep, start, true)
    if not i then out[#out + 1] = string.sub(s, start); return out end
    out[#out + 1] = string.sub(s, start, i - 1)
    start = i + 1
  end
end
local function value(s, t)
  if s == nil or s == "" then return nil end
  if t == "n" then return tonumber(s) end
  if t == "b" then return s == "1" end
  return unescape(s)
end
function data.decode(packed)
  local row, parts = {}, split(packed, "|")
  for i, key in ipairs(data.columns) do
    local s, t = parts[i] or "", data.types[i]
    if t == "l" then
      local list, sub = {}, data.sub[key]
      if s ~= "" then
        for _, item in ipairs(split(s, ";")) do
          local rec, f = {}, split(item, ",")
          for j, k in ipairs(sub.columns) do rec[k] = value(f[j], sub.types[j]) end
          list[#list + 1] = rec
        end
      end
      row[key] = list
    else
      row[key] = value(s, t)
    end
  end
  return row
end
function data.get(rbId)
  local p = data.rows[rbId]
  if p == nil then return nil end
  return data.decode(p)
end
`;

const TABLE_GET = `
-- data.get(rbId) returns a row (the same call works for packed exports).
function data.get(rbId) return data.rows[rbId] end
`;

export interface ExportColumn<R> { key: string; label: string; mandatory?: boolean; get: (row: R) => LuaValue }

/** Builds the export file for `rows` with the chosen columns. `tableName` is a Lua identifier, e.g. "StableMasters". */
export function luaExport<R>(opts: {
  tableName: string; title: string; exportedBy: string; columns: ExportColumn<R>[]; rows: R[]; rbId: (r: R) => string;
  encoding?: Encoding; meta?: Record<string, LuaValue>;
}): string {
  const encoding = opts.encoding ?? 'packed';
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const keys = opts.columns.map((c) => c.key);
  const records = opts.rows.map((r) => ({ id: opts.rbId(r), values: opts.columns.map((c) => c.get(r)) }));
  const order = records.map((r) => r.id);

  // Types (for packed decoding; recorded in both encodings so plugins can rely on them).
  const types: T[] = keys.map((_, i) => typeOf(records.map((r) => r.values[i])));
  const sub: Record<string, Sub> = {};
  keys.forEach((k, i) => {
    if (types[i] !== 'l') return;
    const items = records.flatMap((r) => (r.values[i] as Record<string, LuaValue>[] | null) ?? []);
    const cols: string[] = [];
    for (const it of items) for (const key of Object.keys(it)) if (!cols.includes(key)) cols.push(key);
    sub[k] = { columns: cols, types: cols.map((c) => { const t = typeOf(items.map((it) => it[c])); return t === 'l' ? 's' : t; }) };
  });

  let rowsLua: string;
  if (encoding === 'packed') {
    const packRow = (values: LuaValue[]) => values.map((v, i) => {
      if (types[i] !== 'l') return packValue(v, types[i]);
      const s = sub[keys[i]];
      return ((v as Record<string, LuaValue>[] | null) ?? []).map((it) => s.columns.map((c, j) => packValue(it[c], s.types[j])).join(',')).join(';');
    }).join('|');
    rowsLua = records.length ? `{\n${records.map((r) => `    [${luaString(r.id)}] = ${luaString(packRow(r.values))},`).join('\n')}\n  }` : '{}';
  } else {
    const rows: Record<string, LuaValue> = {};
    for (const r of records) rows[r.id] = Object.fromEntries(keys.map((k, i) => [k, r.values[i]]));
    rowsLua = luaValue(rows, '  ');
  }

  const header: Record<string, LuaValue> = {
    format: 'LOTRO Red Book export', formatVersion: FORMAT_VERSION, encoding, table: opts.tableName, title: opts.title,
    exportedAt: now, exportedBy: opts.exportedBy, ...opts.meta,
    columns: keys, types, sub: sub as unknown as LuaValue, count: order.length, order,
  };
  const headerLua = luaValue(header);
  const comment = (s: string) => `-- ${s.replace(/[^\x20-\x7e]/g, '?')}`;
  return [
    comment(`LOTRO Red Book export: ${opts.title}`),
    comment(`Exported ${now} by ${opts.exportedBy}. ${order.length} rows, ${encoding === 'packed' ? 'one string per row' : 'one table per row'}.`),
    comment(`Columns: ${opts.columns.map((c) => `${c.key} (${c.label})`).join(', ')}`),
    '--',
    '-- Load it in a plugin either way:',
    `--   import "You.YourPlugin.ThisFileWithoutDotLua"   -- then use RedBook.${opts.tableName}`,
    '--   local data = dofile("path/to/this/file.lua")    -- returns the same table',
    `-- Read a row by RB number with RedBook.${opts.tableName}.get("RB000123"); it comes back as a table.`,
    '-- data.order lists the RB numbers in page order. Empty values are left out of a row.',
    '',
    // The header table, then rows added to it, so the decoder below can reach both.
    `local data = ${headerLua.slice(0, -1)}  ["rows"] = ${rowsLua},\n}`,
    encoding === 'packed' ? LUA_DECODER : TABLE_GET,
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
