import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('../App.js', import.meta.url), 'utf8');
const handlers = app.slice(app.indexOf('  const saveFinishedRide ='), app.indexOf('  const onMapPress ='));
const recovery = await readFile(new URL('../rideRecovery.js', import.meta.url));
const { pausedDuration, archivedRecording, clearSavedRecording } = await import('data:text/javascript;base64,'+recovery.toString('base64'));
const storage = await readFile(new URL('../rideStorage.js', import.meta.url));
const { rideArchive } = await import('data:text/javascript;base64,'+storage.toString('base64'));
const ref = current => ({ current });
const noop = () => {};

// Exercise the map's actual handlers with a controllable journal and archive.
function recording(overrides = {}) {
  const events = [], haptics = [], recaps = [], stages = [], notifications = [];
  const deps = {
    finishingRideRef: ref(false), ridingRef: ref(true), backgroundRideRef: ref(false),
    rideStartedAt: ref(100), statsRef: ref({meters: 125}), pausedMs: ref(0), rest: ref({ms:0}),
    rideLineRef: ref([[1,2],[3,4]]), recordingBreaks: ref([]), discoveryBreaks: ref([]),
    initialXP: ref({roads:0}), delayedCredits: ref({roads:0,xp:0}), knownRoads: ref(new Set()),
    rideUnlocks: ref(new Map()), appliedRideBatches: ref(new Set()), rideMatchingFailed: ref(false),
    offlineBatches: ref([]), joinedGroups: ref(new Set()), sessions: ref([]), telemetry: ref({}),
    rideBike: ref(null), commute: ref(null), encounterRide: ref(null), foregroundBuffer: ref([]),
    liveDiscoveryRef: ref({}), backgroundWrites: Promise.resolve(), matchQueue: ref(Promise.resolve()),
    friends: {stop:noop}, liveGroup: {exit:async () => {}}, stopDirections: noop,
    feedback: success => haptics.push(success), diagnostics: {record: stage => stages.push(stage)},
    recovering:ref(false), recoveredSession:ref(null), lastRecordedTime:ref(100), lastPtRef:ref(null),
    pausedDuration, ensureForegroundLocation:async()=>true, readNavigation:noop,
    Platform:{OS:'ios'}, Location:{getBackgroundPermissionsAsync:async()=>({granted:false})},
    persistForeground: noop, flushSamples: noop, drainBackground: async () => {},
    groupsAtFinish: () => [], roadXP: Number, origin:null, destination:null, quickPlaces:{}, recentPlaces:[],
    defaultRideTitle: () => 'Ride', rideKey: r => r.startedAt, rideLocationKey: String,
    GEOAPIFY_TEST_KEY:'', junctionTilesEnabled:false, trailKey:'owner', ACTIVE_RIDE_KEY:'active',
    PENDING_RIDE_SAVE_KEY:'pending', addRecording:(all,row) => [row,...all],
    AsyncStorage:{setItem:async key => events.push(key==='active' ? 'resumed' : 'draft')},
    clearSavedRecording:async () => { events.push('cleanup'); },
    updateRides:async change => events.push(change([])[0].deletedAt ? 'deleted' : 'saved'),
    Alert:{alert:title => events.push(title)}, setRecordingNotice: noop, setRiding: noop,
    setLiveDiscoveryLines:noop, setRideEndPrompt:noop, setShareRide:noop, setRideMenu:noop,
    setFollow:noop, setFreshRecapKey:noop, setFinishedRecap:notice => notifications.push(notice),
    onInterrupted:open => events.push(open ? 'recover' : 'recovered'),
    setEndOptions:open => events.push(open ? 'open' : 'close'),
    setSavingRide:busy => events.push(busy ? 'busy' : 'idle'),
    setRecapRide:r => { if (r) { recaps.push(r); events.push('recap'); } }, setLibraryView:v => events.push(v),
    ...overrides,
  };
  const actions = Function(...Object.keys(deps),
    `let pendingRideSave, interrupted=false, interruptedGroup=false;
     const setPendingRideSave = value => pendingRideSave = value;
     const setInterruptedGroup = value => interruptedGroup = value;
     const setInterrupted = value => { interrupted=value; onInterrupted(value); };
    ` + handlers + 'return {endRide,retryRideSave,restoreRide};')(...Object.values(deps));
  return {...actions, events, deps, haptics, recaps, stages, notifications};
}

test('neither finish prompt presents a second native modal on the way to the recap', () => {
  assert.doesNotMatch(app, /<Modal\b[^>]*visible=\{[^}]*(?:endOptions|showEndOptions|interrupted)/);
  assert.match(app, /showEndOptions = riding && endOptions && !savingRide/);
  assert.match(app, /pointerEvents="none" style=\{styles.rideSaving\}/);
});

