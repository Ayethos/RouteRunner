import { previewRoadBackfill } from './roadSectionBackfill.js';
import { JUNCTION_ID_PREFIX, junctionTileKeys } from './junctionTiles.js';

const endpoint = process.env.EXPO_PUBLIC_JUNCTION_TILES_URL?.trim().replace(/\/+$/, '');
export const junctionTilesEnabled = /^https:\/\/.+/.test(endpoint ?? '');

export function indexJunctionTrails(lines) {
  const tiles = new Map();
  for (const line of lines) {
    for (const key of junctionTileKeys(line)) {
      if (!tiles.has(key)) tiles.set(key, []);
      tiles.get(key).push(line);
    }
  }
  return tiles;
}

export function matchJunctionTile(trailsByTile, tile) {
  if (tile.version !== 1 || !Array.isArray(tile.sections)) throw new Error('Invalid junction tile');
  const coordinates = new Map();
  const lines = new Set();
  const sections = tile.sections.map(({ id, line }) => {
    if (typeof id !== 'string' || !id.startsWith(JUNCTION_ID_PREFIX) || !Array.isArray(line) || line.length < 2) {
      throw new Error('Invalid junction section');
    }
    const nodes = line.map((point, index) => {
      if (!Array.isArray(point) || !Number.isFinite(point[0]) || Math.abs(point[0]) > 180 ||
          !Number.isFinite(point[1]) || Math.abs(point[1]) > 90) throw new Error('Invalid junction coordinate');
      const node = `${id}/${index}`;
      coordinates.set(node, point);
      return node;
    });
    for (const key of junctionTileKeys(line, 0.0005)) {
      for (const trail of trailsByTile.get(key) ?? []) lines.add(trail);
    }
    return { id, nodes };
  });
  if (!sections.length) return [];
  const coverage = previewRoadBackfill(lines, { coordinates, sections });
  return coverage.sections.filter(({ coveredMeters, sectionMeters }) =>
    sectionMeters > 0 && coveredMeters >= sectionMeters * 0.90
  ).map(({ id }) => id);
}

export async function loadJunctionTile(key) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`${endpoint}/v1/${key}.json`, { signal: controller.signal });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Could not download junction tile');
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}
