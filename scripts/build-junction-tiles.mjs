import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildRoadSections } from '../roadSections.js';
import { readRoadNetwork } from '../roadSectionBackfill.js';
import { junctionTileKeys } from '../junctionTiles.js';

const [source, target, area] = process.argv.slice(2);
if (!source || !target || !area) {
  throw new Error('Usage: node scripts/build-junction-tiles.mjs roads.json output-dir south,west,north,east');
}
const [south, west, north, east] = area.split(',').map(Number);
if (![south, west, north, east].every(Number.isFinite) || south < -90 || north > 90 ||
    west < -180 || east > 180 || south >= north || west === east) throw new Error('Invalid publish bounds');

// Input is one connected extract with a buffer beyond the publish bounds.
// Assign IDs before partitioning so every tile copies the same complete section.
const { ways, coordinates } = readRoadNetwork(JSON.parse(await readFile(source, 'utf8')));
const tiles = new Map();
let count = 0;
for (const { id, nodes } of buildRoadSections(ways)) {
  const line = nodes.map((node) => coordinates.get(node));
  if (!line.every(([lon, lat]) => lat > south && lat < north &&
    (west < east ? lon > west && lon < east : lon > west || lon < east))) continue;
  for (const key of junctionTileKeys(line, 0.0005)) {
    if (!tiles.has(key)) tiles.set(key, []);
    tiles.get(key).push({ id, line });
  }
  count += 1;
}
if (!count) throw new Error('No complete junction sections inside the publish bounds');
for (const [key, sections] of tiles) {
  await mkdir(join(target, 'v1', key.split('/')[0]), { recursive: true });
  sections.sort((first, second) => first.id.localeCompare(second.id));
  await writeFile(join(target, 'v1', `${key}.json`), JSON.stringify({
    version: 1,
    attribution: '© OpenStreetMap contributors (https://www.openstreetmap.org/copyright)',
    sections,
  }));
}
console.log(`Wrote ${count} sections across ${tiles.size} tiles`);
