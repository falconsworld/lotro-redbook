"""Decodes LOTRO property sets (record type 0x79 in client_gamelogic.dat) and the property dictionary
(record 0x34000000). Read only. Format notes are in FORMAT.md."""
from __future__ import annotations

import struct
from dataclasses import dataclass

from text import Reader

# Turbine property types, as worked out from the dictionary and from value sizes in records.
T_STRING, T_BYTE, T_TIME, T_VECTOR, T_IID, T_ENUM, T_FLOAT, T_PROPID = 0x01, 0x03, 0x04, 0x06, 0x07, 0x08, 0x09, 0x0A
T_STRUCT, T_ARRAY, T_STRINGINFO, T_BITFIELD64, T_INT, T_COLOR, T_POSITION = 0x0B, 0x0C, 0x0D, 0x0E, 0x0F, 0x10, 0x11
T_BITFIELD, T_INT64, T_DID, T_BOOL, T_BITS = 0x12, 0x13, 0x14, 0x15, 0x16

TYPE_NAMES = {
    T_STRING: 'string', T_BYTE: 'byte', T_TIME: 'time', T_VECTOR: 'vector', T_IID: 'iid', T_ENUM: 'enum', T_FLOAT: 'float',
    T_PROPID: 'propid', T_STRUCT: 'struct', T_ARRAY: 'array', T_STRINGINFO: 'stringinfo', T_BITFIELD64: 'bitfield64',
    T_INT: 'int', T_COLOR: 'color', T_POSITION: 'position', T_BITFIELD: 'bitfield', T_INT64: 'int64', T_DID: 'did',
    T_BOOL: 'bool', T_BITS: 'bits',
}


class R(Reader):
    def vle(self) -> int:
        """1 byte below 0x80, 2 bytes below 0xC0, else 4 bytes (big-endian, top 2 bits masked)."""
        a = self.u8()
        if a < 0x80:
            return a
        if a < 0xC0:
            return ((a & 0x3F) << 8) | self.u8()
        b, c, d = self.u8(), self.u8(), self.u8()
        return ((a & 0x3F) << 24) | (b << 16) | (c << 8) | d

    def u16(self) -> int:
        v = struct.unpack_from('<H', self.b, self.pos)[0]; self.pos += 2; return v

    def f32(self) -> float:
        v = struct.unpack_from('<f', self.b, self.pos)[0]; self.pos += 4; return v

    def f64(self) -> float:
        v = struct.unpack_from('<d', self.b, self.pos)[0]; self.pos += 8; return v

    def ascii(self, n: int) -> str:
        s = self.b[self.pos:self.pos + n].decode('latin-1'); self.pos += n; return s


@dataclass(frozen=True)
class StringRef:
    """A localized string: look up `token` in string table `table` (a 0x25 record in client_local_*.dat)."""
    token: int
    table: int
    literal: str | None = None


class Registry:
    """The property dictionary: id -> name and id -> type."""

    def __init__(self, names: dict[int, str], types: dict[int, int]):
        self.names, self.types = names, types
        self.by_name = {v: k for k, v in names.items()}

    @classmethod
    def load(cls, b: bytes) -> 'Registry':
        r = R(b, 0x0C)
        r.u8()
        r.vle()  # hash table size; the list below runs past it
        names: dict[int, str] = {}
        while True:
            save = r.pos
            pid = r.u32()
            n = r.vle()
            raw = r.b[r.pos:r.pos + n]
            if n == 0 or n > 200 or not all(32 <= c < 127 for c in raw):
                r.pos = save
                break
            names[pid] = r.ascii(n)
        # Definitions follow; each starts with (pid, pid, type). Their other fields aren't decoded yet,
        # so scan for that triple instead of walking them.
        types: dict[int, int] = {}
        for p in range(r.pos, len(b) - 12):
            a, c, t = struct.unpack_from('<3I', b, p)
            if a == c and a and a in names and 1 <= t <= 0x16:
                types.setdefault(a, t)
        return cls(names, types)


class PropertyDecoder:
    def __init__(self, reg: Registry):
        self.reg = reg

    def record(self, b: bytes) -> tuple[int, dict]:
        """A 0x79 record -> (file id, {property name: value})."""
        r = R(b)
        fid = r.u32()
        props = self._set(r)
        if r.left:
            raise ValueError(f'{fid:08x}: {r.left} bytes left over')
        return fid, props

    def _set(self, r: R) -> dict:
        r.u8()
        out = {}
        for _ in range(r.vle()):
            pid = r.u32()
            pid2 = r.u32()
            if pid2 != pid:
                raise ValueError(f'property id mismatch {pid:#x} / {pid2:#x} at {r.pos - 8}')
            out[self.reg.names.get(pid, f'{pid:#x}')] = self._value(r, pid)
        return out

    def _value(self, r: R, pid: int):
        t = self.reg.types.get(pid)
        if t in (T_INT, T_ENUM, T_BITFIELD):
            return struct.unpack('<i', struct.pack('<I', r.u32()))[0] if t == T_INT else r.u32()
        if t == T_DID or t == T_PROPID:
            return r.u32()
        if t == T_FLOAT:
            return r.f32()
        if t == T_BOOL:
            return bool(r.u8())
        if t == T_BYTE:
            return r.u8()
        if t in (T_INT64, T_BITFIELD64, T_IID):
            return r.u64()
        if t == T_TIME:
            return r.f64()
        if t == T_VECTOR:
            return (r.f32(), r.f32(), r.f32())
        if t == T_COLOR:
            return r.u32()
        if t == T_POSITION:
            region, block, cell = r.u16(), r.u16(), r.u16()
            return {'region': region, 'block': block, 'cell': cell, 'xyz': (r.f32(), r.f32(), r.f32())}
        if t == T_STRING:
            return r.ascii(r.vle())
        if t == T_BITS:
            n = (r.vle() + 7) // 8
            v = int.from_bytes(r.b[r.pos:r.pos + n], 'little')
            r.pos += n
            return v
        if t == T_STRINGINFO:
            return self._stringinfo(r)
        if t == T_STRUCT:
            return self._set(r)
        if t == T_ARRAY:
            items = []
            for _ in range(r.u32()):
                epid = r.u32()
                items.append(self._value(r, epid))
            return items
        raise ValueError(f'property {self.reg.names.get(pid, hex(pid))} has unhandled type {t}')

    def _stringinfo(self, r: R) -> StringRef:
        kind = r.u8()
        if kind == 0:
            token, table = r.u32(), r.u32()
            ref = StringRef(token, table)
        elif kind == 1:
            ref = StringRef(0, 0, r.utf16(r.vle()))  # literal text; only empty ones seen so far
        else:
            raise ValueError(f'string info kind {kind}')
        tail = r.b[r.pos:r.pos + 3]
        if tail != b'\x00\x01\x00':
            raise ValueError(f'string info tail {tail.hex()}')
        r.pos += 3
        return ref
