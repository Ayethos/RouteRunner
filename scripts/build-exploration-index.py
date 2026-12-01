"""Index verified road segments by grouped ABS SA4 boundaries."""
import argparse
import json
import math
from pathlib import Path

from shapely import contains_xy, prepare
from shapely.geometry import LineString, box, mapping, shape
from shapely.ops import unary_union

GROUPS = [
    ("brisbane", "Brisbane", ("Brisbane Inner City", "Brisbane - East", "Brisbane - North", "Brisbane - South", "Brisbane - West")),
    ("moreton-bay", "Moreton Bay", ("Moreton Bay - North", "Moreton Bay - South")),
    ("gold-coast", "Gold Coast & Hinterland", ("Gold Coast",)),
    ("sunshine-coast", "Sunshine Coast & Hinterland", ("Sunshine Coast",)),
    ("logan", "Logan & Scenic Rim", ("Logan - Beaudesert",)),
    ("ipswich", "Ipswich", ("Ipswich",)),
    ("toowoomba", "Toowoomba Region", ("Toowoomba",)),
    ("wide-bay", "Wide Bay", ("Wide Bay",)),
]


def build_index(boundaries, tiles):
    features = {feature["properties"]["sa4_name_2021"]: shape(feature["geometry"]).buffer(0)
                for feature in boundaries["features"] if feature["geometry"]}
    regions = []
    for key, name, parts in GROUPS:
        geometry = unary_union([features[part] for part in parts])
        label = geometry.representative_point()
        prepare(geometry)
        regions.append((key, name, geometry, label, set()))

    min_lon, min_lat, max_lon, max_lat = unary_union([region[2] for region in regions]).bounds
    seen = set()
    for row in range(math.floor((min_lat + 90) * 20), math.floor((max_lat + 90) * 20) + 1):
        for column in range(math.floor((min_lon + 180) * 20), math.floor((max_lon + 180) * 20) + 1):
            path = tiles / "v1" / str(row) / f"{column}.json"
            if not path.is_file():
                continue
            tile = box(column / 20 - 180, row / 20 - 90, (column + 1) / 20 - 180, (row + 1) / 20 - 90)
            if not any(geometry.intersects(tile) for _, _, geometry, _, _ in regions):
                continue
            for section in json.loads(path.read_text())["sections"]:
                segment_id = section["id"]
                if segment_id in seen:
                    continue
                seen.add(segment_id)
                midpoint = LineString(section["line"]).interpolate(0.5, normalized=True)
                for _, _, geometry, _, members in regions:
                    if contains_xy(geometry, midpoint.x, midpoint.y) or geometry.covers(midpoint):
                        members.add(segment_id)
                        break

    output = [
        {
            "id": key, "name": name, "geometry": mapping(geometry.simplify(0.001, preserve_topology=True)),
            "label": [label.x, label.y], "bounds": geometry.bounds, "roads": sorted(members),
        }
        for key, name, geometry, label, members in regions
    ]
    if any(not region["roads"] for region in output):
        raise ValueError("One or more Exploration regions have no junction data")
    return {
        "version": 1,
        "attribution": "Boundaries adapted from Australian Bureau of Statistics ASGS Edition 3 (2021), CC BY 4.0. Road data © OpenStreetMap contributors, ODbL.",
        "regions": output,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("boundaries", type=Path)
    parser.add_argument("tiles", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    index = build_index(json.loads(args.boundaries.read_text()), args.tiles)
    args.output.write_text(json.dumps(index, separators=(",", ":")))
    for region in index["regions"]:
        print(f'{region["name"]}: {len(region["roads"]):,} junction sections')
