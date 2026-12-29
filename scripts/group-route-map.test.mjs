import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const app = await readFile(new URL('../App.js', import.meta.url), 'utf8');
function section(start, end) {
  const a = app.indexOf(start),
    b = app.indexOf(end, a);
  assert(a >= 0 && b > a);
  return app.slice(a, b);
}
const source = [
  section('const toRad =', 'const LIVE_DISCOVERY_MAX_POINTS'),
  section('function routeOffsets(', 'function remainingRouteLines('),
  section('function roomOverview(', 'function RoomEndpoint('),
  section('function courseTurns(', 'function defaultGroupDeparture('),
  'async function planRoadRoute(points){return {lines:[points], steps:[{point:points[0],type:"Start",text:"Start at cafe"}], seconds:450}}',
  'export {coursePlan,roomOverview,roomBounds,prepareGroupRoute,preparePublicCourse};',
].join('\n');
const { coursePlan,roomOverview, roomBounds, prepareGroupRoute, preparePublicCourse } = await import(
  'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
);

const start = [153, -27],
  via = [153.1, -27.1],
  end = [153.05, -27.2];
const lines = [
  [start, via],
  [via, end],
];
test('finish is at the end of the last rendered leg, including snapped destinations', () => {
  const view = roomOverview(start, { lines, waypoints: [start, [153.051, -27.2]] });
  assert.deepEqual(view.finish, end);
  assert.equal(view.loop, false);
  assert.deepEqual(roomOverview(null, { lines }).start, start);
  assert.equal(roomOverview(null, {}), null);
});
test('loop with a snapped return uses one marker, but nearby distinct stops keep both', () => {
  const nearby = [153.0003, -27];
  assert(roomOverview(start, { lines: [[start, via, start]] }).loop);
  assert(roomOverview(start, { lines: [[start, via, nearby]], waypoints: [start, via, start] }).loop);
  assert.equal(
    roomOverview(start, { lines: [[start, via, nearby]], waypoints: [start, via, nearby] }).loop,
    false,
  );
});
test('route fit includes all legs and remains independent of the rider camera', () => {
  const overview = roomOverview(start, { lines });
  const [ne, sw] = roomBounds(overview);
  assert(ne[0] > via[0] && sw[1] < end[1] && ne[1] > start[1]);
  const [riderNE, riderSW] = roomBounds(overview, [{ lon: 155, lat: -26 }]);
  assert(riderNE[0] > 155 && riderSW[1] > end[1]);
  assert.deepEqual(roomBounds(overview, []), [ne, sw]);
});
test('group distance and geometry exclude the private approach and saved origin', async () => {
  const home = [148, -30];
  const route = await prepareGroupRoute(
    { name: 'Private name', originLabel: 'Home', waypoints: [home, start, end], lines: [[home, start, end]] },
    { label: 'Cafe', point: start },
  );
  assert.deepEqual(route.lines, [[start, end]]);
  assert.equal(route.originLabel, 'Cafe');
  assert.deepEqual(coursePlan(JSON.parse(JSON.stringify(route))).steps[0].point,start);
  assert.equal(coursePlan({...route,turns:[[4,3,'Start','Invalid']]}),undefined);
  assert(!JSON.stringify(route).includes('Home'));
  assert.equal(route.name, 'Group ride');
  assert(route.meters > 22000 && route.meters < 24000);
});

test('new group courses retain ordered stops and toll preference without a private approach',async()=>{
  const points=[start, via, [153.2,-27.2], end];
  const meetup={point:start,label:'Meetup'};
  const course=await preparePublicCourse({mode:'direct',avoidTolls:true},meetup,points);
  assert.deepEqual(course.waypoints,points);
  assert.deepEqual(course.lines,[points]);
  assert.equal(course.avoidTolls,true);
  assert.equal(course.originType,'fixed');
  await assert.rejects(preparePublicCourse({},meetup,[start,via,via,end]),/distinct/);
});

test('Share sends one instant ride, keeps ordered stops and leaves the planner open on errors', async () => {
  const flow = await readFile(new URL('../rideFlow.js', import.meta.url), 'utf8');
  const { groupRoutePost } = await import('data:text/javascript;base64,' + Buffer.from(flow).toString('base64'));
  const actions = [], alerts = [];
  let closed = 0, gps = 0;
  const mocks = {
    roomRouteTarget:{id:'room',draftRevision:42}, savingRouteRef:{current:false},
    Keyboard:{dismiss(){}}, setSavingRoute(){}, drawing:false, origin:null, destination:{point:end},
    groupStops:[{place:{point:via}}], groupDeparture:null, avoidDirectionTolls:true,
    chooseCurrentMeetup:()=>({point:start,label:'Meetup'}), withGroupGps:fn=>{gps++;return fn()},
    distM:()=>1000, checkPlan(){}, preparePublicCourse, groupRoutePost,
    requestSocial:async (...args)=>actions.push(args), refreshReminders(){},
    closeAddressPlanner:()=>closed++, Alert:{alert:(_title,message)=>alerts.push(message)},
  };
  const submit = Function(...Object.keys(mocks),
    section('  const postRoomRoute = ()','  const composeRoute =') + 'return postRoomRoute();');
  const share = ()=>submit(...Object.values(mocks));
  await share();
  assert.deepEqual(alerts,[]);
  assert.equal(gps,1);
  assert.equal(actions.length,1);
  assert.equal(actions[0][0],'room:route');
  assert.equal(actions[0][1].departure_at,'now');
  assert.deepEqual(actions[0][1].route.waypoints,[start,via,end]);
  assert.equal(closed,1);
  mocks.groupStops.push({});
  await share();
  assert.match(alerts[0],/each stop/);
  assert.equal(actions.length,1);
  mocks.groupStops.pop();
  mocks.requestSocial=async ()=>{throw Error('Offline')};
  await share();
  assert.equal(alerts[1],'Offline');
  assert.equal(closed,1);
  assert.equal(mocks.savingRouteRef.current,false);
});
