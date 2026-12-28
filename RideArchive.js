import {display} from './display';
import {garageEnabled} from './drawerData';
import React,{useMemo,useState} from 'react';
import {View,Text,TextInput,Pressable,ScrollView} from 'react-native';
import {ui,ink} from './Design';
import {Choices} from './ShareCard';
const day=r=>new Date(r.startedAt??r.date);
const period=d=>d.getFullYear()*12+d.getMonth();
export function filtered(rides,state,title){
 const {q='',group,bike,range,calendar,month,date,favourite}=state;
 return rides.filter(r=>{
 const d=day(r),length=(r.meters||0)/(range?.endsWith(' mi')?1609.344:1000);
 return (!calendar||(period(d)===month&&(!date||date===d.getDate())))&&
 (!q||[title(r),r.bike,d.toLocaleDateString(),...(r.sessions||[]).map(s=>s.name)].join(' ').toLowerCase().includes(q.toLowerCase().trim()))&&
 (!group||(group==='All groups'?(r.groupRides?.length||r.sessions?.length):r.sessions?.some(s=>s.name===group)))&&
 (!bike||r.bike===bike)&&(!favourite||r.pinned)&&
 (!range||(range.startsWith('<')?length<20:range.startsWith('20')?length>=20&&length<=100:length>100))
 })
}
export function ArchiveFilters({rides,state,update,format}){
 const [open,toggle]=useState(false);
 const {q='',calendar,month=period(new Date()),date,favourite}=state;
 const change=a=>update({...state,...a});
 const start=new Date(Math.floor(month/12),month%12,1),n=new Date(start.getFullYear(),start.getMonth()+1,0).getDate();
 const rows=rides.filter(r=>period(day(r))===month),days=new Set(rows.map(r=>day(r).getDate()));
 const tools=[['range',['< 20','20–100','> 100'].map(x=>x+' '+display.distanceUnit)],...(garageEnabled?[['bike',rides.map(r=>r.bike)]]:[]),['group',['All groups',...rides.flatMap(r=>r.sessions?.map(s=>s.name)||[])]]];
 return <View style={{gap:9}}>
 <TextInput accessibilityLabel="Search ride history" style={[ui.action,{color:ink.text}]} placeholderTextColor={ink.muted} placeholder="Search rides or groups" value={q} onChangeText={q=>change({q})}/>
 <Choices items={['Calendar','★','Filters','Reset']} current={[calendar&&'Calendar',favourite&&'★',open&&'Filters']} choose={label=>label==='Reset'?(toggle(false),update({})):label==='Filters'?toggle(!open):label==='Calendar'?change({calendar:!calendar,month,date:null}):change({favourite:!favourite})}/>
 {calendar&&<View style={ui.card}>
 <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}>
 {[-1,0,1].map(k=>k?<Pressable accessibilityRole="button" accessibilityLabel={k<0?'Previous month':'Next month'} style={ui.action} key={k} onPress={()=>change({month:month+k,date:null})}><Text style={ui.label}>{k<0?'‹':'›'}</Text></Pressable>:<Text key={k} style={ui.title}>{start.toLocaleDateString(undefined,{month:'short',year:'numeric'})}</Text>)}</View>
 <View style={{flexDirection:'row',flexWrap:'wrap'}}>
 {'MTWTFSS'.split('').map((v,i)=><Text key={i} style={[ui.detail,{width:'14.28%',textAlign:'center'}]}>{v}</Text>)}
 {Array.from({length:n+(start.getDay()+6)%7},(_,i)=>{
 const num=i-(start.getDay()+6)%7+1;
 return <Pressable key={i} disabled={!days.has(num)} onPress={()=>change({date:date===num?null:num})} style={{width:'14.28%',height:39,justifyContent:'center',backgroundColor:date===num?'#154252':'transparent',borderRadius:12}}>
 <Text style={[ui.label,{color:days.has(num)?ink.navigation:'#86868E'}]}>{num>0?num:''}</Text></Pressable>
 })}
 </View>
 <Text style={ui.detail}>{rows.length} rides · {format(rows.reduce((sum,r)=>sum+(r.meters||0),0))} · {Math.round(rows.reduce((sum,r)=>sum+(r.seconds||0),0)/60)} min</Text>
 </View>}
 {open&&tools.map(([key,items])=><ScrollView horizontal key={key}><Choices items={[...new Set(items.filter(Boolean))]} current={state[key]} choose={v=>change({[key]:state[key]===v?null:v})}/></ScrollView>)}
 </View>
}
