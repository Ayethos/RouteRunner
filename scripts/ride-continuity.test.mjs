import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const read = file=>readFile(new URL('../'+file,import.meta.url),'utf8');
const moduleFrom = source=>import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const app=await read('App.js'), groups=await read('RidingGroups.js');
const slice=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)));
const flow=await moduleFrom(await read('rideFlow.js')+'\n'+slice('const toRad =','const LIVE_DISCOVERY_MAX_POINTS')+
  slice('function routeOffsets(','async function planRoadRoute(')+'export {routeOffsets};');
const {creditVerified,summary,rideRewards}=await moduleFrom(await read('riderStats.js'));

test('second pass through an intersection does not repeat the first two stops',()=>{
  const p=[[153,-27],[153.01,-27],[153.02,-27],[153.02,-26.99],[153.01,-27],[153.01,-27.01]];
  const lines=[p],offsets=flow.routeOffsets(lines);
  const locate=point=>flow.locateOnRoute(point,lines,offsets,0,Infinity);
  assert.equal(locate(p[4]).meters,offsets[0][1]);
  for (const [previous,speed] of [[4500,0],[0,12]]) {
    const match=flow.locateOnRoute(p[4],lines,offsets,previous,Infinity,{speed,heading:180,accuracy:5});
    assert.equal(match.meters,offsets[0][4]);
    assert.deepEqual(flow.resumeStops([p[0],p[2],p[3],p[5]],match,locate,()=>null),[p[5]]);
  }
});
test('passage is confirmed by route progress on a short GPS gap, not a parallel road',()=>{
  const fix={distance:62,accuracy:5,gap:4,along:1062,offset:1000,error:4,stopError:10};
  assert(flow.passedStop(fix));
  for(const change of [{gap:15},{accuracy:60},{along:980},{error:40},{stopError:120}])
    assert(!flow.passedStop({...fix,...change}));
});
test('automatic launches back off then remain manual',()=>{
  assert.deepEqual([0,1,2,3,4,5].map(flow.launchDelay),[0,3000,7000,15000,Infinity,Infinity]);
});
test('a live rider can lead when the organiser is offline',()=>{
  const leader={active:true,status:'riding',gps:'hidden'};
  assert(flow.underway({attendance:[leader]}));
  for (const change of [{active:false},{status:'arrived'},{gps:'lost'}])
    assert(!flow.underway({attendance:[{...leader,...change}]}));
  assert(flow.underway({started_at:'now',attendance:[]}));
});
test('checkpoints must match both rider and recording',()=>{
  for(const data of [{stops:[[1,2]]},{room:{id:'group',revision:'v2'}}]){
    const plan={owner:'A',startedAt:10,...data};
    assert.equal(flow.validCheckpoint(plan,'A',10),plan);
    assert(!flow.validCheckpoint(plan,'B',10));
    assert(!flow.validCheckpoint(plan,'A',11));
  }
});
test('delayed junction verification credits the actual XP once across retry and rounding',()=>{
  const ride={startedAt:1,roadsStart:100,roadsEnd:100};
  const updated=creditVerified(ride,[['section1',2],['section1',2]]);
  assert.deepEqual(creditVerified(updated,[['section1',2]]),updated);
  const prior=summary([],'A');
  assert.equal(rideRewards(updated,prior,prior).roads,2);
  assert.equal(rideRewards(creditVerified(updated,[['section2',1]]),prior,prior).roads,3);
});
test('locking removes the pin without ending the ride, resuming syncs and leaving stops',async()=>{
  let change,cleanup;
  const appState={currentState:'active',addEventListener(_,cb){change=cb;return {remove(){}}}};
  const {pinPhotos}=await moduleFrom(await read('mapRiders.js'));
  const useRide=Function('useRef','useEffect','useState','AppState','pinPhotos',
    groups.slice(groups.indexOf('function groupUpdate('),groups.indexOf('export function riderPhase')).replace('export function','function')+
    'return useRoomRide')(current=>({current}),f=>{cleanup=f()},()=>[null,()=>{}],appState,pinPhotos);
  const calls=[],flush=()=>new Promise(r=>setImmediate(r));
  const request=async(action,payload)=>{calls.push([action,payload]);return {pins:[]}};
  try {
    useRide(request,{id:'g',revision:'r',phase:'riding'},true,{current:{timestamp:Date.now(),point:[153,-27]}});
    await flush();
    assert.equal(calls.at(-1)[1].lon,153);
    change(appState.currentState='background'); await flush();
    assert.deepEqual(calls.at(-1),['room:sync',{room:'g',revision:'r',phase:'riding',gps:'lost'}]);
    change(appState.currentState='active');await flush();
    assert.equal(calls.at(-1)[1].lon,153);
    assert(!calls.some(([action])=>action==='room:stop'));
  } finally {cleanup();await flush()}
  assert.equal(calls.at(-1)[0],'room:stop');
});
test('arrival at a catch-up point joins the shared course without a separate pin choice',()=>{
  const code=slice('  const beginGroupRoute =','  const resumeNavigation =');
  const harness=Function('waitingRoom','lobby','startDirections','launchDelay',
    'const savingRouteRef={current:false},automaticAttempt={current:null},underwayNow=false;'+
    code.slice(0,code.indexOf('  useEffect'))+'beginGroupRoute(false,true);');
  const room={id:'g',revision:'v2',route:{name:'Public course'},catchUp:'other'};
  let route;
  harness(room,{host:true},r=>{route=r},flow.launchDelay);
  assert.equal(route.name,'Public course');
  assert.equal(route.activeRoom.catchUp,null);
  assert.equal('share' in route.activeRoom,false);
  assert.equal(route.activeRoom.depart,false);
  assert.equal(route.activeRoom.resume,true);
});
test('explicit rejoin checks the current revision and does not restore a stale pin preference',async()=>{
  const code=slice('  const resumeNavigation =','  const groupPinStatus');
  const resume=Function('validCheckpoint','requestSocial','openRoomRide','setRestorePlan',
    `const trailKey='A',rideStartedAt={current:10},restorePlan={owner:'A',startedAt:10,room:{id:'g',revision:'v2'}},
      restoring={current:false},ridingRef={current:true},savingRouteRef={current:false},navigating=false,
      navigationRevision={current:1},finishingRideRef={current:false},courseProgress={current:new Map()},
      Alert={alert(){}},saveNavigation=()=>{},setRecordingNotice=()=>{throw Error()};
      `+code+'return resumeNavigation()');
  let events=[];
  for (const revision of ['v1','v2']) {
    await resume(flow.validCheckpoint,async()=>({revision,route:{}}),
      (id,plan,viaMeetup)=>events.push([id,plan.revision,viaMeetup]),()=>events.push('changed'));
  }
  assert.deepEqual(events,['changed',['g','v2',undefined]]);
});

