import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

async function load(name) {
  const source = await readFile(new URL('../' + name + '.js', import.meta.url));
  return import('data:text/javascript;base64,' + source.toString('base64'));
}
const { publicLines, protectedPlan, hidden, validZones } = await load('privacyGeometry');
const { pausedDuration, readBatches } = await load('rideRecovery');
const z = [{kind:'Home', radius:100, point:[0,0]}];
const line = [-.004,-.002,0,.002,.004].map(x=>[x,0]);
test('zone validation, GPS uncertainty, unavailable storage',()=>{
  assert.ok(validZones(z));
  assert.ok(!validZones([{...z[0],point:[0,91]}]));
  assert.ok(hidden(null,[150,-27]));
  assert.ok(hidden(z,[0,.0012],[0,.0012],30));
  assert.ok(!hidden(z,[0,.0012]));
  assert.deepEqual(publicLines(null,[line]),[]);
});
test('shared images leave gaps, personal track is unchanged',()=>{
  assert.deepEqual(publicLines(z,[line]),[line.slice(0,2),line.slice(3)]);
  assert.deepEqual(publicLines(z,[line.slice(1,4)]),[]);
  assert.equal(line.length,5);
  assert.deepEqual(publicLines([],[line]),[line]);
});
test('planned routes, stops and meetup are checked even between sparse points',()=>{
  assert.ok(protectedPlan(z,{lines:[[line[1],line[3]]]}));
  assert.ok(protectedPlan(z,{waypoints:[[0,0]]}));
  assert.ok(protectedPlan(z,null,{point:[0,0]}));
  assert.ok(!protectedPlan(z,{lines:[line.slice(0,2)]}));
  assert.ok(hidden([{...z[0],point:[180,0]}],[179.99,0],[-179.99,0]));
  assert.ok(!hidden(z,[179.99,0],[-179.99,0]));
});
test('repeat recovery excludes only interrupted time',()=>{
  assert.equal(pausedDuration({startedAt:100},200,500),300);
  assert.equal(pausedDuration({startedAt:100,resumedAt:500,pausedMs:300},200,600),400);
  assert.equal(pausedDuration({startedAt:100,resumedAt:500,pausedMs:300},550,600),350);
});
test('journal batches sorted, previously read batches skipped, bad samples isolated',()=>{
  const point = timestamp => ({timestamp,coords:{longitude:153,latitude:-27}});
  const entries = [['one',JSON.stringify([point(2),point(1),{}])],['two','{'],['old',JSON.stringify([point(0)])]];
  const result = readBatches(entries,new Set(['old']));
  assert.deepEqual(result.locations,[point(1),point(2)]);
  assert.equal(result.partial,true);
  assert.deepEqual(result.keys,['one','two']);
});
