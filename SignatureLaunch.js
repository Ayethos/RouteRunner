import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { feedback } from './Design';
import { backdrop, roads, signatureAt, writeTime } from './signature';

const complete = signatureAt(writeTime + 200);
const streets = (
  <Svg
    width="100%"
    height="100%"
    viewBox="0 0 390 844"
    preserveAspectRatio="xMidYMid slice"
    style={StyleSheet.absoluteFill}
  >
    {roads.map((d, i) => (
      <Path key={i} d={d} fill="none" stroke="#373340" strokeWidth={1.3} />
    ))}
  </Svg>
);

function Mark({ frame }) {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 560 560">
      {frame.glow > 0 &&
        [30, 14, 6].map((w) => (
          <Path
            key={w}
            d={frame.paths.join(' ')}
            fill="none"
            stroke="#FF0089"
            strokeOpacity={frame.glow * 0.085}
            strokeLinejoin="round"
            strokeWidth={w}
          />
        ))}
      {frame.paths.map((d, i) => (
        <Path key={i} d={d} fill="#FF0089" />
      ))}
      {frame.tips.map((d, i) => (
        <Path key={i} d={d} fill="#FF99D5" />
      ))}
    </Svg>
  );
}

export function StaticLaunch() {
  return (
    <View style={styles.base} accessible accessibilityLabel="Loading JOYRYDE">
      <View style={styles.logo}>
        <Mark frame={complete} />
      </View>
    </View>
  );
}

export function SignatureLaunch({ ready, onDone }) {
  const [frame, setFrame] = useState(null);
  const [finished, finish] = useState(false);
  const [reduced, reduce] = useState(false);
  const fade = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    let alive = true,
      id,
      started,
      settled = false,
      played = false;
    const skip = () => {
      if (!alive) return;
      settled = true;
      if (id != null) cancelAnimationFrame(id);
      setFrame(complete);
      finish(true);
      reduce(true);
    };
    const tick = (now) => {
      if (!alive || settled) return;
      if (started == null) started = now;
      const elapsed = now - started;
      setFrame(signatureAt(elapsed));
      if (elapsed >= writeTime && !played) {
        played = true;
        if (AppState.currentState === 'active') feedback();
      }
      if (elapsed < writeTime + 180) id = requestAnimationFrame(tick);
      else {
        settled = true;
        finish(true);
      }
    };
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => {
      if (v) skip();
    });
    const state = AppState.addEventListener('change', (v) => {
      if (v === 'background') skip();
    });
    const fallback = setTimeout(skip, 2200);
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (alive && !settled) {
          if (v) skip();
          else id = requestAnimationFrame(tick);
        }
      })
      .catch(skip);
    return () => {
      alive = false;
      clearTimeout(fallback);
      if (id != null) cancelAnimationFrame(id);
      motion.remove();
      state.remove();
    };
  }, []);
  useEffect(() => {
    if (!ready || !finished) return;
    if (reduced) {
      onDone();
      return;
    }
    const transition = Animated.timing(fade, { toValue: 0, duration: 200, useNativeDriver: true });
    transition.start(({ finished: done }) => {
      if (done) onDone();
    });
    return () => transition.stop();
  }, [finished, ready, reduced, fade, onDone]);
  return (
    <Animated.View accessibilityViewIsModal style={[StyleSheet.absoluteFill, styles.base, { opacity: fade }]}>
      <Pressable
        style={styles.base}
        onPress={ready ? onDone : undefined}
        accessibilityRole={ready ? 'button' : 'progressbar'}
        accessibilityLabel={ready ? 'Continue to JOYRYDE' : 'Loading JOYRYDE'}
      >
        {streets}
        <View style={styles.logo}>{frame && <Mark frame={frame} />}</View>
      </Pressable>
    </Animated.View>
  );
}
const styles = StyleSheet.create({
  base: { flex: 1, width: '100%', alignItems: 'center', justifyContent: 'center', backgroundColor: backdrop },
  logo: { width: '46%', maxWidth: 240, aspectRatio: 1 },
});
