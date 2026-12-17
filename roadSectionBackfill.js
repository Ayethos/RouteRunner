import { buildRoadSections } from './roadSections.js';

const EARTH_METERS_PER_DEGREE = 111_195;
const CELL_SIZE = 80;
const MAX_MATCH_DISTANCE = 14;
const AMBIGUITY_MARGIN = 3;
const SAMPLE_SPACING = 12;

const DRIVABLE = new Set([
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified',
  'residential', 'living_street', 'motorway_link', 'trunk_link', 'primary_link',
  'secondary_link', 'tertiary_link',
]);

// Use a regional Overpass export with "out geom" so coordinates and node IDs
// stay paired. Shared node IDs, rather than crossing lines, define junctions.
export function readRoadNetwork(data) {
  const ways = [];
  const coordinates = new Map();
  for (const way of data.elements ?? []) {
    if (way.type !== 'way' || !DRIVABLE.has(way.tags?.highway) || !Array.isArray(way.nodes) ||
        way.nodes.length < 2 || way.nodes.length !== way.geometry?.length) continue;
    const access = way.tags.motor_vehicle ?? way.tags.vehicle ?? way.tags.access;
    if (access === 'private' || access === 'no' ||
        !way.geometry.every((point) => Number.isFinite(point?.lon) && Number.isFinite(point?.lat))) continue;
    ways.push({ nodes: way.nodes });
    way.nodes.forEach((node, index) => {
      const { lon, lat } = way.geometry[index];
      coordinates.set(String(node), [lon, lat]);
    });
  }
  return { ways, coordinates };
}

function localProjection(origin) {
  const lonScale = EARTH_METERS_PER_DEGREE * Math.cos(origin[1] * Math.PI / 180);
  return ([lon, lat]) => [
    (((lon - origin[0] + 540) % 360) - 180) * lonScale,
    (lat - origin[1]) * EARTH_METERS_PER_DEGREE,
  ];
}

function indexRoads(sections, coordinates, project) {
  const cells = new Map();
  const lengths = new Map();
  for (const section of sections) {
    let from = project(coordinates.get(section.nodes[0]));
    let offset = 0;
    for (const node of section.nodes.slice(1)) {
      const to = project(coordinates.get(node));
      const delta = [to[0] - from[0], to[1] - from[1]];
      const length = Math.hypot(...delta);
      if (length > 0) {
        const edge = { from, delta, length, offset, id: section.id };
        const keys = new Set();
        const samples = Math.ceil(length / (CELL_SIZE / 2));
        for (let sample = 0; sample <= samples; sample += 1) {
          const ratio = sample / samples;
          const x = Math.floor((from[0] + delta[0] * ratio) / CELL_SIZE);
          const y = Math.floor((from[1] + delta[1] * ratio) / CELL_SIZE);
          keys.add(`${x},${y}`);
        }
        for (const key of keys) {
          const edges = cells.get(key) ?? [];
          edges.push(edge);
          cells.set(key, edges);
        }
      }
      offset += length;
      from = to;
    }
    lengths.set(section.id, offset);
  }
  return { cells, lengths };
}

function matchSample(point, heading, cells) {
  const [x, y] = point.map((axis) => Math.floor(axis / CELL_SIZE));
  const candidates = new Map();
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (const edge of cells.get(`${x + dx},${y + dy}`) ?? []) {
        const [vx, vy] = edge.delta;
        const alignment = Math.abs((heading[0] * vx + heading[1] * vy) / edge.length);
        if (alignment < 0.8) continue;
        const along = ((point[0] - edge.from[0]) * vx + (point[1] - edge.from[1]) * vy) / edge.length;
        if (along < -3 || along > edge.length + 3) continue;
        const clamped = Math.max(0, Math.min(edge.length, along));
        const distance = Math.hypot(point[0] - edge.from[0] - vx * clamped / edge.length,
          point[1] - edge.from[1] - vy * clamped / edge.length);
        if (distance > MAX_MATCH_DISTANCE || distance >= (candidates.get(edge.id)?.distance ?? Infinity)) continue;
        candidates.set(edge.id, { id: edge.id, position: edge.offset + clamped, distance, alignment });
      }
    }
  }
  const [closest, second] = [...candidates.values()].sort((a, b) => a.distance - b.distance);
  if (!closest || (second && second.distance - closest.distance < AMBIGUITY_MARGIN)) return null;
  return closest;
}

function unionLength(intervals) {
  let total = 0;
  let end = 0;
  for (const [from, to] of intervals.sort((a, b) => a[0] - b[0])) {
    total += Math.max(0, to - Math.max(from, end));
    end = Math.max(end, to);
  }
  return total;
}

