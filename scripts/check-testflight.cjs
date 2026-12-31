// This runs before npm ci. Use only Node built-ins and never print input values
// or parser exceptions, which could include signing material.
const { createPrivateKey } = require('node:crypto');
const { existsSync } = require('node:fs');
const { resolve } = require('node:path');

const env = process.env;
const errors = [];
let app;
try {
  app = require('../app.json').expo;
} catch {
  errors.push('Cannot read app.json.');
}
if (!app?.version || typeof app.icon !== 'string' || !app.icon || !existsSync(resolve(__dirname, '..', app.icon))) {
  errors.push('Check the app version and icon in app.json.');
}
if (!env.BUNDLE_ID?.trim() || env.BUNDLE_ID !== app?.ios?.bundleIdentifier) {
  errors.push('BUNDLE_ID must match the iOS bundle identifier in app.json.');
}
if (!/^\d+$/.test(env.BUILD_NUMBER ?? '')) {
  errors.push('BUILD_NUMBER must be numeric.');
}
if (!env.EXPO_PUBLIC_GEOAPIFY_TEST_KEY?.trim()) {
  errors.push('Set EXPO_PUBLIC_GEOAPIFY_TEST_KEY for directions and road matching.');
}
if (!env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim()) {
  errors.push('Set EXPO_PUBLIC_EAS_PROJECT_ID for push notifications.');
}
// The install step writes this override or its fallback into CM_ENV.
const tiles = env.JUNCTION_FALLBACK_URL
  ? env.JOYRYDE_TILES_URL || env.JUNCTION_FALLBACK_URL
  : env.EXPO_PUBLIC_JUNCTION_TILES_URL;
if (!tiles || !/^https:\/\//.test(tiles.trim()) || !URL.canParse(tiles)) {
  errors.push('Check JUNCTION_FALLBACK_URL and any JOYRYDE_TILES_URL override. Tiles require HTTPS.');
}

try {
  const encoded = env.CERTIFICATE_KEY_B64?.replace(/\s/g, '') || '';
  const pem = Buffer.from(encoded, 'base64');
  // Buffer.from alone silently skips invalid characters.
  const canonical = pem.toString('base64');
  if (encoded !== canonical && encoded !== canonical.replace(/=+$/, '')) throw Error();
  createPrivateKey({ key: pem, format: 'pem' });
} catch {
  errors.push('Set CERTIFICATE_KEY_B64 to a base64-encoded signing private key in PEM format.');
}

if (errors.length) {
  console.error('TestFlight configuration check failed.\n' + errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Local TestFlight input checks passed.');
}
