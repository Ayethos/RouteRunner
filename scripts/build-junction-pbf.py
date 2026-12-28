"""Generate RouteRunner junction tiles from a complete regional OSM PBF."""
import argparse
from array import array
from collections import OrderedDict
import json
import math
from pathlib import Path
import tempfile

import osmium

HIGHWAYS = {
    'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified',
    'residential', 'living_street', 'motorway_link', 'trunk_link',
    'primary_link', 'secondary_link', 'tertiary_link',
}


class RoadGraph:
    def __init__(self):
        self.index = {}
        self.ids = array('Q')
        self.longitude = array('i')
        self.latitude = array('i')
        self.first = array('i')
        self.second = array('i')
        self.extra = {}
        self.ends = array('I')

    def node(self, node):
        index = self.index.get(node.ref)
        if index is not None:
            return index
        index = len(self.ids)
        self.index[node.ref] = index
        self.ids.append(node.ref)
        self.longitude.append(node.location.x)
        self.latitude.append(node.location.y)
        self.first.append(-1)
        self.second.append(-1)
        return index

    def edges(self, node):
        if self.first[node] != -1:
            yield self.first[node]
        if self.second[node] != -1:
            yield self.second[node]
        yield from self.extra.get(node, ())

    def add_edge(self, start, end):
        if start == end:
            return
        if any(self.ends[edge] == end for edge in self.edges(start)):
            return
        for source, destination in ((start, end), (end, start)):
            edge = len(self.ends)
            self.ends.append(destination)
            if self.first[source] == -1:
                self.first[source] = edge
            elif self.second[source] == -1:
                self.second[source] = edge
            else:
                self.extra.setdefault(source, []).append(edge)

    def read(self, filename):
        ways = osmium.FileProcessor(filename, osmium.osm.NODE | osmium.osm.WAY).with_locations('sparse_file_array').with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
        for way in ways:
            tags = way.tags
            access = tags.get('motor_vehicle') or tags.get('vehicle') or tags.get('access')
            if tags.get('highway') not in HIGHWAYS or access in ('private', 'no'):
                continue
            if len(way.nodes) < 2 or not all(node.location.valid() for node in way.nodes):
                continue
            previous = self.node(way.nodes[0])
            for offset in range(1, len(way.nodes)):
                current = self.node(way.nodes[offset])
                self.add_edge(previous, current)
                previous = current
        self.index.clear()

    def sections(self):
        visited = bytearray(len(self.ends) // 2)

        def follow(start, edge):
            nodes = [start]
            while not visited[edge // 2]:
                visited[edge // 2] = 1
                node = self.ends[edge]
                nodes.append(node)
                if self.second[node] == -1 or node in self.extra:
                    break
                reverse = edge ^ 1
                edge = self.second[node] if self.first[node] == reverse else self.first[node]
            ids = [str(self.ids[node]) for node in nodes]
            if ids[0] > ids[-1] or (ids[0] == ids[-1] and ids[1] > ids[-2]):
                nodes.reverse()
                ids.reverse()
            section_id = f'junction-v1:{ids[0]}:{ids[-1]}:{ids[1] if len(ids) > 2 else "-"}'
            return section_id, [[self.longitude[node] / 1e7, self.latitude[node] / 1e7] for node in nodes]

        for node, second in enumerate(self.second):
            if second == -1 or node in self.extra:
                for edge in self.edges(node):
                    if not visited[edge // 2]:
                        yield follow(node, edge)
        # The remaining components are isolated rings. Use a deterministic start.
        ring_nodes = (node for node, first in enumerate(self.first)
                      if first != -1 and not visited[first // 2])
        for node in sorted(ring_nodes, key=lambda node: str(self.ids[node])):
            for edge in self.edges(node):
                if not visited[edge // 2]:
                    yield follow(node, edge)


def tile_keys(line):
    halo = 0.0005
    keys = set()
    for (lon, lat), (next_lon, next_lat) in zip(line, line[1:]):
        next_lon = lon + (next_lon - lon + 540) % 360 - 180
        west = math.floor((min(lon, next_lon) - halo + 180) * 20)
        east = math.floor((max(lon, next_lon) + halo + 180) * 20)
        south = max(0, math.floor((min(lat, next_lat) - halo + 90) * 20))
        north = min(3599, math.floor((max(lat, next_lat) + halo + 90) * 20))
        keys.update((row, column % 7200) for row in range(south, north + 1)
                    for column in range(west, east + 1))
    return keys


def write_tiles(graph, output):
    output.mkdir(parents=True, exist_ok=False)
    count = 0
    with tempfile.TemporaryDirectory(dir=output) as temporary:
        files = OrderedDict()
        try:
            for section_id, line in graph.sections():
                payload = json.dumps({'id': section_id, 'line': line}, separators=(',', ':'))
                for row, column in tile_keys(line):
                    key = f'{row}-{column}'
                    handle = files.pop(key, None)
                    if handle is None:
                        if len(files) >= 256:
                            files.popitem(last=False)[1].close()
                        handle = (Path(temporary) / key).open('a', encoding='utf-8')
                    files[key] = handle
                    handle.write(payload + '\n')
                count += 1
        finally:
            for handle in files.values():
                handle.close()
        for tile in Path(temporary).iterdir():
            row, column = tile.name.split('-')
            directory = output / 'v1' / row
            directory.mkdir(parents=True, exist_ok=True)
            with (directory / f'{column}.json').open('w', encoding='utf-8') as target, tile.open() as source:
                target.write('{"version":1,"attribution":"© OpenStreetMap contributors (https://www.openstreetmap.org/copyright)","sections":[')
                separator = ''
                for section in source:
                    target.write(separator + section.rstrip('\n'))
                    separator = ','
                target.write(']}\n')
    # Ship the exact tile inventory alongside each newly generated extract.
    rows = {row.name: sorted(int(tile.stem) for tile in row.glob('*.json'))
            for row in (output / 'v1').iterdir() if row.is_dir()}
    (output / 'coverage-v1.json').write_text(json.dumps({
        'version': 1, 'tileVersion': 1, 'cellsPerDegree': 20, 'rows': rows
    }, separators=(',', ':')), encoding='utf-8')
    print(f'Wrote {count:,} junction sections to {output}', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pbf')
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    graph = RoadGraph()
    graph.read(args.pbf)
    print(f'Read {len(graph.ids):,} road nodes and {len(graph.ends) // 2:,} edges', flush=True)
    write_tiles(graph, args.output)
