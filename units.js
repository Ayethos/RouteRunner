export function unitsFor(locale) {
  const region=locale.split(/[-_@]/).slice(1).find(part=>/^[A-Z]{2}$/.test(part));
  const useMiles=region==='US'||region==='GB';
  const distanceUnit=useMiles?'mi':'km', speedUnit=useMiles?'mph':'km/h';
  const distanceValue=meters=>meters/(useMiles?1609.344:1000);
  const speedValue=mps=>Math.max(0,(mps||0)*(useMiles?2.236936292:3.6));
  const distance=(meters,digits=1)=>distanceValue(meters).toFixed(digits)+' '+distanceUnit;
  const formatDistance=meters=>distance(meters,2);
  const formatSpeed=mps=>Math.round(speedValue(mps))+' '+speedUnit;
  const formatTurnDistance=meters=>{
    const d=Math.max(0,meters);
    if(useMiles&&d<160.9344)return Math.round(d/9.144)*10+' yd';
    if(!useMiles&&d<1000)return Math.round(d/10)*10+' m';
    return distance(d);
  };
  const describe=text=>useMiles?text.replace(/([0-9,]+) km\b/g,(_,n)=>distance(Number(n.replace(/,/g,''))*1000)) : text;
  return {useMiles,distanceUnit,speedUnit,distanceValue,speedValue,distance,formatDistance,formatSpeed,formatTurnDistance,describe};
}
