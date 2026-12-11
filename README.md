# Scoop

A personal web app for exploring your city on foot. The world is split into
[H3](https://h3geo.org) hexagons, and every hexagon you walk through gets
filled in, so you can see which parts of your neighbourhood you haven't
explored yet.

## Features

- **Walk tracking**: tap *Start walk* and the app follows your GPS, filling in
  each hexagon you pass through. Gaps between GPS fixes are filled along the
  hex grid, and inaccurate fixes are skipped.
- **Walking only**: the app pauses marking when you go faster than
  walking speed (9 km/h, or 16 km/h if you allow running). It uses the speed
  your GPS reports, or your average speed over the last 20 s.
  - It pauses after 3 fast readings in a row, so one GPS glitch doesn't count.
  - Hexes are held for 30 s before they're saved. When a car pulls away, the
    hexes from just before it sped up get dropped.
  - It resumes only after a full minute at walking speed, so red lights and
    traffic jams don't count. That minute is then credited to your walk.
- **No accidental hexes**: a walk starts recording hexes once you've walked
  100 m along your route from where you switched it on. Then the hexes from
  that stretch, starting hex included, are credited, and so is the distance.
  A GPS fix only unlocks a hex when it's in the inner 90% of the hex's area,
  so wobble along a street doesn't unlock the hex next door.
- **Street hexes** (~0.015 km²) everywhere.
- **Fading heat**: explored hexes stay explored, but cool down when you stay
  away. Heat halves every 30 days since your last walk through a hex, shown
  from ember red (just walked) to warm grey (100+ days). Walking through again warms
  it back up.
- **Score**: each hex is worth 1 point, plus +1 at 2 visits, +2 at 4, +3 at 8
  and so on, times its heat. A walk earns the points its hexes had cooled off.
- **Exploration stats**: hexes, points and area explored, plus a warmth bar
  showing how much of your map you've walked recently. While walking, the card
  shows the walk's state: waiting for GPS, warming up (the first 100 m),
  recording (new hexes and distance) or paused (moving too fast).
- **Walk reminders** (Android app, opt-in): forgot to tap *Start walk*? The
  phone's activity detection (motion, not GPS) notices you walking, and after
  3 minutes with no walk running Scoop offers one in a notification. Tap it and
  the walk starts. At most one every 3 hours, none 22:00–07:00, within 30 min of
  a walk you just stopped, or while a walk is recording.
- **"Looks like you're walking"** (web and app): with the map open and no walk
  running, a minute of walking pace (60 m or more) shows a banner offering to
  start one, and that minute counts toward the walk. *Not now* snoozes it for
  30 min, and it stays quiet for 30 min after a walk ends.
- **Walk summary**: distance, points, new hexes, hexes warmed back up, time
  and any badge you just earned.
- **Celebrations**: a walk with something new gets a headline (your most new
  hexes in one walk, your longest walk yet, days in a row), its numbers count
  up, its new hexes glow on the map and a burst of hexes in the heat colours
  goes up. Leaving or finding a landmark, or a check-in, bursts from your dot.
  Each neighbourhood first you complete fills in a step on a six-hex progress
  row (on the summary, or in a banner over the map), and the sixth gets a
  full-screen *You're a local*, once (during a walk it waits for the summary).
  Phones buzz briefly. With reduced motion on, you get the cards and final
  numbers without the movement.
- **Trends**: new hexes, points or distance per day, week or month. Private:
  worked out on your device.
- **Unexplored grid**: an outline of the hexes you haven't visited yet.
- **GPX import**: bring in recent walks exported from Strava, Komoot, Garmin and
  similar apps. Imported tracks get the same walking-only check, so the file
  needs timestamps. Only walks from the last 7 days, and each walk only once.
- **Backup / restore** as JSON. Your map lives on your device (`localStorage`).
  If you sign in, it also comes back from your account after a reinstall or on
  a new phone: your hexes, visit counts and walks are merged in, nothing lost.
  It stays in step across devices too: walk with the phone app and the map in
  your browser picks it up when you open it, switch back to the tab, or every
  couple of minutes while it's open (only what changed is downloaded).
- **Installable and offline**: add it to your home screen and it opens like an app.
- **Share cards**: turn the part of the map you're looking at, plus your totals,
  into an image for the share sheet. No account needed.
- **Privacy zones**: up to 3 circles (around home or work, say). Hexes inside them
  are never uploaded and never appear on share cards. Zones stay on your device.

## Look and feel

Everything happens over the map. Start or stop a walk at the bottom, open
**Me** (score, streaks, trends, badges, areas; the gear opens Settings) on the
left and **Friends** (Feed, Friends, Ranks, Challenges) on the right. Check in,
Leave a landmark and Locate sit on the right edge. Destructive actions (clearing your map,
removing a friend, deleting a challenge or your account) ask in a centred
dialog. Colour roles: green is for walking now and actions, ember for heat
only, blue for friends only. The app follows the system light or dark mode.

## Community (optional)

Sign in with your email and a password to make Scoop social:

- **Friends**: add each other with an invite code or link. Friends see each
  other's maps (not the dates), walks, check-ins, scores and the district they walk most.
  Friendships last a month: in its last week you both tap *Renew*, and it only
  renews once you both have. A lapsed friendship can be renewed for 30 days.
- **Compare**: overlay a friend's hexes on your map, with a count of hexes you
  share, hexes only you have and hexes only they have.
- **Feed and kudos**: friends' walks, check-ins and badges, with emoji kudos.
- **Check-ins**: check in at a hex you've walked through with a photo (+3),
  coffee (+2), food (+2), or a meetup (+5, but only once a friend checks in at
  the same hex within 30 minutes). Check-in points fade like hexes do.
- **Official areas**: every hex is tagged with its country, city and district
  from OpenStreetMap's administrative boundaries (looked up via the Overpass
  API, cached on the device, never drawn on the map). Where OSM has no
  districts, Scoop's own outlines in `districts.geojson` are used instead
  (Greater Cairo and Giza, Alexandria, El Gouna and Hurghada so far). Hexes in those upload straight away, and the
  server fills in their country and city (learned from tagged hexes in the
  same district, or else in the same governorate). Elsewhere a hex waits for its OSM
  lookup, for up to 3 days. There is no "my district" to choose: the home
  panel shows the district you're standing in, with where people walk,
  landmarks and circles. Ranks, the weekly district matchup and "local"
  status follow the district you score most in (heat-weighted, so it moves
  slowly), with its city and country.
