export const JUNCTION_ID_PREFIX = 'junction-v1:';
const CELLS_PER_DEGREE = 20;
const LONGITUDE_CELLS = 360 * CELLS_PER_DEGREE;
const LATITUDE_CELLS = 180 * CELLS_PER_DEGREE;

function tileColumn(lon) {
  return Math.floor((lon + 180) * CELLS_PER_DEGREE);
}

function tileRow(lat) {
  return Math.min(LATITUDE_CELLS - 1, Math.max(0, Math.floor((lat + 90) * CELLS_PER_DEGREE)));
}

// Include each cell in the edge's bounding box. A small halo lets a snapped
// line and a nearby OSM edge match even when they fall on opposite sides.
export function junctionTileKeys(line, halo = 0) {
  const keys = new Set();
  for (let index = 1; index < line.length; index += 1) {
    const [lon, lat] = line[index - 1] ?? [];
    const [nextLon, nextLat] = line[index] ?? [];
    if (![lon, lat, nextLon, nextLat].every(Number.isFinite) || Math.abs(lon) > 180 ||
        Math.abs(nextLon) > 180 || Math.abs(lat) > 90 || Math.abs(nextLat) > 90) continue;
    const endLon = lon + (((nextLon - lon + 540) % 360) - 180);
    const west = tileColumn(Math.min(lon, endLon) - halo);
    const east = tileColumn(Math.max(lon, endLon) + halo);
    const south = tileRow(Math.min(lat, nextLat) - halo);
    const north = tileRow(Math.max(lat, nextLat) + halo);
    for (let row = south; row <= north; row += 1) {
      for (let column = west; column <= east; column += 1) {
        keys.add(`${row}/${((column % LONGITUDE_CELLS) + LONGITUDE_CELLS) % LONGITUDE_CELLS}`);
      }
    }
  }
  return keys;
}