test('an immediate save closes the prompt, commits history and only then opens the recap', async () => {
  const ride = recording();
  await ride.endRide();
  await ride.retryRideSave();
  assert.deepEqual(ride.events, ['close','busy','draft','saved','cleanup','recap','rides','idle']);
  assert.deepEqual(ride.haptics,[true]);
  assert.deepEqual(ride.stages,['finishing','stopped','prepared','saved']);
  assert.deepEqual(ride.notifications,[{key:100,notify:true}]);
});

test('failed journal cleanup does not turn a committed ride into a failed save', async () => {
  let cleaned;
  const ride = recording({clearSavedRecording: async (storage,summary) => {
    cleaned={storage,summary};
    throw Error('Cannot remove journal');
  }});
  await ride.endRide();
  await ride.retryRideSave();
  assert.equal(cleaned.storage, ride.deps.AsyncStorage);
  assert.equal(cleaned.summary.startedAt, ride.deps.rideStartedAt.current);
  assert.deepEqual(ride.events, ['close','busy','draft','saved','recap','rides','idle']);
  assert.deepEqual(ride.haptics,[true]);
});

test('a slow cleanup never blocks the recap, keeps the map locked or repeats the save', async () => {
  let release;
  const cleanup = new Promise(resolve => { release=resolve; });
  const ride = recording({clearSavedRecording:() => cleanup});
  const finish = ride.endRide();
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(ride.deps.finishingRideRef.current,false);
    assert.deepEqual(ride.events, ['close','busy','draft','saved','recap','rides','idle']);
    await ride.retryRideSave();
  } finally {
    release();
    await finish;
  }
  assert.equal(ride.recaps.length,1);
  assert.deepEqual(ride.haptics,[true]);
});

test('a slow archive write cannot open the recap early or save twice', async () => {
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const ride = recording({updateRides: () => waiting});
  const finish = ride.endRide();
  await ride.endRide(true);
  await new Promise(resolve => setImmediate(resolve));
  await ride.retryRideSave();
  assert.deepEqual(ride.events, ['close','busy','close','draft']);
  assert.deepEqual(ride.haptics,[]);
  assert.deepEqual(ride.stages,['finishing','stopped','prepared']);
  assert.deepEqual(ride.notifications,[]);
  release();
  await finish;
  assert.deepEqual(ride.events.slice(4), ['cleanup','recap','rides','idle']);
});

test('a failed write retains the summary, releases controls and retries the same ride', async () => {
  const attempts = [];
  const ride = recording({updateRides:async change => {
    attempts.push(change([])[0]);
    if (attempts.length === 1) throw Error('Storage full');
  }});
  await ride.endRide();
  assert.deepEqual(ride.events, ['close','busy','draft','Ride could not be saved','idle']);
  assert.deepEqual(ride.haptics,[]);
  assert.deepEqual(ride.notifications,[]);
  await ride.retryRideSave();
  assert.equal(attempts[0], attempts[1]);
  assert.deepEqual(ride.haptics,[true]);
  assert.deepEqual(ride.events.slice(-6), ['busy','draft','cleanup','recap','rides','idle']);
});

test('a failed final GPS read keeps recording and allows a new finish attempt', async () => {
  let fail = true;
  const ride = recording({drainBackground:async () => { if (fail) throw Error('Read failed'); }});
  await ride.endRide();
  assert.equal(ride.deps.ridingRef.current, true);
  assert.equal(ride.deps.finishingRideRef.current, false);
  assert.deepEqual(ride.events, ['close','busy','Could not finish ride','idle']);
  fail = false;
  await ride.endRide();
  assert.equal(ride.events.at(-2), 'rides');
});

for (const resume of [false,true]) test('a fresh recording can '+
  (resume ? 'resume and save' : 'save and finish')+' after a summary failure', async () => {
  let now=100100, titles=0;
  const ride = recording({
    Date:{now:()=>now}, lastRecordedTime:ref(now), pausedMs:ref(10000),
    defaultRideTitle:() => { if (!titles++) throw Error('Invalid place'); return 'Recovered'; },
  });
  await ride.endRide();
  assert.deepEqual(ride.events, ['close','busy','recover','Could not finish ride','idle']);
  assert.equal(ride.deps.finishingRideRef.current, false);
  now+=12000;
  await ride.restoreRide(resume);
  assert.equal(ride.deps.recovering.current,false);
  if (resume) {
    assert.equal(ride.deps.ridingRef.current,true);
    assert.ok(ride.events.includes('resumed'));
    now+=7000;
    await ride.endRide();
  }
  assert.equal(ride.recaps.length,1);
  assert.equal(ride.recaps[0].startedAt,100);
  assert.equal(ride.recaps[0].seconds,resume ? 97 : 90);
  assert.equal(ride.recaps[0].defaultTitle,'Recovered');
  assert.deepEqual(ride.recaps[0].line,[[1,2],[3,4]]);
  assert.deepEqual(ride.haptics,[true]);
  assert.equal(ride.events.at(-1),'idle');
});