// Preview-only. The caller retains all original lines, including unmatched ones.
export function previewRoadBackfill(lines, network, repair) {
  const { ways, coordinates, sections } = network;
  const origin = coordinates.values().next().value;
  if (!origin) throw new Error('No drivable road geometry in this extract');
  const project = localProjection(origin);
  const { cells, lengths } = indexRoads(sections ?? buildRoadSections(ways), coordinates, project);
  const coverage = new Map(), anchors = new Map();
  let unmatchedMeters = 0;
  for (const line of lines) {
    for (let index = 1; index < line.length; index += 1) {
      const from = project(line[index - 1]);
      const to = project(line[index]);
      const delta = [to[0] - from[0], to[1] - from[1]];
      const distance = Math.hypot(...delta);
      if (!distance) continue;
      const heading = delta.map((axis) => axis / distance);
      const slices = Math.ceil(distance / SAMPLE_SPACING);
      const traveled = distance / slices;
      for (let sample = 0; sample < slices; sample += 1) {
        const center = from.map((axis, dimension) => axis + heading[dimension] * traveled * (sample + 0.5));
        const match = matchSample(center, heading, cells);
        if (!match) {
          unmatchedMeters += traveled;
          continue;
        }
        const half = traveled * match.alignment / 2;
        const interval = [Math.max(0, match.position - half), Math.min(lengths.get(match.id), match.position + half)];
        const intervals = coverage.get(match.id) ?? [];
        if (repair && match.distance <= 3 && match.alignment >= 0.93) {
          if (!anchors.has(match.id)) anchors.set(match.id, []);
          anchors.get(match.id).push(interval);
        }
        intervals.push(interval);
        coverage.set(match.id, intervals);
      }
    }
  }
  if (repair) verifyHoles(anchors, repair.traces, cells, project, network, coverage, repair.repairs);
  return {
    sections: [...coverage.entries()].map(([id, intervals]) => ({
      id, coveredMeters: unionLength(intervals), sectionMeters: lengths.get(id),
    })),
    unmatchedMeters,
  };
}

// Clip by distance along the mapped section, retaining every bend.
function clippedRoad(nodes, coordinates, project, start, end) {
  const line = [];
  let offset = 0;
  for (let i = 1; i < nodes.length && offset < end; i++) {
    const a = coordinates.get(nodes[i-1]), b = coordinates.get(nodes[i]);
    const p = project(a), q = project(b);
    const length = Math.hypot(q[0]-p[0], q[1]-p[1]);
    const at = d => a.map((v,j) => v + (b[j]-v)*(d-offset)/length);
    if (length && offset+length > start) {
      if (!line.length) line.push(at(start));
      line.push(end >= offset+length ? b : at(end));
    }
    offset += length;
  }
  return line;
}

function verifyHoles(anchors, traces, cells, project, network, coverage, repairs) {
  const holes = new Map();
  for (const [id, intervals] of anchors) {
    const runs = [];
    for (const [a,b] of intervals.sort((x,y)=>x[0]-y[0])) {
      const last = runs.at(-1);
      if (last && a <= last[1]+0.1) last[1] = Math.max(last[1],b);
      else runs.push([a,b]);
    }
    for (let i=1; i<runs.length; i++) {
      const [left,a] = runs[i-1], [b,right] = runs[i];
      if (a-left<6 || right-b<6 || b-a<2 || b-a>70) continue;
      if (!holes.has(id)) holes.set(id,[]);
      holes.get(id).push({a,b});
    }
  }
  if (!holes.size) return;
  // Never pool observations across rides, reversals or GPS dropouts.
  for (const trace of traces) {
    let run;
    for (let i=1; i<trace.length; i++) {
      const p=project(trace[i-1]), q=project(trace[i]);
      const dx=q[0]-p[0], dy=q[1]-p[1], d=Math.hypot(dx,dy);
      if (!(d>=1 && d<=38)) { run=null; continue; }
      const heading=[dx/d,dy/d];
      const [u,m,v]=[p,[p[0]+dx/2,p[1]+dy/2],q].map(x=>matchSample(x,heading,cells));
      if (!u || !holes.has(u.id) || [u,m,v].some(x=>x?.id!==u.id || x.distance>9 || x.alignment<0.90)
          || Math.abs(Math.abs(v.position-u.position)-d)>d*0.15) {
        run=null;
        continue;
      }
      const direction=Math.sign(v.position-u.position);
      if (run?.id!==u.id || run.direction!==direction || Math.abs(run.end-u.position)>1) {
        run={id:u.id,direction,start:u.position,steps:0};
      }
      run.end=v.position;
      if (++run.steps<2) continue;
      for (const gap of holes.get(u.id)) {
        if (Math.min(run.start,run.end)<=gap.a-2 && Math.max(run.start,run.end)>=gap.b+2) gap.verified=true;
      }
    }
  }
  for (const {id,nodes} of network.sections) {
    for (const {a,b,verified} of holes.get(id) ?? []) {
      if (!verified) continue;
      repairs.push(clippedRoad(nodes,network.coordinates,project,a-1,b+1));
      coverage.get(id).push([a,b]);
    }
  }
}
