// Consent belongs to one fresh ride. The queued state has no server session.
export function friendPin({ location, active, request, status, now = Date.now }) {
  let state = 'off',
    session = null,
    revision = 0,
    pending = false,
    next = 0,
    expires = 0,
    ride = null;
  const show = (value) => {
    if (state !== value) {
      state = value;
      status(value);
    }
  };
  const close = (id) => {
    if (id) void request('stop', { share_id: id }).catch(() => {});
  };
  function hide(reason) {
    if (session || pending || reason === 'off') revision++;
    const old = session;
    session = null;
    next = 0;
    show(reason);
    close(old);
  }
  function stop() {
    ride = null;
    hide('off');
  }
  function eligible() {
    if (!active()) return 'paused';
    if (location.blocked) return location.reason || 'zone';
    const fix = location.current;
    if (
      !fix ||
      !Number.isFinite(fix.timestamp) ||
      fix.timestamp < ride ||
      now() - fix.timestamp > 8000 ||
      fix.timestamp > now() + 1000 ||
      !(fix.accuracy > 0 && fix.accuracy <= 35) ||
      !Number.isFinite(fix.point?.[0]) ||
      !Number.isFinite(fix.point?.[1])
    )
      return 'gps';
    return null;
  }
  async function tick() {
    if (state === 'off') return;
    if (state === 'queued') {
      if (now() >= expires) stop();
      return;
    }
    const reason = eligible();
    if (reason) {
      hide(reason);
      return;
    }
    if (pending || now() < next) return;
    const fix = location.current;
    if (!fix) return;
    const [lon, lat] = fix.point;
    const position = { lon: Number(lon.toFixed(4)), lat: Number(lat.toFixed(4)) };
    const version = revision,
      id = session;
    pending = true;
    next = now() + 5000;
    if (!id) show('connecting');
    try {
      const response = await (id
        ? request('update', { ...position, share_id: id })
        : request('start', position));
      if (version !== revision) {
        if (!id) close(response);
        return;
      }
      const blocked = eligible();
      if (blocked) {
        if (!id) close(response);
        hide(blocked);
      } else if (!response) {
        session = null;
        show('retry');
      } else {
        session = id || response;
        show('live');
      }
    } catch {
      if (version === revision) show('retry');
    } finally {
      pending = false;
    }
  }
  function enable(startedAt) {
    if (!active() || state !== 'off') return;
    if (!startedAt) {
      expires = now() + 15 * 60 * 1000;
      show('queued');
      return;
    }
    ride = startedAt;
    show('connecting');
    void tick();
  }
  function begin(startedAt) {
    if (state !== 'queued') return;
    const valid = now() < expires;
    stop();
    if (valid) enable(startedAt);
  }
  return {
    enable,
    begin,
    stop,
    tick,
    get id() {
      return state === 'live' ? session : null;
    },
    get revision() {
      return revision;
    },
  };
}
