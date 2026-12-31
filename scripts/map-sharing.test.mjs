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
const {SharingEye,RideSharingSheet,EncounterSwitch} = Function('React','styles','ui','StyleSheet', ...hosts,
  code + '\nreturn {SharingEye,RideSharingSheet,EncounterSwitch};')(require('react'), {}, {}, {}, ...hosts);
function controls(node) {
  if (Array.isArray(node)) return node.flatMap(controls);
  if (!node?.props) return [];
  return [node, ...controls(node.props.children)];
}
function menu({riding=true, sharing=false, blocked=false, inGroup=false, enabled=false, busy=false}={}) {
  const events = [];
  const friends = {sharing, state:sharing ? 'live' : 'off', toggle:()=>events.push('share')};
  const props = {friends,riding,blocked,inGroup,groupVisible:inGroup};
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
