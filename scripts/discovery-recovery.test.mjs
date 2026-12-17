import test from 'node:test';
import assert from 'node:assert/strict';
import { appendUnique, discoveryWindow, readyBatch, resolveDiscovery } from '../discoveryRecovery.js';
import { indexJunctionTrails, indexRepairTraces, verifyJunctionTile } from '../junctionRollout.js';

const point=(x,y=0)=>[x/111195,y/111195];
const path=(...xs)=>xs.map(x=>point(x));
const samples=path(0,15,30,45,60,75,90).map((point,i)=>({point,seconds:i*3,rideId:23}));
const full=chunk=>[{lines:[chunk.map(s=>s.point)],roads:[]}];

test('overlap retains three points and never flushes context alone',()=>{
  const {tail,batch}=discoveryWindow(samples,true);
  assert.equal(tail.length,3);
  assert.equal(batch.id,'23:0:18');
  assert.equal(discoveryWindow(tail,true).batch,undefined);
  assert.equal(discoveryWindow([...tail,{...samples[0],seconds:20}],false).batch.id,'23:12:20');
  assert.deepEqual(discoveryWindow(tail,false).tail,[]);
});
test('offline failures keep attempts intact and delayed batches yield to fresh work',async()=>{
  const batch={samples};
  await assert.rejects(resolveDiscovery(batch,async()=>{throw Error('offline')}),/offline/);
  assert.equal(batch.tries,undefined);
  const {retry}=await resolveDiscovery(batch,async()=>[],()=>10);
  assert.equal(retry.retryAt,6010);
  assert.equal(readyBatch([retry,batch],500),batch);
  assert.equal(readyBatch([retry],6010),retry);
});
test('empty and incomplete responses retry then split at a shared midpoint',async()=>{
  const first=await resolveDiscovery({samples},()=>[]);
  const next=await resolveDiscovery(JSON.parse(JSON.stringify(first.retry)),()=>full(samples.slice(0,3)));
  const {matched,rejected}=await resolveDiscovery(next.retry,full);
  assert.equal(matched.length,2);
  assert.equal(matched[0].lines[0].at(-1),matched[1].lines[0][0]);
  assert.equal(rejected,false);
});
test('unrecoverable responses preserve strongest partial and mark incomplete',async()=>{
  const partial=full(samples.slice(0,3));
  const result=await resolveDiscovery({samples,tries:2,best:partial},()=>{throw Object.assign(Error(),{permanentBatchFailure:true})});
  assert.equal(result.rejected,true);
  assert.deepEqual(result.matched,partial);
});
const owner='mine';
const ride={line:samples.map(s=>s.point),owner,unlockCount:0};
const lines=[path(0,25),path(55,90)];
const section={id:'junction-v1:main',line:path(0,90)};
const check=(rides=[ride],roads=lines,sections=[section])=>verifyJunctionTile(
  indexJunctionTrails(roads),{version:1,sections},indexRepairTraces(rides,owner));
test('verified gap repairs mapped road, counts once, and leaves source unchanged',()=>{
  for(const line of [ride.line,[...ride.line].reverse()]) {
    const {repairs,ids}=check([{...ride,line}]);
    assert.deepEqual(ids,[section.id]);
    assert.equal(repairs.length,1);
    const fixed=appendUnique(lines,repairs);
    assert.equal(appendUnique(fixed,[[...repairs[0]].reverse()]),fixed);
    assert.deepEqual(check([ride],fixed).repairs,[]);
    assert.equal(lines.length,2);
  }
});
test('repair follows the bend in the road',()=>{
  const bend=point(40,3);
  const {repairs}=check([ride],lines,[{...section,line:[point(0),point(25),bend,point(55),point(90)]}]);
  assert.deepEqual(repairs[0].slice(1,-1),[point(25),bend,point(55)]);
});
test('no cross-account, pending, opted-out, discontinuous or split-ride evidence',()=>{
  for(const change of [{owner:'another'},{owner:null},{unlockCount:null},{discoveryPending:true},
    {line:path(0,15,75,90)},{discoveryBreaks:[3]},{line:path(0,15,30,15,0)}])
    assert.deepEqual(check([{...ride,...change}]).repairs,[]);
  assert.deepEqual(check([{...ride,line:path(0,15,30,45)},{...ride,line:path(45,60,75,90)}]).repairs,[]);
});
test('long, ambiguous and cross-junction gaps stay open',()=>{
  assert.deepEqual(check([ride],[path(0,8),path(82,90)]).repairs,[]);
  assert.deepEqual(check([ride],lines,[section,{id:'junction-v1:other',line:[point(0,2),point(90,2)]}]).repairs,[]);
  assert.deepEqual(check([ride],lines,[{...section,line:path(0,40)},{id:'junction-v1:other',line:path(40,90)}]).repairs,[]);
});
