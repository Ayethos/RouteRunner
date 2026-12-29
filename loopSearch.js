// A cache lives for one search only. Neither diagnostics nor persistent
// storage retain the origin, the waypoints, or the key.
export function makeLoopSearch({planRoadRoute,distM,trailCells,offsetPoint,routeOffsets,loopBacktracking}) {
async function findExploreLoop(here, minutes, unlocked, rotation, accepts, avoidTolls, search) {
  const radius = minutes * 190;
  const evaluate = async (heading, scale, spread) => {
    const reach = radius * scale;
    const waypoints = [here, offsetPoint(here, heading, reach), offsetPoint(here, heading + spread, minutes === 30 && spread > 100 ? reach * 0.65 : reach), here];
    let route;
    try {
      const key=JSON.stringify([avoidTolls,waypoints]);
      let pending=search.requests.get(key);
      if(!pending){
        pending=planRoadRoute(waypoints, true, true, avoidTolls,{signal:search.signal});
        search.requests.set(key,pending);
      }
      route=await pending;
      if(search.cancelled())return null;
    } catch (error) {
      if(search.cancelled())return null;
      search.failed = true;
      if ([401, 403, 429].includes(error.status)) search.stopped = true;
      return null;
    }
    if (!route.lines.length || !route.steps.length || !(route.seconds > 0)) return null;
    const { reverses, repeatRatio } = loopBacktracking(route);
    if (reverses || repeatRatio > 0.35) return null;
    const cells = trailCells(route.lines);
    if (cells.size < 4) return null;
    const novel = [...cells].filter((cell) => !unlocked.has(cell)).length / cells.size;
    const minutesOff = Math.abs(route.seconds / 60 - minutes) / minutes;
    const sealedPenalty = Math.min(2, route.unsealed / 1000);
    const meters = routeOffsets(route.lines).at(-1).at(-1);
    return { route, waypoints, novel, cells, minutesOff, sealedPenalty, meters, repeatRatio, scale };
  };
  const collect = async (headings, scales, spreads) => {
    if (search.stopped||search.cancelled()) return [];
    const attempts = await Promise.all(headings.map((heading, index) =>
      evaluate(heading + rotation, scales[index], spreads[index])));
    if(search.cancelled())return [];
    const valid = attempts.filter(Boolean);
    search.pool.push(...valid);
    return valid;
  };
  const minMinutes = minutes === 90 ? 79 : minutes * 0.7;
  const maxMinutes = minutes * 1.3;
  const withinRange = (candidates) => candidates.filter(({ route }) => {
    const duration = route.seconds / 60;
    return duration >= minMinutes && duration <= maxMinutes;
  });
  const adjustedScales = (candidates, defaults) => {
    if (!candidates.length) return defaults;
    const estimates = candidates.map(({ route, scale }) => scale * minutes * 60 / route.seconds).sort((a, b) => a - b);
    const typical = estimates[Math.floor(estimates.length / 2)];
    const scale = Math.min(1.6, Math.max(0.25, typical));
    return [scale * 0.85, scale, scale * 0.85, scale];
  };

  const reuse=withinRange(search.pool).filter(accepts).map(choice=>({
    ...choice,minutesOff:Math.abs(choice.route.seconds/60-minutes)/minutes
  }));
  if(reuse.length)return reuse;
  const first = await collect([0, 90, 180, 270], [0.85, 1.25, 0.85, 1.25], [65, 65, 65, 65]);
  const firstInRange = withinRange(first).filter(accepts);
  if (firstInRange.length) return firstInRange;
  const alternatives = await collect([45, 135, 225, 315],
    adjustedScales(first, [0.68, 0.95, 0.68, 0.95]), [80, 100, 80, 100]);
  const alternativesInRange = withinRange(alternatives).filter(accepts);
  if (alternativesInRange.length) return alternativesInRange;
  // Narrow wedges keep both stops on the same side of a river or coastline.
  const nearby = await collect([20, 110, 200, 290],
    adjustedScales([...first, ...alternatives], [0.75, 0.75, 0.75, 0.75]),
    [45, 45, 45, 45]);
  const nearbyInRange = withinRange(nearby).filter(accepts);
  if (nearbyInRange.length || minutes !== 30) return nearbyInRange;
  const local = await collect([65, 155, 245, 335], [0.35, 0.5, 0.65, 0.8], [110, 145, 110, 145]);
  return withinRange(local).filter(accepts);
}

function similarExploreLoops(a, b) {
  const overlap = [...a].filter((cell) => b.has(cell)).length;
  return overlap / Math.max(a.size, b.size) > 0.85;
}

return async function findExploreOverview(here, unlockedLines, previous, rotation, avoidTolls,modes,publish,cancelled,signal,measure=()=>{}) {
  const unlocked = trailCells(unlockedLines);
  const options = [];
  const search = { pool: [], requests:new Map(), signal, failed: false, stopped: false,cancelled:()=>cancelled()||signal?.aborted };
  const distinct = ({ cells }) =>
    ![...previous, ...options].some((option) => similarExploreLoops(cells, option.cells));
  const score = ({ novel, minutesOff, sealedPenalty, repeatRatio }) =>
    novel * 2 - minutesOff * 1.5 - sealedPenalty - repeatRatio * 5;
  for (const mode of modes) {
    if(search.cancelled())break;
    const start=Date.now(),before=search.requests.size;
    const candidates = await findExploreLoop(here, mode.minutes, unlocked, rotation, distinct, avoidTolls, search);
    measure({minutes:mode.minutes,requests:search.requests.size-before,elapsedMs:Date.now()-start,
      cancelled:Boolean(search.cancelled()),matches:candidates.length});
    if(search.cancelled())break;
    const best = candidates.sort((a, b) => score(b) - score(a))[0];
    if (best){options.push({ ...mode, ...best });publish(options)}
  }

  // A detour can turn a short search into a good medium ride (and vice versa).
  for (const mode of modes) {
    if(search.cancelled())break;
    if (options.some((option) => option.minutes === mode.minutes)) continue;
    const fallback = search.pool.filter(({ route }) => {
      const duration = route.seconds / 60;
      if (![30,60,90].includes(mode.minutes))return Math.abs(duration-mode.minutes)<=mode.minutes*.35;
      if (mode.minutes === 30) return duration >= 19 && duration <= 45;
      if (mode.minutes === 60) return duration > 45 && duration < 75;
      return duration >= 75 && duration <= 120;
    }).filter(distinct).map((candidate) => ({
      ...candidate, minutesOff: Math.abs(candidate.route.seconds / 60 - mode.minutes) / mode.minutes,
    })).sort((a, b) => score(b) - score(a))[0];
    const option = fallback ? { ...mode, ...fallback } : previous.find(({ minutes }) => minutes === mode.minutes);
    if (option) options.push(option);
  }
  return { options: options.sort((a, b) => a.minutes - b.minutes), failed: search.failed };
}

}

