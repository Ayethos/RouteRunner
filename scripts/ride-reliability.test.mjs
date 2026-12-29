import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const read=name=>readFile(new URL('../'+name+'.js',import.meta.url),'utf8');
const load=async name=>import('data:text/javascript;base64,'+Buffer.from(await read(name)).toString('base64'));
const {groupChannel,paceFactor,interceptMeters,routeEvidence,speedSample,arrivalConfirmed}=await load('rideReliability');
const {permittedFix}=await load('riderPrivacy');
const {pinPhotos}=await load('mapRiders');
const groups=await read('RidingGroups');
const session={owner:'a',startedAt:123};
const fix=(longitude=153,age=0)=>({timestamp:Date.now()-age,coords:{accuracy:6,speed:9,heading:180,longitude,latitude:-27}});

test('background recording is not persistent sharing authority',async()=>{
  let enabled=true;
  const channel=groupChannel('a',()=>123,()=>enabled);
  let sent=[];
  const deliver=(s=session)=>channel.deliver(s,[fix()]);
  await deliver();
  const stop=channel.subscribe(f=>sent.push(f));
  await deliver({...session,owner:'b'});
  await deliver({...session,startedAt:122});
  await channel.deliver(session,[fix(153,9000)]);
  enabled=false;
  await deliver();
  assert.equal(sent.length,0);
  enabled=true;
  await channel.deliver(session,[fix(152),fix(153,1000)]);
  assert.deepEqual(sent[0].point,[152,-27]);
  stop();
  await deliver();
  assert.equal(sent.length,1);
});

async function background(phase,viewOnly,check) {
  const app={currentState:'active',addEventListener(_,fn){this.change=fn;return {remove(){}}}};
  let cleanup;
  const useRoom=Function('useRef','useEffect','useState','AppState','pinPhotos',
    groups.slice(groups.indexOf('function groupUpdate('),groups.indexOf('export function riderPhase')).replace('export function','function')+
    'return useRoomRide')(current=>({current}),f=>{cleanup=f()},()=>[null,()=>{}],app,pinPhotos);
  const calls=[];
  const channel=groupChannel('a',()=>123,()=>true);
  const flush=()=>new Promise(r=>setImmediate(r));
  try {
    useRoom(async(a,p)=>{calls.push([a,p]);return {pins:[]}},
      {id:'g',revision:'2',viewOnly,phase,route:{waypoints:[[153,-27]]},distance:p=>Math.abs(p[0]-153)*100000},
      true,{current:null,hides:f=>f.point[0]===150},60,channel);
    await flush();
    app.change(app.currentState='background');
    await flush();
    await check(calls,channel);
  } finally {cleanup(); await flush();}
  if (viewOnly) {
    assert.deepEqual(calls, [['room:sync',{room:'g',revision:'2',map_badges:{}}]]);
  } else assert.equal(calls.at(-1)[0],'room:stop');
  const count=calls.length;
  await channel.deliver(session,[fix()]);
  assert.equal(calls.length,count);
}
test('active locked pin rounds coordinates, hides on zone entry, stops on leave',async()=>{
  const now=Date.now;
  let clock=now();
  Date.now=()=>clock;
  try {
    await background('riding',false,async(calls,ch)=>{
      clock+=4000;
      await ch.deliver(session,[fix(153.123456)]);
      assert.equal(calls.at(-1)[1].lon,153.1235);
      await ch.deliver(session,[fix(150)]);
      const payload=calls.at(-1)[1];
      assert.equal(payload.private,true);
      for (const key of ['lon','lat','bearing','moving','eta']) assert(!(key in payload));
      clock+=4000;
      await ch.deliver(session,[fix()]);
      assert.equal(calls.at(-1)[1].lon,153);
    });
  } finally {Date.now=now}
});
test('no approach location beyond 500m and no publishing from the Ride preview',async()=>{
  for(const viewOnly of [true,false]) await background('en_route',viewOnly,async(calls,ch)=>{
    const n=calls.length;
    // Foreground heartbeat throttles a same-second background fix.
    const clock=Date.now;
    const t=clock()+5000;
    Date.now=()=>t;
    try {await ch.deliver(session,[fix(153.012)]);} finally {Date.now=clock}
    assert.equal(calls.length,n+Number(!viewOnly));
    assert(!calls.some(([,p])=>'lon' in p));
  });
});
test('GPS jitter resets exit evidence, consistent divergence or parallel displacement reroutes',()=>{
  const state={};
  let timestamp=0;
  const sample=(distance,bearing=90,accuracy=6,gap=1)=>routeEvidence(state,
    {timestamp:timestamp+=1000,speed:15,heading:90,accuracy},{distance,bearing},gap).reroute;
  for(const x of [30,1,32,8,25,10])assert(!sample(x));
  assert(!sample(70,90,31));
  assert(!sample(34)); assert(!sample(34)); assert(sample(34));
  assert(!sample(20,170,6,22)); assert(!sample(20,170)); assert(sample(20,170));
});
test('loops require departure and two separate accurate fixes at the finish',()=>{
  const state={};
  const near=(timestamp,dist=10,accuracy=6,stops=1)=>arrivalConfirmed(state,{timestamp,accuracy},1000-dist,1000,dist,stops,true);
  assert(!near(1));assert(!near(1001));assert(!near(2001,300));
  assert(!near(3001,10,30));assert(!near(4001,10,5,2));assert(!near(5001));assert(!near(5001));assert(near(6001));
});
test('a single speed spike and a gap never establish records',()=>{
  let peak=0;
  const state={};
  for(const [i,s] of [10,12,90,14,15,180].entries()) peak=Math.max(peak,speedSample(state,{timestamp:i*1000,coords:{accuracy:5,speed:s}})?.confirmed||0);
  assert.equal(peak,15);
  assert.equal(speedSample(state,{timestamp:20000,coords:{accuracy:4,speed:24}}).confirmed,0);
});
test('catch-up leads on the course only, respecting heading and finish',()=>{
  const pin={moving:true,bearing:5},match={bearing:359,distance:10,meters:1000};
  assert.equal(interceptMeters(pin,match,1800),1450);
  assert.equal(interceptMeters(pin,match,1100),1100);
  assert.equal(interceptMeters({moving:false},match,1800),null);
  assert.equal(interceptMeters(pin,{...match,bearing:170},1800),null);
  assert.equal(interceptMeters(pin,{...match,distance:90},1800),null);
});
test('ETA adapts gradually to real progress and ignores a tunnel gap',()=>{
  const state={};
  let factor=1;
  for(let i=0;i<=90;i+=5)factor=paceFactor(state,1000+i*1000,500-i/2);
  assert(factor>1 && factor<1.45);
  assert.equal(paceFactor(state,500000,200),factor);
});

