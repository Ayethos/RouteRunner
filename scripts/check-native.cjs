// Exercise the real mod against a minimal template before renting a Mac.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const plugin=require('../plugins/with-ios-scene');
const config=plugin({name:'JOYRYDE',slug:'joyryde',ios:{}});
const run=contents=>config.mods.ios.appDelegate({...config,modResults:{language:'objcpp',contents},modRequest:{platform:'ios',modName:'appDelegate'}});
(async()=>{
  const sample='@implementation AppDelegate\n  self.moduleName = @"main";\n@end';
  const first=(await run(sample)).modResults.contents;
  assert.match(first,/automaticallyLoadReactNativeWindow = NO/);
  assert.equal((await run(first)).modResults.contents,first);
  await assert.rejects(async()=>run('unknown SDK template'),/UIScene/);
  assert.equal(require('react-native/package.json').version,'0.76.9');
  assert.match(require('expo/package.json').version,/^52\./);
  const cm=fs.readFileSync('codemagic.yaml','utf8');
  assert(!cm.includes('submit_to_app_store: true'));
  console.log('Scene mod, SDK and release checks passed');
})().catch(e=>{console.error(e);process.exitCode=1});
