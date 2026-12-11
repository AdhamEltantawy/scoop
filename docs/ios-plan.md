# iOS plan

How Scoop gets onto iPhones as a real app (not the *Add to Home Screen* web
app, which stops tracking when the screen locks). Written 8 December 2026.

## Decisions (made 8 December 2026)

| | Decision |
| --- | --- |
| Building | No Mac. Every iOS build runs in GitHub Actions on macOS (free: the repo is public). Testing is on your own iPhone, through TestFlight. |
| Distribution | TestFlight first: friends join with a public link. The App Store comes later; everything TestFlight needs is also needed there. |
| Apple account | Apple Developer Program, personal ($99 a year). Your legal name is shown as the developer on TestFlight and the App Store. |
| Walk reminders | Not on iOS for now. iOS can't wake an app when you start walking without *Always* location. The in-app *Looks like you're walking* banner still works. |

## What carries over

Scoop is already a Capacitor app, so the iPhone app is the same web code in a
native shell. Almost everything works unchanged:

| Piece | On iOS |
| --- | --- |
| Map, hexes, scoring, social, circles, sign-in | Same code |
| Walks with the screen off (`@capacitor-community/background-geolocation`) | Supported: needs the location background mode and permission texts |
| Circle and plan reminders (`@capacitor/local-notifications`) | Supported |
| Backup export and share cards (`Filesystem`, `Share`) | Supported |
| Login kept in native preferences (`Preferences`) | Supported |
| Invite links opening the app (Android App Links) | Becomes Universal Links: a new file on the website |
| Walk reminders (`WalkDetector.java`, Android activity recognition) | Dropped (decision above) |
| Landmark notifications (`LandmarkNotifier.java`) | Rebuilt with `LocalNotifications`, no native code |
| Update notice (`update.js`, GitHub Releases) | Off: TestFlight and the App Store update the app themselves |
| Android back button | No equivalent. Every sheet and dialog already has a close button |
| Vibration (`navigator.vibrate`) | Missing in iOS WebViews: use `@capacitor/haptics` |

No new Swift code is needed for v1.

## Phase 0: accounts (you, about 2 days of waiting)

1. **Enrol** in the Apple Developer Program from the *Apple Developer* app on
   your iPhone (no Mac needed). The Apple ID needs two-factor authentication.
   Approval usually takes a day or two.
2. **Create the app** in App Store Connect: bundle ID
   `io.github.adhameltantawy.scoop` (the same as Android). App names are
   unique across the App Store, so "Scoop" may be taken. Have a fallback
   ready, such as "Scoop: Walk Your City". The name under the icon can stay
   "Scoop" either way.
3. **Make an App Store Connect API key** (*Users and Access → Integrations*,
   role **Admin**, so CI can create the signing certificate itself). Add four
   repository secrets: `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64` and
   `APPLE_TEAM_ID`. As with the Android key, Claude never handles it.
4. **Install TestFlight** on your iPhone.

## Phase 1: first build on your iPhone (code, M)

Goal: the app opens on your phone from TestFlight, the map loads and you can
sign in. Internal testers (you) don't need Apple's review.

**1.1 Fix platform detection first (S, blocks everything). Done 11 December
2026:** `supabase/migrations/20261211000000_ios_platform.sql`; error reports
and app events accept `'ios'` too. `gate.js`,
`errors.js` and `events.js` call every native build `'android'`. Live
`app_gate` has `min_build = 143`, so iOS builds 1, 2, 3… would be told to
update and locked out.
- Send `Capacitor.getPlatform()` (`'ios'`, `'android'` or `'web'`).
- Migration: `app_gate` gets `min_build_ios` and `update_url_ios`, and
  *off* applies to iOS as it does to Android. Until it's applied, an `'ios'`
  call falls through to the web rules (never *update*), which is safe.
- `update.js` runs on Android only.
- Wherever `WalkReminder` is set up, `registerPlugin` returns an object on
  iOS too. Calls to it fail, but the reminder switch would still show. Make
  it `null` off Android.

**1.2 Add the iOS project (S).** `@capacitor/ios` 8.5.3,
`npx cap add ios`, commit `ios/` as `android/` is. Capacitor 8 uses Swift
Package Manager. If background-geolocation 1.3.1 has no SPM support, use
CocoaPods instead (`--packagemanager CocoaPods`).
- `Info.plist`: location texts (`NSLocationWhenInUseUsageDescription`, and
  `NSLocationAlwaysAndWhenInUseUsageDescription`, which the plugin requires
  even though Scoop never asks for *Always*), `UIBackgroundModes: location`,
  `ITSAppUsesNonExemptEncryption: NO` (HTTPS only, so no export paperwork),
  portrait only.
- A privacy manifest (`PrivacyInfo.xcprivacy`) declaring the UserDefaults use
  behind `Preferences`.
- Icon and launch screen from `assets/` with `@capacitor/assets`. iOS icons
  can't be transparent, so check `icon-only.png` has no alpha.
- `appendUserAgent` (production plan 11) in `capacitor.config.json` covers
  both apps.

**1.3 iOS workflow (M).** `.github/workflows/ios.yml`, mirroring
`android.yml`:
- Pull requests and pushes: tests, then a simulator build without signing, so
  a broken iOS build shows up on the PR. Needs no secrets.
- *Run workflow* with *Upload to TestFlight* ticked, on the default branch:
  archive, sign with automatic signing and the API key
  (`-allowProvisioningUpdates`), upload to TestFlight. Build number = the run
  number; version `1.0.<run>`.
