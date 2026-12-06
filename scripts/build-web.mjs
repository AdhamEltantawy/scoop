// Copies the static web app into www/, which Capacitor bundles into the Android app.
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');
const files = ['index.html', 'tokens.css', 'style.css', 'app.js', 'celebrate.js', 'cards.js', 'config.js', 'social-core.js', 'areas.js', 'districts.geojson', 'social.js', 'moderation.js', 'places.js', 'profile.js', 'circles.js', 'routes-core.js', 'streets.js', 'loop-worker.js', 'home.js', 'onboard.js', 'explore.js', 'update.js', 'gate.js', 'errors.js', 'events.js', 'privacy.html', 'sw.js', 'manifest.webmanifest', 'icons', 'vendor'];

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const f of files) cpSync(join(root, f), join(out, f), { recursive: true });
// Districts as a script too, so they load like any other script on every platform.
const districts = JSON.parse(readFileSync(join(root, 'districts.geojson'), 'utf8'));
writeFileSync(join(out, 'districts.js'), `window.SCOOP_DISTRICTS = ${JSON.stringify(districts)};\n`);
// The certificate this build is signed with (CI sets SCOOP_SIGNER for the
// Android app), so update.js can tell when a release needs a fresh install.
const signer = process.env.SCOOP_SIGNER || null;
writeFileSync(join(out, 'build.js'), `window.SCOOP_BUILD = ${JSON.stringify({ signer })};\n`);
console.log(`Copied ${files.length} entries to www/`);
