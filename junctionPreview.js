import { previewRoadBackfill, readRoadNetwork } from './roadSectionBackfill.js';

// A fixed area keeps the request independent of the rider's GPS and saved trails.
const [south, west, north, east] = [-27.43, 152.91, -27.36, 152.99];
const highways = 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link';
const query = `[out:json][timeout:15];way["highway"~"^(${highways})$"](${south},${west},${north},${east});out geom;`;

export async function loadJunctionPreview() {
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

export function previewJunctionTrails(lines, network) {
  const localLines = [];
  for (const line of lines) {
    let run = [];
    for (const point of line) {
      const [lon, lat] = point;
      if (lon >= west && lon <= east && lat >= south && lat <= north) {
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