- **Leaderboards**: your friends, everyone in your district, city or
  country, or everyone anywhere, by current score or points earned this week
  or month. Outside the friends board only you and your friends are named;
  everyone else shows up as an anonymous Explorer.
- **Challenges**: race invited friends over 1–30 days, wherever they live. Each
  of you is ranked in your own district by the points you earn there, and the
  best percentile wins (6th of 500 beats 3rd of 4).
- **Landmarks**: leave a note on the hex you're standing in (a viewpoint, a bit of
  history, street art, nature, food, a hidden gem) with a title and an
  optional note, using the flag button on the right edge (it and the check-in
  button stay there during a walk, so you can do both without stopping). When another explorer
  passes through that hex, walking or just with the map open, Scoop tells them
  with a banner (and, in the Android app with the screen off during a walk, a
  notification). *Check it* opens the landmark and checks it off, then asks
  *Worth the stop?* 👍 or 👎. On the map, landmarks you haven't found yet show
  as **?**, but their 👍 count shows on the pin and their votes in the sheet,
  so you can tell from afar whether one is worth the walk. A hex can hold
  several landmarks: its pin shows how many, and tapping it lists them.
  You see how many explorers found each of yours, and their votes.
  Points (they fade like check-ins): leave one +3, find one +2, and +1 to the
  author each time theirs is found or gets a 👍. Removing a landmark takes back
  what it earned its author. One with 3 or more 👎 and at least twice as many
  👎 as 👍 is hidden from everyone but its author. Everyone signed in can find landmarks, but only you and
  your friends see who left one. Up to 25 out at once, three of yours per hex; none
  inside privacy zones. You're told about a landmark once every 12 hours at
  most, and only once you're well inside its hex.
- **Admin mode** (admins only): place a landmark by hand anywhere, without
  walking there. Admins get an *Admin mode* switch in Settings. With it on, tap
  any hex on the map: it's outlined and the usual *Leave a landmark* form opens
  for it. These are ordinary landmarks from the admin's own account (friends
  see their name, the usual points), but the 25-out and three-per-hex limits
  don't apply. Privacy zones still do. Make someone an admin, or stop them
  being one, in the SQL editor:
  ```sql
  insert into public.admins (user_id) select id from auth.users where email = 'you@example.com';
  delete from public.admins where user_id = (select id from auth.users where email = 'you@example.com');
  ```
