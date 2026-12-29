import React, { useState } from 'react';
import { View, Text, Image } from 'react-native';
import { ink } from './Design';
import { riderInitials } from './mapRiders';

// Reserve the outer pixels for rank. Loading or replacing the image must never
// cover the ring, and a missing card must not look like a level-one rider.
export default function RiderAvatar({ rider, rank, size, uri, label, showRing = true }) {
  const [failed, setFailed] = useState(null);
  const border = showRing ? (size <= 30 ? 2 : 3) : 0;
  const inner = size - border * 2;
  const jpeg = rider?.avatar_jpeg;
  const source = React.useMemo(() => uri || (jpeg && 'data:image/jpeg;base64,' + jpeg), [uri, jpeg]);
  const revision = rider?.avatar_revision ?? source;
  return (
    <View accessible={Boolean(label)} accessibilityLabel={label} style={{
      width: size, height: size, borderRadius: size / 2, borderWidth: border,
      borderColor: showRing ? rank?.color ?? '#8693AB' : undefined, backgroundColor: ink.canvas,
      overflow: 'hidden', alignItems: 'center', justifyContent: 'center',
    }}>
      <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: Math.round(size * 0.36) }} numberOfLines={1}>
        {riderInitials(rider)}
      </Text>
      {source && revision !== failed ? (
        <Image key={rider?.avatar_revision} source={{ uri: source }} resizeMode="cover" onError={() => setFailed(revision)}
          style={{ position: 'absolute', width: inner, height: inner, borderRadius: inner / 2 }} />
      ) : null}
    </View>
  );
}
