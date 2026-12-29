import { pinPhotos } from './mapRiders';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

export function useLiveGroup(requestSocial, location, onEnded) {
  const [group, setGroup] = useState(null);
  const [visible,setVisible] = useState(false);
  const [pins, setPins] = useState([]);
  const current = useRef(null);
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  const request = useRef(requestSocial);
  request.current = requestSocial;

  const clear = useCallback(() => {
    current.current = null;
    setGroup(null);
    setVisible(false);
    setPins([]);
  }, []);

  const exit = useCallback(async (action = 'leave') => {
    const active = current.current;
    if (!active) return;
    if (action === 'leave') clear();
    await request.current(`liveGroup:${action}`, { group_id: active.id });
    if (action === 'end' && current.current === active) clear();
  }, [clear]);

  const join = async (plan) => {
    if (current.current?.id === plan.group_id) return;
    if (current.current) await exit();
    const result = await request.current('liveGroup:join', { group_id: plan.group_id, id: plan.inviteId });
    if (!result?.active) throw new Error('This group ride has ended or is unavailable.');
    const active = { id: plan.group_id, isHost: result.is_host };
    current.current = active;
    setGroup(active);
  };

  useEffect(() => {
    if (!group) return;
    let running = true;
    const photos = pinPhotos();
    let inFlight;
    let revision = 0;
    let lastFix;
    const sync = () => {
      if (!running || current.current !== group || AppState.currentState !== 'active' || inFlight) return;
      const version = revision;
      const now = Date.now();
      const fix = location.current;
      if (location.blocked) setVisible(false);
      if (location.blocked && lastFix != null) {
        inFlight = request.current('liveGroup:pause', { group_id: group.id })
          .then(() => { lastFix = undefined; }).catch(() => {}).finally(() => { inFlight = null; });
        return;
      }
      const sendFix = fix && fix.timestamp !== lastFix && now - fix.timestamp <= 5000;
      const [lon, lat] = sendFix ? fix.point : [];
      inFlight = request.current('liveGroup:sync', {
        map_badges: photos.versions(),
        group_id: group.id, ...(sendFix ? { lon: Number(lon.toFixed(4)), lat: Number(lat.toFixed(4)) } : {}),
      }).then((result) => {
        if (!running || version !== revision || current.current !== group) return;
        if (!result?.active) {
          clear();
          onEndedRef.current?.();
          return;
        }
        if (sendFix) {
          lastFix = fix.timestamp;
          setVisible(!location.blocked);
        }
        setPins(photos.resolve(result.pins).map((pin) => ({ ...pin, expires: now + 15000 - pin.age_ms }))
          .filter((pin) => pin.expires > Date.now())
          .map((pin) => ({ ...pin, stale: pin.expires - Date.now() <= 8000 })));
      }).catch(() => {}).finally(() => { inFlight = null; });
    };
    const listener = AppState.addEventListener('change', (state) => {
      revision += 1;
      if (state === 'active') {
        sync();
      } else {
        lastFix = null;
        photos.clear();
        setVisible(false);
        setPins([]);
        void Promise.resolve(inFlight).then(() => {
          if (running && current.current === group && AppState.currentState !== 'active') {
            return request.current('liveGroup:pause', { group_id: group.id });
          }
        }).catch(() => {});
      }
    });
    sync();
    const poll = setInterval(sync, 3000);
    const expire = setInterval(() => {
      const now = Date.now();
      if (lastFix == null || now-lastFix >= 15000) setVisible(false);
      setPins((previous) => {
        const next = previous.filter((pin) => pin.expires > now)
          .map((pin) => !pin.stale && pin.expires - now <= 8000 ? { ...pin, stale: true } : pin);
        return previous.length === next.length && next.every((pin, index) => pin === previous[index]) ? previous : next;
      });
    }, 1000);
    return () => { running = false; clearInterval(poll); clearInterval(expire); listener.remove(); };
  }, [group, location, clear]);

  useEffect(() => () => {
    const active = current.current;
    if (active) void request.current('liveGroup:leave', { group_id: active.id }).catch(() => {});
  }, []);

  return { group, pins, join, exit, visible };
}