- **Community map**: every street hex anyone walked, shaded by how warm it still is
  (the same heat the district card averages). Strangers show as a count, never a
  name; your friends' names show, plus who got there first. It's on under both
  home tabs and for people who haven't signed in yet (heat and counts only), and
  never drawn under your own hexes, so yours stay solid. Settings can turn it off.
- **Walk first, sign in later**: hexes and walks recorded before you sign in are
  added to your account on the first sync after you do.
- **Badges and streaks**: 12 badges, plus your current and best daily walking streak.

What gets uploaded: hex ids with their first and last visit times, visit
counts and areas, and walk totals (start, end, km, new hexes). Visit times are
only used for scoring and for restoring your own map on your devices; nobody
else can read them. **GPS tracks are never uploaded.** See [privacy.html](privacy.html).
Without an account, nothing changes and nothing leaves your device.

### Setting up the backend

The community features run on [Supabase](https://supabase.com) (the free tier is
enough). Until `config.js` is filled in, the app runs without them.

1. Create a Supabase project.
2. Apply the schema. Either run `supabase db push` with the
   [Supabase CLI](https://supabase.com/docs/guides/cli), or paste
   `supabase/migrations/*.sql` into the SQL editor. This creates the tables, row
   level security, the scoring and leaderboard functions, and the private
   `checkin-photos` storage bucket.
3. *Authentication → Providers → Email*: keep email sign-in on and set the
   minimum password length to 8 (the app asks for the same). People sign in
   with an email and a password. *Forgot password?* emails a code
   (`resetPasswordForEmail`), so the project needs an SMTP sender under
   *Authentication → Emails*, and the *Reset password* template must include
   `{{ .Token }}`. Turn *Secure password change* off so *Settings → Password*
   works without an email.
4. Copy the project URL and the **anon** key from *Project Settings → API* into
   `config.js`. The anon key is public by design, because row level security
   decides what each user can do. Never put the `service_role` key in the app.

## Tests

```sh
npm test          # unit tests for the community helpers (node --test)
npm run test:db   # schema + row level security tests against a local Postgres 16
                  # (set PGURL to a superuser connection, default postgres:///postgres)
```

GitHub Actions runs both, and checks that every script parses
(`.github/workflows/test.yml`), before building an APK or deploying the web
app. A failing test stops both.

## Android app

Every push to the default branch and every pull request builds an APK with
GitHub Actions (`.github/workflows/android.yml`), downloadable from the run's
artifacts. Testers only get a release when you publish one: *Actions → Android
APK → Run workflow* on the default branch, with *Publish a release* ticked and
what's new in *notes*. The release notes include the APK's SHA-256.

**To install:** on your phone, open the repo's **Releases** page, download
`scoop.apk` from the latest release and open it. The first time, Android asks
you to allow installs from your browser. Newer APKs install over the old one
and keep your data.

**Invite links open the app.** Friend and circle invites
(`…/scoop/?invite=CODE`, `?circle=CODE`) open the Android app when it's
installed, and the web app otherwise. Android checks
`https://adhameltantawy.github.io/.well-known/assetlinks.json` when the app is
installed. That file comes from the `AdhamEltantawy.github.io` repo, and a copy
is in `android/assetlinks.json`; it names the release key's certificate, so
update both if the key ever changes. Only `/scoop/` itself is claimed, so links
to `privacy.html` still open in the browser. Some apps, like Instagram, open
links in their own browser, and there the web app opens instead.

**Updates:** the app checks the latest release when it opens (and when you come
back to it, at most every 6 hours). If it's newer than the one you have, it says
so and opens the release page; tap "Later" and it waits 3 days before asking
about that version again. Builds made locally, rather than by CI, are never
nagged. A release signed with a different key can't be installed over the app,
so then it says the update needs a fresh install and offers to export a backup
first. (`update.js`)

The Android app keeps recording a walk with the screen off. It shows a
notification while a walk is running. When asked, allow location access
(*While using the app* is enough) and notifications.

It's the same web app wrapped with [Capacitor](https://capacitorjs.com), plus:
- background GPS via `@capacitor-community/background-geolocation`
- backups exported through Android's share sheet
- the back button minimizes the app instead of quitting it, so walks keep going

**Switching it off, or retiring old versions.** In the Supabase SQL editor
(`supabase/migrations/20261123000000_app_gate.sql` and
`20261211000000_ios_platform.sql` have the details):

```sql
-- Builds before Scoop 1.0.57 show "Time to update Scoop", which links to the latest release
update public.app_gate set min_build = 57;
-- iPhone builds have their own numbers and link (TestFlight or the App Store)
update public.app_gate set min_build_ios = 12, update_url_ios = 'https://testflight.apple.com/join/…';
-- Switch the Android and iPhone apps off for everyone but you (off_web = true covers the web app too)
update public.app_gate set off = true, message = 'Back on Friday',
  allowed = array[(select id from auth.users where email = 'you@example.com')];
-- Back on
update public.app_gate set off = false, message = null;
```

The app checks when it starts and when it comes back to the foreground, and
remembers the answer, so it stays stopped offline. Builds from before this
switch existed can't be stopped.

**Building locally** (needs Node 22, JDK 21 and the Android SDK):

```sh
npm ci
npm run android:sync          # copies the web app into android/
cd android && ./gradlew assembleDebug
# → android/app/build/outputs/apk/debug/app-debug.apk
```

A debug build is signed with Android's debug key, so it can't install over a
release (uninstall first, or use another phone). It also counts as build 1, so
the app gate asks it to update whenever `min_build` is set. `assembleRelease`
needs the private key in `SCOOP_KEYSTORE` and `SCOOP_KEYSTORE_PASSWORD`.

or run `npm run android:open` to work in Android Studio.

**Signing:** CI signs with the private key in the `SCOOP_KEYSTORE_BASE64` and
`SCOOP_KEYSTORE_PASSWORD` repository secrets (alias `scoop`, one password for
the key and the store). Without them, release builds fail: there's no key in
the repo. (The key that used to be there, certificate `66:67:46:FA…`, is
public and signed releases up to 1.0.143.) Keep the keystore file and its
password backed up: losing either means everyone reinstalls. Each release's notes name the certificate it's
signed with (*Signing certificate SHA-256*), and each build knows its own
(`build.js`, written by `scripts/build-web.mjs` from `SCOOP_SIGNER`). That's how
the app knows when a release needs a fresh install. Switching keys means
uninstalling once, so export a backup first.

## Running it in a browser

It's a static site with no build step. Leaflet, h3-js and supabase-js are
included in `vendor/`.

**Locally:**

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

**On your phone (Android or iPhone):** open
<https://adhameltantawy.github.io/scoop/> and use *Add to Home Screen*. Every push to
the default branch redeploys it via `.github/workflows/pages.yml`, once the tests pass. One-time setup: *Settings → Pages
→ Source: GitHub Actions*.

On iPhone, keep the app open with the screen on while walking: iOS stops giving
location to web apps once the screen locks.

## Tips

- Keep the app open with the screen on while walking. Mobile browsers pause
  location in background tabs. The app asks the phone to keep the screen awake
  while a walk is running.
- Export a backup now and then. Clearing your browser data erases your map.

## Files

| File | Purpose |
| --- | --- |
| `index.html`, `style.css`, `tokens.css` | UI: the map plus bottom sheets. Colours, type, radii and motion live in `tokens.css` (Ember & Nile, light and dark) |
| `app.js` | Map, H3 logic, GPS tracking, storage |
| `celebrate.js` | Celebrations: hex burst, count-ups, banner and the full-screen moment |
| `social-core.js` | Pure helpers: heat and scores, edge band, areas, trends (unit tested) |
| `areas.js` | Official country / city / district lookup (OpenStreetMap via Overpass) |
| `districts.geojson` | Scoop's own district outlines where OSM has none; edit on geojson.io, ids `r9` + 11 digits |
| `social.js`, `config.js` | Community features, share cards, privacy zones |
| `supabase/migrations/` | Database schema, row level security, scoring (Supabase) |
| `supabase/tests/`, `scripts/test-db.sh`, `tests/` | Schema and unit tests |
| `privacy.html` | Privacy notice |
| `sw.js`, `manifest.webmanifest`, `icons/` | Install / offline support |
| `vendor/` | Leaflet 1.9.4, h3-js 4.1.0, supabase-js 2.117.2, Capacitor core runtime (with licenses) |
| `android/`, `capacitor.config.json`, `scripts/build-web.mjs` | Android app (Capacitor) |
| `assets/` | Source images for the Android icon and splash screen |
| `docs/production-plan.md` | What has to change before a public launch, in order |

Map tiles © OpenStreetMap contributors (or © Esri, depending on the map style you pick).
