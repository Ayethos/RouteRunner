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
  return verifyJunctionTile(trailsByTile, tile).ids;
}

// Split at corrupt points or long jumps before indexing. No trace is submitted
// to a service or used to choose additional downloads.
export function indexRepairTraces(rides, owner) {
  const tiles = new Map();
  for (const ride of rides) {
    if (!owner || ride.owner !== owner || ride.unlockCount == null || ride.discoveryPending || !Array.isArray(ride.line)) continue;
    let previous, active=new Map();
    const breaks = new Set(ride.discoveryBreaks ?? []);
    for (const [index,point] of ride.line.entries()) {
      if (breaks.has(index)) { previous=null; active.clear(); }
      if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
        previous=null;
        active.clear();
        continue;
      }
      const next=new Map();
      if (previous && Math.abs(previous[0]-point[0])<0.002 && Math.abs(previous[1]-point[1])<0.002) {
        for (const key of junctionTileKeys([previous,point],0.0005)) {
          let trace=active.get(key);
          if (!trace) {
            trace=[previous];
            if (!tiles.has(key)) tiles.set(key,[]);
            tiles.get(key).push(trace);
          }
          trace.push(point);
          next.set(key,trace);
        }
      }
      previous=point;
      active=next;
    }
  }
  return tiles;
}

export function verifyJunctionTile(trailsByTile, tile, tracesByTile) {
  const traces = new Set(), repairs = [];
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
      for (const trace of tracesByTile?.get(key) ?? []) traces.add(trace);
      for (const trail of trailsByTile.get(key) ?? []) lines.add(trail);
    }
    return { id, nodes };
  });
  if (!sections.length) return {ids:[],repairs};
  const coverage = previewRoadBackfill(lines, { coordinates, sections }, traces.size ? {traces,repairs} : null);
  const ids = coverage.sections.filter(({ coveredMeters, sectionMeters }) =>
    sectionMeters > 0 && coveredMeters >= sectionMeters * 0.90
  ).map(({ id }) => id);
  return {ids,repairs};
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
