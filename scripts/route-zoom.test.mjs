import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('../routeRendering.js', import.meta.url));
const { routeShape, routeTiles, routeZoomBand } = await import('data:text/javascript;base64,' + source.toString('base64'));

test('deep zoom and zoom-out refresh native route data without changing any legs', () => {
  const lines = [[[153,-27],[153.01,-27]], [[153.01,-27],[153,-27.01],[153,-27]]];
  const original = structuredClone(lines);
  let band = 0;
  let previous;
  for (const zoom of [13,18.1,19,20,21,22,19,15,20,12]) {
    band = routeZoomBand(zoom, band);
    const shape = routeShape(lines, band);
    assert.deepEqual(shape.features.map(f => f.geometry.coordinates), original);
    assert.notEqual(JSON.stringify(shape), previous);
    previous = JSON.stringify(shape);
  }
  assert.equal(band, 0);
  assert.ok(routeTiles.maxZoomLevel >= 20);
  assert.deepEqual(lines, original);
});

test('panning, fractional zoom jitter, and missing zoom events keep the same source data', () => {
  assert.equal(routeZoomBand(17.9, 18), 18);
  assert.equal(routeZoomBand(17.9, 0), 0);
  assert.equal(routeZoomBand(19.8, 19), 19);
  assert.equal(routeZoomBand(undefined, 20), 20);
  assert.equal(routeZoomBand(15, 20), 0);
  assert.deepEqual(routeShape([[], [[1,2]]], 20).features, []);
});
