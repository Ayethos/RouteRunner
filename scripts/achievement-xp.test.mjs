import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
const src=await readFile(new URL('../riderStats.js',import.meta.url));
const {roadXP,summary,progression,rideRewards,awardDates}=await import('data:text/javascript;base64,'+src.toString('base64'));
const stats=rides=>summary(rides,'mine',false);
const first={owner:'mine',startedAt:1000,meters:4000,seconds:500,unlockCount:50};
test('backfill uses section counts once with half points carried between rides',()=>{
  assert.deepEqual([0,1,2,3,4,101,1000].map(roadXP),[0,1,3,4,6,151,1500]);
  const old=progression(stats([]),1000);
  assert.equal(old.roads,1000);
  assert.equal(old.bonus,850);
  assert.equal(old.xp,2350);
  assert.deepEqual(progression(stats([]),1000,[...old.ids,...old.ids]),old);
});
test('bonus XP does not unlock road badges, cross accounts or count duplicate rides',()=>{
  const other={...first,owner:'other',startedAt:2000,meters:500000};
  const rank=progression(stats([first,first,other]),99);
  assert.deepEqual(rank.ids,[0]);
  assert.equal(rank.xp,198);
  assert.equal(rank.list[1][2],99);
  assert.equal(progression(stats([]),99,rank.ids).xp,rank.xp);
});
test('old snapshots and new recaps give equal road XP and one-time bonuses',()=>{
  const prior=stats([]),after=stats([first]);
  const old=rideRewards({...first,xpStart:99,xpEnd:100},prior,after);
  assert.equal(old.roads,2);
  assert.equal(old.bonus,150);
  assert.equal(old.end,300);
  assert.deepEqual(rideRewards({...first,roadsStart:99,roadsEnd:100},prior,after),old);
  assert.equal(rideRewards({...first,roadsStart:99,roadsEnd:100,badgesStart:[0,1]},prior,after).bonus,0);
});
test('32 unique badges, original IDs stable, larger goals pay more',()=>{
  const list=progression(stats([]),0).list;
  assert.equal(new Set(list.map(a=>a[0])).size,32);
  assert.deepEqual(list.slice(0,8).map(a=>a[0]),['First ignition','Road scout','Regular','Long way home','Explorer','Saddle time','Road trip','All seasons']);
  for(const ids of [[1,8,9,4,10,11,12],[0,13,2,14,15,16],[17,18,19],[20,21],[22,6,23,24],[3,25,26],[27,5,28],[29,30]]){
    for(let i=1;i<ids.length;i++)assert(list[ids[i]][4]>list[ids[i-1]][4]);
  }
});
test('a full historical collection can be reconstructed, including group, commute and distinct days',()=>{
  const rides=Array.from({length:100},(_,i)=>({...first,startedAt:+new Date(2015,i,1),commute:true,
    sessions:[{},{}],seconds:3800,meters:401000,unlockCount:300,roadsStart:i*100,roadsEnd:(i+1)*100}));
  const rank=progression(stats(rides),10000);
  assert.equal(rank.ids.length,32);
  assert.equal(rank.list[17][2],100);
  assert.equal(Object.keys(awardDates(rides)).length,32);
  assert.equal(progression(stats([]),10000,rank.ids).xp,rank.xp);
});
