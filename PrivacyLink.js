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
import terms from './termsOfUse.json';

// Both public documents are also available before sign-in and without coverage.
export default function PrivacyLink() {
  const [open, setOpen] = useState(null);
  const isTerms = open === 'terms';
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
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 24 }}>
        <Pressable accessibilityRole="link" onPress={() => setOpen('privacy')}>
          <Text style={link}>Privacy policy</Text>
        </Pressable>
        <Pressable accessibilityRole="link" onPress={() => setOpen('terms')}>
          <Text style={link}>Terms of Use</Text>
        </Pressable>
      </View>
      {open && (
        <Modal
          visible
          animationType="slide"
          onRequestClose={() => setOpen(null)}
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
                {isTerms ? 'Terms of Use' : 'Privacy policy'}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setOpen(null)}
              >
                <Text style={link}>Done</Text>
              </Pressable>
            </View>
            <ScrollView key={open} contentContainerStyle={{ padding: 20 }}>
              {(isTerms ? terms : policy).map(([type, copy], i) =>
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
                    {type === 'li' ? '• ' : ''}{copy}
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
                    {type === 'li' ? '• ' : ''}{copy}
                  </Text>
                ),
              )}
              <Pressable
                accessibilityRole="link"
                onPress={() => setOpen(isTerms ? 'privacy' : 'terms')}
              >
                <Text style={link}>{isTerms ? 'Privacy policy' : 'Terms of Use'}</Text>
              </Pressable>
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
