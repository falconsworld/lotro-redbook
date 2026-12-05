// Decodes LOTRO's property dictionary (record 0x34000000), property sets (0x79 records) and string tables
// (0x25 records). A port of tools/dat/props.py and text.py; see tools/dat/FORMAT.md.

export class Reader {
  pos: number;
  private dv: DataView;
  constructor(public b: Uint8Array, pos = 0) { this.pos = pos; this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  get left() { return this.b.length - this.pos; }
  need(n: number) { if (this.pos + n > this.b.length) throw new RangeError('record ends early'); }
  u8() { this.need(1); return this.b[this.pos++]; }
  u16() { this.need(2); const v = this.dv.getUint16(this.pos, true); this.pos += 2; return v; }
  u32() { this.need(4); const v = this.dv.getUint32(this.pos, true); this.pos += 4; return v; }
  i32() { this.need(4); const v = this.dv.getInt32(this.pos, true); this.pos += 4; return v; }
  f32() { this.need(4); const v = this.dv.getFloat32(this.pos, true); this.pos += 4; return v; }
  f64() { this.need(8); const v = this.dv.getFloat64(this.pos, true); this.pos += 8; return v; }
  u64() { this.need(8); const lo = this.dv.getUint32(this.pos, true), hi = this.dv.getUint32(this.pos + 4, true); this.pos += 8; return hi * 2 ** 32 + lo; }
  skip(n: number) { this.need(n); this.pos += n; }
  /** Count used by string tables: 1 byte, or 2 when the top bit is set. */
  vle2() { const a = this.u8(); return a & 0x80 ? ((a & 0x7f) << 8) | this.u8() : a; }
  /** Count used by property data: 1 byte below 0x80, 2 below 0xC0, else 4 (big-endian, top bits masked). */
  vle() {
    const a = this.u8();
    if (a < 0x80) return a;
    if (a < 0xc0) return ((a & 0x3f) << 8) | this.u8();
    return ((a & 0x3f) * 2 ** 24) + (this.u8() << 16) + (this.u8() << 8) + this.u8();
  }
  utf16(chars: number) { this.need(2 * chars); const s = utf16.decode(this.b.subarray(this.pos, this.pos + 2 * chars)); this.pos += 2 * chars; return s; }
  latin1(n: number) { this.need(n); const s = latin1.decode(this.b.subarray(this.pos, this.pos + n)); this.pos += n; return s; }
}
const utf16 = new TextDecoder('utf-16le');
const latin1 = new TextDecoder('latin1');

export const T = {
  STRING: 0x01, BYTE: 0x03, TIME: 0x04, VECTOR: 0x06, IID: 0x07, ENUM: 0x08, FLOAT: 0x09, PROPID: 0x0a, STRUCT: 0x0b, ARRAY: 0x0c,
  STRINGINFO: 0x0d, BITFIELD64: 0x0e, INT: 0x0f, COLOR: 0x10, POSITION: 0x11, BITFIELD: 0x12, INT64: 0x13, DID: 0x14, BOOL: 0x15, BITS: 0x16,
} as const;

/** A localized string: `token` in string table `table` (a 0x25 record in client_local_<language>.dat). */
export interface StringRef { kind: 'string'; token: number; table: number; literal?: string }
export const isStringRef = (v: unknown): v is StringRef => !!v && typeof v === 'object' && (v as StringRef).kind === 'string';

export type Value = number | boolean | string | StringRef | Value[] | Props | { [k: string]: unknown };
export interface Props { [name: string]: Value }

export class Registry {
  readonly byName = new Map<string, number>();
  constructor(readonly names: Map<number, string>, readonly types: Map<number, number>) {
    for (const [id, n] of names) this.byName.set(n, id);
  }

