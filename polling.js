// One in-flight refresh and one trailing wake-up. Broadcasts remain immediate,
// and a failed request backs off even if the transport still says connected.
export function visiblePoll(app, run, interval, random=Math.random) {
  let disposed=false, inFlight=false, queued=false, failures=0,timer;
  const visible=()=>!disposed && app.currentState==='active';
  async function refresh() {
    clearTimeout(timer);
    if (!visible())return;
    if (inFlight){queued=true;return}
    inFlight=true;
    try { failures=(await run())===false?failures+1:0 }
    catch { failures++ }
    finally {
      inFlight=false;
      if(visible()){
        const delay=interval();
        const wait=failures?Math.min(60000,delay*2**Math.min(failures,6))*(.85+.3*random()):queued?80:delay;
        timer=setTimeout(refresh,wait);
      }
      queued=false;
    }
  }
  const sub=app.addEventListener('change',state=>{
    clearTimeout(timer);
    if(state==='active'){failures=0;void refresh()}
  });
  void refresh();
  return {refresh,stop(){disposed=true;sub.remove();clearTimeout(timer)}};
}
