import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const app = await readFile(new URL('../App.js', import.meta.url), 'utf8');
const source = app.slice(app.indexOf('function EncounterSwitch('), app.indexOf('function NavigationPanel('));
// Use the app's existing JSX transform and plain host elements, without a native map.
const {code} = require('@babel/core').transformSync(source, {
  configFile:false, babelrc:false, plugins:['@babel/plugin-transform-react-jsx'],
});
const hosts = ['View','Text','Pressable','Switch','SafeAreaView','ScrollView','ActivityIndicator','Svg','Path'];
const {SharingEye,RideSharingSheet,EncounterSwitch,groupPinInfo} = Function('React','styles','ui','StyleSheet', ...hosts,
  code + '\nreturn {SharingEye,RideSharingSheet,EncounterSwitch,groupPinInfo};')(require('react'), {}, {}, {}, ...hosts);
function controls(node) {
  if (Array.isArray(node)) return node.flatMap(controls);
  if (!node?.props) return [];
  return [node, ...controls(node.props.children)];
}
function menu({riding=true, sharing=false, blocked=false, inGroup=false, enabled=false, busy=false, reason, groupVisible=inGroup, groupStatus, encounterState, friendState}={}) {
  const events = [];
  const friends = {sharing, encounterState, paused:!!friendState && friendState!=='live', state:friendState || (sharing ? 'live' : 'off'), toggle:()=>events.push('share')};
  const props = {friends,riding,blocked,inGroup,groupVisible,reason,groupStatus};
  const eye = SharingEye({...props,onPress:()=>events.push('open')});
  const encounters = EncounterSwitch({...props,enabled,busy,onChange:v=>events.push(['encounters',v])});
  const sheet = RideSharingSheet({...props,encounters,dismiss:()=>events.push('close')});
  const switches = controls(sheet).filter(c=>c.type==='Switch').map(c=>c.props);
  assert.deepEqual(switches.map(c=>c.accessibilityLabel),['Share with friends','Rider encounters']);
  return {eye,sheet,events,share:switches[0],encounter:switches[1],
    color:controls(eye).find(c=>c.type==='Path').props.stroke};
}

test('solo and group eye taps open the same controls without sharing or changing a preference', () => {
  for (const inGroup of [false,true]) {
    const {eye,sheet,events,share,encounter,color} = menu({inGroup});
    eye.props.onPress();
    assert.deepEqual(events,['open']);
    assert.equal(color,inGroup ? '#69CCFF' : '#FF616D');
    encounter.onValueChange(true);
    assert.deepEqual(events,['open',['encounters',true]]);
    share.onValueChange(true);
    sheet.props.onAccessibilityEscape();
    assert.deepEqual(events,['open',['encounters',true],'share','close']);
  }
});

test('before a ride only the encounter preference can change', () => {
  const {events,share,encounter} = menu({riding:false});
  assert.equal(share.disabled,true);
  share.onValueChange(true);
  encounter.onValueChange(true);
  assert.deepEqual(events,[['encounters',true]]);
  assert.equal(menu({busy:true}).encounter.disabled,true);
  assert.match(app,/!riding && sharingControl/);
  assert.doesNotMatch(app,/accessibilityRole="switch" accessibilityLabel="Rider encounters"/);
});

test('hidden pins pause encounters without clearing preferences or disabling the stop switch', () => {
  const hidden = menu({inGroup:true,blocked:true,sharing:true,enabled:true});
  assert.equal(hidden.color,'#FF616D');
  assert.equal(hidden.encounter.value,true);
  assert.match(hidden.encounter.accessibilityHint,/Paused/);
  assert.equal(hidden.share.value,true);
  assert.equal(hidden.share.disabled,false);
  hidden.share.onValueChange(false);
  assert.deepEqual(hidden.events,['share']);
  const group = menu({inGroup:true,enabled:true});
  assert.equal(group.color,'#69CCFF');
  assert.match(group.encounter.accessibilityHint,/Ghost Mode/);
  group.encounter.onValueChange(false);
  assert.deepEqual(group.events,[['encounters',false]]);
});

test('the eye only reports matching after a successful encounter sample', () => {
  const state = options => menu({sharing:true, enabled:true, ...options});
  for (const [encounterState,expected] of [['gps',/accurate GPS/],['retry',/Reconnect/],
      ['connecting',/Connecting/],['matching',/Matching/]]) {
    const m = state({encounterState});
    assert.match(m.encounter.accessibilityHint,expected);
    assert.match(m.share.accessibilityHint,/live pin/);
  }
  assert.match(state({friendState:'retry',encounterState:'retry'}).share.accessibilityHint,/Retrying/);
  for (const [reason,expected] of [['gps',/GPS/],['loading',/Checking/],['zone',/privacy zone/i]]) {
    const m = state({blocked:true,reason,encounterState:'matching'});
    assert.match(m.encounter.accessibilityHint,expected);
    assert.match(m.share.accessibilityHint,expected);
    assert.equal(m.color,'#FF616D');
  }
});

test('group status distinguishes the 500 m meetup boundary from live, waiting, offline and private', () => {
  const group = (social={},sync={},meetup={},waiting=null) => {
    const info = groupPinInfo(social,sync,meetup,waiting);
    const {sheet,color} = menu({inGroup:true,groupVisible:Boolean(sync.visible),groupStatus:info.detail,...social});
    return {info,color,shown: controls(sheet).filter(x=>x.type==='Text').map(x=>[x.props.children].flat().join('')).join(' ')};
  };
  const approach = group();
  assert.match(approach.info.short,/Hidden.*500 m/);
  assert.match(approach.shown,/hidden until.*500 m/);
  assert.equal(approach.color,'#FF616D');
  assert.match(group({},{visible:true}).shown,/group can see/);
  assert.match(group({},{state:'offline'}).shown,/Reconnect/);
  assert.match(group({reason:'gps'}).shown,/Waiting for GPS/);
  assert.match(group({reason:'zone',blocked:true},{visible:true}).shown,/privacy zone/i);
  assert.doesNotMatch(group({},{},{catchUp:'rider'}).shown,/500 m/);
  assert.doesNotMatch(group({},{},{},{phase:'arrived'}).shown,/500 m/);
});