test('delete returns to an interactive map without a recap', async () => {
  const ride = recording();
  await ride.endRide(true);
  assert.deepEqual(ride.events, ['close','busy','draft','deleted','cleanup','idle']);
  assert.deepEqual(ride.stages,['finishing','stopped','prepared','deleted']);
  assert.deepEqual(ride.notifications,[]);
});

const active='active-ride:v1', draft='pending-ride-save:v1';
const saved={owner:'me',startedAt:100};
function journal() {
  const prefix=active+':100';
  const rows=new Map([
    [active,JSON.stringify(saved)], [draft,JSON.stringify({...saved,meters:300})],
    [prefix,'legacy'], [prefix+':batch:fg:1','samples'], [prefix+':unlock:1','unlocks'],
    [active+':1000:batch:fg:2','different ride'], [active+':parked:other','another rider'],
  ]);
  const store={
    getItem:async key=>rows.get(key)??null,
    getAllKeys:async()=>[...rows.keys()],
    multiGet:async keys=>keys.map(key=>[key,rows.get(key)??null]),
    removeItem:async key=>rows.delete(key),
    multiRemove:async keys=>keys.forEach(key=>rows.delete(key)),
  };
  return {store,rows};
}

test('only a verified archive entry for the same rider and session supersedes a leftover draft', async()=>{
  const {store,rows}=journal();
  const archive=rideArchive(store,'history',saved.owner);
  const detailKey='history:detail:one';
  const index=async()=>[{...saved,detailKey,deletedAt:123}];
  const find=()=>archivedRecording(saved.owner,rows.get(active),rows.get(draft),index,archive);
  await assert.rejects(find(),/Missing ride detail/);
  rows.set(detailKey,JSON.stringify({id:saved.startedAt,owner:'other'}));
  await assert.rejects(find(),/Missing ride detail/);
  rows.set(detailKey,JSON.stringify({id:saved.startedAt,owner:saved.owner,line:[[1,2],[3,4]]}));
  assert.deepEqual(await find(),saved);
  assert.equal(await archivedRecording(saved.owner,rows.get(active),rows.get(draft),async()=>[],archive),null);
  rows.delete(active);
  assert.deepEqual(await find(),saved);
  rows.set(active,JSON.stringify({...saved,startedAt:101}));
  assert.equal(await find(),null);
  rows.set(active,JSON.stringify({...saved,owner:'other'}));
  assert.equal(await find(),null);
});

test('journal cleanup can retry after storage failure and only removes the finished ride', async()=>{
  const {store,rows}=journal();
  const original=new Map(rows);
  await assert.rejects(clearSavedRecording({...store,multiRemove:async()=>{throw Error('Busy')}},saved),/Busy/);
  assert.deepEqual(rows,original);
  await Promise.all([clearSavedRecording(store,saved),clearSavedRecording(store,saved)]);
  assert.deepEqual([...rows.values()],['different ride','another rider']);
});

test('cleanup refuses mismatched pointers and protects a new active recording during a delayed write', async()=>{
  for (const changed of [{...saved,owner:'other'},{...saved,startedAt:101}]) {
    const {store,rows}=journal();
    rows.set(draft,JSON.stringify(changed));
    const original=new Map(rows);
    await assert.rejects(clearSavedRecording(store,saved),/Recording changed/);
    assert.deepEqual(rows,original);
  }
  const {store,rows}=journal();
  const replacement=JSON.stringify({...saved,startedAt:1000});
  await assert.rejects(clearSavedRecording({...store,multiRemove:async keys=>{
    await store.multiRemove(keys);
    rows.set(active,replacement);
  }},saved),/Recording changed/);
  assert.equal(rows.get(active),replacement);
  assert.equal(rows.get(active+':1000:batch:fg:2'),'different ride');
});

