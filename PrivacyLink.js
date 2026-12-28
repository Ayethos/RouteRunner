import React, { useState } from 'react';
import {
  Alert,
  Linking,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  Text,
  View,
} from 'react-native';
import policy from './privacyPolicy.json';

// Bundled mirror of the web policy so first launch and offline use work equally.
export default function PrivacyLink() {
  const [open, setOpen] = useState(false);
  const link = {
    color: '#74D8FF',
    fontSize: 17,
    fontWeight: '600',
    paddingVertical: 14,
  };
  const email = () =>
    Linking.openURL('mailto:support@joyrydeapp.com').catch(() =>
      Alert.alert('Contact support', 'support@joyrydeapp.com'),
    );
  return (
    <>
      <Pressable accessibilityRole="link" onPress={() => setOpen(true)}>
        <Text style={link}>Privacy policy</Text>
      </Pressable>
      {open && (
        <Modal
          visible
          animationType="slide"
          onRequestClose={() => setOpen(false)}
        >
          <SafeAreaView style={{ flex: 1, backgroundColor: '#111115' }}>
            <View
              style={{
                paddingHorizontal: 20,
                flexDirection: 'row',
                alignItems: 'center',
              }}
            >
              <Text
                accessibilityRole="header"
                style={{
                  flex: 1,
                  fontSize: 24,
                  fontWeight: '700',
                  color: 'white',
                }}
              >
                Privacy policy
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setOpen(false)}
              >
                <Text style={link}>Done</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ padding: 20 }}>
              {policy.map(([type, copy], i) =>
                type === 'h2' ? (
                  <Text
                    key={i}
                    accessibilityRole="header"
                    style={{
                      fontSize: 21,
                      marginVertical: 12,
                      fontWeight: '700',
                      color: 'white',
                    }}
                  >
                    {copy}
                  </Text>
                ) : (
                  <Text
                    key={i}
                    selectable
                    style={{
                      fontSize: 16,
                      lineHeight: 24,
                      color: '#DBDBE4',
                      marginBottom: 14,
                    }}
                  >
                    {copy}
                  </Text>
                ),
              )}
              <Pressable accessibilityRole="link" onPress={email}>
                <Text style={link}>Contact JOYRYDE support</Text>
              </Pressable>
            </ScrollView>
          </SafeAreaView>
        </Modal>
      )}
    </>
  );
}
