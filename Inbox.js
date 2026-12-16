import {useEffect,useState} from 'react';
import {AppState} from 'react-native';

// Supabase Phoenix v1 broadcast. Refresh signals only, never authoritative data.
export function watchInbox(url,key,session,{refresh,connected}){
 if(!session?.access_token)return ()=>{};
 const topic='realtime:joyryde-inbox:'+session.user.id;
 let dead=false,socket,retry,beat,ref=1,backoff=1500;
 function disconnect(){
   clearInterval(beat);clearTimeout(retry);connected(false);
   const old=socket;socket=null;old?.close();
 }
 function open(){
   if(dead||socket||AppState.currentState!=='active')return;
   const ws=socket=new WebSocket(url.replace(/^http/,'ws')+'/realtime/v1/websocket?apikey='+encodeURIComponent(key)+'&vsn=1.0.0');
   let last=Date.now();
   const send=(channel,event,payload)=>ws.send(JSON.stringify({topic:channel,event,payload,ref:String(ref++)}));
   const fail=()=>{
     if(socket!==ws)return;
     disconnect();
     if(!dead){retry=setTimeout(open,backoff);backoff=Math.min(backoff*2,30000)}
   };
   ws.onopen=()=>{
     if(socket!==ws)return;
     send(topic,'phx_join',{config:{private:true,broadcast:{self:false,ack:false},presence:{key:''},postgres_changes:[]},access_token:session.access_token});
     beat=setInterval(()=>{if(Date.now()-last>50000)fail();else if(ws.readyState===1)send('phoenix','heartbeat',{})},20000);
   };
   ws.onmessage=e=>{
     if(socket!==ws)return;
     let msg;try{msg=JSON.parse(e.data)}catch{return}
     last=Date.now();if(msg.topic!==topic)return;
     if(msg.event==='phx_reply'&&msg.payload?.status==='ok'){backoff=1500;connected(true);refresh()}
     else if(msg.event==='broadcast'&&msg.payload?.event==='refresh')refresh();
     else if(['phx_error','phx_close','phx_reply'].includes(msg.event))fail();
   };
   ws.onerror=ws.onclose=fail;
 }
 const sub=AppState.addEventListener('change',state=>state==='active'?open():disconnect());
 open();return()=>{dead=true;sub.remove();disconnect()};
}
export function useSummaries(request,enabled){
 const [rows,set]=useState({});
 useEffect(()=>{
 if(!enabled){set({});return}
 let active=true,loading=false;
 const load=async()=>{
 if(loading||AppState.currentState!=='active')return;
 loading=true;
 try{const data=await request('extras:summaries');if(active)set(data)}catch{if(active)set({})}finally{loading=false}
 };
 load();const timer=setInterval(load,15000);
 const sub=AppState.addEventListener('change',state=>{if(state==='active')load()});
 return()=>{active=false;clearInterval(timer);sub.remove()};
 },[request,enabled]);
 return rows;
}