// Parked with the loop planner. The mobile app does not import this module.
export function makeTrailCells(distM) {
  return function trailCells(lines) {
    const cells = new Set();
    for (const line of lines) {
      for (let index = 1; index < line.length; index += 1) {
        const [lon, lat] = line[index - 1];
        const [nextLon, nextLat] = line[index];
        const deltaLon = ((nextLon - lon + 540) % 360) - 180;
        const samples = Math.max(1, Math.ceil(distM(line[index - 1], line[index]) / 65));
        for (let sample = 0; sample <= samples; sample += 1) {
          const ratio = sample / samples;
          const longitude = ((lon + deltaLon * ratio + 540) % 360) - 180;
          cells.add(`${Math.floor(longitude * 1000)},${Math.floor((lat + (nextLat - lat) * ratio) * 1000)}`);
        }
      }
    }
    return cells;
  };
}

export const LOOP_MODES = [
  { label: 'Short', minutes: 30, color: '#54FF91' },
  { label: 'Medium', minutes: 60, color: '#4BD9FF' },
  { label: 'Long', minutes: 90, color: '#FF526B' },
  { label: 'Adventure', minutes: 120, color: '#C59AFF' },
];

const MAIN_ROAD_CLASSES = new Set(['motorway', 'trunk', 'primary', 'secondary']);

export function loopBacktracking({ lines, legs, steps }, distM) {
  const seen = new Set();
  const pointKey = (point) => point.map((coordinate) => coordinate.toFixed(5)).join(',');
  let repeated = 0;
  let distance = 0;
  let previousEdge;
  let reverses = steps.some(({ type }) => type === 'TurnAroundLeft' || type === 'TurnAroundRight');

  for (const [legIndex, line] of lines.entries()) {
    const roadSteps = legs?.[legIndex]?.steps ?? [];
    let legStep = 0;
    for (let index = 1; index < line.length; index += 1) {
      const from = pointKey(line[index - 1]);
      const to = pointKey(line[index]);
      if (from === to) continue;
      const key = from < to ? `${from}|${to}` : `${to}|${from}`;
      const meters = distM(line[index - 1], line[index]);
      while (legStep + 1 < roadSteps.length && roadSteps[legStep + 1].from_index <= index - 1) legStep += 1;
      const mainRoad = MAIN_ROAD_CLASSES.has(roadSteps[legStep]?.road_class);
      if (previousEdge?.from === to && previousEdge.to === from && meters >= 5) reverses = true;
      if (seen.has(key)) repeated += meters * (mainRoad ? 0.25 : 1);
      seen.add(key);
      distance += meters;
      previousEdge = { from, to };
    }
  }
  return { reverses, repeatRatio: distance ? repeated / distance : 1 };
}
