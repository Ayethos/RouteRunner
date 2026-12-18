import React,{useEffect,useMemo,useState} from 'react';
import {View,Text,Pressable,TextInput,Alert,Image} from 'react-native';
import * as Location from 'expo-location';
import {ui,ink} from './Design';
import {hidden} from './privacyGeometry';
import {trends} from './rideTrends';
import {awards} from './riderStats';
import {Button} from './GroupTools';
const names=awards({total:{},records:{},months:new Map()},0).map(a=>a[0]);
export function FriendDashboard({row,request,rank,children}){
 const [shared,set]=useState(null);
 useEffect(()=>{let ok=true;request('extras:profile',{id:row.user_id}).then(v=>{if(ok)set(v)}).catch(()=>{if(ok)set({error:true})});return()=>{ok=false}},[request,row.user_id]);
 return <View style={ui.list}>
 <View style={ui.card}>{children}
 {rank&&<>
 <Text style={{color:rank.color,fontWeight:'800',fontSize:21}}>Level {rank.level} · {rank.name}</Text>
 <View style={{height:7,backgroundColor:ink.line,borderRadius:5}}><View style={{height:7,width:Math.min(100,100*(rank.progress||0))+'%',backgroundColor:rank.color,borderRadius:5}}/></View>
 <Text style={ui.detail}>{rank.xp} XP {rank.next?' · '+(rank.next.xp-rank.xp)+' XP to '+rank.next.name:''}</Text></>}</View>
 <View style={ui.card}><Text style={ui.title}>Shared highlights</Text>
 {shared?.km!=null&&<Text style={ui.label}>{shared.km} km · {shared.rides} rides</Text>}
 {shared?.awards?.map(i=><Text key={i} style={{color:ink.live,fontWeight:'700'}}>◆ {names[i]}</Text>)}
 {!shared?.awards?.length&&shared?.km==null&&<Text style={ui.detail}>{!shared?'Loading…':shared.error?'Profile unavailable':'No shared highlights yet.'}</Text>}</View>
 </View>
}
export function Bike({bike}){
 if(!bike)return null;
 return <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
 {bike.photo&&<Image source={{uri:'data:image/jpeg;base64,'+bike.photo}} style={{width:68,height:58,borderRadius:12}}/>}
 <View style={{flex:1}}><Text style={ui.detail}>Current motorcycle</Text><Text style={ui.title}>{bike.name||bike.model}</Text></View></View>
}
export function InsightsPanel({stats,rank,shelf,zones,request,collection}){
 const data=useMemo(()=>trends(stats,rank.roads,undefined,rank.ids),[stats,rank.roads,rank.ids]);
 const {weeks,periods,streak,list,next}=data;
 const [picking,togglePicker]=useState(false);
 const [goal,setGoal]=useState(String(shelf.data.goal||''));
 const [prefs,set]=useState(null),[busy,lock]=useState(false);
 const [place,result]=useState('');
 useEffect(()=>{if(!request)return;let alive=true;request('extras:profile',{}).then(v=>{if(alive)set(v)}).catch(()=>{});return()=>{alive=false}},[request]);
 const publish=async payload=>{
 lock(true);try{await request('extras:publish',payload);set(payload);Alert.alert('Saved','Friends see this snapshot until you update or clear it.')}catch{Alert.alert('Could not update highlights')}finally{lock(false)}
 };
 const lookup=async()=>{
 const cells=new Map();
 for(const ride of stats.history)for(const line of ride.unlockLines||[]){
 const p=line?.[Math.floor(line.length/2)];if(!Array.isArray(p)||hidden(zones,p))continue;
 const id=p.map(n=>n.toFixed(2)).join(',');
 const c=cells.get(id)||{n:0,p};c.n++;cells.set(id,c);
 }
 const top=[...cells.values()].sort((a,b)=>b.n-a.n).slice(0,8);
 if(!top.length)return result('No eligible road data yet.');
 const counts=new Map();
 lock(true);try{
 for(const {p,n} of top){
 const [loc]=await Location.reverseGeocodeAsync({longitude:p[0],latitude:p[1]});
 const suburb=loc?.district||loc?.city;
 if(suburb)counts.set(suburb,(counts.get(suburb)||0)+n)
 }
 result([...counts].sort((a,b)=>b[1]-a[1])[0]?.[0]||'No suburbs found.')
 }catch{Alert.alert('Location lookup unavailable')}finally{lock(false)}
 };
 if(collection&&!request)return null;
 if(collection)return <View style={ui.card}>
 <Pressable accessibilityRole="button" onPress={()=>togglePicker(v=>!v)} style={{minHeight:44,justifyContent:'center'}}>
 <Text style={ui.title}>Featured achievements {picking?'−':'+'}</Text></Pressable>
 {picking&&<>
 <Text style={ui.detail}>Select up to three for friends. Dates are estimated from saved rides.</Text>
 {list.filter(x=>x.n>=x.t).map(x=>{
 const selected=prefs?.awards?.includes(x.i);
 return <Pressable key={x.i} disabled={!prefs||busy} style={{minHeight:44,justifyContent:'center'}} onPress={()=>{
 const ids=prefs.awards||[];if(!selected&&ids.length>=3)return Alert.alert('Choose up to three');
 set({...prefs,awards:selected?ids.filter(i=>i!==x.i):[...ids,x.i]})
 }}><Text style={{color:selected?ink.navigation:ink.text}}>{selected?'★':'☆'}  {x.title}  {x.date}</Text></Pressable>})}
 <Button label={(prefs?.km!=null?'✓ ':'')+'Include total km and ride count'} disabled={!prefs||busy} onPress={()=>set({...prefs,km:prefs.km!=null?null:Math.round(stats.total.metres/1000)})}/>
 <Button label="Share highlights with friends" disabled={!prefs||busy} onPress={()=>publish({awards:prefs.awards||[],km:prefs.km!=null?Math.round(stats.total.metres/1000):null,rides:prefs.km!=null?stats.total.count:null})}/>
 <Button label="Clear shared highlights" disabled={busy} onPress={()=>publish({awards:[]})}/></>}
 </View>
 return <View style={ui.card}>
 <Text style={ui.title}>Monthly goal</Text>
 <View style={{flexDirection:'row',gap:8}}><TextInput style={[ui.action,{color:ink.text,flex:1}]} placeholder="Distance in km" placeholderTextColor={ink.muted} value={goal} onChangeText={v=>setGoal(v.replace(/\D/g,''))} maxLength={5} keyboardType="number-pad"/><Button label="Save" onPress={()=>shelf.save({goal:Number(goal)})}/></View>
 {shelf.data.goal>0&&<Text style={{color:ink.live}}>{periods[0].toFixed(1)} / {shelf.data.goal} km · {Math.floor(periods[0]*100/shelf.data.goal)}%</Text>}
 <Text style={ui.detail}>Last 7 days · {weeks[0].toFixed(1)} km vs {weeks[1].toFixed(1)} prior</Text>
 <Text style={ui.detail}>This month · {periods[0].toFixed(1)} km vs {periods[1].toFixed(1)} last month</Text>
 <Text style={ui.detail}>Longest discovery streak · {streak} days</Text>
 {next&&<Text style={{color:ink.navigation}}>Next · {next.title} · {next.detail}</Text>}
 {place?<Text style={ui.detail}>Most explored (estimate) · {place}</Text>:<Button disabled={!zones||busy} label="Find most explored suburb" onPress={()=>Alert.alert('Estimate your top suburb?','Look up up to eight busy areas outside privacy zones using device location services.',[{text:'Cancel'},{text:'Look up',onPress:lookup}])}/>}
 </View>
}