- macOS runners are slower and fewer: expect 15–25 minutes a build.

**Check on the phone:** map tiles load. iOS serves the app from
`capacitor://localhost`, and WebKit doesn't send a `Referer` from that
address, which the OpenStreetMap tile policy asks for. If tiles are refused,
this brings forward the tile provider in production plan 11.

## Phase 2: walks on iPhone (code + you walking, M–L)

The riskiest part, and the reason for the native app. Test on real walks
early.

**2.1 Walks with the screen off (M).** The watcher already handles iOS. What
to prove on real walks:
- Fixes keep arriving with the phone locked and in a pocket for 30+ minutes,
  with the blue location pill showing.
- The walk logic keeps working in the background: the 30 s hex hold, the
  speed pause and the 10 s walk save (production plan 10.2) are timers, and
  iOS may slow timers in a background WebView. If they stall, drive that work
  from each fix instead of from timers.
- A walk survives iOS closing the app (the 10.2 resume).
- Battery over an hour's walk.
- *Allow Once* and *Don't Allow* both end in a clear message, not a stuck walk.

**2.2 Landmark notifications (S).** On iOS, `social.js` posts *You're passing
a landmark* through `LocalNotifications` (the landmark id in `extra`). A tap
on it opens the landmark (`localNotificationActionPerformed`). Same rules as
Android: only while walking with the app in the background.

**2.3 iPhone copy (S).** Five messages say "Android settings" (`app.js`,
`social.js`, `circles.js`, `home.js`) and the walk tip mentions the Android
notification. Use one helper that says "iPhone Settings → Scoop" on iOS. The
privacy notice gets an iOS line (no walk reminders, location only during a
walk).

**2.4 Fit and feel (S–M).** Safe areas around the notch, Dynamic Island and
home bar (`viewport-fit=cover` and five `safe-area-inset` rules are already
there). The keyboard over sheets. Status bar colour. Haptics through
`@capacitor/haptics` where `navigator.vibrate` is used.

**2.5 Invite links (S).** Universal Links: an `apple-app-site-association`
file next to `assetlinks.json` in the `AdhamEltantawy.github.io` repo, for
`/scoop/` and `/scoop`, plus the Associated Domains entitlement. Then check
that Apple's CDN serves it
(`https://app-site-association.cdn-apple.com/a/v1/adhameltantawy.github.io`):
GitHub Pages may not serve the extensionless file the way Apple expects. The
`appUrlOpen` handling in `app.js` already works unchanged.

**2.6 Keep the map safe (S).** iOS can clear a WebView's storage when the
phone is short of space. Signed-in maps come back from the account, but a
signed-out map would be lost. On iOS, also write the backup file to the app's
own storage (`Filesystem`, `Directory.Library`) after each walk, and restore
it on launch if `localStorage` is empty.

## Phase 3: friends on TestFlight (you + code, S, plus Apple's review)

1. **Beta App Review info** (you, in App Store Connect): what to test, a
   feedback email (testers can see it), and a **demo account** for the
   reviewer. Make a dedicated test account, since sign-in is email and
   password.
2. Apple reviews the first build for external testers, usually within 1–2
   days. Later builds of the same version mostly skip it.
3. **Public link**, shared like the APK link. Builds expire after 90 days, so
   publish at least every couple of months.
4. **Gate**: set `update_url_ios` to the TestFlight link. Raise
   `min_build_ios` only to retire broken builds.
5. The website's install instructions point iPhone users to the TestFlight
   link instead of *Add to Home Screen*.

## Phase 4: App Store (later)

Listed so nothing surprises you; most of it overlaps the production plan.
- **Privacy labels.** Email and user id (account), and location: hex ids
  synced to your account are location linked to you. Crash and usage data
  from `errors.js` and `events.js`.
- **User content rules (guideline 1.2).** Reporting and blocking are built.
  Terms that forbid objectionable content are still needed (production plan
  13).
- **Account deletion in the app:** built.
- **Background location:** the review notes explain walk tracking; a short
  screen recording of a walk helps.
- Screenshots (6.9" iPhone), description, age rating, support URL (can be
  the GitHub repo or `privacy.html`).

## Order and size

| Step | Who | Size | Blocks |
| --- | --- | --- | --- |
| 0 Accounts and secrets | You | ~2 days waiting | Everything after 1.1 |
| 1.1 Platform detection + gate migration | Code | S | First build |
| 1.2–1.3 iOS project and workflow | Code | M | First build |
| 2.1 Screen-off walks, field tested | Code + you | M–L | Phase 3 |
| 2.2–2.6 Landmarks, copy, fit, links, storage | Code | M total | Phase 3 |
| 3 External TestFlight | You + code | S + review | |
| 4 App Store | You + code | M | Production plan 13 |

1.1 and 1.2 can start before the Apple account is ready: the simulator build
in CI needs no signing. Android is unchanged throughout. Every change keeps
its current behaviour and is tested the same way.

## Risks

- **Background timers (2.1):** the one that could need real rework. Found on
  the first locked-phone walk, so do that walk early.
- **Map tiles from `capacitor://` (1.3 check):** may force the tile provider
  decision earlier than planned.
- **No Mac:** every native fix is a 15–25 minute CI round trip with no
  debugger. Safari's Web Inspector also needs a Mac. Errors from the phone
  reach `client_errors` (`errors.js`), which makes up for some of that.
- **App name:** "Scoop" may be taken in the App Store.
