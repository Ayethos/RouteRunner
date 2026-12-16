const fc = (lines) => ({
  type: 'FeatureCollection',
  features: lines
    .filter((l) => l.length > 1)
    .map((l) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: l } })),
});
// Keep route tiles detailed at street zoom. Changing the feature property
// resubmits the GeoJSON across the native bridge when entering/leaving deep
// zoom without remounting the map, changing the camera or requesting a route.
const routeTiles = { maxZoomLevel: 20, buffer: 256, tolerance: 0.125 };
function routeZoomBand(zoom, previous) {
  if (!Number.isFinite(zoom)) return previous;
  if (zoom < 17.75) return 0;
  if (zoom < 18) return previous ? 18 : 0;
  return Math.min(22, Math.floor(zoom));
}
function routeShape(lines, band) {
  const shape = fc(lines);
  for (const feature of shape.features) feature.properties.zoomBand = band;
  return shape;
}

export { fc, routeShape, routeTiles, routeZoomBand };
