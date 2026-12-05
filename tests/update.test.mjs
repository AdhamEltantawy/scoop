import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require('../social-core.js');

test('build numbers come out of release tags and version names', () => {
  assert.equal(core.releaseNumber('v1.0.42'), 42);
  assert.equal(core.releaseNumber('1.0.7'), 7);
  assert.equal(core.releaseNumber('1.0.0'), null, 'a local build has no number');
  assert.equal(core.releaseNumber('latest'), null);
  assert.equal(core.releaseNumber(undefined), null);
});

test('an update is offered only when the latest release is newer', () => {
  assert.equal(core.updateAvailable('1.0.41', 'v1.0.42'), true);
  assert.equal(core.updateAvailable('1.0.100', 'v1.0.99'), false, 'compared as numbers, not text');
  assert.equal(core.updateAvailable('1.0.42', 'v1.0.42'), false);
  assert.equal(core.updateAvailable('1.0.0', 'v1.0.42'), false, 'local builds are left alone');
  assert.equal(core.updateAvailable('1.0.41', 'nightly'), false);
});

const OLD = '66:67:46:FA:18:BD:89:BA:60:71:03:77:68:02:13:29:D1:62:6E:2A:A1:DA:48:20:3F:40:F7:87:B7:E6:42:63';
const NEW = 'AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89';
const notes = (signer) => `Bug fixes.\n\nSHA-256: \`0123\`\nSigning certificate SHA-256: \`${signer}\`\nBuilt from abc.`;

test('signing certificates come out of release notes in one form', () => {
  assert.equal(core.releaseSigner(notes(OLD)), OLD.replace(/:/g, ''));
  assert.equal(core.releaseSigner(notes(OLD.toLowerCase())), OLD.replace(/:/g, ''), 'case does not matter');
  assert.equal(core.releaseSigner('SHA-256: `0123`'), null, "the APK's own digest isn't the certificate");
  assert.equal(core.releaseSigner('Signing certificate SHA-256: `66:67`'), null, 'too short');
  assert.equal(core.releaseSigner(null), null);
});

test('a release signed with another key needs a fresh install', () => {
  assert.equal(core.signedByOtherKey(OLD, notes(NEW)), true);
  assert.equal(core.signedByOtherKey(OLD, notes(OLD)), false);
  assert.equal(core.signedByOtherKey(OLD.replace(/:/g, '').toLowerCase(), notes(OLD)), false, 'same key, written differently');
  assert.equal(core.signedByOtherKey(null, notes(NEW)), false, 'a build that does not know its key is left alone');
  assert.equal(core.signedByOtherKey(OLD, 'Notes from before CI named the key'), false);
});
