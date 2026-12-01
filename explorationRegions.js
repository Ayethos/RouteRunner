const endpoint = process.env.EXPO_PUBLIC_JUNCTION_TILES_URL?.trim().replace(/\/+$/, '');

export async function loadExplorationRegions() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(`${endpoint}/exploration/seq-v1.json`, { signal: controller.signal });
    if (!response.ok) throw new Error('Exploration index unavailable');
    const data = await response.json();
    if (data.version !== 1 || !Array.isArray(data.regions) || !data.regions.length ||
        data.regions.some(({ roads }) => !Array.isArray(roads) || !roads.length)) {
      throw new Error('Invalid Exploration index');
    }
    return data.regions;
  } finally {
    clearTimeout(timer);
  }
}

function inRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

export function pointsInRegion(lines, { bounds: [west, south, east, north], geometry }) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return lines.flatMap((line) => line.filter((point) => {
    const [lon, lat] = point;
    return lon >= west && lon <= east && lat >= south && lat <= north &&
      polygons.some(([outer, ...holes]) => inRing(point, outer) && !holes.some((hole) => inRing(point, hole)));
  }));
}