const app=await read('App');
const accounts=await read('AccountGate');
function extract(src,start,end){
  const i=src.indexOf(start),j=src.indexOf(end,i);
  assert(i>=0 && j>i);
  return src.slice(i,j);
}
test('sync merges road IDs and reversed shapes once, restores only for the same account',async()=>{
  const line=[[153,-27],[154,-27]];
  const network=[], restored=[];
  const store={owner:'a',read:async()=>({roadIds:['x','x'],lines:[line,[...line].reverse()]}),
    restore:async b=>restored.push(b)};
  const storage=await readFile(new URL('../rideStorage.js',import.meta.url),'utf8');
  const sync=Function('store','authRequest','roadBackupRequest','mode',
    storage.replaceAll('export ','')+'\n'+`const session={user:{id:'a'}}, writing={current:false},backupActions={current:store},
     SecureStore={getItemAsync:async()=>true,setItemAsync:async()=>{}}, SESSION_KEY='', secureOptions={},
     setMessage=()=>{}, setSession=()=>{}, setBusy=()=>{};`+
    extract(accounts,'function isRoadBackup','\n}')+'\n}\n'+
    extract(accounts,'  const syncRoads =','  const signOut =')+'return syncRoads(mode);');
  const request=async(path,token,payload)=>{
    network.push({path,payload});
    return payload ? null : {stamp:'one',lines:[],road_ids:['y']};
  };
  await sync(store,async()=>({user:{id:'b'}}),request,'sync');
  assert.equal(network.length,0);
  await sync(store,async()=>({user:{id:'a'}}),request,'sync');
  assert.equal(network.length,2);
  assert.equal(network[1].payload.in_lines.length,1);
  assert.deepEqual(network[1].payload.in_road_ids,['x']);
  assert.deepEqual(restored[0].road_ids,['y']);
  await sync(store,async()=>({user:{id:'a'}}),request,'restore');
  assert.equal(network.length,3);
  assert.equal(network[2].payload,undefined);
});
test('GPS batches cannot double count a timestamp or join across a tunnel',()=>{
  const ref=current=>({current});
  const ctx={useCallback:f=>f,ridingRef:ref(true),rideStartedAt:ref(1),lastRecordedTime:ref(0),
    lastPtRef:ref(null),speedWindow:ref({}),statsRef:ref({meters:0,top:0}),rideLineRef:ref([]),
    recordingBreaks:ref([]),discoveryBreaks:ref([]),permittedFix,discoveryStart:ref(1),discoveryAllowed:ref(true),GEOAPIFY_TEST_KEY:null,telemetry:ref({}),
    rest:ref({enabled:false}),sample(){},flushSamples(){},speedSample,
    distM:(a,b)=>Math.abs(a[0]-b[0])*100000};
  const onLocation=Function(...Object.keys(ctx),extract(app,'  const onLocation =','  const roadFrame=')+'return onLocation;')(...Object.values(ctx));
  for(const [timestamp,x] of [[1000,0],[2000,20],[2000,40],[1900,30],[30000,150],[31000,170]]){
    onLocation({timestamp,coords:{latitude:-27,longitude:153+x/100000,accuracy:4,speed:20}});
  }
  assert.deepEqual(ctx.discoveryBreaks.current,[0,2]);
  assert.equal(Math.round(ctx.statsRef.current.meters),40);
  assert.equal(ctx.rideLineRef.current.length,4);
  assert.deepEqual(ctx.recordingBreaks.current,[2]);
  onLocation({timestamp:41000,coords:{latitude:-27,longitude:153+430/100000,accuracy:5,speed:26}});
  assert.equal(Math.round(ctx.statsRef.current.meters),300);
  assert.deepEqual(ctx.recordingBreaks.current,[2]);
});
test('explicitly rejoining after departure starts the shared course instead of the approach',async()=>{
  const events=[];
  const flow=await load('rideFlow');
  const ref=current=>({current});
  const ctx={...flow,trailKey:'a',rideStartedAt:ref(10),restorePlan:{owner:'a',startedAt:10,
    room:{id:'g',revision:'r',meetup:true}},restoring:ref(false),ridingRef:ref(true),
    savingRouteRef:ref(false),navigating:false,navigationRevision:ref(1),finishingRideRef:ref(false),
    courseProgress:ref(new Map()),requestSocial:async()=>({revision:'r',route:{},started_at:'now'}),
    openRoomRide:(id,plan,approach)=>events.push([id,plan.my_status,approach])};
  await Function(...Object.keys(ctx),extract(app,'  const resumeNavigation =','  const groupPinStatus')+
    'return resumeNavigation();')(...Object.values(ctx));
  assert.deepEqual(events,[['g','riding',false]]);
});

