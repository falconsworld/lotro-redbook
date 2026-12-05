"""Looks up localized strings (StringRef) in client_local_<language>.dat. Read only."""
from __future__ import annotations

from datfile import DatFile
from props import StringRef
from text import parse_table


class Strings:
    def __init__(self, path: str):
        self.dat = DatFile(path)
        self.index = {e.file_id: e for e in self.dat.entries() if e.type == 0x25}
        self.cache: dict[int, dict[int, str]] = {}

    def table(self, table_id: int) -> dict[int, str]:
        if table_id not in self.cache:
            e = self.index.get(table_id)
            self.cache[table_id] = {f.id: f.text for f in parse_table(self.dat.data(e))[1]} if e else {}
        return self.cache[table_id]

    def get(self, ref) -> str | None:
        if not isinstance(ref, StringRef):
            return None
        if ref.literal is not None:
            return ref.literal or None
        return self.table(ref.table).get(ref.token)
