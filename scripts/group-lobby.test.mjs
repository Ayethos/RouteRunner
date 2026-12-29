import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const app = await readFile(new URL('../App.js',import.meta.url),'utf8');
const flow = await readFile(new URL('../rideFlow.js',import.meta.url),'utf8');
function part(a,b) {
  const i=app.indexOf(a), j=app.indexOf(b,i);
  assert(i>=0 && j>i);
  return app.slice(i,j);
}
const code = [flow, part('const toRad =','const LIVE_DISCOVERY_MAX_POINTS'),
  part('function routeOffsets(', 'async function planRoadRoute('),
  'export {routeOffsets, remainingRouteLines};'].join('\n');
const {launchMode,resumeStops,routeOffsets,locateOnRoute,remainingRouteLines,moveCrop,centreCrop,photoFrame} =
  await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));

test('organiser can launch before the participant gets a ready heartbeat',()=>{
  assert.equal(launchMode({started:'now',armed:false,speed:0}), 'departed');
  assert.equal(launchMode({started:null,armed:false,speed:5,accuracy:4,distance:60,age:100}),null);
});
test('rolling away requires a recent accurate fix after check-in',()=>{
  const good={armed:true,age:100,distance:90,speed:5,accuracy:8};
  assert.equal(launchMode(good),'moving');
  for(const bad of [{age:5001},{speed:0},{distance:12},{distance:400},{accuracy:65}])
    assert.equal(launchMode({...good,...bad}),null);
});
function rejoin(stops,here){
  const lines=[stops], offsets=routeOffsets(lines);
  const locate=p=>locateOnRoute(p,lines,offsets,0,Infinity);
  return resumeStops(stops,locate(here),locate,m=>remainingRouteLines(lines,offsets,m)[0]?.[0]);
}
test('rejoin drops passed stops but keeps ordered waypoints and finish',()=>{
  const route=[[0,0],[0.01,0],[0.02,0],[0.03,0]];
  assert.deepEqual(rejoin(route,[0.012,0]),route.slice(2));
  assert.deepEqual(rejoin(route,[0.0299,0]),route.slice(-1));
});
test('approach joins ahead of the nearest segment on a loop without changing the shared plan',()=>{
  const route=[[0,0],[0.01,0],[0.01,0.01],[0,0.01],[0,0]];
  const before=structuredClone(route);
  const stops=rejoin(route,[0.013,0.005]);
  assert(Math.abs(stops[0][0]-.01)<1e-6 && stops[0][1]>.005);
  assert.deepEqual(stops.slice(1),route.slice(2));
  assert.deepEqual(route,before);
});
test('portrait and landscape photos cannot expose edges when dragging at either zoom limit',()=>{
  for(const aspect of [.4,1,1.8]) for(const h of [360,640]) for(const span of [10,900]){
    const crop=moveCrop(centreCrop,{x:0,y:0,span:100},{x:-9000,y:9000,span},aspect,360,h);
    assert.equal(crop.zoom,span===10?1:5);
    const f=photoFrame(aspect,360,h,crop);
    assert(f.left<=0 && f.top<=0 && f.width+f.left>=359.99 && f.height+f.top>=h-.01);
    const output=photoFrame(aspect,1080,h*3,crop);
    for(const k of Object.keys(f)) assert(Math.abs(output[k]-3*f[k])<1e-5);
  }
});
test('pinch anchors the photo to the fingers and one finger continues panning',()=>{
  const crop=moveCrop(centreCrop,{x:40,y:-20,span:60},{x:40,y:-20,span:120},1,400,400);
  assert.deepEqual(crop,{zoom:2,x:-.1,y:.05});
  assert.deepEqual(moveCrop(crop,{x:0,y:0,span:0},{x:40,y:20,span:0},1,400,400),{zoom:2,x:0,y:.1});
});
test('default meetup never uses a private or stale position',()=>{
  const choose=new Function('social',part('const chooseCurrentMeetup =','const joinLiveGroup =')+'return chooseCurrentMeetup(true)');
  const current={point:[1,2],timestamp:Date.now()};
  assert.equal(choose({blocked:true,current}),null);
  assert.equal(choose({current:{...current,timestamp:0}}),null);
  assert.deepEqual(choose({current}).point,current.point);
});

test('share immediately by default, schedule only on request and reject elapsed times', async () => {
  const {groupRoutePost} = await import('data:text/javascript;base64,'+Buffer.from(flow).toString('base64'));
  const route={waypoints:[[1,2],[2,3]]}, meetup={point:[1,2]};
  const post=date=>groupRoutePost('team','v4',route,meetup,date);
  assert.deepEqual(post(null),{room:'team',revision:'v4',route,meetup,reviewed:true,departure_at:'now'});
  const later=new Date(Date.now()+3600000);
  assert.equal(post(later).departure_at,later.toISOString());
  assert.throws(()=>post(new Date(0)),/future/);
});
