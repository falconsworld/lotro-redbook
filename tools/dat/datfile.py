"""Read-only reader for LOTRO's Turbine .dat containers.

Never writes: every file is opened with mode 'rb'. Format notes are in tools/dat/FORMAT.md.
"""
from __future__ import annotations

import struct
import zlib
from dataclasses import dataclass
from typing import Iterator

HEADER_AT = 0x140
DIR_CHILDREN = 62          # child pointers per directory block
DIR_ENTRY = 32             # bytes per file entry


@dataclass(frozen=True)
class Entry:
    flags: int        # first word; low 16 bits look like flags (compression?), high 16 bits vary by file
    file_id: int      # top byte is the record type
    offset: int       # absolute position of the file's first block
    size: int         # stored size in bytes (without the 8-byte block header)
    timestamp: int    # unix time of the last change
    version: int
    block_size: int   # bytes reserved for the file
    unknown: int

    @property
    def type(self) -> int:
        return self.file_id >> 24


class DatFile:
    def __init__(self, path: str):
        self.path = path
        self.f = open(path, 'rb')  # read only
        self.f.seek(0x100)
        if struct.unpack('<I', self.f.read(4))[0] != 0x4C5000:
            raise ValueError(f'{path}: not a Turbine .dat file')
        self.f.seek(HEADER_AT)
        w = struct.unpack('<32I', self.f.read(128))
        if w[0] != 0x5442:  # "BT"
            raise ValueError(f'{path}: unexpected header')
        self.block_size = w[1]
        self.file_size = w[2]
        self.version = (w[3], w[4])
        self.root = w[8]
        self.dir_block_size = w[25]  # 0x99c: the size of a directory block

    def close(self):
        self.f.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    def read_at(self, offset: int, n: int) -> bytes:
        self.f.seek(offset)
        return self.f.read(n)

    def _dir(self, offset: int) -> tuple[list[int], list[Entry]]:
        b = self.read_at(offset, self.dir_block_size)
        count = struct.unpack_from('<I', b, 8 + DIR_CHILDREN * 8)[0]
        entries = [Entry(*struct.unpack_from('<8I', b, 8 + DIR_CHILDREN * 8 + 4 + i * DIR_ENTRY)) for i in range(count)]
        # A node with n entries has n+1 children, or none when it is a leaf; slots past that are stale.
        children = []
        first = struct.unpack_from('<2I', b, 8)
        if first[0] and first[1]:
            for i in range(count + 1):
                _, child = struct.unpack_from('<2I', b, 8 + i * 8)
                children.append(child)
        return children, entries

    def entries(self) -> Iterator[Entry]:
        """Every file in the container, in file_id order."""
        def walk(offset: int, depth: int) -> Iterator[Entry]:
            if depth > 32:
                raise RuntimeError('directory tree too deep: misread?')
            children, entries = self._dir(offset)
            for i, e in enumerate(entries):
                if children:
                    yield from walk(children[i], depth + 1)
                yield e
            if children:
                yield from walk(children[len(entries)], depth + 1)
        yield from walk(self.root, 0)

    def raw(self, e: Entry) -> bytes:
        """The file's stored bytes, following the block chain if it spans several blocks."""
        return self._read_chain(e.offset, e.size, e.block_size)

    def _read_chain(self, offset: int, size: int, block_size: int | None = None) -> bytes:
        # The first block starts with 8 bytes: [fragment count, 0]. Files that don't fit carry a table of
        # (size, offset) pairs, one per extra fragment, at the very end of the first block (see FORMAT.md).
        head = self.read_at(offset, 8)
        n = struct.unpack_from('<I', head, 0)[0]
        if n == 0:
            return self.read_at(offset + 8, size)
        if block_size is None:
            raise ValueError('fragmented file needs its block size')
        first = self.read_at(offset, block_size)
        table = struct.unpack_from(f'<{2 * n}I', first, block_size - 8 * n)
        parts = [first[8:block_size - 8 * n]]
        for i in range(n):
            fsize, foff = table[2 * i], table[2 * i + 1]
            parts.append(self.read_at(foff, fsize))
        out = b''.join(parts)
        if len(out) < size:
            raise ValueError(f'fragment chain short: {len(out)} < {size}')
        return out[:size]

    def data(self, e: Entry) -> bytes:
        """The file's contents, decompressed when stored compressed."""
        b = self.raw(e)
        if len(b) > 6 and b[4] == 0x78 and b[5] in (0x01, 0x5E, 0x9C, 0xDA):
            want = struct.unpack_from('<I', b, 0)[0]
            out = zlib.decompress(b[4:])
            if len(out) == want:
                return out
        return b
