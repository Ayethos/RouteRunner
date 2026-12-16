import React, {useRef,useMemo,useEffect,useLayoutEffect} from 'react';
import {View,Text,Pressable,Animated,AccessibilityInfo,ActivityIndicator,BackHandler,PanResponder,Platform} from 'react-native';
import Svg,{Path} from 'react-native-svg';
import * as Haptics from 'expo-haptics';

export const ink = { canvas:'#111114', card:'#202024', raised:'#2A2A31', line:'#404049', text:'#FAFAFC',
  muted:'#C0C0CA', primary:'#FF2D95', navigation:'#70DCFF', live:'#67F4BF', danger:'#FF858D', onAccent:'#120D12' };
export const ui = {
  header:{ flexDirection:'row', alignItems:'center', paddingHorizontal:12, paddingVertical:10, gap:6 },
  heading:{ color:ink.text, fontSize:26, fontWeight:'800', flexShrink:1 },
  title:{ color:ink.text, fontSize:18, fontWeight:'700' },
  detail:{ color:ink.muted, fontSize:15, lineHeight:21 },
  action:{ minHeight:48, paddingHorizontal:16, paddingVertical:11, justifyContent:'center', alignItems:'center',
    borderRadius:16, backgroundColor:ink.raised, borderColor:ink.line, borderWidth:1 },
  primary:{ backgroundColor:ink.primary, borderColor:ink.primary },
  label:{ color:ink.text, fontWeight:'700', fontSize:16, textAlign:'center' },
  card:{ backgroundColor:ink.card, padding:16, borderRadius:18, gap:10 },
  list:{ padding:16, gap:12, paddingBottom:32 },
};
export function feedback(success=false) {
  void (success ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success) : Haptics.selectionAsync()).catch(()=>{});
}
export function BackButton({onPress,disabled}) {
  return <Pressable accessibilityRole="button" accessibilityLabel="Back" disabled={disabled} onPress={onPress}
    style={({pressed})=>({width:44,height:44,alignItems:'center',justifyContent:'center',opacity:pressed||disabled?0.5:1})}>
    <Svg width={26} height={26} viewBox="0 0 24 24"><Path d="M15 4L7 12L15 20" stroke={ink.text} strokeWidth={2.5} fill="none" strokeLinecap="round" strokeLinejoin="round"/></Svg>
  </Pressable>;
}
export function useNestedBack(ref,handler) {
  useLayoutEffect(()=>{
    if (!ref) return;
    ref.current=handler;
    return ()=>{ if(ref.current===handler) ref.current=null; };
  },[ref,handler]);
}
// Modal routes hardware back through onRequestClose.
export function BackSurface({onBack,hardware,children}) {
  const handler=useRef(onBack);
  handler.current=onBack;
  useEffect(()=>{
    if (!hardware || !onBack) return;
    const sub=BackHandler.addEventListener('hardwareBackPress',()=>{handler.current?.();return true;});
    return ()=>sub.remove();
  },[hardware,Boolean(onBack)]);
  // A pinch can finish with a single finger dragging from the left edge.
  // Remember the entire touch sequence, even after one finger lifts.
  const pinching=useRef(false);
  const edge=useMemo(()=>PanResponder.create({
    onStartShouldSetPanResponderCapture:(_,g)=>{
      pinching.current=g.numberActiveTouches>1;
      return false;
    },
    onPanResponderStart:(_,g)=>{ if(g.numberActiveTouches>1) pinching.current=true; },
    onMoveShouldSetPanResponderCapture:(_,g)=>!pinching.current && !!handler.current && g.numberActiveTouches===1 && g.x0<=24 && g.dx>12 && g.dx>2*Math.abs(g.dy),
    onPanResponderRelease:(_,g)=>{
      if(!pinching.current && g.dx>2*Math.abs(g.dy) && (g.dx>=72 || (g.dx>=32 && g.vx>0.55))) handler.current?.();
    },
  }),[]);
  return <View style={{flex:1}} {...(Platform.OS==='ios'?edge.panHandlers:{})} onAccessibilityEscape={onBack}>{children}</View>;
}
export function Reveal({children}) {
  const y=useRef(new Animated.Value(0)).current;
  useEffect(()=>{
    let alive=true;
    AccessibilityInfo.isReduceMotionEnabled().then(reduced=>{
      if(!alive||reduced) return;
      y.setValue(7);
      Animated.timing(y,{toValue:0,duration:190,useNativeDriver:true}).start();
    }).catch(()=>{});
    return ()=>{alive=false;y.stopAnimation();};
  },[y]);
  return <Animated.View style={{transform:[{translateY:y}]}}>{children}</Animated.View>;
}
function Skeleton(){
 const alpha=useRef(new Animated.Value(1)).current;
 useEffect(()=>{
  let live=true,anim;
  AccessibilityInfo.isReduceMotionEnabled().then(reduced=>{
   if(!live||reduced)return;
   const fade=toValue=>Animated.timing(alpha,{toValue,duration:650,useNativeDriver:true});
   anim=Animated.loop(Animated.sequence([fade(.35),fade(1)]));anim.start();
  }).catch(()=>{});
  return()=>{live=false;anim?.stop()}
 },[alpha]);
 return <Animated.View style={{gap:7,opacity:alpha}}>{['72%','45%'].map(width=><View key={width} style={{height:10,width,borderRadius:6,backgroundColor:ink.line}}/>)}</Animated.View>
}
export function StateCard({title,detail,loading,retry}) {
  return <View style={ui.card} accessibilityLiveRegion="polite">
    {loading && <Skeleton/>}
    <Text style={ui.title}>{title}</Text>
    {detail && <Text style={ui.detail}>{detail}</Text>}
    {retry && <Pressable accessibilityRole="button" style={ui.action} onPress={retry}><Text style={ui.label}>Try again</Text></Pressable>}
  </View>;
}
