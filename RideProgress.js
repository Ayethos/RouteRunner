import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { feedback, ink } from './Design';
import { rideRank } from './mapRiders';
import { xpMotion } from './xpMotion';

// Only the small meter rerenders on animation frames. Keep the map, recap
// and persistent XP calculation independent of this presentation.
export function FinishProgress({ fresh, consume, rewards, rank, onPromotion, promotionVisible, Meter, roads, children }) {
  const { start, end, promotion } = rewards;
  const [eligible] = useState(fresh);
  const [frame, setFrame] = useState(() => fresh && end > start ? rideRank(start) : null);
  const cursor = useRef(start);
  const started = useRef(false);
  const announced = useRef(rideRank(start).level);
  const promotedLevel = promotion?.level ?? 0;
  useEffect(() => {
    if (fresh) consume(null);
  }, [fresh, consume]);

  useLayoutEffect(() => {
    if (!eligible) return;
    const motion = xpMotion(cursor.current, end);
    if (!motion) { setFrame(null); return; }
    // When verification arrives later the profile may already show the new
    // total. Hold the last visible points until the animation catches up.
    setFrame(rideRank(cursor.current));
    let stopped = false, raf, origin;
    const finish = (reduced, visible = true) => {
      if (stopped) return;
      stopped = true;
      if (raf != null) cancelAnimationFrame(raf);
      cursor.current = end;
      setFrame(null);
      if (visible && promotedLevel > announced.current && AppState.currentState === 'active') {
        announced.current = promotedLevel;
        onPromotion({ rank: rideRank(end), reduced });
      }
    };
    const tick = now => {
      if (stopped) return;
      if (origin == null) {
        // Let the recap slide into view before the first points arrive.
        origin = now + (started.current ? 0 : 150);
        started.current = true;
      }
      if (now < origin) { raf = requestAnimationFrame(tick); return; }
      const elapsed = now - origin;
      if (elapsed >= motion.duration) { finish(false); return; }
      const current = motion.frame(elapsed);
      cursor.current = current.xp;
      setFrame(current);
      raf = requestAnimationFrame(tick);
    };
    const reduced = AccessibilityInfo.addEventListener('reduceMotionChanged', enabled => {
      if (enabled) finish(true);
    });
    const visibility = AppState.addEventListener('change', state => {
      if (state !== 'active') finish(true, false);
    });
    AccessibilityInfo.isReduceMotionEnabled().then(skip => {
      if (stopped) return;
      if (skip || AppState.currentState !== 'active') finish(true);
      else raf = requestAnimationFrame(tick);
    }).catch(() => finish(true));
    return () => {
      stopped = true;
      if (raf != null) cancelAnimationFrame(raf);
      reduced.remove();
      visibility.remove();
    };
  }, [eligible, end, promotedLevel, onPromotion]);

  const display = frame ?? rank;
  const earned = Math.max(0, (frame?.xp ?? end) - start);
  return (
    <View style={{gap:5}}>
      <View style={s.row}>
        {roads && <Text style={s.roads}>{roads}</Text>}
        {end > start && <Text accessibilityLabel={(end-start).toLocaleString() + ' XP earned'}
          style={[s.xp, {color:display.color}]}>+{earned.toLocaleString()} XP</Text>}
      </View>
      {children}
      <Meter rank={display} filling={Boolean(frame)} />
      {eligible && !!rewards.records?.length && (
        <PersonalBests records={rewards.records} waiting={Boolean(frame || promotionVisible)} />
      )}
    </View>
  );
}

// Keep the recap layout stable while XP fills. Only the star moves, once the
// rank celebration is out of the way. Later road credits can add another best.
function PersonalBests({ records, waiting }) {
  const pulse = useRef(new Animated.Value(0)).current;
  const announced = useRef(new Set());
  const title = records.length === 1 ? 'Personal best' : records.length + ' personal bests';
  useEffect(() => {
    if (waiting || AppState.currentState !== 'active') return;
    const added = records.filter(record => !announced.current.has(record));
    if (!added.length) return;
    let active = true;
    const stop = () => {
      active = false;
      pulse.stopAnimation();
      pulse.setValue(0);
    };
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', reduced => {
      if (reduced) stop();
    });
    AccessibilityInfo.isReduceMotionEnabled().catch(() => true).then(reduced => {
      if (!active || AppState.currentState !== 'active') return;
      added.forEach(record => announced.current.add(record));
      AccessibilityInfo.announceForAccessibilityWithOptions(
        (added.length === 1 ? 'Personal best. ' : 'Personal bests. ') + added.join('. '), {queue:true},
      );
      if (!reduced) Animated.timing(pulse, {toValue:1, duration:460, useNativeDriver:true}).start();
    });
    return () => { motion.remove(); stop(); };
  }, [records, waiting, pulse]);
  return (
    <View accessible accessibilityLabel={title + '. ' + records.join('. ')} style={s.bests}>
      <Animated.View style={{transform:[{scale:pulse.interpolate({
        inputRange:[0,0.4,1],outputRange:[1,1.32,1],
      })}]}}>
        <Text style={s.star}>★</Text>
      </Animated.View>
      <Text style={s.bestNames}><Text style={s.bestTitle}>{title}  </Text>{records.join(' · ')}</Text>
    </View>
  );
}

