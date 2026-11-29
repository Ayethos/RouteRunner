import { previewRoadBackfill, readRoadNetwork } from './roadSectionBackfill.js';

const highways = 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link';
// Round the location to a roughly 2 km grid before requesting public map data.
export function junctionPreviewBounds([lon, lat]) {
  const centerLat = Math.round(lat * 50) / 50;
  const centerLon = Math.round(lon * 50) / 50;
  const radius = 0.035;
  const lonRadius = Math.min(0.2, radius / Math.cos(centerLat * Math.PI / 180));
  const south = Math.max(-90, centerLat - radius);
  const north = Math.min(90, centerLat + radius);
  const west = centerLon - lonRadius;
  const east = centerLon + lonRadius;
  if (west < -180) return [[south, west + 360, north, 180], [south, -180, north, east]];
  if (east > 180) return [[south, west, north, 180], [south, -180, north, east - 360]];
  return [[south, west, north, east]];
}

export async function loadJunctionPreview(bounds) {
  const ways = bounds.map((box) => `way["highway"~"^(${highways})$"](${box.join(',')});`).join('');
  const query = `[out:json][timeout:15];(${ways});out geom;`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(`https://overpass-api.de/api/interpreter?data=${encodeURIComponent(query)}`, {
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('Road download failed');
    const data = await response.json();
    if (data.remark) throw new Error('Road download incomplete');
    const network = readRoadNetwork(data);
    if (!network.ways.length) throw new Error('Road download was empty');
    return network;
  } finally {
    clearTimeout(timeout);
  }
}

export function previewJunctionTrails(lines, network, bounds) {
  const localLines = [];
  for (const line of lines) {
    let run = [];
    for (const point of line) {
      const [lon, lat] = point;
      if (bounds.some(([south, west, north, east]) => lon >= west && lon <= east && lat >= south && lat <= north)) {
        run.push(point);
      } else {
        if (run.length > 1) localLines.push(run);
        run = [];
      }
    }
    if (run.length > 1) localLines.push(run);
  }

  if (!localLines.length) return { hasTrails: false };
  const { sections, unmatchedMeters } = previewRoadBackfill(localLines, network);
  const complete = sections.filter(({ coveredMeters, sectionMeters }) => coveredMeters >= 0.90 * sectionMeters).length;
  return { hasTrails: true, complete, partial: sections.length - complete, unmatchedMeters };
}
