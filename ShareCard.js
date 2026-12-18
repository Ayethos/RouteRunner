import { photoFrame } from './rideFlow';
import React from 'react';
import { View, Text, Image, Pressable, StyleSheet } from 'react-native';
import { ink, ui } from './Design';

export function Choices({ items, current, choose, disabled }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
      {items.map((item) => {
        const selected = Array.isArray(current) ? current.includes(item) : item === current;
        return (
          <Pressable
            key={item}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => choose(item)}
            style={{
              backgroundColor: selected ? ink.navigation : ink.raised,
              paddingHorizontal: 14,
              minHeight: 44,
              borderRadius: 22,
              justifyContent: 'center',
            }}
          >
            <Text style={[ui.label, selected && { color: ink.canvas }]}>{item}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ShareCard({ crop, aspect,theme, stats, title, photo, size, onLoad, onError, children, story }) {
  const paper = theme === 'Paper',
    image = theme === 'Photo',
    clear = theme === 'Transparent';
  const accent = paper ? '#B30058' : ink.navigation;
  const text = {
    color: paper ? ink.canvas : 'white',
    fontWeight: '900',
    ...(image || clear
      ? { textShadowColor: '#101015', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 }
      : {}),
  };
  return (
    <View
      style={{
        flex: 1,
        overflow: 'hidden',
        backgroundColor: paper ? '#F5F2EB' : clear ? 'transparent' : '#141418',
        paddingHorizontal: size * 0.055,
        paddingVertical: size * (story ? 0.17 : 0.045),
      }}
    >
      {image && (
        <>
          <Image
            style={aspect ? {position:'absolute', ...photoFrame(aspect,size,story?size*16/9:size,crop)} : StyleSheet.absoluteFill}
            source={{ uri: photo }}
            resizeMode="cover"
            onLoad={onLoad}
            onError={onError}
          />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: '#08081066' }]} />
        </>
      )}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          justifyContent: paper ? 'center' : 'flex-start',
        }}
      >
        <Text
          allowFontScaling={false}
          style={[text, { fontStyle: 'italic', letterSpacing: 2, fontSize: size * 0.038, color: accent }]}
        >
          JOYRYDE
        </Text>
        {!paper && <View style={{ height: 2, backgroundColor: ink.primary, flex: 1 }} />}
      </View>
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[text, { textAlign: paper ? 'center' : 'left', fontSize: size * 0.083, marginTop: 6 }]}
      >
        {title}
      </Text>
      <View style={{ flex: 1, justifyContent: 'center' }}>{children}</View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 10 }}>
        {stats.map(([label, value]) => (
          <View
            key={label}
            style={{
              width: stats.length > 2 ? '33.33%' : '50%',
              borderLeftWidth: 3,
              borderColor: paper ? accent : ink.primary,
              paddingHorizontal: 6,
            }}
          >
            <Text
              allowFontScaling={false}
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[text, { fontSize: size * 0.055 }]}
            >
              {value}
            </Text>
            <Text
              allowFontScaling={false}
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[text, { fontSize: size * 0.026, letterSpacing: 1 }]}
            >
              {label.toUpperCase()}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
