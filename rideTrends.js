import {rideRoads,awards,awardDates} from './riderStats';
export function trends(stats,roads,now=new Date(),saved=[]){
 const sorted=[...stats.history].sort((a,b)=>(a.startedAt??a.date)-(b.startedAt??b.date));
 const earned=awardDates(sorted),days=new Set(),counts=new Map();
 let current=0,last=0,streak=0;
 const time=new Date(now);time.setHours(0,0,0,0);
 const weeks=[0,0],periods=[0,0];
 const dateKey=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000;
 for(const r of sorted){
  const date=new Date(r.startedAt??r.date),km=(r.meters||0)/1000;
  const day=dateKey(date),age=dateKey(time)-day;
  const m=(time.getFullYear()-date.getFullYear())*12+time.getMonth()-date.getMonth();
  if(age>=0&&age<14)weeks[Math.floor(age/7)]+=km;
  if(m===0||m===1)periods[m]+=km;
  if(rideRoads(r)>0&&!days.has(day)){current=day===last+1?current+1:1;last=day;days.add(day);streak=Math.max(streak,current)}
  if(r.bikeId)counts.set(r.bikeId,(counts.get(r.bikeId)||0)+km);
 }
 const list=awards(stats,roads,saved).map(([title,detail,n,t],i)=>({title,detail,n,t,i,date:earned[i]}));
 return {weeks,periods,streak,counts,list,next:list.filter(x=>x.n<x.t).sort((a,b)=>b.n/b.t-a.n/a.t)[0]};
}
export function stopsForRide(line,distance){
 if(!line?.length||line.length<2)return [];
 // Subdivide at the largest deviation so hairpins survive the waypoint limit.
 let indices=[0,line.length-1];
 while(indices.length<12){
 let best=40,at=null;
 for(let j=1;j<indices.length;j++){
 const first=indices[j-1],last=indices[j],a=line[first],b=line[last];
 const x=(b[0]-a[0])*Math.cos(a[1]*Math.PI/180),y=b[1]-a[1];
 for(let i=first+1;i<last;i++){
 const p=line[i],dx=(p[0]-a[0])*Math.cos(a[1]*Math.PI/180),dy=p[1]-a[1];
 const t=Math.max(0,Math.min(1,(dx*x+dy*y)/(x*x+y*y||1)));
 const metres=distance(p,[a[0]+t*(b[0]-a[0]),a[1]+t*y]);
 if(metres>best){best=metres;at=i}
 }
 }
 if(at==null)break;
 indices.push(at);indices.sort((a,b)=>a-b);
 }
 return indices.map(i=>line[i]);
}
