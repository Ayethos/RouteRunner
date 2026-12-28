import test from 'node:test';
import assert from 'node:assert/strict';
import {batchJournal,rideArchive,readBackup,backupChanges} from '../rideStorage.js';
import {visiblePoll} from '../polling.js';
import {unitsFor} from '../units.js';
import {makeLoopSearch} from '../loopSearch.js';
import {readFile} from 'node:fs/promises';

const memory=()=>{
 const m=new Map();
 return {m,scans:0,
   async getAllKeys(){this.scans++;return [...m.keys()]},
   setItem:async(k,v)=>m.set(k,v),
   multiSet:async rows=>rows.forEach(([k,v])=>m.set(k,v)),
   multiGet:async keys=>keys.map(k=>[k,m.get(k)]),
   multiRemove:async keys=>keys.forEach(k=>m.delete(k))};
};
test('a long ride enumerates keys once, cold recovery restores journal',async()=>{
 const store=memory(),journal=batchJournal(store),seen=new Set();
 store.m.set('r:101:batch:0','[]');
 for(let i=0;i<1000;i++){
   const key='r:10:batch:'+i;
   await journal.append('r:10',key,[i]);
   assert.deepEqual(await journal.pending('r:10',seen),[key]);
   seen.add(key);
 }
 assert.equal(store.scans,1);
 assert.equal((await batchJournal(store).pending('r:10',new Set())).length,1000);
});
test('archive migrates and rolls back, interrupted detail commit leaves old pointers readable',async()=>{
 const store=memory(),cache=rideArchive(store,'rides','a');
 const original=[{owner:'a',startedAt:5,line:[[1,2]],telemetry:[1],title:'A'}];
 store.m.set('rides',JSON.stringify(original));
 const read=()=>JSON.parse(store.m.get('rides'));
 const load=()=>rideArchive(store,'rides','a').read(read());
 await cache.save(original,read());
 assert(!read()[0].line);
 const initial=read()[0].detailKey;
 const renamed=[{...original[0],title:'B'}];
 await cache.save(renamed,read());
 assert.equal(read()[0].detailKey,initial);
 const write=store.setItem;
 store.setItem=async()=>{throw Error('disk full')};
 await assert.rejects(cache.save([{...original[0],line:[[2,3]]}],read()));
 assert.deepEqual(await load(),renamed);
 store.setItem=write;
 await cache.save([],read());
 assert(!store.m.has(initial));
 await cache.save(renamed,read());
 assert.deepEqual(await load(),renamed);
 await assert.rejects(rideArchive(store,'rides','b').read(read()));
 await cache.restoreInline(read());
 assert.deepEqual(read(),renamed);
});
test('bounded changes are repeatable, reverse duplicates and stale snapshots are rejected',async()=>{
 const ids=Array.from({length:481},(_,i)=>String(i)),line=[[1,2],[3,4]];
 const remote={lines:[line],road_ids:['0']};
 const changes=[...backupChanges({lines:[[...line].reverse()],roadIds:ids},remote)];
 assert.deepEqual(changes.map(c=>c.in_road_ids.length),[160,160,160]);
 assert(changes.every(c=>!c.in_lines.length));
 await assert.rejects(readBackup(async n=>({...remote,stamp:n?'b':'a',more:!n})),/changed/);
 const all=await readBackup(async n=>({stamp:'c',lines:[],road_ids:ids.slice(n,n+160),more:n+160<ids.length}));
 assert.deepEqual(all.road_ids,ids);
 assert.equal([...backupChanges({lines:[],roadIds:ids},all)].length,0);
});
test('UK, US and Australian distance, speed, turn and archive boundaries',async()=>{
 const code=await readFile(new URL('../RideArchive.js',import.meta.url),'utf8');
 const filter=Function(code.slice(code.indexOf('const day='),code.indexOf('export function ArchiveFilters')).replace('export ','')+';return filtered')();
 for(const [locale,mi] of [['en-GB',true],['en_US',true],['en-AU',false]]){
   const u=unitsFor(locale), scale=mi?1609.344:1000;
   assert.equal(u.formatSpeed(10),mi?'22 mph':'36 km/h');
   assert.equal(u.formatDistance(scale),mi?'1.00 mi':'1.00 km');
   assert.equal(u.formatTurnDistance(100),mi?'110 yd':'100 m');
   const rides=[20*scale-1,20*scale,100*scale,100*scale+1].map(meters=>({meters}));
   assert.deepEqual(filter(rides,{range:'20–100 '+u.distanceUnit},()=>''),rides.slice(1,3));
 }
});
test('search reuses a compatible detour, reports counts without coordinates and aborts superseded requests',async()=>{
 const deps={distM:()=>1,trailCells:lines=>new Set(lines.length?[1,2,3,4].map(n=>n+lines[0][1][0]):[]),offsetPoint:(_,deg,r)=>[deg,r],routeOffsets:()=>[[5000]],loopBacktracking:()=>({repeatRatio:0})};
 let calls=0;
 const metrics=[];
 const search=makeLoopSearch({...deps,planRoadRoute:async points=>({lines:[points],seconds:++calls===1?1800:3600,steps:[{}],unsealed:0})});
 const args=[[10,15],[],[],0,true,[{minutes:30},{minutes:60}],()=>{},()=>false];
 const result=await search(...args,undefined,m=>metrics.push(m));
 assert.equal(calls,4);assert.equal(result.options.length,2);
 assert.equal(metrics[1].requests,0);
 assert.deepEqual(Object.keys(metrics[0]).sort(),['cancelled','elapsedMs','matches','minutes','requests']);
 const ctrl=new AbortController();
 const run=makeLoopSearch({...deps,planRoadRoute:(_,a,b,c,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error())))});
 const response=run(...args,ctrl.signal);
 ctrl.abort();
 assert.deepEqual((await response).options,[]);
});
test('concurrent push and foreground wakes coalesce, background and disposal stop refresh',async()=>{
 let change,count=0,finish;
 const state={currentState:'active',addEventListener(_event,cb){change=cb;return {remove(){change=null}}}};
 const poll=visiblePoll(state,async()=>{count++;await new Promise(r=>{finish=r})},()=>2000);
 await Promise.all([poll.refresh(),poll.refresh()]);assert.equal(count,1);
 change(state.currentState='background');finish();await new Promise(r=>setImmediate(r));
 await poll.refresh();assert.equal(count,1);
 change(state.currentState='active');assert.equal(count,2);
 poll.stop();finish();await poll.refresh();assert.equal(count,2);assert.equal(change,null);
});