function meetupEffect(navigation,roomMeetup,fix) {
  const source=slice('  useEffect(() => {\n    if (!roomMeetup || roomMeetup.catchUp','  useEffect(() => {\n    setGroupOpen(false)');
  assert(source.length>0);
  let apply=current=>current;
  Function('navigation','roomMeetup','navigationFix','navigating','useEffect','roomSync','setNavigation','distM',source)(
    navigation, roomMeetup, {current:fix}, !navigation.arrived, fn=>fn(), {}, fn=>{apply=fn}, ()=>0);
  return apply;
}
test('launching inside the meetup radius cannot finish the shared course',()=>{
  const start=[153,-27],finish=[153.1,-27];
  const room={id:'g',revision:'v1',route:{waypoints:[start,finish]}};
  const fix={point:start,timestamp:Date.now()};
  for(const end of [finish,start]){
    const route={lines:[[start,finish,end]],remaining:[end],progress:0};
    assert.equal(meetupEffect(route,room,fix)(route),route);
  }
});
test('a queued meetup arrival cannot mark replacement directions as arrived',()=>{
  const start=[153,-27], finish=[153.1,-27];
  const room={id:'g',revision:'v1',route:{waypoints:[start,finish]}};
  const fix={point:start,timestamp:Date.now()};
  const approach={meetupRevision:'v1',lines:[[finish,start]],remaining:[start]};
  const update=meetupEffect(approach,room,fix);
  assert.equal(update({...approach,progress:50}).arrived,true);
  const launched={lines:[[start,finish]],remaining:[finish]};
  assert.equal(update(launched),launched);
  assert.equal(meetupEffect(approach,{...room,revision:'v2'},fix)(approach),approach);
});

