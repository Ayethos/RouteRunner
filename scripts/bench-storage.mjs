import {rideArchive} from '../rideStorage.js';
import assert from 'node:assert/strict';
for (const count of [10,100,1000]) {
  const m=new Map();
  let written=0;
  const storage={setItem:async(k,v)=>{written+=Buffer.byteLength(v);m.set(k,v)},
    multiSet:async pairs=>{for(const [k,v] of pairs)await storage.setItem(k,v)},
    multiGet:async keys=>keys.map(k=>[k,m.get(k)])};
  const rows=Array.from({length:count},(_,i)=>({owner:'synthetic',startedAt:i,meters:48000,
    line:Array.from({length:500},(_,j)=>[j/10000,i/10000]),telemetry:Array.from({length:100},(_,j)=>[j,j*2])}));
  const archive=rideArchive(storage,'rides','synthetic');
  const old=Buffer.byteLength(JSON.stringify(rows));
  await archive.save(rows,[]);
  written=0;
  const before=process.memoryUsage().heapUsed,start=performance.now();
  const next=[{...rows[0],title:'Rename'},...rows.slice(1)];
  await archive.save(next,JSON.parse(m.get('rides')));
  const ms=performance.now()-start,heap=process.memoryUsage().heapUsed-before;
  assert.equal((await archive.read(JSON.parse(m.get('rides'))))[0].line.length,500);
  assert(written<old/5);
  console.log({count,old,written,ms:ms.toFixed(2),heapDeltaBytes:heap});
}
