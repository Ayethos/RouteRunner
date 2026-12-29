import { recoveryWindow, protectHistory, partitionRides, deleteRecording, restoreRecording, addRecording } from './deletedRides';
import { freshGroupFix, gpsHelp, waitForGroupGps } from './groupGps';
import {makeLoopSearch} from './loopSearch';
import {display} from './display';
import {garageEnabled} from './drawerData';
import {rideArchive,batchJournal} from './rideStorage';
import {coveredPoint,supportedCell,coverageStatus,coverageMessage} from './roadCoverage';
import {registerPush,currentNotice} from './pushRegistration';
import { localKeys, readRiderArchive, migrateRides, consentSince, permittedFix, rideBatches } from './riderPrivacy';
import PrivacyLink from './PrivacyLink';
import { groupChannel, speedSample, routeEvidence, arrivalConfirmed, paceFactor, interceptMeters } from './rideReliability';
import { acceptedFriends, roadXP, creditVerified, rideRoads } from './riderStats';
import { groupRoutePost, underway, launchDelay, passedStop, locateOnRoute, validCheckpoint, launchMode, resumeStops, centreCrop, moveCrop } from './rideFlow';
import { rideZoom, rideCameraTimer, returnDelay, courseHeading } from './rideCamera';
import {Extras,Favourites,Rewards,useRideRewards,useProgression,useExperience} from './Experience';
import {pauseSample} from './experienceData';
import {useLocalExplore,Suburbs} from './LocalExplore';
import {Composer,useReminders,refreshReminders} from './Activity';
import SideMenu, { useAwardBadge } from './SideMenu';
import { unreadTotal } from './drawerData';
import {ArchiveFilters,filtered} from './RideArchive';
import {stopsForRide} from './rideTrends';
import {useSummaries} from './Inbox';
import {Tool,Icon,Preview,Loops,useGuidance} from './RideControls';
import { fc, routeShape, routeTiles, routeZoomBand } from './routeRendering';
import {Results} from './GroupTools';
import {useInvite,useGroupMap,GroupMarker} from './GroupMap';
import {Insights,Playback} from './Recap';
import {newTelemetry,sample,withinLeg,groupsAtFinish,exportZones,statsFor} from './rideInsights';
import {ShareCard,Choices} from './ShareCard';
import {shareReplay} from './replayGif';
import RiderDashboard, { Star, useRiderShelf } from './RiderDashboard';
import { pausedDuration, readBatches, reconcileRecorder, combineFixes } from './rideRecovery';
import { ink, ui, BackButton, BackSurface, feedback, StateCard, Reveal, useNestedBack } from './Design';
import { useZones, ZoneEditor } from './PrivacyZones';
import { protectedPlan, publicLines } from './privacyGeometry';
import { useRoomRide, riderPhase } from './RidingGroups';
import { useLiveGroup } from './LiveGroup';
import { indexJunctionTrails, junctionTilesEnabled, loadJunctionTile, indexRepairTraces, verifyJunctionTile } from './junctionRollout';
import { appendUnique, discoveryWindow, readyBatch, resolveDiscovery } from './discoveryRecovery';
import { JUNCTION_ID_PREFIX } from './junctionTiles';
import { loadExplorationRegions, pointsInRegion, countRegionRoads } from './explorationRegions';
import AccountGate from './AccountGate';
import { FriendsPanel, RideEncounters, useFriendSharing } from './Friends';
import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { Switch, AppState, AccessibilityInfo, ActivityIndicator, Keyboard, KeyboardAvoidingView, Linking, View, Text, Pressable, StyleSheet, Alert, SafeAreaView, Modal, ScrollView, FlatList, Platform, TextInput, NativeModules, Image, useWindowDimensions } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { StatusBar } from 'expo-status-bar';
import { BlurView } from 'expo-blur';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { useKeepAwake } from 'expo-keep-awake';
import * as TaskManager from 'expo-task-manager';
import * as ImagePicker from 'expo-image-picker';
import * as MediaLibrary from 'expo-media-library';
import * as FileSystem from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as Sharing from 'expo-sharing';
import Svg, { Path, Polyline } from 'react-native-svg';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import AsyncStorage from '@react-native-async-storage/async-storage';
import MapLibreGL from '@maplibre/maplibre-react-native';

// ---- Design tokens -------------------------------------------------------
const PINK = ink.primary;
const PANEL = 'rgba(20,20,22,0.92)';

const MAP_STYLES = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/positron',
};
const MAP_THEME_KEY = 'map-theme:v1';
const SIMPLIFIED_MAP_KEY = 'simplified-map:v1';
const SHOW_DISCOVERED_ROADS_KEY = 'show-discovered-roads:v1';

function styleBasemap(style, dark) {
  if (style?.version !== 8 || !style.sources || !Array.isArray(style.layers)) throw new Error('Invalid map style');
  const fills = dark
    ? { water: '#182330', park: '#171f1c', landcover: '#161b20', landuse: '#14171d', building: '#242831' }
    : { water: '#808b96', park: '#abadb0', landcover: '#a8acaf', landuse: '#a8acaf', building: '#92979d' };
  return {
    ...style,
    layers: style.layers.flatMap((layer) => {
      const source = layer['source-layer'];
      const paint = { ...layer.paint };
      if (layer.type === 'background') paint['background-color'] = dark ? '#000000' : '#a1a5aa';
      if (layer.type === 'fill' && fills[source]) paint['fill-color'] = fills[source];
      if (layer.type === 'line' && source === 'waterway') paint['line-color'] = fills.water;
      if (layer.type === 'symbol' && source === 'transportation_name' && layer.layout?.['text-field']) {
        paint['text-color'] = dark?'#CED6E2':'#252831';
        paint['text-halo-color'] = dark?'#06090D':'#ffffff';
        paint['text-halo-width'] = 1.15;
      }
      if (layer.type === 'line' && source === 'transportation' && /^(highway_|tunnel_motorway_)/.test(layer.id)) {
        paint['line-color'] = layer.id.endsWith('_casing') ? '#858a91' : dark ? '#707988' : '#ffffff';
      }
      const styled = { ...layer, paint };
      if (layer.id !== 'highway_minor') return [styled];
      return [{
        ...styled,
        id: 'joyryde-minor-road-casing',
        paint: {
          ...paint,
          'line-color': '#858a91',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.5, 16, 4.5, 20, 12],
        },
      }, styled];
    }),
  };
}

function simplifyMapStyle(style) {
  if (style?.version !== 8 || !style.sources || !Array.isArray(style.layers)) {
    throw new Error('Invalid map style');
  }
  const hideLayers = new Set(['road_area_pier', 'road_pier', 'road_oneway', 'road_oneway_opposite']);
  const publicRoads = ['!', ['in', ['get', 'class'], ['literal', ['service', 'path', 'track']]]];
  return {
    ...style,
    layers: style.layers.filter((layer) =>
      !['building', 'poi'].includes(layer['source-layer']) && !hideLayers.has(layer.id))
      .map((layer) => !['transportation', 'transportation_name'].includes(layer['source-layer']) ? layer : {
        ...layer,
        filter: layer.filter ? ['all', layer.filter, publicRoads] : publicRoads,
      }),
  };
}

const PROFILE_KEY = 'rider-profile:v1';
const supportEmail = process.env.EXPO_PUBLIC_JOYRYDE_SUPPORT_EMAIL?.trim() || 'support@joyrydeapp.com';
const openSupport = () => {
  if (!supportEmail) return;
  void Linking.openURL(`mailto:${supportEmail}`).catch(() => {
    Alert.alert('Contact JOYRYDE support', supportEmail);
  });
};
const ROAD_RANKS = [
  { name: 'Squid', xp: 0, color: '#b6bacc' },
  { name: 'L-Plate Legend', xp: 100, color: '#70d4ff' },
  { name: 'Servo Regular', xp: 300, color: '#82ecb3' },
  { name: 'Sunday Menace', xp: 650, color: '#ff85cb' },
  { name: 'Curb Goblin', xp: 1150, color: '#c8a2ff' },
  { name: 'Detour Dealer', xp: 1850, color: '#76dce4' },
  { name: 'Dead End Magnet', xp: 2800, color: '#a2ed8d' },
  { name: 'Backroad Bandit', xp: 4100, color: '#ffb283' },
  { name: 'Hinterland Hooligan', xp: 5800, color: '#84b2ff' },
  { name: 'Canyon Creature', xp: 8000, color: '#ff85cb' },
  { name: 'Oracle', xp: 11000, color: '#f3c092' },
  { name: 'Freeroamer', xp: 15000, color: '#ffd47e' },
];

function rideRank(xp) {
  const index = ROAD_RANKS.reduce((level, rank, position) => rank.xp <= xp ? position : level, 0);
  const rank = ROAD_RANKS[index];
  const next = ROAD_RANKS[index + 1];
  const progress = next ? (xp - rank.xp) / (next.xp - rank.xp) : 1;
  return { ...rank, xp, level: index + 1, next, progress };
}

function profilePhotoUri(file) {
  return FileSystem.documentDirectory && /^rider-avatar-\d+\.(jpg|png|webp|heic)$/.test(file ?? '')
    ? FileSystem.documentDirectory + file : null;
}

async function friendAvatarThumbnail(uri) {
  const { width, height } = await new Promise((resolve, reject) => {
    Image.getSize(uri, (width, height) => resolve({ width, height }), reject);
  });
  const resize = width >= height ? { width: Math.min(160, width) } : { height: Math.min(160, height) };
  const thumbnail = await manipulateAsync(uri, [{ resize }], { base64: true, compress: 0.65, format: SaveFormat.JPEG });
  try {
    if (!thumbnail.base64 || thumbnail.base64.length > 98304) throw new Error('Profile thumbnail unavailable');
    return thumbnail.base64;
  } finally {
    if (thumbnail.uri !== uri) void FileSystem.deleteAsync(thumbnail.uri, { idempotent: true }).catch(() => {});
  }
}

const discoveryWrites = { current: Promise.resolve() };

function readDiscovery(raw) {
  const data = raw ? JSON.parse(raw) : {};
  return Array.isArray(data)
    ? { lines: data, roadIds: [], pending: [] }
    : { lines: data.lines ?? [], roadIds: data.roadIds ?? [], pending: data.pending ?? [] };
}

async function loadDiscovery(key) {
  await discoveryWrites.current;
  const data = readDiscovery(await AsyncStorage.getItem(key));
  // Old 'free' batches were sampled with the map open outside a recording.
  return {...data, pending:rideBatches(data.pending)};
}
const MATCH_INTERVAL_MS = 30_000;
const LIVE_SPEED_MAX_AGE_MS = 3000;

function stoppedRidePrompt(stop, reading, now, arrived, navigating) {
  if (now - stop.checkedAt > LIVE_SPEED_MAX_AGE_MS) stop.since = null;
  stop.checkedAt = now;
  if (!reading || now - reading.timestamp > LIVE_SPEED_MAX_AGE_MS) {
    stop.since = null;
    return null;
  }
  if (reading.speed > 1) {
    stop.since = null;
    if (reading.speed >= 2) stop.dismissed = false;
    return null;
  }
  stop.since ??= now;
  if (stop.dismissed) return null;
  const elapsed = now - stop.since;
  if (arrived && elapsed >= 5000) return 'arrival';
  if (!navigating && elapsed >= 300_000) return 'stationary';
  return null;
}

function liveSpeedSample(location, rideStart, now) {
  const { speed, accuracy } = location.coords;
  if (!Number.isFinite(speed) || speed < 0 || speed > 115 || !(accuracy > 0 && accuracy <= 30) ||
      !Number.isFinite(location.timestamp) || location.timestamp < rideStart ||
      now - location.timestamp > LIVE_SPEED_MAX_AGE_MS) return null;
  return { speed, timestamp: location.timestamp };
}
const GEOAPIFY_TEST_KEY = process.env.EXPO_PUBLIC_GEOAPIFY_TEST_KEY?.trim();
const BACKGROUND_TASK = 'route-runner-ride-location';
const ACTIVE_RIDE_KEY = 'active-ride:v1';
const PENDING_RIDE_SAVE_KEY = 'pending-ride-save:v1';
const rideLocationKey = (startedAt) => `${ACTIVE_RIDE_KEY}:${startedAt}`;

const journal=batchJournal(AsyncStorage);
let backgroundWrites = Promise.resolve();
let activeChannel;
TaskManager.defineTask(BACKGROUND_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  const write = backgroundWrites.then(async () => {
    const raw = await AsyncStorage.getItem(ACTIVE_RIDE_KEY);
    if (!raw) return;
    const session = JSON.parse(raw);
    if (!session.owner) return;
    const since = consentSince(await AsyncStorage.getItem(localKeys(session.owner).DISCOVERY_PERMISSION_KEY).catch(()=>null));
    const locations = data.locations.filter(location => location?.coords && Number.isFinite(location.timestamp) &&
      location.timestamp >= session.startedAt && location.timestamp <= Date.now()+1000).map(fix=>({...fix,discoveryEnabled:permittedFix(fix,since,session.startedAt)}));
    if (!locations.length) return;
    const first = locations[0].timestamp;
    const last = locations.at(-1).timestamp;
    const key = `${rideLocationKey(session.startedAt)}:batch:${first}:${last}:${locations.length}`;
    await journal.append(rideLocationKey(session.startedAt),key,locations);
    return {session, locations};
  });
  backgroundWrites = write.catch(() => {});
  const recorded = await write;
  // Network latency must never hold the location journal's write lock.
  if (recorded) await activeChannel?.deliver(recorded.session, recorded.locations).catch(() => {});
});

// ---- Helpers -------------------------------------------------------------
const toRad = (d) => (d * Math.PI) / 180;
function distM(a, b) {
  const R = 6371000;
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const LIVE_DISCOVERY_MAX_POINTS = 1200;

function appendLiveDiscoveryFix(trail, { coords, timestamp }, startedAt) {
  const { longitude, latitude, accuracy } = coords;
  if (!Number.isFinite(timestamp) || timestamp < startedAt ||
      !(accuracy > 0 && accuracy <= 30) ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      !Number.isFinite(latitude) || Math.abs(latitude) > 90) return trail;

  const previous = trail.startedAt === startedAt ? trail : { startedAt, lines: [], size: 0 };
  const { lastFixAt, lines, size } = previous;
  if (timestamp <= lastFixAt) return trail;
  const tail = lines.at(-1);
  const lastPoint = tail?.at(-1);
  const point = [longitude, latitude];
  const distance = lastPoint ? distM(lastPoint, point) : Infinity;
  const disconnected = !lastPoint || timestamp - lastFixAt > 8_000 || distance > 200 ||
    Math.abs(longitude - lastPoint[0]) > 180;

  // Keep the last fix time current while stopped, without redrawing for GPS jitter.
  if (!disconnected && distance < 5) return { ...previous, lastFixAt: timestamp };

  const keepTail = disconnected && tail?.length === 1 ? lines.slice(0, -1) : lines;
  const next = disconnected ? [...keepTail, [point]]
    : [...lines.slice(0, -1), [...tail, point]];
  let count = size + (keepTail === lines ? 1 : 0);
  if (count > LIVE_DISCOVERY_MAX_POINTS) {
    if (next[0].length <= 2) count -= next.shift().length;
    else {
      next[0] = next[0].slice(1);
      count -= 1;
    }
  }
  return { startedAt, lastFixAt: timestamp, lines: next, size: count };
}

function splitRecordedPath(points,breaks) {
  const recorded=Array.isArray(breaks)?new Set(breaks):null;
  let index=0;
  const lines = [];
  let previous;
  for (const point of points ?? []) {
    if (!previous || (recorded?recorded.has(index):distM(previous,point)>200)) lines.push([]);
    index++;
    lines[lines.length - 1].push(point);
    previous = point;
  }
  return lines.filter((line) => line.length > 1);
}

const fmtTime = (s) => {
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
};
const {formatSpeed,formatTurnDistance,formatDistance,distanceUnit,speedUnit,useMiles}=display;


function friendEdgePosition(point, viewport, topInset, bottomInset) {
  const [x, y] = point;
  const { width, height } = viewport;
  if (![x, y].every(Number.isFinite) || (x >= 0 && x <= width && y >= 0 && y <= height)) return null;
  const left = 56;
  const right = width - left;
  const top = topInset;
  const bottom = height - bottomInset;
  if (right <= left || bottom - top < 100) return null;
  const centerX = width / 2;
  const centerY = (top + bottom) / 2;
  const dx = x - centerX;
  const dy = y - centerY;
  const horizontal = dx === 0 ? Infinity : ((dx > 0 ? right : left) - centerX) / dx;
  const vertical = dy === 0 ? Infinity : ((dy > 0 ? bottom : top) - centerY) / dy;
  const side = horizontal <= vertical;
  const edge = side ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'bottom' : 'top');
  const scale = Math.min(horizontal, vertical);
  const anchorY = centerY + dy * scale;
  return {
    edge,
    x: Math.round(centerX + dx * scale),
    y: Math.round(side ? Math.min(bottom - 48, Math.max(top + 48, anchorY)) : anchorY),
    rotation: Math.round(Math.atan2(dx, -dy) * 180 / Math.PI),
  };
}

function maneuverArrow(type) {
  if (type?.startsWith('DestinationReached')) return '⚑';
  if (type === 'Roundabout') return '⟳';
  if (type === 'TurnAroundLeft') return '↶';
  if (type === 'TurnAroundRight') return '↷';
  if (type === 'Left' || type === 'SharpLeft') return '↰';
  if (type === 'Right' || type === 'SharpRight') return '↱';
  if (type?.endsWith('Left')) return '↖';
  if (type?.endsWith('Right')) return '↗';
  return type === 'Straight' || type === 'StartAt' || type === 'Merge' ? '↑' : '•';
}

const averageSpeed = ({ meters, seconds }) => seconds > 0 ? meters / seconds : 0;

async function matchRoads(samples) {
  const waypoints = samples.map(({ point, seconds }) => ({
    location: point,
    timestamp: new Date(seconds * 1000).toISOString(),
  }));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const url = `https://api.geoapify.com/v1/mapmatching?apiKey=${encodeURIComponent(GEOAPIFY_TEST_KEY)}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'drive', waypoints }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const error = new Error('Road matching request failed');
      error.status = response.status;
      error.permanentBatchFailure = response.status === 400 || response.status === 422;
      throw error;
    }
    const result = await response.json();
    return (result.features ?? []).flatMap(({ geometry, properties }) => {
      const matched = (properties?.waypoints ?? []).filter(({ match_type, match_distance }) =>
        match_type === 'matched' && Number.isFinite(match_distance) && match_distance <= 35
      );
      if (matched.length < 2 || geometry?.type !== 'MultiLineString') return [];
      const roads = (properties.legs ?? []).flatMap((leg, index) =>
        (leg.steps ?? []).flatMap((step) => {
          const id = step.osm_way_id;
          const line = geometry.coordinates[index]?.slice(step.from_index, step.to_index + 1);
          return id && line?.length > 1 ? [{ id: String(id), line }] : [];
        })
      );
      const lines = geometry.coordinates.filter((line) =>
        line.length > 1 && line.every(([lon, lat]) =>
          Number.isFinite(lon) && Math.abs(lon) <= 180 &&
          Number.isFinite(lat) && Math.abs(lat) <= 90)
      );
      return [{ lines, roads }];
    });
  } finally {
    clearTimeout(timeout);
  }
}

function routeOffsets(lines) {
  let meters = 0;
  return lines.map((line) => line.map((point, index) => {
    if (index) meters += distM(line[index - 1], point);
    return meters;
  }));
}

function remainingRouteLines(lines, offsets, progress) {
  return lines.flatMap((line, leg) => {
    const legOffsets = offsets[leg];
    if (progress >= legOffsets.at(-1)) return [];
    if (progress <= legOffsets[0]) return [line];
    const next = legOffsets.findIndex((meters) => meters > progress);
    const [lon, lat] = line[next - 1];
    const [nextLon, nextLat] = line[next];
    const share = (progress - legOffsets[next - 1]) / (legOffsets[next] - legOffsets[next - 1]);
    const deltaLon = ((nextLon - lon + 540) % 360) - 180;
    const start = [((lon + deltaLon * share + 540) % 360) - 180, lat + (nextLat - lat) * share];
    return [[start, ...line.slice(next)]];
  });
}

async function planRoadRoute(points, includeSurfaces = false, throughStops = false, avoidTolls = false, recovery) {
  // The Routing API takes latitude first. The response uses GeoJSON order.
  const waypoints = points.map(([lon, lat]) => `${lat},${lon}`).join('|');
  const intermediate = recovery?.shapeOnly ? 'pass_through' : 'through_stop';
  const query = `waypoints=${encodeURIComponent(waypoints)}&mode=drive${recovery?.simpler ? '&type=less_maneuvers' : ''}&traffic=approximated&format=geojson&details=instruction_details${includeSurfaces ? ',route_details' : ''}${throughStops && points.length > 2 ? '&intermediate_waypoint_mode=' + intermediate : ''}${avoidTolls ? '&avoid=tolls%3A1' : ''}&apiKey=${encodeURIComponent(GEOAPIFY_TEST_KEY)}`;
  const controller = new AbortController();
  const parent=recovery?.signal;
  const cancel=()=>controller.abort();
  if(parent?.aborted)cancel();
  parent?.addEventListener('abort',cancel);
  const timeout = setTimeout(() => controller.abort(), recovery?.simpler ? 3500 : 8000);
  try {
    const response = await fetch(`https://api.geoapify.com/v1/routing?${query}`, {
      signal: controller.signal,
    });
    if (!response.ok) throw Object.assign(new Error('Route request failed'), { status: response.status });
    const result = await response.json();
    const feature = result.features?.[0];
    const geometry = feature?.geometry;
    const legs = feature?.properties?.legs ?? [];
    const hasTolls = feature?.properties?.toll === true ||
      legs.some((leg) => leg.toll === true || leg.steps?.some((step) => step.toll === true));
    if (geometry?.type !== 'MultiLineString' || !Array.isArray(geometry.coordinates) ||
      !geometry.coordinates.length || geometry.coordinates.some(line=>!Array.isArray(line)||line.length<2||
        line.some(p=>!Array.isArray(p)||!Number.isFinite(p[0])||!Number.isFinite(p[1]))) || (avoidTolls && hasTolls)) return { lines: [], steps: [] };
    const offsets = routeOffsets(geometry.coordinates);
    const steps = (feature.properties?.legs ?? []).flatMap((leg, index) =>
      (leg.steps ?? []).flatMap((step) => {
        const point = geometry.coordinates[index]?.[step.from_index];
        return point && step.instruction?.text ? [{ point, text: step.instruction.text, type: step.instruction.type, meters: offsets[index][step.from_index] }] : [];
      })
    );
    const unsealed = (feature.properties?.legs ?? []).flatMap((leg) => leg.steps ?? [])
      .reduce((meters, step) => (
        ['compacted', 'dirt', 'gravel', 'path', 'impassable'].includes(step.surface) ? meters + (step.distance ?? 0) : meters
      ), 0);
    return { lines: geometry.coordinates.filter((line) => line.length > 1), steps, seconds: feature.properties?.time, unsealed, legs };
  } finally {
    clearTimeout(timeout);
    parent?.removeEventListener('abort',cancel);
  }
}

function routeTiming(offsets, legs) {
  if (legs?.length !== offsets.length) return [];
  return offsets.flatMap((points, index) => {
    const leg = legs[index];
    const from = points[0];
    const to = points.at(-1);
    const steps = (leg.steps ?? []).map((step) => ({
      from: points[step.from_index], to: points[step.to_index], seconds: step.time,
    }));
    const complete = steps.length > 0 && steps[0].from === from && steps.at(-1).to === to &&
      steps.every((step, position) => Number.isFinite(step.from) && Number.isFinite(step.to) &&
        step.to >= step.from && Number.isFinite(step.seconds) && step.seconds >= 0 &&
        (!position || step.from === steps[position - 1].to));
    if (complete && steps.some((step) => step.seconds > 0)) return steps;
    return [{ from, to, seconds: leg.time }];
  });
}

function remainingTravelSeconds({ timing, seconds, totalMeters, progress, pace = 1 }) {
  seconds *= pace;
  if (!(seconds > 0) || !(totalMeters > 0)) return null;
  const scheduled = timing?.reduce((sum, segment) => sum + segment.seconds, 0);
  if (!(scheduled > 0) || timing.some((segment) => !Number.isFinite(segment.seconds) || segment.seconds < 0)) {
    return seconds * (1 - progress / totalMeters);
  }
  const remaining = timing.reduce((sum, { from, to, seconds: duration }) => {
    if (progress >= to) return sum;
    if (progress <= from) return sum + duration;
    return sum + duration * (to - progress) / (to - from);
  }, 0);
  return remaining * seconds / scheduled;
}

async function buildDirections(here, remaining, plannedRoute, throughStops = false, preferences) {
  const { lines, steps: instructions, seconds, legs } = plannedRoute ??
    await planDirectionsRoute(here, remaining, throughStops, preferences);
  const steps = [...instructions];
  if (!lines.length || !steps.length) return null;
  const offsets = routeOffsets(lines);
  const totalMeters = offsets.at(-1).at(-1);
  const end = lines.at(-1).at(-1);
  if (totalMeters - steps.at(-1).meters > 10) {
    steps.push({ point: end, meters: totalMeters, type: 'DestinationReached', text: 'Continue to your destination' });
  }
  return {
    lines, steps, remaining, offsets, totalMeters, seconds, timing: routeTiming(offsets, legs), progress: 0, throughStops, preferences,
    index: steps.length > 1 && distM(here, steps[0].point) <= 35 ? 1 : 0,
  };
}

function offsetPoint([lon, lat], bearing, meters) {
  const arc = meters / 6_371_000;
  const latitude = toRad(lat);
  const angle = toRad(bearing);
  const targetLat = Math.asin(Math.sin(latitude) * Math.cos(arc) +
    Math.cos(latitude) * Math.sin(arc) * Math.cos(angle));
  const targetLon = toRad(lon) + Math.atan2(Math.sin(angle) * Math.sin(arc) * Math.cos(latitude),
    Math.cos(arc) - Math.sin(latitude) * Math.sin(targetLat));
  return [((targetLon * 180 / Math.PI + 540) % 360) - 180, targetLat * 180 / Math.PI];
}

// The routing provider can start on either side of a road. Compare the first
// stretch against GPS course, even when there is no explicit U-turn instruction.
function departureAngle(line, heading) {
  if (heading == null) return null;
  const [lon, lat] = line[0];
  const next = line.find(p => distM(line[0], p) >= 18);
  if (!next) return null;
  const east = ((next[0]-lon+540)%360-180) * Math.cos(toRad(lat));
  const bearing = Math.atan2(east, next[1]-lat) * 180 / Math.PI;
  return Math.abs((bearing-heading+540)%360-180);
}

function recoveryCost(route, heading) {
  const angle = departureAngle(route.lines[0], heading);
  const reverse = route.steps.some(step => step.meters < 220 && /^TurnAround/.test(step.type));
  // A route starting backwards silently assumes the rider has already turned.
  const penalty = angle > 120 ? 75 : reverse ? 55 : angle > 80 ? 12 : 0;
  return (Number.isFinite(route.seconds) ? route.seconds : Infinity) + penalty;
}

// A private connector joins ahead. Shaping points never enter the list of
// required stops, so a missed turn doesn't become a trip back to a missed hint.
async function courseDirections(here,course,progress,required,preferences){
  const offsets=routeOffsets(course.lines);
  const total=offsets.at(-1).at(-1);
  const firstLeg=course.waypoints.length-1-required.length;
  const points=[here], realLegs=[];
  let start=progress;
  const spacing=Math.max(500,(total-progress)/14);
  for(const [i,stop] of required.entries()){
    const leg=firstLeg+i;
    const end=i===required.length-1?total:
      offsets.length===course.waypoints.length-1?offsets[leg]?.at(-1):
      locateOnRoute(stop,course.lines,offsets,start,Infinity).meters;
    if(Number.isFinite(end)&&end>start){
      for(let at=start+(i?spacing:240);at<end-100 && points.length<24-required.length;at+=spacing){
        const hint=remainingRouteLines(course.lines,offsets,at)[0]?.[0];
        if(hint && distM(points.at(-1),hint)>60)points.push(hint);
      }
      start=end;
    }
    realLegs.push(points.length-1);
    points.push(stop);
  }
  const plan=await planRoadRoute(points,false,true,course.avoidTolls);
  if(!plan.lines?.length || plan.lines.length!==points.length-1)return null;
  const bounds=routeOffsets(plan.lines);
  const synthetic=new Set(bounds.flatMap((line,i)=>realLegs.includes(i)?[]:[line.at(-1)]));
  plan.steps=plan.steps.filter(s=>!synthetic.has(s.meters)||!/^DestinationReached|^Start/.test(s.type));
  const directions=await buildDirections(here,required,plan,true,preferences);
  if(directions)directions.realLegs=realLegs;
  return directions;
}

async function recoverDirections(fix, remaining, throughStops, preferences) {
  const {point, speed, accuracy} = fix;
  const heading = speed >= 4 && accuracy > 0 && accuracy <= 25 &&
    Number.isFinite(fix.heading) && fix.heading >= 0 && fix.heading < 360 ? fix.heading : null;
  const avoid = Boolean(preferences?.avoidTolls);
  const reach = Math.max(65, Math.min(160, speed * 6));
  const ahead = heading != null && distM(point, remaining[0]) > reach + 80
    ? offsetPoint(point, heading, reach) : null;
  // Never navigate to a projected coordinate. It is a hint for a second
  // road-network calculation and is never carried into the next reroute.
  const results = await Promise.allSettled([
    planRoadRoute([point, ...remaining], false, throughStops, avoid),
    planRoadRoute([point, ...(ahead ? [ahead] : []), ...remaining], false, throughStops || !!ahead,
      avoid, { simpler:true, shapeOnly:!!ahead && remaining.length === 1 }),
  ]);
  let best;
  for (const [i,result] of results.entries()) {
    const route = result.value;
    if (!route?.lines?.length || !route.steps?.length) continue;
    if (i && ahead) {
      const line = route.lines[0];
      // Reject a hint snapped onto a different road or requiring a reversal.
      const angle = departureAngle(line, heading);
      if (angle == null || angle > 65 || distM(line[0],point) > 40 ||
          route.steps.some(step => step.meters < reach + 50 && /^TurnAround/.test(step.type))) continue;
    }
    if (!best || recoveryCost(route,heading) < recoveryCost(best,heading)) best = route;
  }
  if (!best) return null;
  // Through-stops split the response into legs. Hide arrival at a synthetic
  // first leg boundary while keeping the real stops and turn instructions.
  if (ahead && remaining.length > 1 && best === results[1].value) {
    const boundary = routeOffsets([best.lines[0]])[0].at(-1);
    best.steps = best.steps.filter(step => !(Math.abs(step.meters-boundary) < 2 &&
      /^(DestinationReached|Start)/.test(step.type)));
  }
  return buildDirections(point, remaining, best, throughStops, preferences);
}

// Device-only overlay. Keep each ring continuous across the date line.
function zoneOverlay(zones, visible) {
  return {
    type: 'FeatureCollection',
    features: (visible && zones ? zones : []).map(({ point, radius }) => {
      const ring = Array.from({ length: 128 }, (_, index) => {
        const [lon, lat] = offsetPoint(point, -index * 360 / 128, radius);
        return [lon + 360 * Math.round((point[0] - lon) / 360), lat];
      });
      ring.push(ring[0]);
      return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
    }),
  };
}

function trailCells(lines) {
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
}

async function planDirectionsRoute(here, remaining, throughStops, preferences) {
  const avoidTolls = preferences?.avoidTolls ?? false;
  const direct = await planRoadRoute([here, ...remaining], false, throughStops, avoidTolls);
  if (preferences?.mode !== 'explore' || remaining.length !== 1 || !direct.lines.length || !direct.steps.length || !Number.isFinite(direct.seconds)) return direct;

  const offsets = routeOffsets(direct.lines);
  const distance = offsets.at(-1).at(-1);
  if (distance < 1500) return direct;
  const middle = remainingRouteLines(direct.lines, offsets, distance / 2)[0]?.[0];
  const destination = remaining.at(-1);
  if (!middle || !destination) return direct;
  const deltaLon = ((destination[0] - here[0] + 540) % 360) - 180;
  const bearing = Math.atan2(deltaLon * Math.cos(toRad(middle[1])), destination[1] - here[1]) * 180 / Math.PI;
  const offset = Math.min(2500, distance * 0.09);
  const candidates = await Promise.allSettled([-90, 90].map((side) => {
    const via = offsetPoint(middle, bearing + side, offset);
    return planRoadRoute([here, via, destination], false, true, avoidTolls);
  }));
  const unlocked = trailCells(preferences.unlockedLines);
  const novelty = (route) => {
    const cells = trailCells(route.lines);
    return [...cells].filter((cell) => !unlocked.has(cell)).length / cells.size;
  };
  const maxSeconds = direct.seconds + Math.min(480, direct.seconds * 0.25);
  let best = direct;
  let bestNovelty = novelty(direct);
  for (const candidate of candidates) {
    if (candidate.status !== 'fulfilled') continue;
    const route = candidate.value;
    if (!route.lines.length || !route.steps.length || !(route.seconds <= maxSeconds)) continue;
    const { reverses, repeatRatio } = loopBacktracking(route);
    if (reverses || repeatRatio > 0.1) continue;
    const share = novelty(route);
    if (share > bestNovelty) {
      best = route;
      bestNovelty = share;
    }
  }
  return best;
}

const LOOP_MODES = [
  { label: 'Short', minutes: 30, color: '#54FF91' },
  { label: 'Medium', minutes: 60, color: '#4BD9FF' },
  { label: 'Long', minutes: 90, color: '#FF526B' },
  { label: 'Adventure', minutes: 120, color: '#C59AFF' },
];

const MAIN_ROAD_CLASSES = new Set(['motorway', 'trunk', 'primary', 'secondary']);

function loopBacktracking({ lines, legs, steps }) {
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

const findExploreOverview=makeLoopSearch({planRoadRoute,distM,trailCells,offsetPoint,routeOffsets,loopBacktracking});

const exploreShade = {
  type: 'FeatureCollection',
  features: [-180, -90, 0, 90].map((west) => ({
    type: 'Feature', properties: {},
    geometry: { type: 'Polygon', coordinates: [[[west, -85], [west + 90, -85], [west + 90, 85], [west, 85], [west, -85]]] },
  })),
};

// ---- App -----------------------------------------------------------------
export default function App() {
  const backupActions = useRef(null);
  return <AccountGate backupActions={backupActions}>{(openAccount, accountId, requestHandle, requestSocial, finishRecovery) => (
    <JoyRyde finishRecovery={finishRecovery} key={accountId ?? 'guest'} accountId={accountId} openAccount={openAccount} backupActions={backupActions} requestHandle={requestHandle} requestSocial={requestSocial} />
  )}</AccountGate>;
}

// Native iOS replaces its course arrow with a dot when tracking stops.
// Draw the detached arrow from the existing ride feed, without a second GPS subscription.
function DetachedRider({fix, mapHeading}) {
  const [point, move] = useState(fix.current.point);
  React.useLayoutEffect(() => {
    const feed = fix.current;
    feed.move = move;
    move(feed.point);
    return () => { feed.move = null; };
  }, [fix]);
  if (!point) return null;
  const angle = (fix.current.course ?? mapHeading) - mapHeading;
  return <MapLibreGL.MarkerView coordinate={point} allowOverlap anchor={{x:0.5,y:0.5}}>
    <View pointerEvents="none" style={{width:44,height:44,borderRadius:22,backgroundColor:'#fff',
      alignItems:'center',justifyContent:'center',transform:[{rotate:angle+'deg'}]}}>
      <Svg width={26} height={26} viewBox="0 0 26 26"><Path d="M13 1L23 25L13 17L3 25Z" fill="#008bff"/></Svg>
    </View>
  </MapLibreGL.MarkerView>;
}

function JoyRyde({ finishRecovery, openAccount, accountId, backupActions, requestHandle, requestSocial }) {
  const trailKey = accountId ? `trail:account:v1:${accountId}` : 'trail:guest:v1';
  const { RIDES_KEY, ROUTES_KEY, QUICK_PLACES_KEY, DISCOVERY_PERMISSION_KEY } = localKeys(trailKey);
  const discoveryStart = useRef(null);
  const consentWriting = useRef(false);
  const cameraRef = useRef(null);
  const mapViewRef = useRef(null);
  const [mapViewport, setMapViewport] = useState(null);
  const startupCameraPending = useRef(true);
  const [startupLocation, setStartupLocation] = useState(null);
  const [hasLiveLocation, setHasLiveLocation] = useState(false);
  const [locatingStartup, setLocatingStartup] = useState(false);
  const knownRoads = useRef(new Set());
  const [coverageTick,refreshCoverage]=useState(0);
  const junctionRollout = useRef({ lines: null, tiles: new Map(), checked: new Map(), generation: 0, cursor: 0, active: false });
  const {prefs,save:savePrefs,progress:saveProgress,star}=useExperience(trailKey);
  const rest=useRef({ms:0}),commute=useRef(false);
  const [junctionCount, setJunctionCount] = useState(0);
  const [profileRecord, setProfile] = useState(null);
  const profileKey = accountId ? `${PROFILE_KEY}:${accountId}` : null;
  const profile = profileKey && profileRecord?.key === profileKey ? profileRecord : null;
  const profileWrite = useRef(false);
  const shelf = useRiderShelf(accountId);
  const [rankReturn, setRankReturn] = useState('profile');
  const favouritePreview = useRef(null);

  useEffect(() => {
    let active = true;
    if (!profileKey) { setProfile(null); return; }
    AsyncStorage.getItem(profileKey).then((raw) => {
      const stored = raw ? JSON.parse(raw) : null;
      if (active) setProfile({
        key: profileKey,
        name: typeof stored?.name === 'string' ? stored.name.slice(0, 32) : '',
        photo: profilePhotoUri(stored?.photo) ? stored.photo : null,
      });
    }).catch(() => { if (active) setProfile({ key: profileKey, name: '', photo: null }); });
    return () => { active = false; };
  }, [profileKey]);

  const saveProfile = async (name, asset, removePhoto) => {
    if (!profileKey || !profile || profileWrite.current) return false;
    profileWrite.current = true;
    let copiedUri;
    try {
      const displayName = name.trim().slice(0, 32);
      if (displayName && displayName !== profile.name &&
          !(await requestSocial('checkDisplayName', { display_name: displayName }))) {
        Alert.alert('Choose another display name', 'Your display name contains banned words. Please try another.');
        return false;
      }
      let photo = removePhoto ? null : profile.photo;
      if (asset) {
        const extension = ({ 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic' })[asset.mimeType] ?? 'jpg';
        photo = `rider-avatar-${Date.now()}.${extension}`;
        copiedUri = profilePhotoUri(photo);
        if (!copiedUri) throw new Error('Photo storage unavailable');
        await FileSystem.copyAsync({ from: asset.uri, to: copiedUri });
      }
      const next = { name: displayName, photo };
      await AsyncStorage.setItem(profileKey, JSON.stringify(next));
      setProfile({ ...next, key: profileKey });
      const previous = profilePhotoUri(profile.photo);
      if (previous && profile.photo !== photo) {
        await FileSystem.deleteAsync(previous, { idempotent: true }).catch(() => {});
      }
      return true;
    } catch {
      if (copiedUri) await FileSystem.deleteAsync(copiedUri, { idempotent: true }).catch(() => {});
      Alert.alert('Could not save profile', 'Try again.');
      return false;
    } finally {
      profileWrite.current = false;
    }
  };
  const [exploration, setExploration] = useState(null);
  const [regions, setRegions] = useState([]);
  const [regionStatus, setRegionStatus] = useState(null);
  const regionProgress = useMemo(() => {
    if (!regions.length) return [];
    const unlockedIds = [...knownRoads.current]
      .filter((id) => id.startsWith(JUNCTION_ID_PREFIX))
      .map((id) => id.slice(JUNCTION_ID_PREFIX.length));
    return regions.map((region) => {
      const unlocked = countRegionRoads(region.roads, unlockedIds);
      return { ...region, unlocked, percent: Math.floor(100 * unlocked / region.roads.length) };
    });
  }, [regions, junctionCount]);
  const rideUnlocks = useRef(new Map());
  const delayedCredits = useRef({roads:0,xp:0,seen:new Set()});
  const excludeLateCredit = (id, count, xp) => {
    const ledger=delayedCredits.current;
    if ((!ridingRef.current && !finishingRideRef.current) || ledger.seen.has(id)) return;
    ledger.seen.add(id);
    ledger.roads+=count;
    ledger.xp+=xp;
  };
  const recentRides = useRef([]);
  const tileOwners = useRef(new WeakMap());
  const rideMatchingFailed = useRef(false);
  const trailRef = useRef([]); // array of line segments
  const lastPtRef = useRef(null);
  const pendingSamples = useRef([]);
  const discoveryRevision = useRef(0);
  const discoveryAllowed = useRef(false);
  const [discoveryChoice, setDiscoveryChoice] = useState(undefined);
  const matchQueue = discoveryWrites;
  const offlineBatches = useRef([]);
  const appliedRideBatches = useRef(new Set());
  const unstoredBatches = useRef(new Map());
  const retryMatchingAt = useRef(0);
  const offlineFailures = useRef(0);
  const matchingActive = useRef(false);
  const [pendingMatches, setPendingMatches] = useState(0);
  const [matchingFailed, setMatchingFailed] = useState(false);
  const [trailLoaded, setTrailLoaded] = useState(false);

  const [trail, setTrail] = useState([]);
  const [routes, setRoutes] = useState([]);
  const [rides, setRides] = useState([]);
  const [deletedRides, setDeletedRides] = useState([]);
  const archiveRows = useRef([]);
  const [nextExpiry, setNextExpiry] = useState(null);
  const [endOptions, setEndOptions] = useState(false);
  const publishArchive = list => {
    const { history, deleted, expired } = partitionRides(list);
    archiveRows.current=list;
    recentRides.current=history;
    setRides(history);
    setDeletedRides(deleted);
    setNextExpiry(expired.length ? 0 : deleted.length ? deleted.at(-1).deletedAt + recoveryWindow : null);
  };
  const [historyStatus, setHistoryStatus] = useState('loading');
  const [historyRetry, retryHistory] = useState(0);
  const [gpsRetry, retryGps] = useState(0);
  const rideWrites = useRef(Promise.resolve());
  const [profileTab, setProfileTab] = useState('Stats');
  const [directCount,setDirectCount]=useState(0);
  const [pendingDirect,setPendingDirect]=useState(null);
  const [unreadGroups, setUnreadGroups] = useState(0);
  const privacyReturn = useRef('settings');
  const [libraryView, setLibraryView] = useState(null);
  const rideHistoryOffset = useRef(0);

  useEffect(() => {
    if (libraryView !== 'rides') rideHistoryOffset.current = 0;
  }, [libraryView]);
  const [simplifiedMap, setSimplifiedMap] = useState(null);
  const [showDiscoveredRoads, setShowDiscoveredRoads] = useState(null);
  const savingRoadVisibility = useRef(false);
  const [mapTheme, setMapTheme] = useState(null);
  const [savingMapTheme, setSavingMapTheme] = useState(false);
  const [mapStyles, setMapStyles] = useState(null);
  const theme = mapTheme ?? 'light';
  const lightMap = theme === 'light';
  const themedStyle = mapStyles?.[theme];
  const [simplifiedStyleFailed, setSimplifiedStyleFailed] = useState(false);
  const [styleAttempt, setStyleAttempt] = useState(0);
  const [rideMenu, setRideMenu] = useState(null);
  const [recapRide, setRecapRide] = useState(null);
  const [shareRide, setShareRide] = useState(null);
  const [explore, setExploreVisible] = useState(false);
  const exploreOpen = useRef(false);
  const loopController=useRef(null);
  const loopFlight=useRef(null);
  const cancelLoopSearch=()=>{loopController.current?.abort();loopFlight.current=null;loopTicket.current++};
  useEffect(()=>()=>cancelLoopSearch(),[]);
  const loopTicket=useRef(0),loopOrigin=useRef(null);
  const [loopModes,setLoopModes]=useState(LOOP_MODES);
  const setExplore = (open) => {
    if(!open){local.close();cancelLoopSearch();setFindingLoops(false)}
    exploreOpen.current = open;
    setExploreVisible(open);
  };
  const [exploreLoops, setExploreLoops] = useState([]);
  const [avoidExploreTolls, setAvoidExploreTolls] = useState(false);
  const [findingLoops, setFindingLoops] = useState(false);
  const [loopMessage, setLoopMessage] = useState('');
  const loopSearchCount = useRef(0);
  const [selectedRide, setSelectedRide] = useState(null);
  const [follow, setFollow] = useState(true);
  const [permission, setPermission] = useState(null);
  const [locationFailed, setLocationFailed] = useState(false);
  const gpsFailed = useRef(false);
  const [findingGroupGps, setFindingGroupGps] = useState(false);
  const [groupGpsBoost, setGroupGpsBoost] = useState(false);
  const groupGpsRequest = useRef(null);
  const [mapFailed, setMapFailed] = useState(false);
  const [pinZoom,pinScale]=useState(14);
  const [routeBand, setRouteBand] = useState(0);
  const [mapAttempt, setMapAttempt] = useState(0);

  // ride state
  const [riding, setRiding] = useState(false);
  const liveDiscoveryRef = useRef({ lines: [] });
  const [liveDiscoveryLines, setLiveDiscoveryLines] = useState([]);
  const latestSpeed = useRef(null);
  const [rideEndPrompt, setRideEndPrompt] = useState(null);
  const rideStop = useRef({ since: null, checkedAt: 0, dismissed: false });
  const [liveSpeed, setLiveSpeed] = useState(null);
  const ridingRef = useRef(false);
  const rideStartedAt = useRef(0);
  const finishingRideRef = useRef(false);
  const backgroundRideRef = useRef(false);
  const lastRecordedTime = useRef(0);
  const readLocationBatches = useRef(new Set());
  const foregroundBuffer = useRef([]);
  const safetyFixes=useRef([]);
  const lastBackgroundFix=useRef(0);
  const recovering = useRef(true);
  const pausedMs = useRef(0);
  const recoveredSession = useRef(null);
  const [recoveryRetry, retryRecovery] = useState(0);
  const [recoveryComplete, setRecoveryComplete] = useState(false);
  const [recoveryFailed, setRecoveryFailed] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const interruptedRef = useRef(false);
  interruptedRef.current = interrupted;
  const [interruptedGroup,setInterruptedGroup]=useState(false);
  const persistForeground = useCallback(() => {
    const samples = foregroundBuffer.current.splice(0);
    if (!samples.length) return;
    const id = rideStartedAt.current;
    const key = rideLocationKey(id) + ':batch:fg:' + samples[0].timestamp;
    const write = backgroundWrites.then(() => journal.append(rideLocationKey(id),key,samples));
    backgroundWrites = write.then(() => {
      if (rideStartedAt.current === id) readLocationBatches.current.add(key);
    }, () => {
      if (rideStartedAt.current !== id) return;
      foregroundBuffer.current.unshift(...samples);
      setRecordingNotice('Checkpoint failed · check device storage');
    });
  }, []);
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      if(state==='active')return;
      persistForeground();
      // Checkpoint the unconsumed tail before suspension. It is replayed by
      // timestamp, like any other batch, even if a native batch arrives later.
      if(!ridingRef.current || finishingRideRef.current || !safetyFixes.current.length)return;
      const tail=safetyFixes.current.slice();
      const key=rideLocationKey(rideStartedAt.current)+':batch:safety:'+tail.at(-1).timestamp;
      const prefix=rideLocationKey(rideStartedAt.current);
      backgroundWrites=backgroundWrites.then(()=>journal.append(prefix,key,tail))
        .catch(()=>setRecordingNotice('Checkpoint failed · check device storage'));
    });
    return () => { listener.remove(); persistForeground(); };
  }, [persistForeground]);
  const [pendingRideSave, setPendingRideSave] = useState(null);
  const [recordingNotice, setRecordingNotice] = useState(null);
  const [firstRideHint, setFirstRideHint] = useState(false);
  const hideFirstRideHint = () => {
    setFirstRideHint(false);
    void AsyncStorage.setItem('joyryde:first-ride-hint:v1', 'seen').catch(() => {});
  };
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem('joyryde:first-ride-hint:v1').then((value) => {
      if (active && !value) setFirstRideHint(true);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!recordingNotice) return;
    const timer = setTimeout(() => setRecordingNotice(null), 6500);
    return () => clearTimeout(timer);
  }, [recordingNotice]);
  const [stats, setStats] = useState({ seconds: 0, meters: 0, speed: 0, top: 0 });
  const statsRef = useRef({ seconds: 0, meters: 0, speed: 0, top: 0 });
  const rideLineRef = useRef([]);
  const discoveryBreaks = useRef([]);
  const recordingBreaks=useRef([]);

  // route drawing
  const [drawing, setDrawing] = useState(false);
  const [draft, setDraft] = useState([]);
  const [addressPlanner, setAddressPlanner] = useState(false);
  const [planningGroupRoute, setPlanningGroupRoute] = useState(false);
  const [quickDestinationSearch, setQuickDestinationSearch] = useState(false);
  const destinationSearchInput = useRef(null);
  const [origin, setOrigin] = useState(null);
  const [originReset, setOriginReset] = useState(0);
  const [originNeedsSelection, setOriginNeedsSelection] = useState(false);
  const [destination, setDestination] = useState(null);
  const recentPlacesKey = `recent-places:v1:${trailKey}`;
  const [recentPlaces, setRecentPlaces] = useState([]);
  const recentPlaceWrites = useRef(Promise.resolve());
  const [stopSearch, setStopSearch] = useState(null);
  const stopRouteRequest = useRef(false);
  const pendingNavigationStops = useRef(null);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(recentPlacesKey).then((raw) => {
      if (active && raw) setRecentPlaces(JSON.parse(raw));
    }).catch(() => {});
    return () => { active = false; };
  }, [recentPlacesKey]);

  const rememberPlace = (place) => {
    if (!place) return;
    const write = recentPlaceWrites.current.then(async () => {
      const raw = await AsyncStorage.getItem(recentPlacesKey);
      const saved = raw ? JSON.parse(raw) : [];
      const next = [place, ...saved.filter((item) =>
        item.label !== place.label || distM(item.point, place.point) > 50)].slice(0, 8);
      await AsyncStorage.setItem(recentPlacesKey, JSON.stringify(next));
      setRecentPlaces(next);
    });
    recentPlaceWrites.current = write.catch(() => {});
  };
  const [routePreview, setRoutePreview] = useState(null);
  const [routeToShare, setRouteToShare] = useState(null);
  const [routesTab, setRoutesTab] = useState('saved');
  const [friendsInitialTab, setFriendsInitialTab] = useState('Friends');
  const [composeReturnView, setComposeReturnView] = useState(null);
  const [roomRouteTarget, setRoomRouteTarget] = useState(null);
  const [groupStops, setGroupStops] = useState([]);
  const nextStop = useRef(0);
  const [groupDeparture, setGroupDeparture] = useState(null);
  const [friendsInitialRoom, setFriendsInitialRoom] = useState(null);
  const roomAfterPlanner = useRef(null);
  const plannerAfterLibrary = useRef(null);
  const [groupRide, setGroupRide] = useState(null);
  const [directionsMode, setDirectionsMode] = useState('direct');
  const [avoidDirectionTolls, setAvoidDirectionTolls] = useState(false);
  const [quickPlaces, setQuickPlaces] = useState({});
  const [editingShortcut, setEditingShortcut] = useState(null);
  const shortcutWrite = useRef(false);
  const [savingShortcut, setSavingShortcut] = useState(false);
  const currentPoint = useRef(null);
  const riderFix = useRef({point:null, course:null, move:null});
  const local=useLocalExplore({roads:knownRoads,version:junctionCount,here:currentPoint,dist:distM,save:saveProgress,enabled:junctionTilesEnabled&&discoveryChoice===true});
  const [planningArea,planning]=useState(false);
  const [searchNear, setSearchNear] = useState(null);
  const placeSearchCache = useRef(new Map()).current;
  const [navigation, setNavigation] = useState(null);
  const [showSpeedometerStats, setShowSpeedometerStats] = useState(false);

  const discoveryPaused=useRef(false);
  useEffect(()=>{
    if(riding&&discoveryPaused.current&&!matchingFailed)setRecordingNotice('Road matching resumed');
    discoveryPaused.current=riding&&matchingFailed;
  },[matchingFailed,riding]);
  const movingFast=liveSpeed>3;
  useEffect(()=>{
    if(!showSpeedometerStats||!movingFast)return;
    const handle=setTimeout(()=>setShowSpeedometerStats(false),12000);
    return ()=>clearTimeout(handle);
  },[showSpeedometerStats,movingFast]);
  const hasNavigation = Boolean(navigation);
  useEffect(() => {
    if (!riding || !hasNavigation) setShowSpeedometerStats(false);
  }, [riding, hasNavigation]);
  const { height: windowHeight } = useWindowDimensions();
  const navigating = Boolean(navigation && !navigation.arrived);
  const followsCourse = navigating || riding;
  const navigationInset = navigating && follow ? [Math.round(windowHeight * 0.22), 0, 0, 0] : 0;
  const navigationFix = useRef(null);
  const socialGps = useRef(null);
  const privacy = useZones(accountId, socialGps);
  const { social, zones, showZones } = privacy;
  const zoneShape = useMemo(() => zoneOverlay(zones, showZones), [zones, showZones]);
  const nestedBack = useRef(null);
  const checkPlan = (route, meetup) => {
    if (protectedPlan(zones, route, meetup)) throw new Error(zones
      ? 'This plan crosses a privacy zone. Choose a different meetup, stop or route.'
      : 'Sharing is paused until privacy zones load. Check Settings → Privacy.');
  };
  const sessions=useRef([]), telemetry=useRef(newTelemetry()), initialXP=useRef(null);
  const rideBike=useRef(null);
  const joinedGroups = useRef(new Set());
  const joiningGroup = useRef(false);
  const liveGroup = useLiveGroup(requestSocial, social, () => setRecordingNotice('Group ride ended · recording solo'));
  const catchingUp = useRef(false);
  const [roomMeetup, setRoomMeetup] = useState(null);
  const [roomRide, setRoomRide] = useState(null);
  const [pinChoices, setPinChoices] = useState({});
  const rememberPinChoice = (revision, enabled) => {
    setPinChoices(current => ({ ...current, [accountId + '/' + revision]: enabled }));
  };
  const roomRideActive = riding && navigating;
  const [autoJoin, setAutoJoin] = useState(true);
  const [lobbyOpen, setLobbyOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const lastRoom = useRef(null);
  const waitingRoom = useMemo(() => {
    if (!roomMeetup || (navigation && !navigation.arrived)) return null;
    if (roomMeetup.catchUp) return { ...roomMeetup, phase: 'riding' };
    return { ...roomMeetup, phase: 'arrived' };
  }, [roomMeetup, Boolean(navigation), navigation?.arrived]);
  const etaSeconds = navigating && roomRide?.phase === 'en_route' ? remainingTravelSeconds(navigation) : null;
  const channel = useMemo(() => groupChannel(trailKey, () => rideStartedAt.current,
    () => ridingRef.current && backgroundRideRef.current && !finishingRideRef.current), [trailKey]);
  useEffect(() => {
    activeChannel = channel;
    return () => { if (activeChannel === channel) activeChannel = null; };
  }, [channel]);
  const roomSync = useRoomRide(requestSocial, waitingRoom ?? roomRide, Boolean(waitingRoom || roomRideActive), social, etaSeconds, backgroundRideRef.current && riding ? channel : null);
  const lobby = roomSync.lobby;
  const underwayNow = underway(lobby);
  const roster = lobby?.attendance ?? [];
  const ready = roster.filter(row => row.status === 'arrived' && row.active && row.gps !== 'lost');
  const checkedIn = ready.some(row => row.self);
  const catchUpPins = roomSync.pins.filter(pin => !pin.stale &&
    roster.some(row => row.handle === pin.handle && row.active && row.status === 'riding'));
  const announced = useRef(null);
  const armed = useRef(null);
  const automaticAttempt = useRef(null);
  const courseProgress = useRef(new Map());
  const restoring = useRef(false);
  const [restorePlan, setRestorePlan] = useState(null);
  const checkpointKey = 'navigation:v1:' + trailKey;
  const checkpointWrite = useRef(Promise.resolve());
  const saveNavigation = value => {
    checkpointWrite.current = checkpointWrite.current.catch(()=>{}).then(() =>
      value ? AsyncStorage.setItem(checkpointKey,JSON.stringify(value)) : AsyncStorage.removeItem(checkpointKey)
    ).catch(()=>{
      lastCheckpoint.current=null;
      setRecordingNotice('Could not save navigation recovery');
    });
  };
  const readNavigation = async startedAt => {
    await checkpointWrite.current;
    const raw = await AsyncStorage.getItem(checkpointKey).catch(()=>null);
    if (!raw || startedAt !== rideStartedAt.current) return;
    try {
      const plan = validCheckpoint(JSON.parse(raw),trailKey,startedAt);
      if (plan && ridingRef.current && !finishingRideRef.current) setRestorePlan(plan);
    } catch { /* Recording recovery is independent of directions. */ }
  };
  useEffect(() => {
    if (!roomRideActive) setRoomRide(null);
  }, [roomRideActive]);
  useEffect(() => {
    if (roomSync.state !== 'closed') return;
    stopDirections();
    setRecordingNotice(riding ? 'Group plan changed · continuing solo' : 'This group ride changed or ended');
  }, [roomSync.state, riding]);
  const groupPins = useMemo(() => [...new Map([...liveGroup.pins, ...roomSync.pins].map(pin => [pin.user_id, pin])).values()],
    [liveGroup.pins, roomSync.pins]);
  const team=useGroupMap({room:roomRide??roomMeetup,pins:groupPins,request:requestSocial,camera:cameraRef,follow,setFollow,here:navigationFix.current?.point});
  const unavailable=roster.filter(r=>!r.self&&r.status==='riding'&&(!r.active||r.gps==='lost'));
  const [finishedHandles,setFinishedHandles]=useState([]);
  const missingKey=unavailable.filter(row=>!row.active).map(row=>row.handle).sort().join(',');
  useEffect(()=>{
    setFinishedHandles([]);
    if (!roomRide || !missingKey || !groupOpen) return;
    let live=true;
    const check=()=>{
      if (AppState.currentState==='active') requestSocial('activity:finished',{room:roomRide.id})
        .then(rows=>{if(live && Array.isArray(rows))setFinishedHandles(rows);}).catch(()=>{});
    };
    check();
    const timer=setInterval(check,30000);
    return ()=>{live=false;clearInterval(timer);};
  },[missingKey,roomRide?.id,roomRide?.revision,requestSocial,groupOpen]);
  const activeLeg=roomRideActive&&roomRide?.phase==='riding'?roomRide:null;
  useEffect(()=>{
    if(!activeLeg)return;
    flushSamples();
    const leg={room:activeLeg.id,name:activeLeg.name,revision:activeLeg.revision,start:statsRef.current.meters,from:Date.now(),roads:0};
    sessions.current.push(leg);
    return ()=>{leg.end=statsRef.current.meters;leg.until=Date.now();flushSamples()};
  },[activeLeg?.id,activeLeg?.revision]);
  const [encountersChoice, setEncountersChoice] = useState(undefined);
  const encountersPrompted = useRef(false);
  const encounterRide = useRef(null);
  const encounterPreferenceKey = accountId ? `joyryde.encounters:${accountId}` : null;
  useEffect(() => {
    if (!encounterPreferenceKey) return;
    let active = true;
    AsyncStorage.getItem(encounterPreferenceKey).then((value) => {
      if (active) setEncountersChoice(value === null ? null : value === 'on');
    }).catch(() => { if (active) setEncountersChoice(null); });
    return () => { active = false; };
  }, [encounterPreferenceKey]);
  const saveEncounterPreference = async (allow) => {
    if (!encounterPreferenceKey) return;
    setEncountersChoice(allow);
    try {
      await AsyncStorage.setItem(encounterPreferenceKey, allow ? 'on' : 'off');
    } catch {
      setEncountersChoice(false);
      Alert.alert('Could not save rider encounter preference', 'Try again in Settings.');
    }
  };
  const friends = useFriendSharing(accountId, riding, social, requestSocial,
    encountersChoice === true, rideStartedAt);
  useEffect(() => {
    if (riding && friends.state === 'live' && encountersChoice === true) encounterRide.current = rideStartedAt.current;
  }, [riding, friends.state, encountersChoice]);
  const lastPinStatus = useRef('off');
  useEffect(() => {
    const previous = lastPinStatus.current;
    lastPinStatus.current = friends.state;
    if (!riding || previous === friends.state) return;
    const notices = {
      zone: 'Pin hidden · Shares automatically outside privacy zones',
      gps: 'Pin hidden · Waiting for accurate GPS',
      loading: 'Pin hidden · Checking privacy zones',
      live: 'Sharing location with friends',
      retry: 'Friend sharing interrupted · Retrying',
      off: 'Friend sharing off',
    };
    if (notices[friends.state]) setRecordingNotice(notices[friends.state]);
  }, [riding, friends.state]);
  useEffect(() => {
    if (!accountId || !friends.sharing || encountersChoice !== null || encountersPrompted.current) return;
    encountersPrompted.current = true;
    Alert.alert('Show riders you cross paths with?', 'When you turn Ghost Mode off during a ride, JOYRYDE can use recent GPS fixes to match you with nearby riders who also allow encounters. They may see your username in their recap. You can change this in Settings.', [
      { text: 'Don’t allow', style: 'cancel', onPress: () => { void saveEncounterPreference(false); } },
      { text: 'Allow', onPress: () => { void saveEncounterPreference(true); } },
    ]);
  }, [accountId, friends.sharing, encountersChoice]);
  const combinedPins=useMemo(()=>[...groupPins,...friends.pins.filter(f=>!groupPins.some(p=>p.user_id===f.user_id))],[groupPins.length?groupPins:null,friends.pins]);
  const [friendEdges, setFriendEdges] = useState([]);
  useEffect(() => {
    if ((!riding && !navigating) || !mapViewport || !combinedPins.length) {
      setFriendEdges((previous) => previous.length ? [] : previous);
      return;
    }
    let active = true;
    let projecting = false;
    const updateEdges = async () => {
      const map = mapViewRef.current;
      const here = navigationFix.current?.point;
      if (!map || !here || projecting) return;
      projecting = true;
      try {
        const candidates = await Promise.allSettled(combinedPins.map(async (pin) => {
          const coordinate = [pin.lon, pin.lat];
          const point = await map.getPointInView(coordinate);
          const position = friendEdgePosition(point, mapViewport, hasNavigation ? 158 : 104, riding ? 180 : 110);
          return position && { ...position, id: pin.user_id, meters: distM(here, coordinate) };
        }));
        if (!active) return;
        const nearestPerEdge = new Map();
        for (const candidate of candidates) {
          if (candidate.status !== 'fulfilled' || !candidate.value) continue;
          const marker = candidate.value;
          if (!nearestPerEdge.has(marker.edge) || nearestPerEdge.get(marker.edge).meters > marker.meters) {
            nearestPerEdge.set(marker.edge, marker);
          }
        }
        const next = [...nearestPerEdge.values()].map(({ meters, ...marker }) => ({
          ...marker, distance: formatTurnDistance(meters),
        }));
        setFriendEdges((previous) => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
      } finally {
        projecting = false;
      }
    };
    void updateEdges();
    const timer = setInterval(updateEdges, 500);
    return () => { active = false; clearInterval(timer); };
  }, [mapViewport, mapAttempt, combinedPins, riding, navigating, hasNavigation]);
  const [selectedFriendId, setSelectedFriendId] = useState(null);
  const [friendClock, setFriendClock] = useState(Date.now);
  const [incomingFriendCount, setIncomingFriendCount] = useState(0);
  const [friendCount, setFriendCount] = useState(0);
  const updateFriendCounts = useCallback(rows=>{
    setFriendCount(acceptedFriends(rows));
    setIncomingFriendCount(rows.filter(row=>row.status==='incoming').length);
  },[]);
  useEffect(() => {
    setIncomingFriendCount(0);
    setUnreadGroups(0);
  }, [accountId]);
  const [routeNotices, setRouteNotices] = useState([]);
  const [hiddenRouteNotices, setHiddenRouteNotices] = useState([]);
  const [pendingRouteNotice, setPendingRouteNotice] = useState(null);
  const [pendingRoomNotice, setPendingRoomNotice] = useState(null);
  const activity=useSummaries(requestSocial,Boolean(accountId && (libraryView==='menu' || (!riding && !navigation && !libraryView))));
  const activeGroup=Object.entries(activity).find(([,room])=>room.live&&!room.archived);
  useInvite(accountId,requestSocial,setPendingRoomNotice);
  const [pendingFriendNotice, setPendingFriendNotice] = useState(false);
  const pushProjectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim();
  const sharedCount = routeNotices.filter(entry => !entry.group_id).length;
  const openGroups = () => {
    setFriendsInitialTab('Groups');
    setFriendsInitialRoom(null);
    setLibraryView('friends');
  };
  const routeNotice = routeNotices.find(({ id }) => !hiddenRouteNotices.includes(id));
  const refreshRouteNotices = useCallback(async () => {
    if (!accountId || AppState.currentState !== 'active') return;
    try {
      const unread = await requestSocial('routeNotice:unread');
      if (Array.isArray(unread)) setRouteNotices(unread);
    } catch {
      // Retain the previous count when a connection is unavailable.
    }
  }, [accountId, requestSocial]);

  useEffect(() => {
    if (!accountId) return;
    void refreshRouteNotices();
    const timer = setInterval(refreshRouteNotices, 20000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshRouteNotices();
    });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [accountId, refreshRouteNotices, requestSocial]);

  useEffect(() => {
    if (!accountId) return;
    const openResponse = async (response) => {
      const data = response?.notification.request.content.data;
      if(!await currentNotice(data,accountId,requestSocial).catch(()=>false)||!active)return;
      if(data?.kind==='directMessage' && data.owner===accountId && typeof data.peer==='string')setPendingDirect({id:data.peer,direct:true,key:response.notification.request.identifier});
      else if(data?.kind==='rideReminder' && data.owner===accountId) setPendingRoomNotice({id:data.roomId,name:'Group',openRide:true});
      else if (data?.kind === 'friendRequest') setPendingFriendNotice(true);
      else if (data?.kind === 'roomMessage' && typeof data.roomId === 'string') setPendingRoomNotice({ id: data.roomId, name: 'Group', openChat:true });
      else if (data?.kind === 'roomInvite' && typeof data.roomId === 'string') setPendingRoomNotice({ id: data.roomId, invited: true });
      else if (data?.kind === 'groupRideCancelled') {
        void refreshRouteNotices();
        Alert.alert('Group ride cancelled', 'The organiser cancelled this ride.');
      } else if (typeof data?.sharedRouteId === 'string') setPendingRouteNotice(data.sharedRouteId);
      else return;
      void Notifications.clearLastNotificationResponseAsync().catch(() => {});
    };
    const subscription = Notifications.addNotificationResponseReceivedListener(openResponse);
    let active = true;
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (active) openResponse(response);
    }).catch(() => {});
    return () => { active = false; subscription.remove(); };
  }, [accountId, refreshRouteNotices, requestSocial]);

  useReminders(accountId,requestSocial,libraryView);
  const canPromptForSocialAlerts = libraryView === 'friends' || libraryView === 'shareRoute' ||
    libraryView === 'groupRide' || (libraryView === 'routes' && routesTab === 'shared');
  const socialPromptAttempted = useRef(false);
  useEffect(() => {
    if (!accountId || !pushProjectId) return;
    let active = true;
    let syncing = false;
    const syncNotifications = async () => {
      if (!active || syncing || AppState.currentState !== 'active') return;
      syncing = true;
      try {
        if (Platform.OS === 'android') {
          await Notifications.setNotificationChannelAsync('shared-routes', {
            name: 'Shared routes', importance: Notifications.AndroidImportance.DEFAULT,
          });
          await Notifications.setNotificationChannelAsync('friend-requests', {
            name: 'Friend requests', importance: Notifications.AndroidImportance.DEFAULT,
          });
          await Notifications.setNotificationChannelAsync('direct-messages', {
            name:'Friend messages', importance:Notifications.AndroidImportance.DEFAULT,
          });
          await Notifications.setNotificationChannelAsync('group-messages', {
            name: 'Group messages', importance: Notifications.AndroidImportance.DEFAULT,
          });
        }
        let permission = await Notifications.getPermissionsAsync();
        if (active && canPromptForSocialAlerts && permission.status === 'undetermined' &&
            permission.canAskAgain && !socialPromptAttempted.current) {
          socialPromptAttempted.current = true;
          permission = await Notifications.requestPermissionsAsync();
        }
        if (!active || !permission.granted) return;
        const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: pushProjectId });
        if (!active) return;
        await registerPush(AsyncStorage,accountId,token,requestSocial,()=>active);
      } catch {
        // Retry when the app returns to the foreground or a social screen opens.
      } finally {
        syncing = false;
      }
    };
    void syncNotifications();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncNotifications();
    });
    return () => { active = false; subscription.remove(); };
  }, [accountId, pushProjectId, requestSocial, canPromptForSocialAlerts]);

  const selectedFriendPin = friends.pins.find((pin) => pin.user_id === selectedFriendId);

  useEffect(() => {
    if (!selectedFriendPin) {
      if (selectedFriendId) setSelectedFriendId(null);
      return;
    }
    const timer = setInterval(() => setFriendClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [selectedFriendId, selectedFriendPin]);

  useEffect(() => {
    if (!accountId || (libraryView !== 'menu' && (libraryView || riding || navigation))) return;
    let active = true;
    let loading = false;
    const refresh = async () => {
      if (loading || AppState.currentState !== 'active') return;
      loading = true;
      try {
        await Promise.allSettled([
          requestSocial('list').then(rows=>{
            if(active) updateFriendCounts(rows);
          }),
          requestSocial('dm:inbox').then(rows=>{
            if(active)setDirectCount(Object.values(rows).reduce((n,r)=>n+r.unread,0));
          }),
          requestSocial('room:unread').then(counts=>{
            if(active) setUnreadGroups(unreadTotal(counts));
          }),
        ]);
      } finally { loading = false; }
    };
    void refresh();
    const timer = setInterval(refresh, libraryView==='menu' ? 15000 : 60000);
    const sub = AppState.addEventListener('change', state=>{if(state==='active')void refresh()});
    const push = Notifications.addNotificationReceivedListener(({request})=>{
      const data=request.content.data;
      if(data?.kind==='directMessage' && data.owner===accountId) void refresh();
    });
    return () => { active = false; clearInterval(timer); sub.remove(); push.remove(); };
  }, [accountId, libraryView, riding, hasNavigation, requestSocial, updateFriendCounts]);

  const centreFriend = () => {
    if (!selectedFriendPin || selectedFriendPin.expires <= Date.now()) return;
    const centerCoordinate = [selectedFriendPin.lon, selectedFriendPin.lat];
    startupCameraPending.current = false;
    setFollow(false);
    requestAnimationFrame(() => {
      if (selectedFriendPin.expires > Date.now()) {
        cameraRef.current?.setCamera({ centerCoordinate, zoomLevel: 15, animationDuration: 450 });
      }
    });
  };

  const friendLocations = useMemo(() => ({
    type: 'FeatureCollection',
    features: friends.pins.filter((pin) => !groupPins.some((member) => member.user_id === pin.user_id))
      .map(({ user_id, handle, lon, lat }) => ({
      type: 'Feature', id: user_id, properties: { name: `@${handle}`, userId: user_id },
      geometry: { type: 'Point', coordinates: [lon, lat] },
    })),
  }), [friends.pins, groupPins]);
  const [rerouteStatus, setRerouteStatus] = useState(null);
  const guidance=useGuidance(navigation,navigationFix,rerouteStatus,trailKey);
  const tollKey='tolls:'+trailKey,touched=useRef(false);
  const [preferredToll,setPreferredToll]=useState(false);
  useEffect(()=>{let alive=true; AsyncStorage.getItem(tollKey).then(v=>{
    if(alive&&!touched.current){setPreferredToll(v==='1');setAvoidExploreTolls(v==='1');setAvoidDirectionTolls(v==='1')}
  }).catch(()=>{});return()=>{alive=false}},[tollKey]);
  const rememberToll=value=>{
    touched.current=true;setPreferredToll(value);
    if(value!==avoidExploreTolls){setExploreLoops([]);loopOrigin.current=null}
    setAvoidExploreTolls(value);setAvoidDirectionTolls(value);
    AsyncStorage.setItem(tollKey,value?'1':'0').catch(()=>Alert.alert('Could not save toll preference'));
  };
  const rankRoads = junctionTilesEnabled ? junctionCount : knownRoads.current.size - junctionCount;
  const previousRoads=useRef(null);
  useEffect(()=>{
    const n=rankRoads;
    const old=previousRoads.current;previousRoads.current=n;
    if(riding&&old!=null&&rideUnlocks.current.size&&Math.floor(n/100)>Math.floor(old/100))setRecordingNotice(Math.floor(n/100)*100+' road sections unlocked');
  },[rankRoads,riding]);
  const navigationRevision = useRef(0);

  useEffect(() => {
    const room = roomMeetup ?? roomRide;
    if (room && riding) lastRoom.current = {id:room.id, name:room.name, startedAt:rideStartedAt.current, owner:trailKey};
  }, [roomMeetup, roomRide, riding, trailKey]);

  const stopDirections = () => {
    setRestorePlan(null);
    lastCheckpoint.current=null;
    saveNavigation(null);
    groupGpsRequest.current?.abort();
    navigationRevision.current += 1;
    pendingNavigationStops.current = null;
    setNavigation(null);
    setRerouteStatus(null);
    setStopSearch(null);
    setRoomMeetup(null);
    setRoomRide(null);
  };

  const activeLines = navigation?.lines;
  const arrived = navigation?.arrived;
  const sharedCourse = roomRide?.phase === 'riding' && !roomRide.catchUp ? roomRide.route : null;
  const courseOffsets = useMemo(()=>sharedCourse ? routeOffsets(sharedCourse.lines) : null,[sharedCourse]);
  const lastCheckpoint = useRef(null);
  useEffect(()=>{
    if (!riding || finishingRideRef.current) return;
    const room = roomMeetup ?? roomRide;
    if (!room && !navigating) {
      if (arrived) {lastCheckpoint.current=null;saveNavigation(null);}
      return;
    }
    setRestorePlan(null);
    const revision=navigationRevision.current;
    const write = () => {
      if (finishingRideRef.current || !ridingRef.current || revision!==navigationRevision.current) return;
      const pending = pendingNavigationStops.current;
      const stops = pending && pending.lines === navigation?.lines ? pending.remaining : navigation?.remaining;
      const progress = room && courseProgress.current.get(room.revision);
      const snapshot = {owner:trailKey,startedAt:rideStartedAt.current,
        room:room ? {id:room.id,revision:room.revision,meetup:!!roomMeetup&&!room.catchUp,progress} : null,
        stops:room ? undefined : stops, avoidTolls:navigation?.preferences?.avoidTolls,
        mode:navigation?.preferences?.mode};
      const key = JSON.stringify({...snapshot,room:snapshot.room && {...snapshot.room,progress:Math.floor((progress||0)/50)}});
      if(lastCheckpoint.current !== key) {
        lastCheckpoint.current=key;
        saveNavigation(snapshot);
      }
    };
    write();
    const timer=setInterval(write,4000);
    const checkpoint=AppState.addEventListener('change',state=>{
      if(state!=='active') write();
    });
    return ()=>{clearInterval(timer);checkpoint.remove();};
  },[riding,roomMeetup,roomRide,navigating,arrived,activeLines,trailKey]);
  useEffect(()=>{
    if (!sharedCourse || !courseOffsets || !navigating) return;
    let last;
    const revision=roomRide.revision;
    const tick=()=>{
      const fix=navigationFix.current;
      if (!fix || fix===last || fix.accuracy>40 || Date.now()-fix.timestamp>8000) return;
      const previous=courseProgress.current.get(revision) ?? 0;
      const span=last ? Math.max(100,(fix.timestamp-last.timestamp)*0.055) : 400;
      const match=locateOnRoute(fix.point,sharedCourse.lines,courseOffsets,previous,span,fix);
      if(match.distance<=55) {
        courseProgress.current.set(revision,Math.max(previous,match.meters));
        last=fix;
      }
    };
    tick();
    const timer=setInterval(tick,2000);
    return ()=>clearInterval(timer);
  },[sharedCourse,courseOffsets,navigating,roomRide?.revision]);
  const remainingStops = navigation?.remaining;
  const throughStops = navigation?.throughStops;
  const activeOffsets = navigation?.offsets;
  const directionPreferences = navigation?.preferences;
  useEffect(() => {
    if (!activeLines || arrived) return;
    let active = true;
    const revision = navigationRevision.current;
    let previousFix;
    let offRouteFixes = 0;
    const evidence = {}, arrival = {}, paceHistory = {};
    const finish = activeLines.at(-1).at(-1);
    const loop = navigation.totalMeters > 180 && distM(activeLines[0][0], finish) <= 60;
    const schedule = navigation;
    let lastRequest = 0;
    let rerouting = false;
    let remaining = remainingStops;
    // Prefer the ordered leg boundary when several stops use the same junction.
    const stopPositions=remaining.slice(0,-1).map((stop,i)=>{
      const leg=navigation.realLegs?.[i]??(activeLines.length-remaining.length+i);
      const edge=activeLines[leg]?.at(-1);
      return edge && distM(edge,stop)<=50 ? {meters:activeOffsets[leg].at(-1),distance:distM(edge,stop)}
        : locateOnRoute(stop,activeLines,activeOffsets,0,Infinity);
    });
    pendingNavigationStops.current = { lines: activeLines, remaining };
    let progress = 0;
    const timer = setInterval(async () => {
      if (revision !== navigationRevision.current) return;
      const fix = navigationFix.current;
      if (!fix || fix === previousFix || Date.now() - fix.timestamp > 10_000) return;
      const gapSeconds = previousFix ? (fix.timestamp - previousFix.timestamp) / 1000 : 0;
      if (previousFix && gapSeconds <= 0) return;
      if (gapSeconds > 10) offRouteFixes = 0;
      const windowMeters = previousFix ? Math.max(50, Math.min(gapSeconds>10?5000:800, gapSeconds * 50 + 30)) : 180;
      previousFix = fix;
      const { point, accuracy } = fix;
      const fixOnRoute = locateOnRoute(point, activeLines, activeOffsets, progress, windowMeters, fix);
      const decision = routeEvidence(evidence, fix, fixOnRoute, gapSeconds);
      const stop = stopPositions[0];
      if (stop && !decision.away && passedStop({distance:distM(point,remaining[0]), accuracy, gap:gapSeconds,
        along:fixOnRoute.meters,offset:stop.meters,error:fixOnRoute.distance,stopError:stop.distance})) {
        stopPositions.shift();
        remaining = remaining.slice(1);
        pendingNavigationStops.current = { lines: activeLines, remaining };
      }

      const offRoute = decision.away;
      offRouteFixes = evidence.count;
      if (decision.reroute && !rerouting && Date.now() - lastRequest >= 15_000) {
        lastRequest = Date.now();
        rerouting = true;
        setRerouteStatus('Finding a new route…');
        try {
          const requestedStops = remaining;
          const updated = sharedCourse
            ? await courseDirections(point,sharedCourse,courseProgress.current.get(roomRide.revision)||0,requestedStops,directionPreferences)
            : await recoverDirections(fix, requestedStops, throughStops, directionPreferences);
          if (!active || revision !== navigationRevision.current) return;
          const latest = navigationFix.current;
          const drift = latest ? distM(latest.point,point) : Infinity;
          const movedOff = drift > 45 && (!updated || !latest ||
            locateOnRoute(latest.point,updated.lines,updated.offsets,0,Math.min(180,drift+50)).distance > 35);
          if (offRouteFixes < 3 || remaining !== requestedStops || movedOff || drift > 160 ||
              !latest || Date.now()-latest.timestamp>10000) {
            lastRequest = Date.now() - 10000;
            setRerouteStatus(null);
            return;
          }
          if (!updated) throw new Error('No replacement route');
          setNavigation((state) => state?.lines === activeLines && !state.arrived
            ? { ...updated, meetupRevision: state.meetupRevision } : state);
          setRerouteStatus(null);
        } catch {
          if (active && revision === navigationRevision.current) setRerouteStatus('Could not reroute. Retrying if you stay off route.');
        } finally {
          rerouting = false;
        }
        return;
      }
      if (offRoute || rerouting) { arrival.first=null; return; }
      setRerouteStatus(null);
      if (fixOnRoute.meters >= progress || progress - fixOnRoute.meters >= 9) {
        progress = fixOnRoute.meters;
      }
      const nextProgress = progress;
      const reached = arrivalConfirmed(arrival,fix,nextProgress,schedule.totalMeters,
        distM(point,finish),remaining.length,loop);
      const pace = paceFactor(paceHistory,fix.timestamp,remainingTravelSeconds({...schedule,progress,pace:1}));
      setNavigation((state) => {
        if (!state || state.lines !== activeLines || state.arrived) return state;
        let index = state.index;
        while (index > 0 && nextProgress < state.steps[index - 1].meters - 20) index -= 1;
        while (index < state.steps.length - 1 && nextProgress >= state.steps[index].meters + 8) index += 1;
        return { ...state, progress: nextProgress, index, pace, arrived: reached };
      });
    }, 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [activeLines, activeOffsets, arrived, remainingStops, throughStops, directionPreferences,sharedCourse,roomRide?.revision]);
  const [savingRoute, setSavingRoute] = useState(false);
  const savingRouteRef = useRef(false);

  const archive=useMemo(()=>rideArchive(AsyncStorage,RIDES_KEY,trailKey),[RIDES_KEY,trailKey]);
  const archiveRevision=useRef(0);
  useEffect(() => {
    const revision=archiveRevision.current;
    let alive=true;
    migrateRides(AsyncStorage,trailKey).then(()=>AsyncStorage.getItem(RIDES_KEY)).then(async(saved) => {
      const list = await archive.read(readRiderArchive(saved,trailKey));
      if(!alive||archiveRevision.current!==revision)return;
      if (!Array.isArray(list)) throw Error();
      archiveRevision.current++;
      publishArchive(list);
      setHistoryStatus('ready');
    }).catch(() => {if(alive && revision===archiveRevision.current)setHistoryStatus('error')});
    return ()=>{alive=false};
  }, [historyRetry]);

  useEffect(() => {
    AsyncStorage.getItem(QUICK_PLACES_KEY).then((raw) => {
      if (raw) setQuickPlaces(JSON.parse(raw));
    }).catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const data = await loadDiscovery(trailKey);
      if (!active) return;
      trailRef.current = data.lines;
      knownRoads.current = new Set(data.roadIds);
      setJunctionCount([...knownRoads.current].filter((id) => id.startsWith(JUNCTION_ID_PREFIX)).length);
      offlineBatches.current = data.pending;
      setPendingMatches(data.pending.length);
      setTrail([...data.lines]);
      setTrailLoaded(true);
    })().catch(() => {
      if (active) Alert.alert('Could not load discoveries', 'Reopen JOYRYDE to try again.');
    });
    AsyncStorage.getItem(ROUTES_KEY).then((raw) => {
      if (active && raw) setRoutes(JSON.parse(raw));
    }).catch(() => {});
    return () => { active = false; };
  }, [accountId, trailKey]);

  useEffect(() => {
    if (!trailLoaded) return;
    backupActions.current = {
      owner: accountId,
      read: async () => {
        await matchQueue.current;
        if (ridingRef.current || finishingRideRef.current) throw Error('Finish recording first');
        return { lines: trailRef.current, roadIds: [...knownRoads.current] };
      },
      restore: async (backup) => {
        const write = matchQueue.current.then(async () => {
          if (ridingRef.current || finishingRideRef.current) throw Error('Finish recording first');
          const lines = [...new Map([...trailRef.current, ...backup.lines].map((line) => {
            const forward = JSON.stringify(line);
            const reverse = JSON.stringify([...line].reverse());
            return [forward < reverse ? forward : reverse, line];
          })).values()];
          const roadIds = [...new Set([...knownRoads.current, ...backup.road_ids])];
          await AsyncStorage.setItem(trailKey, JSON.stringify({ lines, roadIds, pending: offlineBatches.current }));
          knownRoads.current = new Set(roadIds);
          setJunctionCount(roadIds.filter((id) => id.startsWith(JUNCTION_ID_PREFIX)).length);
          trailRef.current = lines;
          setTrail(lines);
        });
        matchQueue.current = write.catch(() => {});
        await write;
      },
    };
    return () => { backupActions.current = null; };
  }, [trailLoaded, backupActions]);

  const verificationKey = useMemo(() => rides.filter(ride =>
    ride.owner === trailKey && ride.unlockCount != null && !ride.discoveryPending
  ).map(ride => ride.startedAt).join(','), [rides, trailKey]);

  useEffect(() => {
    if (!junctionTilesEnabled || !trailLoaded || discoveryChoice !== true) return;
    let active = true;
    const processTile = async () => {
      const state = junctionRollout.current;
      if (!active || state.active || historyStatus!=='ready' || !discoveryAllowed.current || AppState.currentState !== 'active') return;
      state.active = true;
      const revision = discoveryRevision.current;
      try {
        if (!riding && (state.verificationKey !== verificationKey || state.traceOwner !== trailKey)) {
          state.traceOwner = trailKey;
          state.traces = indexRepairTraces(rides, trailKey);
          state.verificationKey = verificationKey;
          state.cursor = 0;
          state.generation += 1;
        }
        const lines = trailRef.current;
        if (state.lines !== lines) {
          state.tiles = indexJunctionTrails(lines);
          state.lines = lines;
          state.generation += 1;
        }
        const keys = [...state.tiles.keys()].reverse();
        for (let index = 0; index < keys.length; index += 1) {
          const key = keys[state.cursor % keys.length];
          state.cursor = (state.cursor + 1) % keys.length;
          if(!supportedCell(key))continue;
          const checked = state.checked.get(key);
          if (checked?.generation === state.generation || checked?.retryAt > Date.now()) continue;

          state.lastKey=key;
          let tile;
          try {
            tile = await loadJunctionTile(key);
            if (!active || !discoveryAllowed.current || revision !== discoveryRevision.current) return;
            if (!tile) {
              state.checked.set(key, { issue:'missing',retryAt: Date.now() + 3600_000 });
              return;
            }
            const {ids, repairs} = verifyJunctionTile(state.tiles, tile, riding ? null : state.traces);
            const write = matchQueue.current.then(async () => {
              if (!active || !discoveryAllowed.current || revision !== discoveryRevision.current) return;
              const roadIds = new Set([...knownRoads.current, ...ids]);
              const nextLines = appendUnique(trailRef.current, repairs);
              if (roadIds.size === knownRoads.current.size && nextLines === trailRef.current) return;
              // Attribute only newly verified sections supported by one saved ride.
              // Persist the receipt before the global ID so interrupted writes can replay safely.
              const added = new Set(ids.filter(id=>!knownRoads.current.has(id)));
              if (added.size) {
                const count=[...knownRoads.current].filter(id=>id.startsWith(JUNCTION_ID_PREFIX)).length;
                const credits=new Map();
                let n=count;
                for (const id of added) {
                  credits.set(id,roadXP(n+1)-roadXP(n));
                  n++;
                }
                const assignments=new Map();
                for (const ride of [...recentRides.current].reverse()) {
                  if (!added.size) break;
                  if (ride.owner!==trailKey || !ride.unlockLines?.length || !Number.isFinite(ride.roadsStart)) continue;
                  let index=tileOwners.current.get(ride.unlockLines);
                  if (!index) {
                    index=indexJunctionTrails(ride.unlockLines);
                    tileOwners.current.set(ride.unlockLines,index);
                  }
                  if (!index.has(key)) continue;
                  const subset=tile.sections.filter(section=>added.has(section.id));
                  const matches=verifyJunctionTile(index,{version:1,sections:subset}).ids;
                  if (!matches.length) continue;
                  assignments.set(ride.startedAt,matches.map(id=>[id,credits.get(id)]));
                  for(const id of matches) added.delete(id);
                }
                if (assignments.size) {
                  await updateRides(all=>all.map(ride=>ride.owner===trailKey && assignments.has(ride.startedAt)
                    ? creditVerified(ride,assignments.get(ride.startedAt)) : ride));
                  for(const entries of assignments.values()) {
                    for(const [id,xp] of entries) excludeLateCredit(id,1,xp);
                  }
                }
              }
              await AsyncStorage.setItem(trailKey, JSON.stringify({
                lines: nextLines, roadIds: [...roadIds], pending: offlineBatches.current,
              }));
              // Repairs are already covered by this verification pass.
              // Only new matcher output or restored trails need a fresh pass.
              if (nextLines !== trailRef.current && trailRef.current === state.lines) {
                state.tiles = indexJunctionTrails(nextLines);
                state.lines = nextLines;
              }
              if (nextLines !== trailRef.current) {
                trailRef.current = nextLines;
                setTrail(nextLines);
              }
              knownRoads.current = roadIds;
              setJunctionCount([...roadIds].filter((id) => id.startsWith(JUNCTION_ID_PREFIX)).length);
            });
            matchQueue.current = write.catch(() => {});
            await write;
            state.checked.set(key, { generation: state.generation });
          } catch {
            state.checked.set(key, { issue:'offline',retryAt: Date.now() + 120_000 });
          }
          return;
        }
      } catch {
        // Leave saved trails available for the next processing interval.
      } finally {
        state.active = false;
        if(active && state.lastChange!==state.checked.get(state.lastKey)){
          state.lastChange=state.checked.get(state.lastKey);
          refreshCoverage(t=>t+1);
        }
      }
    };
    void processTile();
    const timer = setInterval(processTile, riding ? 30_000 : 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [discoveryChoice, trailLoaded, verificationKey, riding, trailKey,historyStatus]);

  const updateRides = useCallback((change, intent) => {
    const write = rideWrites.current.then(async () => {
      await migrateRides(AsyncStorage,trailKey);
      const raw = await AsyncStorage.getItem(RIDES_KEY);
      const previous=readRiderArchive(raw,trailKey);
      const current = archiveRevision.current ? archiveRows.current : await archive.read(previous);
      const now = Date.now();
      const {expired:stale} = partitionRides(current,now);
      const keep = stale.length ? current.filter(row=>!stale.includes(row)) : current;
      const next = change(keep);
      protectHistory(previous, next, trailKey, now, intent);
      await archive.save(next,previous);
      archiveRevision.current++;
      publishArchive(next);
      // Only remove an expired original after the archive commit succeeds.
      for (const row of stale) {
        const uri = ridePhotoUri(row.photoFile);
        if (uri && !next.some(ride=>ride.photoFile===row.photoFile)) {
          await FileSystem.deleteAsync(uri,{idempotent:true}).catch(()=>{});
        }
      }
      setHistoryStatus('ready');
    });
    rideWrites.current = write.catch(() => {});
    return write;
  }, []);

  useEffect(() => {
    if (nextExpiry == null) return;
    let timer, alive = true, pending = false;
    const schedule = () => {
      if (!alive || pending) return;
      clearTimeout(timer);
      const left = nextExpiry - Date.now();
      if (left > 0) {
        timer = setTimeout(schedule, Math.min(left, recoveryWindow));
        return;
      }
      pending = true;
      setDeletedRides(rows=>rows.filter(row=>row.deletedAt+recoveryWindow>Date.now()));
      updateRides(rows=>rows).catch(()=>{
        pending = false;
        if (alive) timer = setTimeout(schedule, 60000);
      });
    };
    schedule();
    const listener = AppState.addEventListener('change', state=>{if(state==='active')schedule()});
    return ()=>{alive=false;clearTimeout(timer);listener.remove()};
  }, [nextExpiry, updateRides]);

  const saveDiscoveryChoice = useCallback(async (allowed) => {
    if (consentWriting.current) return;
    consentWriting.current=true;
    discoveryRevision.current += 1;
    const since = allowed ? Date.now() : null;
    discoveryStart.current = null;
    discoveryAllowed.current = false;
    if (!allowed) {
      if (ridingRef.current) discoveryBreaks.current.push(rideLineRef.current.length);
      pendingSamples.current = [];
      liveDiscoveryRef.current = { lines: [] };
      setLiveDiscoveryLines([]);
      setMatchingFailed(false);
    }
    setDiscoveryChoice(allowed);
    try {
      await AsyncStorage.setItem(DISCOVERY_PERMISSION_KEY, allowed ? String(since) : 'deny');
      discoveryStart.current = since;
      discoveryAllowed.current = allowed;
    } catch {
      if (allowed) {
        discoveryAllowed.current = false;
        pendingSamples.current = [];
        setDiscoveryChoice(false);
      }
      if (!allowed) await AsyncStorage.removeItem(DISCOVERY_PERMISSION_KEY).catch(()=>{});
      Alert.alert('Could not save your choice', 'Discovery is paused. Check your settings before the next ride.');
    } finally { consentWriting.current=false; }
  }, []);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(DISCOVERY_PERMISSION_KEY).then((saved) => {
      if (!active) return;
      const since = consentSince(saved);
      discoveryStart.current = since;
      const choice = since ? true : saved === 'deny' ? false : null;
      discoveryAllowed.current = choice === true;
      setDiscoveryChoice(choice);
    }).catch(() => { if (active) setDiscoveryChoice(null); });
    return () => { active = false; };
  }, []);

  const askDiscoveryPermission = useCallback(() => new Promise((resolve) => {
    const choose = (allow) => { void saveDiscoveryChoice(allow).finally(resolve); };
    Alert.alert('Unlock roads as you ride?', 'JOYRYDE sends GPS points to Geoapify to match roads and colour them in on your map. Only points recorded during rides are collected. Offline points can be matched later.', [
      { text: 'Not now', style: 'cancel', onPress: () => choose(false) },
      { text: 'Allow road discovery', onPress: () => choose(true) },
    ], { cancelable: false });
  }), [saveDiscoveryChoice]);

  const processMatches = useCallback(async () => {
    if (recovering.current) return;
    if (!discoveryAllowed.current || !GEOAPIFY_TEST_KEY || matchingActive.current || Date.now() < retryMatchingAt.current) return;
    await matchQueue.current;
    if (!discoveryAllowed.current || matchingActive.current || !offlineBatches.current.length || Date.now() < retryMatchingAt.current) return;
    matchingActive.current = true;
    const revision = discoveryRevision.current;
    try {
      const batch = readyBatch(offlineBatches.current, Date.now());
      if (!batch) return;
      const {retry, matched, rejected} = batch.matched ? batch : await resolveDiscovery(batch, samples => {
        if (!discoveryAllowed.current || revision !== discoveryRevision.current) throw new Error('Discovery paused');
        return matchRoads(samples);
      });
      const write = matchQueue.current.then(async () => {
        if (!discoveryAllowed.current || revision !== discoveryRevision.current) return;
        const pending = offlineBatches.current.filter(item => item.id !== batch.id);
        if (retry) {
          const deferred = [...pending, retry];
          await AsyncStorage.setItem(trailKey, JSON.stringify({
            lines: trailRef.current, roadIds: [...knownRoads.current], pending: deferred,
          }));
          offlineBatches.current = deferred;
          setMatchingFailed(false);
          return;
        }
        const fresh = batch.fresh ? new Map(batch.fresh) : new Map();
        if (!batch.matched) {
          for (const { roads } of matched) {
            for (const { id, line } of roads) {
              if (knownRoads.current.has(id)) continue;
              const segments = fresh.get(id) ?? [];
              segments.push(line);
              fresh.set(id, segments);
            }
          }
          const lines = appendUnique(trailRef.current, matched.flatMap((entry) => entry.lines));
          const roadIds = [...knownRoads.current, ...fresh.keys()];
          const staged = [{ id: batch.id, samples: batch.samples, matched: [], rejected, fresh: [...fresh] }, ...pending];
          await AsyncStorage.setItem(trailKey, JSON.stringify({ lines, roadIds, pending: staged }));
          trailRef.current = lines;
          knownRoads.current = new Set(roadIds);
          offlineBatches.current = staged;
          setTrail(lines);
        }

        const rideId = batch.samples[0].rideId;

        if (rideId != null) {
          if (rideId === rideStartedAt.current && (ridingRef.current || finishingRideRef.current || interruptedRef.current)) {
            // The queue retains the matched result until its per-ride receipt is durable.
            // Replaying a receipt merges road IDs instead of incrementing a counter.
            if (fresh.size || rejected) {
              const receipt = {owner:trailKey,id:batch.id,roads:[...fresh],rejected};
              await AsyncStorage.setItem(rideLocationKey(rideId)+':unlock:'+batch.id,JSON.stringify(receipt));
            }
            const leg=sessions.current.find(l=>withinLeg(batch.samples,l.from,l.until??Infinity));
            if(leg&&!appliedRideBatches.current.has(batch.id))leg.roads+=fresh.size;
            for (const [id, segments] of fresh) rideUnlocks.current.set(id, segments);
            appliedRideBatches.current.add(batch.id);
            if (rejected) rideMatchingFailed.current = true;
          }
          const countAfter = !junctionTilesEnabled && fresh.size
            ? [...knownRoads.current].filter(id=>!id.startsWith(JUNCTION_ID_PREFIX)).length : 0;
          const matchXP=roadXP(countAfter)-roadXP(countAfter-fresh.size);
          const fromPast=!junctionTilesEnabled && fresh.size && rideStartedAt.current!==rideId;
          if(fromPast) excludeLateCredit(batch.id,fresh.size,matchXP);
          await updateRides((rides) => rides.map((ride) => {
            if (ride.startedAt !== rideId || (ride.owner && ride.owner !== trailKey)) return ride;
            const applied = ride.appliedMatchBatches ?? [];
            const alreadyApplied = applied.includes(batch.id);
            return {
              ...ride,
              sessions:alreadyApplied?ride.sessions:ride.sessions?.map(row=>row.intervals?.some(([a,b])=>withinLeg(batch.samples,a,b))?{...row,roads:row.roads+fresh.size}:row),
              ...(!junctionTilesEnabled && !alreadyApplied && Number.isFinite(ride.roadsEnd)
                ? {roadsEnd:ride.roadsEnd+fresh.size,roadAdjustment:(ride.roadAdjustment??0)+matchXP-
                    (roadXP(ride.roadsEnd+fresh.size)-roadXP(ride.roadsEnd))} : {}),
              unlockCount: (ride.unlockCount ?? 0) + (alreadyApplied ? 0 : fresh.size),
              unlockLines: alreadyApplied ? ride.unlockLines : [...(ride.unlockLines ?? []), ...[...fresh.values()].flat()],
              appliedMatchBatches: alreadyApplied ? applied : [...applied, batch.id],
              rejectedDiscoveryBatch: Boolean(ride.rejectedDiscoveryBatch || rejected),
              discoveryPending: pending.some(({ samples }) => samples[0].rideId === rideId),
              unlocksIncomplete: Boolean(ride.rejectedDiscoveryBatch || rejected || pending.some(({ samples }) => samples[0].rideId === rideId)),
            };
          }));
        }

        await AsyncStorage.setItem(trailKey, JSON.stringify({
          lines: trailRef.current, roadIds: [...knownRoads.current], pending,
        }));
        offlineBatches.current = pending;
        setPendingMatches(pending.length);
        setMatchingFailed(false);
      });
      matchQueue.current = write.catch(() => {});
      await write;
      offlineFailures.current=0;
      retryMatchingAt.current=0;
    } catch (error) {
      const delay = [5000,15000,30000,60000,120000][Math.min(4,offlineFailures.current++)];
      retryMatchingAt.current = Date.now() + ([401,403,429].includes(error.status) ? Math.max(60000,delay) : delay);
      setMatchingFailed(true);
    } finally {
      matchingActive.current = false;
    }
  }, [updateRides]);

  const flushSamples = useCallback((keepLast = false) => {
    const samples = pendingSamples.current;
    const {tail, batch} = discoveryWindow(samples, keepLast);
    pendingSamples.current = tail;
    if (!discoveryAllowed.current || !GEOAPIFY_TEST_KEY) return;
    if (batch) unstoredBatches.current.set(batch.id, batch);
    if (!unstoredBatches.current.size) return;
    const write = matchQueue.current.then(async () => {
      const staged = [...unstoredBatches.current.values()];
      if (!staged.length) return;
      const existing = new Set([...offlineBatches.current.map((batch) => batch.id), ...appliedRideBatches.current]);
      const pending = [...offlineBatches.current, ...staged.filter((batch) => !existing.has(batch.id))];
      await AsyncStorage.setItem(trailKey, JSON.stringify({
        lines: trailRef.current, roadIds: [...knownRoads.current], pending,
      }));
      offlineBatches.current = pending;
      for (const { id } of staged) unstoredBatches.current.delete(id);
      setPendingMatches(pending.length);
    });
    matchQueue.current = write.catch(() => {
      if (samples[0]?.rideId != null && samples[0].rideId === rideStartedAt.current) rideMatchingFailed.current = true;
      setMatchingFailed(true);
    });
    void matchQueue.current.then(processMatches);
  }, [processMatches]);

  useEffect(() => () => {
    flushSamples();
    discoveryAllowed.current = false;
    discoveryRevision.current += 1;
  }, [flushSamples]);

  const speedWindow = useRef({});
  const onLocation = useCallback(
    (loc) => {
      const { longitude, latitude, accuracy } = loc.coords;
      if (!(accuracy > 0 && accuracy <= 30) || !Number.isFinite(loc.timestamp) ||
          loc.timestamp > Date.now()+1000 || !Number.isFinite(longitude) || !Number.isFinite(latitude) ||
          Math.abs(longitude)>180 || Math.abs(latitude)>90) return;
      const pt = [longitude, latitude];
      const recording = ridingRef.current && loc.timestamp >= rideStartedAt.current;
      if (recording && loc.timestamp <= lastRecordedTime.current) return;
      if (ridingRef.current && !recording) return;
      const previousTime = lastRecordedTime.current;
      const previousPoint = lastPtRef.current;
      const separated = recording && previousPoint && (loc.timestamp-previousTime>15000 ||
        distM(previousPoint,pt)>Math.max(65,(loc.timestamp-previousTime)*0.085+30));
      if (separated) {
        flushSamples();
        lastPtRef.current = null;
      }
      const eligible = recording && discoveryAllowed.current && permittedFix(loc,discoveryStart.current,rideStartedAt.current);
      if (eligible && GEOAPIFY_TEST_KEY && (!loc.alreadyProcessed || (recovering.current && loc.discoveryEnabled))) {
        const seconds = Math.floor(loc.timestamp / 1000);
        const rideId = rideStartedAt.current;
        const last = pendingSamples.current.at(-1);
        if (last && (last.rideId !== rideId || seconds - last.seconds > 30)) flushSamples();
        const firstNew = pendingSamples.current.find(sample => !sample.context);
        if (firstNew && seconds - firstNew.seconds >= 30) {
          flushSamples(true);
        }
        const previous = pendingSamples.current.at(-1);
        if (!previous || (seconds - previous.seconds >= 2 && distM(previous.point, pt) >= 10)) {
          pendingSamples.current.push({ point: pt, seconds, rideId });
        }
      }

      if (!recording || loc.timestamp <= lastRecordedTime.current) return;
      lastRecordedTime.current = loc.timestamp;
      if(ridingRef.current){
        sample(telemetry.current,loc);
        if(rest.current.enabled){
          const prevPause=rest.current.paused;
          pauseSample(rest.current,loc,distM);
          if(!!prevPause!==!!rest.current.paused&&!recovering.current)setRecordingNotice(rest.current.paused?'Timer paused · GPS stays on':'Timer resumed');
        }
      }
      const prev = lastPtRef.current;

      if (!prev || distM(prev, pt) >= 10) {
        if (ridingRef.current) {
          if (prev) statsRef.current.meters += distM(prev,pt);
          else if(rideLineRef.current.length)recordingBreaks.current.push(rideLineRef.current.length);
          if (!prev || !eligible) discoveryBreaks.current.push(rideLineRef.current.length);
          rideLineRef.current.push(pt);
        }
        lastPtRef.current = pt;
      }

      if (ridingRef.current) {
        const measurement = speedSample(speedWindow.current,loc);
        statsRef.current.speed = measurement?.speed ?? 0;
        if (measurement) statsRef.current.top = Math.max(statsRef.current.top, measurement.confirmed);
      }
    },
    [flushSamples]
  );

  const roadFrame=useRef(null),reducedMotion=useRef(true);
  useEffect(()=>{
    AccessibilityInfo.isReduceMotionEnabled().then(v=>{reducedMotion.current=v}).catch(()=>{});
    return()=>clearInterval(roadFrame.current)
  },[]);
  const animateRoad=lines=>{
    clearInterval(roadFrame.current);
    const line=lines.at(-1),a=line?.at(-2),b=line?.at(-1);
    if(!a||!b||reducedMotion.current||prefs.power||AppState.currentState!=='active')return setLiveDiscoveryLines(lines);
    const start=Date.now();
    roadFrame.current=setInterval(()=>{
      const k=Math.min(1,(Date.now()-start)/230);
      if(!ridingRef.current||liveDiscoveryRef.current.lines!==lines||k>=1){
        clearInterval(roadFrame.current);
        if(ridingRef.current&&liveDiscoveryRef.current.lines===lines)setLiveDiscoveryLines(lines);
        return;
      }
      setLiveDiscoveryLines([...lines.slice(0,-1),[...line.slice(0,-1),a.map((v,i)=>v+(b[i]-v)*k)]]);
    },45)
  };
  const locationPermissionRequest = useRef(null);
  const ensureForegroundLocation = () => {
    if (locationPermissionRequest.current) return locationPermissionRequest.current;
    const pending = (async () => {
      try {
        let access = await Location.getForegroundPermissionsAsync();
        if (!access.granted && access.canAskAgain) access = await Location.requestForegroundPermissionsAsync();
        setPermission(access.status);
        return access.granted;
      } catch {
        return false;
      }
    })();
    locationPermissionRequest.current = pending;
    void pending.finally(() => { locationPermissionRequest.current = null; });
    return pending;
  };

  useEffect(() => {
    let active = true;
    const read = () => {
      void Location.getForegroundPermissionsAsync().then(({ status }) => {
        if (active) setPermission(status);
      }).catch(() => {});
    };
    read();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') read(); });
    return () => { active = false; subscription.remove(); };
  }, []);

  useEffect(() => {
    const cancel = () => { groupGpsRequest.current?.abort(); };
    const listener = AppState.addEventListener('change', state => {
      // An iOS permission sheet briefly makes the app inactive.
      if (state === 'background') cancel();
    });
    return () => { cancel(); listener.remove(); };
  }, [libraryView]);

  const withGroupGps = async (run, signal) => {
    if (groupGpsRequest.current || signal?.aborted || AppState.currentState === 'background') return;
    const controller = new AbortController();
    groupGpsRequest.current = controller;
    const revision = navigationRevision.current;
    const cancelled = () => controller.signal.aborted || signal?.aborted || navigationRevision.current !== revision;
    try {
      const result = await waitForGroupGps({
        services: () => Location.hasServicesEnabledAsync(),
        permission: ensureForegroundLocation,
        read: () => gpsFailed.current ? null : navigationFix.current,
        boost: () => {
          setGroupGpsBoost(true);
          setFindingGroupGps(true);
          if (gpsFailed.current) retryGps(n => n + 1);
        },
        cancelled,
      });
      if (cancelled() || result === 'cancelled') return;
      setFindingGroupGps(false);
      if (result !== 'ready') {
        Alert.alert('Location needed', gpsHelp[result], [
          { text: 'Close', style: 'cancel' },
          { text: 'Open Settings', onPress: () => { void Linking.openSettings().catch(() => {}); } },
        ]);
        return;
      }
      // Keep updates running through the plan refresh, including when
      // a usable fix was already close to its 10-second expiry.
      if (idlePanel) setGroupGpsBoost(true);
      return await run(cancelled);
    } finally {
      groupGpsRequest.current = null;
      setFindingGroupGps(false);
      setGroupGpsBoost(false);
    }
  };
  const preciseGps = Boolean(groupGpsBoost || riding || navigating || roomMeetup || drawing || addressPlanner);
  const idlePanel=Boolean(libraryView);
  // location watcher
  useEffect(() => {
    if (!trailLoaded || permission !== 'granted') return;
    let sub;
    let active = true;
    gpsFailed.current = false;
    setLocationFailed(false);
    if (startupCameraPending.current) setLocatingStartup(true);
    const timeout = setTimeout(() => setLocatingStartup(false), 5000);
    (async () => {
      try {
        Location.getLastKnownPositionAsync({ maxAge: 86_400_000, requiredAccuracy: 1000 })
          .then((cached) => {
            if (!active || !cached || !startupCameraPending.current) return;
            const centerCoordinate = [cached.coords.longitude, cached.coords.latitude];
            setStartupLocation(centerCoordinate);
            cameraRef.current?.setCamera({ centerCoordinate, zoomLevel: 13, animationDuration: 0 });
            setLocatingStartup(false);
          }).catch(() => {});
        sub = await Location.watchPositionAsync(
          prefs.power&&riding&&!navigating&&!roomMeetup&&!groupGpsBoost ? {accuracy:Location.Accuracy.High,distanceInterval:prefs.pause?0:8,timeInterval:2000} : preciseGps ? { accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 0, timeInterval: 500 }
            : { accuracy: idlePanel?Location.Accuracy.Balanced:Location.Accuracy.High, distanceInterval: idlePanel?25:8, timeInterval: idlePanel?10000:4000 },
          (location) => {
            if (!active) return;
            if (!Number.isFinite(location.timestamp) || location.timestamp > Date.now()+1000 ||
                location.timestamp <= (navigationFix.current?.timestamp ?? 0)) return;
            const firstFix = currentPoint.current === null;
            currentPoint.current = [location.coords.longitude, location.coords.latitude];
            const feed = riderFix.current;
            feed.point = currentPoint.current;
            feed.course = courseHeading(feed.course, location.coords.heading);
            feed.move?.(feed.point);
            if (firstFix) {
              if (startupCameraPending.current) {
                cameraRef.current?.setCamera({
                  centerCoordinate: currentPoint.current, zoomLevel: returnZoom.current, animationDuration: 0,
                });
              }
              startupCameraPending.current = false;
              setHasLiveLocation(true);
              setLocatingStartup(false);
            }
            const { accuracy } = location.coords;
            socialGps.current = accuracy > 0 && accuracy <= 35
              ? { point: currentPoint.current, heading: location.coords.heading, speed: location.coords.speed, accuracy, timestamp: location.timestamp } : null;
            if (ridingRef.current) void friends.checkPin();
            if (accuracy > 0 && accuracy <= 35) {
              navigationFix.current = { point: currentPoint.current, heading: location.coords.heading, speed: location.coords.speed, accuracy, timestamp: location.timestamp };
              setSearchNear((near) => near ?? currentPoint.current);
            }
            if (ridingRef.current) {
              if (GEOAPIFY_TEST_KEY && discoveryAllowed.current) {
                // The foreground feed stays responsive even when background recording is enabled.
                const previous = liveDiscoveryRef.current;
                const next = appendLiveDiscoveryFix(previous, location, rideStartedAt.current);
                liveDiscoveryRef.current = next;
                if (next.lines !== previous.lines) animateRoad(next.lines);
              }
              const reading = liveSpeedSample(location, rideStartedAt.current, Date.now());
              if (reading && reading.timestamp > (latestSpeed.current?.timestamp ?? 0)) {
                latestSpeed.current = reading;
                setLiveSpeed(reading.speed);
                if (reading.speed > 1) {
                  rideStop.current.since = null;
                  if (reading.speed >= 2) rideStop.current.dismissed = false;
                  setRideEndPrompt(null);
                }
              }
            }
            if(backgroundRideRef.current && ridingRef.current && !recovering.current && !finishingRideRef.current &&
                accuracy>0 && accuracy<=30 && location.timestamp>=rideStartedAt.current && location.timestamp>lastRecordedTime.current){
              safetyFixes.current.push({timestamp:location.timestamp,coords:location.coords,rideId:rideStartedAt.current,
                discoveryEnabled:discoveryAllowed.current && permittedFix(location,discoveryStart.current,rideStartedAt.current)});
              if(safetyFixes.current.length>100)safetyFixes.current.shift();
            }
            if (!backgroundRideRef.current && !recovering.current) {
              if (ridingRef.current && location.timestamp > lastRecordedTime.current && accuracy > 0 && accuracy <= 30) {
                foregroundBuffer.current.push({ timestamp: location.timestamp, coords: location.coords, discoveryEnabled:discoveryAllowed.current, alreadyProcessed: true });
                if (foregroundBuffer.current.length === 1 && !lastRecordedTime.current) persistForeground();
              }
              onLocation(location);
            }
          }
        );
        if (!active) sub.remove();
      } catch {
        if (active) {
          gpsFailed.current = true;
          setLocationFailed(true);
          setLocatingStartup(false);
        }
      }
    })();
    return () => {
      active = false;
      clearTimeout(timeout);
      sub?.remove();
    };
  }, [onLocation, trailLoaded, permission, preciseGps, groupGpsBoost, idlePanel, prefs.power, prefs.pause, riding, navigating, !!roomMeetup, gpsRetry, persistForeground, friends.checkPin]);

  const drainBackground = useCallback(async () => {
    const startedAt = rideStartedAt.current;
    const prefix = rideLocationKey(startedAt);
    await backgroundWrites;
    const keys = await journal.pending(prefix,readLocationBatches.current);
    const entries = keys.length?await AsyncStorage.multiGet(keys):[];
    if (startedAt !== rideStartedAt.current || !ridingRef.current) return;
    const batch = readBatches(entries, readLocationBatches.current);
    const merged=combineFixes(batch.locations,safetyFixes.current,startedAt,lastRecordedTime.current,Date.now(),finishingRideRef.current);
    for(const fix of batch.locations)if(!fix.rideId && fix.coords.accuracy>0 && fix.coords.accuracy<=30)
      lastBackgroundFix.current=Math.max(lastBackgroundFix.current,fix.timestamp);
    safetyFixes.current=merged.pending;
    if(merged.journal.length){
      foregroundBuffer.current.push(...merged.journal);
      persistForeground();
    }
    merged.locations.forEach(fix=>onLocation({...fix, discoveryEnabled:fix.discoveryEnabled===true}));
    batch.keys.forEach(key => readLocationBatches.current.add(key));
    if (batch.partial) {
      rideMatchingFailed.current = true;
      Alert.alert('Partial recording', 'Some GPS samples were unreadable. The rest of the ride was retained.');
    }
  }, [onLocation,persistForeground]);

  const consentReady = discoveryChoice !== undefined;
  useEffect(() => {
    if (!trailLoaded || !consentReady) return;
    let alive = true;
    recovering.current = true;
    setRecoveryFailed(false);
    (async () => {
      await reconcileRecorder(AsyncStorage,trailKey,async()=>{
        if(Platform.OS==='ios' && await Location.hasStartedLocationUpdatesAsync(BACKGROUND_TASK)){
          await Location.stopLocationUpdatesAsync(BACKGROUND_TASK);
          if(alive)setRecordingNotice('Previous recording paused · saved for its rider');
        }
        await backgroundWrites;
      });
      if(!alive)return;
      const [raw, draft] = await Promise.all([AsyncStorage.getItem(ACTIVE_RIDE_KEY), AsyncStorage.getItem(PENDING_RIDE_SAVE_KEY)]);
      if (!alive) return;
      const session = raw ? JSON.parse(raw) : null;
      if (session && session.owner !== trailKey) return;
      if (draft) {
        const saved = JSON.parse(draft);
        if (saved.owner === trailKey) setPendingRideSave(saved);
        return;
      }
      if (!session || ridingRef.current || finishingRideRef.current) return;
      const { startedAt } = session;
      if (!Number.isFinite(startedAt)) throw Error();
      const active = Platform.OS === 'ios' && await Location.hasStartedLocationUpdatesAsync(BACKGROUND_TASK);
      if (!alive) return;
      rideStartedAt.current = startedAt;
      const receipts = (await AsyncStorage.getAllKeys()).filter(k=>k.startsWith(rideLocationKey(startedAt)+':unlock:'));
      if (receipts.length) {
        const rows = await AsyncStorage.multiGet(receipts);
        if (!alive) return;
        for(const [,raw] of rows) {
          try {
            const receipt=JSON.parse(raw);
            if(receipt.owner!==trailKey) continue;
            for(const [id,lines] of receipt.roads) rideUnlocks.current.set(id,lines);
            appliedRideBatches.current.add(receipt.id);
            if(receipt.rejected)rideMatchingFailed.current=true;
          } catch {rideMatchingFailed.current=true;}
        }
      }
      if (!alive) return;
      recoveredSession.current = session;
      initialXP.current = session.initialXP ?? null;
      rest.current={ms:0,enabled:!!session.autoPause};
      pausedMs.current = session.pausedMs ?? 0;
      backgroundRideRef.current = active;
      ridingRef.current = true;
      await drainBackground();
      if (!alive) return;
      if (!active) {
        ridingRef.current = false;
        const stored=await AsyncStorage.getItem(checkpointKey).catch(()=>null);
        if(!alive)return;
        try { setInterruptedGroup(Boolean(validCheckpoint(JSON.parse(stored),trailKey,startedAt)?.room)); }
        catch { setInterruptedGroup(false); }
        setInterrupted(true);
        return;
      }
      setRiding(true);
      setRecordingNotice('Ride restored · recording solo');
      void readNavigation(startedAt);
    })().then(() => {
      if (!alive) return;
      recovering.current = false;
      if (finishRecovery) setRecoveryComplete(true);
    }).catch(() => {
      if (alive) { ridingRef.current = false; setRecoveryFailed(true); }
    });
    return () => { alive = false; };
  }, [trailLoaded, consentReady, drainBackground, trailKey, recoveryRetry]);

  useEffect(() => {
    if (!riding) return;
    const timer = setInterval(() => {
      setRideEndPrompt(roomMeetup && (!navigation || arrived) ? null : stoppedRidePrompt(rideStop.current, latestSpeed.current, Date.now(), arrived, navigating));
    }, 1000);
    return () => clearInterval(timer);
  }, [riding, arrived, navigating, roomMeetup, Boolean(navigation)]);

  // ride timer
  useEffect(() => {
    if (!riding) return;
    let ticks = 0, reading = false;
    const id = setInterval(() => {
      ticks++;
      if (ticks % 2 === 0 && foregroundBuffer.current.length) persistForeground();
      if (latestSpeed.current && Date.now() - latestSpeed.current.timestamp > LIVE_SPEED_MAX_AGE_MS) setLiveSpeed(null);
      if (backgroundRideRef.current && !reading && ticks % 3 === 0 && AppState.currentState === 'active') {
        reading = true;
        const startedAt=rideStartedAt.current;
        void drainBackground().then(async()=>{
          // If iOS revoked the task mid-ride, use the foreground journal immediately.
          if (ticks%15 || Date.now()-Math.max(lastBackgroundFix.current,startedAt)<12000) return;
          const registered=await Location.hasStartedLocationUpdatesAsync(BACKGROUND_TASK);
          if (!registered && ridingRef.current && !finishingRideRef.current && rideStartedAt.current===startedAt) {
            backgroundRideRef.current=false;
            setRecordingNotice('Background recording stopped · keep JOYRYDE open');
          }
        }).catch(() => setRecordingNotice('GPS data delayed · retrying')).finally(() => { reading = false; });
      }
      if (!ridingRef.current) return;
      statsRef.current.seconds = Math.floor((Date.now() - rideStartedAt.current - pausedMs.current - rest.current.ms) / 1000);
      setStats({ ...statsRef.current });
    }, 1000);
    return () => clearInterval(id);
  }, [riding, drainBackground, persistForeground]);

  useEffect(() => {
    if (!trailLoaded || !GEOAPIFY_TEST_KEY) return;
    const timer = setInterval(() => {
      flushSamples(true);
      void processMatches();
    }, MATCH_INTERVAL_MS);
    void processMatches();
    const retry = setInterval(() => { void processMatches(); }, 3000);
    const resume=AppState.addEventListener('change',state=>{
      if(state==='active') void processMatches();
      else flushSamples(true);
    });
    return () => { clearInterval(timer); clearInterval(retry); resume.remove(); };
  }, [trailLoaded, flushSamples, processMatches]);

  const locationOptions = () => ({
    accuracy: prefs.power ? Location.Accuracy.High : Location.Accuracy.BestForNavigation,
    distanceInterval: prefs.pause ? 0 : prefs.power ? 12 : 5,
    activityType: Location.ActivityType.AutomotiveNavigation,
    pausesUpdatesAutomatically: false, showsBackgroundLocationIndicator: true,
  });
  // After an upgrade, let an existing ride finish and its recap close before
  // asking for agreement. Never start another trip under that exception.
  useEffect(() => {
    if (finishRecovery && recoveryComplete && !riding && !ridingRef.current && !interrupted &&
        !pendingRideSave && !libraryView && !finishingRideRef.current && !recoveryFailed) {
      finishRecovery();
    }
  }, [finishRecovery, recoveryComplete, riding, interrupted, pendingRideSave, libraryView, recoveryFailed]);

  const startRide = async () => {
    if (finishRecovery) {
      if (recoveryComplete && !ridingRef.current && !interrupted && !pendingRideSave && !finishingRideRef.current && !recoveryFailed) finishRecovery();
      return;
    }
    if (recovering.current || interrupted) { Alert.alert('Previous ride', 'Finish recovery before starting another ride.'); return; }
    if (!trailLoaded || ridingRef.current || finishingRideRef.current || pendingRideSave) return;
    if (gpsFailed.current) {
      Alert.alert('GPS unavailable', 'Check Location Services, then tap Retry GPS.');
      return;
    }
    finishingRideRef.current = true;
    if (permission !== 'granted' && !(await ensureForegroundLocation())) {
      finishingRideRef.current = false;
      Alert.alert('Location needed', 'Allow location access to start recording a ride.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open Settings', onPress: () => { void Linking.openSettings().catch(() => {}); } },
      ]);
      return;
    }
    if (GEOAPIFY_TEST_KEY && discoveryChoice === null) await askDiscoveryPermission();
    let backgroundEnabled = false;
    let startedAt;
    try {
      const existing = await AsyncStorage.getItem(ACTIVE_RIDE_KEY);
      const pending = await AsyncStorage.getItem(PENDING_RIDE_SAVE_KEY);
      if (existing || pending) {
        finishingRideRef.current = false;
        Alert.alert('Unfinished ride', 'Finish the ride on the account where it started.');
        return;
      }
      const granted = Platform.OS === 'ios' &&
        (await Location.requestBackgroundPermissionsAsync().catch(() => null))?.granted;
      startedAt = Date.now();
      initialXP.current = {roads:rank.roads, ids:rank.ids};
      await AsyncStorage.setItem(ACTIVE_RIDE_KEY, JSON.stringify({ startedAt, owner: trailKey, initialXP:initialXP.current, autoPause:prefs.pause }));
      if (granted) {
        try {
          await Location.startLocationUpdatesAsync(BACKGROUND_TASK, locationOptions());
          backgroundEnabled = true;
        } catch { /* Foreground checkpoints remain enabled. */ }
      }
    } catch {
      finishingRideRef.current = false;
      Alert.alert('Can’t start recording', 'Check your device storage and try again.');
      return;
    }
    pausedMs.current = 0;
    foregroundBuffer.current = [];
    flushSamples();
    backgroundRideRef.current = backgroundEnabled;
    hideFirstRideHint();
    setRecordingNotice(backgroundEnabled ? 'Recording · screen can lock' : 'Recording · keep JOYRYDE open');
    setSelectedRide(null);
    speedWindow.current = {};
    lastRecordedTime.current = 0;
    readLocationBatches.current = new Set();
    latestSpeed.current = null;
    rideStop.current = { since: null, checkedAt: 0, dismissed: false };
    setRideEndPrompt(null);
    setLiveSpeed(null);
    delayedCredits.current={roads:0,xp:0,seen:new Set()};
    rideUnlocks.current = new Map();
    appliedRideBatches.current = new Set();
    rideMatchingFailed.current = false;
    rideStartedAt.current = startedAt;
    rideBike.current=garageEnabled?shelf.data?.bikes[0]??null:null;
    joinedGroups.current = new Set();
    telemetry.current=newTelemetry();
    sessions.current=[];
    rest.current={ms:0,enabled:prefs.pause};commute.current=false;
    statsRef.current = { seconds: 0, meters: 0, speed: 0, top: 0 };
    rideLineRef.current = [];
    discoveryBreaks.current = [];
    recordingBreaks.current=[];
    safetyFixes.current=[];
    lastBackgroundFix.current=startedAt;
    liveDiscoveryRef.current = { lines: [] };
    setLiveDiscoveryLines([]);
    lastPtRef.current = null;
    setStats({ ...statsRef.current });
    ridingRef.current = true;
    setRiding(true);
    feedback();
    setFollow(true);
    finishingRideRef.current = false;
  };

  const saveFinishedRide = async (summary) => {
    // Keep the completed summary available even if the history write fails.
    setPendingRideSave(summary);
    try {
      const write = matchQueue.current.then(async () => {
        if (summary.startedAt === rideStartedAt.current && appliedRideBatches.current.size > (summary.appliedMatchBatches?.length ?? 0)) {
          summary = {
            ...summary,
            sessions:groupsAtFinish(sessions.current,summary.meters,summary.date),
            ...(!junctionTilesEnabled ? {roadsEnd:(summary.roadsStart??0)+rideUnlocks.current.size} : {}),
            unlockCount: rideUnlocks.current.size,
            unlockLines: [...rideUnlocks.current.values()].flat(),
            appliedMatchBatches: [...appliedRideBatches.current],
            rejectedDiscoveryBatch: rideMatchingFailed.current,
            discoveryPending: offlineBatches.current.some(({ samples }) => samples[0].rideId === summary.startedAt),
            unlocksIncomplete: rideMatchingFailed.current || offlineBatches.current.some(({ samples }) => samples[0].rideId === summary.startedAt),
          };
          setPendingRideSave(summary);
        }
        await AsyncStorage.setItem(PENDING_RIDE_SAVE_KEY, JSON.stringify(summary)).catch(() => {});
        await updateRides(all => addRecording(all, summary));
      });
      matchQueue.current = write.catch(() => {});
      await write;
      const prefix = rideLocationKey(summary.startedAt);
      await AsyncStorage.getAllKeys().then((keys) => AsyncStorage.multiRemove([
        ACTIVE_RIDE_KEY, PENDING_RIDE_SAVE_KEY,
        ...keys.filter((key) => key === prefix || key.startsWith(`${prefix}:batch:`) || key.startsWith(`${prefix}:unlock:`)),
      ]));
      foregroundBuffer.current = [];
      feedback(true);
      setShareRide(null);
      setRideMenu(null);
      if (summary.deletedAt == null) {
        setRecapRide(summary);
        setLibraryView('rides');
      } else {
        setRecapRide(null);
        setFollow(true);
        setRecordingNotice('Moved to Deleted rides for 24 hours');
      }
      setPendingRideSave(null);
    } catch {
      Alert.alert('Ride could not be saved', 'Your recap is still available. Tap Retry save to try again.');
    } finally {
      finishingRideRef.current = false;
    }
  };

  const retryRideSave = () => {
    if (!pendingRideSave || finishingRideRef.current) return;
    finishingRideRef.current = true;
    void saveFinishedRide(pendingRideSave);
  };

  const endRide = async (discard = false) => {
    setEndOptions(false);
    if (!ridingRef.current || finishingRideRef.current) return;
    finishingRideRef.current = true;
    try {
      if (backgroundRideRef.current) {
        if (await Location.hasStartedLocationUpdatesAsync(BACKGROUND_TASK)) {
          await Location.stopLocationUpdatesAsync(BACKGROUND_TASK);
        }
      }
      await drainBackground();
    } catch {
      finishingRideRef.current = false;
      // Keep foreground recording available if the final read failed after a successful stop.
      if (backgroundRideRef.current && !(await Location.hasStartedLocationUpdatesAsync(BACKGROUND_TASK).catch(()=>true))) {
        backgroundRideRef.current=false;
      }
      Alert.alert('Could not finish ride', 'Keep JOYRYDE open and try ending the ride again.');
      return;
    }
    persistForeground();
    backgroundRideRef.current = false;
    setRecordingNotice(null);
    ridingRef.current = false;
    friends.stop();
    void liveGroup.exit().catch(() => {});
    stopDirections();
    setRiding(false);
    liveDiscoveryRef.current = { lines: [] };
    setLiveDiscoveryLines([]);
    setRideEndPrompt(null);
    flushSamples();
    const date = Date.now();
    await backgroundWrites;
    await matchQueue.current;
    const totalRoads=[...knownRoads.current].filter(id=>id.startsWith(JUNCTION_ID_PREFIX)===Boolean(junctionTilesEnabled)).length;
    const creditedEnd=Math.max(initialXP.current?.roads??0,totalRoads-delayedCredits.current.roads);
    const summary = {
      owner: trailKey,
      ...statsRef.current,
      startedAt: rideStartedAt.current,
      ...(discard === true && {deletedAt:date}),
      date,
      seconds: Math.max(0, Math.floor((date - rideStartedAt.current - pausedMs.current - rest.current.ms) / 1000)),
      line: rideLineRef.current, recordingBreaks:recordingBreaks.current, discoveryBreaks: discoveryBreaks.current,
      bikeId:rideBike.current?.id,bike:rideBike.current?.name||rideBike.current?.model,
      autoPausedMs:rest.current.ms,commute:commute.current,
      telemetry:telemetry.current, sessions:groupsAtFinish(sessions.current,statsRef.current.meters,date),
      roadsStart:initialXP.current?.roads, badgesStart:initialXP.current?.ids,
      roadsEnd:creditedEnd,
      roadAdjustment:roadXP(totalRoads)-roadXP(creditedEnd)-delayedCredits.current.xp,
      junctionVerification:junctionTilesEnabled,
      groupRides: [...joinedGroups.current],
      encounters: encounterRide.current === rideStartedAt.current,
      defaultTitle: defaultRideTitle(rideLineRef.current, [origin, destination, ...recentPlaces, ...Object.values(quickPlaces)]),
      unlockCount: GEOAPIFY_TEST_KEY && (discoveryAllowed.current || rideUnlocks.current.size || offlineBatches.current.some(({ samples }) => samples[0].rideId === rideStartedAt.current)) ? rideUnlocks.current.size : null,
      unlockLines: [...rideUnlocks.current.values()].flat(),
      appliedMatchBatches: [...appliedRideBatches.current],
      rejectedDiscoveryBatch: rideMatchingFailed.current,
      discoveryPending: offlineBatches.current.some(({ samples }) => samples[0].rideId === rideStartedAt.current),
      unlocksIncomplete: rideMatchingFailed.current || offlineBatches.current.some(({ samples }) => samples[0].rideId === rideStartedAt.current),
    };
    await saveFinishedRide(summary);
  };

  const restoreRide = async resume => {
    if (!interrupted || recovering.current || finishingRideRef.current) return;
    recovering.current = true;
    try {
      if (resume && !await ensureForegroundLocation()) {
        Alert.alert('Location needed', 'Enable location access or save the recorded section.');
        return;
      }
      const startedAt = rideStartedAt.current;
      const resumedAt = Date.now();
      const offset = pausedDuration(recoveredSession.current, lastRecordedTime.current, resumedAt);
      if (resume) {
        flushSamples();
        await AsyncStorage.setItem(ACTIVE_RIDE_KEY, JSON.stringify({ startedAt, owner: trailKey, initialXP:initialXP.current, autoPause:rest.current.enabled, pausedMs: offset, resumedAt }));
        if (Platform.OS==='ios' && (await Location.getBackgroundPermissionsAsync().catch(()=>null))?.granted) {
          try {
            await Location.startLocationUpdatesAsync(BACKGROUND_TASK, locationOptions());
            backgroundRideRef.current=true;
          } catch { backgroundRideRef.current=false; }
        }
      }
      pausedMs.current = offset;
      lastPtRef.current = null;
      ridingRef.current = true;
      setInterrupted(false);
      setRiding(true);
      if (resume) {
        setRecordingNotice(!backgroundRideRef.current ? 'Recording resumed · keep JOYRYDE open' :
          interruptedGroup ? 'Recording resumed · tap Rejoin group when ready' : 'Recording resumed · screen can lock');
        void readNavigation(startedAt);
      }
      else await endRide();
    } catch {
      Alert.alert('Couldn’t restore ride', 'Check device storage and retry.');
    } finally { recovering.current = false; }
  };

  const onMapPress = (event) => {
    if (!drawing || savingRouteRef.current) return;
    const point = event.geometry.coordinates;
    setDraft((points) => points.length < 12 ? [...points, point] : points);
  };

  const previewAddressRoute = async (place = destination, fromCurrent = false, mode = directionsMode) => {
    if (savingRouteRef.current || !place || (!fromCurrent && originNeedsSelection)) return;
    if (!GEOAPIFY_TEST_KEY) {
      Alert.alert('Route planning unavailable', 'This build needs a Geoapify key.');
      return;
    }
    const custom = !fromCurrent && origin?.point;
    const start = custom || currentPoint.current;
    if (!start) {
      Alert.alert('Current location unavailable', 'Wait for a GPS fix or search for a starting point.');
      return;
    }
    savingRouteRef.current = true;
    setSavingRoute(true);
    try {
      const plannedRoute = await planDirectionsRoute(start, [place.point], false, {
        mode, avoidTolls: avoidDirectionTolls, unlockedLines: trailRef.current,
      });
      const {lines,seconds}=plannedRoute;
      if (!lines.length) {
        Alert.alert('No driving route found', 'Try a different start or destination.');
        return;
      }
      if (fromCurrent) {
        setOrigin(null);
        setOriginNeedsSelection(false);
        setOriginReset((value) => value + 1);
        setDestination(place);
      }
      setDirectionsMode(mode);
      setRoutePreview({ name: place.label, commute: ['Home','Work'].some(k=>quickPlaces[k]?.label===place.label), lines, seconds, plannedRoute, waypoints: [start, place.point],
        groupDraft: planningGroupRoute, originType: !fromCurrent && origin?.point ? 'fixed' : 'current',
        originLabel: !fromCurrent && origin?.point ? origin.label : 'Current location' });
      setNavigation(null);
      setSelectedRide(null);
      setAddressPlanner(false);
      showOnMap(lines);
    } catch {
      Alert.alert('Could not find route', 'Try again when your connection is available.');
    } finally {
      savingRouteRef.current = false;
      setSavingRoute(false);
    }
  };

  const saveShortcut = async (place) => {
    if (!editingShortcut || shortcutWrite.current) return;
    shortcutWrite.current = true;
    setSavingShortcut(true);
    try {
      const next = { ...quickPlaces };
      if (place) next[editingShortcut] = place;
      else delete next[editingShortcut];
      await AsyncStorage.setItem(QUICK_PLACES_KEY, JSON.stringify(next));
      setQuickPlaces(next);
      setEditingShortcut(null);
    } catch {
      Alert.alert('Could not update shortcut', 'Try again.');
    } finally {
      shortcutWrite.current = false;
      setSavingShortcut(false);
    }
  };

  const continuingGroupRoute = Boolean(accountId && routePreview?.groupDraft);
  useEffect(() => {
    if (!routePreview || favouritePreview.current !== routePreview.id) favouritePreview.current = null;
  }, [routePreview]);
  const savedPreview = routePreview && (routePreview.id || routes.some((route) => isSameSavedRoute(route, routePreview)));
  const saveAddressRoute = async () => {
    if (!routePreview || savedPreview || savingRouteRef.current) return;
    savingRouteRef.current = true;
    setSavingRoute(true);
    try {
      const { groupDraft, plannedRoute, ...savedRoute } = routePreview;
      const id = String(Date.now());
      const next = [...routes, { ...savedRoute, id,mode:directionsMode,avoidTolls:routePreview.loop?routePreview.avoidTolls:avoidDirectionTolls }];
      await AsyncStorage.setItem(ROUTES_KEY, JSON.stringify(next));
      setRoutes(next);
      setRoutePreview((current) => current === routePreview ? { ...current, id } : current);
    } catch {
      Alert.alert('Could not save route', 'Try saving again.');
    } finally {
      savingRouteRef.current = false;
      setSavingRoute(false);
    }
  };

  const previewMapRoute = async () => {
    if (draft.length < 2 || savingRouteRef.current) return;
    if (!GEOAPIFY_TEST_KEY) {
      Alert.alert('Route planning unavailable', 'This build needs a Geoapify key.');
      return;
    }
    savingRouteRef.current = true;
    setSavingRoute(true);
    try {
      const [start, ...stops] = draft;
      const mode = stops.length === 1 ? directionsMode : 'direct';
      const { lines, seconds } = await planDirectionsRoute(start, stops, stops.length > 1, {
        mode, avoidTolls: avoidDirectionTolls, unlockedLines: trailRef.current,
      });
      if (!lines.length) {
        Alert.alert('No driving route found', 'Move a waypoint closer to a road and try again.');
        return;
      }
      setSelectedRide(null);
      setRoutePreview({
        name: `Route ${routes.length + 1}`, lines, seconds, waypoints: draft,
        groupDraft: planningGroupRoute, keepMapStart: true, originType: 'fixed', originLabel: 'First map pin',
      });
      showOnMap(lines);
      setDraft([]);
      setDrawing(false);
    } catch {
      Alert.alert('Could not preview route', 'Your waypoints are still on the map. Check your connection and try again.');
    } finally {
      savingRouteRef.current = false;
      setSavingRoute(false);
    }
  };

  const showOnMap = (lines,sheetHeight=0,refit=false) => {
    const points = lines.flat();
    if (!points.length) return;
    const bounds = points.reduce((box, [lon, lat]) => ({
      west: Math.min(box.west, lon),
      south: Math.min(box.south, lat),
      east: Math.max(box.east, lon),
      north: Math.max(box.north, lat),
    }), { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity });
    startupCameraPending.current = false;
    setFollow(false);
    if(!refit)setLibraryView(null);
    requestAnimationFrame(() => {
      cameraRef.current?.fitBounds([bounds.east, bounds.north], [bounds.west, bounds.south], sheetHeight?[105,38,Math.min(windowHeight*.51,sheetHeight+42),38]:70, 450);
    });
  };

  const regionCorners = ({ bounds }) => [bounds.slice(0, 2), bounds.slice(2)];
  const openExploration = async () => {
    setExplore(false);
    setRoutePreview(null);
    setSelectedRide(null);
    setDrawing(false);
    setDraft([]);
    setLibraryView(null);
    setExploration('overview');
    if (regionStatus === 'loading') return;
    setRegionStatus('loading');
    try {
      const loaded = regions.length ? regions : await loadExplorationRegions();
      setRegions(loaded);
      setRegionStatus(null);
    } catch {
      setRegionStatus('error');
    }
  };

  useEffect(() => {
    if (exploration === 'overview' && regions.length) showOnMap(regions.flatMap((region) => [regionCorners(region)]));
  }, [exploration, regions]);

  const selectRegion = (region) => {
    setExploration(region.id);
    const points = pointsInRegion(trailRef.current, region);
    const distinct = points.some(([lon, lat]) => lon !== points[0][0] || lat !== points[0][1]);
    showOnMap(distinct ? points.map((point) => [point]) : regionCorners(region).map((point) => [point]));
  };
  const selectedRegion = regionProgress.find(({ id }) => id === exploration);
  const regionAreas = {
    type: 'FeatureCollection',
    features: regionProgress.map(({ id, geometry, percent }) => ({
      type: 'Feature', properties: { id, percent, selected: id === exploration }, geometry,
    })),
  };
  const regionLabels = {
    type: 'FeatureCollection',
    features: regionProgress.map(({ id, label, name, percent }) => ({
      type: 'Feature', properties: { id, text: `${percent}%\n${name}` },
      geometry: { type: 'Point', coordinates: label },
    })),
  };

  const openStopSearch = () => {
    const here = currentPoint.current;
    if (!here) {
      Alert.alert('Current location unavailable', 'Wait for a GPS fix and try again.');
      return;
    }
    setStopSearch({ near: here, place: null, review: null });
  };

  const estimateStop = async () => {
    const here = currentPoint.current;
    const place = stopSearch?.place;
    if (!here || !place || !navigation || navigation.arrived || stopRouteRequest.current) return;
    const current = pendingNavigationStops.current;
    const remaining = current?.lines === navigation.lines ? current.remaining : navigation.remaining;
    if (remaining.some((point) => distM(point, place.point) < 50)) {
      Alert.alert('Already on the route', 'Choose a different stop.');
      return;
    }
    const revision = navigationRevision.current;
    stopRouteRequest.current = true;
    setSavingRoute(true);
    try {
      const stops = [place.point, ...remaining];
      const preferences = navigation.preferences;
      const [baseline, updated] = await Promise.all([
        planDirectionsRoute(here, remaining, navigation.throughStops, preferences),
        buildDirections(here, stops, undefined, true, preferences),
      ]);
      if (revision !== navigationRevision.current) return;
      if (!updated) {
        Alert.alert('No route via that stop', 'Try another place. Your current route is still active.');
        return;
      }
      const extra = baseline.seconds > 0 && updated.seconds > 0
        ? Math.round((updated.seconds - baseline.seconds) / 60) : null;
      setStopSearch((state) => state?.place === place
        ? { ...state, review: { updated, extra, here, lines: navigation.lines, remaining } } : state);
    } catch {
      if (revision === navigationRevision.current) Alert.alert('Could not plan that stop', 'Try again when your connection is available.');
    } finally {
      stopRouteRequest.current = false;
      setSavingRoute(false);
    }
  };

  const confirmStop = () => {
    const review = stopSearch?.review;
    const here = currentPoint.current;
    if (!review || !here || !navigation || navigation.arrived) return;
    const current = pendingNavigationStops.current;
    if (navigation.lines !== review.lines ||
        (current?.lines === review.lines && current.remaining !== review.remaining) ||
        distM(here, review.here) > 100) {
      setStopSearch((state) => state && { ...state, review: null });
      Alert.alert('Your route has moved on', 'Check the updated detour before adding this stop.');
      return;
    }
    setNavigation((state) => state?.lines === review.lines && !state.arrived
      ? { ...review.updated, meetupRevision: state.meetupRevision } : state);
    setRerouteStatus(null);
    setStopSearch(null);
    setFollow(true);
  };

  const toggleExplore = () => {
    if (!explore && permission !== 'granted') void ensureForegroundLocation();
    setLibraryView(null);
    setExploration(null);
    if (explore && routePreview?.loop) setRoutePreview(null);
    setExplore(!explore);
    if (!explore && !findingLoops && !navigation && !routePreview) {
      if (exploreLoops.length&&currentPoint.current&&loopOrigin.current&&distM(currentPoint.current,loopOrigin.current)<250) showOnMap(exploreLoops.flatMap(({ route }) => route.lines));
      else {setExploreLoops([]);if(currentPoint.current && GEOAPIFY_TEST_KEY)generateLoops();else setLoopMessage('Waiting for location · tap Retry when ready.')}
    }
  };

  const openPlanner = async (searchFirst = false, group = false) => {
    if (searchFirst && permission !== 'granted') await ensureForegroundLocation();
    if(!routePreview){setDirectionsMode("direct");setAvoidDirectionTolls(preferredToll)}
    setPlanningGroupRoute(group);
    setQuickDestinationSearch(searchFirst);
    setExploration(null);
    setSearchNear(currentPoint.current);
    setAddressPlanner(true);
  };

  const generateLoops = async (tryDifferent = false, avoidTolls = avoidExploreTolls,custom) => {
    if (savingRouteRef.current) return;
    const here = currentPoint.current;
    if (!here || !GEOAPIFY_TEST_KEY) {
      Alert.alert('Loop planner unavailable', here ? 'This build needs a Geoapify key.' : 'Wait for a GPS fix and try again.');
      return;
    }
    const key=JSON.stringify([here,avoidTolls,custom,tryDifferent]);
    if(loopFlight.current===key)return;
    cancelLoopSearch();
    const controller=new AbortController();
    loopController.current=controller;
    loopFlight.current=key;
    const ticket=loopTicket.current;
    const cancelled=()=>loopTicket.current!==ticket||!exploreOpen.current;
    const modes=custom?[LOOP_MODES.find(m=>m.minutes===custom)??{minutes:custom,label:'Custom',color:'#ff7ccc'}]:LOOP_MODES;
    const previous=loopOrigin.current&&distM(loopOrigin.current,here)<250&&avoidTolls===avoidExploreTolls?
      exploreLoops.filter(p=>modes.some(m=>m.minutes===p.minutes)):[];
    if(avoidTolls!==avoidExploreTolls)rememberToll(avoidTolls);
    loopOrigin.current=here;
    setLoopModes(modes);setExploreLoops(previous);setFindingLoops(true);setLoopMessage('');
    setRoutePreview(null);setSelectedRide(null);setDrawing(false);setDraft([]);
    let framed=false;
    const publish=options=>{
      if(cancelled())return;
      const merged=modes.map(m=>options.find(o=>o.minutes===m.minutes)??previous.find(o=>o.minutes===m.minutes)).filter(Boolean);
      setExploreLoops(merged);
      if(!framed&&merged.length){framed=true;showOnMap(merged.flatMap(o=>o.route.lines),260)}
    };
    try{
      const {options,failed}=await findExploreOverview(here,trailRef.current,previous,loopSearchCount.current++*37,avoidTolls,modes,publish,cancelled,controller.signal,
        metrics=>{if(__DEV__)console.debug('Explore',metrics)});
      if(cancelled())return;
      publish(options);
      if(!options.length||options.every(o=>previous.includes(o)))setLoopMessage(failed?'Connection interrupted. Retry when ready.':previous.length?'Kept your previous loops.':'No match this time. Try another duration.');
      else if(failed&&options.length<modes.length)setLoopMessage('Some routes could not load. Retry when ready.');
      if(options.length)showOnMap(options.flatMap(o=>o.route.lines),260);
    }catch{if(!cancelled())setLoopMessage('Could not refresh loops. Try again.')}
    finally{if(!cancelled()){loopFlight.current=null;setFindingLoops(false)}}
  };
  const openLocal=()=>{
    if(navigation){Alert.alert("End directions first");return}
    if(currentPoint.current&&!coveredPoint(currentPoint.current)){
      Alert.alert('Suburb discovery','Street-by-street scans are available in indexed Australian suburbs. You can still record rides and plan routes here.');return;
    }
    if(!currentPoint.current||!junctionTilesEnabled||discoveryChoice!==true){
      Alert.alert('Suburb discovery',!currentPoint.current?'Wait for a GPS fix and retry.':'Road discovery needs to be enabled and indexed roads available.');return;
    }
    cancelLoopSearch();setFindingLoops(false);planning(false);setExplore(true);setSelectedRide(null);setRoutePreview(null);setRideMenu(null);
    setExploration(null);setRecapRide(null);setLibraryView(null);local.load();
  };
  useEffect(()=>{
    if(local.open&&local.area&&!local.busy&&!local.error){
      const [w,s,e,n]=local.area.bounds;
      showOnMap([[[w,s],[e,n]]],330,true);
    }
  },[local.open,local.area,local.busy,local.error]);
  const planArea=async targets=>{
    const here=currentPoint.current;
    if(!here||!targets.length||planningArea)return;
    cancelLoopSearch();const ticket=loopTicket.current;planning(true);
    try{
      const stops=local.via(targets,here);
      if(!stops.length)throw Error();
      if(targets.length>1&&distM(stops.at(-1),here)>25)stops.push(here);
      const planned=await planRoadRoute([here,...stops],false,true,avoidExploreTolls);
      if(ticket!==loopTicket.current||!exploreOpen.current)return;
      if(!planned.lines.length||!planned.steps.length)throw Error();
      setDirectionsMode('direct');setAvoidDirectionTolls(avoidExploreTolls);
      setRoutePreview({name:local.area.name+' discovery',originType:'current',originLabel:'Current location',
        waypoints:[here,...stops],lines:planned.lines,seconds:planned.seconds,plannedRoute:planned,
        meters:routeOffsets(planned.lines).at(-1).at(-1),avoidTolls:avoidExploreTolls,areaRoute:true});
      showOnMap(planned.lines);local.close();
    }catch{if(ticket===loopTicket.current)Alert.alert('No accessible route found','Try the nearest section or a different suburb.')}
    finally{planning(false)}
  };
  const previewLoop = ({ label, color, route, waypoints, meters }) => {
    if(!currentPoint.current||distM(currentPoint.current,waypoints[0])>=250){void generateLoops();return}
    cancelLoopSearch();setFindingLoops(false);
    setRoutePreview({
      name: `${label} loop`,
      lines: route.lines,
      seconds: route.seconds,
      waypoints: route.lines.length === waypoints.length - 1
        ? [waypoints[0], ...route.lines.map((line) => line.at(-1))] : waypoints,
      loop: true,
      avoidTolls: avoidExploreTolls,
      meters,
      color,
      plannedRoute: route,
    });
    showOnMap(route.lines);
  };

  const openSharedRoute = (route) => {
    if (navigation || ridingRef.current) {
      Alert.alert('Finish your ride first', 'Open the shared route once your current ride has ended.');
      return;
    }
    setSelectedRide(null);
    setExplore(false);
    setDrawing(false);
    setDraft([]);
    setDirectionsMode(route.mode);
    setAvoidDirectionTolls(route.avoidTolls);
    setRoutePreview(route);
    showOnMap(route.lines);
  };

  const openRoomRide = (id, details, share, viaMeetup = false, cancelled) => {
    const route = sharedRoutePayload(details.route,true);
    if (!route) return Alert.alert('Route unavailable', 'Ask the organiser to repost this ride.');
    armed.current = null;
    automaticAttempt.current = null;
    announced.current = null;
    setAutoJoin(!viaMeetup);
    setLobbyOpen(false);
    const room = { id, name:details.name, revision:details.revision, share, route, distance:distM };
    if (!viaMeetup && (underway(details) || details.my_status === 'riding' || courseProgress.current.has(details.revision))) {
      return startDirections({...route, activeRoom:{...room, resume:true}}, cancelled);
    }
    return navigateToMeetup({ route, meetup: details.meetup, meetup_index:0 }, room, cancelled);
  };

  function catchUpPoint(route, pin) {
    const point = [pin.lon, pin.lat];
    const offsets = routeOffsets(route.lines);
    const match = locateOnRoute(point, route.lines, offsets, 0, Infinity,
      {heading:pin.bearing, speed:pin.moving ? 8 : 0, accuracy:10});
    const at = interceptMeters(pin,match,offsets.at(-1).at(-1));
    return at == null ? point : remainingRouteLines(route.lines,offsets,at)[0]?.[0] ?? route.lines.at(-1).at(-1);
  }
  const catchUpToRoomRider = async (id, details, share, pin, cancelled) => {
    if (savingRouteRef.current || catchingUp.current || navigating || finishingRideRef.current) return;
    const route = sharedRoutePayload(details.route,true);
    if (!route) return;
    automaticAttempt.current=null;
    catchingUp.current = true;
    try {
      const requested = Date.now();
      const pins = await requestSocial('room:pins', { room: id, revision: details.revision });
      if (cancelled()) return;
      const current = pins.find((rider) => rider.user_id === pin.user_id && rider.ttl * 1000 > 8000 + Date.now() - requested);
      if (!current) {
        Alert.alert('Live location unavailable', 'Choose a rider whose live pin is available.');
        return;
      }
      await navigateToMeetup({ route, meetup: { point: catchUpPoint(route,current) } },
        { id, name:details.name, revision: details.revision, share, catchUp: pin.user_id, route }, cancelled);
    } catch {
      if (!cancelled()) Alert.alert('Could not refresh rider location', 'Check your connection and try again.');
    } finally {
      catchingUp.current = false;
    }
  };

  const openRouteNotice = async (id) => {
    if (navigation || ridingRef.current) {
      Alert.alert('Finish your ride first', 'Open the shared route once your current ride has ended.');
      return;
    }
    try {
      const group = await requestSocial('groupRide:open', { id });
      if (group) {
        setGroupRide({ ...group, inviteId: id });
        setLibraryView('groupRide');
        void refreshRouteNotices();
        return;
      }
      const result = await requestSocial('routeNotice:open', { id });
      const route = sharedRoutePayload(result?.route);
      void refreshRouteNotices();
      if (route) openSharedRoute(route);
      else Alert.alert('Invite or route unavailable', 'This link may have been dismissed or the group ride cancelled.');
    } catch (error) {
      Alert.alert('Could not open shared route', error.message);
    }
  };

  useEffect(() => {
    if (!pendingRouteNotice || riding || navigation) return;
    setPendingRouteNotice(null);
    void openRouteNotice(pendingRouteNotice);
  }, [pendingRouteNotice, riding, navigation]);

  useEffect(() => {
    if(!pendingDirect||riding||navigation)return;
    setFriendsInitialRoom(pendingDirect);setFriendsInitialTab('Friends');
    setLibraryView('friends');setPendingDirect(null);
  },[pendingDirect,riding,navigation]);

  useEffect(() => {
    if (!pendingFriendNotice || riding || navigation) return;
    setFriendsInitialRoom(null);
    setPendingFriendNotice(false);
    setFriendsInitialTab('Friends');
    setLibraryView('friends');
  }, [pendingFriendNotice, riding, navigation]);

  useEffect(() => {
    if (!pendingRoomNotice || riding || navigation) return;
    setPendingRoomNotice(null);
    setFriendsInitialRoom(pendingRoomNotice);
    setFriendsInitialTab('Groups');
    setLibraryView('friends');
  }, [pendingRoomNotice, riding, navigation]);

  const openHostedRide = async (group_id) => {
    const plan = await requestSocial('groupRide:open', { group_id });
    if (!plan) throw new Error('This ride plan is no longer available.');
    setGroupRide(plan);
    setLibraryView('groupRide');
  };

  const chooseCurrentMeetup = (quiet = false) => {
    if (social.blocked) { if (!quiet) Alert.alert('Location hidden', 'Search for a public meetup outside your privacy zones.'); return null; }
    const fix = social.current;
    if (!fix || Date.now() - fix.timestamp > 30_000) {
      if (!quiet) Alert.alert('Location unavailable', 'Wait for a GPS fix or search for a meetup spot.');
      return null;
    }
    return { point: fix.point, label: 'Organiser’s chosen location', source: 'current' };
  };

  const joinLiveGroup = (plan) => {
    if (finishRecovery && !ridingRef.current) return;
    Alert.alert('Join group ride?', 'Active group members can see your position while JOYRYDE is open. Ghost Mode still controls sharing outside this group.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Join ride', onPress: async () => {
        if (joiningGroup.current) return;
        joiningGroup.current = true;
        try {
          await withGroupGps(async cancelled => {
            await liveGroup.join(plan);
            if (cancelled()) return liveGroup.exit();
            if (!ridingRef.current) await startRide();
            if (!ridingRef.current) {
              await liveGroup.exit();
              return;
            }
            joinedGroups.current.add(plan.group_id);
            setLibraryView(null);
            setRecordingNotice(friends.sharing ? 'Sharing with your group' : 'Sharing with your group · Ghost Mode on');
          });
        } catch (error) {
          Alert.alert('Could not join group ride', error.message);
        } finally {
          joiningGroup.current = false;
        }
      } },
    ]);
  };

  const manageLiveGroup = () => {
    if (!liveGroup.group) return;
    const exit = (action) => {
      void liveGroup.exit(action).then(() => setRecordingNotice('Group sharing off · recording solo'))
        .catch(() => Alert.alert('Could not reach the group', 'Sharing from this phone pauses when you leave. Try again if you need to end the ride for everyone.'));
    };
    Alert.alert('Live group ride', 'Leaving stops your group location sharing. Your own ride keeps recording.', [
      { text: 'Keep riding', style: 'cancel' },
      { text: 'Leave group', onPress: () => exit('leave') },
      ...(liveGroup.group.isHost ? [{ text: 'End for everyone', style: 'destructive', onPress: () => exit('end') }] : []),
    ]);
  };

  const checkCurrentPlan = async (room) => {
    const result = await requestSocial('room:sync', { room: room.id, revision: room.revision });
    if (result.closed) {
      setRoomMeetup(null);
      Alert.alert('Ride changed', 'Open the group to see the latest plan.');
      return false;
    }
    return true;
  };

  const refreshCatchUp = async (targetId = roomMeetup?.catchUp) => {
    if (!targetId || !roomMeetup || !ridingRef.current || savingRouteRef.current) return;
    const revision = navigationRevision.current;
    savingRouteRef.current = true;
    setSavingRoute(true);
    try {
      const requested = Date.now();
      const rows = await requestSocial('room:pins', { room: roomMeetup.id, revision: roomMeetup.revision });
      const target = rows.find(pin => pin.user_id === targetId && pin.ttl * 1000 > 8000 + Date.now() - requested);
      if (navigationRevision.current !== revision) return;
      const own = navigationFix.current;
      const here = own && Date.now()-own.timestamp<5000 ? own.point : null;
      if (!target || !here) {
        Alert.alert('Location unavailable', 'Check GPS and make sure the rider is still sharing.');
        return;
      }
      const point = catchUpPoint(roomMeetup.route,target);
      if (distM(here, point) < 35) {
        setRecordingNotice('You’re near this rider · live pins remain on the map');
        return;
      }
      const directions = await buildDirections(here, [point], undefined, false, {
        mode: 'direct', avoidTolls: roomMeetup.route.avoidTolls, unlockedLines: trailRef.current,
      });
      if (navigationRevision.current !== revision || !await checkCurrentPlan(roomMeetup)) return;
      if (!directions) throw new Error();
      if (revision !== navigationRevision.current || !ridingRef.current || finishingRideRef.current) return;
      setRerouteStatus(null);
      setNavigation(directions);
      automaticAttempt.current=null;
      const catching = { ...roomMeetup, catchUp: targetId };
      setRoomMeetup(catching);
      setRoomRide({ ...catching, phase: 'riding' });
      setFollow(true);
    } catch {
      if (revision === navigationRevision.current) Alert.alert('Could not update directions', 'Check your connection and try again.');
    } finally {
      savingRouteRef.current = false;
      setSavingRoute(false);
    }
  };

  // Refresh only an explicitly selected rider. Never replace newer instructions,
  // move the goal just before arrival, or initiate a network search for a stale pin.
  const catchRefresh = useRef(null);
  const latestRoomPins = useRef([]);
  latestRoomPins.current = roomSync.pins;
  useEffect(() => {
    const target = roomMeetup?.catchUp;
    if (!target || !navigating) { catchRefresh.current=null; return; }
    const now=Date.now();
    const key=roomMeetup.revision + '/' + target;
    if (catchRefresh.current?.key!==key) catchRefresh.current={key,next:now+30000};
    if (now<catchRefresh.current.next || savingRouteRef.current || rerouteStatus ||
        AppState.currentState!=='active' || libraryView || stopSearch) return;
    const fix=navigationFix.current;
    const pin=roomSync.pins.find(p=>p.user_id===target && !p.stale && p.ttl>8);
    if (!pin || !fix || now-fix.timestamp>5000 || fix.accuracy>25 ||
        navigation.totalMeters-navigation.progress<180 || distM(fix.point,[pin.lon,pin.lat])<150) return;
    const point=catchUpPoint(roomMeetup.route,pin);
    if (distM(point,navigation.remaining.at(-1))<250) return;
    catchRefresh.current.next=now+45000;
    let cancelled=false;
    const revision=navigationRevision.current;
    buildDirections(fix.point,[point],undefined,false,navigation.preferences).then(next=>{
      const latest=navigationFix.current;
      if (cancelled || !next || !latest || Date.now()-latest.timestamp>5000 ||
          !latestRoomPins.current.some(p=>p.user_id===target && !p.stale && p.ttl>4) ||
          distM(latest.point,fix.point)>150 || AppState.currentState!=='active' ||
          revision!==navigationRevision.current || savingRouteRef.current || finishingRideRef.current ||
          !ridingRef.current || Date.now()-now>5000) return;
      setNavigation(old=>old?.lines===activeLines && !old.arrived && old.totalMeters-old.progress>180 ? next : old);
    }).catch(()=>{}); // Keep the last route until a fresh position and directions are available.
    return ()=>{cancelled=true;};
  },[roomMeetup,navigating,activeLines,roomSync.state,rerouteStatus,libraryView,stopSearch,
    Math.floor((navigation?.progress||0)/100),Math.floor((stats.seconds||0)/10)]);

  const navigateToMeetup = async (plan, activeRoom, cancelled) => {
    if (finishRecovery && !ridingRef.current) return;
    if (navigating || (ridingRef.current && !activeRoom) || roomMeetup || roomRide || savingRouteRef.current) {
      Alert.alert('Finish your ride first', 'Open meetup directions when your current ride has ended.');
      return;
    }
    const here = freshGroupFix(navigationFix.current) ? navigationFix.current.point : null;
    const route = sharedRoutePayload(plan.route,true);
    const meetup = groupMeetup(plan, route)?.point;
    if (!meetup) {
      Alert.alert('Meetup unavailable', 'Ask the organiser to check the meetup on this route.');
      return;
    }
    if (!here) {
      Alert.alert('Location needed', gpsHelp.timeout);
      return;
    }
    if (distM(here, meetup) < (activeRoom ? 50 : 35)) {
      if (activeRoom?.catchUp) {
        return startDirections({...route,activeRoom:{...activeRoom,catchUp:null,resume:true}}, cancelled);
      }
      if (activeRoom) {
        const revision = navigationRevision.current;
        setSelectedRide(null);
        setRoutePreview(null);
        setExplore(false);
        setLibraryView(null);
        if (!ridingRef.current) await startRide();
        if (revision !== navigationRevision.current || !ridingRef.current) return;
        setNavigation(null);
        setRoomMeetup(activeRoom);
        setRecordingNotice('At the meetup · checking in');
        return;
      }
      Alert.alert('You’re at the meetup', 'Open the group route when you’re ready to leave.');
      return;
    }
    const revision = navigationRevision.current;
    savingRouteRef.current = true;
    setSavingRoute(true);
    try {
      const directions = await buildDirections(here, [meetup], undefined, false, {
        mode: 'direct', avoidTolls: route?.avoidTolls ?? false, unlockedLines: trailRef.current,
      });
      if (!directions) throw new Error('No directions returned');
      if (cancelled?.() || (activeRoom && !await checkCurrentPlan(activeRoom))) return;
      if (cancelled?.() || revision !== navigationRevision.current || finishingRideRef.current) return;
      setSelectedRide(null);
      setExplore(false);
      setRoutePreview(null);
      setLibraryView(null);
      setRerouteStatus(null);
      setNavigation(activeRoom && !activeRoom.catchUp
        ? { ...directions, meetupRevision: activeRoom.revision }
        : directions);
      setFollow(true);
      if (!ridingRef.current && !finishingRideRef.current) await startRide();
      if (revision !== navigationRevision.current) return;
      if (activeRoom) {
        if (!ridingRef.current) {
          stopDirections();
          Alert.alert('Group ride not started', 'Check recording and location access, then try again.');
          return;
        }
        setRoomMeetup(activeRoom);
        if (ridingRef.current) {
          setRoomRide({ ...activeRoom, phase: activeRoom.catchUp ? 'riding' : 'en_route' });
        }
      }
    } catch {
      if (!cancelled?.()) Alert.alert(activeRoom?.catchUp ? 'Could not get catch-up directions' : 'Could not get meetup directions', 'Check your connection and try again.');
    } finally {
      savingRouteRef.current = false;
      setSavingRoute(false);
    }
  };

  const noveltyGrid=useMemo(()=>routePreview?trailCells(trail):new Set(),[!!routePreview,trail]);
  const measureRoute=route=>{
    const cells=trailCells(route.lines);
    const percent=Math.round(100*[...cells].filter(c=>!noveltyGrid.has(c)).length/Math.max(1,cells.size));
    return {route,seconds:route.seconds,distance:formatDistance(routeOffsets(route.lines).at(-1)?.at(-1)??0),percent};
  };
  const compareRoute=async()=>{
    const [first,last]=routePreview.waypoints;
    const route=await planDirectionsRoute(first,[last],false,{mode:directionsMode==='direct'?'explore':'direct',avoidTolls:avoidDirectionTolls,unlockedLines:trailRef.current});
    return route.lines.length?measureRoute(route):null;
  };
  const updateRoutePreferences = async (mode, avoidTolls, candidate) => {
    if (!routePreview || savingRouteRef.current) return;
    const firstLine = (routePreview.lines ?? [routePreview.line])[0];
    const lastLine = (routePreview.lines ?? [routePreview.line]).at(-1);
    const points = routePreview.waypoints ?? [firstLine?.[0], lastLine?.at(-1)];
    if (points.length < 2 || points.some((point) => !point)) return;

    const preview = routePreview;
    savingRouteRef.current = true;
    setSavingRoute(true);
    try {
      const planned = candidate?.route??await planDirectionsRoute(points[0], points.slice(1), Boolean(preview.loop), {
        mode: !preview.loop && points.length === 2 ? mode : 'direct',
        avoidTolls,
        unlockedLines: trailRef.current,
      });
      if (!planned.lines.length) {
        Alert.alert('No route found', 'Try another route or toll preference.');
        return;
      }
      setDirectionsMode(mode);
      if(avoidTolls!==avoidDirectionTolls)rememberToll(avoidTolls);
      setRoutePreview((current) => current === preview ? {
        ...preview, lines: planned.lines, seconds: planned.seconds, plannedRoute: planned,
      } : current);
      showOnMap(planned.lines);
    } catch {
      Alert.alert('Could not update route', 'Check your connection and try again.');
    } finally {
      savingRouteRef.current = false;
      setSavingRoute(false);
    }
  };

  const startDirections = async (route, cancelled) => {
    if (finishRecovery && !ridingRef.current) return;
    if (savingRouteRef.current) return;
    if (route.activeRoom && !freshGroupFix(navigationFix.current)) {
      if (!route.activeRoom.automatic) Alert.alert('Location needed', gpsHelp.timeout);
      return;
    }
    const here = route.activeRoom ? navigationFix.current.point : currentPoint.current;
    if (!here || !GEOAPIFY_TEST_KEY) {
      Alert.alert('Directions unavailable', here ? 'This build needs a Geoapify key.' : 'Wait for a GPS fix and try again.');
      return;
    }
    if (route.activeRoom && !route.activeRoom.resume &&
        distM(here, route.waypoints[0]) > (route.activeRoom.leaving ? 350 : 75)) {
      if (!route.activeRoom.automatic) Alert.alert('Outside the meetup', 'Get closer to the meetup before launching this ride.');
      return;
    }
    const lastPoint = (route.lines ?? [route.line]).at(-1)?.at(-1);
    let remaining = route.waypoints?.slice(1) ?? (lastPoint ? [lastPoint] : []);
    let joinPoint;
    let matchedProgress = 0;
    const remembered = courseProgress.current.get(route.activeRoom?.revision) ?? 0;
    if (route.activeRoom?.resume && (remembered > 75 || distM(here, route.waypoints[0]) > 75)) {
      const offsets = routeOffsets(route.lines);
      let previousStop=0;
      const locate = (p,index) => {
        if (offsets.length===route.waypoints.length-1 && offsets[index]) {
          return {meters:offsets[index].at(-1)};
        }
        const position=locateOnRoute(p, route.lines, offsets, previousStop, Infinity);
        previousStop=Math.max(previousStop,position.meters);
        return position;
      };
      const match = locateOnRoute(here,route.lines,offsets,remembered,Infinity,navigationFix.current);
      matchedProgress = Math.max(remembered,match.meters);
      remaining = resumeStops(route.waypoints, {...match,meters:matchedProgress}, locate, meters => {
        if (meters >= offsets.at(-1).at(-1) - 40) return null;
        joinPoint = remainingRouteLines(route.lines, offsets, meters)[0]?.[0];
        return joinPoint;
      });
    }
    if (!remaining.length) return;
    const revision = navigationRevision.current;
    savingRouteRef.current = true;
    setSavingRoute(true);
    try {
      const preferences = {
        mode: !route.loop && remaining.length === 1 ? directionsMode : 'direct',
        avoidTolls: route.loop ? route.avoidTolls : avoidDirectionTolls,
        unlockedLines: trailRef.current,
      };
      const previewStart = route.waypoints?.[0] ?? route.lines?.[0]?.[0] ?? route.line?.[0];
      if (!route.activeRoom && !route.loop && previewStart && distM(here, previewStart) > 150) {
        const stops = route.keepMapStart ? [previewStart, ...remaining] : remaining;
        const updated = await planDirectionsRoute(here, stops, stops.length > 1, preferences);
        if (revision !== navigationRevision.current) return;
        if (!updated.lines.length) {
          Alert.alert('No route from your location', 'Try a different destination or toll setting.');
          return;
        }
        setRoutePreview((current) => current === route ? {
          ...route, plannedRoute:updated,lines: updated.lines, seconds: updated.seconds, waypoints: [here, ...stops],
          keepMapStart: false, originType: 'current', originLabel: 'Current location',
        } : current);
        showOnMap(updated.lines);
        return;
      }
      const planned = !route.activeRoom && route.plannedRoute?.steps?.length && route.plannedRoute.lines===route.lines && route.waypoints?.length>1 && distM(here, route.waypoints[0]) <= 50
        ? route.plannedRoute : undefined;
      const groupPreferences = route.activeRoom ? { ...preferences, mode: route.mode, avoidTolls: route.avoidTolls } : preferences;
      const publicPlan=route.activeRoom && !joinPoint && matchedProgress===0 && distM(here,route.lines[0][0])<=75 && coursePlan(route);
      const directions = route.activeRoom && !publicPlan
        ? await courseDirections(here,route,matchedProgress,joinPoint?remaining.slice(1):remaining,groupPreferences)
        : await buildDirections(here,remaining,publicPlan||planned,Boolean(route.loop)||remaining.length>1,groupPreferences);
      if (revision !== navigationRevision.current) return;
      if (!directions) {
        if (route.activeRoom?.automatic) throw new Error('Route unavailable');
        Alert.alert('Directions unavailable', 'No turn instructions were returned for this route.');
        return;
      }
      if (cancelled?.()) return;
      if (route.activeRoom && !await checkCurrentPlan(route.activeRoom)) return;
      if (cancelled?.()) return;
      if (route.activeRoom?.automatic && AppState.currentState!=='active') return;
      if (route.activeRoom?.depart && revision === navigationRevision.current && !finishingRideRef.current) {
        await requestSocial('room:depart', { room: route.activeRoom.id, revision: route.activeRoom.revision })
          .catch(async error => {
            // An organiser losing their role shouldn't strand riders on a valid course.
            const fresh = await requestSocial('room:dashboard',{room:route.activeRoom.id});
            if (fresh.revision!==route.activeRoom.revision || (fresh.host && !underway(fresh))) throw error;
          });
      }
      if (cancelled?.() || revision !== navigationRevision.current || finishingRideRef.current) return;
      setSelectedRide(null);
      setExplore(false);
      setRoutePreview(null);
      setLibraryView(null);
      setRerouteStatus(null);
      // Retire the approach before publishing the course, even on unbatched renders.
      setRoomMeetup(null);
      setRideEndPrompt(null);
      setNavigation(directions);
      setFollow(true);
      if (!ridingRef.current && !finishingRideRef.current) await startRide();
      if (revision !== navigationRevision.current) return;
      if(route.commute&&ridingRef.current)commute.current=true;
      if (route.activeRoom && !ridingRef.current) {
        stopDirections();
        Alert.alert('Group ride not started', 'Check recording and location access, then try again.');
        return;
      }
      if (route.activeRoom && ridingRef.current) {
        courseProgress.current.set(route.activeRoom.revision,matchedProgress);
        setRoomRide({ ...route.activeRoom, phase: 'riding' });
      }
    } catch {
      if (!cancelled?.() && revision === navigationRevision.current) {
        if (route.activeRoom?.automatic) setRecordingNotice(automaticAttempt.current?.next===Infinity?'Tap to retry directions':'Route unavailable · retrying');
        else Alert.alert('Could not start directions', 'Check your connection and try again.');
      }
    } finally {
      savingRouteRef.current = false;
      setSavingRoute(false);
    }
  };

  useEffect(() => {
    if (!roomMeetup || roomMeetup.catchUp || !navigating ||
        !navigation?.meetupRevision || navigation.meetupRevision !== roomMeetup.revision) return;
    const fix = navigationFix.current;
    if (fix && Date.now() - fix.timestamp < 5000 && distM(fix.point, roomMeetup.route.waypoints[0]) <= 50) {
      // A queued GPS update may run after Launch ride has replaced the approach.
      setNavigation(current => current?.lines === navigation.lines &&
        current?.meetupRevision === roomMeetup.revision ? { ...current, arrived: true } : current);
    }
  }, [roomMeetup, navigating, roomSync.lobby, navigation?.progress, navigation?.lines, navigation?.meetupRevision]);

  useEffect(() => {
    setGroupOpen(false);
    setLobbyOpen(false);
    if (roomRide || waitingRoom) setShowSpeedometerStats(false);
    if (waitingRoom) {
      setRideEndPrompt(null);
      showOnMap(waitingRoom.route.lines, 165, true);
    }
  }, [waitingRoom?.revision, roomRide?.phase]);

  const beginGroupRoute = (leaving = false, automatic = false, cancelled) => {
    if (!waitingRoom || !lobby || savingRouteRef.current) return;
    const key=waitingRoom.revision;
    const failures=automatic && automaticAttempt.current?.key===key ? automaticAttempt.current.failures : 0;
    automaticAttempt.current={key, failures:failures+1, next:Date.now()+launchDelay(failures+1)};
    return startDirections({ ...waitingRoom.route, activeRoom: {
      ...waitingRoom, catchUp:null, automatic, leaving, resume:!!waitingRoom.catchUp || underwayNow || leaving,
      depart: !waitingRoom.catchUp && lobby.host && !lobby.started_at,
    } }, cancelled);
  };

  useEffect(() => {
    if (!roomMeetup || !lobby || groupGpsRequest.current || roomSync.state==='closed' || AppState.currentState !== 'active') return;
    const key = roomMeetup.revision;
    if (underwayNow && announced.current !== key) {
      announced.current = key;
      if (!waitingRoom && !roomMeetup.catchUp) setRecordingNotice('Group departing · join the route when ready');
    }
    if (!waitingRoom || libraryView || savingRoute || (!autoJoin && !waitingRoom.catchUp)) return;
    // A privately hidden pin or delayed attendance must not prevent local roll-away.
    const nearby = navigationFix.current;
    if (!underwayNow && (checkedIn || (nearby && Date.now()-nearby.timestamp<5000 &&
        nearby.accuracy<=25 && distM(nearby.point,roomMeetup.route.waypoints[0])<=50))) armed.current = key;
    const fix = navigationFix.current;
    const attempt=automaticAttempt.current;
    const retry=attempt?.key===key;
    if (retry && Date.now()<attempt.next) return;
    const mode = launchMode({started:underwayNow || !!waitingRoom.catchUp, armed:armed.current === key,
      distance:fix && distM(fix.point, roomMeetup.route.waypoints[0]),
      age:Date.now()-fix?.timestamp, speed:fix?.speed, accuracy:fix?.accuracy});
    if ((mode || retry) && freshGroupFix(fix))
      beginGroupRoute(mode==='moving'||retry,true);
  }, [lobby, roomMeetup, waitingRoom, libraryView, savingRoute, autoJoin, checkedIn, underwayNow]);

  const resumeNavigation = async (cancelled) => {
    const plan=validCheckpoint(restorePlan,trailKey,rideStartedAt.current);
    if (!plan || restoring.current || !ridingRef.current || savingRouteRef.current || navigating) return;
    restoring.current=true;
    const revision=navigationRevision.current;
    try {
      if (plan.room) {
        const {id,revision:version,meetup,progress}=plan.room;
        const latest=await requestSocial('room:dashboard',{room:id});
        if (cancelled?.() || revision!==navigationRevision.current || !ridingRef.current || finishingRideRef.current) return;
        if (latest.revision!==version || !latest.route) {
          setRestorePlan(null); saveNavigation(null);
          return Alert.alert('Ride changed','Open the group to review the new plan.');
        }
        courseProgress.current.set(version,progress||0);
        rememberPinChoice(version,false);
        const onApproach = meetup && !latest.started_at;
        await openRoomRide(id,{...latest,my_status:onApproach?latest.my_status:'riding'},false,onApproach,cancelled);
        return;
      }
      const fix=navigationFix.current;
      if (!fix || Date.now()-fix.timestamp>10000) throw Error();
      const directions=await buildDirections(fix.point,plan.stops,undefined,plan.stops.length>1,
        {mode:plan.mode,avoidTolls:plan.avoidTolls,unlockedLines:trailRef.current});
      if (!directions) throw Error();
      if (revision===navigationRevision.current && ridingRef.current && !finishingRideRef.current && !savingRouteRef.current) {
        setNavigation(directions); setFollow(true); setRestorePlan(null);
      }
    } catch { setRecordingNotice('Check GPS and connection · tap to retry'); }
    finally { restoring.current=false; }
  };

  const changeMeetupSharing = () => {
    const currentRoom = roomMeetup ?? roomRide;
    if (!currentRoom || savingRouteRef.current) return;
    const share = !currentRoom.share;
    const apply = () => {
      // Never allow a pending launch to restore a previous sharing choice.
      groupGpsRequest.current?.abort();
      rememberPinChoice(currentRoom.revision, share);
      const toggle = current => current?.revision===currentRoom.revision ? {...current,share} : current;
      setRoomMeetup(toggle);
      setRoomRide(toggle);
    };
    if (!share) return apply();
    Alert.alert('Share with riders?', 'Riders in this ride see your pin near the meetup and on the ride, even in Ghost Mode. Privacy zones apply.', [
      {text:'Cancel',style:'cancel'}, {text:'Share',onPress:apply},
    ]);
  };

  const sharingControl = accountId && <SharingEye friends={friends}
    group={roomMeetup ?? (roomRideActive ? roomRide : null)}
    legacy={liveGroup.group} manageLegacy={manageLiveGroup}
    visible={!social.blocked && (liveGroup.group ? liveGroup.visible : roomSync.visible)} blocked={social.blocked} busy={savingRoute}
    toggleGroup={changeMeetupSharing} />;

  const undoRef=useRef(null);
  const offerUndo=(name,restore,expire)=>{
    const previous=undoRef.current;
    if(previous){clearTimeout(previous.timer);previous.expire?.()}
    const task={expire};
    undoRef.current=task;
    task.timer=setTimeout(()=>{if(undoRef.current===task){undoRef.current=null;expire?.()}},60000);
    Alert.alert(name+' deleted','Undo is available for 60 seconds.',[
      {text:'Undo',onPress:async()=>{
        if(undoRef.current!==task)return Alert.alert('Undo expired');
        clearTimeout(task.timer);undoRef.current=null;
        try{await restore()}catch{Alert.alert('Could not restore '+name)}
      }},
      {text:'Done',onPress:()=>{if(undoRef.current===task){clearTimeout(task.timer);undoRef.current=null;expire?.()}}}
    ]);
  };
  const deleteRoute = (route) => {
    Alert.alert('Delete saved route?', route.name, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        if (savingRouteRef.current) return;
        savingRouteRef.current = true;
        setSavingRoute(true);
        try {
          const next = routes.filter(({ id }) => id !== route.id);
          await AsyncStorage.setItem(ROUTES_KEY, JSON.stringify(next));
          setRoutes(next);
          offerUndo('Route',async()=>{
            const list=JSON.parse(await AsyncStorage.getItem(ROUTES_KEY)||'[]');
            if(!list.some(r=>r.id===route.id))list.unshift(route);
            await AsyncStorage.setItem(ROUTES_KEY,JSON.stringify(list));setRoutes(list);
          });
          setRoutePreview((preview) => preview?.id === route.id ? null : preview);
        } catch {
          Alert.alert('Could not delete route', 'Try again.');
        } finally {
          savingRouteRef.current = false;
          setSavingRoute(false);
        }
      } },
    ]);
  };

  const renameRide = async (ride, title) => {
    await updateRides((all) => all.map((item) =>
      rideKey(item) === rideKey(ride) ? { ...item, title: title.trim() || null } : item));
  };

  const rememberRidePhoto = async (ride, sourceUri) => {
    const photoFile = `ride-memory-${rideKey(ride)}-${Date.now()}.jpg`;
    const uri = ridePhotoUri(photoFile);
    if (!uri) throw new Error('Photo storage unavailable');
    let previous;
    try {
      await FileSystem.copyAsync({ from: sourceUri, to: uri });
      await updateRides((all) => {
        const item = all.find((entry) => rideKey(entry) === rideKey(ride));
        if (!item) throw new Error('Ride no longer exists');
        previous = ridePhotoUri(item.photoFile);
        return all.map((entry) => entry === item ? { ...entry, photoFile } : entry);
      });
    } catch (error) {
      await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
      throw error;
    }
    if (previous && previous !== uri) await FileSystem.deleteAsync(previous, { idempotent: true }).catch(() => {});
    return uri;
  };

  const deleteRide = (ride) => {
    const isSameRide = (item) => item && (ride.startedAt != null
      ? item.startedAt === ride.startedAt : item.startedAt == null && item.date === ride.date);
    Alert.alert('Delete this ride?', 'You can recover it in Ride history → Deleted rides for 24 hours. Unlocked roads stay on your map.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete ride', style: 'destructive', onPress: async () => {
        try {
          await updateRides(all => deleteRecording(all, ride), {remove:ride});
          setSelectedRide((selected) => isSameRide(selected) ? null : selected);
          setRecapRide((current) => isSameRide(current) ? null : current);
          setShareRide((current) => isSameRide(current) ? null : current);
        } catch {
          Alert.alert('Could not delete ride', 'Try again.');
        }
      } },
    ]);
  };

  const restoreDeleted = async ride => {
    try {
      await updateRides(rows=>restoreRecording(rows,ride), {restore:ride});
      if (!recentRides.current.some(row=>rideKey(row)===rideKey(ride))) {
        Alert.alert('Recovery expired', 'Deleted rides can be recovered for 24 hours.');
        return;
      }
      setHistoryFilter({});
      rideHistoryOffset.current=0;
      setLibraryView('rides');
      setRecapRide(recentRides.current.find(row=>rideKey(row)===rideKey(ride)));
    } catch { Alert.alert('Could not restore ride', 'Check device storage and try again.'); }
  };

  const [historyFilter,setHistoryFilter]=useState({});
  const replan=(ride,save)=> {
    if(riding||navigation||savingRouteRef.current)return Alert.alert('Finish your ride first');
    const points=stopsForRide(ride.line,distM);
    if(points.length<2)return Alert.alert('Not enough GPS points');
    Alert.alert(save?'Save as route?':'Ride again?', 'Rebuild with up to 12 stops using road directions. The path may differ. This sends the stops to Geoapify.',[
      {text:'Cancel'}, {text:'Continue',onPress:async()=>{
        if(savingRouteRef.current)return;
        savingRouteRef.current=true;setSavingRoute(true);
        try{
          const planned=await planRoadRoute(points,true,true,preferredToll);
          if(!planned?.steps?.length||!planned.lines?.length)throw Error();
          const entry={name:rideTitle(ride),lines:planned.lines,seconds:planned.seconds,mode:'direct',avoidTolls:preferredToll,waypoints:points,keepMapStart:true,originType:'fixed',originLabel:'Recorded start'};
          if(save){
            const next=[...routes,{...entry,id:String(Date.now())}];
            await AsyncStorage.setItem(ROUTES_KEY,JSON.stringify(next));setRoutes(next);Alert.alert('Saved to Routes');
          }else{
            setRecapRide(null);setRideMenu(null);setExplore(false);setDirectionsMode('direct');setAvoidDirectionTolls(preferredToll);
            setRoutePreview({...entry,plannedRoute:planned});showOnMap(entry.lines);
          }
        }catch{Alert.alert('Unable to rebuild this route','Check your connection and try again.')}
        finally{savingRouteRef.current=false;setSavingRoute(false)}
      }}
    ]);
  };
  const pinRide = async (ride) => {
    setRideMenu(null);
    try {
      await updateRides((all) => all.map((item) =>
        rideKey(item) === rideKey(ride) ? { ...item, pinned: !item.pinned } : item));
    } catch {
      Alert.alert('Could not update pin', 'Try again.');
    }
  };

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(SIMPLIFIED_MAP_KEY).then((value) => {
      if (active) setSimplifiedMap(value !== 'off');
    }).catch(() => { if (active) setSimplifiedMap(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(SHOW_DISCOVERED_ROADS_KEY).then((value) => {
      if (active) setShowDiscoveredRoads(value !== 'off');
    }).catch(() => { if (active) setShowDiscoveredRoads(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(MAP_THEME_KEY).then((value) => {
      if (active) setMapTheme(value === 'dark' ? 'dark' : 'light');
    }).catch(() => { if (active) setMapTheme('light'); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (mapStyles) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let active = true;
    setSimplifiedStyleFailed(false);
    fetch(MAP_STYLES.light, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error('Map style unavailable');
      const source = await response.json();
      const light = styleBasemap(source, false);
      const dark = styleBasemap(source, true);
      if (active) setMapStyles({
        light: { full: light, simplified: simplifyMapStyle(light) },
        dark: { full: dark, simplified: simplifyMapStyle(dark) },
      });
    }).catch(() => { if (active) setSimplifiedStyleFailed(true); })
      .finally(() => clearTimeout(timeout));
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [mapStyles, styleAttempt]);

  const toggleDarkMap = async () => {
    if (!mapTheme || savingMapTheme) return;
    const next = lightMap ? 'dark' : 'light';
    setSavingMapTheme(true);
    try {
      await AsyncStorage.setItem(MAP_THEME_KEY, next);
      setMapTheme(next);
    } catch {
      Alert.alert('Could not save map appearance', 'Try again.');
    } finally {
      setSavingMapTheme(false);
    }
  };

  const toggleSimplifiedMap = async () => {
    const next = !simplifiedMap;
    setSimplifiedMap(next);
    try {
      await AsyncStorage.setItem(SIMPLIFIED_MAP_KEY, next ? 'on' : 'off');
    } catch {
      setSimplifiedMap(!next);
      Alert.alert('Could not save map preference', 'Try again.');
    }
  };

  const toggleDiscoveredRoads = async () => {
    if (showDiscoveredRoads === null || savingRoadVisibility.current) return;
    const next = !showDiscoveredRoads;
    savingRoadVisibility.current = true;
    setShowDiscoveredRoads(next);
    try {
      await AsyncStorage.setItem(SHOW_DISCOVERED_ROADS_KEY, next ? 'on' : 'off');
    } catch {
      setShowDiscoveredRoads(!next);
      Alert.alert('Could not save map preference', 'Try again.');
    } finally {
      savingRoadVisibility.current = false;
    }
  };

  const openRoutes = (tab = 'saved') => {
    setRoutesTab(tab);
    setLibraryView('routes');
  };

  const planNewRoute = () => {
    const group = libraryView === 'chooseGroupRoute';
    if (Platform.OS === 'ios') plannerAfterLibrary.current = { group };
    else openPlanner(true, group);
    setLibraryView(null);
  };

  const planRoomRoute = (room) => {
    if (ridingRef.current || navigation || savingRouteRef.current) {
      Alert.alert('Finish your ride first', 'You can plan a group route after your current ride.');
      return;
    }
    setRoomRouteTarget(room);
    setGroupStops([]);
    setGroupDeparture(null);
    setOriginReset(n => n+1);
    setEditingShortcut(null);
    setRoutePreview(null);
    setOrigin(null);
    setOriginNeedsSelection(false);
    setDestination(null);
    setDraft([]);
    if (Platform.OS === 'ios') plannerAfterLibrary.current = { group: false, searchFirst: false };
    else void openPlanner(false);
    setLibraryView(null);
  };

  const returnToRouteRoom = (room) => {
    setRoomRouteTarget(null);
    setGroupStops([]);
    setGroupDeparture(null);
    setOrigin(null);
    setOriginNeedsSelection(false);
    setDestination(null);
    setFriendsInitialRoom(room);
    setFriendsInitialTab('Groups');
    setLibraryView('friends');
  };

  const closeAddressPlanner = () => {
    setAddressPlanner(false);
    if (!roomRouteTarget) return;
    if (Platform.OS === 'ios') roomAfterPlanner.current = roomRouteTarget;
    else returnToRouteRoom(roomRouteTarget);
  };

  const postRoomRoute = () => {
    if (!roomRouteTarget || savingRouteRef.current) return;
    const post = async () => {
      if (savingRouteRef.current) return;
      Keyboard.dismiss();
      savingRouteRef.current = true;
      setSavingRoute(true);
      try {
        const submit = async cancelled => {
          const meetup = drawing ? {point:draft[0], label:'First map pin', source:'search'}
            : origin?.point ? {point:origin.point, label:origin.label.trim().slice(0,160), source:'search'}
            : chooseCurrentMeetup();
          if (!meetup) return;
          const points = drawing ? draft : [meetup.point, ...groupStops.map(stop => stop.place?.point), destination?.point];
          if (points.length < 2 || points.some(p => !p)) throw Error('Select a place for each stop or remove it.');
          checkPlan({waypoints:points}, meetup);
          const route = await preparePublicCourse({mode:'direct', avoidTolls:avoidDirectionTolls,
            loop:points.length > 2 && distM(points[0],points.at(-1)) < 50}, meetup, points);
          if (cancelled?.()) return;
          checkPlan(route, meetup);
          await requestSocial('room:route', groupRoutePost(roomRouteTarget.id, roomRouteTarget.draftRevision,
            route, meetup, groupDeparture));
          refreshReminders();
          if (drawing) {
            setDrawing(false);
            setDraft([]);
            returnToRouteRoom(roomRouteTarget);
          } else closeAddressPlanner();
        };
        if (!drawing && !origin?.point) await withGroupGps(submit);
        else await submit();
      } catch (err) {
        Alert.alert('Could not share route', err.message || 'Check your connection and try again.');
      } finally {
        savingRouteRef.current = false;
        setSavingRoute(false);
      }
    };
    if (!roomRouteTarget.replacing) return post();
    Alert.alert('Replace this ride?', 'This resets RSVPs and stops sharing for the current ride.', [
      {text:'Cancel',style:'cancel'}, {text:'Replace ride',onPress:post},
    ]);
  };

  const composeRoute = (source, returnView = null) => {
    const route = sharedRoutePayload(source);
    if (!route) {
      Alert.alert('Route unavailable', 'This route is missing map data or is too large to share.');
      return;
    }
    try { checkPlan(route); } catch (err) { Alert.alert('Route sharing paused', err.message); return; }
    setRouteToShare(route);
    setComposeReturnView(returnView);
    setLibraryView('shareRoute');
  };

  const openSocialAccount = () => {
    if (ridingRef.current || finishingRideRef.current || pendingRideSave || recovering.current || interrupted) {
      Alert.alert('Finish your ride first', 'Save your ride before signing in.');
      return;
    }
    setLibraryView(null);
    openAccount();
  };

  const shareFromPreview = () => composeRoute({
    ...routePreview,
    mode: directionsMode,
    avoidTolls: routePreview.loop ? routePreview.avoidTolls : avoidDirectionTolls,
  });

  const backPlanner = () => {
    if (savingRoute || savingShortcut) return;
    if (editingShortcut) setEditingShortcut(null);
    else closeAddressPlanner();
  };
  const backStop = () => { if (!savingRoute) setStopSearch(null); };
  const backLibrary = () => nestedBack.current ? nestedBack.current() : closeLibrary();
  const closeLibrary = () => {
    if (libraryView === 'deleted') { setLibraryView('rides'); return; }
    if (libraryView === 'groupRide') { setGroupRide(null); openGroups(); return; }
    if (libraryView === 'shareRoute') { setRouteToShare(null); setLibraryView(composeReturnView); return; }
    if (libraryView === 'chooseGroupRoute') { openGroups(); return; }
    if (libraryView === 'profileRanks') { setLibraryView(rankReturn); return; }
    if (libraryView === 'profileEdit') { setLibraryView('profile'); return; }
    if (shareRide) setShareRide(null);
    else if (rideMenu) setRideMenu(null);
    else if (recapRide) setRecapRide(null);
    else if (libraryView === 'privacy') setLibraryView(privacyReturn.current);
    else if (libraryView !== 'menu') setLibraryView('menu');
    else setLibraryView(null);
  };

  const openRide = (ride) => {
    const lines = splitRecordedPath(ride.line,ride.recordingBreaks);
    if (!lines.length) {
      Alert.alert('No recorded path', 'This ride has too few connected GPS points to show on the map.');
      return;
    }
    setRecapRide(null);
    setSelectedRide({ ...ride, lines });
    showOnMap(lines);
  };

  const returnToRideRecap = () => {
    setRecapRide(selectedRide);
    setSelectedRide(null);
    setLibraryView('rides');
  };

  const openFavourite = route => {
    if (navigation || ridingRef.current || drawing || savingRoute || roomRouteTarget) {
      Alert.alert('Route in progress', 'Finish your current ride or route first.');
      return;
    }
    const lines = route.lines ?? [route.line];
    if (!lines.length || !lines.every(line => Array.isArray(line) && line.length >= 2)) {
      Alert.alert('Route unavailable', 'This saved route has no map path.');
      return;
    }
    favouritePreview.current = route.id;
    openSharedRoute({ ...route, lines, mode: route.mode ?? 'direct', avoidTolls: Boolean(route.avoidTolls) });
  };
  const closePreview = () => {
    if (savingRoute) return;
    setRoutePreview(null);
    if (favouritePreview.current && favouritePreview.current === routePreview?.id) {
      favouritePreview.current = null;
      setLibraryView('profile');
      return;
    }
    if (roomRouteTarget) returnToRouteRoom(roomRouteTarget);
    else if (routePreview?.loop && exploreLoops.length) showOnMap(exploreLoops.flatMap(({ route }) => route.lines));
  };
  const mapBack = libraryView || addressPlanner || stopSearch ? null
    : selectedFriendPin ? () => setSelectedFriendId(null)
    : selectedRide ? returnToRideRecap : routePreview ? closePreview
    : selectedRegion ? () => setExploration('overview')
    : exploration ? () => { setExploration(null); setFollow(true); }
    : local.open ? () => {cancelLoopSearch();local.close()} : explore ? () => setExplore(false) : null;
  const pinkLayerStyle = {
    glow: { lineColor: PINK, lineWidth: 10, lineBlur: 8, lineOpacity: 0.7, lineCap: 'round', lineJoin: 'round' },
    core: { lineColor: '#FF6FB8', lineWidth: 3.5, lineCap: 'round', lineJoin: 'round' },
  };

  const directionStyle = {
    ...pinkLayerStyle.core,
    lineColor: '#69ccff',
    lineWidth: ['interpolate', ['linear'], ['zoom'], 10, 3, 16, 10],
  };
  const directionOutline = {
    ...directionStyle,
    lineColor: '#163d81',
    lineWidth: ['interpolate', ['linear'], ['zoom'], 10, 5, 16, 14],
  };


  const progressReady = Boolean(trailLoaded && (!accountId || shelf.data) && historyStatus==='ready');
  const progressXP = useProgression({owner:trailKey,rides,legacy:shelf.data?.legacy,roads:rankRoads,
    prefs,friendCount,save:savePrefs,ready:progressReady,request:accountId ? requestSocial : null});
  const rank = {...progressXP,...rideRank(progressXP.xp)};
  const newAwards = useAwardBadge(accountId ? trailKey : null, progressXP.list,
    progressReady, libraryView==='profile' && profileTab==='Awards');
  const drawerCounts = accountId ? { routes: sharedCount, friends: incomingFriendCount+directCount, groups: unreadGroups, awards: newAwards } : {};
  const hasNotices = Object.values(drawerCounts).some(value=>value>0);
  const openMenuItem = (page,room) => {
    if (page==='explore') return toggleExplore();
    if (page==='routes') return openRoutes(sharedCount ? 'shared':'saved');
    if (!accountId && ['friends','groups','garage','awards'].includes(page)) return openSocialAccount();
    if (page==='groups') return openGroups();
    if (page==='ride' || page==='friends') {
      setFriendsInitialTab(page==='ride'?'Groups':'Friends');
      setFriendsInitialRoom(room??null);
      setLibraryView('friends');
      return;
    }
    if (page==='account') {
      if (ridingRef.current || finishingRideRef.current || pendingRideSave || recovering.current || interrupted) {
        Alert.alert('Finish your ride first', 'Save your ride before opening Account.');
        return;
      }
      setLibraryView(null);
      openAccount();
      return;
    }
    if (page==='privacy') privacyReturn.current='menu';
    if (['garage','awards','profile'].includes(page)) {
      setProfileTab(page==='garage'&&garageEnabled?'Garage':page==='awards'?'Awards':'Stats');
      setLibraryView('profile');
      return;
    }
    setLibraryView(page);
  };
  const friendCardName = profile?.name;
  const sharedPhoto = profilePhotoUri(profile?.photo);
  const friendAvatar = useRef(null);
  const lastFriendCard = useRef(null);
  const friendCardWrites = useRef(Promise.resolve());
  useEffect(() => {
    if (!accountId || !progressReady || !prefs.key || friendCardName == null) return;
    let active = true;
    const card = { display_name: friendCardName, rank_level: rank.level, xp: rank.xp };
    const key = JSON.stringify([accountId, card, sharedPhoto]);
    friendCardWrites.current = friendCardWrites.current.then(async () => {
      if (!active || lastFriendCard.current === key) return;
      if (sharedPhoto && friendAvatar.current?.uri !== sharedPhoto) {
        try {
          friendAvatar.current = { uri: sharedPhoto, data: await friendAvatarThumbnail(sharedPhoto) };
        } catch {
          // Keep name and rank sync independent of local photo decoding.
        }
      }
      if (!active) return;
      const image = friendAvatar.current?.uri === sharedPhoto ? friendAvatar.current?.data ?? null : null;
      await requestSocial('publishCard', { ...card, avatar_jpeg: image });
      if (!sharedPhoto || image) lastFriendCard.current = key;
    }).catch(() => {});
    return () => { active = false; };
  }, [accountId, progressReady, prefs.key, friendCardName, sharedPhoto, rank.level, rank.xp, requestSocial, libraryView]);
  const [zoomMode,setZoomMode] = useState('Normal');
  const mapZoom = rideZoom(guidance.zoom, zoomMode);
  const returnZoom = useRef(mapZoom);
  React.useLayoutEffect(() => { returnZoom.current = mapZoom; }, [mapZoom]);
  const selectZoom = mode => {
    team.setFit(false);
    setZoomMode(mode);
    if (!follow || !hasLiveLocation) {
      cameraRef.current?.setCamera({zoomLevel:rideZoom(guidance.zoom,mode),
        animationMode:'easeTo',animationDuration:reducedMotion.current?0:300});
      autoCamera.activity();
    }
  };
  const autoCamera = useMemo(() => rideCameraTimer(() => {
    const {point, course} = riderFix.current;
    if (!point || !cameraRef.current || reducedMotion.current) return 0;
    cameraRef.current.setCamera({
      centerCoordinate:point, zoomLevel:returnZoom.current,
      ...(course == null ? {} : {heading:course}),
      animationMode:'easeTo', animationDuration:420,
    });
    return 420;
  }, () => setFollow(true)), []);
  const delay = returnDelay({
    navigating, riding, follow, fit:team.fit, explore:explore || local.open,
    browsing: waitingRoom || drawing || addressPlanner || stopSearch || routePreview || selectedRide || exploration ||
      libraryView || selectedFriendPin || rideEndPrompt || mapFailed || !hasLiveLocation || permission !== 'granted',
  });
  React.useLayoutEffect(() => {
    autoCamera.configure(delay);
    return autoCamera.cancel;
  }, [autoCamera, delay, mapAttempt]);
  useEffect(() => {
    const change = state => autoCamera.foreground(state === 'active');
    change(AppState.currentState);
    const sub = AppState.addEventListener('change', change);
    return () => { sub.remove(); autoCamera.cancel(); };
  }, [autoCamera]);
  const locateRider = () => { autoCamera.cancel(); setFollow(true); };
  const detached = followsCourse && !follow;
  const displayedTrail=useMemo(()=>fc(selectedRide||local.open||showDiscoveredRoads===false?[]:trail),
    [selectedRide,local.open,showDiscoveredRoads,trail]);
  const displayedLocal=useMemo(()=>fc(local.lines),[local.lines]);
  const displayedUnlocked=useMemo(()=>fc(local.unlocked),[local.unlocked]);
  const basemapStyle = themedStyle?.[simplifiedMap ? 'simplified' : 'full'] ?? MAP_STYLES[theme];
  return (
    <View style={styles.root} onLayout={({ nativeEvent: { layout: { width, height } } }) => {
      setMapViewport((previous) => previous?.width === width && previous?.height === height ? previous : { width, height });
    }}>
      <BackSurface hardware onBack={mapBack}>
      <StatusBar style="light" />
      {(navigating || (riding && (!prefs.power || !backgroundRideRef.current))) && <KeepRideAwake />}
      <View style={StyleSheet.absoluteFill} collapsable={false}
        onTouchStart={autoCamera.touch}
        onTouchEnd={event => { if (!event.nativeEvent.touches?.length) autoCamera.release(); }}
        onTouchCancel={autoCamera.release}>
      <MapLibreGL.MapView
        ref={mapViewRef}
        regionWillChangeDebounceTime={0}
        onRegionIsChanging={detached ? event => { if (event?.properties?.isUserInteraction) autoCamera.activity(); } : undefined}
        regionDidChangeDebounceTime={0}
        onRegionDidChange={({ properties }) => {
          if (properties?.isUserInteraction) autoCamera.activity();
          if (groupPins.length || detached) team.setHeading(properties?.heading ?? 0);
          const zoom = properties?.zoomLevel;
          if(Number.isFinite(zoom))pinScale(Math.round(zoom));
          setRouteBand(previous => routeZoomBand(zoom, previous));
        }}
        key={mapAttempt}
        contentInset={navigationInset}
        onDidFailLoadingMap={() => setMapFailed(true)}
        onDidFinishLoadingMap={() => setMapFailed(false)}
        style={StyleSheet.absoluteFill}
        mapStyle={basemapStyle}
        logoEnabled={false}
        attributionPosition={{ bottom: 8, left: 8 }}
        compassEnabled={false}
        rotateEnabled={false}
        pitchEnabled={false}
        onPress={onMapPress}
        onRegionWillChange={(f) => {
          if (f?.properties?.isUserInteraction) {
            startupCameraPending.current = false;
            setLocatingStartup(false);
            autoCamera.activity();
            if (followsCourse) team.setHeading(f.properties.heading ?? 0);
            team.setFit(false);
            setFollow(false);
          }
        }}
      >
        <MapLibreGL.Camera
          ref={cameraRef}
          followUserLocation={follow && hasLiveLocation}
          followUserMode={followsCourse ? "course" : "normal"}
          heading={followsCourse ? undefined : 0}
          followHeading={followsCourse ? undefined : 0}
          animationDuration={reducedMotion.current?0:420}
          animationMode="easeTo"
          followZoomLevel={mapZoom}
          defaultSettings={{ centerCoordinate: startupLocation ?? [0, 0], zoomLevel: startupLocation ? 13 : 0 }}
        />
        {permission === 'granted' && !detached && <MapLibreGL.UserLocation visible animated={!prefs.power}
          renderMode={follow||prefs.power?"native":"normal"} showsUserHeadingIndicator androidRenderMode="compass" />}

        {/* Unlocked roads use a contrasting trail color for each map theme. */}
        <MapLibreGL.ShapeSource id="explore-shade" shape={exploreShade}>
          <MapLibreGL.FillLayer id="explore-dim" style={{ fillColor: '#0b0b0d', fillOpacity: explore && !navigation ? 0.24 : 0 }} />
        </MapLibreGL.ShapeSource>
        {exploration && (
          <MapLibreGL.ShapeSource id="exploration-areas" shape={regionAreas} onPress={({ features }) => {
            const region = regionProgress.find(({ id }) => id === features?.[0]?.properties?.id);
            if (region) selectRegion(region);
          }}>
            <MapLibreGL.FillLayer id="region-fill" style={{ fillColor:['interpolate',['linear'],['get','percent'],0,'#243449',40,'#1179C1',75,'#9147EE',100,'#FF238B'], fillOpacity: ['case', ['boolean', ['get', 'selected'], false], 0.46, 0.32] }} />
            <MapLibreGL.LineLayer id="region-outline-casing" style={{ lineColor: '#233647', lineWidth: ['case', ['boolean', ['get', 'selected'], false], 7, 4] }} />
            <MapLibreGL.LineLayer id="region-outline" style={{ lineColor: '#a0c6e4', lineWidth: ['case', ['boolean', ['get', 'selected'], false], 4, 2] }} />
          </MapLibreGL.ShapeSource>
        )}
        <MapLibreGL.ShapeSource {...routeTiles} id="local-privacy-zones" shape={zoneShape}>
          <MapLibreGL.FillLayer id="privacy-zone-fill" style={{ fillColor: '#000000', fillOpacity: 0.24 }} />
          <MapLibreGL.LineLayer id="privacy-zone-edge" style={{ lineColor: '#000000', lineOpacity: 0.5, lineWidth: 1.5 }} />
        </MapLibreGL.ShapeSource>
        {riding && discoveryChoice === true && showDiscoveredRoads !== false && !selectedRide && !local.open && (
          <MapLibreGL.ShapeSource id="live-discovery-trail" shape={fc(liveDiscoveryLines)}>
            <MapLibreGL.LineLayer id="live-discovery-core" style={{
              lineColor: prefs.colour, lineOpacity: 0.82, lineCap: 'round', lineJoin: 'round',
              lineWidth: ['interpolate', ['linear'], ['zoom'], 10, 2, 16, 7],
            }} />
          </MapLibreGL.ShapeSource>
        )}
        <MapLibreGL.ShapeSource id="trail" shape={displayedTrail}>
          <MapLibreGL.LineLayer id="trail-outline"
            style={{
              lineColor: '#ffffff', lineOpacity: 0.95,
              lineCap: 'round', lineJoin: 'round',
              lineWidth: ['interpolate', ['linear'], ['zoom'], 10, 4, 16, 13],
            }} />
          <MapLibreGL.LineLayer
            id="trail-core"
            style={{
              lineColor: prefs.colour,
              lineCap: 'round',
              lineJoin: 'round',
              lineWidth: ['interpolate', ['linear'], ['zoom'], 10, 2, 16, 9],
            }}
          />
        </MapLibreGL.ShapeSource>

        {!selectedRide && explore && !local.open && !routePreview && !navigation && [...exploreLoops].reverse().map(({ minutes, color, route }) => (
          <MapLibreGL.ShapeSource {...routeTiles} key={minutes} hitbox={{width:26,height:26}} onPress={()=>previewLoop(exploreLoops.find(o=>o.minutes===minutes))} id={`explore-loop-${minutes}`} shape={routeShape(route.lines, routeBand)}>
            <MapLibreGL.LineLayer maxZoomLevel={24} id={`explore-loop-line-${minutes}`}
              style={{ ...pinkLayerStyle.core, lineColor: color, lineWidth: minutes === 90 ? 8 : minutes === 60 ? 6 : 4 }} />
          </MapLibreGL.ShapeSource>
        ))}

        {local.open&&explore&&local.area&&!navigation&&!routePreview&&<>
          <MapLibreGL.ShapeSource id="sal" shape={{type:'Feature',properties:{},geometry:local.area.geometry}}>
            <MapLibreGL.LineLayer id="sal-border" style={{lineColor:ink.navigation,lineWidth:2,lineDasharray:[3,3]}}/>
          </MapLibreGL.ShapeSource>
          <MapLibreGL.ShapeSource {...routeTiles} id="sal-roads" shape={displayedLocal}>
            <MapLibreGL.LineLayer id="sal-missing" style={{lineColor:local.mode==='Missing'?'#127CB0':'#0A85A1',lineWidth:4,lineCap:'round'}}/>
          </MapLibreGL.ShapeSource>
          {local.mode!=='Missing'&&<MapLibreGL.ShapeSource {...routeTiles} id="sal-new" shape={displayedUnlocked}>
            <MapLibreGL.LineLayer id="sal-found" style={{lineColor:prefs.colour,lineWidth:5,lineCap:'round'}}/>
          </MapLibreGL.ShapeSource>}
          {local.targets[0]&&<MapLibreGL.MarkerView coordinate={local.targets[0]}><View style={ui.action}><Text style={ui.label}>Nearest</Text></View></MapLibreGL.MarkerView>}
        </>}
        {selectedRide && (
          <MapLibreGL.ShapeSource {...routeTiles} id="recorded-ride" shape={routeShape(selectedRide.lines, routeBand)}>
            <MapLibreGL.LineLayer maxZoomLevel={24} id="recorded-ride-outline" style={{
              lineColor: '#fff', lineWidth: 8, lineCap: 'round', lineJoin: 'round',
            }} />
            <MapLibreGL.LineLayer maxZoomLevel={24} id="recorded-ride-line" style={{
              lineColor: PINK, lineWidth: 5, lineCap: 'round', lineJoin: 'round',
            }} />
          </MapLibreGL.ShapeSource>
        )}

        {!selectedRide && waitingRoom && (
          <MapLibreGL.ShapeSource {...routeTiles} id="lobby-route" shape={routeShape(waitingRoom.route.lines,routeBand)}>
            <MapLibreGL.LineLayer maxZoomLevel={24} id="lobby-outline" style={directionOutline}/>
            <MapLibreGL.LineLayer maxZoomLevel={24} id="lobby-core" style={directionStyle}/>
          </MapLibreGL.ShapeSource>
        )}
        {!selectedRide && waitingRoom && <RoomEndpoint point={waitingRoom.route.waypoints.at(-1)}
          label={waitingRoom.route.loop ? 'Meetup + finish' : 'Finish'}/>}
        {!selectedRide && navigation && !navigation.arrived && (
          <MapLibreGL.ShapeSource {...routeTiles} id="navigation-route"
            shape={routeShape(remainingRouteLines(navigation.lines, navigation.offsets, navigation.progress), routeBand)}>
            <MapLibreGL.LineLayer maxZoomLevel={24} id="navigation-outline" style={directionOutline} />
            <MapLibreGL.LineLayer maxZoomLevel={24} id="navigation-core" style={directionStyle} />
          </MapLibreGL.ShapeSource>
        )}
        {!selectedRide && routePreview && !navigation && (
          <MapLibreGL.ShapeSource {...routeTiles} id="address-preview" shape={routeShape(routePreview.lines, routeBand)}>
            {!routePreview.loop && <MapLibreGL.LineLayer maxZoomLevel={24} id="address-preview-outline" style={directionOutline} />}
            <MapLibreGL.LineLayer maxZoomLevel={24} id="address-preview-core"
              style={!routePreview.loop ? directionStyle : { ...pinkLayerStyle.core, lineColor: routePreview.color ?? pinkLayerStyle.core.lineColor }} />
          </MapLibreGL.ShapeSource>
        )}

        {!selectedRide && routePreview && !navigation && <RouteEstimateMarker preview={routePreview} />}

        {/* Route being drawn */}
        <MapLibreGL.ShapeSource id="draft" shape={fc([draft])}>
          <MapLibreGL.LineLayer id="draft-core" style={{ ...pinkLayerStyle.core, lineDasharray: [2, 2] }} />
        </MapLibreGL.ShapeSource>
        <MapLibreGL.ShapeSource
          id="draft-waypoints"
          shape={{
            type: 'FeatureCollection',
            features: draft.map((point) => ({
              type: 'Feature',
              properties: {},
              geometry: { type: 'Point', coordinates: point },
            })),
          }}
        >
          <MapLibreGL.CircleLayer id="draft-pins" style={{ circleColor: PINK, circleRadius: 5, circleStrokeColor: '#fff', circleStrokeWidth: 1.5 }} />
        </MapLibreGL.ShapeSource>
        {exploration === 'overview' && (
          <MapLibreGL.ShapeSource id="exploration-labels" shape={regionLabels} onPress={({ features }) => {
            const region = regionProgress.find(({ id }) => id === features?.[0]?.properties?.id);
            if (region) selectRegion(region);
          }}>
            <MapLibreGL.SymbolLayer id="region-progress-labels" style={{
              textField: ['get', 'text'], textFont: ['Noto Sans Regular'], textSize: 15, textColor: '#ffffff',
              textHaloColor: '#201724', textHaloWidth: 2, textMaxWidth: 12,
            }} />
          </MapLibreGL.ShapeSource>
        )}
        {groupPins.map((pin,index)=>{
          const others=groupPins.filter(p=>distM([p.lon,p.lat],[pin.lon,pin.lat])<Math.max(4,38*156543*Math.cos(pin.lat*Math.PI/180)/2**pinZoom));
          const offset=others.length>1?others.findIndex(p=>p.user_id===pin.user_id)-(others.length-1)/2:0;
          return <GroupMarker offset={offset} key={pin.user_id} pin={pin} map={team} here={navigationFix.current?.point} distM={distM} format={formatDistance}/>})}
        {friends.pins.length > 0 && (
          <MapLibreGL.ShapeSource id="friend-locations" shape={friendLocations}
            hitbox={{ width: 44, height: 44 }} onPress={({ features }) => {
              const pin = features?.[0]?.properties?.userId;
              if (pin && !drawing) {
                setFriendClock(Date.now());
                setSelectedFriendId(pin);
              }
            }}>
            <MapLibreGL.CircleLayer id="friend-pin" style={{ circleRadius: 8, circleColor: '#bf9bff',
              circleStrokeColor: '#281838', circleStrokeWidth: 2 }} />
            <MapLibreGL.SymbolLayer id="friend-pin-name" style={{ textField: ['get', 'name'],
              textFont: ['Noto Sans Regular'], textAnchor: 'top', textOffset: [0, 0.9], textSize: 13,
              textColor: '#fff', textHaloColor: '#241a33', textHaloWidth: 2 }} />
          </MapLibreGL.ShapeSource>
        )}
        {permission === 'granted' && detached && <DetachedRider fix={riderFix} mapHeading={team.heading}/>}
      </MapLibreGL.MapView>
      </View>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {(riding || navigating) && friendEdges.map((edge) => {
          const pin = combinedPins.find(({ user_id }) => user_id === edge.id);
          if (!pin || pin.expires <= Date.now()) return null;
          return (
            <View key={edge.edge} accessible accessibilityLabel={`@${pin.handle}, ${edge.distance} straight-line distance, off-screen`}
              style={[styles.friendEdge, { left: edge.x - 50, top: edge.y - 22 }]}>
              <Text style={[styles.friendEdgeArrow, { transform: [{ rotate: `${edge.rotation}deg` }] }]}>↑</Text>
              <View style={styles.friendEdgeCopy}>
                <Text style={styles.friendEdgeHandle} numberOfLines={1}>@{pin.handle}</Text>
                <Text style={styles.friendEdgeDistance}>{edge.distance}</Text>
              </View>
            </View>
          );
        })}
      </View>

      {/* Top row */}
      <SafeAreaView pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        {waitingRoom ? null : navigation ? (
          <NavigationPanel guidance={guidance} navigation={navigation} rerouteStatus={rerouteStatus} onEnd={stopDirections} onAddStop={openStopSearch} onLocate={locateRider} following={follow} />
        ) : (
          <View style={styles.topRow} pointerEvents="box-none">
            <View>
              <Tool name="menu" label={hasNotices?'Open side menu, new activity':'Open side menu'} onPress={()=>setLibraryView('menu')}/>
              {hasNotices && <View pointerEvents="none" style={styles.menuDot}/>}
            </View>
            <View style={{ flex: 1 }} />
            {activeGroup&&!riding&&<View style={{marginRight:8}}><Tool name="group" label={'Active ride · '+activeGroup[1].name} active onPress={()=>setPendingRoomNotice({id:activeGroup[0],name:activeGroup[1].name,openRide:true})}/></View>}
            {!drawing&&!exploration&&!routePreview&&!selectedRide&&<View style={{marginRight:8}}><Tool name="compass" label="Explore loops" active={explore} onPress={toggleExplore}/></View>}
            <Tool name="locate" label="Locate" active={follow} onPress={async () => {
              if (permission === 'granted' || await ensureForegroundLocation()) locateRider();
              else Alert.alert('Location is off', 'Allow location access in Settings to show your position.');
            }} />
          </View>
        )}

        {restorePlan && riding && !navigating && !libraryView && !roomMeetup && (
          <View style={styles.lobby}>
            <Pill label={findingGroupGps?'Finding your location…':restorePlan.room?'Rejoin group · pin off':'Resume directions'}
              primary disabled={savingRoute || findingGroupGps} onPress={() => restorePlan.room ? withGroupGps(resumeNavigation) : resumeNavigation()}/>
            <Pressable accessibilityRole="button" onPress={stopDirections}><Text style={styles.lobbyAction}>Continue solo</Text></Pressable>
          </View>
        )}
        {waitingRoom?.catchUp && !libraryView && (
          <View style={styles.groupMapControl}>
            <Pill label={findingGroupGps?'Finding your location…':'Follow group route'} primary disabled={savingRoute || findingGroupGps}
              onPress={()=>withGroupGps(cancelled => startDirections({...waitingRoom.route,
                activeRoom:{...waitingRoom,viewOnly:false,catchUp:null,resume:true}}, cancelled))}/>
            <Pill label={savingRoute ? 'Updating…' : 'Update catch-up directions'} disabled={savingRoute} onPress={() => void refreshCatchUp()} />
            <Pill label="Continue solo" disabled={savingRoute} onPress={stopDirections} />
          </View>
        )}
        {roomMeetup && !roomMeetup.catchUp && !libraryView && (
          <View style={styles.lobby}>
            <Pressable accessibilityRole="button" onPress={() => setLobbyOpen(v => !v)} style={styles.lobbyHeader}>
              <Text numberOfLines={1} style={[styles.lobbyTitle,{flex:1}]}>{roomSync.state==='offline'?'Offline · retrying':!lobby?'Connecting…':
                underwayNow?'Ride underway':waitingRoom&&!lobby.host&&autoJoin?'Waiting for organiser':ready.length+' ready'}</Text>
              <Text style={styles.lobbyHint}>{lobbyOpen ? 'Hide ⌃' : 'Riders ⌄'}</Text>
            </Pressable>
            {(waitingRoom || underwayNow) && <View style={{paddingBottom:8}}>
              <Pill label={savingRoute?'Starting…':findingGroupGps?'Finding your location…':underwayNow?'Join ride':lobby?.host?'Launch ride':'Follow route now'}
                primary disabled={!lobby || savingRoute || findingGroupGps} onPress={()=>withGroupGps(cancelled => underwayNow && !waitingRoom
                  ? startDirections({...roomMeetup.route,activeRoom:{...roomMeetup,resume:true}}, cancelled)
                  : beginGroupRoute(false, false, cancelled))}/>
            </View>}
            {lobbyOpen && <>
            <ScrollView style={{ maxHeight: 120 }}>
              {roster.map(row => <View key={row.handle} style={styles.lobbyLine}>
                <Text numberOfLines={1} style={styles.lobbyName}>{row.self ? 'You' : '@' + row.handle}</Text>
                <Text style={[styles.lobbyHint, row.active && { color: '#70E6BE' }]}>{riderPhase(row)}</Text>
              </View>)}
              {underwayNow && catchUpPins.map(pin => (
                <Pressable key={pin.user_id} accessibilityRole="button" disabled={savingRoute}
                  onPress={() => Alert.alert('Catch up to @' + pin.handle + '?',
                    'Directions update along the shared route. ' + (roomMeetup.share ? 'Your pin stays hidden in privacy zones.' : 'Your pin stays off.'),
                    [{ text: 'Cancel' }, { text: 'Get directions', onPress: () => void refreshCatchUp(pin.user_id) }])}>
                  <Text style={styles.lobbyAction}>Catch up to @{pin.handle} ›</Text>
                </Pressable>
              ))}
            </ScrollView>
            <Pressable accessibilityRole="switch" disabled={savingRoute} accessibilityState={{ checked: roomMeetup.share }}
              style={styles.lobbyHeader} onPress={changeMeetupSharing}>
              <Text style={styles.lobbyHint}>{!roomMeetup.share ? 'Pin off' : social.blocked ? 'Pin on · Hidden for privacy' : roomSync.visible ? 'Pin live' : 'Pin hidden · live within 500 m'}</Text>
              <Text style={styles.lobbyAction}>{roomMeetup.share ? 'Turn off' : 'Turn on'}</Text>
            </Pressable>
            {waitingRoom && <>
              <View style={styles.lobbyHeader}>
                <Pressable disabled={savingRoute} onPress={() => {
                  if (!autoJoin) { armed.current = roomMeetup.revision; automaticAttempt.current = null; }
                  setAutoJoin(v => !v);
                }}>
                  <Text style={styles.lobbyAction}>{autoJoin ? 'Auto-start on' : 'Auto-start off'}</Text>
                </Pressable>
                <Pressable disabled={savingRoute} onPress={stopDirections}><Text style={styles.lobbyAction}>Leave lobby</Text></Pressable>
              </View>
            </>}
            </>}
          </View>
        )}
        {roomRide?.phase === 'riding' && roomRideActive && !libraryView && (
          <View style={styles.groupMapControl}>
            <RoundBtn label={'Group · '+(!roomRide.share?'Pin off':social.blocked?'Hidden':roomSync.visible?'Pin live':'Pin hidden')+(groupOpen?' ⌃':' ⌄')}
              onPress={()=>setGroupOpen(v=>!v)}/>
            {groupOpen && <>
            {unavailable.length>0&&<Text style={styles.lobbyTitle} numberOfLines={1}>@{unavailable[0].handle} · {unavailable[0].active?'GPS lost':finishedHandles.includes(unavailable[0].handle)?'Finished':'Offline'}{unavailable.length>1?' +'+(unavailable.length-1):''}</Text>}
            <View style={{flexDirection:'row',gap:6,justifyContent:'flex-end'}}>
              {(groupPins.length>0||team.fit)&&<RoundBtn label={team.fit?'Follow me':'Fit group'} onPress={team.toggle}/>}
              <RoundBtn label="Regroup" onPress={()=>Alert.alert('Regroup at the meetup?', 'Suggest returning to the agreed start in group chat. Your current location stays out of the message.',[
                {text:'Cancel'},{text:'Suggest',onPress:()=>requestSocial('room:plus:send',{room:roomRide.id,key:String(Date.now()),body:'Let’s regroup at the original meetup for this ride.'})
                .then(()=>setRecordingNotice('Regroup sent to chat')).catch(()=>Alert.alert('Could not send regroup request'))}])}/>
            </View>
            <RoundBtn label={roomRide.share
              ? (social.blocked ? 'Hidden · Stop sharing' : roomSync.visible ? 'Pin live · Stop sharing' : roomSync.state === 'offline' ? 'Offline · Stop sharing'
                : social.reason === 'gps' ? 'Waiting for GPS · Stop sharing' : 'Connecting · Stop sharing')
              : 'Pin off · Share with group'} disabled={savingRoute} onPress={changeMeetupSharing} />
            </>}
          </View>
        )}
        {liveGroup.group && riding && (
          <View style={styles.groupMapControl}>
            <RoundBtn label="Group ride" onPress={manageLiveGroup} />
          </View>
        )}
        {routeNotice && !riding && !navigation && !libraryView && (
          <View style={[styles.friendPinCard, styles.routeNoticeCard]}>
            <FrostedBackdrop tintStyle={styles.friendsTint} />
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>{routeNotice.group_id ? 'Group ride invite' : 'Shared route'}</Text>
              <Text style={styles.rowDetail} numberOfLines={1}>From @{routeNotice.handle}</Text>
            </View>
            <Pill label={routeNotice.group_id ? 'View invite' : 'View route'} primary onPress={() => setPendingRouteNotice(routeNotice.id)} />
            <Pressable accessibilityRole="button" accessibilityLabel="Hide route notification"
              onPress={() => setHiddenRouteNotices((hidden) => [...hidden, routeNotice.id])} style={styles.friendPinAction}>
              <Text style={styles.rowTitle}>×</Text>
            </Pressable>
          </View>
        )}
        {selectedFriendPin && selectedFriendPin.expires > friendClock && (
          <View style={styles.friendPinCard}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>@{selectedFriendPin.handle}</Text>
              <Text style={styles.rowDetail}>Updated {Math.max(0, Math.floor((friendClock - (selectedFriendPin.expires - 20000)) / 1000))} sec ago</Text>
            </View>
            <Pressable accessibilityRole="button" onPress={centreFriend} style={styles.friendPinAction}>
              <Text style={styles.retryText}>Centre map</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Close friend details"
              onPress={() => setSelectedFriendId(null)} style={styles.friendPinAction}>
              <Text style={styles.rowTitle}>×</Text>
            </Pressable>
          </View>
        )}
        {selectedRide && (
          <View style={styles.banner}>
            <Text style={[styles.bannerText, { color: '#ff8ccc' }]}>
              {new Date(selectedRide.date).toLocaleDateString()} · Recorded GPS path
            </Text>
            {selectedRide.unlockCount != null && <Text style={styles.rowDetail}>{rideRoads(selectedRide)??'–'} {selectedRide.junctionVerification?'verified':'new'} road sections{selectedRide.unlocksIncomplete ? ' (partial)' : ''}</Text>}
            <Pressable accessibilityRole="button" style={styles.retryButton} onPress={returnToRideRecap}>
              <Text style={styles.retryText}>Back to recap</Text>
            </Pressable>
          </View>
        )}

        {locatingStartup && !mapFailed && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>Finding your location…</Text>
          </View>
        )}
        {mapFailed && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>Map could not load. Check your connection and try again.</Text>
            <Pressable accessibilityRole="button" style={styles.retryButton} onPress={() => {
              setMapFailed(false);
              setMapAttempt((attempt) => attempt + 1);
            }}>
              <Text style={styles.retryText}>Reload map</Text>
            </Pressable>
          </View>
        )}

        {!riding && !navigation && pendingMatches > 0 && discoveryChoice === true && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>{matchingFailed ? 'Saved discoveries waiting to retry' : 'Matching saved discoveries…'}</Text>
          </View>
        )}
        {recoveryFailed && <View style={styles.banner}>
          <Text style={styles.bannerText}>Couldn’t restore your ride. Recording paused.</Text>
          <Pressable accessibilityRole="button" style={styles.retryButton} onPress={() => retryRecovery(n => n + 1)}>
            <Text style={styles.retryText}>Retry recovery</Text>
          </Pressable>
        </View>}
        {locationFailed && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>GPS unavailable. Check Location Services.</Text>
            <Pressable accessibilityRole="button" style={styles.retryButton} onPress={() => retryGps(n => n+1)}><Text style={styles.retryText}>Retry GPS</Text></Pressable>
          </View>
        )}

        {permission === 'denied' && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>Location is off. Turn it on in Settings to see yourself and unlock roads.</Text>
          </View>
        )}

        {!riding && !navigation && permission === 'granted' && (!GEOAPIFY_TEST_KEY || matchingFailed) && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>
              {GEOAPIFY_TEST_KEY ? 'Road matching is temporarily unavailable.' : 'Road matching is unavailable in this build.'}
            </Text>
          </View>
        )}

        {riding&&matchingFailed&&<Text style={[styles.bannerText,{backgroundColor:ink.canvas}]}>Discovery offline · retrying</Text>}
        {recordingNotice && (riding || recordingNotice === 'Moved to Deleted rides for 24 hours') && (
          <View pointerEvents="none" style={styles.banner}>
            <Reveal key={recordingNotice}><Text accessibilityLiveRegion="polite" style={styles.bannerText}>{recordingNotice}</Text></Reveal>
          </View>
        )}
        {riding && !navigation && showSpeedometerStats && (
          <View style={styles.statsBar}>
            <Stat label="Time" value={fmtTime(stats.seconds)} />
            <Stat label="Distance" value={formatDistance(stats.meters)} />
            <Stat label="Average" value={formatSpeed(averageSpeed(stats))} />
          </View>
        )}

        <View style={{ flex: 1 }} pointerEvents="none" />

        {routePreview && !navigation && (
          <Preview preview={routePreview} mode={directionsMode} busy={savingRoute} compare={compareRoute} measure={measureRoute}
            fit={h=>showOnMap(routePreview.lines,h,true)} close={closePreview}
            avoid={routePreview.loop?routePreview.avoidTolls:avoidDirectionTolls}
            change={(mode,tolls,candidate)=>{if(routePreview.loop){setExplore(true);void generateLoops(false,tolls)}else void updateRoutePreferences(mode,tolls,candidate)}}
            share={!roomRouteTarget&&!continuingGroupRoute?()=>accountId?shareFromPreview():openSocialAccount():null}
            remove={routePreview.id?()=>deleteRoute(routePreview):null}
            edit={!routePreview.loop&&!roomRouteTarget&&!continuingGroupRoute?()=>{setDestination(null);openPlanner(true)}:null}>
            <View style={styles.previewActionRow}>
              {continuingGroupRoute ? (
                <Pill style={styles.previewStartButton} label="Share route" primary disabled={savingRoute}
                  onPress={() => shareFromPreview()} />
              ) : <Pill style={styles.previewStartButton} label={savingRoute ? 'Loading…' : !routePreview.loop && currentPoint.current &&
                (routePreview.waypoints?.[0] ?? routePreview.lines?.[0]?.[0]) &&
                distM(currentPoint.current, routePreview.waypoints?.[0] ?? routePreview.lines[0][0]) > 150
                ? 'Preview from my location' : riding ? 'Start directions' : 'Start Ride'} primary disabled={savingRoute}
                onPress={() => startDirections(routePreview)} />}
              <SaveRouteButton busy={savingRoute && !savedPreview} saved={Boolean(savedPreview)} onPress={saveAddressRoute} />
            </View>
          </Preview>
        )}
        {exploration && !navigation && (
          <DiscoveryPanel regions={regionProgress} region={selectedRegion} status={regionStatus}
            onSelect={selectRegion} onOverview={() => setExploration('overview')} onRetry={openExploration}
            onClose={() => { setExploration(null); setFollow(true); }} />
        )}
        {explore&&local.open&&!navigation&&!routePreview&&!rideEndPrompt&&<Suburbs local={local} close={()=>{cancelLoopSearch();local.close();if(!exploreLoops.length)generateLoops()}} plan={planArea} format={formatDistance} here={currentPoint.current} dist={distM} planning={planningArea} avoid={avoidExploreTolls}/>}
        {explore && !local.open && !navigation && !routePreview && !rideEndPrompt && (
          <Loops coverage={currentPoint.current&&!coveredPoint(currentPoint.current)?coverageMessage('unsupported'):'Road XP and suburb scans cover indexed areas of Australia.'} suburbs={openLocal} modes={loopModes} items={exploreLoops} pick={previewLoop} format={formatDistance} loading={findingLoops}
            message={loopMessage} refresh={generateLoops} avoid={avoidExploreTolls} close={()=>setExplore(false)} regions={openExploration}/>
        )}
        {!riding && !rides.length && firstRideHint && !explore && !exploration && !drawing && !routePreview &&
          !navigation && !pendingRideSave && (
          <View style={styles.firstRideHint}>
            <Text style={styles.firstRideHintText}>Start a ride to unlock roads on your map.</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Dismiss first ride tip" hitSlop={10} onPress={hideFirstRideHint}>
              <Text style={styles.rowTitle}>×</Text>
            </Pressable>
          </View>
        )}
        {!rideEndPrompt && !drawing && !routePreview && !selectedRide && !waitingRoom &&
          (navigating || (!navigation && !explore && !exploration)) &&
          <ZoomPicker mode={zoomMode} select={selectZoom}/>}
        {!explore && !exploration && !rideEndPrompt && !drawing && !routePreview && !navigation && (
          <View style={[styles.mapSearch, !riding && styles.mapSearchWithRide]}>
            <FrostedBackdrop tintStyle={styles.searchGlassTint} />
            <Pressable accessibilityRole="button" accessibilityLabel="Search for a destination"
              style={styles.mapSearchTarget} onPress={() => { setDestination(null); openPlanner(true); }}>
              <View style={{flexDirection:"row",alignItems:"center",gap:10}}><Icon name="search"/><Text style={styles.mapSearchText}>Where to?</Text></View>
            </Pressable>
            {!riding && (
              <Pressable accessibilityRole="button" onPress={pendingRideSave ? retryRideSave : startRide}
                style={({ pressed }) => [styles.mapSearchRide, pressed && { opacity: 0.82 }]}>
                <Text style={styles.pillText}>{pendingRideSave ? 'Retry save' : 'Start Ride'}</Text>
              </Pressable>
            )}
          </View>
        )}
        {riding && !rideEndPrompt && (drawing || (routePreview && !navigation)) && (
          <View style={styles.speedometerStandalone} pointerEvents="none">
            <RideSpeedometer speed={liveSpeed} />
          </View>
        )}
        {riding && navigation && showSpeedometerStats && !rideEndPrompt && !drawing && (
          <View style={[styles.statsBar, styles.speedometerStats]}>
            <Stat label="Time" value={fmtTime(stats.seconds)} />
            <Stat label="Distance" value={formatDistance(stats.meters)} />
            <Stat label="Average" value={formatSpeed(averageSpeed(stats))} />
          </View>
        )}
        {/* Bottom controls */}
        {((riding || drawing || pendingRideSave && (exploration || navigation)) &&
          (!routePreview || navigation || rideEndPrompt)) && (
        <View style={styles.bottomRow} pointerEvents="box-none">
          {riding && !waitingRoom && rideEndPrompt ? (
            <View style={styles.rideEndCard}>
              <View style={[styles.rideEndHeader,{paddingRight:36}]}>
                <Text style={styles.rowTitle}>{rideEndPrompt === 'arrival' ? 'Destination reached' : 'Still riding?'}</Text>
                <Text style={styles.rideEndSpeed}>{liveSpeed == null ? '–' : formatSpeed(liveSpeed)}</Text>
                {sharingControl}
              </View>
              <EndRideActions onEnd={endRide} dismiss={()=>{
                rideStop.current.dismissed = true;
                setRideEndPrompt(null);
              }}/>
            </View>
          ) : drawing ? (
            <>
              <Pill label="Cancel" disabled={savingRoute} onPress={() => { setDrawing(false); setDraft([]); if (roomRouteTarget) returnToRouteRoom(roomRouteTarget); }} />
              <Pill label="Undo" disabled={savingRoute || !draft.length} onPress={() => setDraft((d) => d.slice(0, -1))} />
              <Pill label={savingRoute ? 'Finding route…' : roomRouteTarget ? 'Share route' : 'Show route'} primary
                disabled={savingRoute || draft.length < 2} onPress={roomRouteTarget ? postRoomRoute : previewMapRoute} />
              {riding && sharingControl}
            </>
          ) : riding ? (
            <>
              <View style={styles.speedometerSideLeft}>
                <RoundBtn label="End ride" onPress={()=>setEndOptions(true)} />
              </View>
              <RideSpeedometer speed={liveSpeed} expanded={showSpeedometerStats}
                onToggleStats={() => setShowSpeedometerStats((value) => !value)} />
              <View style={styles.speedometerSideRight} pointerEvents="box-none">
                {sharingControl}
              </View>
            </>
          ) : pendingRideSave ? (
            <Pill label="Retry save" primary onPress={retryRideSave} />
          ) : null}
        </View>
        )}
        {drawing && (
          <Text style={styles.hint}>{roomRouteTarget ? (draft.length < 2 ? 'Tap the meetup, then stops and finish' : 'First pin is the meetup · All '+draft.length+' pins visible to group') : draft.length ? `${draft.length}/12 waypoints` : 'Tap the map to add at least two waypoints'}</Text>
        )}
      </SafeAreaView>
      <Modal transparent visible={interrupted} animationType="fade" onRequestClose={() => {}}>
        <View style={styles.rideOptionsOverlay}>
          <View style={ui.card}>
            <Text style={ui.title}>Interrupted ride</Text>
            <Text style={ui.detail}>{formatDistance(statsRef.current.meters)} recovered. Sharing is off. Keep JOYRYDE open if you resume.</Text>
            <Pill primary label={interruptedGroup ? 'Resume recording · group saved' : 'Resume solo'} onPress={() => restoreRide(true)} />
            <Pill label="Save and finish" onPress={() => restoreRide(false)} />
          </View>
        </View>
      </Modal>
      <Modal visible={riding && endOptions} transparent animationType="fade" onRequestClose={()=>setEndOptions(false)}>
        <View style={{flex:1,justifyContent:'flex-end',backgroundColor:'rgba(0,0,0,0.55)'}}>
          <Pressable accessibilityLabel="Dismiss" style={StyleSheet.absoluteFill} onPress={()=>setEndOptions(false)} />
          <SafeAreaView style={{margin:16}}>
            <View accessibilityViewIsModal style={[styles.rideEndCard,{flex:0,width:'100%'}]}>
              <Text style={[styles.rowTitle,{paddingRight:36}]}>End this ride?</Text>
              <EndRideActions onEnd={endRide} dismiss={()=>setEndOptions(false)}/>
            </View>
          </SafeAreaView>
        </View>
      </Modal>
      <Modal visible={Boolean(stopSearch)} transparent animationType="slide"
        onRequestClose={backStop}>
        <BackSurface onBack={backStop}>
        <KeyboardAvoidingView style={styles.plannerOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View pointerEvents="none" style={styles.plannerScrim} />
          <View style={styles.plannerSheet} accessibilityViewIsModal>
            <FrostedBackdrop />
            <SafeAreaView>
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.libraryList}>
                <View style={ui.header}><BackButton onPress={backStop} disabled={savingRoute} /><Text accessibilityRole="header" style={styles.libraryTitle}>Add a stop</Text></View>
                <PlaceSearch cache={placeSearchCache} near={stopSearch?.near} title="Stop" placeholder="Search for a place or address"
                  recentPlaces={recentPlaces} selected={stopSearch?.place} disabled={savingRoute}
                  onSelect={(place) => {
                    setStopSearch((state) => state && { ...state, place, review: null });
                    rememberPlace(place);
                  }} />
                {stopSearch?.review && (
                  <Text accessibilityLiveRegion="polite" style={styles.rowTitle}>
                    {stopSearch.review.extra == null ? 'Detour time unavailable' : stopSearch.review.extra > 0
                      ? `Adds about ${stopSearch.review.extra} min` : 'No extra time estimated'}
                  </Text>
                )}
                <Pill primary disabled={savingRoute || !stopSearch?.place || !navigating}
                  label={savingRoute ? 'Checking detour…' : stopSearch?.review ? 'Add stop' : 'Check detour'}
                  onPress={stopSearch?.review ? confirmStop : estimateStop} />

              </ScrollView>
            </SafeAreaView>
          </View>
        </KeyboardAvoidingView>
        </BackSurface>
      </Modal>
      <Modal visible={addressPlanner} transparent animationType="slide"
        onDismiss={() => {
          const room = roomAfterPlanner.current;
          roomAfterPlanner.current = null;
          if (room) returnToRouteRoom(room);
        }}
        onShow={() => { if (quickDestinationSearch) destinationSearchInput.current?.focus(); }}
        onRequestClose={backPlanner}>
        <BackSurface onBack={backPlanner}>
        <KeyboardAvoidingView style={styles.plannerOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View pointerEvents="none" style={styles.plannerScrim} />
          <View style={styles.plannerSheet} accessibilityViewIsModal>
            <FrostedBackdrop />
            <SafeAreaView style={styles.plannerSafeArea}>
              <View style={ui.header}><BackButton onPress={backPlanner} disabled={savingRoute || savingShortcut} />
                <Text accessibilityRole="header" style={styles.plannerTitle}>{editingShortcut ? `Set ${editingShortcut}` : quickDestinationSearch ? 'Where to?' : roomRouteTarget ? 'Group route' : 'Plan a route'}</Text>
              </View>
              <ScrollView style={styles.plannerScroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
                contentContainerStyle={styles.plannerList}>
                {quickDestinationSearch && !editingShortcut ? (
                  <>
                    <View style={styles.quickPlaces}>
                      {['Home', 'Work'].map((label) => {
                        const place = quickPlaces[label];
                        return (
                          <Pressable key={label} accessibilityRole="button" disabled={savingRoute || savingShortcut}
                            accessibilityLabel={place ? `Directions to ${label}` : `Set ${label}`}
                            style={({ pressed }) => [styles.quickPlaceShortcut, pressed && styles.savedRoutePressed]}
                            onPress={() => {
                              Keyboard.dismiss();
                              if (place) void previewAddressRoute(place, true, 'direct');
                              else setEditingShortcut(label);
                            }}>
                            <Svg width={20} height={20} viewBox="0 0 24 24" accessible={false}>
                              <Path d={label === 'Home' ? 'M3 10l9-7 9 7v10h-6v-6H9v6H3z' : 'M3 7h18v13H3z M8 7V4h8v3 M3 12h18'}
                                fill="none" stroke={PINK} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
                            </Svg>
                            <Text style={styles.rowTitle}>{place ? label : `Set ${label}`}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <Favourites prefs={prefs} star={star} go={place=>previewAddressRoute(place,true,'direct')}/>
                    <Pill label="Route options"  disabled={savingRoute} onPress={() => {
                      Keyboard.dismiss();
                      setQuickDestinationSearch(false);
                    }} />
                    <PlaceSearch cache={placeSearchCache} star={star} stars={prefs.stars} inputRef={destinationSearchInput} autoFocus near={searchNear}
                      title="Destination" placeholder="Search address or place" selected={null} recentPlaces={recentPlaces}
                      disabled={savingRoute} onSelect={(place) => {
                        rememberPlace(place);
                        Keyboard.dismiss();
                        void previewAddressRoute(place, true);
                      }} />
                  </>
                ) : editingShortcut ? (
                  <>
                    <PlaceSearch cache={placeSearchCache} key={editingShortcut} autoFocus near={searchNear}
                      title="Address" placeholder="Search address or place"
                      selected={null} disabled={savingShortcut} onSelect={saveShortcut} />
                    {quickPlaces[editingShortcut] && <Pill destructive label={`Remove ${editingShortcut}`}
                      disabled={savingShortcut} onPress={() => saveShortcut(null)} />}
                  </>
                ) : (
                  <>
                    {!roomRouteTarget && <View style={styles.quickPlaces}>
                      {['Home', 'Work'].map((label) => {
                        const place = quickPlaces[label];
                        return (
                          <View key={label} style={[styles.plannerField, styles.quickPlace]}>
                            <Pressable accessibilityRole="button" disabled={savingRoute}
                              onPress={() => place ? previewAddressRoute(place, true, 'direct') : setEditingShortcut(label)}>
                              <Text style={styles.rowTitle}>{place ? label : `Set ${label}`}</Text>
                              {place && <Text numberOfLines={1} style={styles.rowDetail}>{place.label}</Text>}
                            </Pressable>
                            {place && <Pressable accessibilityRole="button" accessibilityLabel={`Change ${label}`}
                              disabled={savingRoute} onPress={() => setEditingShortcut(label)} style={styles.retryButton}>
                              <Text style={styles.retryText}>Change</Text>
                            </Pressable>}
                          </View>
                        );
                      })}
                    </View>}
                <PlaceSearch cache={placeSearchCache} key={originReset} near={searchNear} title={roomRouteTarget ? 'Group meetup' : 'From'} placeholder={roomRouteTarget && social.reason==='zone' ? 'Search for a public meeting spot' : 'Current location'} selected={origin}
                  onSelect={(place) => { setOrigin(place); setOriginNeedsSelection(false); }}
                  onEdit={(value) => setOriginNeedsSelection(Boolean(value.trim()))} disabled={savingRoute} />
                {(origin || originNeedsSelection) && <Pill label="Use current location" disabled={savingRoute} onPress={() => { setOrigin(null); setOriginNeedsSelection(false); setOriginReset((value) => value + 1); }} />}
                {roomRouteTarget && <>
                  {groupStops.map((stop,i) => <View key={stop.id}>
                    <PlaceSearch cache={placeSearchCache} near={groupStops[i-1]?.place?.point ?? origin?.point ?? searchNear}
                      title={'Stop '+(i+1)} placeholder="Search address or place" autoFocus selected={stop.place}
                      disabled={savingRoute} onSelect={place=>setGroupStops(rows=>rows.map(row=>row.id===stop.id?{...row,place}:row))} />
                    <Pressable accessibilityRole="button" accessibilityLabel={'Remove stop '+(i+1)} disabled={savingRoute}
                      style={{minHeight:44,justifyContent:'center',alignSelf:'flex-end'}} onPress={()=>setGroupStops(rows=>rows.filter(row=>row.id!==stop.id))}>
                      <Text style={{color:ink.primary}}>Remove stop</Text>
                    </Pressable>
                  </View>)}
                  {groupStops.length < 10 && <Pill label="+ Add stop" disabled={savingRoute} onPress={()=>{
                    const id = ++nextStop.current;
                    setGroupStops(rows=>[...rows,{id,place:null}]);
                  }}/>}
                </>}
                <PlaceSearch cache={placeSearchCache} near={groupStops.at(-1)?.place?.point ?? origin?.point ?? searchNear} title="To" placeholder="Search address or place" selected={destination}
                  recentPlaces={roomRouteTarget ? undefined : recentPlaces} onSelect={(place) => { setDestination(place); if(place) rememberPlace(place); }} disabled={savingRoute} />
                {roomRouteTarget ? <>
                  <View style={styles.lobbyHeader}>
                    <Text style={styles.rowTitle}>Avoid tolls</Text>
                    <Switch accessibilityLabel="Avoid tolls" value={avoidDirectionTolls} disabled={savingRoute} onValueChange={setAvoidDirectionTolls} />
                  </View>
                  <OptionalDeparture value={groupDeparture} onChange={setGroupDeparture} disabled={savingRoute} />
                  <Text style={styles.rowDetail}>{origin?.point ? 'Your group sees the meetup, stops and finish.'
                    : social.reason==='zone' ? 'You’re in a privacy zone. Search for a public meetup.'
                    : 'Your group sees your current spot as the meetup, plus stops and finish.'}</Text>
                  <Pill primary label={findingGroupGps ? 'Finding location…' : savingRoute ? 'Sharing…' : 'Share route'}
                    disabled={savingRoute || !destination || originNeedsSelection || groupStops.some(stop=>!stop.place) || Boolean(social.blocked && !origin?.point && social.reason==='zone')}
                    onPress={postRoomRoute}/>
                </> : <Pill label={savingRoute ? "Finding roads…" : "Show route"} primary
                  disabled={!destination || originNeedsSelection || savingRoute} onPress={() => previewAddressRoute()} />}
                <Pill label="Pick points on map" disabled={savingRoute} onPress={() => {
                  if (roomRouteTarget) {
                    if (originNeedsSelection || groupStops.some(stop=>!stop.place)) return Alert.alert('Select a place for each stop first.');
                    const start=origin?.point ?? (destination || groupStops.length ? chooseCurrentMeetup(true)?.point : null);
                    if (!start && (destination || groupStops.length)) return Alert.alert('Choose a meetup first', 'Select a public meetup before adding more pins.');
                    setDraft([start,...groupStops.map(s=>s.place?.point),destination?.point].filter(Boolean));
                  }
                  setAddressPlanner(false);
                  setRoutePreview(null);
                  setDrawing(true);
                  setFollow(false);
                }} />
                  </>
                )}
              </ScrollView>
            </SafeAreaView>
          </View>
        </KeyboardAvoidingView>
        </BackSurface>
      </Modal>
      <Modal visible={libraryView !== null} transparent animationType="fade" onRequestClose={backLibrary}
        onDismiss={() => {
          const planner = plannerAfterLibrary.current;
          if (!planner) return;
          plannerAfterLibrary.current = null;
          openPlanner(planner.searchFirst ?? true, planner.group);
        }}>
        <BackSurface onBack={backLibrary}>
        {libraryView === 'menu' ? (
          <SideMenu profile={profile} rank={rank} signedIn={Boolean(accountId)}
            avatar={<ProfileAvatar profile={profile} small />} counts={drawerCounts} rooms={activity}
            request={requestSocial} open={openMenuItem} close={()=>setLibraryView(null)} />
        ) : (
        <SafeAreaView style={libraryView === 'friends' ? styles.friendsScreen : ['routes', 'chooseGroupRoute', 'shareRoute', 'groupRide'].includes(libraryView) ? styles.friendsRoot : styles.root}>
          {['routes', 'chooseGroupRoute', 'shareRoute', 'groupRide'].includes(libraryView) && <FrostedBackdrop tintStyle={styles.friendsTint} />}
          {libraryView !== 'friends' && <View style={styles.libraryHeader}>
            <BackButton onPress={backLibrary} />
            <Text accessibilityRole="header" style={styles.libraryTitle}>{libraryView === 'deleted' ? 'Deleted rides' : libraryView === 'groupRide' ? 'Group ride' : libraryView === 'shareRoute' ? 'Share route' : libraryView === 'chooseGroupRoute' ? 'Choose a route' : shareRide ? 'Share ride' : recapRide ? 'Ride recap' : libraryView === 'privacy' ? 'Privacy' : libraryView === 'settings' ? 'Settings' : (libraryView === 'ranks' || libraryView === 'profileRanks') ? 'Ride ranks' : libraryView === 'profileEdit' ? 'Edit profile' : accountId && libraryView === 'profile' ? 'Profile' : libraryView === 'routes' ? 'Routes' : 'Ride history'}</Text>

          </View>}
          {libraryView === 'routes' && accountId && <View accessibilityRole="tablist" style={styles.routeTabs}>
            <PreviewToggle label="Saved routes" active={routesTab === 'saved'} role="tab" onPress={() => setRoutesTab('saved')} />
            <PreviewToggle label={sharedCount ? `Shared with me · ${sharedCount}` : 'Shared with me'}
              active={routesTab === 'shared'} role="tab" onPress={() => setRoutesTab('shared')} />
          </View>}
          {libraryView === 'groupRide' && groupRide ? (
            <GroupRidePlan backRef={nestedBack} plan={groupRide} findingGps={findingGroupGps}
              cancelGps={() => groupGpsRequest.current?.abort()} requestSocial={async (action, args) => {
                if (action === 'groupRide:edit') checkPlan(null, args.meetup);
                return requestSocial(action, args);
              }}
              placeSearchCache={placeSearchCache} near={searchNear} onCurrentMeetup={chooseCurrentMeetup}
              onUpdate={setGroupRide} onOpenRoute={openSharedRoute} onMeetup={plan => withGroupGps(cancelled => navigateToMeetup(plan, null, cancelled))}
              onJoin={joinLiveGroup} onManageLive={manageLiveGroup} isLive={liveGroup.group?.id === groupRide.group_id}
              onCancelled={() => { setGroupRide(null); openGroups(); }} />
          ) : libraryView === 'shareRoute' || (libraryView === 'routes' && routesTab === 'shared' && accountId) ? (
            <SharedRoutesPanel key={libraryView} route={libraryView === 'shareRoute' ? routeToShare : null}
              requestSocial={requestSocial} onOpen={openRouteNotice} onRefreshNotices={refreshRouteNotices} />
          ) : shareRide ? (
            <RideShare backRef={nestedBack} zones={zones} ride={rides.find((ride) => rideKey(ride) === rideKey(shareRide)) ?? shareRide}
              onPhoto={(uri) => rememberRidePhoto(shareRide, uri)} />
          ) : libraryView === 'friends' ? (
            <FriendsPanel accountId={accountId} onDirectCount={setDirectCount} backRef={nestedBack} key={friendsInitialRoom?.key ?? friendsInitialRoom?.id ?? friendsInitialTab} initialTab={friendsInitialTab} initialRoom={friendsInitialRoom} onRoomPlan={planRoomRoute}
              roomRideTools={{
                pinEnabled: revision => pinChoices[accountId + '/' + revision] ?? true,
                setPinEnabled: rememberPinChoice,
                openInvite: openRouteNotice,
                openHosted: openHostedRide,
                inRide: Boolean(roomRide || roomMeetup || liveGroup.group || navigating || finishingRideRef.current),
                onMap: roomSync.visible && roomRide?.id,
                prepareRoute: async (source, meetup) => {
                  checkPlan(null, meetup);
                  const plan = await prepareGroupRoute(source, meetup);
                  checkPlan(plan, meetup);
                  return plan;
                },
                defaultMeetup: () => chooseCurrentMeetup(true),
                renderPlanFields: ({ departure, setDeparture, meetup, setMeetup, busy, source }) => <>
                  <MeetupPicker value={meetup} onChange={setMeetup} onCurrentMeetup={chooseCurrentMeetup}
                    near={searchNear} cache={placeSearchCache} busy={busy} />
                  {meetup && publicStops(source,meetup).map(([lon,lat],i,all)=>
                    <Text key={i} style={styles.rowDetail}>{i===all.length-1?'Finish':'Stop '+(i+1)} · {lat.toFixed(5)}, {lon.toFixed(5)}</Text>)}
                  <OptionalDeparture value={departure} onChange={setDeparture} disabled={busy} />
                </>,
                renderMap: (point, pins, route, onHide) => <RoomViewingMap onHide={onHide} point={point} pins={pins} route={route} mapStyle={basemapStyle} />,
                withGps: withGroupGps, findingGps: findingGroupGps,
                catchUp: catchUpToRoomRider,
              }} roomRoutes={routes.map(sharedRoutePayload).filter(Boolean)} onRoomStart={openRoomRide} onBack={closeLibrary} requestSocial={requestSocial} onFriendRows={updateFriendCounts} requestHandle={requestHandle}
              friendQuest={rank.list.slice(32,35).find(([, , n,goal])=>n<goal)}
              onSupport={supportEmail ? openSupport : undefined}
              getRiderRank={(card) => {
                if (Number.isInteger(card.xp) && card.xp >= 0) return rideRank(card.xp);
                const tier = ROAD_RANKS[card.rank_level - 1];
                return tier ? { ...tier, level: card.rank_level } : null;
              }}
              renderRankBadge={(rank) => <RankBadge rank={rank} compact />} />
          ) : libraryView === 'ranks' ? (
            <RankLadder rank={rank} />
          ) : accountId && ['profile','profileEdit','profileRanks'].includes(libraryView) ? (
            <>
              {libraryView === 'profile' && <RiderDashboard initialTab={profileTab} onTab={setProfileTab} request={accountId?requestSocial:null} shelf={shelf} owner={trailKey} profile={profile} rank={rank}
                rides={rides} routes={routes} historyStatus={historyStatus} retryHistory={() => { setHistoryStatus('loading'); retryHistory(n => n+1); }}
                avatar={<ProfileAvatar profile={profile} small />} badge={<RankBadge rank={rank} compact />}
                onEdit={() => setLibraryView('profileEdit')} onRanks={() => { setRankReturn('profile'); setLibraryView('profileRanks'); }}
                onRoute={openFavourite} formatSpeed={formatSpeed} zones={zones} backRef={nestedBack} />}
              {(libraryView === 'profileEdit' || (libraryView === 'profileRanks' && rankReturn === 'profileEdit')) &&
                <View style={{ flex: 1, display: libraryView === 'profileEdit' ? 'flex' : 'none' }}>
                  <RiderProfile key={accountId} profile={profile} rank={rank} roads={rankRoads} onSave={saveProfile}
                    onSaved={() => setLibraryView('profile')} requestHandle={requestHandle} requestSocial={requestSocial}
                    onOpenRank={() => { setRankReturn('profileEdit'); setLibraryView('profileRanks'); }} />
                </View>}
              {libraryView === 'profileRanks' && <RankLadder rank={rank} />}
            </>
          ) : recapRide ? (
            <RideRecap verification={junctionRollout.current} coverageTick={coverageTick} verifying={discoveryChoice===true} returnGroup={accountId && lastRoom.current && lastRoom.current.owner===trailKey && lastRoom.current.startedAt===recapRide.startedAt ?
              ()=>{setRecapRide(null);returnToRouteRoom({id:lastRoom.current.id,name:lastRoom.current.name,openRide:true})}:null} next={openLocal} areas={prefs.areas} legacy={shelf.data?.legacy} replan={replan} pin={pinRide} bikes={shelf.data?.bikes||[]} assign={async(ride,b)=>{try{await updateRides(all=>all.map(r=>rideKey(r)===rideKey(ride)?{...r,bike:b?.name||b?.model,bikeId:b?.id}:r))}catch{Alert.alert('Could not save motorcycle')}}} zones={zones} rides={rides} owner={trailKey} backRef={nestedBack} requestSocial={accountId ? requestSocial : null} previewStyle={mapStyles?.dark?.simplified ?? MAP_STYLES.dark} mapStyle={basemapStyle} ride={rides.find((ride) => rideKey(ride) === rideKey(recapRide)) ?? recapRide} onReplay={() => openRide(recapRide)} onShare={() => setShareRide(rides.find(r=>rideKey(r)===rideKey(recapRide))??recapRide)} onDelete={() => deleteRide(recapRide)} onRename={renameRide} rank={rank} />
          ) : libraryView === 'deleted' ? (
            <DeletedRideList rides={deletedRides} onRestore={restoreDeleted} />
          ) : libraryView === 'rides' && historyStatus !== 'ready' ? (
            <StateCard title={historyStatus === 'error' ? 'Couldn’t read history' : 'Loading rides…'}
              loading={historyStatus === 'loading'} retry={historyStatus === 'error' ? () => { setHistoryStatus('loading'); retryHistory(n => n+1); } : null} />
          ) : libraryView === 'rides' ? (
            <RideHistory onDeleted={()=>setLibraryView('deleted')} deletedCount={deletedRides.length} filter={historyFilter} updateFilter={v=>{rideHistoryOffset.current=0;setHistoryFilter(v)}} rides={rides} selectedRide={rideMenu} onOpen={setRecapRide} onMenu={setRideMenu}
              scrollOffset={rideHistoryOffset} mapStyle={basemapStyle} />
          ) : (
          <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={styles.libraryList}>
            {libraryView === 'settings' ? (
              <>
                <Extras prefs={prefs} save={savePrefs} riding={riding}/>
                <Pressable accessibilityRole="switch" accessibilityState={{ checked: !lightMap, disabled: !mapTheme || savingMapTheme }}
                  disabled={!mapTheme || savingMapTheme} style={styles.libraryRow} onPress={toggleDarkMap}>
                  <Text style={styles.rowTitle}>Dark map · {lightMap ? 'Off' : 'On'}</Text>
                  <Text style={styles.rowDetail}>OLED black with low-glare roads.</Text>
                </Pressable>
                <Pressable accessibilityRole="switch" accessibilityState={{ checked: simplifiedMap === true }}
                  disabled={simplifiedMap === null} style={styles.libraryRow} onPress={toggleSimplifiedMap}>
                  <Text style={styles.rowTitle}>Simplified map · {simplifiedMap ? 'On' : 'Off'}</Text>
                  <Text style={styles.rowDetail}>Keep streets and road names. Hide car park lanes, paths and building outlines.</Text>
                </Pressable>
                <Pressable accessibilityRole="switch" accessibilityLabel="Show discovered roads"
                  accessibilityState={{ checked: showDiscoveredRoads !== false, disabled: showDiscoveredRoads === null }}
                  disabled={showDiscoveredRoads === null} style={styles.libraryRow} onPress={toggleDiscoveredRoads}>
                  <Text style={styles.rowTitle}>Show discovered roads · {showDiscoveredRoads === false ? 'Off' : 'On'}</Text>
                  <Text style={styles.rowDetail}>New roads still unlock when the overlay is hidden.</Text>
                </Pressable>
                {!themedStyle && (
                  simplifiedStyleFailed
                    ? <Pill label="Retry loading map style" onPress={() => setStyleAttempt((value) => value + 1)} />
                    : <Text style={styles.rowDetail}>Loading map style…</Text>
                )}
                {accountId && friends.skipPrompt && <Pressable accessibilityRole="button"
                  style={styles.libraryRow} onPress={friends.restorePrompt}>
                  <Text style={styles.rowTitle}>Ask before sharing again</Text>
                  <Text style={styles.rowDetail}>Restore the confirmation when you turn off Ghost Mode for friends.</Text>
                </Pressable>}
                {accountId && <Pressable accessibilityRole="switch" accessibilityLabel="Rider encounters"
                  accessibilityState={{ checked: encountersChoice === true, disabled: encountersChoice === undefined }}
                  disabled={encountersChoice === undefined} style={styles.libraryRow}
                  onPress={() => { void saveEncounterPreference(encountersChoice !== true); }}>
                  <Text style={styles.rowTitle}>Rider encounters · {encountersChoice === true ? 'On' : 'Off'}</Text>
                  <Text style={styles.rowDetail}>Appear in nearby riders’ recaps while sharing your location.</Text>
                </Pressable>}
                <Pill label="Privacy & zones" onPress={() => { privacyReturn.current='settings'; setLibraryView('privacy'); }} />
                {!!supportEmail && <Pill label="Contact support" onPress={openSupport} />}
              </>
            ) : libraryView === 'privacy' ? (<>
              <PrivacyLink />
              <ZoneEditor privacy={privacy} shortcuts={quickPlaces} near={searchNear} cache={placeSearchCache}
                Search={PlaceSearch} Button={Pill} backRef={nestedBack} />
              <View style={styles.libraryRow}>
                <Text style={styles.rowTitle}>Road discovery</Text>
                <Text style={styles.rowDetail}>When enabled, only GPS points collected during recorded rides are sent to Geoapify for road matching. Unmatched points may be stored on this device for retry. Turning discovery off pauses those retries. JOYRYDE keeps discovered roads separate for each account and for guests on this device. Ride history is stored on this device. Signed-in accounts sync earned badge IDs with Supabase. If you back up your unlocked roads in Account, your road shapes and IDs are also stored in Supabase for restore.</Text>
                {junctionTilesEnabled && <Text style={styles.rowDetail}>Suburb scans send a coarse search area to the ABS ArcGIS service. Road discovery also downloads public OpenStreetMap road tiles for areas covered by your saved trails. These requests include the tile area. Matching against those downloaded tiles happens on this device.</Text>}
                <Text style={styles.rowDetail}>Destination searches and directions also use Geoapify to look up places and calculate routes when you request them.</Text>
                <Text style={styles.rowDetail}>If you share a ride, JOYRYDE sends your current location to Supabase so accepted friends can see your live pin. Ghost Mode stops friend sharing. Group ride sharing has a separate switch.</Text>
                <Text style={styles.rowDetail}>If you allow rider encounters and turn Ghost Mode off, JOYRYDE sends recent GPS fixes to Supabase to check for nearby riders who also opted in. A match saves rider IDs against each ride. Other riders see your username in their recap without an encounter pin or your route.</Text>
                <Text style={styles.rowDetail}>Privacy zones override location sharing. In Groups, members can see your ride status. Group members see your approximate ETA. Only riders who join this ride can see your live pin. With sharing on, your pin appears within 500 m of the meetup and during the ride or catch-up, even in Ghost Mode. You can turn it off before starting. With background location permission, your group pin can keep updating while the screen is locked or another app is open. Leaving the ride or ending navigation stops updates. Recovery starts with sharing off. Separate friend sharing still follows your friend settings.</Text>
                <Text style={styles.rowDetail}>Direct messages and photos are stored in Supabase. Only current friends can access the conversation. Reported messages may be reviewed by moderators. When you send a planned route, its starting point, destination and path are stored in Supabase so invited friends can open it. Group rooms store member lists, chat and the shared route. Share live location starts on for new group plans. Check it before starting. Turning it off hides your pin but members can still see ride status and an approximate ETA. If you enable notifications, Expo receives a device push token, alert and relevant account or group identifiers. Shared-route alerts also include a route reference so JOYRYDE can open it.</Text>
                {GEOAPIFY_TEST_KEY && (
                  <Pill label={discoveryChoice ? 'Turn off road discovery' : 'Allow road discovery'}
                    disabled={discoveryChoice === undefined}
                    onPress={() => discoveryChoice ? saveDiscoveryChoice(false) : askDiscoveryPermission()} />
                )}
              </View>
            </>) : libraryView === 'routes' || libraryView === 'chooseGroupRoute' ? (
              <>
              <Pill label="Plan a new route" primary onPress={planNewRoute} />
              {routes.length ? routes.map((route) => {
                const [address, ...locality] = route.name.split(',').map((part) => part.trim());
                const choosing = libraryView === 'chooseGroupRoute';
                const showRoute = () => {
                  if (choosing) {
                    composeRoute(route, 'chooseGroupRoute');
                    return;
                  }
                  const lines = route.lines ?? [route.line];
                  setSelectedRide(null);
                  setNavigation(null);
                  setExplore(false);
                  setDirectionsMode(route.mode??"direct");setAvoidDirectionTolls(route.avoidTolls??preferredToll);
                  setRoutePreview({ ...route, lines });
                  showOnMap(lines);
                };
                return (
                  <View key={route.id} style={styles.savedRouteCard}>
                  <Pressable accessibilityRole="button" accessibilityLabel={route.name}
                    accessibilityHint={choosing ? 'Use this route for the group ride.' : 'Opens the route on the map. Press and hold for delete.'}
                    accessibilityActions={choosing ? undefined : [{ name: 'delete', label: 'Delete saved route' }]}
                    onAccessibilityAction={(event) => { if (!choosing && event.nativeEvent.actionName === 'delete') deleteRoute(route); }}
                    disabled={savingRoute} onPress={showRoute} onLongPress={choosing ? undefined : () => deleteRoute(route)}
                    style={({ pressed }) => [{flex:1, minHeight:48, flexDirection:'row', alignItems:'center'}, pressed && styles.savedRoutePressed]}>
                    <View style={styles.savedRouteLabels}>
                      <Text style={styles.savedRouteAddress}>{address || route.name}</Text>
                      {locality.length > 0 && <Text style={styles.rowDetail}>{locality.join(', ')}</Text>}
                    </View>
                    {(choosing || !accountId) && <Text style={styles.savedRouteChevron} accessible={false}>›</Text>}
                  </Pressable>
                  {!choosing && accountId && <Star shelf={shelf} route={route} />}
                  </View>
                );
              }) : <StateCard title="No saved routes" detail="Choose a destination on the map, then tap the save icon in your route preview." />}
              </>
            ) : null}
          </ScrollView>
          )}
          {rideMenu && (
            <View style={styles.rideOptionsOverlay} accessibilityViewIsModal>
              <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button"
                accessibilityLabel="Close ride options" onPress={() => setRideMenu(null)} />
              <View style={styles.rideOptionsCard}>
                <Text accessibilityRole="header" style={styles.libraryTitle} numberOfLines={2}>{rideTitle(rideMenu)}</Text>
                <Pill label={rideMenu.pinned ? 'Unpin ride' : 'Pin ride'} onPress={() => pinRide(rideMenu)} />
                <Pill label="Share ride" onPress={() => { setShareRide(rideMenu); setRideMenu(null); }} />
                <Pill destructive label="Delete ride" onPress={() => { setRideMenu(null); deleteRide(rideMenu); }} />
                <Pill label="Cancel" onPress={() => setRideMenu(null)} />
              </View>
            </View>
          )}
        </SafeAreaView>
        )}
        </BackSurface>
      </Modal>
      </BackSurface>
    </View>
  );
}

function searchName(text) {
  return text.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');
}

function placeResultDetails(place, businessName, label) {
  const locality = place.suburb || place.district || place.city || place.town || place.village;
  const street = place.street && [place.housenumber, place.street].filter(Boolean).join(' ');
  const [firstLine, ...otherLines] = label.split(',').map((part) => part.trim());
  const name = businessName?.replace(/^Goodlife\s+Health\s+Clubs?\b/i, 'Goodlife');
  const baseTitle = name || street || place.address_line1 || firstLine || label;
  const hasLocality = locality && searchName(baseTitle).endsWith(searchName(locality));
  const title = name && locality && !hasLocality
    ? /^Goodlife$/i.test(name) ? `Goodlife ${locality}` : `${name} · ${locality}`
    : baseTitle;
  const showLocality = !name && locality && !hasLocality;
  const address = businessName && street ? street
    : otherLines.length ? otherLines.join(', ') : place.address_line2;
  return {
    title,
    locality: showLocality ? locality : null,
    suburbName: locality || null,
    address: address && searchName(address) !== searchName(title) ? address : null,
  };
}

async function searchPlaces(query, near, signal, onResults) {
  const name = searchName(query);
  const chain = ['mcdonald', 'mcdonalds', 'maccas'].includes(name) ? "McDonald's"
    : name === 'kfc' || name === 'kentuckyfriedchicken' ? 'KFC' : null;
  const lookup = chain ?? query.replace(/’/g, "'");
  const shoppingCentre = /^westfield\b/i.test(query);
  const streetAddress = /^\d+[a-z]?\s/i.test(query);
  const canSearchLocality = !chain && !shoppingCentre && !streetAddress && name.length >= 3;
  const isChainName = (value) => {
    const normalized = searchName(value);
    return chain === 'KFC'
      ? normalized === 'kentuckyfriedchicken' || /^kfc(?:\b|$)/i.test(value.trim())
      : normalized === 'mcdonalds' || /^mcdonald['’]s\b/i.test(value.trim());
  };
  const bias = near ? `&bias=${encodeURIComponent(`proximity:${near.join(',')}`)}` : '';
  const key = encodeURIComponent(GEOAPIFY_TEST_KEY);
  const fetchPlaces = async (filter = '', endpoint = 'autocomplete') => {
    const params = `text=${encodeURIComponent(lookup)}&format=json&limit=8${bias}&apiKey=${key}`;
    const response = await fetch(`https://api.geoapify.com/v1/geocode/${endpoint}?${params}${filter}`, { signal });
    if (!response.ok) throw Object.assign(new Error('Place search failed'), { status: response.status });
    const result = await response.json();
    return (result.results ?? []).flatMap((place) => {
      const { formatted, lon, lat, name: placeName, result_type } = place;
      if (!formatted || !Number.isFinite(lon) || !Number.isFinite(lat)) return [];
      const namedBusiness = result_type === 'amenity' ? placeName : null;
      const locality = ['suburb', 'district', 'city', 'town', 'village', 'hamlet'].includes(result_type)
        ? placeName || place.address_line1 || formatted.split(',')[0].trim() : null;
      if (chain && (!namedBusiness || !isChainName(placeName))) return [];
      return [{ label: formatted, point: [lon, lat], businessName: namedBusiness || null,
        localityMatch: locality, placeId: place.place_id,
        ...placeResultDetails(place, namedBusiness, formatted) }];
    });
  };

  const fetchBusinesses = async (categories, filter, proximity, businessQuery) => {
    const business = businessQuery ? `&name=${encodeURIComponent(businessQuery)}` : '';
    const response = await fetch(`https://api.geoapify.com/v2/places?categories=${categories}&limit=8${business}${proximity}${filter}&apiKey=${key}`, { signal });
    if (!response.ok) throw Object.assign(new Error('Business search failed'), { status: response.status });
    const data = await response.json();
    return (data.features ?? []).flatMap(({ properties, geometry }) => {
      const point = geometry?.coordinates;
      if (!properties?.name || !Array.isArray(point) ||
          !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return [];
      if (chain && !isChainName(properties.name)) return [];
      const address = properties.address_line2 || properties.formatted;
      const label = address && !address.startsWith(properties.name)
        ? `${properties.name}, ${address}` : address || properties.name;
      return [{ label, point, businessName: properties.name, categories: properties.categories ?? [],
        ...placeResultDetails(properties, properties.name, label) }];
    });
  };

  const withSuburbSuggestions = async (places) => {
    if (!canSearchLocality || signal?.aborted) return places;
    const matches = (place) => place.localityMatch && searchName(place.localityMatch) === name;
    const suburb = places.find(matches);
    if (!suburb || signal?.aborted) return places;
    const centre = { ...suburb, title: suburb.localityMatch, locality: null, suburbName: suburb.localityMatch,
      placeHint: 'Suburb centre' };
    const remaining = places.filter((place) => !matches(place) && place.label !== centre.label);
    const initial = [centre, ...remaining].slice(0, 8);
    onResults?.(initial);
    const filter = suburb.placeId ? `place:${suburb.placeId}` : `circle:${suburb.point.join(',')},2500`;
    const nearby = await fetchBusinesses('commercial.shopping_mall,tourism.sights,entertainment.museum',
      `&filter=${encodeURIComponent(filter)}`, `&bias=${encodeURIComponent(`proximity:${suburb.point.join(',')}`)}`).catch(() => []);
    if (signal?.aborted) return [];
    const isMall = (place) => place.categories.includes('commercial.shopping_mall');
    const seen = new Set();
    const landmarks = nearby.filter((place) => suburb.placeId || searchName(place.suburbName ?? '') === name)
      .sort((a, b) => Number(isMall(b)) - Number(isMall(a)) || distM(suburb.point, a.point) - distM(suburb.point, b.point))
      .filter((place) => {
        const id = searchName(place.businessName);
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      }).slice(0, 2);
    return [centre, ...landmarks, ...remaining.filter((place) =>
      !landmarks.some((landmark) => searchName(landmark.businessName) === searchName(place.businessName ?? '') &&
        distM(landmark.point, place.point) < 150))].slice(0, 8);
  };

  const rank = ({ localityMatch, businessName, label }) => {
    if (localityMatch && searchName(localityMatch) === name) return 3;
    const normalized = searchName(businessName ?? label);
    if (normalized === name || (chain && businessName && isChainName(businessName))) return 3;
    if (normalized.startsWith(name) && (businessName || streetAddress)) return 2;
    return 0;
  };
  const rankResults = (places) => {
    const seen = new Set();
    return [...places].sort((a, b) =>
      rank(b) - rank(a) || (near ? distM(near, a.point) - distM(near, b.point) : 0))
      .filter(({ label, point, businessName, placeId }) => {
        const location = `${point[0].toFixed(4)},${point[1].toFixed(4)}:${searchName(businessName ?? label)}`;
        if (seen.has(location) || (placeId && seen.has(placeId))) return false;
        seen.add(location);
        if (placeId) seen.add(placeId);
        return true;
      }).slice(0, 8);
  };

  const lookupArea = async (filter, includeBusinesses, previous = []) => {
    const requests = [fetchPlaces(filter)];
    if (includeBusinesses && !streetAddress && name.length >= 3) {
      const categories = shoppingCentre ? 'commercial.shopping_mall'
        : chain ? 'catering' : 'catering,commercial,sport.fitness';
      requests.push(fetchBusinesses(categories, filter, bias, lookup));
    }
    const places = [];
    const responses = await Promise.allSettled(requests.map(async (request) => {
      places.push(...await request);
      if (!signal?.aborted && places.length) onResults?.(rankResults([...previous, ...places]));
    }));
    if (signal?.aborted) return [];
    if (canSearchLocality && !places.some((place) => rank(place) >= 2)) {
      const exact = await fetchPlaces(filter, 'search').catch(() => []);
      places.push(...exact);
    }
    if (!places.length && responses.every(({ status }) => status === 'rejected')) {
      throw responses.find(({ reason }) => reason?.status === 429)?.reason ?? responses[0].reason;
    }
    return places;
  };

  if (!near) return withSuburbSuggestions(rankResults(await lookupArea('', false)));
  const filter = `&filter=${encodeURIComponent(`circle:${near.join(',')},50000`)}`;
  let localError;
  const local = await lookupArea(filter, true).catch((error) => {
    localError = error;
    return [];
  });
  if (signal?.aborted) return [];
  if (local.some((place) => rank(place) >= 2)) return withSuburbSuggestions(rankResults(local));

  const expanded = await lookupArea('', false, local).catch((error) => {
    if (local.length) return [];
    throw localError?.status === 429 ? localError : error;
  });
  return signal?.aborted ? [] : withSuburbSuggestions(rankResults([...local, ...expanded]));
}

function RouteEstimateMarker({ preview }) {
  const { lines, seconds } = preview;
  const coordinate = useMemo(() => {
    if (!lines?.length) return null;
    const offsets = routeOffsets(lines);
    const total = offsets.at(-1)?.at(-1);
    return total > 0 ? remainingRouteLines(lines, offsets, total / 2)[0]?.[0] : null;
  }, [lines]);
  if (!coordinate || !Number.isFinite(seconds) || seconds <= 0) return null;
  const minutes = Math.max(1, Math.round(seconds / 60));
  const duration = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  const eta = new Date(Date.now() + seconds * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return (
    <MapLibreGL.MarkerView coordinate={coordinate} anchor={{ x: 0.5, y: 1 }}>
      <View style={styles.routeEstimateBadge} accessible accessibilityLabel={`About ${duration}. Arrive at ${eta}`}>
        <Text style={styles.routeEstimateDuration}>~{duration}</Text>
        <Text style={styles.routeEstimateTime}>{eta} ETA</Text>
      </View>
    </MapLibreGL.MarkerView>
  );
}

function DiscoveryPanel({ regions, region, status, onSelect, onOverview, onRetry, onClose }) {
  const { height } = useWindowDimensions();
  const [query, setQuery] = useState('');
  const [showList, setShowList] = useState(false);
  const results = useMemo(() => {
    const term = query.trim().toLowerCase();
    return regions.filter(({ name }) => name.toLowerCase().includes(term))
      .sort((first, second) => second.unlocked - first.unlocked || first.name.localeCompare(second.name));
  }, [regions, query]);

  return (
    <View style={styles.discoveryPanel}>
      <FrostedBackdrop />
      <View style={styles.discoveryHeader}>
        <View style={styles.discoveryHeading}>
          <Text accessibilityRole="header" style={styles.discoveryTitle}>{region?.name ?? 'Discovery'}</Text>
          {!region && regions.length > 0 && <Text style={styles.rowDetail}>{regions.length} regions across Australia</Text>}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Close Discovery" style={styles.discoveryClose} onPress={onClose}>
          <Text style={styles.discoveryCloseText}>×</Text>
        </Pressable>
      </View>
      {region ? (
        <>
          <View style={styles.discoveryProgressHeader}>
            <Text style={styles.discoveryPercent}>{region.percent}%</Text>
            <Text style={styles.rowDetail}>{region.unlocked.toLocaleString()} of {region.roads.length.toLocaleString()} sections unlocked · {(region.roads.length-region.unlocked).toLocaleString()} left</Text>
          </View>
          <DiscoveryProgress percent={region.percent} />
          <Pressable accessibilityRole="button" style={styles.discoveryLink} onPress={() => { setShowList(false); onOverview(); }}>
            <Text style={styles.discoveryLinkText}>‹ All regions</Text>
          </Pressable>
        </>
      ) : status === 'loading' ? (
        <Text accessibilityLiveRegion="polite" style={styles.rowDetail}>Loading regions…</Text>
      ) : status === 'error' ? (
        <>
          <Text accessibilityLiveRegion="polite" style={styles.rowDetail}>Regions couldn’t load.</Text>
          <Pressable accessibilityRole="button" style={styles.discoveryLink} onPress={onRetry}>
            <Text style={styles.discoveryLinkText}>Try again</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: showList }}
            style={styles.discoveryLink} onPress={() => { if (showList) Keyboard.dismiss(); setShowList(!showList); }}>
            <Text style={styles.discoveryLinkText}>{showList ? 'Hide region list' : 'Browse regions'}</Text>
          </Pressable>
          {showList && (
            <>
              <TextInput accessibilityLabel="Search regions" placeholder="Search regions" placeholderTextColor="#b1afbc"
                value={query} onChangeText={setQuery} autoCorrect={false} clearButtonMode="while-editing" style={styles.discoverySearch} />
              <ScrollView style={{ maxHeight: Math.min(190, height * 0.23) }}
                contentContainerStyle={styles.discoveryList} showsVerticalScrollIndicator
                keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
                {results.length ? results.map((item) => (
                  <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`${item.name}, ${item.percent}% explored`}
                    accessibilityHint="Zooms to this region on the map" onPress={() => { Keyboard.dismiss(); setShowList(false); onSelect(item); }}
                    style={({ pressed }) => [styles.discoveryRegion, pressed && styles.discoveryPressed]}>
                    <View style={styles.discoveryHeading}>
                      <Text style={styles.discoveryRegionName}>{item.name}</Text>
                      <DiscoveryProgress percent={item.percent} />
                    </View>
                    <Text style={styles.discoveryRegionPercent}>{item.percent}%</Text>
                    <Text accessible={false} style={styles.discoveryChevron}>›</Text>
                  </Pressable>
                )) : <Text style={styles.rowDetail}>No regions match your search.</Text>}
              </ScrollView>
            </>
          )}
        </>
      )}
      {status === null && <Text style={styles.discoveryAttribution}>Boundaries: Australian Bureau of Statistics (2021). Roads: OpenStreetMap.</Text>}
    </View>
  );
}

function DiscoveryProgress({ percent }) {
  return (
    <View style={styles.discoveryTrack}>
      <View style={[styles.discoveryFill, { width: `${percent}%` }]} />
    </View>
  );
}

function FrostedBackdrop({ tintStyle = styles.plannerTint }) {
  const [reduceTransparency, setReduceTransparency] = useState(Platform.OS === 'ios');

  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    let active = true;
    const subscription = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduceTransparency);
    AccessibilityInfo.isReduceTransparencyEnabled()
      .then((value) => { if (active) setReduceTransparency(value); })
      .catch(() => {});
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {Platform.OS === 'ios' && !reduceTransparency && (
        <BlurView tint="dark" intensity={45} style={StyleSheet.absoluteFill} />
      )}
      <View style={[StyleSheet.absoluteFill, reduceTransparency ? styles.plannerSolid : tintStyle]} />
    </View>
  );
}

function PlaceSearch({ star,stars,near, autoFocus = false, title, placeholder, selected, onSelect, onEdit, disabled, recentPlaces, cache, inputRef }) {
  const [query, setQuery] = useState(selected?.label ?? '');
  const [results, setResults] = useState([]);
  const [status, setStatus] = useState('');
  const minQueryLength = recentPlaces ? 1 : 3;
  const showRecents = !selected && !query.length && Boolean(recentPlaces?.length);
  useEffect(() => {
    if (selected) {
      setQuery(selected.label);
      setResults([]);
      setStatus('');
      return;
    }
    if (query.trim().length < minQueryLength || disabled) return;
    if (!GEOAPIFY_TEST_KEY) {
      setStatus('Place search needs a Geoapify key.');
      return;
    }
    const controller = new AbortController();
    const text = query.trim();
    const cacheKey = JSON.stringify([text.toLowerCase(), near?.map((coordinate) => coordinate.toFixed(2))]);
    const cached = cache.get(cacheKey);
    const fresh = cached && Date.now() - cached.at < 120_000;
    if (fresh) setResults(cached.places);
    const timer = setTimeout(async () => {
      setStatus(fresh ? 'Refreshing results…' : 'Searching…');
      try {
        const places = await searchPlaces(text, near, controller.signal, (partial) => {
          if (!fresh && !controller.signal.aborted) {
            setResults(partial);
            setStatus('Looking for more places…');
          }
        });
        if (controller.signal.aborted) return;
        if (places.length) {
          cache.delete(cacheKey);
          cache.set(cacheKey, { at: Date.now(), places });
          if (cache.size > 40) cache.delete(cache.keys().next().value);
        } else {
          cache.delete(cacheKey);
        }
        setResults(places);
        setStatus(places.length ? '' : 'No places found.');
      } catch (error) {
        if (!controller.signal.aborted) setStatus(error.status === 429
          ? 'Search is temporarily busy. Wait a moment and try again.'
          : 'Could not reach place search. Try again shortly.');
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, selected, disabled, near, minQueryLength, cache]);

  return (
    <View style={styles.plannerField}>
      <Text style={styles.rowTitle}>{title}</Text>
      <TextInput ref={inputRef} accessibilityLabel={title} style={styles.placeInput} value={query}
        placeholder={placeholder} placeholderTextColor="#aaa" editable={!disabled}
        autoFocus={autoFocus} autoCorrect={false} onChangeText={(value) => {
          if (selected) onSelect(null);
          onEdit?.(value);
          setQuery(value);
          setResults([]);
          setStatus('');
        }} />
      {status ? <Text style={styles.rowDetail}>{status}</Text> : null}
      {showRecents && <Text accessibilityRole="header" style={styles.rowDetail}>Recent places</Text>}
      {(showRecents ? recentPlaces : results).map((place, index) => {
        const meters = near ? distM(near, place.point) : null;
        const distance = meters == null ? null : `${display.distance(meters)}`;
        return (
          <Pressable accessibilityRole="button"
            accessibilityLabel={[place.title, place.placeHint, place.locality, place.address, distance && `${distance} straight-line distance`].filter(Boolean).join(', ')}
            key={`${place.label}-${index}`}
            style={({ pressed }) => [styles.placeResult, styles.placeResultRow, pressed && styles.placeResultPressed]}
            disabled={disabled} onPress={() => onSelect(place)}>
            <View style={styles.placeMarker} accessible={false}><Text style={styles.placeMarkerText}>⌖</Text></View>
            <View style={styles.placeResultCopy}>
              <Text style={styles.placeResultTitle}>{place.title}</Text>
              {(place.placeHint || place.locality) && <Text style={styles.placeResultLocality}>{place.placeHint || place.locality}</Text>}
              {place.address && <Text style={styles.placeResultAddress}>{place.address}</Text>}
            </View>
            {distance && <Text style={styles.placeResultDistance}>{distance}</Text>}
            {star&&<Pressable accessibilityRole="button" accessibilityLabel={'Toggle favourite '+place.label}
              onPress={event=>{event.stopPropagation();star(place)}} style={{width:44,minHeight:44,justifyContent:'center',alignItems:'center'}}>
              <Text style={{color:ink.navigation,fontSize:23}}>{stars.some(p=>p.label===place.label)?'★':'☆'}</Text></Pressable>}
          </Pressable>
        );
      })}
    </View>
  );
}

function KeepRideAwake() {
  useKeepAwake('joyryde-active-ride', { suppressDeactivateWarnings: true });
  return null;
}

function ZoomPicker({mode, select}) {
  const [open,setOpen] = useState(false);
  useEffect(()=>{
    if (!open) return;
    const timer = setTimeout(()=>setOpen(false),6000);
    return ()=>clearTimeout(timer);
  },[open]);
  return <View style={{marginHorizontal:16,marginBottom:8,flexDirection:'row',alignSelf:'flex-start',alignItems:'center',gap:6}}>
    <Tool name="search" label={'Map zoom, '+mode} active={open || mode!=='Normal'} onPress={()=>setOpen(!open)} />
    {open && <View accessibilityRole="radiogroup" style={{flexDirection:'row',flexShrink:1,flexWrap:'wrap',borderRadius:22,backgroundColor:'#17181D'}}>
      {['Wide','Normal','Close'].map(item=><Pressable key={item} accessibilityRole="radio"
        accessibilityState={{checked:mode===item}} onPress={()=>{select(item);setOpen(false)}}
        style={{minHeight:46,minWidth:48,paddingHorizontal:11,justifyContent:'center',borderRadius:22,
          backgroundColor:mode===item?ink.navigation:'transparent'}}>
        <Text style={{fontSize:14,fontWeight:'700',color:mode===item?'#101114':'#fff'}}>{item}</Text>
      </Pressable>)}
    </View>}
  </View>;
}

function SharingEye({friends, group, visible, blocked, busy, toggleGroup, legacy, manageLegacy}) {
  const groupLive = (group?.share || legacy) && visible;
  const friendsLive = friends.sharing && !friends.paused && !blocked;
  const live = groupLive || friendsLive;
  const enabled = Boolean(friends.sharing || group?.share || legacy);
  const color = live ? '#ffd176' : enabled ? '#e5dce9' : '#82dbff';
  const audience = groupLive ? friendsLive ? 'Both' : 'Group' : friendsLive ? 'Friends' : null;
  const label = live ? (group || legacy ? audience : '') : enabled ? (blocked || friends.state==='zone' ? 'Hidden' : 'Paused') : '';
  const manage = () => {
    if (!group && !legacy) return friends.toggle();
    Alert.alert('Live location', 'Group and friend sharing are separate. Privacy zones apply to both.', [
      legacy ? {text:'Manage live group',onPress:manageLegacy} : {text:group.share?'Stop sharing with group':'Share with group',onPress:toggleGroup},
      {text:friends.sharing?'Stop sharing with friends':'Share with friends',onPress:friends.toggle},
      {text:'Cancel',style:'cancel'},
    ]);
  };
  return <Pressable accessibilityRole="button"
    accessibilityLabel={live ? 'Sharing location with '+(audience==='Both'?'group and friends':audience)
      : enabled ? 'Location sharing paused' : 'Ghost Mode, location hidden'}
    accessibilityHint={group || legacy ? 'Manage group and friend sharing' : 'Change friend sharing'}
    disabled={friends.starting || Boolean(group && busy)} onPress={manage}
    style={[styles.ghostButton,!enabled && styles.ghostEnabled,enabled && !live && styles.ghostPaused]}>
    {friends.starting ? <ActivityIndicator size="small" color={color} /> :
      <Svg width={25} height={25} viewBox="0 0 24 24">
        <Path d={live ? 'M2 12Q12 -2 22 12Q12 26 2 12Z M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0'
          : 'M2 9Q12 21 22 9 M5 12l-2 3 M9.5 15l-1 3 M14.5 15l1 3 M19 12l2 3'}
          fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"/>
      </Svg>}
    {label ? <Text style={styles.ghostPausedText}>{label}</Text> : null}
  </Pressable>;
}

function NavigationPanel({ guidance,navigation, rerouteStatus, onEnd, onAddStop, onLocate, following }) {
  const [showOptions, setShowOptions] = useState(false);
  const step = navigation.steps[navigation.index];
  const remaining = Math.max(0, navigation.totalMeters - navigation.progress);
  const travelSeconds = remainingTravelSeconds(navigation);
  const eta = travelSeconds != null
    ? new Date(Date.now() + travelSeconds * 1000)
      .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : null;
  const status = navigation.arrived ? 'Destination reached' : guidance.lost?'GPS lost · reconnecting':rerouteStatus;
  const next=navigation.steps[navigation.index+1];
  const soon=!status&&next&&next.meters-step.meters<220&&step.meters-navigation.progress<300;
  const distance = formatTurnDistance(step.meters - navigation.progress);
  return (
    <View style={styles.navigationPanel}>
      <View style={styles.navigationMain}>
        <Text style={styles.maneuverArrow}>
          {navigation.arrived ? '⚑' : rerouteStatus ? '↻' : maneuverArrow(step.type)}
        </Text>
        <View style={styles.maneuverDetails} accessible accessibilityLabel={status || `${distance}, ${step.text}`}>
          {status ? <Text style={styles.maneuverStatus}>{status}</Text> : (
            <>
              <Text style={styles.maneuverDistance}>{distance}</Text>
              <Text style={styles.maneuverInstruction} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={.83}>{step.text}</Text>
            </>
          )}
        </View>
        <Tool name="locate" label="Locate" active={following} onPress={onLocate} />
        <Pressable accessibilityRole="button" accessibilityLabel="Directions options"
          accessibilityState={{ expanded: showOptions }} style={styles.navOptions}
          onPress={() => setShowOptions((value) => !value)}>
          <Text style={styles.navOptionsText}>{showOptions ? '×' : '⋯'}</Text>
        </Pressable>
      </View>
      {soon&&<Text numberOfLines={1} style={{color:ink.navigation,fontWeight:'700'}}>Then {maneuverArrow(next.type)} {next.text}</Text>}
      {!navigation.arrived&&<Text style={[styles.navigationRemaining,{flex:undefined,textAlign:'center',paddingVertical:4}]}>{formatDistance(remaining)}{eta?' · '+Math.ceil(travelSeconds/60)+' min · ETA '+eta:''}</Text>}
      {showOptions && <View style={styles.navigationFooter}>
        <Pressable style={styles.endDirections} onPress={guidance.toggle}><Text style={styles.endDirectionsText}>{guidance.voice?'Voice on':'Voice off'}</Text></Pressable>
        {!navigation.arrived && (
          <Pressable accessibilityRole="button" style={[styles.endDirections, { minWidth: 66, paddingHorizontal: 4 }]} onPress={onAddStop}>
            <Text style={styles.endDirectionsText}>Add stop</Text>
          </Pressable>
        )}
        <Pressable accessibilityRole="button" accessibilityLabel="End directions"
          style={styles.endDirections} onPress={onEnd}>
          <Text style={styles.endDirectionsText}>End</Text>
        </Pressable>
      </View>}
    </View>
  );
}

const rideKey = (ride) => ride.startedAt != null ? `started-${ride.startedAt}` : `saved-${ride.date}`;

function ridePhotoUri(file) {
  if (typeof file !== 'string' || !/^ride-memory-(?:started|saved)-\d+-\d+\.jpg$/.test(file) || !FileSystem.documentDirectory) return null;
  return FileSystem.documentDirectory + file;
}

function defaultRideTitle(line, places) {
  if (line.length < 2) return null;
  const localityAt = (point) => {
    let nearest = 150;
    let locality = null;
    for (const place of places) {
      const name = place?.suburbName || place?.locality;
      if (!name || !place.point) continue;
      const distance = distM(point, place.point);
      if (distance <= nearest) {
        nearest = distance;
        locality = name;
      }
    }
    return locality;
  };
  const start = localityAt(line[0]);
  const end = localityAt(line.at(-1));
  if (start && end && start.toLowerCase() !== end.toLowerCase()) return `${start} to ${end}`;
  return start || end ? `${start || end} ride` : null;
}

function rideTitle(ride) {
  if (ride.title?.trim()) return ride.title.trim();
  if (ride.defaultTitle) return ride.defaultTitle;
  const hour = new Date(ride.startedAt ?? ride.date).getHours();
  return `${hour < 5 || hour >= 20 ? 'Night' : hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening'} ride`;
}

function rideSections(rides) {
  const sections = new Map();
  for (const ride of [...rides].sort((a, b) => b.date - a.date)) {
    const month = ride.pinned ? 'Pinned rides' : new Date(ride.date).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    if (!sections.has(month)) sections.set(month, []);
    sections.get(month).push(ride);
  }
  return [...sections].sort(([a], [b]) => Number(b === 'Pinned rides') - Number(a === 'Pinned rides'));
}

function rideArtwork(ride, zones = [],includeMask=false) {
  const lines = publicLines(zones, splitRecordedPath(ride.line,ride.recordingBreaks));
  if(includeMask)lines.unshift(...splitRecordedPath(ride.line,ride.recordingBreaks));
  if (!lines.length) return [];
  const [origin, latitude] = lines[0][0];
  const projected = lines.map((line) => line.map(([lon, lat]) => [
    (((lon - origin + 540) % 360) - 180) * Math.cos(toRad(latitude)), latitude - lat,
  ]));
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const line of projected) {
    for (const [x, y] of line) {
      bounds.left = Math.min(bounds.left, x);
      bounds.top = Math.min(bounds.top, y);
      bounds.right = Math.max(bounds.right, x);
      bounds.bottom = Math.max(bounds.bottom, y);
    }
  }
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  const scale = Math.min(272 / Math.max(width, 1e-9), 196 / Math.max(height, 1e-9));
  return projected.map((line) => line.map(([x, y]) =>
    `${160 + (x - bounds.left - width / 2) * scale},${122 + (y - bounds.top - height / 2) * scale}`).join(' '));
}

function RideLine({ paths, colour='#FF2D95', thumbnail = false, withPhoto = false, height = '66%' }) {
  return (
    <Svg width={thumbnail ? 78 : '100%'} height={thumbnail ? 68 : height} viewBox="0 0 320 244">
      {paths.map((points, index) => (
        <React.Fragment key={index}>
          <Polyline points={points} fill="none" stroke={withPhoto ? '#141416' : '#fff'}
            strokeWidth={thumbnail ? 14 : 9} strokeLinejoin="round" strokeLinecap="round" />
          <Polyline points={points} fill="none" stroke={colour}
            strokeWidth={thumbnail ? 9 : 5} strokeLinejoin="round" strokeLinecap="round" />
        </React.Fragment>
      ))}
    </Svg>
  );
}

function riderFeatures(pins) {
  return { type: 'FeatureCollection', features: pins.map(({ user_id, handle, lon, lat, stale, moving }) => {
    const status = stale ? 'Last seen' : moving === true ? 'Moving' : moving === false ? 'Slow or stopped' : 'Live';
    const tint = stale ? '#AAAAB4' : moving === true ? ink.live : moving === false ? '#FFCB76' : ink.navigation;
    return { type: 'Feature', id: user_id, properties: { label: '@' + handle + ' · ' + status, tint },
      geometry: { type: 'Point', coordinates: [lon, lat] } };
  }) };
}

function roomOverview(point, route) {
  const lines = route?.lines ?? [];
  const start = point ?? route?.waypoints?.[0] ?? lines[0]?.[0];
  const finish = lines.at(-1)?.at(-1) ?? route?.waypoints?.at(-1);
  if (!start) return null;
  // A loop may snap to a different lane on the return leg.
  const target = route?.waypoints?.at(-1) ?? finish;
  const loop = Boolean(finish && (distM(start, finish) < 8 ||
    (target && distM(start, target) < 8 && distM(start, finish) <= 150)));
  return { start, finish, loop, lines };
}

function roomBounds({ start, lines, finish }, riders) {
  let [west, south] = start;
  let east = west, north = south;
  const include = ([x,y]) => {
    east = Math.max(east,x); west = Math.min(west,x);
    north = Math.max(north,y); south = Math.min(south,y);
  };
  if (riders?.length) {
    for (const pin of riders) include([pin.lon, pin.lat]);
  } else {
    for (const line of lines) for (const p of line) include(p);
    if (finish) include(finish);
  }
  return [[east + 0.0005, north + 0.0005], [west - 0.0005, south - 0.0005]];
}

function RoomEndpoint({ point, label, below = false }) {
  const color = below ? '#50E4FA' : '#FF439F';
  return (
    <MapLibreGL.MarkerView coordinate={point} anchor={{ x: 0.5, y: below ? 0 : 1 }} allowOverlap>
      <View collapsable={false} pointerEvents="none" accessible accessibilityLabel={label}
        style={{ alignItems: 'center', flexDirection: below ? 'column-reverse' : 'column' }}>
        <View style={{ backgroundColor: color, borderWidth: 2, borderColor: '#11131C',
          borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3 }}>
          <Text maxFontSizeMultiplier={1.25} style={{ fontSize: 12, fontWeight: '900', color: '#10121A' }}>{label}</Text>
        </View>
        <View style={{ backgroundColor: '#11131C', width: 3, height: 5 }} />
        <View style={{ backgroundColor: color, borderWidth: 2, borderColor: '#11131C', width: 10, height: 10, borderRadius: 5 }} />
      </View>
    </MapLibreGL.MarkerView>
  );
}

function RoomViewingMap({point,pins,route,mapStyle,onHide}) {
  const [full,expand]=useState(false);
  const props={point,pins,route,mapStyle};
  return full ? <Modal presentationStyle="fullScreen" animationType="fade" onRequestClose={()=>expand(false)}>
    <SafeAreaView style={{flex:1,backgroundColor:ink.canvas}}>
      <RoomCanvas {...props} full toggle={()=>expand(false)} />
    </SafeAreaView>
  </Modal> : <RoomCanvas {...props} onHide={onHide} toggle={()=>expand(true)}/>;
}
function RoomCanvas({ point, pins, route, mapStyle, onHide,full,toggle }) {
  const camera = useRef(null);
  const overview = roomOverview(point, route);
  if (!overview) return null;
  const { start, finish, lines, loop } = overview;
  const fit = (riders) => {
    const [ne, sw] = roomBounds(overview, riders);
    camera.current?.fitBounds(ne, sw, 58, 320);
  };
  const control = (label, action) => (
    <Pressable accessibilityRole="button" onPress={action}
      style={({pressed}) => ({ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8, opacity: pressed ? 0.6 : 1 })}>
      <Text style={{color: ink.navigation, fontWeight: '700', fontSize: 14}}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ borderRadius: 16, overflow: 'hidden', backgroundColor: ink.canvas,flex:full?1:undefined }}>
      <MapLibreGL.MapView onPress={full?undefined:toggle} style={full?{flex:1}:{ height: 252 }} mapStyle={mapStyle} logoEnabled={false}
        rotateEnabled={false} pitchEnabled={false} onDidFinishLoadingMap={() => fit()}>
        <MapLibreGL.Camera ref={camera} defaultSettings={{ centerCoordinate: start, zoomLevel: 12 }} />
        {lines.length > 0 && (
          <MapLibreGL.ShapeSource id="viewing-room-route" shape={{
            type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: lines },
          }}>
            <MapLibreGL.LineLayer id="room-route-outline" style={{ lineColor: '#0C1B33', lineWidth: 10, lineJoin: 'round', lineCap: 'round' }} />
            <MapLibreGL.LineLayer id="viewing-room-route-line" aboveLayerID="room-route-outline"
              style={{ lineColor: '#38E0FF', lineWidth: 6, lineJoin: 'round', lineCap: 'round' }} />
          </MapLibreGL.ShapeSource>
        )}
        <MapLibreGL.ShapeSource id="viewing-room-pins" shape={riderFeatures(pins)}>
          <MapLibreGL.CircleLayer id="viewing-room-dots" style={{ circleRadius: 8, circleColor: ['get', 'tint'], circleStrokeWidth: 2, circleStrokeColor: ink.canvas }} />
          <MapLibreGL.SymbolLayer id="viewing-room-names" style={{ textField: ['get', 'label'], textAnchor: 'top',
            textOffset: [0, 0.8], textSize: 13, textColor: '#fff', textHaloColor: '#142333', textHaloWidth: 2 }} />
        </MapLibreGL.ShapeSource>
        <RoomEndpoint point={start} label={loop ? 'Meetup + finish' : 'Meetup'} below />
        {finish && !loop && <RoomEndpoint point={finish} label="Finish" />}
      </MapLibreGL.MapView>
      <View style={{flexDirection:'row', flexWrap:'wrap', justifyContent:'space-evenly'}}>
        {control(full?'Done':'Expand',toggle)}
        {control('Fit route', () => fit())}
        {pins.length > 0 && control('Show riders', () => fit(pins))}

      </View>
    </View>
  );
}

function RecapMap({ lines, paths, mapStyle, thumbnail = false }) {
  const { width, height } = useWindowDimensions();
  const [failed, setFailed] = useState(false);
  const diameter = Math.round(Math.min(width-72, 260, Math.max(146, height*0.265)));
  // Fit the route bounds inside the circle, including diagonal endpoints.
  const inset = thumbnail ? 8 : Math.ceil(diameter * 0.17);
  const camera = React.useMemo(() => {
    let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
    for (const line of lines) {
      for (const [lon, lat] of line) {
        west = Math.min(west, lon);
        south = Math.min(south, lat);
        east = Math.max(east, lon);
        north = Math.max(north, lat);
      }
    }
    if (west === east) { west -= 0.0005; east += 0.0005; }
    if (south === north) { south -= 0.0005; north += 0.0005; }
    return {
      bounds: { ne: [east, north], sw: [west, south] },
      padding: { paddingTop: inset, paddingBottom: inset, paddingLeft: inset, paddingRight: inset },
      animationDuration: 0,
    };
  }, [lines, inset]);
  return (
    <View style={thumbnail ? styles.historyMap : styles.recapMapContainer} pointerEvents="none">
      <View style={[styles.recapTrace, thumbnail ? styles.historyMap : { width: diameter, height: diameter, borderRadius: diameter / 2 }]}>
        {failed ? <RideLine paths={paths} height="100%" /> : (
          <MapLibreGL.MapView style={StyleSheet.absoluteFill} mapStyle={mapStyle}
            scrollEnabled={false} zoomEnabled={false} pitchEnabled={false} rotateEnabled={false}
            logoEnabled={false} compassEnabled={false} attributionPosition={thumbnail ? { bottom: 3, left: 3 } : { bottom: 18, left: Math.round(diameter * 0.33) }}
            onDidFailLoadingMap={() => setFailed(true)}>
            <MapLibreGL.Camera defaultSettings={camera} />
            <MapLibreGL.ShapeSource id="recap-path" shape={fc(lines)}>
              <MapLibreGL.LineLayer id="recap-path-outline" style={{ lineColor: '#271d28', lineWidth: thumbnail ? 4 : 6, lineCap: 'round', lineJoin: 'round' }} />
              <MapLibreGL.LineLayer id="recap-path-core" style={{ lineColor: PINK, lineWidth: thumbnail ? 2.5 : 3.5, lineCap: 'round', lineJoin: 'round' }} />
            </MapLibreGL.ShapeSource>
          </MapLibreGL.MapView>
        )}
      </View>
      {failed && !thumbnail && <Text style={styles.rowDetail}>Street map unavailable</Text>}
    </View>
  );
}

function RankBadge({ rank, compact = false }) {
  const color = compact ? '#27D4F2' : rank.color;
  return (
    <View accessible accessibilityLabel={`Rank ${rank.name}, level ${rank.level}`} style={compact ? { width: 46, height: 51, alignItems: 'center', justifyContent: 'center' } : styles.rankBadge}>
      <Svg width={compact ? 46 : 76} height={compact ? 51 : 84} viewBox="0 0 76 84" accessible={false}>
        <Path d="M38 4 69 16v28c0 16-12 28-31 36C19 72 7 60 7 44V16Z"
          fill={compact ? "#102632" : "#292331"} stroke={color} strokeWidth={compact ? 3 : 2} />
        <Path d="M16 24 38 15l22 9M24 57l14 8 14-8" fill="none" stroke={color} strokeWidth={2} opacity={0.6} />
      </Svg>
      <Text style={[styles.rankLevel, { color }, compact && { fontSize: 22 }]}>{rank.level}</Text>
    </View>
  );
}

function RankProgress({ rank }) {
  return (
    <View style={styles.rankProgress}>
      <View style={styles.rankProgressTrack}>
        <View style={[styles.rankProgressFill, { width: `${rank.progress * 100}%`, backgroundColor: rank.color }]} />
      </View>
      <Text style={styles.rankProgressText}>
        {rank.xp.toLocaleString()} XP{rank.next ? ` · ${(rank.next.xp - rank.xp).toLocaleString()} XP to ${rank.next.name}` : ' · Top rank'}
      </Text>
    </View>
  );
}

function RankLadder({ rank }) {
  return (
    <ScrollView contentContainerStyle={styles.libraryList}>
      <View style={styles.profileHero}>
        <RankBadge rank={rank} />
        <Text accessibilityRole="header" style={styles.rankTitle}>{rank.name}</Text>
        <Text style={styles.rankProgressText}>Rank {rank.level} of {ROAD_RANKS.length}</Text>
        <RankProgress rank={rank} />
        <Text style={styles.rankProgressText}>Earn 1.5 XP per new road section. Half points carry over. Each achievement pays once.</Text>
        <Text style={styles.rankProgressText}>{(rank.xp-rank.bonus).toLocaleString()} road XP · {rank.bonus.toLocaleString()} achievement XP</Text>
      </View>
      {ROAD_RANKS.map(({ name, xp, color }, index) => {
        const level = index + 1;
        const current = level === rank.level;
        const status = current ? 'Current rank' : level < rank.level ? 'Unlocked' : 'Locked';
        return (
          <View key={name} style={[styles.rankMilestone, current && { borderColor: color }]}>
            <Text style={[styles.rankMilestoneNumber, { color }]}>{level}</Text>
            <View style={styles.rankMilestoneLabel}>
              <Text style={styles.rowTitle}>{name}</Text>
              <Text style={styles.rowDetail}>{status}</Text>
            </View>
            <Text style={styles.rowDetail}>{xp.toLocaleString()} XP</Text>
          </View>
        );
      })}
    </ScrollView>
  );
}

function ProfileAvatar({ profile, small = false, photo }) {
  const uri = photo ?? profilePhotoUri(profile?.photo);
  const size = small ? 52 : 86;
  const initial = Array.from(profile?.name || 'Rider')[0].toUpperCase();
  return (
    <View style={[styles.profileAvatar, { width: size, height: size, borderRadius: size / 2 }]}>
      {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        : <Text style={[styles.rowTitle, { fontSize: small ? 14 : 32 }]}>{initial}</Text>}
    </View>
  );
}

function RiderHandle({ requestHandle }) {
  const [record, setRecord] = useState(undefined);
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const writing = useRef(false);

  useEffect(() => {
    let active = true;
    requestHandle().then((row) => {
      if (active) { setRecord(row); setMessage(''); }
    }).catch(() => {
      if (active) setMessage('Could not load your username.');
    });
    return () => { active = false; };
  }, [requestHandle, attempt]);

  const changeDate = record ? new Date(Date.parse(record.changed_at) + 30 * 86_400_000) : null;
  const locked = changeDate && changeDate.getTime() > Date.now();
  const save = async () => {
    const handle = draft.trim().replace(/^@/, '').toLowerCase();
    if (writing.current || locked || record === undefined) return;
    if (!/^[a-z0-9_]{3,24}$/.test(handle)) {
      setMessage('Use 3–24 letters, numbers or underscores.');
      return;
    }
    writing.current = true;
    setBusy(true);
    setMessage('');
    try {
      setRecord(await requestHandle(record ? 'PATCH' : 'POST', handle));
      setDraft('');
      Keyboard.dismiss();
    } catch (error) {
      setMessage(error.message);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  return (
    <View style={styles.libraryRow}>
      <Text style={styles.rowTitle}>{record ? `@${record.handle}` : 'Username'}</Text>
      {record === undefined ? (
        message ? <Pill label="Retry loading username" onPress={() => { setMessage(''); setAttempt((value) => value + 1); }} />
          : <ActivityIndicator color={PINK} />
      ) : locked ? (
        <Text style={styles.rowDetail}>You can change your username from {changeDate.toLocaleDateString()}.</Text>
      ) : (
        <>
          <Text style={styles.rowDetail}>Choose a unique handle. You can change it once every 30 days.</Text>
          <TextInput accessibilityLabel="Username" value={draft} onChangeText={setDraft} editable={!busy}
            autoCapitalize="none" autoCorrect={false} maxLength={25} placeholder={record ? 'New username' : '@username'}
            placeholderTextColor="#aaa" style={styles.profileInput} />
          <Pill primary label={busy ? 'Saving…' : record ? 'Change username' : 'Claim username'}
            disabled={busy || !draft.trim()} onPress={save} />
        </>
      )}
      {!!message && <Text accessibilityLiveRegion="polite" style={styles.rowDetail}>{message}</Text>}
    </View>
  );
}

function RiderProfileCard({ profile, rank, roads, photo, onPhoto, onRank, busy, nameControl, handle }) {
  const avatar = <ProfileAvatar profile={profile} photo={photo} />;
  const badge = <RankBadge rank={rank} />;
  return (
    <View style={styles.profileHero}>
      <View style={styles.profileIdentity}>
        {onPhoto ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Change profile picture" disabled={busy} onPress={onPhoto}>
            {avatar}
            <Text style={[styles.rankLink, { textAlign: 'center' }]}>Change photo</Text>
          </Pressable>
        ) : avatar}
        {onRank ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`View rank progression for ${rank.name}`} onPress={onRank}>
            {badge}
            <Text style={[styles.rankLink, { textAlign: 'center' }]}>View ranks</Text>
          </Pressable>
        ) : badge}
      </View>
      {nameControl ?? <Text style={styles.rankTitle}>{profile?.name?.trim() || 'Rider'}</Text>}
      {handle && <Text style={styles.rowDetail}>@{handle}</Text>}
      <Text style={styles.rowTitle}>{rank.name}{roads != null ? ` · ${roads.toLocaleString()} sections unlocked` : ''}</Text>
      {roads != null && <RankProgress rank={rank} />}
    </View>
  );
}

function RiderProfile({ onSaved, profile, rank, roads, onSave, requestHandle, requestSocial, onOpenRank }) {
  const [name, setName] = useState(null);
  const [editingName, setEditingName] = useState(false);
  const [photo, setPhoto] = useState(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [photoReview, setPhotoReview] = useState(null);
  const sharedPhotoFile = profile?.photo;
  useEffect(() => {
    if (!sharedPhotoFile) {
      setPhotoReview(null);
      return;
    }
    let active = true;
    const refresh = () => {
      void requestSocial('photo:status').then((status) => {
        if (active) setPhotoReview(status);
      }).catch(() => {});
    };
    setPhotoReview(null);
    refresh();
    const timer = setInterval(refresh, 10000);
    return () => { active = false; clearInterval(timer); };
  }, [sharedPhotoFile, requestSocial]);

  if (!profile) return <ActivityIndicator color={PINK} style={styles.libraryList} />;
  const draftName = name ?? profile.name;
  const changed = name !== null || photo !== null || removePhoto;

  const choosePhoto = async () => {
    setBusy(true);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.65 });
      if (!result.canceled && result.assets[0]) {
        setPhoto(result.assets[0]);
        setRemovePhoto(false);
      }
    } catch {
      Alert.alert('Could not open photos', 'Try again.');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      if (await onSave(draftName, photo, removePhoto)) {
        Keyboard.dismiss();
        setName(null);
        setEditingName(false);
        setPhoto(null);
        setRemovePhoto(false);
        onSaved();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.libraryList}>
      <RiderProfileCard profile={{ name: draftName, photo: removePhoto ? null : profile.photo }}
        photo={photo?.uri} rank={rank} roads={roads} busy={busy} onPhoto={choosePhoto} onRank={onOpenRank}
        nameControl={editingName ? (
          <TextInput accessibilityLabel="Display name" value={draftName} onChangeText={setName} editable={!busy}
            autoFocus placeholder="Rider" placeholderTextColor="#aaa" maxLength={32}
            style={[styles.profileInput, { alignSelf: 'stretch', textAlign: 'center' }]} />
        ) : (
          <Pressable accessibilityRole="button" accessibilityLabel={`Edit display name, ${draftName.trim() || 'Rider'}`}
            disabled={busy} onPress={() => setEditingName(true)}>
            <Text style={styles.rankTitle}>{draftName.trim() || 'Rider'}</Text>
          </Pressable>
        )} />
      <RiderHandle requestHandle={requestHandle} />
      {sharedPhotoFile && !photo && !removePhoto && <Text style={styles.rowDetail}>
        {photoReview === 'approved' ? 'Photo approved'
          : photoReview === 'rejected' ? 'Photo wasn’t approved. Choose a different one.'
          : photoReview === 'pending' ? 'Photo pending review' : 'Waiting for photo sync'}
      </Text>}
      {(profile.photo || photo) && !removePhoto && <Pill destructive label="Remove photo" disabled={busy}
        onPress={() => { setPhoto(null); setRemovePhoto(Boolean(profile.photo)); }} />}
      <Pill label={busy ? 'Please wait…' : 'Save profile'} primary disabled={busy || !changed} onPress={save} />
      <Text style={styles.rowDetail}>Accepted friends can see your display name and rank. Profile photos are sent for review when saved and only appear to friends after approval.</Text>
    </ScrollView>
  );
}

function GroupRideRecap({ groups, requestSocial }) {
  const [riders, setRiders] = useState([]);
  useEffect(() => {
    let active = true;
    void Promise.allSettled(groups.map((group_id) => requestSocial('liveGroup:recap', { group_id }))).then((results) => {
      if (!active) return;
      const people = results.flatMap((result) => result.status === 'fulfilled' ? result.value : []);
      setRiders([...new Map(people.map((person) => [person.user_id, person.handle])).values()].sort());
    });
    return () => { active = false; };
  }, [groups, requestSocial]);
  if (!riders.length) return null;
  return (
    <View style={styles.libraryRow}>
      <Text accessibilityRole="header" style={styles.rowTitle}>Rode with</Text>
      <Text style={styles.rowDetail}>{riders.map((handle) => `@${handle}`).join(' · ')}</Text>
    </View>
  );
}

function QuickStory({ride,zones}){
  const ref=useRef(null),[busy,lock]=useState(false);
  const paths=useMemo(()=>rideArtwork(ride,exportZones(zones,ride.line)),[ride,zones]);
  const send=async()=>{
    if(!zones||busy)return;
    lock(true);let raw,file;
    try{
      raw=await captureRef(ref.current,{format:'png',useRenderInContext:true});
      file=(await manipulateAsync(raw,[{resize:{width:1080,height:1920}}],{format:SaveFormat.PNG})).uri;
      await Sharing.shareAsync(file,{mimeType:'image/png',UTI:'public.png',dialogTitle:'Share story'});
    }catch{Alert.alert('Story unavailable','Try Share ride for more options.')}
    finally{if(raw)releaseCapture(raw);if(file)await FileSystem.deleteAsync(file,{idempotent:true}).catch(()=>{});lock(false)}
  };
  return <>
   <Pill label={busy?'Preparing story…':'Share 9:16 story'} onPress={send} disabled={busy||!zones}/>
   <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{position:'absolute',left:-800,top:0}}>
    <View collapsable={false} ref={ref} style={{width:360,height:640}}>
     <ShareCard story theme="Midnight" size={360} title="My ride" stats={[['Distance',formatDistance(ride.meters||0)],['Time',fmtTime(ride.seconds||0)]]}>
       {paths.length>0?<RideLine paths={paths} height="100%"/>:<Text style={ui.label}>Ride complete</Text>}
     </ShareCard>
    </View>
   </View>
  </>
}
function RideRecap({ verification, coverageTick, verifying, returnGroup, next,areas,legacy,replan,pin,bikes,assign,zones,rides,owner,backRef, ride, onReplay, onShare, onDelete, onRename, previewStyle, mapStyle, rank, requestSocial }) {
  const [editing, setEditing] = useState(false);
  const {fontScale:recapScale,width:recapWidth}=useWindowDimensions();
  const stackStats=recapScale>1.24||recapWidth<350;
  const [page, setPage] = useState('summary');
  const rewards = useRideRewards(ride, rides, owner, legacy, rideRank);
  const gained = rewards.end - rewards.start;
  const roadCount=rideRoads(ride);
  const evidence=useMemo(()=>ride.junctionVerification?indexJunctionTrails(ride.unlockLines??[]):null,[ride.junctionVerification,ride.unlockLines]);
  const status=useMemo(()=>evidence?.size?coverageMessage(!verifying?'paused':coverageStatus(evidence.keys(),verification)):'',
    [evidence,verification,coverageTick,verifying]);
  useNestedBack(backRef, editing ? () => { if (!saving) setEditing(false); }
    : page !== 'summary' ? () => setPage('summary') : null);
  const [draftTitle, setDraftTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const photo = ridePhotoUri(ride.photoFile);
  const saveTitle = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onRename(ride, draftTitle.trim());
      setEditing(false);
    } catch {
      Alert.alert('Could not save title', 'Try again.');
    } finally {
      setSaving(false);
    }
  };
  const paths = React.useMemo(() => rideArtwork(ride), [ride]);
  const lines = React.useMemo(() => splitRecordedPath(ride.line,ride.recordingBreaks), [ride.line,ride.recordingBreaks]);
  const hasDistance = Number.isFinite(ride.meters);
  const hasDuration = Number.isFinite(ride.seconds);
  const top = Number.isFinite(ride.top) ? formatSpeed(ride.top) : 'Unavailable';
  const average = hasDistance && hasDuration && ride.seconds > 0 ? formatSpeed(averageSpeed(ride)) : 'Unavailable';
  const metrics = [
    ['Distance', hasDistance ? formatDistance(ride.meters) : 'Unavailable'],
    ['Duration', hasDuration ? fmtTime(ride.seconds) : 'Unavailable'],
    ['Average speed', average],
    ['Top speed', top],
  ];

  if (page === 'map' && lines.length) {
    return <Playback lines={lines} ride={ride} mapStyle={mapStyle} onReplay={onReplay}/>;
  }
  if (page === 'details') return (
    <ScrollView key="details" contentContainerStyle={ui.list}>
      <Text style={ui.title}>{rideTitle(ride)}</Text>
      <Rewards info={rewards} next={next} ride={ride} areas={areas} request={requestSocial}/>
      <QuickStory ride={ride} zones={zones}/>
      <View style={{flexDirection:'row',gap:6}}>
        <View style={{flex:1}}><Pill label="Ride again" onPress={()=>replan(ride,false)}/></View>
        <View style={{flex:1}}><Pill label="Save route" onPress={()=>replan(ride,true)}/></View>
        <Pill label={ride.pinned?'★':'☆'} onPress={()=>pin(ride)}/>
      </View>
      {garageEnabled&&ride.owner===owner&&bikes.length>0&&<View style={ui.card}><Text style={ui.title}>Motorcycle</Text>
        <ScrollView horizontal><Choices items={bikes.map((b,i)=>(i+1)+' · '+(b.name||b.model))} current={bikes.map((b,i)=>b.id===ride.bikeId?(i+1)+' · '+(b.name||b.model):null)} choose={x=>{const bike=bikes[parseInt(x,10)-1];assign(ride,bike.id===ride.bikeId?null:bike)}}/></ScrollView>
      </View>}
      <Insights key={ride.startedAt} ride={ride} formatSpeed={formatSpeed} clock={fmtTime} zones={zones} rides={rides} owner={owner}/>
      {requestSocial&&ride.owner===owner&&ride.sessions?.map(session=><Results key={session.revision} request={requestSocial} session={session} recording={String(ride.startedAt??ride.date)} summary pending={ride.discoveryPending}/>)}
      {requestSocial && ride.groupRides?.length > 0 && (
        <GroupRideRecap key={ride.startedAt} groups={ride.groupRides} requestSocial={requestSocial} />
      )}
      {requestSocial && ride.encounters && <RideEncounters key={ride.startedAt} ride={ride.startedAt} requestSocial={requestSocial} />}
      {photo && <Image source={{ uri: photo }} accessibilityLabel="Photo from this ride" style={styles.rideMemoryPhoto} resizeMode="cover" />}
    </ScrollView>
  );

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.recap}>
      <Reveal><View style={styles.recapHero}>
        <View style={styles.recapHeroHeader}>
          {editing ? (
        <View style={styles.libraryRow}>
          <Text style={styles.rowTitle}>Ride title</Text>
          <TextInput value={draftTitle} autoFocus editable={!saving} maxLength={60} onChangeText={setDraftTitle}
            accessibilityLabel="Ride title" placeholder="Leave blank to use the default title"
            placeholderTextColor="#aaa" style={styles.placeInput} />
          <Pill label={saving ? 'Saving…' : 'Save title'} primary disabled={saving} onPress={saveTitle} />
          <Pill label="Cancel" disabled={saving} onPress={() => setEditing(false)} />
        </View>
          ) : (
            <View style={[styles.lobbyHeader,{gap:10}]}>
            <Pressable style={{flex:1}} accessibilityRole="button" accessibilityLabel={`Rename ride: ${rideTitle(ride)}`}
              onPress={() => { setDraftTitle(rideTitle(ride)); setEditing(true); }}>
              <Text style={styles.recapTitle} numberOfLines={2}>{rideTitle(ride)}{'\u00a0'}<Text style={styles.rideTitlePencil} accessibilityElementsHidden importantForAccessibility="no">✎</Text></Text>
            </Pressable>
            <Pressable accessibilityLabel="Delete ride" accessibilityRole="button" onPress={onDelete}
              style={{minHeight:44,minWidth:48,alignItems:'center',justifyContent:'center'}}>
              <Text style={{color:ink.danger,fontWeight:'700'}}>Delete</Text>
            </Pressable>
            </View>
          )}
          <Text style={styles.rowDetail}>
            {new Date(ride.startedAt ?? ride.date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
          </Text>
        </View>
        <View style={{gap:5}}>
          <View style={styles.recapEarnings} accessibilityLiveRegion="polite">
            {ride.unlockCount!=null && Number.isFinite(roadCount) && <Text style={styles.recapRoads}>
              +{roadCount.toLocaleString()} {ride.junctionVerification?'verified':'new'} road {roadCount===1?'section':'sections'}
            </Text>}
            {gained>0 && <Text style={styles.recapXP}>+{gained.toLocaleString()} XP</Text>}
          </View>
          {ride.discoveryPending ? <Text style={ui.detail}>Matching new roads…</Text>
            : ride.unlocksIncomplete ? <Text style={ui.detail}>Some roads could not be matched.</Text>
            : status ? <Text style={ui.detail}>{status}</Text> : null}
          <RankProgress rank={rank}/>
        </View>
        {lines.length ? <Pressable accessibilityRole="button" accessibilityLabel="Open ride map and replay"
          disabled={editing} onPress={()=>setPage('map')} style={({pressed})=>({alignSelf:'center',opacity:pressed?0.75:1})}>
          <RecapMap lines={lines} paths={paths} mapStyle={previewStyle}/>
        </Pressable> : <Text style={ui.detail}>No connected GPS path was saved for this ride.</Text>}
      </View></Reveal>
      <View style={styles.recapMetrics}>
        {metrics.map(([label, value]) => (
          <View accessible accessibilityLabel={label+', '+value} key={label} style={[styles.recapStat,stackStats&&{width:'100%'}]}>
            <Text style={styles.recapStatLabel}>{label}</Text>
            <Text style={styles.recapStatValue} adjustsFontSizeToFit={!stackStats} numberOfLines={stackStats?0:1}>{value}</Text>
          </View>
        ))}
      </View>
      {returnGroup && <Pill label="Return to group ride" onPress={returnGroup}/>}
      <Pill primary label="Share ride" onPress={onShare} />
      <Pressable accessibilityRole="button" accessibilityLabel="More ride details and actions" onPress={()=>setPage('details')}
        style={{minHeight:44,justifyContent:'center'}}>
        <Text style={[ui.label,{color:ink.navigation}]}>Ride details &amp; options  ›</Text>
      </Pressable>
    </ScrollView>
  );
}

const RIDE_SHARE_SIZE = 360;
const HISTORY_SHARE_SIZE = 88;
const HISTORY_SHARE_OFFSET = (HISTORY_SHARE_SIZE - RIDE_SHARE_SIZE) / 2;

function HistoryRouteThumbnail({ ride, mapStyle, visible }) {
  const lines = useMemo(() => splitRecordedPath(ride.line,ride.recordingBreaks), [ride.line,ride.recordingBreaks]);
  const paths = useMemo(() => rideArtwork(ride), [ride.line]);
  const photo = ridePhotoUri(ride.photoFile);
  const [failedPhoto, setFailedPhoto] = useState(null);
  if (photo && photo !== failedPhoto) {
    return (
      <View style={styles.historyShareThumbnail} pointerEvents="none"
        accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <RideShareArtwork ride={ride} paths={paths} photo={photo} size={RIDE_SHARE_SIZE}
          onPhotoError={() => setFailedPhoto(photo)} style={styles.historyShareArtwork} />
      </View>
    );
  }
  if (visible && lines.length) return <RecapMap thumbnail lines={lines} paths={paths} mapStyle={mapStyle} />;
  return (
    <View style={[styles.recapTrace, styles.historyMap]} pointerEvents="none">
      <RideLine paths={paths} height="100%" />
    </View>
  );
}

function DeletedRideList({ rides, onRestore }) {
  const [now,setNow] = useState(Date.now);
  const [restoring,setRestoring] = useState(null);
  useEffect(()=>{
    const timer=setInterval(()=>setNow(Date.now()),30000);
    const listener=AppState.addEventListener('change',()=>setNow(Date.now()));
    return ()=>{clearInterval(timer);listener.remove()};
  },[]);
  return <FlatList data={rides.filter(ride=>ride.deletedAt+recoveryWindow>now)} keyExtractor={rideKey}
    contentContainerStyle={styles.libraryList}
    ListHeaderComponent={<Text style={styles.rowDetail}>Recover a ride on this device for 24 hours after deleting it.</Text>}
    ListEmptyComponent={<StateCard title="No deleted rides" />}
    renderItem={({item})=>{
      const expires = item.deletedAt + recoveryWindow;
      const minutes = Math.ceil((expires-now)/60000);
      return <View style={styles.historyCard}>
        <View style={styles.historyCardContent}>
          <Text style={styles.rowTitle}>{rideTitle(item)}</Text>
          <Text style={styles.rowDetail}>{new Date(item.date).toLocaleDateString()} · {formatDistance(item.meters)} · {fmtTime(item.seconds)}</Text>
          <Text style={styles.rowDetail}>Expires in {minutes>=60 ? Math.floor(minutes/60)+'h ' : ''}{minutes%60}m</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={'Restore '+rideTitle(item)}
          style={{minHeight:44,justifyContent:'center'}} disabled={restoring!=null} onPress={async()=>{
            setRestoring(rideKey(item));
            try { await onRestore(item); } finally { setRestoring(null); }
          }}><Text style={[styles.rowTitle,{color:ink.navigation}]}>{restoring===rideKey(item)?'Restoring…':'Restore'}</Text></Pressable>
      </View>;
    }} />;
}

function RideHistory({ onDeleted, deletedCount, filter,updateFilter,rides, selectedRide, onOpen, onMenu, scrollOffset, mapStyle }) {
  const initialOffset = useRef({ x: 0, y: scrollOffset.current }).current;
  const [visibleKeys, setVisibleKeys] = useState(new Set());
  const rows = useMemo(() => rideSections(filtered(rides,filter,rideTitle)).flatMap(([heading, entries]) => [
    { key: `section-${heading}`, heading },
    ...entries.map((ride) => ({ key: rideKey(ride), ride })),
  ]), [rides,filter]);
  const onViewableItemsChanged = useCallback(({ viewableItems }) => {
    setVisibleKeys(new Set(viewableItems.filter(({ item }) => item.ride).map(({ item }) => item.key)));
  }, []);
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 15 }).current;
  return (
    <FlatList data={rows} keyExtractor={(item) => item.key} contentContainerStyle={styles.libraryList}
      contentOffset={initialOffset} scrollEventThrottle={16} onScroll={({ nativeEvent }) => {
        scrollOffset.current = Math.max(0, nativeEvent.contentOffset.y);
      }}
      initialNumToRender={8} windowSize={3} onViewableItemsChanged={onViewableItemsChanged} viewabilityConfig={viewabilityConfig}
      ListHeaderComponent={<>
        <Pressable accessibilityRole="button" style={styles.lobbyHeader} onPress={onDeleted}>
          <Text style={styles.rowTitle}>Deleted rides</Text>
          <Text style={styles.rowDetail}>{deletedCount || ''}  ›</Text>
        </Pressable>
        {rides.length > 0 && <ArchiveFilters rides={rides} format={formatDistance} state={filter} update={updateFilter}/>}
      </>}
      ListEmptyComponent={rides.length?<StateCard title="No matches" detail="Try another date or filter."/>:<StateCard title="Your first ride" detail="Tap Start ride on the map. Your route, stats and newly unlocked roads will appear here." />}
      renderItem={({ item }) => {
        if (!item.ride) return <Text accessibilityRole="header" style={styles.historyHeading}>{item.heading}</Text>;
        const ride = item.ride;
        return (
          <Pressable accessibilityRole="button"
            accessibilityHint="Opens the ride. Use ride options to pin, delete or share."
            accessibilityActions={[{ name: 'options', label: 'Ride options' }]}
            onAccessibilityAction={(event) => { if (event.nativeEvent.actionName === 'options') onMenu(ride); }}
            onPress={() => onOpen(ride)} onLongPress={() => onMenu(ride)}
            style={({ pressed }) => [styles.historyCard, (pressed || (selectedRide && rideKey(ride) === rideKey(selectedRide))) && styles.savedRoutePressed]}>
            <View style={styles.historyCardContent}>
              <Text style={styles.rowTitle}>{rideTitle(ride)}</Text>
              <Text style={styles.rowDetail}>{new Date(ride.date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</Text>
              <Text style={styles.historyMetrics}>{formatDistance(ride.meters)}  ·  {fmtTime(ride.seconds)}</Text>
              {ride.unlockCount != null && <Text style={styles.rowDetail}>{rideRoads(ride)??'–'} {ride.junctionVerification?'verified':'new'} road sections{ride.unlocksIncomplete ? ' (partial)' : ''}</Text>}
            </View>
            <HistoryRouteThumbnail ride={ride} mapStyle={mapStyle} visible={visibleKeys.has(rideKey(ride))} />
          </Pressable>
        );
      }}
    />
  );
}

function RideShareArtwork({ ride, paths, photo, size, onPhotoLoad, onPhotoError, style }) {
  const metrics = [
    ['Distance', Number.isFinite(ride.meters) ? formatDistance(ride.meters) : '–'],
    ['Time', Number.isFinite(ride.seconds) ? fmtTime(ride.seconds) : '–'],
    ['Avg speed', Number.isFinite(ride.meters) && ride.seconds > 0 ? formatSpeed(averageSpeed(ride)) : '–'],
    ['Top speed', Number.isFinite(ride.top) ? formatSpeed(ride.top) : '–'],
  ];
  return (
    <View style={[styles.shareCanvas, { width: size, height: size }, style]}>
      {photo && (
        <Image key={photo} source={{ uri: photo }} style={StyleSheet.absoluteFill} resizeMode="cover"
          onLoad={onPhotoLoad} onError={onPhotoError} />
      )}
      <View style={styles.shareHeading}>
        <Text numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75}
          style={[styles.shareInk, styles.shareTitle]}>{rideTitle(ride)}</Text>
        <View style={styles.shareAccent} />
      </View>
      <View style={styles.shareRoute}>
        <RideLine paths={paths} withPhoto={Boolean(photo)} height="100%" />
      </View>
      <View style={styles.shareStats}>
        {metrics.map(([label, value]) => (
          <View key={label} style={styles.shareStat}>
            <Text numberOfLines={1} adjustsFontSizeToFit
              style={[styles.shareInk, styles.shareMetric]}>{value}</Text>
            <Text style={[styles.shareInk, styles.shareLabel]}>{label}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function PrivacyTrace({ride,zones,size,color}){
  const n=splitRecordedPath(ride.line,ride.recordingBreaks).length;
  const all=rideArtwork(ride,exportZones(zones,ride.line),true);
  return <Svg width={size} height={size} viewBox="0 0 320 244">{all.map((points,i)=><Polyline key={i} points={points} fill="none" stroke={i<n?'#777780':color} strokeWidth={4}/>)}</Svg>
}
function RideShare({ ride, onPhoto, zones, backRef }) {
  const { width } = useWindowDimensions();
  const [photo, setPhoto] = useState(() => ridePhotoUri(ride.photoFile));
  const [photoReady, setPhotoReady] = useState(() => !ridePhotoUri(ride.photoFile));
  const [busy, setBusy] = useState(false);
  const [editingBackground, setEditingBackground] = useState(false);
  const canvas = useRef(null);
  const working = useRef(false);
  useNestedBack(backRef, busy ? () => {} : editingBackground ? () => setEditingBackground(false) : null);
  const paths=useMemo(()=>rideArtwork(ride,exportZones(zones,ride.line)),[ride,zones]);
  const [theme,setTheme]=useState(photo?'Photo':'Midnight');
  const [colour,paint]=useState('Pink');
  const [crop,setCrop]=useState(centreCrop);
  const [aspect,setAspect]=useState(null);
  const [cropping,setCropping]=useState(false);
  const [advanced,setAdvanced]=useState(false);
  const [full,expand]=useState(false),[mask,inspect]=useState(false);
  const palette={Pink:'#FF2D95',Blue:'#46D7FF',Mint:'#51F5B6',Gold:'#FFBD54'};
  const templateKey='rideCard:'+(ride.owner||'local');
  const changed=useRef(false);
  useEffect(()=>{let active=true;AsyncStorage.getItem(templateKey).then(raw=>{
    if(!raw||!active||changed.current)return;
    const v=JSON.parse(raw);if(['Midnight','Paper','Transparent','Photo'].includes(v.theme)&&(v.theme!=='Photo'||photo)){
      setTheme(v.theme);if(v.theme!=='Photo')setPhotoReady(true);
    }
    if(v.colour in palette)paint(v.colour);if(v.format==='Story')setFormat('Story');
  }).catch(()=>{});return()=>{active=false}},[]);
  const remember=values=>{changed.current=true;AsyncStorage.setItem(templateKey,JSON.stringify({theme,format,colour,...values})).catch(()=>{})};
  const [format,setFormat]=useState('Square');
  const story=format==='Story';
  const stats=statsFor({...ride,unlockCount:ride.unlockCount==null?null:rideRoads(ride)},formatDistance,formatSpeed);
  if(ride.bike)stats.push(['Bike',ride.bike]);
  const group=ride.sessions?.find(s=>s.name)?.name;
  if(group)stats.push(['Group',group]);
  const [visible,setVisible]=useState(['Distance','Duration','New roads']);
  const animate=async(video=false)=>{
    if(working.current||!zones||!paths.length)return;
    working.current=true;
    setBusy(true);
    try{await shareReplay(paths,story,video)}catch{Alert.alert('Could not share replay','Try again or share a still image.')}
    finally{working.current=false;setBusy(false)}
  };
  const size = Math.min(width - 32, RIDE_SHARE_SIZE);

  const chooseBackgroundPhoto = async (fromCamera) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      if (fromCamera) {
        const { granted } = await ImagePicker.requestCameraPermissionsAsync();
        if (!granted) {
          Alert.alert('Camera access needed', 'Allow camera access in Settings to take a background photo.');
          return;
        }
      }
      const options = { mediaTypes: ['images'], quality: 0.85, allowsEditing: false };
      const result = fromCamera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      if (!result.canceled && result.assets[0]?.uri) {
        setCrop(centreCrop);
        setAspect(null);
        setAdvanced(false);
        setPhotoReady(false);
        remember({theme:'Photo'});setTheme('Photo');
        const snapshot = result.assets[0].uri;
        try {
          setPhoto(await onPhoto(snapshot));
        } catch {
          setPhoto(snapshot);
          Alert.alert('Photo could not be saved to the recap', 'You can still use it for this share card.');
        }
      }
    } catch {
      Alert.alert(fromCamera ? 'Could not open camera' : 'Could not open photo library', 'Try again, or share with a transparent background.');
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  const exportPng = async (download) => {
    if (!zones || working.current || !photoReady) return;
    working.current = true;
    setBusy(true);
    let uri,raw;
    try {
      if (download && Platform.OS === 'ios') {
        const { granted } = await MediaLibrary.requestPermissionsAsync(true);
        if (!granted) {
          Alert.alert('Photos access needed', 'Allow JOYRYDE to add photos in Settings, then try again.');
          return;
        }
      }
      if (!download && !(await Sharing.isAvailableAsync())) {
        Alert.alert('Sharing unavailable', 'This device does not support the share sheet.');
        return;
      }
      raw = await captureRef(canvas.current, { format: 'png', useRenderInContext: true });
      uri=(await manipulateAsync(raw,[{resize:{width:1080,height:story?1920:1080}}],{format:SaveFormat.PNG})).uri;
      if (download) {
        if (Platform.OS === 'android') {
          const storage = FileSystem.StorageAccessFramework;
          const folder = await storage.requestDirectoryPermissionsAsync();
          if (!folder.granted) return;
          const data = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
          const destination = await storage.createFileAsync(folder.directoryUri, `JOYRYDE-${Date.now()}.png`, 'image/png');
          try {
            await storage.writeAsStringAsync(destination, data, { encoding: FileSystem.EncodingType.Base64 });
          } catch (error) {
            await storage.deleteAsync(destination, { idempotent: true }).catch(() => {});
            throw error;
          }
        } else {
          await MediaLibrary.saveToLibraryAsync(uri);
        }
        Alert.alert('Ride card saved', Platform.OS === 'ios' ? 'Find your PNG in Photos.' : 'Your PNG was saved to the folder you chose.');
        return;
      }
      await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Share ride' });
    } catch {
      Alert.alert(download ? 'Could not save ride card' : 'Could not share ride', 'Try again.');
    } finally {
      if(raw)releaseCapture(raw);
      if(uri)await FileSystem.deleteAsync(uri,{idempotent:true}).catch(()=>{});
      working.current = false;
      setBusy(false);
    }
  };

  const fullSize=Math.max(80,Math.min(width-24,(useWindowDimensions().height-210)*(story?9/16:1)));
  const card=(dimension,frame=crop)=><ShareCard crop={frame} aspect={aspect} theme={theme} story={story} title={rideTitle({...ride,defaultTitle:null})} stats={stats.filter(([name])=>visible.includes(name))}
    photo={photo} size={dimension} onLoad={event=>{
      const source=event.nativeEvent.source;
      if(source?.width && source.height) setAspect(source.width/source.height);
      else Image.getSize(photo,(w,h)=>setAspect(w/h),()=>{});
      setPhotoReady(true);
    }} onError={()=>{setPhoto(null);setPhotoReady(true);setTheme('Midnight');Alert.alert('Photo unavailable')}}>
    {paths.length>0&&<View style={{flex:1}}><RideLine colour={palette[colour]} paths={paths} withPhoto={theme==='Photo'||theme==='Transparent'} height="100%"/></View>}
  </ShareCard>;
  return (
    <ScrollView contentContainerStyle={styles.libraryList}>
      {!zones ? <StateCard title="Sharing paused" detail="Check Settings → Privacy." /> :
        <Text style={ui.detail}>{paths.length ? 'Start and finish hidden within 250 m. Privacy zones applied.' : 'Route hidden.'} Check your photo and title before sharing.</Text>}
      <Pressable accessibilityRole="button" accessibilityLabel="Full preview" disabled={busy} onPress={()=>expand(true)} style={styles.sharePreview}>
        <View ref={canvas} collapsable={false} style={{width:size,height:story?size*16/9:size}}>{card(size)}</View>
      </Pressable>
      {cropping && <PhotoCrop size={fullSize} story={story} aspect={aspect} initial={crop} render={card}
        cancel={()=>setCropping(false)} save={value=>{setCrop(value);setCropping(false)}}/>}
      <Modal visible={full||mask} animationType="fade" onRequestClose={()=>{expand(false);inspect(false)}}>
        <SafeAreaView style={{flex:1,backgroundColor:ink.canvas,alignItems:'center',justifyContent:'center',gap:14}}>
          {mask?<><Text style={ui.title}>Private preview only</Text>
          <Text style={ui.detail}>Grey is hidden. Colour is shared.</Text>
          <PrivacyTrace ride={ride} zones={zones} size={width-30} color={palette[colour]}/></>:
          <View style={{width:fullSize,height:story?fullSize*16/9:fullSize,overflow:'hidden'}}>{card(fullSize)}</View>}
          <Pill label="Close" onPress={()=>{expand(false);inspect(false)}}/>
        </SafeAreaView>
      </Modal>
      <View style={{ alignItems: 'stretch', gap: 8 }}>
        {editingBackground ? <>
          {theme==='Photo' && photo && <Pill label="Crop photo" primary disabled={busy||!aspect} onPress={()=>setCropping(true)}/>}
          <Pill label={photo?'Change photo':'Add photo'} disabled={busy} onPress={()=>Alert.alert('Ride photo',undefined,[
            {text:'Photo library',onPress:()=>chooseBackgroundPhoto(false)},
            {text:'Camera',onPress:()=>chooseBackgroundPhoto(true)},
            {text:'Cancel',style:'cancel'},
          ])}/>
          <Pill label={advanced?'Fewer options':'More options'} disabled={busy} onPress={()=>setAdvanced(v=>!v)}/>
          {advanced && <>
      <Choices items={['Square','Story']} current={format} choose={v=>{remember({format:v});if(v!==format)setCrop(centreCrop);setFormat(v)}} disabled={busy}/>
      <Choices items={['Midnight','Paper',...(photo?['Photo']:[]),'Transparent']} current={theme} disabled={busy}
        choose={value=>{if(value!==theme){remember({theme:value});setPhotoReady(value!=='Photo');setTheme(value)}}}/>
          <Choices items={Object.keys(palette)} current={colour} choose={v=>{paint(v);remember({colour:v})}}/>
          <Text style={ui.detail}>Visible stats</Text>
          <Choices items={stats.map(([label])=>label)} disabled={busy} current={visible} choose={label=>setVisible(old=>old.includes(label)?old.filter(x=>x!==label):[...old,label])}/>
            <Pill label="Privacy check" disabled={!zones||busy} onPress={()=>inspect(true)}/>
      {paths.length>0&&<Pill label="Share route replay · MP4" disabled={busy||!zones} onPress={()=>animate(true)}/>}
      {paths.length>0&&<Pill label="Share route replay · GIF" disabled={busy||!zones} onPress={()=>animate()}/> }
          </>}
          <Pill label="Done" disabled={busy} onPress={()=>{setAdvanced(false);setEditingBackground(false)}}/>
        </> : <>
          <Pill label="Edit" disabled={busy} onPress={()=>setEditingBackground(true)}/>
        <Pill label="Download" disabled={!zones || busy || !photoReady} onPress={() => exportPng(true)} />
        <Pill label="Share" primary disabled={!zones || busy || !photoReady} onPress={() => exportPng(false)} />
        </>}
      </View>
    </ScrollView>
  );
}

function PhotoCrop({size,story,aspect,initial,render,cancel,save}) {
  const height = story ? size*16/9 : size;
  const [crop,display] = useState(initial);
  const latest = useRef(initial);
  const gesture = useRef(null);
  const origin = useRef({x:0,y:0});
  const update = value => { latest.current=value; display(value); };
  const touch = ({nativeEvent:e}, reset=false) => {
    const [a,b] = e.touches;
    if (!a) { gesture.current=null; return; }
    const point = {
      x:(a.pageX+(b??a).pageX)/2-origin.current.x-size/2,
      y:(a.pageY+(b??a).pageY)/2-origin.current.y-height/2,
      span:b?Math.hypot(a.pageX-b.pageX,a.pageY-b.pageY):0,
      count:e.touches.length,
    };
    const start = gesture.current;
    if (reset || !start || start.point.count!==point.count) {
      gesture.current={point,crop:latest.current};
    } else {
      update(moveCrop(start.crop,start.point,point,aspect,size,height));
    }
  };
  return <Modal animationType="fade" onRequestClose={cancel}>
    <SafeAreaView style={{flex:1,backgroundColor:ink.canvas,alignItems:'center',justifyContent:'center',gap:16}}>
      <Text style={ui.detail}>Drag to move · Pinch to zoom</Text>
      <View style={{width:size,height,overflow:'hidden'}} onStartShouldSetResponder={()=>true}
        onResponderGrant={event=>{
          const e=event.nativeEvent;
          origin.current={x:e.pageX-e.locationX,y:e.pageY-e.locationY};
          touch(event,true);
        }}
        onResponderStart={event=>touch(event,true)} onResponderMove={event=>touch(event)}
        onResponderEnd={event=>touch(event,true)} onResponderTerminationRequest={()=>false}>
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>{render(size,crop)}</View>
      </View>
      <View style={{flexDirection:'row',gap:10}}>
        <RoundBtn label="Cancel" onPress={cancel}/>
        <RoundBtn label="Reset" onPress={()=>update(centreCrop)}/>
        <RoundBtn label="Done" active onPress={()=>save(latest.current)}/>
      </View>
    </SafeAreaView>
  </Modal>;
}

// Persist only turns produced by the public meetup calculation. Turn coordinates
// are indices into that geometry, never coordinates from a rider's approach.
function courseTurns(lines,steps){
  const vertices=new Map();
  lines.forEach((line,i)=>line.forEach((p,j)=>vertices.set(p,[i,j])));
  return steps?.flatMap(step=>{
    const vertex=vertices.get(step.point);
    return vertex ? [[...vertex,step.type||'',step.text]] : [];
  });
}
function coursePlan(route){
  if(!Array.isArray(route.turns)||!route.turns.length)return;
  const offsets=routeOffsets(route.lines);
  const steps=[];
  for(const turn of route.turns){
    if(!Array.isArray(turn))return;
    const [i,j,type,text]=turn;
    if(!Number.isInteger(i)||!Number.isInteger(j)||typeof type!=='string'||typeof text!=='string'||!text||text.length>600)return;
    const meters=offsets[i]?.[j];
    if(!Number.isFinite(meters)||meters<(steps.at(-1)?.meters??0))return;
    steps.push({point:route.lines[i][j],meters,type,text});
  }
  return {lines:route.lines,seconds:route.seconds,steps};
}
function sharedRoutePayload(route,publicCourse=false) {
  if (!route || typeof route.name !== 'string' || !route.name.trim()) return null;
  const validPoint = (point) => Array.isArray(point) && point.length === 2 &&
    point.every(Number.isFinite) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90;
  const lines = route.lines ?? [route.line];
  if (!Array.isArray(lines) || !lines.length ||
      !lines.every((line) => Array.isArray(line) && line.length >= 2 && line.every(validPoint))) return null;
  const waypoints = route.waypoints ?? [lines[0][0], lines.at(-1).at(-1)];
  if (!Array.isArray(waypoints) || waypoints.length < 2 || !waypoints.every(validPoint)) return null;
  const shared = {
    name: route.name.trim().slice(0, 160),
    originLabel: route.originType === 'current' ? 'Route start'
      : typeof route.originLabel === 'string' ? route.originLabel.slice(0, 160) : 'Shared starting point',
    originType: 'fixed',
    lines,
    waypoints,
    ...(Array.isArray(route.waypointLabels) && { waypointLabels: waypoints.map((_, index) =>
      typeof route.waypointLabels[index] === 'string' ? route.waypointLabels[index].trim().slice(0, 160) : null) }),
    seconds: Number.isFinite(route.seconds) && route.seconds >= 0 ? route.seconds : 0,
    meters: Number.isFinite(route.meters) && route.meters >= 0 ? route.meters : 0,
    loop: route.loop === true,
    avoidTolls: route.avoidTolls === true,
    mode: route.mode === 'explore' ? 'explore' : 'direct',
  };
  if(publicCourse&&route.turns?.length&&coursePlan(route)){
    shared.turns=route.turns;
    if(JSON.stringify(shared).length>200000)delete shared.turns;
  }
  return JSON.stringify(shared).length <= 200000 ? shared : null;
}

// Rebuild from public stops. Never forward a saved approach, origin labels or personal routing history.
async function prepareGroupRoute(source, meetup) {
  const route = sharedRoutePayload(source);
  if (!route || !meetup?.point) throw new Error('Choose a public meetup first.');
  return preparePublicCourse(route, meetup, [meetup.point, ...publicStops(route, meetup)]);
}

function publicStops(route, meetup) {
  const first = route.waypoints[0];
  const meetupIndex = route.waypoints.slice(0, -1).findIndex(point => distM(point, meetup.point) < 50);
  const stops = route.waypoints.slice(Math.max(0, meetupIndex) + 1);
  if (route.loop || distM(first, stops.at(-1)) < 50) stops[stops.length - 1] = meetup.point;
  return stops;
}

async function preparePublicCourse(route, meetup, points) {
  const stops = points.slice(1);
  if (stops.some((point,i) => distM(point,points[i])<10)) throw Error('Choose distinct locations for consecutive stops.');
  const { lines, seconds, legs, steps } = route.mode==='explore' && points.length===2
    ? await planDirectionsRoute(points[0],stops,false,{mode:'explore',avoidTolls:route.avoidTolls,unlockedLines:[]})
    : await planRoadRoute(points, false, stops.length > 1, route.avoidTolls);
  if (!lines?.length || distM(lines[0][0], meetup.point) > 150) {
    throw new Error('Choose a meetup closer to an accessible road.');
  }
  const result = sharedRoutePayload({
    name: route.loop ? 'Group loop' : 'Group ride', originLabel: meetup.label,
    // Only label stops using public routing results. Saved titles may contain private addresses.
    waypointLabels: points.map((_,i)=>i===0?meetup.label:
      legs?.length===points.length-1 ? [...(legs[i-1].steps||[])].reverse().find(s=>s.name)?.name : null),
    originType: 'fixed', waypoints: points, lines, seconds, meters: routeOffsets(lines).at(-1).at(-1), loop: route.loop,
    avoidTolls: route.avoidTolls, mode: 'direct', turns:courseTurns(lines,steps),
  },true);
  if (!result) throw new Error('Could not prepare this group route. Try a shorter route.');
  return result;
}

function defaultGroupDeparture() {
  const departure = new Date(Date.now() + 60 * 60 * 1000);
  departure.setSeconds(0, 0);
  return departure;
}

function OptionalDeparture({ value, onChange, disabled }) {
  return <>
    <View style={styles.lobbyHeader}>
      <Text style={styles.rowTitle}>Set time</Text>
      <Switch accessibilityLabel="Set time" value={!!value} disabled={disabled}
        onValueChange={enabled => onChange(enabled ? defaultGroupDeparture() : null)} />
    </View>
    {value && <DeparturePicker value={value} onChange={onChange} disabled={disabled} live />}
  </>;
}

function DeparturePicker({ value, onChange, disabled, live=false }) {
  const [draft, setDraft] = useState(null);
  const openPicker = () => {
    const initial = value && value.getTime() > Date.now() ? value : defaultGroupDeparture();
    if (Platform.OS === 'ios') {
      setDraft(live ? value : initial);
      if (live) onChange(initial);
      return;
    }
    DateTimePickerAndroid.open({
      value: initial,
      mode: 'date',
      minimumDate: new Date(),
      onChange: (dateEvent, day) => {
        if (dateEvent.type !== 'set' || !day) return;
        day.setHours(initial.getHours(), initial.getMinutes(), 0, 0);
        DateTimePickerAndroid.open({
          value: day,
          mode: 'time',
          onChange: (timeEvent, time) => {
            if (timeEvent.type !== 'set' || !time) return;
            day.setHours(time.getHours(), time.getMinutes(), 0, 0);
            onChange(day);
          },
        });
      },
    });
  };

  return (
    <>
      <Pill label={value ? value.toLocaleString(undefined, {
        weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
      }) : 'Choose departure date and time'} disabled={disabled} onPress={openPicker} />
      {draft && <>
        <DateTimePicker value={live ? value : draft} disabled={disabled} mode="datetime" display="spinner" themeVariant="dark"
          minimumDate={new Date()} onChange={(_, date) => { if (date && !disabled) (live ? onChange : setDraft)(date); }} />
        <View style={styles.previewActionRow}>
          <Pill label="Cancel" disabled={disabled} onPress={() => { if(live) onChange(draft); setDraft(null); }} />
          <Pill label="Set departure" primary disabled={disabled} onPress={() => { if(!live) onChange(draft); setDraft(null); }} />
        </View>
      </>}
    </>
  );
}

function meetupLabel(route, index) {
  if (route.waypointLabels?.[index]) return route.waypointLabels[index];
  if (index === 0) return route.originLabel || 'Route start';
  if (index === route.waypoints.length - 1) return route.loop ? 'Loop finish' : route.name;
  return `Stop ${index} · ${route.waypoints[index].slice().reverse().map((value) => value.toFixed(4)).join(', ')}`;
}

function groupMeetup(plan, route) {
  if (plan.meetup) return plan.meetup;
  const point = route?.waypoints[plan.meetup_index];
  return point ? { point, label: meetupLabel(route, plan.meetup_index), legacy: true } : null;
}

function MeetupPicker({ value, onChange, onCurrentMeetup, near, cache, busy }) {
  const [searching, setSearching] = useState(false);
  const [changing, setChanging] = useState(false);
  if (value && !changing) return <View style={styles.lobbyHeader}>
    <View style={{flex:1}}><Text style={styles.rowDetail}>Meetup</Text>
      <Text style={styles.rowTitle}>{value.source==='current'?'My location':value.label}</Text></View>
    <RoundBtn label="Change" disabled={busy} onPress={()=>{if(!busy){setChanging(true);onChange(null)}}}/>
  </View>;
  return (
    <>
      <Text style={styles.rowDetail}>Meetup point</Text>
      <View style={styles.previewActionRow}>
        <PreviewToggle label="My location" active={!searching && value?.source === 'current'}
          disabled={busy} onPress={() => {
            const here = onCurrentMeetup();
            if (!here) return;
            setSearching(false); setChanging(false);
            onChange(here);
          }} />
        <PreviewToggle label="Search for a spot" active={searching || value?.source === 'search'}
          disabled={busy} onPress={() => setSearching(true)} />
      </View>
      {searching && <PlaceSearch cache={cache} near={near} title="Search meetup spots"
        placeholder="Search a place or address" autoFocus disabled={busy} onSelect={(place) => {
          if (!place) return;
          onChange({ label: place.label.trim().slice(0, 160), point: place.point, source: 'search' });
          setSearching(false); setChanging(false);
        }} />}
      {value && <Text style={styles.rowTitle}>{value.source === 'current' ? 'My location' : value.label}</Text>}
      {value?.source === 'current' && <Text style={styles.rowDetail}>Saves this spot with your invite.</Text>}
    </>
  );
}

const RSVP_LABELS = { going: 'Going', maybe: 'Maybe', declined: 'Can’t make it' };

function GroupRidePlan({ backRef, plan, findingGps, cancelGps, requestSocial, onUpdate, onOpenRoute, onMeetup, onCancelled, placeSearchCache, near, onCurrentMeetup, onJoin, onManageLive, isLive }) {
  const [updating, setBusy] = useState(false);
  const busy = updating || findingGps;
  const [error, setError] = useState('');
  const pending = useRef(false);
  const [edit, setEdit] = useState(null);
  useNestedBack(backRef, edit ? () => setEdit(null) : null);
  const route = sharedRoutePayload(plan.route,true);
  const meetup = groupMeetup(plan, route);
  const departed = Date.parse(plan.departure_at) <= Date.now();
  const changePlan = async (action, args) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await requestSocial(action, args);
      if (!result) throw new Error('This group ride is no longer available.');
      if (action === 'groupRide:cancel') onCancelled();
      else {
        onUpdate({ ...result, inviteId: plan.inviteId });
        setEdit(null);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const confirmCancellation = () => Alert.alert('Cancel group ride?', 'This removes the ride for everyone you invited and alerts riders who enabled notifications.', [
    { text: 'Keep ride', style: 'cancel' },
    { text: 'Cancel ride', style: 'destructive', onPress: () => changePlan('groupRide:cancel', { group_id: plan.group_id }) },
  ]);

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.libraryList}>
      <View style={[styles.libraryRow, styles.groupRideCard]}>
        <Text style={styles.rowTitle}>{route?.name ?? 'Group ride'}</Text>
        <Text style={styles.rowDetail}>{plan.is_host ? 'You’re hosting' : `Hosted by @${plan.host}`}</Text>
        <Text style={styles.savedRouteAddress}>{new Date(plan.departure_at).toLocaleString(undefined, {
          weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
        })}</Text>
        {meetup && <Text style={styles.rowDetail}>Meetup · {meetup.label}</Text>}
      </View>
      {error ? <Text accessibilityLiveRegion="polite" style={styles.rowDetail}>{error}</Text> : null}
      {!plan.is_host && !departed && <View style={styles.previewActionRow}>
        <PreviewToggle label="Going" active={plan.rsvp === 'going'} disabled={busy} onPress={() => changePlan('groupRide:reply', { id: plan.inviteId, rsvp: 'going' })} />
        <PreviewToggle label="Maybe" active={plan.rsvp === 'maybe'} disabled={busy} onPress={() => changePlan('groupRide:reply', { id: plan.inviteId, rsvp: 'maybe' })} />
        <PreviewToggle label="Can’t make it" active={plan.rsvp === 'declined'} disabled={busy} onPress={() => changePlan('groupRide:reply', { id: plan.inviteId, rsvp: 'declined' })} />
      </View>}
      {plan.is_host && <View style={styles.libraryRow}>
        <Text style={styles.rowTitle}>RSVPs</Text>
        {(plan.guests ?? []).map((guest) => (
          <Text key={guest.handle} style={styles.rowDetail}>
            @{guest.handle} · {RSVP_LABELS[guest.rsvp] ?? 'Awaiting reply'}
          </Text>
        ))}
      </View>}
      {findingGps ? <Pill label="Finding your location… Cancel" onPress={cancelGps} /> :
        <Pill label={isLive ? 'Manage live group' : 'Join group ride'} primary disabled={busy || Boolean(edit)}
          onPress={() => isLive ? onManageLive() : onJoin(plan)} />}
      {meetup && (plan.is_host || plan.rsvp === 'going') && <Pill label="Directions to meetup"  disabled={busy} onPress={() => onMeetup(plan)} />}
      {route && <Pill label="Open ride route" disabled={busy} onPress={() => onOpenRoute(route)} />}
      {plan.is_host && route && !edit && <Pill label="Edit meetup or departure" disabled={busy}
        onPress={() => setEdit({ departure: new Date(plan.departure_at), meetup })} />}
      {edit && route && <View style={[styles.libraryRow, styles.groupRideCard]}>
        <Text style={styles.rowTitle}>Meetup and departure</Text>
        <MeetupPicker value={edit.meetup} onCurrentMeetup={onCurrentMeetup} near={near} cache={placeSearchCache}
          busy={busy} onChange={(spot) => setEdit((current) => ({ ...current, meetup: spot }))} />
        <DeparturePicker value={edit.departure} disabled={busy}
          onChange={(departure) => setEdit((current) => ({ ...current, departure }))} />
        {edit.departure.getTime() <= Date.now() && <Text style={styles.rowDetail}>Choose a departure in the future.</Text>}
        <Pill label="Save changes" primary disabled={busy || !edit.meetup || edit.departure.getTime() <= Date.now() ||
          (edit.departure.getTime() === Date.parse(plan.departure_at) &&
            edit.meetup?.label === meetup?.label && JSON.stringify(edit.meetup?.point) === JSON.stringify(meetup?.point))}
          onPress={() => changePlan('groupRide:edit', {
            group_id: plan.group_id, departure_at: edit.departure.toISOString(),
            ...(edit.meetup?.legacy || !edit.meetup ? { meetup_index: plan.meetup_index } : { meetup: edit.meetup }),
          })} />
        <Pill label="Discard changes" disabled={busy} onPress={() => setEdit(null)} />
      </View>}
      {plan.is_host && !edit && <Pill label="Cancel group ride" destructive disabled={busy} onPress={confirmCancellation} />}
    </ScrollView>
  );
}

function SharedRoutesPanel({ route, requestSocial, onOpen, onRefreshNotices }) {
  const [rows, setRows] = useState([]);
  const [recipient, setRecipient] = useState(null);
  const [friendSearch, setFriendSearch] = useState('');
  const [addingFriend, setAddingFriend] = useState(false);
  const [friendHandle, setFriendHandle] = useState('');
  const cleanHandle = friendHandle.trim().replace(/^@/, '').toLowerCase();
  const canAddFriend = /^[a-z0-9_]{3,24}$/.test(cleanHandle);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [sent, setSent] = useState(false);
  const pending = useRef(false);
  const request = useRef(requestSocial);
  request.current = requestSocial;
  const refresh = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      const entries = await request.current(route ? 'list' : 'sharedRoute:list');
      setRows(entries.filter(entry => route ? entry.status === 'friend' : !entry.group_id));
      setLoaded(true);
    } catch (error) {
      setMessage(error.message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, [route]);

  useEffect(() => { void refresh(); }, [refresh]);

  const update = async (action, args) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      await request.current(action, args);
      if (action === 'request') {
        setFriendHandle('');
        setAddingFriend(false);
        setMessage('Friend request sent. Refresh this list after they accept.');
      } else if (action === 'sharedRoute:send') {
        setSent(true);
        setMessage(`Route sent to @${recipient.handle}.`);
      } else {
        setRows((current) => current.filter(({ id }) => id !== args.id));
        void onRefreshNotices();
      }
    } catch (error) {
      setMessage(error.message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const search = friendSearch.trim().replace(/^@/, '').toLowerCase();
  const showSend = Boolean(route && !sent && rows.length > 0);
  const matchingFriends = showSend ? rows.filter(({ handle }) => handle.toLowerCase().includes(search)) : [];
  return (
    <KeyboardAvoidingView style={styles.invitePanel} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.libraryList}>
        {route && <View style={styles.libraryRow}>
          <Text style={styles.rowTitle}>{route.name}</Text>
          <Text style={styles.rowDetail}>Your friend will see the starting point and route on their map.</Text>
        </View>}
        {message ? <Text accessibilityLiveRegion="polite" style={styles.rowDetail}>{message}</Text> : null}
        {!loaded && busy && <ActivityIndicator color={PINK} />}
        {!busy && !loaded && <Pill label="Retry" onPress={refresh} />}
        {loaded && !rows.length && <Text style={styles.rowDetail}>{route ? 'Your friend needs to accept your request before you can send an invite.' : 'No shared routes yet.'}</Text>}
        {route && loaded && !sent && !rows.length && <>
          {addingFriend ? <>
            <TextInput style={styles.placeInput} accessibilityLabel="Friend username" placeholder="Enter @username"
              placeholderTextColor="#aaa" autoCapitalize="none" autoCorrect={false} autoFocus maxLength={25}
              value={friendHandle} onChangeText={setFriendHandle} editable={!busy} />
            <Pill label="Send friend request" primary disabled={busy || !canAddFriend}
              onPress={() => update('request', { handle: cleanHandle })} />
          </> : <Pill label="Add friend" primary disabled={busy} onPress={() => setAddingFriend(true)} />}
          <Pill label="Refresh friends" disabled={busy} onPress={refresh} />
        </>}
        {showSend && <>
          <Text accessibilityRole="header" style={styles.rowTitle}>Send to a friend</Text>
          <TextInput style={styles.placeInput} accessibilityLabel="Search friends by username" placeholder="Search friends"
            placeholderTextColor="#aaa" autoCapitalize="none" autoCorrect={false} value={friendSearch}
            onChangeText={setFriendSearch} editable={!busy} returnKeyType="search" />
          {!matchingFriends.length && <Text style={styles.rowDetail}>No friends match that username.</Text>}
        </>}
        {showSend && matchingFriends.map((entry) => (
          <Pressable key={entry.user_id} accessibilityRole="radio"
            accessibilityState={{ checked: recipient?.user_id === entry.user_id }}
            disabled={busy} onPress={() => setRecipient(entry)}
            style={[styles.libraryRow, recipient?.user_id === entry.user_id && styles.sharedRouteSelected]}>
            <Text style={styles.rowTitle}>@{entry.handle}{recipient?.user_id === entry.user_id ? '  ✓' : ''}</Text>
          </Pressable>
        ))}
        {!route && rows.map((entry) => {
          const preview = sharedRoutePayload(entry.route);
          return (
            <View key={entry.id} style={styles.libraryRow}>
              <Text style={styles.rowTitle}>{preview?.name ?? 'Route unavailable'}</Text>
              <Text style={styles.rowDetail}>
                Shared route{entry.read_at === null ? ' · Unread' : ''}
              </Text>
              <Text style={styles.rowDetail}>From @{entry.handle} · {new Date(entry.departure_at ?? entry.created_at).toLocaleString()}</Text>
              <View style={styles.previewActionRow}>
                {preview && <Pill label="View route" primary disabled={busy} onPress={() => onOpen(entry.id)} />}
                <Pill label="Dismiss" disabled={busy} onPress={() => update('sharedRoute:dismiss', { id: entry.id })} />
              </View>
            </View>
          );
        })}
        {!route && loaded && <Pill label="Refresh" disabled={busy} onPress={refresh} />}
      </ScrollView>
      {showSend && <View style={styles.inviteFooter}>
        <Pill label={busy ? 'Sending…' : 'Send route'} primary disabled={busy || !recipient}
          onPress={() => update('sharedRoute:send', { recipient: recipient.user_id, route })} />
      </View>}
    </KeyboardAvoidingView>
  );
}

function isSameSavedRoute(route, preview) {
  const first = route.waypoints;
  const second = preview.waypoints;
  if (!first?.length || !second?.length || Boolean(route.loop) !== Boolean(preview.loop)) return false;
  if (route.loop) {
    return first.length === second.length && first.every((point, index) => distM(point, second[index]) <= 40);
  }
  const addressRoute = first.length === 2 && second.length === 2 && !/^Route \d+$/.test(route.name ?? '');
  if (!addressRoute) return false;
  if ((route.originType === 'fixed' || preview.originType === 'fixed') && distM(first[0], second[0]) > 40) return false;
  const sameAddress = searchName(route.name ?? '') === searchName(preview.name ?? '');
  return distM(first.at(-1), second.at(-1)) <= (sameAddress ? 40 : 8);
}

function PreviewToggle({ label, active, disabled, onPress, role = 'switch' }) {
  return (
    <Pressable accessibilityRole={role}
      accessibilityState={role === 'tab' ? { selected: Boolean(active), disabled } : { checked: Boolean(active), disabled }}
      disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.previewToggle, active && styles.directionSegmentSelected, (pressed || disabled) && { opacity: 0.7 }]}>
      <Text style={[styles.directionSegmentText, active && styles.directionSegmentTextSelected]}>{label}</Text>
    </Pressable>
  );
}

function SaveRouteButton({ onPress, busy, disabled, saved }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={saved ? 'Route saved' : 'Save route'}
      accessibilityState={{ disabled: Boolean(busy || disabled || saved), busy: Boolean(busy) }}
      disabled={busy || disabled || saved} onPress={onPress}
      style={({ pressed }) => [styles.saveRouteIconButton, (pressed || disabled) && { opacity: 0.65 }]}>
      {busy ? <ActivityIndicator size="small" color="#fff" /> : (
        <Svg width={22} height={22} viewBox="0 0 24 24">
          <Path d="M5 3h12l4 4v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M7 3v6h9V3 M7 21v-7h10v7"
            fill="none" stroke={saved ? '#ffd54d' : '#fff'} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      )}
    </Pressable>
  );
}

function RoundBtn({ label, onPress, active, disabled }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.round, active && { borderColor: PINK }]}>
      <Text style={styles.roundText}>{label}</Text>
    </Pressable>
  );
}
function EndRideActions({ onEnd, dismiss }) {
  return <>
    <Text style={styles.rowDetail}>Deleted rides can be recovered for 24 hours in Ride history.</Text>
    <Pressable onPress={()=>onEnd(false)} accessibilityRole="button" style={styles.rideEndSave}>
      <Text style={styles.rideEndSaveText}>End and save ride</Text>
    </Pressable>
    <Pressable accessibilityRole="button" onPress={()=>onEnd(true)} style={styles.rideEndKeep}>
      <Text style={[styles.rideEndKeepText,{color:ink.danger}]}>Delete ride</Text>
    </Pressable>
    <Pressable accessibilityLabel="Dismiss and keep recording" accessibilityRole="button"
      style={{position:'absolute',top:2,right:2,width:44,height:44,justifyContent:'center',alignItems:'center'}} onPress={dismiss}>
      <Text style={[styles.rowTitle,{fontSize:24}]}>×</Text>
    </Pressable>
  </>;
}

function Pill({ label, onPress, primary, destructive, style, disabled = false }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={primary ? () => { feedback(); onPress?.(); } : onPress}
      style={[styles.pill, primary && !destructive && styles.pillPrimary, style, disabled && { opacity: 0.5 }]}>
      <Text style={[styles.pillText, primary && { color: ink.onAccent }, destructive && styles.pillDestructive]}>{label}</Text>
    </Pressable>
  );
}
function speedometerReading(metersPerSecond) {
  const speed = display.speedValue(Number.isFinite(metersPerSecond)?metersPerSecond:0);
  const dialMax = useMiles ? 90 : 140;
  return { speed: Math.round(speed), fill: Math.min(1, speed / dialMax) };
}

const SPEEDOMETER_SIZE = 132;

function speedometerArc(fill) {
  const center = SPEEDOMETER_SIZE / 2;
  const radius = 49;
  const angle = 135 * Math.PI / 180;
  const sweep = Math.PI * 1.5 * fill;
  const point = (radians) => `${center + radius * Math.cos(radians)} ${center + radius * Math.sin(radians)}`;
  return `M ${point(angle)} A ${radius} ${radius} 0 ${sweep > Math.PI ? 1 : 0} 1 ${point(angle + sweep)}`;
}

function RideSpeedometer({ speed: metersPerSecond, expanded, onToggleStats }) {
  const { speed, fill } = speedometerReading(metersPerSecond);
  const hasSpeed = metersPerSecond != null;
  const speedLabel = hasSpeed ? `Current speed ${speed} ${useMiles ? 'miles per hour' : 'kilometres per hour'}` : 'Waiting for GPS speed';
  const dial = (
    <View style={styles.speedometer} accessible={!onToggleStats} accessibilityLabel={speedLabel}>
      <View pointerEvents="none" style={styles.speedometerDial} accessible={false}>
        <Svg width={SPEEDOMETER_SIZE} height={SPEEDOMETER_SIZE} viewBox={`0 0 ${SPEEDOMETER_SIZE} ${SPEEDOMETER_SIZE}`}>
          <Path d={speedometerArc(1)} stroke="#49414c" strokeWidth={7} fill="none" strokeLinecap="round" />
          {fill > 0 && <Path d={speedometerArc(fill)} stroke={PINK} strokeWidth={7} fill="none" strokeLinecap="round" />}
        </Svg>
      </View>
      <Text style={styles.speedometerValue} numberOfLines={1} adjustsFontSizeToFit>{hasSpeed ? speed : '–'}</Text>
      <Text style={styles.speedometerUnit}>{speedUnit}</Text>
      {onToggleStats && <Text style={styles.speedometerStatsHint}>{expanded ? 'Stats ▾' : 'Stats ▴'}</Text>}
    </View>
  );
  if (!onToggleStats) return dial;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={speedLabel}
      accessibilityHint={expanded ? 'Hide ride stats' : 'Show ride stats'}
      accessibilityState={{ expanded: Boolean(expanded) }} onPress={onToggleStats}>
      {dial}
    </Pressable>
  );
}

function Stat({ label, value }) {
  return (
    <View style={{ alignItems: 'center', flex: 1 }}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ink.canvas },
  friendEdge: { position: 'absolute', width: 100, height: 44, paddingHorizontal: 7, gap: 5,
    flexDirection: 'row', alignItems: 'center', borderRadius: 13, borderWidth: 1,
    borderColor: '#bf9bff', backgroundColor: '#241a33' },
  friendEdgeArrow: { color: '#d4baff', fontSize: 20, fontWeight: '900' },
  friendEdgeCopy: { flex: 1, minWidth: 0 },
  friendEdgeHandle: { color: '#fff', fontSize: 11, fontWeight: '700' },
  friendEdgeDistance: { color: '#d4baff', fontSize: 13, fontWeight: '800' },
  friendPinCard: { marginHorizontal: 16, marginTop: 8, backgroundColor: '#292330',
    borderRadius: 14, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 12, paddingRight: 6 },
  friendPinAction: { minHeight: 44, minWidth: 44, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  ghostButton: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#231e28', borderWidth: 1,
    borderColor: '#806244', alignItems: 'center', justifyContent: 'center' },
  ghostEnabled: { backgroundColor: '#172c3c', borderColor: '#69ccff' },
  ghostPaused: { borderColor: '#bdb1c0' },
  ghostPausedText: { color: '#e5dce9', fontSize: 9, fontWeight: '700' },
  lobby: { marginHorizontal: 16, marginTop: 8, borderRadius: 18, paddingHorizontal: 15, backgroundColor: PANEL },
  lobbyHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  lobbyLine: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 29 },
  lobbyTitle: { color: '#fff', fontSize: 17, fontWeight: '800' },
  lobbyName: { flex: 1, color: '#fff', fontSize: 14 },
  lobbyAction: { color: '#70DCFF', fontWeight: '700', paddingVertical: 12 },
  lobbyHint: { color: '#D2D2DB', fontSize: 13 },
  groupMapControl: { gap: 5, alignSelf: 'flex-end', marginRight: 16, marginTop: 8 },
  topRow: { flexDirection: 'row', paddingHorizontal: 16, paddingTop: 8 },
  discoveryPanel: { marginHorizontal: 16, marginBottom: 10, paddingHorizontal: 14, paddingVertical: 8, gap: 4, borderRadius: 22, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)' },
  discoveryHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  discoveryHeading: { flex: 1, minWidth: 0, gap: 5 },
  discoveryTitle: { color: '#fff', fontSize: 23, fontWeight: '800', flexShrink: 1 },
  discoveryClose: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: '#2c2b36' },
  discoveryCloseText: { color: '#fff', fontSize: 24 },
  discoveryLink: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: 44, paddingHorizontal: 6 },
  discoveryLinkText: { color: '#eaf5ff', fontWeight: '700', fontSize: 14 },
  discoverySearch: { minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: '#4a4855', color: '#fff', backgroundColor: '#25242e', paddingHorizontal: 12, fontSize: 16 },
  discoveryList: { gap: 6, paddingRight: 4, paddingBottom: 2 },
  discoveryRegion: { minHeight: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8, gap: 8, borderRadius: 12, backgroundColor: '#282731' },
  discoveryPressed: { backgroundColor: '#3b3946' },
  discoveryRegionName: { color: '#fff', fontSize: 15, fontWeight: '700' },
  discoveryRegionPercent: { color: '#eaf5ff', fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
  discoveryChevron: { color: '#d5d2dd', fontSize: 22 },
  discoveryProgressHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  discoveryPercent: { color: '#eaf5ff', fontSize: 27, fontWeight: '800', fontVariant: ['tabular-nums'] },
  discoveryTrack: { height: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: '#514e5b' },
  discoveryFill: { height: '100%', backgroundColor: '#a0c6e4' },
  discoveryAttribution: { color: '#b1afbc', fontSize: 10 },
  exploreGlassTint: { backgroundColor: 'rgba(24,20,32,0.4)' },
  explorePanel: { marginHorizontal: 16, marginBottom: 12, borderRadius: 24, padding: 12, gap: 10,
    overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.26)' },
  exploreHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingLeft: 4 },
  exploreClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.10)' },
  exploreTitle: { color: '#fff', fontSize: 20, fontWeight: '800' },
  exploreCards: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  exploreCard: { flex: 1, minWidth: 84, minHeight: 84, padding: 9, borderRadius: 14,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', gap: 4, backgroundColor: 'rgba(20,19,29,0.58)' },
  exploreCardLabel: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  exploreDot: { width: 6, height: 6, borderRadius: 3 },
  exploreCardPressed: { backgroundColor: '#3a3045' },
  exploreSize: { color: '#fff', fontSize: 14, fontWeight: '800' },
  exploreTime: { color: '#fff', fontSize: 17, fontWeight: '800', fontVariant: ['tabular-nums'] },
  exploreMetric: { color: '#d2d2d8', fontSize: 12 },
  exploreActions: { flexDirection: 'row', gap: 8 },
  exploreAction: { flex: 1, minHeight: 46 },
  loopEstimate: { color: "#fff", textAlign: "center", marginBottom: 6, backgroundColor: PANEL },
  startDirections: { marginHorizontal: 16, marginBottom: 8, gap: 8 },
  previewEndpoints: { padding: 10, gap: 3, borderRadius: 14, backgroundColor: '#201b27' },
  previewCloseRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 8 },
  previewUtilityButton: { height: 48, paddingHorizontal: 16 },
  previewStartButton: { flex: 1, height: 48, paddingHorizontal: 12 },
  previewClose: { width: 48, height: 48, borderRadius: 24, overflow: 'hidden', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)', alignItems: 'center', justifyContent: 'center' },
  previewCloseText: { color: '#fff', fontSize: 28, lineHeight: 31, fontWeight: '500' },
  previewActionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  previewToggle: { flex: 1, minHeight: 46, paddingHorizontal: 12, alignItems: 'center',
    justifyContent: 'center', borderRadius: 23, backgroundColor: '#222126', borderWidth: 1, borderColor: '#5b5862' },
  directionSegmentSelected: { backgroundColor: '#69ccff' },
  directionSegmentText: { color: '#e0dce6', fontSize: 14, fontWeight: '700', textAlign: 'center' },
  directionSegmentTextSelected: { color: '#101d2c' },
  routeEstimateBadge: { alignItems: 'center', backgroundColor: '#19233a', borderRadius: 10, borderWidth: 1, borderColor: '#69ccff', paddingHorizontal: 9, paddingVertical: 5, marginBottom: 5 },
  routeEstimateDuration: { color: '#fff', fontSize: 14, fontWeight: '800' },
  routeEstimateTime: { color: '#a8dfff', fontSize: 11, fontWeight: '700' },
  plannerOverlay: { flex: 1, justifyContent: 'flex-end' },
  plannerScrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(9,8,12,0.24)' },
  plannerSheet: {
    width: '100%', maxWidth: 680, maxHeight: '86%', alignSelf: 'center', flexShrink: 1,
    overflow: 'hidden', borderTopLeftRadius: 28, borderTopRightRadius: 28, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)',
  },
  plannerSafeArea: { flexShrink: 1 },
  plannerTint: { backgroundColor: 'rgba(18,16,24,0.7)' },
  plannerSolid: { backgroundColor: '#19171f' },
  plannerHeader: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  plannerTitle: { color: '#fff', fontSize: 25, fontWeight: '800', flexShrink: 1 },
  plannerScroll: { flexGrow: 0, flexShrink: 1 },
  plannerList: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 16, gap: 8 },
  plannerField: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', backgroundColor: 'rgba(255,255,255,0.07)' },
  firstRideHint: { marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 14, paddingVertical: 9,
    borderRadius: 14, backgroundColor: PANEL, flexDirection: 'row', alignItems: 'center', gap: 10 },
  firstRideHintText: { color: '#fff', fontSize: 14, flex: 1 },
  mapSearch: { marginHorizontal: 16, marginBottom: 10, borderRadius: 20,
    overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.28)',
    flexDirection: 'row', alignItems: 'center' },
  mapSearchWithRide: { borderRightWidth: 0 },
  mapSearchRide: { alignSelf: 'stretch', justifyContent: 'center', alignItems: 'center', paddingHorizontal: 22, backgroundColor: PINK },
  mapSearchTarget: { flex: 1, minWidth: 0, minHeight: 56, justifyContent: 'center', paddingHorizontal: 15 },
  searchGlassTint: { backgroundColor: 'rgba(24,20,32,0.32)' },
  mapSearchText: { color: '#fff', fontSize: 18, fontWeight: '700' },
  rideEndCard: { flex: 1, padding: 12, borderRadius: 20, borderWidth: 1, borderColor: '#45404b', backgroundColor: '#17141b', gap: 8 },
  rideEndHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  rideEndSpeed: { color: '#ded3df', fontSize: 14, fontWeight: '700' },
  rideEndSave: { minHeight: 54, alignItems: 'center', justifyContent: 'center', backgroundColor: '#b51b66', borderRadius: 14 },
  rideEndSaveText: { color: '#fff', fontSize: 19, fontWeight: '800' },
  rideEndKeep: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  rideEndKeepText: { color: '#f2eaf2', fontSize: 15, fontWeight: '700' },
  speedometer: { width: SPEEDOMETER_SIZE, height: SPEEDOMETER_SIZE, borderRadius: SPEEDOMETER_SIZE / 2, backgroundColor: '#17141b', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, flexShrink: 0 },
  speedometerDial: { position: 'absolute', top: 0, left: 0, width: SPEEDOMETER_SIZE, height: SPEEDOMETER_SIZE },
  speedometerValue: { color: '#fff', fontSize: 46, fontWeight: '800', lineHeight: 52, fontVariant: ['tabular-nums'] },
  speedometerUnit: { color: '#e2c3d5', fontSize: 13, fontWeight: '700' },
  speedometerStandalone: { alignSelf: 'center', marginBottom: 8 },
  speedometerSideLeft: { flex: 1, alignItems: 'flex-start' },
  speedometerSideRight: { flex: 1, alignItems: 'flex-end' },
  saveRouteIconButton: { width: 48, height: 48, borderRadius: 15, alignItems: 'center',
    justifyContent: 'center', backgroundColor: '#222126', borderWidth: 1, borderColor: '#5b5862' },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  round: {
    minWidth: 62,
    height: 52,
    paddingHorizontal: 12,
    borderRadius: 26,
    backgroundColor: PANEL,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#333',
  },
  roundText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  pill: ui.action,
  pillDestructive: { color: ink.danger },
  pillPrimary: ui.primary,
  pillText: ui.label,
  speedometerStats: { marginTop: 0, marginBottom: 8 },
  speedometerStatsHint: { position: 'absolute', bottom: 8, color: '#e2c3d5', fontSize: 11, fontWeight: '700' },
  statsBar: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 10,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: PANEL,
  },
  statValue: { color: '#fff', fontSize: 14, fontWeight: '700' },
  statLabel: { color: '#9a9aa0', fontSize: 12, marginTop: 2 },
  banner: { margin: 16, padding: 12, borderRadius: 12, backgroundColor: PANEL },
  bannerText: { color: '#fff', fontSize: 14 },
  retryButton: { alignSelf: 'flex-start', paddingVertical: 10 },
  retryText: { color: '#FF80BE', fontWeight: '700' },
  libraryHeader: ui.header,
  libraryTitle: ui.heading,
  rideMemoryPhoto: { width: '100%', aspectRatio: 4 / 3, borderRadius: 18, backgroundColor: '#222227' },
  recap: { paddingHorizontal: 16, paddingTop: 4, paddingBottom:16, gap: 10 },
  recapHero: { ...ui.card, padding: 13, gap: 9, backgroundColor:'#211720', borderWidth:1, borderColor:'#463041' },
  recapEarnings: {flexDirection:'row', alignItems:'center', justifyContent:'space-between',flexWrap:'wrap',gap:4},
  recapXP: {color:'#FF79BB',fontWeight:'800',fontSize:16},
  recapRoads: {color:ink.text,fontWeight:'700',fontSize:16},
  recapHeroHeader: { gap: 1 },
  rideTitlePencil: { color: '#c6c2cc', fontSize: 16, fontWeight: '400' },
  recapTitle: { color: '#fff', fontWeight: '800', fontSize: 25 },
  recapMapContainer: { alignItems: 'center', gap: 4 },
  recapTrace: { overflow: 'hidden', justifyContent: 'center', backgroundColor: '#211b24', borderWidth: 1, borderColor: '#655263' },
  rideOptionsOverlay: { ...StyleSheet.absoluteFillObject, justifyContent: 'center', padding: 24, backgroundColor: 'rgba(0,0,0,0.65)' },
  rideOptionsCard: { width: '100%', maxWidth: 420, alignSelf: 'center', padding: 16, gap: 8, borderRadius: 20, borderWidth: 1, borderColor: '#66505f', backgroundColor: '#211b24' },
  recapMetrics: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 9 },
  recapStat: { ...ui.card, width: '48.5%', paddingHorizontal:12, paddingVertical:10, gap: 2 },
  recapStatLabel: { ...ui.detail, fontSize: 13, fontWeight: '600' },
  recapStatValue: { color: '#fff', fontSize: 23, fontWeight: '800', fontVariant: ['tabular-nums'] },
  recapUnlock: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, borderRadius: 15, backgroundColor: '#142c23' },
  recapUnlockValue: { color: '#77F2AE', fontWeight: '800', fontSize: 32 },
  recapUnlockLabel: { flex: 1, gap: 4 },
  historyShareThumbnail: { width: HISTORY_SHARE_SIZE, height: HISTORY_SHARE_SIZE, borderRadius: 10, overflow: 'hidden' },
  historyShareArtwork: { position: 'absolute', left: HISTORY_SHARE_OFFSET, top: HISTORY_SHARE_OFFSET, transform: [{ scale: HISTORY_SHARE_SIZE / RIDE_SHARE_SIZE }] },
  historyMap: { width: 88, height: 72, borderRadius: 10, overflow: 'hidden' },
  historyHeading: { color: '#e6e6ea', fontSize: 16, fontWeight: '800', marginTop: 4 },
  historyCard: { padding: 14, borderWidth: 1, borderColor: '#3e3542', flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 16, backgroundColor: '#222227' },
  historyCardContent: { flex: 1, gap: 4 },
  historyMetrics: { color: '#fff', fontWeight: '700', fontSize: 15 },
  sharePreview: { alignSelf: 'center', backgroundColor: '#484850', borderRadius: 16, overflow: 'hidden' },
  shareCanvas: { overflow: 'hidden', backgroundColor: 'transparent' },
  shareHeading: { alignItems: 'center', paddingTop: 16, paddingHorizontal: 18, gap: 6 },
  shareInk: { color: '#fff', textShadowColor: '#17121d', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
  shareTitle: { fontSize: 25, fontWeight: '900', textAlign: 'center' },
  shareAccent: { width: 32, height: 3, borderRadius: 2, backgroundColor: PINK },
  shareRoute: { flex: 1, minHeight: 0, paddingHorizontal: 14, paddingVertical: 6 },
  shareStats: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8, paddingHorizontal: 18, paddingBottom: 15 },
  shareStat: { width: '50%', paddingLeft: 9, borderLeftWidth: 2, borderLeftColor: PINK },
  shareMetric: { fontSize: 22, fontWeight: '900', fontVariant: ['tabular-nums'] },
  shareLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2, textTransform: 'uppercase' },
  quickPlaces: { flexDirection: 'row', gap: 8 },
  quickPlace: { flex: 1, minWidth: 0 },
  quickPlaceShortcut: { flex: 1, minHeight: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, padding: 10, borderRadius: 16, backgroundColor: '#27232d', borderColor: '#484052', borderWidth: 1 },
  menuIcon: { color: '#fff', fontSize: 23, lineHeight: 29 },

  menuDot: { position:'absolute', right:1, top:1, width:12, height:12, borderRadius:6, borderWidth:2,
    backgroundColor:ink.primary, borderColor:ink.canvas },
  rankLink: { color: '#c9b9f2', fontSize: 14, fontWeight: '700' },
  rankMilestone: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: '#484052', backgroundColor: '#24202b' },
  rankMilestoneNumber: { width: 30, textAlign: 'center', fontSize: 18, fontWeight: '800' },
  rankMilestoneLabel: { flex: 1 },
  rankBadge: { width: 76, height: 84, alignItems: 'center', justifyContent: 'center' },
  rankLevel: { position: 'absolute', fontSize: 27, fontWeight: '900' },
  rankTitle: { color: '#fff', fontSize: 23, fontWeight: '800', textAlign: 'center' },
  rankProgress: { alignSelf: 'stretch', gap: 6 },
  rankProgressTrack: { height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: '#4a4254' },
  rankProgressFill: { height: '100%' },
  rankProgressText: { color: '#dbd5e0', fontSize: 13, textAlign: 'center' },
  profileHero: { alignItems: 'center', padding: 18, gap: 10, borderRadius: 22, backgroundColor: '#24202b', borderWidth: 1, borderColor: '#484052' },
  profileIdentity: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  profileAvatar: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: '#413448', borderWidth: 1, borderColor: '#6f5c77' },

  profileInput: { minHeight: 48, borderRadius: 12, paddingHorizontal: 12, color: '#fff', backgroundColor: '#26242d', fontSize: 16 },
  friendsRoot: { flex: 1 },
  friendsScreen: { flex: 1, backgroundColor: ink.canvas },
  invitePanel: { flex: 1 },
  inviteFooter: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },
  routeTabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginBottom: 8 },
  groupRideCard: { borderWidth: 1, borderColor: 'rgba(255,128,190,0.35)', backgroundColor: 'rgba(40,27,45,0.72)' },
  sharedRouteSelected: { borderColor: PINK, borderWidth: 1, backgroundColor: 'rgba(105,44,80,0.78)' },
  routeNoticeCard: { overflow: 'hidden' },
  friendsTint: { backgroundColor: 'rgba(17,14,24,0.78)' },
  libraryList: ui.list,
  savedRouteCard: { minHeight: 76, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#222227', borderRadius: 16, borderWidth: 1, borderColor: '#3d3a43' },
  savedRoutePressed: { backgroundColor: '#392231', borderColor: '#FF2D95', transform: [{ scale: 0.985 }] },
  savedRouteLabels: { flex: 1, gap: 4 },
  savedRouteAddress: { color: '#fff', fontSize: 19, fontWeight: '700' },
  savedRouteChevron: { color: '#FF80BE', fontSize: 29, fontWeight: '600' },
  libraryRow: ui.card,
  navigationPanel: { marginHorizontal: 12, marginTop: 8, paddingHorizontal: 10, paddingVertical: 5, backgroundColor: '#1d1923', borderRadius: 18, borderWidth: 1, borderColor: '#494050' },
  navOptions: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  navOptionsText: { color: '#fff', fontSize: 26, fontWeight: '700' },
  navigationMain: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  maneuverArrow: { color: '#fff', fontSize: 44, lineHeight: 51, fontWeight: '700', minWidth: 52, textAlign: 'center' },
  maneuverDetails: { flex: 1 },
  maneuverDistance: { color: '#fff', fontSize: 39, fontWeight: '800', fontVariant: ['tabular-nums'] },
  maneuverInstruction: { color: '#fff', fontSize: 19, fontWeight: '600' },
  maneuverStatus: { color: '#fff', fontSize: 23, fontWeight: '700' },
  navigationFooter: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  navigationRemaining: { color: '#d2d2d8', fontSize: 15, flex: 1 },
  endDirections: { minWidth: 50, minHeight: 48, justifyContent: 'center', alignItems: 'center', marginLeft: 'auto' },
  endDirectionsText: { color: '#FF80BE', fontSize: 16, fontWeight: '700' },
  rowTitle: ui.title,
  placeInput: { color: '#fff', fontSize: 16, paddingVertical: 10 },
  placeResultRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 64 },
  placeResultPressed: { backgroundColor: 'rgba(255,82,143,0.10)' },
  placeMarker: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: '#47273b' },
  placeMarkerText: { color: '#ffa4cf', fontSize: 19, fontWeight: '700' },
  placeResultCopy: { flex: 1, minWidth: 0, gap: 2 },
  placeResultTitle: { color: '#fff', fontSize: 16, fontWeight: '800' },
  placeResultLocality: { color: '#ff9cc8', fontSize: 13, fontWeight: '700' },
  placeResultAddress: { color: '#c6c2cc', fontSize: 13 },
  placeResultDistance: { color: '#ded4e2', fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  placeResult: { paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#52525a' },
  rowDetail: ui.detail,
  hint: {
    position: 'absolute',
    bottom: 96,
    alignSelf: 'center',
    color: '#fff',
    backgroundColor: PANEL,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
    overflow: 'hidden',
  },
});