test('membership loss clears visible pins and ends group sync even in the background', async () => {
  const {pinPhotos} = await moduleFrom(await read('mapRiders.js'));
  const source = groups.slice(groups.indexOf('function groupUpdate('), groups.indexOf('export function riderPhase'));
  for (const background of [false,true]) {
    const state = {currentState:background?'background':'active',addEventListener(_,fn){this.change=fn;return {remove(){}}}};
    let cleanup, snapshot, nextFix, unsubscribed=0, requests=0;
    const useRide = Function('useRef','useEffect','useState','AppState','pinPhotos',
      source.replace('export function','function') + 'return useRoomRide')(
      current=>({current}), effect=>{cleanup=effect()}, ()=>[null,v=>{snapshot=v}], state, pinPhotos);
    const request = async()=>{requests++;throw Error('Group membership required')};
    const channel = {subscribe(fn){nextFix=fn;return ()=>{unsubscribed++}}};
    try {
      useRide(request,{id:'g',revision:'v',phase:'riding'},true,{hides:()=>false},null,channel);
      if (background) await nextFix({timestamp:Date.now(),point:[153,-27]});
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(snapshot.state, 'removed');
      assert.deepEqual(snapshot.pins, []);
      assert.equal(snapshot.visible,false);
      assert.equal(unsubscribed,1);
      state.change(state.currentState='active');
      await nextFix();
    } finally { cleanup() }
    assert.equal(requests,1);
    assert.equal(unsubscribed,1);
  }
});

test('leaving a different group or receiving an old response cannot interrupt current directions', () => {
  const code = slice('  const exitGroup = useRef(null);', '  const onGroupExit =');
  const execute = Function('stopDirections', 'lastRoom', 'setRecordingNotice', `
    const useRef=current=>({current}), React={useLayoutEffect:fn=>fn()}, activeGroupId='active',
      accountId='rider', riding=true, restorePlan=null, setPendingRoomNotice=()=>{};
    ${code}
    return exitGroup.current;`);
  const last = {current:{id:'active'}}, calls = [];
  const leave = execute(()=>calls.push('stop directions'), last, msg=>calls.push(msg));
  leave('other','active');
  leave('rider','other');
  assert.equal(last.current.id,'active');
  assert.deepEqual(calls,[]);
  leave('rider','active');
  assert.equal(last.current, null);
  assert.deepEqual(calls,['stop directions','Left group · continuing solo']);
});

test('arrival and End directions retain a joined ride, while End ride clears it', () => {
  const active = Function('riding','navigating','roomRide','roomMeetup',
    slice('  const roomRideActive =','  const [autoJoin,')+'return roomRideActive;');
  const room = {id:'g',revision:'r',phase:'riding'};
  assert.equal(active(true, true, room, null),true);
  assert.equal(active(true, false, room, null),true);
  assert.equal(active(false, true, room, null),false);
  assert.equal(active(true, false, null, null),false);
  assert.equal(active(true, false, {...room,phase:'en_route'}, room),false);
  const calls=[];
  const revision={current:1};
  const ctx = {
    riding:true,roomRide:room,groupGpsRequest:{current:null},navigationRevision:revision,
    pendingNavigationStops:{current:{}},lastCheckpoint:{current:{}},
    setNavigation:x=>calls.push(['directions',x]),setRoomRide:x=>calls.push(['room',x]),
    setRoomMeetup:x=>calls.push(['meetup',x]),saveNavigation:x=>calls.push(['checkpoint',x]),
    setRecordingNotice(){},setRestorePlan(){},setRerouteStatus(){},setStopSearch(){},setRideEndPrompt(){},
  };
  const controls = Function(...Object.keys(ctx),
    slice('  const clearGuidance =','  const exitGroup =')+'return {endGuidance,stopDirections};')(...Object.values(ctx));
  controls.endGuidance();
  assert.deepEqual(calls,[['directions',null],['meetup',null]]);
  assert.equal(revision.current,2);
  assert.equal(ctx.pendingNavigationStops.current,null);
  controls.stopDirections();
  assert.deepEqual(calls.slice(-3),[['checkpoint',null],['meetup',null],['room',null]]);
  assert.match(slice('  const endRide = async','  const restoreRide ='),/stopDirections\(\);\s*setRiding\(false\)/);
});

test('a personal route after group guidance never redirects back to the shared course',()=>{
  const course = Function('roomRide','navigation',slice('  const sharedCourse =','  const courseOffsets =')+'return sharedCourse');
  const room={phase:'riding',revision:'r',route:{name:'Shared course'}};
  assert.equal(course(room,{groupRevision:'r'}),room.route);
  assert.equal(course(room,{groupRevision:'old'}),null);
  assert.equal(course(room,{}),null);
  assert.equal(course(room,null),null);
});
