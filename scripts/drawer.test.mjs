import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

async function load(name) {
  const source = await readFile(new URL('../' + name + '.js', import.meta.url));
  return import('data:text/javascript;base64,' + source.toString('base64'));
}
const { sections, nextRide, unreadTotal, awardKeys } = await load('drawerData');
const { summary, awards } = await load('riderStats');
const now = Date.parse('2026-12-17T12:00:00Z');
test('live rides take priority over the closest upcoming departure', () => {
  const rooms = {
    later: { departure: '2026-12-18T00:00:00Z' },
    earlier: { departure: '2026-12-17T23:00:00+10:00' },
  };
  assert.equal(nextRide(rooms, now)[0], 'earlier');
  assert.equal(
    nextRide({ ...rooms, riding: { live: true, started: '2026-12-17T11:00:00Z' } }, now)[0],
    'riding',
  );
});
test('no shortcut for archived, past, invalid or already started inactive plans', () => {
  const departure = '2026-12-18T00:00:00Z';
  assert.equal(
    nextRide(
      {
        old: { archived: true, live: true },
        past: { departure: '2026-12-15' },
        bad: { departure: null },
        finished: { started: true, departure },
        hidden: { archived: true, departure },
      },
      now,
    ),
    undefined,
  );
  assert.equal(nextRide(null, now), undefined);
});
test('unread totals count only valid pending messages', () => {
  assert.equal(unreadTotal({ a: 0, b: 4, c: 3, d: -1, e: null }), 7);
  assert.equal(unreadTotal(null), 0);
});
test('achievement badge uses earned dashboard awards for the current rider', () => {
  const stats = summary(
    [
      { startedAt: now, owner: 'me', meters: 400 },
      { startedAt: now - 1, owner: 'other', meters: 120000 },
    ],
    'me',
    false,
  );
  assert.deepEqual(awardKeys(awards(stats, 100)), ['First ignition', 'Road scout']);
});
test('all destinations appear once in the drawer', () => {
  assert.deepEqual(
    sections.flatMap(([, rows]) => rows.map(([key]) => key)),
    ['explore', 'routes', 'rides', 'friends', 'groups', 'garage', 'awards', 'privacy', 'settings', 'account'],
  );
});
