import React, { useEffect, useState } from 'react';
import { Alert, Linking, Platform, Pressable, Share, Switch, Text, View } from 'react-native';
import { expo as app } from './app.json';
import { ui, ink } from './Design';
import { diagnosticsPreview } from './rideDiagnostics';

const subject = 'JOYRYDE problem report';
async function openDraft(email, preview) {
  const body = 'What happened?\n\nWhat did you expect?\n\n' + preview;
  try {
    const recipient = encodeURIComponent(email).replace('%40', '@');
    await Linking.openURL('mailto:' + recipient + '?subject=' + encodeURIComponent(subject) +
      '&body=' + encodeURIComponent(body));
  } catch {
    try {
      await Share.share({ title:subject, message:subject + '\n' + email + '\n\n' + body });
    } catch {
      Alert.alert('Couldn’t open a draft', 'Contact support at ' + email);
    }
  }
}

export default function ReportProblem({ diagnostics, supportEmail, gps, recording }) {
  const [open, setOpen] = useState(false);
  const [include, setInclude] = useState(false);
  const [stage, setStage] = useState(undefined);
  useEffect(() => {
    if (!include) return;
    let active = true;
    diagnostics.read().then(value => { if (active) setStage(value); });
    return () => { active = false; };
  }, [include, diagnostics]);

  const loading = include && stage === undefined;
  const preview = include && !loading ? diagnosticsPreview({
    version:app.version, build:Platform.OS === 'ios' ? app.ios?.buildNumber : app.android?.versionCode,
    os:Platform.OS, system:Platform.Version, gps, recording, stage,
  }) : '';
  const toggle = value => { setStage(undefined); setInclude(value); };
  return (
    <View style={ui.card}>
      <Pressable accessibilityRole="button" accessibilityState={{expanded:open}}
        onPress={() => { toggle(false); setOpen(!open); }}
        style={{minHeight:44, flexDirection:'row', alignItems:'center', justifyContent:'space-between'}}>
        <Text style={[ui.title,{flex:1}]}>Report a problem</Text>
        <Text style={{color:ink.navigation, fontWeight:'700'}}>{open ? 'Close' : '›'}</Text>
      </Pressable>
      {open && <>
        <View style={{flexDirection:'row', alignItems:'center', gap:12, minHeight:44}}>
          <Text style={[ui.detail,{flex:1}]}>Include diagnostics</Text>
          <Switch accessibilityLabel="Include diagnostics" value={include} onValueChange={toggle}
            trackColor={{true:'#087F96'}} />
        </View>
        {include && <Text selectable style={[ui.detail,{color:ink.text}]}>
          {loading ? 'Checking last save…' : preview}
        </Text>}
        <Text style={ui.detail}>Review your draft before sending. Diagnostics exclude locations, routes and account details.</Text>
        <Pressable accessibilityRole="button" disabled={loading} style={ui.action}
          onPress={() => { toggle(false); return openDraft(supportEmail, preview); }}>
          <Text style={ui.label}>Open email draft</Text>
        </Pressable>
      </>}
    </View>
  );
}
