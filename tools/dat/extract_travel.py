"""Extracts stable masters and their travel routes from a local LOTRO install into server/seed/travel.json.

Only reads the game files. Usage:
    python extract_travel.py ["C:/Program Files (x86)/StandingStoneGames/The Lord of the Rings Online"]

How the data hangs together (see FORMAT.md):
    NPC (0x79 record)      TravelWebWC -> travel web
    travel web             TravelHomeLocation -> location the stable is at
                           TravelDestinationRecordArray -> [{TravelDestinationRoute, TravelDestinationCost, ...}]
    route                  Name, TravelRoute_Destination -> location
    location               TravelDisplayName, TravelDestinationIsSwiftTravel, TravelDestinationAllowPaperItems
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import sys

from datfile import DatFile
from props import PropertyDecoder, Registry
from strings import Strings

GAME = sys.argv[1] if len(sys.argv) > 1 else r'C:\Program Files (x86)\StandingStoneGames\The Lord of the Rings Online'
OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'server', 'seed', 'travel.json')

WANT = {'TravelWebWC', 'TravelDestinationRecordArray', 'TravelDisplayName', 'TravelRoute_Destination'}


def clean(s: str | None) -> str | None:
    """Drops the grammar tags LOTRO puts on names ("Stable-master[m]") and stray whitespace."""
    if not s:
        return None
    s = re.sub(r'\[[a-z]+\]', '', s).strip()
    return s or None


def kind_of(name: str | None, title: str | None) -> str:
    t = f'{name or ""} {title or ""}'.lower()
    if 'stable' in t:
        return 'stable-master'
    if 'dock' in t or 'harbour' in t or 'boat' in t:
        return 'dock-master'
    return 'other'


def main():
    as_did = lambda x: (x & 0x00FFFFFF) | 0x70000000   # the id players and tools use (0x70...)
    as_rec = lambda x: (x & 0x00FFFFFF) | 0x79000000   # the property record that holds it

    with DatFile(os.path.join(GAME, 'client_gamelogic.dat')) as gl:
        reg = Registry.load(gl.data(next(e for e in gl.entries() if e.file_id == 0x34000000)))
        dec = PropertyDecoder(reg)
        recs: dict[int, dict] = {}
        failed = 0
        for e in gl.entries():
            if e.type != 0x79:
                continue
            try:
                fid, p = dec.record(gl.data(e))
            except Exception:
                failed += 1
                continue
            if WANT & p.keys():
                recs[fid] = p
    st = Strings(os.path.join(GAME, 'client_local_English.dat'))
    text = lambda ref: clean(st.get(ref))

    locations: dict[int, dict] = {}

    def location(did: int) -> int | None:
        p = recs.get(as_rec(did))
        if not p or 'TravelDisplayName' not in p:
            return None
        lid = as_did(did)
        if lid not in locations:
            locations[lid] = {
                'id': lid,
                'name': text(p['TravelDisplayName']),
                'swift': bool(p.get('TravelDestinationIsSwiftTravel', False)),
                'allowPaperItems': bool(p.get('TravelDestinationAllowPaperItems', False)),
            }
        return lid

    masters, routes, seen = [], [], set()
    for fid, p in sorted(recs.items()):
        if 'TravelWebWC' not in p:
            continue
        web = recs.get(as_rec(p['TravelWebWC']))
        if not web:
            continue
        home = location(web['TravelHomeLocation']) if 'TravelHomeLocation' in web else None
        name, title = text(p.get('Name')), text(p.get('OccupationTitle'))
        masters.append({
            'id': as_did(fid),
            'name': name,
            'title': title,
            'kind': kind_of(name, title),
            'locationId': home,
            'webId': as_did(p['TravelWebWC']),
            'mustBeDiscovered': bool(p.get('Travel_Stablemaster_MustBeDiscovered', False)),
        })
        web_id = as_did(p['TravelWebWC'])
        if web_id in seen:
            continue
        seen.add(web_id)
        for d in web.get('TravelDestinationRecordArray', []):
            if not isinstance(d, dict) or 'TravelDestinationRoute' not in d:
                continue
            route = recs.get(as_rec(d['TravelDestinationRoute']))
            to = location(route['TravelRoute_Destination']) if route and 'TravelRoute_Destination' in route else None
            routes.append({
                'webId': web_id,
                'fromId': home,
                'toId': to,
                'routeId': as_did(d['TravelDestinationRoute']),
                'name': text(route.get('Name')) if route else None,
                'cost': d.get('TravelDestinationCost'),
                'minLevel': d.get('TravelDestinationMinLevel'),
            })

    out = {
        'source': 'LOTRO client data (client_gamelogic.dat, client_local_English.dat)',
        'extractedAt': dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'),
        # When the game last updated its data file: a stand-in for the game version.
        'gameDataDate': dt.datetime.fromtimestamp(os.path.getmtime(os.path.join(GAME, 'client_gamelogic.dat')), dt.timezone.utc).date().isoformat(),
        'locations': sorted(locations.values(), key=lambda x: (x['name'] or '', x['id'])),
        'masters': masters,
        'routes': routes,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(f'{len(masters)} travel NPCs, {len(locations)} locations, {len(routes)} routes -> {os.path.normpath(OUT)}'
          f' ({failed} unreadable records skipped)')


if __name__ == '__main__':
    main()
