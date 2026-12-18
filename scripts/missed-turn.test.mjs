import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';

const app=await readFile(new URL('../App.js',import.meta.url),'utf8');
function section(first,last){
  const i=app.indexOf(first),j=app.indexOf(last,i);
  assert(i>=0 && j>i);
  return app.slice(i,j);
}
const make=Function('fetch','GEOAPIFY_TEST_KEY',
  section('const toRad =','const LIVE_DISCOVERY_MAX_POINTS')+
  section('function routeOffsets(', '// Device-only overlay.')+
  'return recoverDirections');
const here=[153,-27], end=[153.015,-27.004], stop=[153.009,-27.003];
const fix={point:here,heading:90,speed:15,accuracy:6};
async function run(normal,alternative,{gps=fix,stops=[end],avoidTolls=true}={}){
  const requests=[];
  const recover=make(async url=>{
    const query=new URL(url).searchParams;
    requests.push(query);
    const choice=query.has('type')?alternative:normal;
    if(!choice) throw Error('offline');
    const {seconds,west,toll,uturn}=choice;
    const points=query.get('waypoints').split('|').map(pair=>pair.split(',').map(Number).reverse());
    const path=[here,[153+(west?-.0004:.0004),-27],...points.slice(1)];
    const lines=query.get('intermediate_waypoint_mode')==='through_stop'
      ? [[...path.slice(0,3)], ...points.slice(2).map((p,i)=>[points[i+1],p])] : [path];
    const legs=lines.map((line,i)=>({steps:[
      {from_index:0,to_index:line.length-1,instruction:{type:uturn?'TurnAroundLeft':'Start',text:'Go'}},
      {from_index:line.length-1,to_index:line.length-1,instruction:{type:'DestinationReached',text:'Arrival'}},
    ]}));
    return {ok:true,json:async()=>({features:[{geometry:{type:'MultiLineString',coordinates:lines},
      properties:{time:seconds,toll,legs}}]})};
  },'test');
  const route=await recover(gps,stops,stops.length>1,{mode:'explore',avoidTolls});
  return {route,requests};
}
test('missed turn compares forward ETA without generating Explore detours',async()=>{
  const {route,requests}=await run({seconds:600,west:true},{seconds:480});
  assert.equal(requests.length,2);
  assert.equal(requests[1].get('type'),'less_maneuvers');
  assert.equal(requests[1].get('intermediate_waypoint_mode'),'pass_through');
  assert.equal(route.seconds,480);
  assert.deepEqual(route.remaining,[end]);
  assert.equal(route.preferences.mode,'explore');
});
test('avoid a near-tie reversal but allow a much faster return',async()=>{
  assert.equal((await run({west:true,seconds:300},{seconds:315})).route.seconds,315);
  assert.equal((await run({uturn:true,seconds:300},{seconds:310})).route.seconds,310);
  assert.equal((await run({west:true,seconds:300},{seconds:410})).route.seconds,300);
});
test('both requests honour toll settings and ordered group stops',async()=>{
  const {route,requests}=await run({seconds:420},{seconds:360},{stops:[stop,end]});
  for(const query of requests){
    assert.equal(query.get('avoid'),'tolls:1');
    assert.equal(query.get('intermediate_waypoint_mode'),'through_stop');
    assert.deepEqual(query.get('waypoints').split('|').slice(-2),['-27.003,153.009','-27.004,153.015']);
  }
  assert.deepEqual(route.remaining,[stop,end]);
  assert.equal(route.steps.filter(s=>s.type==='DestinationReached').length,2);
  assert.equal((await run({seconds:420},{seconds:300,toll:true})).route.seconds,420);
  assert.equal((await run({seconds:420},{seconds:300,toll:true},{avoidTolls:false})).route.seconds,300);
});
test('slow or unreliable fixes and nearby stops never project a point',async()=>{
  for(const options of [{gps:{...fix,heading:-1}},{gps:{...fix,speed:1}},{gps:{...fix,accuracy:32}},{stops:[[153.0005,-27]]}]){
    const {requests}=await run({seconds:30},{seconds:40},options);
    assert.equal(requests[0].get('waypoints'),requests[1].get('waypoints'));
  }
});
test('reject a wrong-way or U-turning forward hint and tolerate provider failures',async()=>{
  const normal={seconds:450};
  for(const candidate of [null,{west:true,seconds:300},{uturn:true,seconds:300}]){
    assert.equal((await run(normal,candidate)).route.seconds,450);
  }
  assert.equal((await run(null,normal)).route.seconds,450);
  assert.equal((await run(null,null)).route,null);
});
