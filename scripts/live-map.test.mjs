import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const code = await readFile(new URL('../mapRiders.js', import.meta.url));
const { ROAD_RANKS, rideRank, cardRank, riderInitials, pinPhotos, markerOffsets } =
  await import('data:text/javascript;base64,' + code.toString('base64'));

test('each rank has one distinct colour, shared by profile, card and map at each XP boundary', () => {
  const colours = ROAD_RANKS.map(r => r.color.toUpperCase());
  assert.equal(new Set(colours).size, 12);
  assert.deepEqual(colours.slice(-3), ['#D58A50', '#C0CAD8', '#FFD34F']);
  const xp = [0, 100, 300, 650, 1150, 1850, 2800, 4100, 5800, 8000, 11000, 15000];
  xp.forEach((threshold, i) => {
    assert.equal(rideRank(threshold).level, i + 1);
    if (i) assert.equal(rideRank(threshold - 1).level, i);
    assert.equal(cardRank({ xp: threshold }).color, cardRank({ rank_level: i + 1 }).color);
  });
  assert.equal(cardRank({ rank_level: 99 }), null);
  assert.equal(rideRank(50000).progress, 1);
});

test('levels 1–9 step from green through yellow to red with readable rings and labels', () => {
  const ramp = ROAD_RANKS.slice(0, 9).map(({ color }) =>
    color.slice(1).match(/../g).map(hex => parseInt(hex, 16)));
  const luminance = rgb => [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const channel = rgb[i] / 255;
    return sum + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  }, 0);
  const card = luminance([32, 32, 36]);
  ramp.forEach(([r, g, b], i) => {
    assert(b < 45 && Math.max(r, g) >= 240);
    assert((luminance([r, g, b]) + 0.05) / (card + 0.05) >= 4.5);
    if (i < 4) assert(g > r && ramp[i + 1][0] > r);
    if (i === 4) assert(r >= 240 && g >= 240);
    if (i > 4) assert(r > g && ramp[i - 1][1] > g);
  });
  assert(ramp[0][0] < 30 && ramp[8][1] < 65);
});

test('map initials come from the display name or an available handle', () => {
  assert.equal(riderInitials({ display_name: '  Matt   A Clark  ', handle: 'squid' }), 'MC');
  assert.equal(riderInitials({ display_name: '  ', handle: '@test_rider' }), 'TR');
  assert.equal(riderInitials({ handle: 'alex' }), 'A');
  assert.equal(riderInitials({ display_name: 'Éva D' }), 'ÉD');
  assert.equal(riderInitials({}), '?');
});

test('photos are session-local, revision checked, and dropped on withdrawal and moderation', () => {
  const cache = pinPhotos();
  const original = { user_id: 'a', avatar_jpeg: 'img', avatar_revision: 'r' };
  const cached = { ...original, avatar_jpeg: null };
  const get = row => cache.resolve([row])[0].avatar_jpeg;
  assert.equal(get(original), 'img');
  assert.deepEqual(cache.versions(), { a: 'r' });
  assert.equal(get(cached), 'img');
  assert.equal(pinPhotos().resolve([cached])[0].avatar_jpeg, null);
  assert.equal(get({ ...cached, user_id: 'b' }), null);
  get(original);
  assert.equal(get({ ...cached, avatar_revision: null }), null);
  assert.deepEqual(cache.versions(), {});
  get(original);
  assert.equal(get({ ...cached, avatar_revision: 'changed' }), null);
  get(original);
  cache.resolve([]);
  assert.equal(get(cached), null);
  get(original);
  cache.clear();
  assert.equal(get(cached), null);
});

test('riders at a meetup keep distinct stable offsets without changing route coordinates', () => {
  const pins = Array.from({ length: 8 }, (_, i) => Object.freeze({ user_id: String(i), lon: 153, lat: -27 }));
  const layout = rows => markerOffsets(rows, 13, (a, b) => Math.abs(a[0] - b[0]) * 100000);
  const offsets = layout(pins);
  assert.equal(new Set(offsets.map(o => [o.x, o.y].join(','))).size, pins.length);
  assert.deepEqual(layout([...pins].reverse()).reverse(), offsets);
  assert.deepEqual(layout([...pins,{ user_id: 'far', lon: 154, lat: -27 }]).at(-1), { x: 0, y: 0, crowded: false });
});
