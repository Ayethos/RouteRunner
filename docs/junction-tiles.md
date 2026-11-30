# Junction road tiles

Build a regional validation dataset with Node 20 or later:

```sh
node scripts/build-junction-tiles.mjs roads.json output-dir south,west,north,east
```

The input uses the Overpass JSON `out geom` schema (OSM way node IDs, highway
tags and geometry in node order). Provide a connected graph with a buffer
outside the publish bounds and complete incident roads at its junctions.
The generator excludes sections that touch or cross those bounds. Do not
generate production tile files independently from overlapping regional extracts.
One graph must assign segment IDs before the network is partitioned. The
in-memory generator is intended for regional validation.

Serve the generated directory over HTTPS, keeping the `v1/row/column.json`
paths. Use `EXPO_PUBLIC_JUNCTION_TILES_URL` in the Codemagic build environment
to point the app at the directory above `v1`. Serve missing tiles with a 404.
Keep each published dataset at a versioned URL so clients see consistent tiles.
The data is derived from OpenStreetMap. Publish the required attribution and
license information with the dataset (https://www.openstreetmap.org/copyright).

With road discovery enabled, the app verifies saved and new matched trails
automatically while open. A failed tile request is retried; tiles are requested
at most once per 30-second processing interval. The app sends a tile area to
the configured host and matches trails locally. It adds verified junction IDs
to the same persisted unlock records used by cloud backup and restore.
The existing white trails and legacy road IDs are retained. Explore shows the
verified junction count separately. Clearing the URL in a later build disables
automatic matching while preserving previously saved data.

## Australia-first TestFlight dataset

Generate from a single [Geofabrik Australia PBF extract](https://download.geofabrik.de/australia-oceania/australia/)
so junctions on state borders share a graph.

```sh
python -m pip install osmium==4.3.2
python scripts/build-junction-pbf.py australia.osm.pbf australia-tiles
```

The **Build Australia junction tiles** GitHub workflow also produces an
artifact containing the tiles. This workflow uses Linux and does not consume
Codemagic minutes. Use an HTTPS object host for distribution. Set
`EXPO_PUBLIC_JUNCTION_TILES_URL` in Codemagic after verifying the hosted tiles.
Outside the published coverage, RouteRunner retains its existing discovery
behavior and preserves saved white trails.
