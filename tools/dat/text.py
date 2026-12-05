"""Decodes LOTRO string tables (record type 0x25 in client_local_<language>.dat). Read only."""
from __future__ import annotations

import struct
from dataclasses import dataclass, field


class Reader:
    def __init__(self, b: bytes, pos: int = 0):
        self.b, self.pos = b, pos

    def u8(self) -> int:
        v = self.b[self.pos]; self.pos += 1; return v

    def u32(self) -> int:
        v = struct.unpack_from('<I', self.b, self.pos)[0]; self.pos += 4; return v

    def u64(self) -> int:
        v = struct.unpack_from('<Q', self.b, self.pos)[0]; self.pos += 8; return v

    def vle(self) -> int:
        """Variable length count: one byte, or two when the top bit is set."""
        a = self.u8()
        if a & 0x80:
            return ((a & 0x7F) << 8) | self.u8()
        return a

    def utf16(self, chars: int) -> str:
        s = self.b[self.pos:self.pos + 2 * chars].decode('utf-16-le', errors='replace'); self.pos += 2 * chars; return s

    @property
    def left(self) -> int:
        return len(self.b) - self.pos


@dataclass
class Fragment:
    id: int                 # the string's key within its table
    pieces: list[str]       # text, split where variables go
    refs: list[int] = field(default_factory=list)       # variable ids, one per gap between pieces
    args: list[list[str]] = field(default_factory=list)

    @property
    def text(self) -> str:
        """Pieces joined, with each variable shown as {refId}."""
        out = []
        for i, p in enumerate(self.pieces):
            out.append(p)
            if i < len(self.pieces) - 1:
                out.append('{' + (f'{self.refs[i]:x}' if i < len(self.refs) else '?') + '}')
        return ''.join(out)


def parse_table(b: bytes) -> tuple[int, list[Fragment]]:
    r = Reader(b)
    file_id = r.u32()
    r.u32()            # always 1 so far
    r.u8()             # unknown
    frags = []
    for _ in range(r.vle()):
        fid = r.u64()
        pieces = [r.utf16(r.vle()) for _ in range(r.u32())]
        refs = [r.u32() for _ in range(r.u32())]
        args = []
        for _ in range(r.u8()):
            args.append([r.utf16(r.vle()) for _ in range(r.u32())])
        frags.append(Fragment(fid, pieces, refs, args))
    if r.left:
        raise ValueError(f'{file_id:08x}: {r.left} bytes left over')
    return file_id, frags