test('Back closes a new recap to the map once, while History and Share keep their own stack', () => {
  const code=app.slice(app.indexOf('  const closeLibrary ='),app.indexOf('  const openRide ='));
  const close=Function('finishedRecap','shareRide','rideMenu',`
    let libraryView='rides',recapRide={startedAt:42},notice=null,following=false;
    const rideKey=r=>r.startedAt,setRecentSave=v=>notice=v,setLibraryView=v=>libraryView=v,
      setFollow=v=>following=v,setRecapRide=v=>recapRide=v,setFinishedRecap=v=>finishedRecap=v,
      setShareRide=v=>shareRide=v,setRideMenu=v=>rideMenu=v;
    ${code}
    closeLibrary();
    return {libraryView,recapRide,notice,following,shareRide};
  `);
  const fresh=close({key:42,notify:true},null,null);
  assert.deepEqual(fresh,{libraryView:null,recapRide:null,notice:{key:42},following:true,shareRide:null});
  const reopened=close({key:42,notify:false});
  assert.equal(reopened.libraryView,null);
  assert.equal(reopened.notice,null);
  for(const source of [null,{key:43,notify:true}]) {
    const history=close(source);
    assert.equal(history.libraryView,'rides');
    assert.equal(history.recapRide,null);
    assert.equal(history.notice,null);
  }
  const share=close({key:42,notify:true},{startedAt:42});
  assert.equal(share.libraryView,'rides');
  assert.equal(share.shareRide,null);
  assert.equal(share.recapRide.startedAt,42);
  assert.equal(share.notice,null);
});

test('the saved notice opens the same ride without replaying the reward or another notice',()=>{
  const notice=app.slice(app.indexOf('        {savedRide &&'),app.indexOf('            <Text style={styles.savedNoticeText}'));
  const press=notice.slice(notice.indexOf('onPress={()=>{')+'onPress={()=>{'.length,notice.lastIndexOf('}}>'));
  const row={startedAt:100,meters:38700};
  const values=Function('savedRide',`
    let notice='live',source,recap,view;
    const rideKey=r=>r.startedAt,setRecentSave=v=>notice=v,setFinishedRecap=v=>source=v,
      setRecapRide=v=>recap=v,setLibraryView=v=>view=v;
    ${press}
    return {notice,source,recap,view};
  `)(row);
  assert.deepEqual(values,{notice:null,source:{key:100,notify:false},recap:row,view:'rides'});
  assert.match(app,/setTimeout\(\(\) => setRecentSave\(null\), 6000\)/);
  assert.doesNotMatch(press,/setFreshRecapKey/);
});

test('recap display is confirmed only by the native presentation of the newly saved ride',()=>{
  const modal=app.slice(app.indexOf('<Modal visible={libraryView !== null}'),app.indexOf('          const planner = plannerAfterLibrary.current;'));
  const show=Function('autoRecap','shareRide','libraryView','diagnostics',
    modal.slice(modal.indexOf('onShow={() => {')+'onShow={() => {'.length,modal.indexOf('}}\n')));
  const calls=[],diagnostics={record:stage=>calls.push(stage)};
  show(false,null,'rides',diagnostics);
  show(true,{},'rides',diagnostics);
  show(true,null,'settings',diagnostics);
  assert.deepEqual(calls,[]);
  show(true,null,'rides',diagnostics);
  assert.deepEqual(calls,['shown']);
});

test('malformed place history cannot break ride title creation',()=>{
  const source=app.slice(app.indexOf('function defaultRideTitle('),app.indexOf('function rideTitle('));
  const title=Function('distM',source+'return defaultRideTitle;')((a,b)=>Math.abs(a[0]-b[0]));
  const line=[[0,0],[200,0]];
  assert.equal(title(line,[{locality:33,point:line[0]},{locality:'oops',point:{}}]),null);
  assert.equal(title(line,[{locality:'Start',point:line[0]},{suburbName:'Finish',point:line[1]}]),'Start to Finish');
});

test('a slow save adds reassurance and clears its timer on unmount', async()=>{
  const {createRequire} = await import('node:module');
  const require = createRequire(import.meta.url);
  const part=app.slice(app.indexOf('function SavingRideStatus('),app.indexOf('function EncounterSwitch('));
  const {code}=require('@babel/core').transformSync(part,{configFile:false,babelrc:false,
    plugins:['@babel/plugin-transform-react-jsx']});
  let slow=false, expire, cleared, unmount;
  const render=Function('React','useState','useEffect','setTimeout','clearTimeout','Text','styles',code+'return SavingRideStatus;')(
    require('react'),()=>[slow,v=>{slow=v}],fn=>{unmount??=fn()},
    (fn,delay)=>{assert.equal(delay,4000);expire=fn;return 'timer'},id=>{cleared=id},'Text',{});
  assert.equal(render().props.children,'Saving ride…');
  expire();
  assert.match(render().props.children,/Keep JOYRYDE open/);
  unmount();
  assert.equal(cleared,'timer');
});
