const endpoint = process.env.EXPO_PUBLIC_JUNCTION_TILES_URL?.trim().replace(/\/+$/, '');

export async function loadExplorationRegions() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const response = await fetch(`${endpoint}/exploration/au-v2.json`, { signal: controller.signal });
    if (!response.ok) throw new Error('Exploration index unavailable');
    const data = await response.json();
    if (data.version !== 2 || !Array.isArray(data.regions) || !data.regions.length ||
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

export function countRegionRoads(sortedRoads, unlockedIds) {
  return unlockedIds.reduce((count, id) => {
    let low = 0;
    let high = sortedRoads.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (sortedRoads[middle] < id) low = middle + 1;
      else high = middle;
    }
    return count + Number(sortedRoads[low] === id);
  }, 0);
}
