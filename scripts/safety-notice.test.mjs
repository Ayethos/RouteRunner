import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptSafety, hasAccepted, noticeVersion, receiptKey, hasUnfinishedRide } from '../safetyNotice.js';

function storage() {
  const cache = new Map();
  return { getItem:async k=>cache.get(k)??null, setItem:async(k,v)=>cache.set(k,v),
    multiGet:async keys=>keys.map(k=>[k,cache.get(k)??null]) };
}
const receipt = {user_id:'A',version:noticeVersion,accepted_at:'2026-12-29T04:00:00Z'};
const offline = async () => { throw Error('offline'); };
test('guest notice is local, survives reopening and is separate from a signed-in rider', async () => {
  const store=storage();
  assert.equal(await hasAccepted(store,null,offline),false);
  await acceptSafety(store,null,offline);
  assert.equal(await hasAccepted(store,null,offline),true);
  assert.equal(await hasAccepted(store,'A',async()=>({ok:true,data:[]})),false);
});
test('acceptance only posts version and account, reuses server time and works on a second device',async()=>{
  const store=storage();
  let posts=0;
  const request=async(path,method,data)=>{
    assert.match(path,/^rider_safety_acceptances/);
    if(method==='POST'){
      assert.deepEqual(data,{user_id:'A',version:noticeVersion});
      posts++;
    }else assert.equal(method,'GET');
    return {ok:true,data:posts?[receipt]:[]};
  };
  assert.equal(await hasAccepted(store,'A',request),false);
  await acceptSafety(store,'A',request);
  assert.deepEqual(JSON.parse(await store.getItem(receiptKey('A'))),receipt);
  assert.equal(await hasAccepted(store,'A',offline),true);
  assert.equal(await hasAccepted(storage(),'A',request),true);
  assert.equal(posts,1);
});
test('an unreadable, stale, malformed or wrong-account record does not authorise entry',async()=>{
  const store=storage();
  for (const v of ['{',JSON.stringify({...receipt,user_id:'B'}),JSON.stringify({...receipt,version:'old'}),
    JSON.stringify({...receipt,accepted_at:'invalid'})]){
    await store.setItem(receiptKey('A'),v);
    assert.equal(await hasAccepted(store,'A',async()=>({ok:true,data:[]})),false);
  }
});
test('a duplicate requires the original receipt, and a failed write does not dismiss the gate',async()=>{
  const store=storage();
  const duplicate={status:409,data:{code:'23505'}};
  for(const fn of [offline,async()=>({ok:false}), async()=>({ok:true,data:[]}),
    async()=>({ok:true,data:[{...receipt,user_id:'B'}]}), async(_,method)=>method==='POST'?duplicate:{ok:true,data:[]}]){
    await assert.rejects(acceptSafety(store,'A',fn));
    assert.equal(await store.getItem(receiptKey('A')),null);
  }
  await acceptSafety(store,'A',async(_,method)=>method==='POST'?duplicate:{ok:true,data:[receipt]});
  assert.deepEqual(JSON.parse(await store.getItem(receiptKey('A'))),receipt);
  await assert.rejects(acceptSafety({setItem:offline},null,offline));
  await acceptSafety({setItem:offline},'A',async()=>({ok:true,data:[receipt]}));
});
test('only a matching active or pending ride can defer the notice and deferral never records acceptance',async()=>{
  for(const base of ['active-ride:v1','pending-ride-save:v1']){
    for (const owner of ['trail:account:v1:A','trail:guest:v1']){
      for(const key of [base,base+':parked:'+owner]){
        const store=storage();
        const user=owner.includes('guest')?null:'A';
        await store.setItem(key,JSON.stringify({owner,startedAt:100}));
        assert.equal(await hasUnfinishedRide(store,user),true);
        assert.equal(await hasUnfinishedRide(store,'B'),false);
        assert.equal(await store.getItem(receiptKey(user)),null);
        await store.setItem(key,JSON.stringify({owner,startedAt:-1}));
        assert.equal(await hasUnfinishedRide(store,user),false);
      }
    }
  }
});
