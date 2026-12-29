export function returnDelay({navigating, riding, follow, fit, browsing}) {
  if (follow || fit || browsing) return 0;
  if (navigating) return 5000;
  return riding ? 10000 : 0;
}

export function courseHeading(previous, heading) {
  return Number.isFinite(heading) && heading >= 0 && heading < 360 ? heading : previous;
}

// In course-follow the camera already turns with the rider. When detached,
// subtract the actual map bearing so the pointer keeps its direction.
export function markerRotation(course, mapHeading, courseMode, following) {
  if ((courseMode && following) || !Number.isFinite(course)) return 0;
  return course - (Number.isFinite(mapHeading) ? mapHeading : 0);
}

export function nextZoomMode(mode) {
  if (mode === 'Normal') return 'Close';
  if (mode === 'Close') return 'Wide';
  return 'Normal';
}

// Keep the countdown independent of location updates, reroutes and React renders.
export function rideCameraTimer(glide, follow, clock = {setTimeout, clearTimeout}) {
  let timer, delay = 0, touching = false, active = true;
  function cancel() {
    if (timer != null) clock.clearTimeout(timer);
    timer = null;
  }
  function restart() {
    cancel();
    if (!delay || touching || !active) return;
    timer = clock.setTimeout(() => {
      const duration = glide();
      if (duration) timer = clock.setTimeout(follow, duration);
      else follow();
    }, delay);
  }
  return {
    configure(ms) { delay = ms; restart(); },
    touch() { touching = true; cancel(); },
    release() { touching = false; restart(); },
    activity: restart,
    foreground(value) {
      active = value;
      if (!active) touching = false;
      restart();
    },
    cancel,
  };
}

// Each MapLibre zoom level doubles the scale. Apply the same ratio as
// turn guidance adjusts the reference view for speed and distance.
export function rideZoom(reference, mode) {
  return reference + (mode === 'Close' ? 1 : mode === 'Wide' ? -Math.log2(1.5) : 0);
}
