// Read-only reader for LOTRO's Turbine .dat containers, working on a File picked in the browser.
// The browser only ever reads slices of the file; nothing is written or uploaded. Format: tools/dat/FORMAT.md.

const DIR_CHILDREN = 62;
const DIR_ENTRY = 32;

export interface Entry {
  fileId: number;   // top byte is the record type
  offset: number;   // first block
  size: number;     // bytes of content
  blockSize: number;
}

export class DatError extends Error {}

export class DatFile {
  readonly name: string;
  root = 0;
  dirBlockSize = 0;
  fileSize = 0;

  constructor(private file: Blob, name: string) { this.name = name; }

  async read(offset: number, n: number): Promise<DataView> {
    return new DataView(await this.file.slice(offset, offset + n).arrayBuffer());
  }

  /** Checks the file is a Turbine .dat and reads its header. Throws DatError when it isn't. */
  async open(): Promise<this> {
    if (this.file.size < 0x200) throw new DatError(`${this.name} is too small to be a LOTRO data file`);
    const h = await this.read(0x100, 0x100);
    if (h.getUint32(0, true) !== 0x4c5000) throw new DatError(`${this.name} is not a LOTRO data file (no Turbine .dat signature)`);
    if (h.getUint32(0x40, true) !== 0x5442) throw new DatError(`${this.name} has an unexpected .dat header`);
    this.fileSize = h.getUint32(0x48, true);
    this.root = h.getUint32(0x60, true);
    this.dirBlockSize = h.getUint32(0xa4, true);
    if (this.dirBlockSize < 8 + DIR_CHILDREN * 8 + 4 || this.dirBlockSize > 0x10000) throw new DatError(`${this.name}: unexpected directory block size ${this.dirBlockSize}`);
    if (this.root <= 0 || this.root >= this.file.size) throw new DatError(`${this.name}: directory starts outside the file; the file may be incomplete`);
    return this;
  }

  /** Every file in the container, in file id order. */
  async entries(onProgress?: (n: number) => void): Promise<Entry[]> {
    const out: Entry[] = [];
    const walk = async (offset: number, depth: number): Promise<void> => {
      if (depth > 32) throw new DatError(`${this.name}: directory tree is too deep; can't read this file`);
      const b = await this.read(offset, this.dirBlockSize);
      const count = b.getUint32(8 + DIR_CHILDREN * 8, true);
      if (count > DIR_CHILDREN) throw new DatError(`${this.name}: unreadable directory block at ${offset}`);
      const leaf = !(b.getUint32(8, true) && b.getUint32(12, true));
      const child = (i: number) => b.getUint32(8 + i * 8 + 4, true);
      for (let i = 0; i < count; i++) {
        if (!leaf) await walk(child(i), depth + 1);
        const p = 8 + DIR_CHILDREN * 8 + 4 + i * DIR_ENTRY;
        out.push({ fileId: b.getUint32(p + 4, true), offset: b.getUint32(p + 8, true), size: b.getUint32(p + 12, true), blockSize: b.getUint32(p + 24, true) });
      }
      if (!leaf) await walk(child(count), depth + 1);
      onProgress?.(out.length);
    };
    await walk(this.root, 0);
    return out;
  }

  /** A file's contents, following its fragment table when it spans several blocks. */
  async data(e: Entry): Promise<Uint8Array> {
    const head = await this.read(e.offset, 8);
    const n = head.getUint32(0, true);
    if (n === 0) return new Uint8Array(await this.file.slice(e.offset + 8, e.offset + 8 + e.size).arrayBuffer());
    return this.fragmented(e, n);
  }

  /** Content of a file whose first block is already in memory (`block` starts at e.offset), as found in a big read. */
  fromBlock(e: Entry, block: Uint8Array): Uint8Array | null {
    const n = new DataView(block.buffer, block.byteOffset, 8).getUint32(0, true);
    return n === 0 ? block.subarray(8, 8 + e.size) : null;
  }

  async fragmented(e: Entry, n: number): Promise<Uint8Array> {
    const first = new Uint8Array(await this.file.slice(e.offset, e.offset + e.blockSize).arrayBuffer());
    const dv = new DataView(first.buffer);
    const parts: Uint8Array[] = [first.subarray(8, e.blockSize - 8 * n)];
    for (let i = 0; i < n; i++) {
      const p = e.blockSize - 8 * n + i * 8;
      const size = dv.getUint32(p, true), off = dv.getUint32(p + 4, true);
      parts.push(new Uint8Array(await this.file.slice(off, off + size).arrayBuffer()));
    }
    const out = new Uint8Array(e.size);
    let at = 0;
    for (const part of parts) {
      const take = Math.min(part.length, e.size - at);
      out.set(part.subarray(0, take), at);
      at += take;
      if (at >= e.size) break;
    }
    if (at < e.size) throw new DatError(`${this.name}: record ${e.fileId.toString(16)} is cut short`);
    return out;
  }
}