test('a joined ride publishes near the meetup and an idle preview cannot publish',()=>{
  const update=Function(groups.slice(groups.indexOf('function groupUpdate('),groups.indexOf('export function useRoomRide'))+'return groupUpdate')();
  const ride={phase:'en_route',distance:p=>Math.abs(p[0])*100000,route:{waypoints:[[0,0]]}};
  const fix={point:[.0003,0],timestamp:200,accuracy:7};
  const check=(r,f=fix)=>update(r,f,210,65);
  assert.deepEqual(check(ride),{phase:'arrived',lobby:true,private:false,lon:.0003,lat:0,near_meetup:true});
  assert.deepEqual(check({...ride,viewOnly:true}),{});
  assert.equal(check(ride,{...fix,accuracy:100}).phase,'en_route');
  assert.equal(check(ride,{...fix,point:[.006,0]}).lon,undefined);
  assert.equal(check({...ride,phase:'riding'},{...fix,point:[.006,0]}).lon,.006);
  assert.equal(check({...ride,phase:'arrived'},{...fix,point:[.00065,0]}).phase,'arrived');
  assert.equal(update(ride,fix,9000).lon,undefined);
});

test('group location is independent of encounters and only explicit joins create active sessions', async()=>{
  const outputs=[];
  const state={currentState:'active',addEventListener:()=>({remove(){}})};
  let cleanup;
  const useRoom=Function('useRef','useEffect','useState','AppState','pinPhotos',
    extract(groups,'function groupUpdate(','export function riderPhase').replace('export function','function')+
    'return useRoomRide')(current=>({current}),fn=>{cleanup=fn()},()=>[null,()=>{}],state,pinPhotos);
  const publish = async (phase,blocked,point,accuracy=4) => {
    const member={id:'g',revision:'r',phase,route:{waypoints:[[153,-27]]},distance:p=>Math.abs(p[0]-153)*100000};
    const location={current:{point,accuracy,timestamp:Date.now(),speed:5,heading:53},blocked};
    try {
      useRoom(async(action,payload)=>{if(action==='room:sync') outputs.push(payload);return {pins:[]}},
        member,true,location,100);
      await new Promise(resolve=>setImmediate(resolve));
    } finally { cleanup(); }
    return outputs.at(-1);
  };
  const near=await publish('en_route',false,[153.004,-27]);
  assert.equal(near.near_meetup,true);
  assert.equal(near.lon,153.004);
  const far=await publish('en_route',false,[153.00499,-27],10);
  assert(!('lon' in far));
  const active=await publish('riding',false,[153.02,-27]);
  assert.equal(active.lon,153.02);
  for (const phase of ['en_route','arrived','riding']) {
    const hidden=await publish(phase,true,[153.0001,-27]);
    assert.equal(hidden.private,true);
    for(const key of ['lon','lat','bearing','moving','near_meetup','eta']) assert(!(key in hidden));
  }
  assert.equal((await publish('riding',false,[153.03,-27])).lon,153.03);
  assert.doesNotMatch(groups+app,/changeMeetupSharing|pinEnabled|setPinEnabled|Stop sharing with group|Share live location with riders/);
  assert.match(groups,/rideTools\.encounterControl/);
});
