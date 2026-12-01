"""Index verified road segments by grouped ABS SA4 boundaries."""
import argparse
import json
from pathlib import Path

from shapely import STRtree, intersects_xy, prepare
from shapely.geometry import LineString, mapping, shape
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
    features = {}
    for feature in boundaries["features"]:
        name = feature["properties"]["sa4_name_2021"]
        if not feature["geometry"] or name.startswith(("Migratory", "No usual address", "Outside Australia")):
            continue
        geometry = shape(feature["geometry"]).buffer(0)
        if not geometry.is_empty:
            features[name] = geometry
    if len(features) < 80:
        raise ValueError("Expected nationwide ABS boundaries")

    groups = list(GROUPS)
    grouped = {part for _, _, parts in groups for part in parts}
    for name in sorted(features.keys() - grouped):
        key = "-".join(name.lower().replace("&", "and").split())
        groups.append((key, name, (name,)))

    regions = []
    for key, name, parts in groups:
        geometry = unary_union([features[part] for part in parts])
        prepare(geometry)
        regions.append((key, name, geometry, geometry.representative_point(), set()))

    tree = STRtree([region[2] for region in regions])
    seen = set()
    for path in (tiles / "v1").glob("*/*.json"):
        for section in json.loads(path.read_bytes())["sections"]:
            segment_id = section["id"]
            if segment_id in seen:
                continue
            seen.add(segment_id)
            midpoint = LineString(section["line"]).interpolate(0.5, normalized=True)
            for index in sorted(tree.query(midpoint)):
                if intersects_xy(regions[index][2], midpoint.x, midpoint.y):
                    regions[index][4].add(segment_id.removeprefix("junction-v1:"))
                    break

    output = [
        {
            "id": key, "name": name, "geometry": mapping(geometry.simplify(0.003, preserve_topology=True)),
            "label": [label.x, label.y], "bounds": geometry.bounds, "roads": sorted(members),
        }
        for key, name, geometry, label, members in regions if members
    ]
    if len(output) < 70:
        raise ValueError("Expected nationwide junction coverage")
    return {
        "version": 2,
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
