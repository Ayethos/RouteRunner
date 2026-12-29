import React, { useEffect, useRef, useState } from 'react';
import { Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Svg, { Path } from 'react-native-svg';
import { ink, ui, BackSurface } from './Design';
import { StaticLaunch } from './SignatureLaunch';
import PrivacyLink from './PrivacyLink';
import { acceptSafety, hasAccepted, hasUnfinishedRide, safetyRules } from './safetyNotice';

// The parent keys this component by identity, including Guest. Changing accounts
// discards the previous check, even if a request or storage write is still pending.
export default function SafetyGate({ user, request, allowEntry, showLaunch, account, onGuestExit, children }) {
  const [stage, setStage] = useState('checking');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const writing = useRef(false);
  const api = useRef(request);
  api.current = request;

  useEffect(() => {
    let active = true;
    async function check() {
      const accepted = await hasAccepted(AsyncStorage, user, api.current).catch(() => false);
      if (accepted) return 'accepted';
      // An update must never put an agreement between a rider and End ride.
      return await hasUnfinishedRide(AsyncStorage, user) ? 'recovery' : 'notice';
    }
    check().catch(() => 'notice').then(next => {
      if (active) setStage(next);
    });
    return () => { active = false; };
  }, [user]);

  useEffect(() => {
    if (stage === 'notice' || (stage !== 'checking' && !user)) allowEntry();
  }, [stage, user, allowEntry]);

  const agree = async () => {
    if (writing.current) return;
    writing.current = true;
    setSaving(true);
    setFailed(false);
    try {
      await acceptSafety(AsyncStorage, user, api.current);
      setStage('accepted');
    } catch {
      setFailed(true);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  };

  if (stage === 'checking') return showLaunch ? null : <StaticLaunch />;
  if (stage === 'accepted') return children(null);
  if (stage === 'recovery') return children(() => setStage('notice'));
  if (stage === 'account') return account(() => setStage('notice'));

  const leave = () => {
    if (writing.current) return;
    if (user) setStage('account');
    else onGuestExit();
  };
  return (
    <BackSurface hardware onBack={leave}>
      <SafeAreaView style={styles.screen}>
        <View style={styles.centre}>
          <View style={styles.card} accessibilityViewIsModal>
            <ScrollView contentContainerStyle={styles.content} bounces={false}>
              <View style={styles.brand}>
                <Svg width={22} height={24} viewBox="0 0 24 26" accessible={false}>
                  <Path d="M12 2L22 6V12Q22 19 12 24Q2 19 2 12V6Z M7 12L10.5 15.5L17 9"
                    fill="none" stroke={ink.navigation} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                </Svg>
                <Text style={styles.wordmark}>JOYRYDE</Text>
              </View>
              <Text accessibilityRole="header" style={ui.heading}>Before you ride</Text>
              {safetyRules.map(([title, copy]) => (
                <View key={title} style={styles.rule}>
                  <Text style={styles.title}>{title}</Text>
                  <Text style={ui.detail}>{copy}</Text>
                </View>
              ))}
              <View style={styles.terms}>
                <Text style={ui.detail}>By tapping “I understand and agree”, you accept these safety rules and the JOYRYDE Terms of Use.</Text>
                <PrivacyLink />
              </View>
              {failed && (
                <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}>
                  {user ? 'Couldn’t save your agreement. Check your connection and try again.'
                    : 'Couldn’t save your agreement. Check device storage and try again.'}
                </Text>
              )}
              <Pressable accessibilityRole="button" accessibilityState={{ busy: saving, disabled: saving }}
                onPress={agree} disabled={saving}
                style={({pressed}) => [ui.action, ui.primary, (pressed || saving) && styles.dim]}>
                <Text style={[ui.label, styles.accept]}>{saving ? 'Saving…' : 'I understand and agree'}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={leave} disabled={saving} style={styles.secondary}>
                <Text style={ui.label}>Not now</Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </SafeAreaView>
    </BackSurface>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: ink.canvas },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 14 },
  card: { width: '100%', maxWidth: 480, flexShrink: 1, backgroundColor: ink.card,
    borderRadius: 24, borderWidth: 1, borderColor: ink.line, overflow: 'hidden' },
  content: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 6 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  wordmark: { fontSize: 13, fontWeight: '800', color: ink.navigation, letterSpacing: 2 },
  rule: { gap: 3, marginTop: 14 },
  title: { color: ink.text, fontWeight: '700', fontSize: 17 },
  terms: { marginTop: 18, paddingTop: 14, borderTopWidth: 1, borderColor: ink.line },
  error: { ...ui.detail, color: ink.danger, marginBottom: 12 },
  accept: { color: ink.onAccent },
  dim: { opacity: 0.6 },
  secondary: { minHeight: 48, justifyContent: 'center', paddingVertical: 12 },
});
