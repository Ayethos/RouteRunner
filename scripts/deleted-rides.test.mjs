import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
async function load(name) {
  const src = await readFile(new URL('../'+name+'.js',import.meta.url));
  return import('data:text/javascript;base64,' + src.toString('base64'));
}
const {partitionRides,restoreRecording,deleteRecording,addRecording,recoveryWindow}=await load('deletedRides');
const {rideArchive}=await load('rideStorage');
const {localKeys,ownedRides,migrateRides}=await load('riderPrivacy');
const owner='trail:account:v1:A', key=localKeys(owner).RIDES_KEY;
const time=Date.UTC(2026,11,29);
const november=Date.UTC(2026,10,27);
const original={startedAt:november,date:november+1200000,meters:9200,seconds:1200,line:[[1,2],[3,4]],unlockLines:[],unlockCount:23};
const ride={...original,owner,photoFile:'ride-memory-started-1-2.jpg',pinned:true,telemetry:[{speed:3}]};
function memory() {
  const values=new Map();
  return {
    getAllKeys:async()=>[...values.keys()],
    getItem:async k=>values.get(k)??null,
    setItem:async(k,v)=>values.set(k,v),
    multiGet:async keys=>keys.map(k=>[k,values.get(k)]),
    multiSet:async rows=>rows.forEach(([k,v])=>values.set(k,v)),
    multiRemove:async keys=>keys.forEach(k=>values.delete(k)),
  };
}

test('November format with no owner stays intact and separate through upgrades, new recordings and 24h expiry',async()=>{
  const store=memory();
  const known={...ride,startedAt:november+1}, other={...ride,owner:'trail:account:v1:B'};
  const old=Array.from({length:125},(_,i)=>({...original,startedAt:november-i*60000}));
  await store.setItem('rides:v1',JSON.stringify([...old,known,other]));
  await migrateRides(store,owner);
  const archive=rideArchive(store,key,owner);
  const rows=ownedRides(await store.getItem(key),owner);
  assert.deepEqual(rows,[known]);
  await archive.save(addRecording(rows,{...ride,deletedAt:time},time),rows);
  await migrateRides(store,owner);
  const summaries=ownedRides(await store.getItem(key),owner);
  const recovered=await rideArchive(store,key,owner).read(summaries);
  const {history,expired}=partitionRides(recovered,time+recoveryWindow);
  assert.deepEqual(history,[known]);
  assert.equal(expired.length,1);
  await archive.save(history,summaries);
  assert.deepEqual(JSON.parse(await store.getItem('rides:v1')),[...old,other]);
  assert.deepEqual(await archive.read(ownedRides(await store.getItem(key),owner)),[known]);
});

test('delete is durable across restart, keeps detail and photo, recovers once at 23h59m',async()=>{
  const store=memory();
  const archive=rideArchive(store,key,owner);
  const list=addRecording([],ride,time);
  await archive.save(list,[]);
  const saved=ownedRides(await store.getItem(key),owner);
  const hidden=deleteRecording(list,ride,time);
  await archive.save(hidden,saved);
  const restart=rideArchive(store,key,owner);
  const {history,deleted}=partitionRides(await restart.read(ownedRides(await store.getItem(key),owner)),time+100);
  assert.equal(history.length,0);
  assert.deepEqual(deleted,[{...ride,deletedAt:time}]);
  assert.deepEqual(deleteRecording(deleted,ride,time+50),deleted);
  const restored=restoreRecording(deleted,deleted[0],time+recoveryWindow-60000);
  assert.deepEqual(restored,list);
  assert.deepEqual(restoreRecording(restored,deleted[0],time+recoveryWindow-1),list);
  assert.deepEqual(restoreRecording(deleted,{...deleted[0],owner:'other'},time+1),deleted);
  assert.equal(restoreRecording(deleted,deleted[0],time+recoveryWindow)[0].deletedAt,time);
});

test('discarding at the end never surfaces the recording or revives it on retry, even at expiry',()=>{
  const discarded={...ride,deletedAt:time};
  const rows=addRecording([],discarded,time);
  assert.deepEqual(partitionRides(rows,time).history,[]);
  assert.deepEqual(addRecording(rows,discarded,time+1),rows);
  assert.deepEqual(addRecording([],discarded,time+86400000),[]);
  const newRide={...ride,date:time,startedAt:time-10000};
  const second=deleteRecording([newRide,...rows],newRide,time+1);
  const {deleted,expired}=partitionRides(second,time+86400000);
  assert.deepEqual(deleted,[{...newRide,deletedAt:time+1}]);
  assert.deepEqual(expired,[discarded]);
});

test('failed deletion write leaves the previous committed history and line readable',async()=>{
  const store=memory();
  const archive=rideArchive(store,key,owner);
  await archive.save([ride],[]);
  const previous=ownedRides(await store.getItem(key),owner);
  store.setItem=async()=>{throw Error('Storage full')};
  await assert.rejects(archive.save(deleteRecording([ride],ride,time),previous),/Storage full/);
  assert.deepEqual(await archive.read(ownedRides(await store.getItem(key),owner)),[ride]);
});

test('history guard rejects accidental truncation, wrong user, or hidden records and honours explicit changes', async()=>{
  const {protectHistory}=await load('deletedRides');
  const many=Array.from({length:1000},(_,i)=>({...ride,startedAt:november-i*60000}));
  assert.doesNotThrow(()=>protectHistory(many,[...many].reverse(),owner,time));
  assert.throws(()=>protectHistory(many,many.slice(0,999),owner,time),/missing/);
  assert.throws(()=>protectHistory([ride],[{...ride,owner:'other'}],owner,time),/rider/);
  const deleted=deleteRecording(many,ride,time);
  assert.throws(()=>protectHistory(many,deleted,owner,time),/Unexpected/);
  assert.throws(()=>protectHistory(many,deleted,owner,time,{remove:many[1]}),/Unexpected/);
  assert.doesNotThrow(()=>protectHistory(many,deleted,owner,time,{remove:ride}));
  assert.doesNotThrow(()=>protectHistory(deleted,many,owner,time+100,{restore:deleted[0]}));
  assert.throws(()=>protectHistory(deleted,deleted.slice(1),owner,time+recoveryWindow-1),/missing/);
  assert.doesNotThrow(()=>protectHistory(deleted,deleted.slice(1),owner,time+recoveryWindow));
});

test('mismatched or unverified account archives never erase the old copy',async()=>{
  const {readRiderArchive}=await load('riderPrivacy');
  const store=memory(), old=JSON.stringify([ride,original]);
  await store.setItem('rides:v1',old);
  const wrong=JSON.stringify([original]);
  await store.setItem(key,wrong);
  assert.throws(()=>readRiderArchive(wrong,owner));
  assert.throws(()=>readRiderArchive(JSON.stringify([{owner,deletedAt:"broken"}]),owner));
  await assert.rejects(migrateRides(store,owner),/verify/);
  assert.equal(await store.getItem(key),wrong);
  await store.multiRemove([key]);
  store.setItem=async()=>{};
  await assert.rejects(migrateRides(store,owner),/verified/);
  assert.equal(await store.getItem('rides:v1'),old);
});

test('an unconfirmed summary write retains the original routes and photos',async()=>{
  const store=memory();
  const archive=rideArchive(store,key,owner);
  await archive.save([ride],[]);
  const read=async()=>ownedRides(await store.getItem(key),owner);
  store.setItem=async()=>{};
  await assert.rejects(archive.save([{...ride,line:[[5,8],[8,11]]}],await read()),/verify/);
  assert.deepEqual(await archive.read(await read()),[ride]);
});