// This sits inside the existing recap modal, leaving the back gesture and
// surrounding controls available. The shield uses the same art as Profile.
export function RankUp({ event, children, dismiss }) {
  const { rank, reduced } = event;
  const reveal = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const label = 'Rank up. Level ' + rank.level + ', ' + rank.name;
  useEffect(() => {
    let live = true;
    const close = () => { if (live) dismiss(null); };
    const visibility = AppState.addEventListener('change', state => {
      if (state !== 'active') close();
    });
    AccessibilityInfo.announceForAccessibility(label);
    if (!reduced) {
      feedback(true);
      Animated.parallel([
        Animated.timing(reveal, {toValue:1, duration:300, useNativeDriver:true}),
        Animated.timing(pulse, {toValue:1, duration:680, useNativeDriver:true}),
      ]).start();
    }
    const timeout = setTimeout(() => {
      if (reduced) return close();
      Animated.timing(reveal, {toValue:0, duration:170, useNativeDriver:true})
        .start(({finished}) => { if (finished) close(); });
    }, 2450);
    return () => {
      live = false;
      clearTimeout(timeout);
      visibility.remove();
      reveal.stopAnimation();
      pulse.stopAnimation();
    };
  }, [label, reduced, reveal, pulse, dismiss]);
  const accent = {color:rank.color};
  return (
    <View pointerEvents="box-none" style={s.overlay}>
      <Animated.View style={[s.popup, {borderColor:rank.color, opacity:reveal, transform:[
        {translateY:reveal.interpolate({inputRange:[0,1],outputRange:[12,0]})},
      ]}]}>
        <Pressable onPress={() => dismiss(null)} accessibilityRole="button" accessibilityLabel={label}
          accessibilityHint="Dismiss rank up" onAccessibilityEscape={() => dismiss(null)} style={s.body}>
          <View style={s.emblem}>
            {!reduced && <Animated.View style={[s.ripple, {borderColor:rank.color,
              opacity:pulse.interpolate({inputRange:[0,0.3,1],outputRange:[0,0.8,0]}),
              transform:[{scale:pulse.interpolate({inputRange:[0,1],outputRange:[0.65,1.44]})}]}]} />}
            <Animated.View style={{transform:[{scale:reveal.interpolate({
              inputRange:[0,0.7,1],outputRange:[0.6,1.1,1],
            })}]}}>{children}</Animated.View>
          </View>
          <View style={{flex:1,gap:4}}>
            <Text style={[s.eyebrow,accent]}>RANK UP</Text>
            <Text style={s.title}>{rank.name}</Text>
            <Text style={s.level}>Level {rank.level} unlocked</Text>
          </View>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  row:{flexDirection:'row', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', gap:4},
  xp:{fontWeight:'800', fontSize:16, fontVariant:['tabular-nums'], marginLeft:'auto'},
  roads:{color:ink.text, fontWeight:'700', fontSize:16},
  bests:{flexDirection:'row', alignItems:'center', gap:9, paddingVertical:7, paddingHorizontal:11,
    borderRadius:12, backgroundColor:'#322921'},
  star:{color:'#FFD477', fontSize:19},
  bestTitle:{color:'#FFD477', fontWeight:'800'},
  bestNames:{flex:1, color:ink.text, fontSize:14, lineHeight:19, fontWeight:'600'},
  overlay:{...StyleSheet.absoluteFillObject, alignItems:'center', justifyContent:'center', paddingHorizontal:20},
  popup:{width:'100%', maxWidth:372, borderRadius:24, backgroundColor:'#15151C', borderWidth:1.5,
    shadowColor:'#000', shadowRadius:18, shadowOffset:{width:0,height:7}, shadowOpacity:0.6, elevation:9},
  body:{flexDirection:'row', alignItems:'center', padding:16, gap:14, overflow:'hidden', borderRadius:23},
  emblem:{alignItems:'center', justifyContent:'center', width:82, height:92},
  ripple:{position:'absolute', width:90, height:90, borderWidth:1.5, borderRadius:45},
  eyebrow:{fontSize:12, fontWeight:'900', letterSpacing:2},
  title:{fontSize:23, fontWeight:'900', color:ink.text},
  level:{fontSize:14, fontWeight:'600', color:ink.muted},
});
