// A host departure is durable. A missed presence heartbeat must not veto it.
export function launchMode({started, armed, distance, speed, accuracy, age}) {
  if (started) return 'departed';
  if (armed && age >= 0 && age <= 5000 && distance > 55 && distance <= 350 &&
      speed >= 3 && accuracy > 0 && accuracy <= 25) return 'moving';
  return null;
}

// Keep the finish even on a loop. Approach points are private navigation inputs.
export function resumeStops(stops, progress, locate, pointAt) {
  const ahead = stops.slice(1,-1).map((point,index) => ({point, at:locate(point,index).meters}))
    .filter(stop => stop.at > progress.meters + 20);
  const anchor = progress.meters + 80;
  const join = progress.distance > 60 && (!ahead.length || ahead[0].at > anchor + 30)
    ? pointAt(anchor) : null;
  return [...(join ? [join] : []), ...ahead.map(stop => stop.point), stops.at(-1)];
}

export const centreCrop = {zoom:1, x:0, y:0};
const limit = (n, max) => Math.max(-max, Math.min(n, max));

export function photoFrame(aspect, width, height, crop = centreCrop) {
  const w = Math.max(width, height * aspect) * crop.zoom;
  const h = w / aspect;
  return {width:w, height:h, left:(width-w)/2 + limit(crop.x*width,(w-width)/2),
    top:(height-h)/2 + limit(crop.y*height,(h-height)/2)};
}

// Positions relative to the crop centre, in points. Store fractions for export.
export function moveCrop(base, from, to, aspect, width, height) {
  const zoom = Math.max(1, Math.min(5, base.zoom * (from.span ? to.span/from.span : 1)));
  const ratio = zoom/base.zoom;
  const frame = photoFrame(aspect,width,height,{...centreCrop,zoom});
  return {zoom,
    x:limit((base.x*width-from.x)*ratio + to.x,(frame.width-width)/2)/width,
    y:limit((base.y*height-from.y)*ratio + to.y,(frame.height-height)/2)/height};
}

// A live participant can lead without gaining the organiser's edit rights.
export function underway(plan) {
  return Boolean(plan?.started_at || plan?.attendance?.some(row =>
    row.active && row.status === 'riding' && row.gps !== 'lost'));
}

export function launchDelay(failures) {
  return [0, 3000, 7000, 15000][failures] ?? Infinity;
}

export function passedStop({distance, accuracy, gap, along, offset, error, stopError}) {
  if (!(accuracy > 0 && accuracy <= 30)) return false;
  if (![along,offset,error,stopError,distance].every(Number.isFinite) ||
      error>30 || stopError>50 || along<0 || offset<0) return false;
  return (distance <= 35 && Math.abs(along-offset)<=35+accuracy) || (gap > 0 && gap <= 10 && error <= 25 && stopError <= 50 &&
    along >= offset + 15 && along - offset <= 50 * gap + 60);
}

export function resumeScore(distance, meters, previous, dx, dy, fix) {
  const course = fix?.speed >= 3 && fix.accuracy <= 25 && fix.heading >= 0 &&
    fix.heading < 360 && Number.isFinite(fix.heading);
  const angle = course ? (Math.atan2(dx,dy) - fix.heading*Math.PI/180) : 0;
  const delta = meters - previous;
  return distance + 15*(1-Math.cos(angle)) +
    (previous > 0 ? Math.min(45,Math.abs(delta)/15) + (delta < -80 ? 35 : 0) : 0);
}

export function validCheckpoint(saved, owner, startedAt) {
  if (!saved || saved.owner !== owner || saved.startedAt !== startedAt) return null;
  if (saved.room) return saved.room.revision && saved.room.id ? saved : null;
  return Array.isArray(saved.stops) && saved.stops.length &&
    saved.stops.every(p=>Array.isArray(p) && p.length===2 && p.every(Number.isFinite)) ? saved : null;
}

export function locateOnRoute(point, lines, offsets, previous, windowMeters = 180, course) {
  const lonScale = 111_195 * Math.cos(point[1]*Math.PI/180);
  const project = ([lon, lat]) => [
    (((lon - point[0] + 540) % 360) - 180) * lonScale,
    (lat - point[1]) * 111_195,
  ];
  let nearest = { distance: Infinity, meters: previous };
  for (const [lineIndex, line] of lines.entries()) {
    let [ax, ay] = project(line[0]);
    for (let index = 1; index < line.length; index += 1) {
      const vertex = line[index];
      const [bx, by] = project(vertex);
      const dx = bx - ax;
      const dy = by - ay;
      const lengthSquared = dx * dx + dy * dy;
      const ratio = lengthSquared ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared)) : 0;
      const distance = Math.hypot(ax + ratio * dx, ay + ratio * dy);
      const [start, end] = [offsets[lineIndex][index - 1], offsets[lineIndex][index]];
      const meters = start + ratio * (end - start);
      if (course && Math.abs(meters - previous) <= windowMeters) {
        const score = resumeScore(distance,meters,previous,dx,dy,course);
        if (score < (nearest.score ?? Infinity)) nearest = { distance, meters, score, bearing:(Math.atan2(dx,dy)*180/Math.PI+360)%360 };
      } else if (!course && Math.abs(meters - previous) <= windowMeters && (distance < nearest.distance - 5 ||
          (distance <= nearest.distance + 5 && Math.abs(meters - previous) < Math.abs(nearest.meters - previous)))) {
        nearest = { distance, meters, bearing:(Math.atan2(dx,dy)*180/Math.PI+360)%360 };
      }
      [ax, ay] = [bx, by];
    }
  }
  return nearest;
}


// The server casts departure_at to timestamptz. Use its clock for instant rides,
// including after a slow routing request or when the organiser's clock drifts.
export function groupRoutePost(room, revision, route, meetup, departure) {
  if (departure && !(departure.getTime() > Date.now())) throw new Error('Choose a future time or turn off Set time.');
  return { room, revision, route, meetup, reviewed: true, departure_at: departure ? departure.toISOString() : 'now' };
}
