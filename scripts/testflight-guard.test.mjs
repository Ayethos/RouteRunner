import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const guard = fileURLToPath(new URL('./check-testflight.cjs', import.meta.url));
const config = readFileSync(new URL('../codemagic.yaml', import.meta.url), 'utf8');
const workflow = config.split('\n  ios-testflight:')[1].split('\n  bundle-check:')[0];
const fixture = Object.fromEntries(
  [...workflow.matchAll(/^        (BUNDLE_ID|EXPO_PUBLIC_EAS_PROJECT_ID|JUNCTION_FALLBACK_URL): (\S+)$/gm)]
    .map(([, name, value]) => [name, value]),
);
// Synthetic key and isolated environment, including when tests run on the signing host.
const pem = generateKeyPairSync('ec', { namedCurve:'prime256v1' }).privateKey
  .export({ format:'pem', type:'pkcs8' });
const geo = 'routing-token-fixture';
const signing = Buffer.from(pem).toString('base64');

function check(overrides = {}) {
  const env = { ...fixture, BUILD_NUMBER:'52', EXPO_PUBLIC_GEOAPIFY_TEST_KEY:geo,
    CERTIFICATE_KEY_B64:signing, ...overrides };
  const { status, stdout, stderr } = spawnSync(process.execPath, [guard], { env, encoding:'utf8' });
  const output = stdout + stderr;
  for (const secret of [geo, signing, pem, 'private-fixture']) assert(!output.includes(secret));
  return {status, output};
}

test('only TestFlight runs the guard, before dependencies and native tooling', () => {
  assert.equal(config.split('node scripts/check-testflight.cjs').length, 2);
  assert.match(workflow, /scripts:\s+- name: [^\n]+\n\s+script: node scripts\/check-testflight\.cjs\s+- name: Install JS dependencies/);
  assert.equal(check().status, 0);
  assert.equal(check({ CERTIFICATE_KEY_B64:signing.match(/.{1,64}/g).join('\n') }).status, 0);
});

test('missing configuration fails early with all field names and no values', () => {
  const missing = { BUNDLE_ID:'another.app', BUILD_NUMBER:'unknown', EXPO_PUBLIC_GEOAPIFY_TEST_KEY:' ',
    EXPO_PUBLIC_EAS_PROJECT_ID:'', CERTIFICATE_KEY_B64:'', JOYRYDE_TILES_URL:'http://example.com' };
  const {status, output} = check(missing);
  assert.equal(status, 1);
  for (const key of Object.keys(missing)) assert(output.includes(key));
});

test('malformed and non-key signing material fail without exposing it', () => {
  for (const value of ['private-fixture', Buffer.from('private-fixture').toString('base64'), signing + '!']) {
    const {status, output} = check({ CERTIFICATE_KEY_B64:value });
    assert.equal(status, 1);
    assert.match(output, /CERTIFICATE_KEY_B64/);
    assert(!output.includes(value));
  }
});
