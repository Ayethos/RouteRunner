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

// Shared by the saved network and the live line drawn before matching finishes.
export const unlockPink = '#FF0A87';
export const privacyStyles = {
  light: {
    fill: { fillColor: '#000000', fillOpacity: 0.24 },
    casing: { lineColor: '#000000', lineOpacity: 0, lineWidth: 0 },
    edge: { lineColor: '#000000', lineOpacity: 0.5, lineWidth: 1.5 },
  },
  dark: {
    fill: { fillColor: '#BEA4FF', fillOpacity: 0.19 },
    casing: { lineColor: '#0C0817', lineOpacity: 0.85, lineWidth: 5 },
    edge: { lineColor: '#E3D7FF', lineOpacity: 0.96, lineWidth: 2.5 },
  },
};