  static load(b: Uint8Array): Registry {
    const r = new Reader(b, 0x0c);
    r.u8();
    r.vle();
    const names = new Map<number, string>();
    for (;;) {
      const save = r.pos;
      if (r.left < 5) break;
      const pid = r.u32();
      const n = r.vle();
      const raw = b.subarray(r.pos, r.pos + n);
      if (n === 0 || n > 200 || raw.length < n || raw.some((c) => c < 32 || c >= 127)) { r.pos = save; break; }
      names.set(pid, r.latin1(n));
    }
    // Definitions follow; each starts with (pid, pid, type). Scan for that triple.
    const types = new Map<number, number>();
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (let p = r.pos; p + 12 <= b.length; p++) {
      const a = dv.getUint32(p, true);
      if (!a || !names.has(a) || dv.getUint32(p + 4, true) !== a) continue;
      const t = dv.getUint32(p + 8, true);
      if (t >= 1 && t <= 0x16 && !types.has(a)) types.set(a, t);
    }
    return new Registry(names, types);
  }
}

export class PropertyDecoder {
  constructor(private reg: Registry) {}

  record(b: Uint8Array): { id: number; props: Props } {
    const r = new Reader(b);
    const id = r.u32();
    const props = this.set(r);
    if (r.left) throw new RangeError(`${r.left} bytes left over`);
    return { id, props };
  }

  private set(r: Reader): Props {
    r.u8();
    const out: Props = {};
    for (let n = r.vle(); n > 0; n--) {
      const pid = r.u32();
      if (r.u32() !== pid) throw new RangeError('property id mismatch');
      out[this.reg.names.get(pid) ?? `0x${pid.toString(16)}`] = this.value(r, pid);
    }
    return out;
  }

  private value(r: Reader, pid: number): Value {
    const t = this.reg.types.get(pid);
    switch (t) {
      case T.INT: return r.i32();
      case T.ENUM: case T.BITFIELD: case T.DID: case T.PROPID: case T.COLOR: return r.u32();
      case T.FLOAT: return r.f32();
      case T.BOOL: return r.u8() !== 0;
      case T.BYTE: return r.u8();
      case T.INT64: case T.BITFIELD64: case T.IID: return r.u64();
      case T.TIME: return r.f64();
      case T.VECTOR: return [r.f32(), r.f32(), r.f32()];
      case T.POSITION: { const region = r.u16(), block = r.u16(), cell = r.u16(); return { region, block, cell, xyz: [r.f32(), r.f32(), r.f32()] }; }
      case T.STRING: return r.latin1(r.vle());
      case T.BITS: { r.skip(Math.ceil(r.vle() / 8)); return 0; }
      case T.STRINGINFO: return this.stringInfo(r);
      case T.STRUCT: return this.set(r);
      case T.ARRAY: {
        const items: Value[] = [];
        for (let n = r.u32(); n > 0; n--) items.push(this.value(r, r.u32()));
        return items;
      }
      default: throw new RangeError(`property ${this.reg.names.get(pid) ?? pid} has an unknown type`);
    }
  }

  private stringInfo(r: Reader): StringRef {
    const kind = r.u8();
    let ref: StringRef;
    if (kind === 0) ref = { kind: 'string', token: r.u32(), table: r.u32() };
    else if (kind === 1) ref = { kind: 'string', token: 0, table: 0, literal: r.utf16(r.vle()) };
    else throw new RangeError(`string info kind ${kind}`);
    if (r.u8() !== 0 || r.u8() !== 1 || r.u8() !== 0) throw new RangeError('unexpected string info');
    return ref;
  }
}

/** A string table (0x25 record) -> token -> text, with variables shown as {id}. */
export function parseStringTable(b: Uint8Array): Map<number, string> {
  const r = new Reader(b);
  r.u32(); r.u32(); r.u8();
  const out = new Map<number, string>();
  for (let n = r.vle2(); n > 0; n--) {
    const id = r.u32(); r.u32(); // 64-bit key; the high half has always been 0
    const pieces: string[] = [];
    for (let k = r.u32(); k > 0; k--) pieces.push(r.utf16(r.vle2()));
    const refs: number[] = [];
    for (let k = r.u32(); k > 0; k--) refs.push(r.u32());
    for (let k = r.u8(); k > 0; k--) for (let j = r.u32(); j > 0; j--) r.utf16(r.vle2());
    out.set(id, pieces.map((p, i) => (i < pieces.length - 1 ? `${p}{${(refs[i] ?? 0).toString(16)}}` : p)).join(''));
  }
  if (r.left) throw new RangeError(`${r.left} bytes left over`);
  return out;
}
