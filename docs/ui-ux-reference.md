# Scoop: UI/UX reference

_Written 16 November 2026, from the code on branch `landmarks-anywhere-feed-fix` (commit `083ed1e`)._
_Updated 17 November 2026 for the belonging flow (PRs #20, #21 and #22, branch `belonging-home`). What
changed is summarised in [§21](#21-belonging-flow-what-changed-november-2026) and what's left to do in
[§22](#22-next-steps); the sections in between were corrected where the belonging flow changed them._

This document describes Scoop as it is built today: every screen, state, flow,
piece of copy and design token, so design work can start from what exists. It
describes behaviour, not implementation. Where a number matters to the
experience (a distance, a time limit, a zoom level), it's given. Sources are
`index.html`, `style.css`, `tokens.css`, `app.js`, `social.js` and
`social-core.js`.

---

## Contents

1. [The product in one page](#1-the-product-in-one-page)
2. [Design principles already in the product](#2-design-principles-already-in-the-product)
3. [Platforms and modes](#3-platforms-and-modes)
4. [Information architecture](#4-information-architecture)
5. [The main screen: map and floating chrome](#5-the-main-screen-map-and-floating-chrome)
6. [The walk: phases and the stats card](#6-the-walk-phases-and-the-stats-card)
7. [Map visual language](#7-map-visual-language)
8. [Sheets, screen by screen](#8-sheets-screen-by-screen)
9. [Overlays: onboarding, dialog, banners, toasts](#9-overlays-onboarding-dialog-banners-toasts)
10. [Key user flows](#10-key-user-flows)
11. [Scoring, heat and badges (what the numbers mean)](#11-scoring-heat-and-badges-what-the-numbers-mean)
12. [Social model: who sees what](#12-social-model-who-sees-what)
13. [Design system](#13-design-system)
14. [Component catalogue](#14-component-catalogue)
15. [Empty, loading, error and offline states](#15-empty-loading-error-and-offline-states)
16. [Notifications (Android)](#16-notifications-android)
17. [Accessibility and internationalisation](#17-accessibility-and-internationalisation)
18. [Microcopy reference](#18-microcopy-reference)
19. [Known UX gaps and open questions](#19-known-ux-gaps-and-open-questions)
20. [Glossary](#20-glossary)
21. [Belonging flow: what changed (November 2026)](#21-belonging-flow-what-changed-november-2026)
22. [Next steps](#22-next-steps)
23. ["My district" removed](#23-my-district-removed-2026-11-21)
24. [Smart home](#24-smart-home-2026-11-28)
25. [From install to a second walk](#25-from-install-to-a-second-walk-2026-12-04)

---

## 1. The product in one page

**Scoop turns walking around your city into filling in a map.** The world is
divided into hexagons about the size of a street block (H3 resolution 10,
roughly 0.015 km² each). When you walk through a hex, it lights up. Over weeks
it cools from ember red to warm grey unless you walk it again. The map is never
lost; it just shows what you've walked _recently_.

**Core loop:** open the app → tap _Start walk_ → walk → watch new hexes appear
→ tap _Stop walk_ → see a summary (distance, points, new hexes, badge) → come
back later to warm hexes up again or push into the unexplored grid.

**Optional social layer** (needs an account; email code sign-in):
friends, comparing maps, a feed with kudos, check-ins at places, leaderboards by
district/city/country, time-boxed challenges between friends, and
**landmarks**: notes left on a hex that other explorers are told about when
they pass through.

**Who it's for:** people who walk in a city and like seeing progress. The
current launch focus is Greater Cairo and Giza (the app ships its own district
outlines there, and Arabic names render correctly), but it works anywhere.

**Privacy stance (it shapes the UI):** your map lives on your phone. Without an
account nothing leaves the device. With one, only hex ids, visit counts/times
and walk totals are uploaded. **GPS tracks never leave the phone.** Privacy
zones (up to 3 circles) hide everything inside them from uploads and share
images.

---

## 2. Design principles already in the product

These are visible in the code and copy. Keep them unless deliberately changing
direction.

1. **The map is the app.** There are no pages. Everything happens over a
   full-screen map: floating cards on top, buttons at the bottom and right edge,
   bottom sheets for everything else.
2. **One primary action.** _Start walk_ / _Stop walk_ is the biggest thing on
   screen, centred at the bottom, always reachable by thumb.
3. **Colour has strict roles** ("2c: warmth is the brand", since the belonging flow).
   - **Ember (`--accent`)**: shared warmth and the main action: Start walk, primary buttons, recording.
   - **Blue (`--you`)**: you and your choices: your dot and ring, your rank row, selected options,
     switches, your points, this walk's outline.
   - **Pine (`--friend`)**: friends and circles.
   - **Ink (`--ink`)**: alerts and secondary actions; your own kudos.
   - **Heat scale**: map heat only.
   - **Amber (`--warning`)**: the paused state and renew prompts.
   - **Crimson (`--danger`)**: destructive actions only.
4. **The walk tells you its state.** The top card changes layout for each
   phase (waiting for GPS, warming up, recording, paused) so you always know
   whether you're being counted.
5. **Forgiving by design.** Hexes are never lost, only cooled. Restoring a
   backup merges and never deletes. Paused walks keep their hexes. Stopping
   too early says why nothing was saved.
6. **Destructive actions are centred dialogs**, with a safer alternative
   offered where one exists (_Export a backup first_).
7. **Calm copy.** Plain, short, second person, no exclamation marks except in
   invite text and the empty feed. Explains _why_ ("Step away from tall
   buildings").
8. **Private by default, and it says so.** Footnotes in Me, Settings, sign-in
   and Friends repeat what stays on the phone and what others see.
9. **Light outdoors, dark at night.** Light mode is the default (readable in
   sunlight); dark follows the system setting.

---

## 3. Platforms and modes

| | Web / PWA (Android, iPhone, desktop) | Android app (Capacitor wrapper) |
| --- | --- | --- |
| Install | _Add to Home Screen_ | Sideloaded APK from GitHub Releases |
| GPS with screen off | No. Screen must stay on; app requests a wake lock during a walk | Yes. Foreground notification "Scoop is recording your walk" |
| Walk reminders | No | Yes, opt-in (activity recognition) |
| Landmark notifications | No (banner + vibration only) | Yes, when the screen is off |
| Backup export | Downloads a `.json` file | Opens the Android share sheet |
| Back button | Browser default | Closes dialog → sheet → onboarding, else minimises (never quits mid-walk) |
| Tip under Walking settings | "Keep the screen on while walking: phones pause location in background tabs." | "Walks keep recording with the screen off — look for the notification." |

**Two app modes, controlled by CSS body classes:**

- **Community off** (no backend configured): no Friends button, no check-in or
  landmark buttons, and the walk button stays centred thanks to a spacer.
- **Community on, signed out**: the Friends button shows; tapping it opens
  sign-in. Check-in and landmark buttons are hidden.
- **Signed in**: check-in and landmark buttons appear on the right edge.

**Body state classes** (useful for designing every combination):
`walking`, `community-on`, `signed-in`, `sheet-open`, `comparing`,
`landmark-alert-on`, `has-fix`, plus `data-phase` = `empty | idle | gps | warm | rec | paused`.

---

## 4. Information architecture

```
Map (always underneath)
├── Stats card (top)                  ← changes with walk phase
├── Compare bar (under stats)         ← only while comparing with a friend
├── Right edge: Check in · Leave a landmark · Locate
├── Banners (above bottom row): "Looks like you're walking" · Landmark alert
├── Bottom row: [Me] [Start/Stop walk] [Friends]
│
├── Me sheet
│   ├── Explore Scoop sheet (also from Settings → Help)
│   ├── Settings sheet (gear)
│   │   └── Privacy zones sheet
│   ├── Sign in sheet (if signed out)
│   └── Share map as image (system share sheet)
├── Friends sheet (signed in; else → Sign in)
│   ├── Feed
│   ├── Friends  (invite code, add, requests, list, lapsed)
│   ├── Ranks    (Friends / District / City / Country / Everyone × Now / Week / Month)
│   └── Challenges
│       ├── New challenge
│       └── Challenge detail
├── Check in sheet
├── Landmark sheet (several modes: leave · list on hex · found · secret · yours)
├── Walk saved (summary) sheet
├── Onboarding (first launch; welcome · what's inside · how your map works ·
│   private by default · plan your first walk, + "Location is off")
├── Tip (one at most a day, after a walk, pointing at a button)
└── Confirmation dialog (destructive actions)
```

Only one sheet is open at a time. Opening a sheet closes any other. Navigation
"back" inside sheets uses a text link at the top-left (`‹ Settings`,
`‹ Challenges`); there's no navigation stack beyond that.

---

## 5. The main screen: map and floating chrome

### Layout (portrait phone)

```
┌───────────────────────────────┐
│ ┌───────────────────────────┐ │  Stats card · 12px + safe area from top
│ │  1,204    318     18.2    │ │  14px side margins, max 492px wide
│ │  hexes   points  km² expl.│ │
│ │  ▓▓▓▓▓▓▒▒▒░░░░  64% warm  │ │
│ └───────────────────────────┘ │
│ ┌ (Compare bar, if on) ─────┐ │
│          ( toast )            │
│                               │
│            MAP                │
│                          (✚)  │  Check in      52px round
│                          (⚑)  │  Landmark      52px round, 12px gap
│                          (◎)  │  Locate        52px round
│ ┌ banner (nudge/landmark) ──┐ │  100px + safe area from bottom
│ (·)  [ ⬢  Start walk     ] (👥)│  Bottom row: 56px · 64px pill · 56px
│ © OSM                         │  30px + safe area from bottom
└───────────────────────────────┘
```

- **Map**: full-bleed, no zoom buttons (pinch only). Attribution sits bottom-left
  above the bottom row.
- **Me button** (left, 56px circle): white with a 3px green ring and the user's
  initial (`·` when signed out).
- **Walk button** (centre, flexible width, 64px tall, fully rounded): green with
  a hexagon glyph and "Start walk". While walking it turns ink-coloured
  (near-black in light mode) with a square stop glyph and "Stop walk".
- **Friends button** (right, 56px circle): two-person icon. Only with community
  on; hidden while walking.
- **Edge controls** (right, stacked): Check in (pin with plus), Leave a landmark
  (flag), Locate (crosshair). Check in and Landmark appear only when signed in
  and **stay visible during a walk**. Locate moves into the bottom row while
  walking (green crosshair, replacing Friends).
- When the landmark alert banner is up, the edge controls move up (to 180px from
  the bottom) so they aren't covered.

### While walking

```
(  spacer  ) [ ■  Stop walk ] (◎ green)
```

The Me and Friends buttons hide, so a stray tap can't open a sheet mid-walk.
The map follows your position until you drag it; tapping Locate re-enables
following.

### Your position

A dark dot (8px radius, 3px white ring) with a faint accuracy circle (10%
fill). While a walk is waiting for GPS the dot turns grey (`#8A8178`). During a
walk, the hex you're standing in gets a dashed dark outline (dash 4 3, 1.6px).

---

## 6. The walk: phases and the stats card

The stats card at the top has **six layouts**, one per phase. This is the
product's main feedback surface.

| Phase | When | Card content |
| --- | --- | --- |
| `empty` | No walk, nothing ever explored | **"Your map is waiting"** / "Tap Start walk and head out. Your first hexes light up once you've walked 100 m." |
| `idle` | No walk, map has hexes | 3 stats (hexes · points · km² explored) + **warmth bar** (segments coloured by heat band, sized by hex count) + "NN% warm" |
| `gps` | Walk started, GPS not accurate enough yet | Grey pulsing dot · "Waiting for better GPS" · big **±NN m** · "needs ±40 m" · "Step away from tall buildings. We'll start on our own." |
| `warm` | GPS OK, first 100 m not yet walked | Green ring dot · "Warming up" · timer · big **NN m** "until hexes start counting" · green progress bar |
| `rec` | Recording | Green pulsing dot · "Recording" · timer · big green **+N** "new hexes" · **N.NN** "km this walk" |
| `paused` | Moving faster than walking speed | Card turns amber (`--warning-bg`, 1.5px amber border) · pause glyph · "Paused · moving faster than walking" · countdown · **"Looks like you're on wheels"** · "Recording picks up again after a minute at walking speed. Your N new hexes are safe." |

**Timer** format: `m:ss`, or `h:mm:ss` after an hour. It updates every second.

### Rules behind the phases (affect what users perceive)

- **GPS accuracy threshold**: set in Settings (25 / 40 / 75 / 150 m; default 40).
  Worse fixes are ignored.
- **Warm-up**: hexes only start counting after 100 m along your route. Then the
  first 100 m _is_ credited, starting hex included. This prevents "I opened the
  app at home and got my building's hex".
- **Inner 90%**: a hex only unlocks when you're well inside it, so walking along
  a street doesn't unlock the hex across the road.
- **Speed limit**: 9 km/h (Walking) or 16 km/h (Walk + run). Pauses after 3 fast
  readings in a row; resumes after a full **minute** at walking speed (red lights
  and traffic jams don't resume it). Hexes are held 30 s before being saved, so
  when a car pulls away the hexes from just before are dropped.
- **Stopping with nothing saved** (under 100 m): no summary; a toast says
  "Nothing recorded · hexes count once you've walked 100 m".

### Map during a walk

Hexes from this walk are drawn in **bright mint green** (`--walk`) with a dark
green outline, on top of the heat layer, so you can see this walk's trail. When
the walk ends they become ember (just walked).

---

## 7. Map visual language

### Layers, bottom to top

| Layer | Look | When visible |
| --- | --- | --- |
| Basemap | OSM (default), Esri streets, Humanitarian, Satellite | Always; picked in Settings |
| Community map | Violet heat bands `--community-0`…`-3` (heat ≥ .75 / .5 / .25 / older), no stroke; every hex anyone walked, so it never reads as yours (hidden under 3% heat). Never drawn under your own hexes (or the walk in progress), so yours keep their own opacity | Everyone (signed out: heat and counts only), both home tabs, on by default (Settings can turn it off), zoom ≥ 14 |
| Privacy zones | Grey dashed circle (dash 6 5), 12% fill | Only after "Show on map" or adding a zone |
| Unexplored grid | Thin dark hex outlines (white on satellite) | Toggle on (default), zoom ≥ 12, not too many hexes in view |
| Explored hexes | Five heat bands (below) | Always |
| This walk | Mint green fill, dark green stroke | During a walk |
| Friend overlay | Blue outlines **inset to 86%** with 14% blue fill, so your heat colours still show inside | While comparing |
| Your position | Dark dot + accuracy circle | Once there's a GPS fix |
| Check-in pins | 30px white circle, emoji, blue border (green if yours) | Zoom ≥ 16 |
| Check-in bubbles | 20px circle with a count, grouped by block; tap zooms in | Zoom 13–15 |
| Landmark pins | 30px rounded square (8px radius) | Signed in, zoom ≥ 15 |

### Heat bands

Heat halves every 30 days since your last walk through a hex.

| Band | Label | Heat | Fill | Stroke | Fill opacity |
| --- | --- | --- | --- | --- | --- |
| 0 | Now | ≥ 0.75 (< ~12 days) | `#E0301E` | `#9A1D0E` | .72 |
| 1 | 1 mo | ≥ 0.5 | `#EE6B2F` | `#B0441A` | .62 |
| 2 | 2 mo | ≥ 0.25 | `#F49E5E` | `#B26D33` | .55 |
| 3 | 3 mo | ≥ 0.1 | `#EBC8A2` | `#A68A6B` | .50 |
| 4 | 100d+ | < 0.1 | `#C9BCAE` | `#857868` | .48 |

Every band has a darker stroke so even the coldest hex reads as "explored".
Colder bands are drawn first so warmer outlines sit on top. "% warm" on the
stats card counts bands 0–2.

Zoomed out (below 14) or with more than 8,000 hexes in view, hexes merge into
shapes without individual outlines.

### Landmark pin states

| State | Look |
| --- | --- |
| Not found yet (secret) | **?** in muted grey, dashed grey border |
| Found by you | Kind emoji, blue border |
| Yours | Kind emoji, green border |
| Several on one hex | Green count badge top-right (e.g. `3`) |
| Has 👍 votes | Small white tag under the pin: `👍4`, visible even when secret, so people can judge from afar |

Landmark kinds: 🌅 Viewpoint · 🏛️ History · 🎨 Street art · 🌳 Nature ·
🥙 Food & drink · 💎 Hidden gem.

---

## 8. Sheets, screen by screen

All sheets slide up from the bottom (340 ms, `cubic-bezier(.2,.8,.2,1)`), have
a grab handle, a 26px top radius, max 84% of the screen height, max 520px wide,
and scroll internally. A dim scrim covers the map; tapping it closes the sheet.
`Esc` and the Android back button also close.

### 8.1 Me

Opened from the Me button.

1. **Header**: 52px avatar with green ring and initial · name ("Your map" when
   signed out) · subtitle · gear button (→ Settings).
   - Subtitle variants: "Signed out · everything stays on this phone",
     "Pick a username to finish signing in", "Walks mostly in Zamalek", or
     "@username".
2. **Three tiles**: score · day streak · best streak.
   - **Explore Scoop** › "5 of 16 tried" (opens the Explore Scoop sheet, §25).
     It replaced "Your first week"; the neighbourhood firsts are ticked off
     inside it.
3. **Signed-out promo** (tinted green panel, only when signed out): **"Walk with
   friends"** / "Sign in to compare maps, climb your district's ranks and race in
   challenges." / button _Sign in_ (or
   _Finish signing in_).
4. **Trends panel**: title (e.g. "New hexes · weekly") + span ("12 weeks") ·
   readout line · bar chart (tap a bar to read it; the current period is
   selected by default) · two small segmented controls: **Hexes / Points / Km**
   and **Day / Week / Month** · summary line ("Last 12 weeks: 84 new hexes ·
   best: Week of 3 Nov (22 new hexes)").
   - Day = 14 bars, Week = 12, Month = 12. Bars are green at 45% opacity, the
     selected one is 100%. Zero periods show as a 2px grey line.
   - Choice is remembered on the device.
5. **Badges**: label "BADGES · 4 OF 12" · 6-column grid of hexagon badges.
   Earned ones are ember red with white glyphs; unearned are grey. Long-press /
   hover shows the description (title attribute only).
6. **Places you've explored** (signed in): one row, "Places you've explored ·
   3 countries · 7 cities · 19 districts ›", that opens the Places sheet (8.1a),
   and **See your profile** › "Friends only" / "Public" (8.9).
7. **Your areas** (signed in): list of district, city, country with "#12 of 340"
   and a green "top 3.5%".
8. **Share my map as an image** (outline button).
9. Footnote: "Trends are private: worked out on this phone from your walks."

> Note: the score tile first shows the on-device hex score, then (signed in)
> is replaced with the server score, which also counts check-ins and landmarks.
> The number can jump when the sheet opens.

### 8.1a Places you've explored

Opened from the Places row on Me (signed in). Built from `my_places()`, so it's
the same on every phone; the area of each hex is the one the server has.

1. **Three tiles**: countries · cities · districts.
2. **Share your stats** panel: **Places / Badges** segmented control, a preview of
   the card, and _Share_.
   - _Places_ card: the three counts, your countries, your top 5 cities ("and 4
     more"), "Exploring since March 2026" and hexes walked. Never district names.
   - _Badges_ card: all 12 badges, earned ones lit, "4 of 12 earned", and the
     places line underneath.
   - Both are 1080×1350 and drawn like the map card (cards.js).
3. **Where you've been**: one card per country (biggest first, open), each city
   inside it (tap to show its districts), each with "300 hexes · since Mar 2026".
   Districts whose city isn't one of yours go under "Other places in Egypt";
   anything with no country goes in a last "Not in a country yet" card.
4. Footnotes: "7 hexes not placed yet: they're looked up as you sync." and "Only
   you see this list. Friends, and explorers if your profile is public, see how
   many places and which countries."

Empty: "Walk somewhere and the places you explore show up here." Offline:
"Couldn't load your places. Check your connection and try again."

### 8.2 Settings

Opened from the gear in Me. Title "Settings" with a close (✕) button.

1. **Heat legend panel**: five hexes, "Now · 1 mo · 2 mo · 3 mo · 100d+", and
   "Hexes cool over the weeks: their heat and points halve every 30 days. Walk
   them again to warm them up — they're never lost."
2. **MAP**
   - Segmented: **OSM · Esri · Humanitarian · Satellite**
   - Toggle: **Show unexplored grid** (on by default)
   - Toggle: **Community map** / "How warm every hex is,
     whoever walked it. Tap one for how many explorers; friends' names show." (the last part only signed in).
     On by default, remembered.
3. **WALKING**
   - "Count hexes when": **Walking · 9 km/h** / **Walk + run · 16 km/h**
   - "Ignore GPS fixes worse than": **25 m · 40 m · 75 m · 150 m**
   - Toggle (Android only): **Remind me to start a walk** / "When your phone
     notices you walking", with a footnote on limits.
   - Platform tip (see §3).
   - **Walk reminder · Tomorrow, 8:00** › _Cancel_ (Android, only while a
     reminder from the first-walk plan or a walk summary is set).
3a. **HELP**
   - Toggle **Tips** / "One a day at most, about something you haven't tried
     yet" (on by default).
   - **Explore Scoop** › (the sheet in §25).
4. **PRIVACY & DATA** (list card)
   - Privacy zones › "0 of 3"
   - Import GPX › "Last 7 days"
   - Export backup ›
   - Restore backup › "Merges"
   - Clear everything (red)
5. **Account**
   - Signed out: _Sign in_ outline button.
   - Signed in: ACCOUNT label · Username and Display name fields · _Save
     profile_ · toggle **Public profile** / "Explorers who aren't your friends can
     open your profile from the ranks: your name, score, badges and countries.
     Never your map or districts." (off by default) · toggle **Friends passing
     you** / "A notification when a friend's walk takes them past you on the
     friends board. It arrives when Scoop next syncs." (on) · list card: **Sync now** › "Synced 14:02" / "Not synced yet" /
     "Offline · will sync when back online" / "Sync failed: …" · **Delete
     account** (red) · _Sign out_ outline button.
   - Admins only, above the list card: toggle **Admin mode** / "Tap anywhere
     on the map to leave a landmark there". Turning it on closes Settings with
     the toast "Admin mode · tap the map to place a landmark". Remembered on
     the device.
6. Footnote: "Signed in, friends see which hexes you've explored — never when, and never
   your route."

### 8.3 Privacy zones

From Settings. Back link "‹ Settings".

- Title **Privacy zones** / "Put a zone around home or work. Hexes inside it are
  never shared, never looked up and never on share cards. Zones stay on this
  phone."
- One card per zone: dashed ring icon · "Zone 1" · "300 m" · radius segmented
  (**200 · 300 · 500 · 800 m**) · _Show on map_ · _Remove_ (red outline).
- _Add zone at map centre_ (green outline). Disabled at 3: "Up to 3 zones".
- New zones default to 300 m at the current map centre. There's no way to drag
  a zone; you move the map first, then add.

### 8.4 Sign in (2 steps)

A 2-segment progress bar under the title.

| Step | Title | Content | CTA |
| --- | --- | --- | --- |
| 1 | Sign in / Create account | Segmented control _Sign in · Create account_ · Email field · Password field with _Show/Hide_ · "At least 8 characters." (Create account only) · _Forgot password?_ (Sign in only) · footnote on what's uploaded | Sign in / Create account |
| 2 | Pick a name | Username (3–20, a–z 0–9 _) · Display name (optional, 40) · "Friends see your display name. Everyone else sees "Explorer", unless you make your profile public in Settings." · _Use a different email_ | Start exploring |

The CTA stays disabled until the field is valid. Success toasts: "Signed in as
Name" or "Welcome, Name".

_Forgot password?_ opens **Reset password**: email → _Email me a code_, then the
code from the email, a new password and _Save password_ (which also signs you
in). _Send a new code_ and _Back to sign in_ links.

### 8.5 Friends (4 tabs)

Opened from the Friends button. Title "Friends", tabs as a segmented control:
**Feed · Friends · Ranks · Challenges**. The last tab is remembered (default
Ranks).

**Feed**
- Mixed list of friends' (and your) walks, check-ins and badges, newest first,
  20 at a time with _Load more_.
- Row: avatar · "**Name** walked 3.2 km · 14 new hexes" · "2 h ago".
  - Walks get a **kudos bar**: 👏 🔥 ❤️ 👣 chips with counts. One kudos per
    person per walk; tapping another emoji switches it. Disabled on your own walks.
  - Check-ins: "checked in · ☕ coffee", optional italic note, optional photo
    (full width, max 320px tall), _Show on map_ link.
  - Meetups: "met up with **Name** 🤝" or "is up for a meetup 🤝".
  - Badges: "earned 🔥 On a roll".
- Your own items say "You".

**Friends**
- **Invite card**: "Your invite code" + code in large letters + _Share invite_
  (shares "Explore the city with me on Scoop!" plus a link).
- **Add form**: input "Friend's invite code or link" + _Add_.
- **REQUESTS** (incoming): avatar, name, @username, _Accept_ chip / _Decline_ link.
- **FRIENDS · N**: each row has avatar, name, "District · 42 pts this week",
  score, _Remove_ link (red), and actions: _Compare maps_ chip (toggles to
  _Hide map_) and a **renewal chip**:
  - green "21 days left" (active)
  - amber button "Renew · 5 days left" (last week)
  - amber "Renew — they did" (they renewed, you haven't)
  - grey "Waiting for them" (you renewed)
- "Waiting on: Name, Name" (outgoing requests).
- **LAPSED**: "Renewable for N more days" + _Renew_.
- Footnote explaining the 30-day friendship and what friends see.

**Ranks**
- **Scope chips**: Friends · District · Name · City · Name · Country · Name ·
  Everyone (only areas you have points in appear).
- **Period** segmented: **Now · This week · This month**.
- **Standing panel** (tinted): "You're #3 of 7 friends" / "You're #120 of 4,310
  in Cairo" + "Top 2.8% · where you walk most". Or "Just you so far" / "No
  points in X yet".
- **Rank list**: position · dot (green you, blue friend, grey stranger) · name ·
  value. Your row is tinted green and labelled "Name (you)". Strangers show as
  "Explorer" in muted text, unless their profile is public. Gaps in ranking show "…".
  Tapping any row with a name (a friend, or a public profile) opens their profile (8.9).
- Footnotes explain fading points and the point values.

**Challenges**
- _New challenge_ (green outline) then a card per challenge: title · status
  ("3 days left", "Not started", "Finished", "Invited ›") · dates or "Open it to
  join".
- **New challenge**: back link · Name (placeholder "Weekend loop") · Length
  **1 · 3 · 7 · 14 · 30 days** · Invite friends (checkbox rows, all ticked by
  default) · _Send invites_. Starts immediately.
- **Detail**: back link · title · dates · status · _Join challenge_ (if invited)
  · explainer panel **"Best top % wins"** · one row per member (position,
  name, "District · #6 of 500 · 42 pts", big "1.1%" "top") · rule footnote ·
  _Delete challenge_ / _Leave challenge_ / _Decline_ (red outline).
- The scoring idea: each person is ranked in their **own home district**, and
  the best percentile wins, so someone in a small district can't win just by
  being 1st of 2.

### 8.6 Check in

From the right-edge pin button (signed in). First checks whether you can:

| Blocker | Glyph | Title | Action |
| --- | --- | --- | --- |
| No GPS fix | ⌖ | Finding you… | Locate me |
| Hex not walked (not walking) | ? | Walk this hex first | Start walk |
| Hex not counted yet (walking) | ? | Not counted yet | OK |
| Inside a privacy zone | ◌ | You're in a privacy zone | Manage zones |
| All 4 kinds done today | ☕ | Already checked in today | OK |

Blocked screens share one pattern: grey hexagon glyph, title, explanation, one
primary button, and _Not now_.

**Form**: title "Check in here" / "Zamalek · a hex you walked 2 h ago" · 2×2
grid of kinds:

| Kind | Note on card | Points |
| --- | --- | --- |
| 📷 Photo | +3 · photo needed | 3 |
| ☕ Coffee | +2 pts | 2 |
| 🍽️ Food | +2 pts | 2 |
| 🤝 Meet a friend | +5 with a friend | 5 when a friend checks in at the same hex within 30 min |

Kinds already used today here show "Done today" and are disabled. Choosing
Photo shows a dashed **photo slot** ("Add a photo / Required for a photo
check-in"; opens the rear camera on phones). Note input (optional, 140 chars).
CTA "Check in" / "Check in for a meetup".

Photos are downscaled to 1280px and re-encoded, which strips location data.

### 8.7 Landmarks

One sheet, several modes.

**Leave a landmark** (flag button). Works on any hex you're standing in, walked
or not.
- Blockers: _Finding you…_; **Pinpointing you…** (needs ≤35 m accuracy and a fix
  under 2 minutes old; shows the current accuracy; _Try again_); privacy zone.
- Header "Leave a landmark" + ✕ · "Zamalek · on this hex · explorers who pass
  through get told" · "+3 pts now, +1 each time someone finds it, +1 for each 👍."
- **ALREADY ON THIS HEX · N**: rows for existing landmarks (secret ones read "?
  A landmark · tap to check it").
- Form: 2×3 kind grid · Title (placeholder 'Name it, e.g. "Rooftop view of the
  Nile"', 60 chars) · Note textarea ("What should people look for? (optional)",
  280 chars) · _Leave landmark_.
- Limits replace the form: "You have 25 landmarks out. Remove one below…" or
  "You have 3 landmarks on this hex. Leave the next one somewhere else."
- Android: "Notify me about landmarks with the screen off › Allow" if
  notifications are off.
- **YOUR LANDMARKS · N/25**: each with "found 4× · 👍 2", "not found yet" or
  "hidden".

**Admin placement** (Admin mode on, tap any hex on the map). The tapped hex is
outlined until the sheet closes, and the same form opens for it:
- No location blockers; the privacy-zone blocker still applies.
- Sub-header "Admin · Zamalek · on the hex you tapped · explorers who pass
  through get told".
- Admins never see the limit messages, and their list reads **YOUR LANDMARKS · N**
  (no /25), from the flag button too.

**Several on one hex** (tap a pin with a count): "3 landmarks on this hex" ·
"Tap one to check it off" or "Walk through this hex to find out what the hidden
ones are" · list · _Done_.

**Secret** (not found, not in that hex): "A landmark" · grey **?** hexagon ·
"Something is here" · "Another explorer left a landmark on this hex. Walk
through it to find out what it is." · "Found by 3 explorers · 👍 2 · 👎 0" · _OK_.

**Found** (opening it while in the hex, or within 30 min of the alert, checks it
off automatically: toast "🌅 Landmark found · +2 pts · you're the 4th explorer to
find it"):
- "Landmark found" · big emoji · title · "Viewpoint · left by Name · 3 d ago" ·
  note · "Found by 4 explorers · 👍 3 · 👎 0".
- **Vote**: "Worth the stop? Your vote helps other explorers" · two tiles
  **👍 Yes** / **👎 Not really**. After voting: "Your vote · tap to change it".
- _Done_ (or _Back to this hex_ when opened from a list).

**Yours**: "Your landmark" · same card plus "earned you 7 pts" · if voted down
enough: a tinted note "Hidden: explorers who found it voted it down, so nobody
else sees it or gets told about it." · _Remove landmark_ (red outline, confirms).

Hiding rule: 3 or more 👎 and at least twice as many 👎 as 👍. Only you and your
friends see who left a landmark; others see "another explorer" / "an explorer".

### 8.8 Walk saved (summary)

Shown after _Stop walk_ when something was recorded.

```
Walk saved · 18:42
3.24 km                         [+27 pts]
───────────────────────────────────────
⬢ New hexes                          41
⬢ Warmed back up                     12
○ Time                            48:10
───────────────────────────────────────
⬢ New badge: On a roll
  Walk 7 days in a row
┌ Forget to tap Start? ── [Remind me] ┐   (Android, once ever)
[               Done                ]
```

The swatches use heat colours: ember for new, orange for warmed. Only the first
new badge is shown if several were earned at once.

**The first walk** has its own layout (board 4 of the onboarding design):

```
Walk saved                    [⬢ Badge · First steps]
[0.6 km distance] [6 new hexes] [7 min time]
┌ A step closer to local ───────────── 1 / 5 ┐   (signed out or in; appears after 2 s)
How many days a week?                    ●○
[2 days][3 days][4 days][5 days][7 days]
A weekly aim, not a streak. Miss a day and nothing is lost.
Same time tomorrow?
(Tomorrow, 18:12) (Sunday, 18:12) (Not now)
One reminder on this phone, nothing more.          (web: "Adds it to your calendar. Nothing is sent to Scoop.")
[          Meet your neighbourhood          ]     (opens Explore at Neighbourhood; Done without community features)
```

The aim starts at 2 days. The time chips set one reminder (Android) or save a
calendar event (web, `scoop-walk.ics`).

---

### 8.9 Profile

Opened by tapping a name: a rank row (friends, and explorers with a public
profile), a friend in the Friends tab (avatar or name), a name or avatar in the
feed, or _See your profile_ on Me. Built from `profile_of()`.

1. **Header**: avatar · name · "@username · joined Mar 2026" · a chip: **You**
   (blue), **Friend** (green) or **Explorer** (grey).
2. **Tiles**: score · hexes · best streak; for you and friends a second row:
   points this week · km walked · walks.
3. **PLACES EXPLORED**: "2 countries · 3 cities · 11 districts", "Walks most in
   Zamalek" (you and friends only), and a chip per country. Yours adds _See all
   your places_ (8.1a).
4. **BADGES · 3 OF 12**: the same grid as Me, with the month each was earned
   under it.
5. **Actions** (list card): for a friend _Compare maps_; for anyone else **Add
   friend** › "Ask" (a friend request, as with an invite code; "Friend request
   sent · Waiting for Sara" once asked, or **Accept Sara's friend request** if
   they asked you) and _Report or block Sara_ (8.5's menu); for you "Only friends
   can see this / Explorers can see this · Settings ›". At most 10 of your
   requests can be waiting at once.
6. _Back_ to wherever it was opened from.

Private (or blocked, banned, held): "This profile is private" / "Only their
friends can see it. Ask them for an invite to compare maps."

## 9. Overlays: onboarding, dialog, banners, toasts

### Onboarding (first launch, empty map only)

A card pinned to the bottom over a gradient dim, the real map behind it, with
step dots above the buttons (the active dot stretches to a 22px ember pill).
Back steps back through the cards. `onboard.js`.

| # | Title | What's on it | Buttons |
| --- | --- | --- | --- |
| 1 | Walk your city. Watch it warm up. | "scoop" over five heat hexes lighting up in turn; "Every street-sized hex you walk lights up on your map…"; three numbered steps: see what's inside · allow location, keep your routes private · plan your first walk | Show me around · Skip the tour (→ 4) |
| 2 | What's inside | Four tabs (Walk · Your map · Neighbourhood · People), each a drawing and four features; "It's all in Me → Explore Scoop later." | Next |
| 3 | Hexes cool when you stay away | Today → 2 months on → One walk later (+pts); a hex you've never walked +1 pt · your regulars worth more · each walk earns back what cooled off | Next |
| 4 | Private by default | Your walk → what friends see (hexes, no route); "Scoop needs your location while you walk…"; four checks: no account needed · signed in, friends see which hexes, never when and never your route · neighbours see "an explorer" · privacy zones | Allow location · Not now |
| 5 | When's your first walk? | I'm out now · Later today (6 pm, or ~2 h ahead) · Tomorrow 8:00 · Next weekend Sat 9:00 | Show me a loop (out now) / Remind me tomorrow at 8:00 (Android) / Add to calendar (web) · Not now |
| — | Location is off | Scoop can't light up hexes without it… | During the tour: Try again · Not now (both back to 5). Later: Try again · Look around the map |

The tour is over (`scoop.onboarded.v1`) once card 4 is answered, so closing the
app on card 5 doesn't show it again. "Location is off" also appears any time
location permission is denied.

### Confirmation dialog

Centred card (max 420px), 50% dark scrim, red hexagon "!" badge, title, body,
stacked buttons: optional safer action (outline), destructive action (red),
_Cancel_ (ghost, focused by default).

| Trigger | Title | Confirm | Extra |
| --- | --- | --- | --- |
| Clear everything | Clear everything? | Clear everything | Export a backup first |
| Delete account | Delete your account? | Delete account | — |
| Remove friend | Remove Name? | Remove friend | — |
| Delete challenge (creator) | Delete this challenge? | Delete challenge | — |
| Remove landmark | Remove this landmark? | Remove | — |

Leaving a challenge (non-creator) does **not** confirm.

### "Looks like you're walking" banner

White pill card above the bottom row: **"Looks like you're walking"** /
"Start a walk and the last minute counts too." · _Start_ · ✕.

Appears with the map open, no walk running, after about a minute at walking pace
covering 60 m or more. Hides itself after 3 minutes. ✕ snoozes it for 30
minutes; it also stays quiet for 30 minutes after a walk ends. Hidden during
walks.

### Landmark alert banner

Same shape with a **2px green border**: kind emoji · title · "Landmark here ·
left by Name · 👍 2 · 👎 0 · +2 pts" (or "3 landmarks here" / "Check them off for
+2 pts each") · _Check it_ · ✕.

Fires once you're well inside a hex holding a landmark you haven't been told
about in the last 12 hours, with GPS accuracy ≤35 m. Stays up during walks.
Vibrates (80-60-80 ms) when allowed. Hides after 10 minutes. After the alert, you
can still check the landmark off from elsewhere for 30 minutes.

### Toasts

Dark pill (ink background, light text), centred under the stats card, 13px
semibold. Fades in and out over 300 ms; shown for 2.6 s by default (3.5–5 s for
longer messages). Position shifts down while walking or comparing. Toasts are
the app's only channel for success **and** error messages (see §15).

### Compare bar

Under the stats card while comparing maps: small blue avatar · "You & Name" · ✕ ·
legend with key swatches: **N shared** (ember fill + blue inset), **N only you**
(ember), **N only Name** (blue outline). Your privacy-zone hexes are left out of
the counts.

---

## 10. Key user flows

### First walk

1. Launch → onboarding (§9) → _Allow location_ → system permission prompt →
   _When's your first walk?_
2. _I'm out now_ → _Show me a loop_: the home card "Your first loop · 15 minutes
   from here · 1.3 km", "Every street on it is new to your map. No need to follow
   it exactly: any walk counts.", 15 / 20 / 30 min and _Walk my own way_. Start
   walk says "Start this loop · 16 min · 1.3 km". (A later time sets a reminder
   or a calendar event instead; the map waits with the same card.)
3. _Start walk_ → "Waiting for better GPS" (if needed) → "Warming up · 62 / 100 m"
   / "Your first hexes light up at 100 m" / "Keep going. Everything from where
   you started counts, so the dashed ones are already yours." The hexes walked
   so far are outlined dashed in ember.
4. At 100 m: "Recording", and the dashed hexes fill in.
5. _Stop walk_ → the first-walk summary (§8.8): First steps badge, a weekly aim
   (2 days), _Same time tomorrow?_
6. Under the stats card: "●○ 1 of 2 days this week" (signed out too; signed in
   and in a known district it's one of the two pills).
7. Day two: the reminder "Your walk, as planned" (_Start walk_ / _Not today_), and
   a home card "Picks up from yesterday · Next to your first walk", a loop that
   touches the first walk's hexes.

### Forgot to start

- **Web/app, map open**: the banner appears after a minute of walking → _Start_
  → the walk begins and the last minute is credited.
- **Android, app closed**: activity recognition notices walking → after 3 min a
  notification "Out for a walk?" → _Start walk_ opens the app with a walk
  running. Max once per 3 hours, never 22:00–07:00, not within 30 min of a walk.

### Getting into a car mid-walk

Recording → three fast readings → amber **Paused** card with a 1:00 countdown
that only runs at walking speed → the hexes from the 30 s before speeding up are
dropped → after a minute of walking, back to Recording.

### Signing up and adding a friend

Me → _Sign in_ (or Friends button) → email → code → pick a name → toast
"Welcome, Name" → Friends tab → _Share invite_ → friend opens the link → after
they sign in the request is sent (or accepted, if mutual) → toast "You're now
friends with Name".

### Comparing maps

Friends tab → _Compare maps_ on a friend → toast "Loading Name's map…" → sheet
closes → blue inset outlines on the map + compare bar → ✕ to stop.

### Check-in with a meetup

Both friends in the same walked hex → each taps Check in → 🤝 _Meet a friend_ →
the first gets "Checked in · waiting for a friend to check in here" → the second
(within 30 min) gets "🤝 Meetup verified · +5 pts".

### Leaving and finding a landmark

- **Leaving**: standing on a hex with good GPS → flag → pick a kind → title →
  _Leave landmark_ → toast "🌅 Landmark left · +3 pts · explorers passing by
  will be told".
- **Finding**: another explorer walks into that hex → banner (or notification
  with the screen off) → _Check it_ → auto-checked, +2 → vote 👍/👎.
- **From afar**: zoomed in to 15+, a **?** pin with "👍4" → tap → secret view
  with ratings.

### Importing old walks

Settings → _Import GPX_ → choose one or more files → each track is replayed
through the same walking filter → map fits to the imported area → toast
"Imported 3 walks · 12.4 km · 210 new hexes". Files without timestamps,
walks older than 7 days, and walks or files already imported are skipped with a
reason.

---

## 11. Scoring, heat and badges (what the numbers mean)

**Heat**: 1.0 right after a visit, halving every 30 days.

**Hex value** when fully warm: 1 point, plus a "regular" bonus for repeat
visits: +1 at 2 visits, +2 at 4, +3 at 8 (floor of log₂ visits).

**Score** = Σ (hex value × heat) + check-in points + landmark points, all fading
with the same 30-day half-life. So the score is "recent exploring", not a
lifetime total. Walking an old hex earns back the points it had cooled off.

| Action | Points |
| --- | --- |
| Hex, fully warm | 1 (+ regular bonus) |
| Photo check-in | 3 |
| Coffee / food check-in | 2 |
| Verified meetup | 5 |
| Leave a landmark | 3 |
| Find a landmark | 2 |
| Your landmark is found | +1 each |
| Your landmark gets a 👍 | +1 each |

**Streaks**: consecutive days with at least one walk (current and best).

**Badges (12)**

| Glyph | Name | How |
| --- | --- | --- |
| 1 | First steps | Record your first walk |
| 100 | Explorer | 100 street hexes |
| 1k | Cartographer | 1,000 street hexes |
| 10k | Pathfinder | 10,000 street hexes |
| 42 | Marathon | Walk 42.2 km in total |
| 500 | Long haul | Walk 500 km in total |
| 7d | On a roll | Walk 7 days in a row |
| 30d | Unstoppable | Walk 30 days in a row |
| ×10 | Regular | Walk through one hex 10 times |
| Meet | Meet-up | Check in with a friend |
| 10c | Coffee crawl | 10 coffee check-ins |
| 10p | Photographer | 10 photo check-ins |

Badges display as hexagons with short glyphs. Each also has an emoji (used in
the feed: 👟 ⬡ 🗺️ 🌍 🏅 🚶 🔥 🌋 🏠 🤝 ☕ 📷).

**Top %** (Ranks, challenges) = (rank − 0.5) ÷ total, so 1st of 1 is top 50%.

---

## 12. Social model: who sees what

| | You | Friends | Everyone else signed in |
| --- | --- | --- | --- |
| Your hexes on a map | ✓ | ✓ (Compare, Community map) | As heat and a count in the community map, no names, no dates |
| When you visited | ✓ | ✗ | ✗ |
| GPS route | On device only | ✗ | ✗ |
| Walks (distance, new hexes) | ✓ | ✓ (feed) | ✗ |
| Check-ins | ✓ | ✓ (feed, pins) | ✗ |
| Name on leaderboards | ✓ | ✓ | "Explorer" (your name if your profile is public) |
| District you walk most | ✓ | ✓ | ✗ |
| Places you've explored (the list) | ✓ | ✗ | ✗ |
| Your profile (8.9) | ✓ | ✓ | Only if you made it public |
| On it: score, hexes, best streak, badges with dates, how many countries / cities / districts, which countries | ✓ | ✓ | ✓ (public only) |
| On it: this week's points, km, walks, district you walk most | ✓ | ✓ | ✗ |
| Who left a landmark | ✓ | ✓ | "another explorer" |
| A landmark's contents | ✓ | After finding it | After finding it |
| That you found their landmark | — | ✓ (the author, if you're friends) | ✗ |
| Your vote on a landmark | ✓ | ✗ | ✗ |
| Anything inside a privacy zone | ✓ (on device) | ✗ | ✗ |

**Friend requests** come from an invite code, or from _Add friend_ on a profile you can see (a public
one). They wait in the other person's Friends tab until accepted or declined.

**Profiles** are hidden both ways once either of you blocks the other, from everyone once an account
is banned, and from non-friends while someone has 3 open reports. A public profile can be reported by
anyone who can see it.

**Circles** (members aren't friends unless they are anyway): members see your first name, whether you're
coming to its walks, your check-in at its meeting point, whether you walked at all that week (never when
or where), and during a circle walk your hexes and km live. A circle that welcomes guests is listed in its
district by size and schedule only; an approved guest sees its name, meeting point and first names.

**Before signing in**, the app looks up neighbourhood totals and "?" pin locations by district id and
~5 km² blocks (never from inside a privacy zone). Signed in, anyone sees a district's warmth and explorer
count, never who.

**Friendship lifecycle**: pending → active (30 days) → last 7 days: both tap
Renew (renews only once both have) → lapsed (renewable for 30 more days) → gone.
A personal invite code skips "pending" (one shared it, the other used it) but
starts the same 30 days. Using a code with a friend whose friendship lapsed says so and leaves the code open. Nothing renews a friendship automatically: not a code,
not a circle walk. A circle walk summary only shows the usual Renew chip for a
co-walker who is due.

**Areas**: each hex is tagged with country, city and district (from
OpenStreetMap, or Scoop's own outlines for Cairo/Giza, Alexandria, El Gouna, Hurghada and South Sinai). There is no "my district"
to choose (removed 2026-11-24, §23): the home panel shows the district you're in, and
ranks, the weekly matchup and "local" status follow the district you score most in,
with its city and country. Areas are never drawn on the map.

**Limits users can hit**: 3 privacy zones; 25 landmarks out at once, 3 of yours
per hex; one check-in of each kind per hex per day; circles of 2–8 people, up to
3 circles each, up to 3 open guest requests; one personal invite code open at a
time (7 days, one person).

---

## 13. Design system

Name: **2c, "warmth is the brand"** (was Ember & Nile until the belonging flow). Tokens live in `tokens.css`.

### Colour: interface

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--bg` | `#F5F0E8` | `#14110E` | App background, theme colour |
| `--surface` | `#FFFFFF` | `#1F1B17` | Sheets, dialogs, banners |
| `--surface-2` | `#F3EDE3` | `#2A251F` | Panels, tiles, inputs, list cards |
| `--chrome` | `#FFFFFF` @ 92% | `#1F1B17` @ 92% | Floating cards and round buttons (with 8px backdrop blur) |
| `--ink` | `#1E1A16` | `#F3EDE4` | Text, stop button, selected chips, your own kudos |
| `--muted` | `#6E655B` | `#A89E92` | Secondary text, labels |
| `--line` | `#E6DDD0` | `#3A332B` | Borders, dividers, grab handle |
| `--accent` | `#D23F1C` | `#FF6F47` | Ember: primary actions, Start walk, recording |
| `--accent-strong` | `#C83B1B` | `#E0522C` | Filled ember cards (welcome) |
| `--accent-ink` | `#B5361A` | `#FF8E6B` | Ember text and links |
| `--on-accent` | `#FFFFFF` | `#1A0D08` | Text on ember |
| `--tint` | `#FCEDE6` | ember @ 15% | The highlighted next step, district cards |
| `--you` / `--on-you` / `--you-tint` | `#2B62E8` / `#FFFFFF` / `#E8EFFD` | `#7C9CFF` / `#0A1230` / 15% | You: dot, ring, rank row, selections, switches, points |
| `--friend` / `--friend-tint` | `#12805C` / `#E4F2EB` | `#4CC79A` / 15% | Pine: friends and circles |
| `--warning` / `--warning-bg` | `#9A6414` / `#FFF6E6` | `#F2B85A` / `#2E2516` | Paused, renew |
| `--danger` / `--danger-tint` | `#A8232B` / 10% | `#FF7A86` / 15% | Destructive |
| `--scrim` | `rgba(20,17,14,.32)` | same | Behind sheets |

### Colour: map

| Token | Value | Use |
| --- | --- | --- |
| `--heat-0…4` | see §7 | Explored hexes |
| `--walk` / `--walk-stroke` | `#DD4420` / `#2B62E8` (dark `#7C9CFF`), fill .85, stroke 2.4 | This walk: ember outlined as yours |
| `--friend-overlay` | `#12805C` (dark `#4CC79A`), fill .14, stroke 2.4 | Compare |
| `--community-0`…`-3` | `#6D28D9` `#8B5CF6` `#B39DF3` `#D9D0F0` (fill .60 / .50 / .40 / .30) | Community map by heat, violet so it never reads as yours (also switched by the home card's district tab) |
| `--privacy` / `--privacy-stroke` | `#5C6470` / `#3A4048`, fill .12, dash 6 5 | Privacy zones |
| `--grid` | `#1A1A1A` @ .28, 0.8px (white @ .35 on satellite) | Unexplored grid |
| `--location` | `#2B62E8` (dark `#7C9CFF`), accuracy fill .16 | Position dot |

Map colours are the same in light and dark mode (the basemap tiles don't change
with theme).

### Typography

| Role | Family | Examples |
| --- | --- | --- |
| Display (numbers, titles, buttons) | **Bricolage Grotesque** 500/700 | Stats 24px, big numbers 40px, summary km 44px, sheet titles 24px, detail titles 26px, primary buttons 17–19px |
| Body | **Instrument Sans** 400–700, with **IBM Plex Sans Arabic** for Arabic | Body 14px, notes 12–13px, fine print 11.5px, labels 11px uppercase +0.06em |

Numbers use tabular figures. Base: 500 weight, 14px / 1.45. Inputs use 16px to
avoid zoom on iOS.

### Radii

chip 999px · input 14px · tile 16px · card 20px · sheet 26px · dialog 26px.
Panels and zone cards use 18px. The **hexagon clip-path** is a recurring shape
(badges, legend, swatches, blocked-state glyphs, onboarding).

### Elevation

| Token | Value | Use |
| --- | --- | --- |
| `--shadow-float` | `0 6px 20px rgba(0,0,0,.14)` | Stats card, popups |
| `--shadow-button` | `0 4px 14px rgba(0,0,0,.16)` | Round map buttons |
| `--shadow-primary` | `0 8px 22px rgba(0,0,0,.22)` | Walk button |
| `--shadow-sheet` | `0 -10px 40px rgba(0,0,0,.2)` | Sheets |

### Motion

| What | Spec |
| --- | --- |
| Sheet in/out | 340 ms, `cubic-bezier(.2,.8,.2,1)`, translateY |
| Toast | 300 ms fade + 8px slide |
| Dialog, onboarding card | `pop`: scale .94 → 1, 250–350 ms |
| Compare bar, landmark banner | `rise`: 24px up + fade, 250–300 ms |
| Status dots | `pulse` opacity 1 → .35, 1 s (GPS) / 1.4 s (recording) |
| Progress bar | width, 250 ms linear |
| Switches | 200 ms |
| Hex burst (`celebrate.js`) | heat-colour hexagons on a full-screen canvas, ~1.5 s; 28 from your dot for a landmark or check-in, 40–90 on a walk summary, 140 + two side bursts for *You're a local* |
| Count-up | summary numbers ease out from 0, 900 ms (points 1100 ms), starting 300 ms after the sheet |
| New hexes glow | the walk's new hexes flash pale gold on the map, 1.8 s, then settle |
| Badge reveal | `pop` + spin in from -120°, then a shine across the hex |
| First step fills | the new hex step scales to 1.35 and turns ember, 700 ms |
| Celebration banner | under the stats card, drops 24px + fade, 5 s, tap to dismiss |
| *You're a local* | full screen; emblem scales and turns in, steps fill one by one 120 ms apart |
| Haptics | `navigator.vibrate`: 30-50-30 ms on a summary, 40-40-60 on a small win, a long pattern for *You're a local* |

`prefers-reduced-motion` turns all animation and transitions off.

### Spacing and layout

- Screen side gutters 14px; sheet padding 20px; sheet section gap 18px.
- Floating content max width 492px; sheets 520px; dialog 420px. On tablets
  and desktop everything stays a centred phone-width column over a full-width
  map.
- Safe-area insets are respected top and bottom (Capacitor injects them on
  Android).
- Touch targets: 44px minimum (icon buttons 36–44, round buttons 52–56, primary
  buttons 56, walk button 64).

---

## 14. Component catalogue

| Component | Class | Spec |
| --- | --- | --- |
| Primary button | `.btn` | 56px, pill, accent, display font 17px. Disabled: surface-2 / muted |
| Medium / small | `.btn.md` / `.btn.sm` | 48px / 44px, body font |
| Outline | `.btn.outline` | 48px, 1.5px line border, ink text. `.accent` variant: 52px, green border & text |
| Danger | `.btn.danger` / `.btn.outline.danger` | Red fill / red text on line border |
| Ghost | `.btn.ghost` | 44px, transparent, ink |
| Text link | `.link`, `.back` | Accent, 600 weight, min 32px tall |
| Icon button | `.icon-btn` (`.sm`) | 44 (36)px circle, surface-2 |
| Round map button | `.round` | 56px (52 on edge), chrome + blur, 22px stroke icon |
| Walk button | `.walk-btn` | 64px pill, accent → ink when pressed |
| Chip | `.chip` | 34px pill, 1.5px border. Pressed: ink fill. Status variants `.ok` (green tint), `.warn` (amber), `.quiet` (grey) |
| Segmented control | `.seg` (`.sm`, `.tall`, `.tabs`) | surface-2 track, 40px segments; selected is a white raised segment (inside panels: ink fill) |
| Toggle row | `.toggle-row` | 52px row, label + optional small text, 44×26 switch |
| List card / row | `.list-card` `.list-row` | surface-2 rounded group, 52px rows, value + chevron, `.danger` red |
| Input | `.input` | 52px, 1.5px border, surface-2, 16px text. `.code`: 64px centred 28px display font, letter-spaced. `textarea` min 76px |
| Choice tile | `.kind` | 2-column grid, emoji + bold label + small note, 2px border; selected green border + tint |
| Photo slot | `.photo-slot` | 96px dashed box; filled state green |
| Panel | `.panel` (`.tint`) | 18px radius surface-2 (or green tint) container |
| Stat tile | `.tile` | surface-2, number 24px display + 11.5px label |
| Avatar | `.avatar` (`.sm`, `.lg`, `.me`, `.accent-ring`) | Circle with initial; blue for friends, green for you |
| Hex badge | `.hex-badge` (`.danger`, `.quiet`, `.hot`) | Hexagon clip with glyph |
| Badge | `.badge` (`.earned`) | 40×46 hexagon + 9.5px name |
| Rank row | `.rank-row` (`.me`, `.friend`, `.stranger`) | 52px, position, coloured dot, name/sub, value |
| Person row | `.person` | Avatar, name/sub, score, actions indented 52px |
| Feed item | `.feed-item` | Avatar + text/meta/extras, divider |
| Challenge card / row | `.chal-card`, `.chal-row` | surface-2 card; row with big position and top % |
| Pick row | `.pick-row` | Checkbox row with 22px tick square |
| Progress steps | `.progress-steps` | 4px segments, filled green up to the current step |
| Banner | `.nudge` | 22px radius white pill, text + small button + ✕ |
| Toast | `.toast` | Ink pill, 13px |
| Sheet | `.sheet` | See §8 |
| Dialog | `.dialog` | See §9 |
| Map pins | `.checkin-pin`, `.checkin-bubble`, `.landmark-pin` | See §7 |

Icons are inline SVG strokes (2px, round caps). Emoji carry meaning for
check-in kinds, landmark kinds, kudos and votes.

---

## 15. Empty, loading, error and offline states

| Where | State | What shows |
| --- | --- | --- |
| Stats card | Nothing explored | "Your map is waiting" |
| Feed | Nothing | "Nothing here yet. Add friends in the Friends tab, then go for a walk!" |
| Friends list | None | "No friends yet. Share your invite code to walk together." |
| Ranks (Friends) | Alone | "Just you so far" + suggestion to add friends or tap Everyone |
| Ranks (area) | No points | "No points in X yet" |
| New challenge | No friends | "Add friends first to race them." |
| Your landmarks | Not found | "not found yet" |
| Any Friends tab | Loading | "Loading…" fine print |
| Any Friends tab | Failed | "Couldn't load: <error>" or offline: "You're offline. Your map still works." |
| Check in / Landmark | Loading | "Loading…" / "Checking it off…" |
| Basemap | 6 tiles fail, none load | Toast "Map not loading — try another map style in Settings" |
| GPS during walk | No fix for 15 s | Toast "Still looking for GPS…" |
| Locate | No fix yet | Toast "Finding you…" |
| Storage | Save fails | Toast "Could not save — storage full or blocked. Export a backup!" |
| Sync | Status in Settings | "Not synced yet" / "Synced 14:02" / "Offline · will sync when back online" / "Sync failed: …" |
| Landmark | Deleted meanwhile | Toast "That landmark isn't around any more" |

Offline, the map, walks, stats, trends and settings all work. Only social
features need a connection. Errors from the server show as toasts with the raw
message, except for a few translated cases (taken username, duplicate
check-in).

---

## 16. Notifications (Android)

| Channel | Title | Text | Action |
| --- | --- | --- | --- |
| Walk in progress (foreground service) | Scoop is recording your walk | Tap to return to the map | — |
| Walk reminders | Out for a walk? | Tap to start recording, so the hexes you pass count. | Start walk |
| Walk reminders (one you planned) | Your walk, as planned | A 15-minute loop from your door is ready. / A 20-minute loop that starts next to yesterday's hexes is ready. | Start walk · Not today (tapping it opens the map) |
| Landmarks | 🌅 _Landmark title_ (or "N landmarks here") | A landmark here, left by Name. Tap to check it for +2 pts. | Check it |
| Friends passing you | Sara passed you (or "Sara and Omar passed you") | You're #3 of 6 friends now. A walk wins it back. | Opens Friends → Ranks, friends board, Now |

**Friends passing you** (Settings → Account toggle, on by default; turning it on
asks for notification permission). The server notes a pass when a friend scores
(uploads hexes, leaves or finds a landmark, checks in) and ends up ahead of you
on the friends board; at most one per friend every 12 hours. The phone looks
after each sync: a notification while Scoop is in the background, a toast while
it's open, and a feed item ("Sara passed you on your friends board 🏃 · See ranks")
either way. There's no push service, so a phone that isn't open or recording a
walk finds out the next time Scoop opens. Passes that only happen because your
points faded aren't noted.

Every notification (walk recording, walk reminders, landmark alerts, the
app's own alerts) uses `ic_stat_scoop`: the four hexes as a white silhouette.

---

## 17. Accessibility and internationalisation

**In place**
- `aria-live` on the stats card, toasts and banners, so phase changes and
  messages are announced.
- Segmented controls are `radiogroup`/`radio`; toggles are `switch` with
  `aria-checked`; chips use `aria-pressed`; the walk button uses `aria-pressed`.
- The dialog is `alertdialog`, `aria-modal`, labelled, and focuses _Cancel_.
- Every icon-only button has an `aria-label`.
- Trend bars are buttons with spoken labels ("Week of 3 Nov: 22 new hexes").
- Visible focus ring (2px accent).
- Reduced motion respected.
- Text people typed (names, titles, notes) uses `dir="auto"` / `<bdi>`, so Arabic
  and mixed-direction text displays correctly; IBM Plex Sans Arabic is loaded.
- Numbers and dates use the device locale.

**Gaps to consider**
- The interface itself is English only, and the layout is not mirrored for RTL.
- Badge descriptions are only in a `title` tooltip (not reachable on touch).
- Map content (hexes, heat) is visual only; the stats card is the accessible
  summary.
- Sheets aren't announced as dialogs and don't trap focus.
- Several secondary texts are 9.5–11.5px (badge names, fine print).
- Heat bands differ by hue and lightness; band 3 vs 4 is low-contrast on light
  basemaps.

---

## 18. Microcopy reference

**Voice**: plain, friendly, second person, short sentences. Says why. Uses
middle dots ( · ) to join facts, and an em dash sparingly. Numbers are
localised. Points are written "pts".

**Recurring phrasing**
- Hexes are "explored", "walked", "lit up", "warm", "cool". Never "conquered" or
  "captured".
- People who aren't friends are "explorers" / "Explorer".
- Privacy reassurance: "stays on this phone", "never your route".

**Toasts (selection)**
- Walk started · you can lock your phone _(Android)_
- Nothing recorded · hexes count once you've walked 100 m
- Backup saved to Downloads
- Restored · N new hexes merged, nothing deleted
- Imported N walks · X km · N new hexes
- Skipped file.gpx: no timestamps, so walking can't be verified
- Skipped file.gpx: older than a week. Only walks from the last 7 days can be imported
- Skipped file.gpx: already imported
- Added N hexes and N walks from this phone to your account
- Stop your walk before importing
- All cleared
- Privacy zone added at the map centre / Zone removed
- Signed in as Name / Welcome, Name / Signed out · your map stays on this phone
- New code sent / Profile saved / Account deleted
- Request sent to Name / You're friends with Name / Renewed · friends with Name for 30 more days / Renewed on your side · waiting for Name
- That doesn't look like an invite code
- Loading Name's map…
- Invites sent to N friends
- 📷 Checked in · +3 pts / 🤝 Meetup verified · +5 pts / 🤝 Checked in · waiting for a friend to check in here
- You already checked in like that here today
- 🌅 Landmark left · +3 pts · explorers passing by will be told
- 🌅 Landmark found · +2 pts · you're the 4th explorer to find it
- 👍 Thanks · +1 pt for whoever left it / 👎 Thanks · that helps keep landmarks worth the stop
- Landmark removed
- We'll ask when you're out walking / Allow physical activity and notifications for Scoop in Android settings

**Relative time**: "just now", "5 min ago", "3 h ago", "2 d ago", then a date.

---

## 19. Known UX gaps and open questions

Observed in the current build, not yet decided. Useful starting points for
design work.

1. **Errors live only in toasts.** A failed save or sync disappears after a few
   seconds; raw server messages can leak through. Consider inline error states
   in sheets.
2. **Score jumps when Me opens** (local score, then server score). Decide which
   is "the" score and how to show the difference (e.g. a breakdown: hexes,
   check-ins, landmarks).
3. **Points are invisible during a walk.** The recording card shows new hexes and
   km, not points; points appear only on the summary.
4. **Badges have no detail view.** Descriptions are in tooltips only, and there's
   no progress ("62 of 100 hexes"). Profiles (8.9) at least show when each was earned.
5. **Privacy zones are placed blind**: "at map centre", no drag, no preview
   before adding. Zones are only drawn after _Show on map_.
6. **No moderation UI.** Landmarks can be voted down but not reported, and
   people can't be blocked (production plan, workstream 7).
7. ~~**Feed is read-mostly**~~ Done in the belonging flow: kudos on check-ins,
   badges and landmark finds; friends' finds of your landmarks and your best
   landmark appear in the feed. Still missing: kudos on circle walks in the feed.
8. **Community map toggle** isn't remembered and is buried in Settings → Map.
9. **The share card** is always light-themed, square-ish (1080×1350) and uses
   whatever part of the map is on screen, with no preview or framing step. (The
   places and badges cards on the Places sheet do have a preview.)
10. **Walk summary** shows only the first new badge if several were earned.
11. ~~**Leaving a challenge** doesn't confirm~~ Friend challenges are gone from
    the app (their data is kept); open district challenges join and leave with
    one tap, which is cheap to undo.
12. **No walk history list.** Past walks exist only as feed items (signed in) and
    trend bars.
13. **No way to see landmarks zoomed out** (below 15) or to search for them.
14. **Sign-in has no terms of use** and no CAPTCHA yet (production plan 3
    and 13). The privacy notice is linked from the sign-in footnote and from
    *Settings → Privacy & data*.
15. **Tablet/desktop**: everything is a phone-width column; there's no wider
    layout.
16. **Localisation**: English UI only, despite the Cairo/Giza focus.

---

## 20. Glossary

| Term | Meaning |
| --- | --- |
| Hex | A street-block-sized hexagon (H3 res 10, ~0.015 km²) |
| Explored | You've walked through it at least once |
| Heat / warm / cool | How recently you walked a hex; halves every 30 days |
| Warmth bar | Stats-card bar showing your hexes by heat band |
| Warming up | The first 100 m of a walk, before hexes count |
| Paused | Moving faster than walking speed; recording stops |
| Unexplored grid | Outline of hexes you haven't walked, in view |
| Check-in | A tagged moment at a walked hex (photo, coffee, food, meetup) |
| Landmark | A titled note on a hex; others are told when they pass |
| Secret landmark | One you haven't found: shown as **?** |
| Find | Checking off someone else's landmark in its hex |
| Privacy zone | A circle (200–800 m) whose hexes are never shared |
| Compare | Overlay a friend's hexes on your map |
| Community map | Every hex anyone walked, shaded by heat; only friends are named |
| Home district / city / country | The district you score most in (heat-weighted), and its city and country. Nothing to choose |
| Top % | Your rank as a percentile of an area's explorers |
| Explorer | How anyone who isn't your friend appears |
| Kudos | Emoji reactions (👏 🔥 ❤️ 👣) on walks, check-ins, badges and circle walks |
| Renew | Both friends confirm in the last week to extend a 30-day friendship |
| Neighbourhood pulse | Totals for your district and "?" pin locations near you, looked up anonymously |
| Firsts | The six things a newcomer does to "become a local" |
| Welcome landmark | A landmark its author points newcomers to |
| Circle | 2–8 people who walk at the same time each week |
| Circle walk / session | One booked walk of a circle |
| Meetup (circle) | Checking in at the meeting point; verified once two have |
| Free skip | One missed week per circle per month that doesn't break its streak |
| District warmth | Average heat of a district's walked hexes (1 right after a walk, halving every 30 days, as on the map); goal 50% by Sunday |
| Matchup | This week's district rival: the closest warmth in the same city |
| Open challenge | A district challenge anyone there can join, added by an admin |
| Personal code | An invite like `ZAM-7KQ2-XM4P`: made when you share it, one person, 7 days, carries your welcome landmark; 10 wrong tries an hour per account |

---

## 21. Belonging flow: what changed (November 2026)

Built from the Claude Design prototype **"Scoop Belonging Flow v2"** (direction 2c) in three stacked pull
requests. Each phase has its own Supabase migration; apply them in order.

| Phase | PR | Branch | Migration |
| --- | --- | --- | --- |
| 1. Arriving in a neighbourhood | #20 | `belonging-arrival` | `20261117000000_belonging_arrival.sql` |
| 2. Circles | #21 | `belonging-circles` | `20261118000000_circles.sql` |
| 3. Home, feed, ranks, challenges, bringing someone in | #22 | `belonging-home` | `20261119000000_belonging_home.sql`, `20261120000000_home_district.sql` |

As of 17 November 2026 every migration above is applied to the live project, including the fixed
`20261119000000_belonging_home.sql` (with the upgrade lines from #26) and `20261120000000_home_district.sql`.
Live function bodies were checked against the repo and match (live stores them with CRLF line endings).

### Decisions behind it

| Question | Decision |
| --- | --- |
| Colours | 2c across the whole app (see §2 and §13) |
| Delivery | Three phased PRs, stacked |
| Data before sign-in | A coarse anonymous lookup: district id and ~5 km² block ids only, never from inside a privacy zone |
| Walking together | Hex ids and km shared live over private Supabase Realtime channels; never tracks |
| Reminders | `@capacitor/local-notifications` on Android; an in-app banner on the web |
| Circle discovery | Listed in the district only if "Welcome guests" is on, which is **off by default**; the owner approves each guest |
| What circle members see | First names, RSVPs, meetup check-ins, live hexes and km during circle walks; otherwise only whether each walked that week |
| Circle rules | 2–8 members, up to 3 circles each; a week counts when 2+ check in together; one free skip a month |
| Friendship renewal | Kept exactly as it was. Circles never make people friends; nothing renews automatically |
| Home card | The district/circle panel replaces the idle stats card when signed in, in a known district; your stats move to Me |
| Landmark finders | Never named, not even friends: vote totals are public, so a name would give a vote away. The feed says "Someone found your landmark" |
| Circle ranks | Circles against circles by km together; never members' points |
| Challenges | Friend challenges replaced; weekly rival is the closest-warmth district in the same city; open challenges added by an admin |
| Home district | You choose it (suggest → confirm → it stays put), from districts you've walked. It used to be recomputed on every call as your warmest district, so a busy weekend elsewhere could quietly change your "local" identity, ranks and what friends see |

### Phase 1: arriving in a neighbourhood

- **Onboarding** in three cards (see §9).
- **Empty map**: "You're in Zamalek · 46 explorers keep it warm · 1 landmark within 5 min", **?** pins with 👍
  counts (signed out too), and the hint "Walk past a **?** to see what a neighbour left". Start walk reads
  "warms Zamalek".
- **First walk saved**: an ember card "Welcome to Zamalek · You're its 47th explorer", nearby landmarks, and
  **Meet your neighbourhood** instead of Done.
- **Your first week** sheet (also from Me until you're a local; replaced by Explore Scoop in §25): six neighbourhood firsts (first walk, make
  it home, find a neighbour's landmark, walk with someone, coffee check-in, leave a welcome), the next one
  highlighted with "Go ›".
- **Welcome landmarks**: "Point newcomers here" when leaving a landmark (on by default). Newcomers are pointed
  to the nearest welcome within 2 km; finding one lands with a hex burst under "A welcome from a neighbour".
- **Server**: `landmarks.welcome`; `area_pulse(district, blocks)` (anonymous); `my_firsts()`.

### Phase 2: circles

- **Walk with people**: why circles, circles nearby that welcome guests (size and schedule only), a guest
  offer ("Ask to join Thursday's walk"), **Start a circle**.
- **Setup**: name, day and time (from your last walk), meeting point (never inside a privacy zone), weekly km
  goal, Welcome guests (off).
- **Invite** by link `?circle=CODE`; the invite screen notices when someone joins.
- **A circle's page**: streak and free skip, km against the goal, next walk with who's in, members'
  walked-this-week, guest requests (owner), invite, change, leave.
- **Can't make it**: who knows, the free skip, "Walk solo tomorrow instead" (one reminder), undo.
- **Meet up**: check in at the meeting point from 30 minutes before; two check-ins verify it (+5 each).
- **Walking together**: "+N hexes together · with Nour and Omar" in the recording card.
- **Circle walk saved**: everyone's hexes, kudos, **Book it** for next week, and the Renew chip for friends
  who are due.
- **Reminders** an hour before (Android notification with "I'm on my way" / "Can't make it") and a map banner.
- **Server**: `circles`, `circle_members`, `circle_sessions`, `session_people`, `circle_kudos`; Realtime
  policies on `circle-session:<id>`; streak with free skip; ownership hands over when an owner leaves or
  deletes their account.

### Phase 3: home, feed, ranks, challenges, bringing someone in

- **Home card** (replaces the idle stats card, see above): district tab (warm %, your share in blue, goal mark,
  your hexes this week, neighbours) and circle tab (km together, week status, streak, next walk), with one
  line to act on: cooling hexes near you (Show), the goal gap, the next circle walk (Open), or "Same time next
  week?" (Book). The district tab turns on everyone's warmth (the community layer) and outlines your circle's meeting point.
- **Me** gains a second row of tiles: hexes, km² explored, % of your map warm.
- **Feed**: your best landmark on top; "Someone found your landmark 🌅" (never who); kudos on check-ins and badges.
- **Ranks** (district): "Circles in Zamalek · Thursday Walkers is #2 of 14 this week" and "One more first from
  becoming a Zamalek local · 5/6"; new footnote on fading points.
- **Challenges**: "Zamalek vs Downtown" this week (warmest on Sunday night wins), your circle's km goal,
  "Become a Zamalek local", and **Open to everyone in Zamalek** with Join and progress.
- **Friends**: "Bring someone into Zamalek" with a personal code (made when you tap Share; one person, 7 days)
  that points the newcomer to your welcome landmark; a toast when someone uses it. Wrong codes all get the same
  answer, and an account gets 10 wrong tries an hour.
- **Server**: `district_warmth`, `district_matchup` (+ `district_matchups`), `circle_standing`,
  `area_challenges` / `add_area_challenge` (admin) / `area_challenges_for` / `join_area_challenge`,
  `reactions` / `react` / `reactions_for`, `landmark_finds_feed`, `invite_codes` / `new_invite(make)` /
  `my_invites` / `use_invite` (+ `invite_misses`).
- **Choosing your home district** (`20261120000000_home_district.sql`): "Make Zamalek home" in the firsts opens
  a chooser: your warmest district as the suggestion, plus up to 4 others you've walked. Me → Your areas → the
  district row opens the same chooser to change it. Until you choose, home is still your warmest district,
  and the "make it home" first stays open. After a later walk the app asks once per district: "Make Zamalek
  home?" (no home yet, and you just walked your warmest district) or "You've been warming Garden City most
  lately" (it beat your home in each of the last 3 weeks, and you've had that home for 3+ weeks). Server:
  `profiles.home_district` / `home_set_at`, `set_home_district`, `home_choices`, `warmest_area`; `home_area`
  returns your choice (and its city and country), and `my_firsts().home` is set only once you've chosen.

### New files and dependencies

- `circles.js` (circles) and `home.js` (home card), both built on `window.scoopKit` from `social.js`.
- `@capacitor/local-notifications` 8.3.1 (CI's `android:sync` wires it into Gradle).
- `privacy.html` describes the anonymous lookup, circles, finders, reactions and personal codes.
- Service worker shell cache bumped to v16.

### How it was tested

- `scripts/test-db.sh` against Postgres 16 in Docker (no local Postgres needed); the stub includes a minimal
  `realtime` schema. All tests pass, and each new migration re-applies cleanly.
- Unit tests: `node --test tests/social-core.test.mjs` (36 pass). `npm test` finds 0 tests on Windows because
  its quoted glob doesn't expand there.
- Headless Chrome against a local server with a mocked Supabase, light and dark, for every new screen,
  including real ~170 m simulated walks.

---

## 22. Next steps

### Before shipping (you)

1. ~~Merge in order~~: done 17 November 2026. #20, #23 (circles, replacing the stale #21), #22 via #23, then the
   review fixes and follow-ups in #24, #25 (home district) and #26.
2. ~~Apply the phase 3 migrations~~: done 17 November 2026 (the fixed `20261119000000_belonging_home.sql`, then
   `20261120000000_home_district.sql`).
3. **Realtime**: in the Supabase dashboard → Realtime → Settings, turn **off "Allow public access"**, or the
   private-channel policies for circle walks don't apply.
4. **Add open challenges** for the districts you're launching in, for example:
   ```sql
   select public.add_area_challenge('r900000000001', 'Warm the whole Corniche', 'Every hex along the river',
     'cells', null, array['8a3e…'], now(), now() + interval '14 days');
   select public.add_area_challenge('r900000000001', 'Find all the Zamalek landmarks', null, 'landmarks');
   ```
5. **Build the APK** (CI) and check on a real phone: circle reminders and their action buttons, the solo walk
   reminder, and that notifications are allowed when asked.

### Test for real

6. **Two phones walking together**: Realtime hex sharing between members, late joiners getting the hexes so
   far, and privacy-zone hexes never sent.
7. **A guest end to end**: list a circle, ask as a stranger, approve, see the meeting point.
8. **A personal code end to end**: share, use on a new account, land on the welcome landmark first.
9. **The weekly matchup** across a Monday: pairings reset, and both districts see each other.

### Product follow-ups

10. **Kudos on circle walks in the feed**: circle walks show only in the walk summary today.
11. **"Up N places since you joined"** (the design's Ranks line) needs a rank history; not built.
    (Friends passing you are noted, §16, but only on the friends board and only for 30 days.)
12. **Street names** in banners ("Shagaret El Dor St is cooling"): the app has no street data, so it says
    "N of your hexes near you are cooling" instead.
13. **The "3×" retention stat** from the design is left out until there's cohort data to back it.
14. **A "local" badge** for finishing all five firsts (today the title changes and the Me row disappears).
15. **An admin UI for open challenges**, instead of SQL.
16. **Last week's matchup result** ("Zamalek won the week") on the Challenges tab.
17. **Delete the old friend-challenge tables** once you're sure nobody needs that data.
19. Revisit §19's remaining gaps. Several (errors only in toasts, no badge detail, no moderation) matter more
    now that strangers meet in circles: **reporting and blocking** should come before circles welcome guests
    widely.

## 23. "My district" removed (2026-11-21)

The home district chooser is gone: the Me row, the "Make X home" first, the post-walk "Make X home?" card and
the 3-week switch prompt. Migration `20261125000000_derived_home.sql`:

- `home_area()` is always `warmest_area()` (heat-weighted score, so it moves slowly); `profiles.home_district`,
  `set_home_district` and `home_choices` stay only so older apps keep working, and are ignored.
- `my_firsts().home` is that derived district; the app has five firsts, not six.

The home panel's place tab is "You're in {district}", following where you stand (`scoop:hood`). It shows the
district's warmth, your share, neighbours, landmarks, cafés and how many circles welcome guests there (size and
schedule only, as before). While it's open the map shows everyone's warmth (the community layer) and outlines your
own circle's meeting point. Circles that welcome guests are **never pinned on the map**: their meeting point stays
private until a guest is approved. Ranks, the weekly rival and "local" status use the derived district, so a
commute doesn't flip them.

Where neither OpenStreetMap nor Scoop's own outlines have a district (at first, Dahab: only Egypt and the South Sinai governorate, until it got its own outline) the panel falls back to the
city-level area: "You're in South Sinai", with the same numbers over every hex walked in it (`district_warmth()` accepts a
city id, migration `20261126000000_area_warmth.sql`). Guest circles and landmark counts are left out there. Where
neither is known yet (before the first fix, or a place never looked up) the card stays the stats it always was, and the
saved place is cleared so it never claims one you've left. A server without the migration counts nothing for a city, and
the app then keeps the stats card.

Not done: the community layer still shows hexes only one person walked (with "First here: name" in the popup).
A district-wide view makes that more visible in quiet districts; a minimum of 2-3 explorers per hex would fix it.

## 24. Smart home (2026-11-28)

The home panel at the top of the map is replaced by **one card in a sheet at the bottom**, picked for the moment
(`home.js`; the rule is `pickHomeCard()` in `social-core.js`). First match wins:

| Moment | Card | Start walk says |
|---|---|---|
| Your circle walks today (until 2 h after the start; not if you said you can't make it) | Who's coming, the week's km together, **I'm in** / **Can't make it** | Start walk |
| You finished a walk in the last 90 minutes | What it changed (your district's warmth before and after, when known), new and rewarmed hexes, points; in the Android app **Same time again?** chips that set one reminder | Start walk |
| 3+ of your hexes within 1.5 km go grey (60 days) in the next 3 days | Count and when, outlined on the map, a ~30-minute loop through them | Walk them back · 29 min · 2.3 km |
| No walk for 5+ days | A short (15-minute) loop and how much of your map is still warm | Start this loop · 16 min · 1.3 km |
| Otherwise | A suggested loop: 15 / 20 / 30 min, what it warms, how much it could add to your district, **Another route** | Start this loop · 21 min · 1.7 km |

Every card but the suggested loop can be closed (circle and welcome back until tomorrow, the walk card for a day,
fading for a week); the next match takes its place.

**Your own way or the loop.** The big button walks the suggested loop: it stays on the map as a guide while you walk,
with a **Hide loop** button (bottom left) that takes it away and carries on. Every card with a loop also has
**Walk my own way**, which starts a walk with no guide.

Signed in and in a known district, the stats card at the top becomes two pills: **this week's matchup**
(Zamalek 34 – 31 Dokki, or the district's % and goal when there's no rival) and **your walking days**
(●●○ 2 of 3 days; tap to change the aim: 2, 3, 4, 5 or 7). Signed out, the stats card stays.

**Suggested loops** are planned on the phone (`routes-core.js`) from OpenStreetMap streets (`streets.js`):
- Streets come in fixed ~1 km tiles, so a request never names the spot you're on. They come from **Scoop's own
  street server** (`supabase/functions/streets`, table `street_tiles`), which keeps each area once for everyone for
  30 days. A new area is fetched by the server from Overpass (three public servers raced, retried for up to two
  minutes in the background); the phone keeps asking every 5 s for up to 80 s while it does. Only if Scoop's server
  can't be reached at all does the phone ask the public Overpass servers itself.
- Tiles are also kept on the phone for two weeks (IndexedDB) and used when stale if no server can be reached.
- The areas where people had already walked were fetched ahead of time when the server went live.
- A few hundred loops are tried through two or three waypoints, each leg a shortest path that avoids streets already
  used; they're scored by the hexes they cross (cooling 3, never walked 2, grey 1.5, warm 0.3), less retraced streets
  and busy roads, and kept within 10% of the time picked. Hexes in privacy zones are never counted or shown.
- Trunk roads are included (Cairo's bridges are tagged that way) but cost more to walk; an island whose bridges
  are missing from the data still gets loops.
- While it waits the card says "Planning loops…", and after 6 s explains that streets are being downloaded. If the
  streets can't be had it says "Couldn't get the streets around you right now" with **Try again**, and tries again on
  its own after 20 s, 45 s and 90 s.

**Speed.** Measured with the CPU slowed 5× (about a mid-range phone) and a street server that takes 4 s:

| | Before | Now |
|---|---|---|
| First open in a new area | 6.9 s | 5.7 s (4 s of it the server) |
| Opening again, same place | 2.3 s | 1.3 s |
| Switching 15 / 20 / 30 min | a new plan, and a download for 30 | 0.35–0.5 s |

- Loops are planned in `loop-worker.js` (a Web Worker), so the map never freezes; without a worker, on the main thread.
- Planned loops are kept on the phone (`scoop.loopPlans.v1`) until you walk, move 150 m or a day passes, so opening
  the app again shows them at once.
- Once a loop shows, the streets for 30 minutes are fetched and the other lengths planned in the background, so
  switching length is instant; one street graph then serves all three.
- Streets are fetched for 0.42 of the loop's length plus 150 m (was 0.5): a 20-minute loop usually needs 4 tiles,
  not 9. Overpass is asked for `out geom qt`, its quickest output order.
- A first open in an area someone has walked before now takes about as long as a reopen: the streets come from
  Scoop's server (about 1 s for a 20-minute area, ~210 KB compressed).

Whether the cards lead to more walks is measured by app events since §26 (`card_shown`, `walk_start` with its
card). "Same time again?" works only in the Android app.

---

## 25. From install to a second walk (2026-12-04)

Built from the design canvas "Scoop onboarding mockups" (boards A–D, 1–5, Explore Scoop, One tip at the right
moment). The aim: a first walk on day one and a second on day two, without explaining everything up front.

**What's new**

- **The tour** (`onboard.js`, §9): welcome, what's inside (four tabs), how your map works, privacy with the location
  request, and a plan for the first walk. _Skip the tour_ goes straight to privacy.
- **Plan your first walk**: now, later today, tomorrow at 8, or next weekend. Android sets one local notification;
  the web downloads a calendar event (`.ics` with an alert at the start time). Settings shows the reminder with
  _Cancel_.
- **The first loop**: before any walk the home card is "Your first loop", with the lengths and _Walk my own way_.
  The default is 15 minutes for the first two walks.
- **The warm-up on the first walk**: "62 / 100 m", the first hexes outlined dashed, no timer.
- **The first summary**: tiles, the First steps chip, the neighbourhood card, a weekly aim (default 2 days, for
  everyone now) and _Same time tomorrow?_
- **Your walking days** under the stats card once you've walked, signed out too.
- **Day two**: the reminder "Your walk, as planned" with _Start walk_ / _Not today_; the loop card says "Picks up from
  yesterday · Next to your first walk" when its loop touches the first walk's hexes.
- **Explore Scoop** (`explore.js`), from Me and Settings → Help: every feature grouped as in the tour (Walk, Your
  map, Neighbourhood, People, Privacy), ticked off once used, each with _Show me_ (opens the screen and highlights the
  control, or says where to look). Signed out, account features say _Sign in_. "N of M tried" with a hex per item.
  It replaces "Your first week"; the five firsts are items in it.
- **One tip at the right moment**: from the second walk on, at most one a day, after a walk is saved and the map is
  free: a dark bubble pointing at the button (Check in, Leave a landmark, Friends or Me) with _Try it_ / _Later_.
  _Later_ brings that tip back after 1, then 3, then 7 days. Settings → Help → Tips turns them off.

**Where it's kept** (all on the phone): `scoop.tried.v1` (what you've used, for Explore), `scoop.tips.v1` (tips
off, last shown, snoozed), `scoop.walkRemind.v1` (the planned reminder), `scoop.weekAim.v1`, `scoop.onboarded.v1`.

**Decisions**

- The real map and the app's own components stand in for the mockups' drawn map; the tour's drawings use the
  map's colours (blue loop, ember hexes, violet community, dashed "?" landmarks).
- "Six firsts" in the design is "Five firsts": the app has five.
- "[N] streets" became a hex count, which is what the loop planner scores.
- "Next to your first loop" is "Next to your first walk", and only when the loop really touches those hexes.
- Tapping the planned-walk notification opens the map; only _Start walk_ starts recording.
- The privacy card avoids saying anything stays on the phone: signed in, walks (times, km) and hexes sync.

**Tested**: `node --test tests/social-core.test.mjs` (first-walk times, calendar file, tips), and headless Chrome at
390×844 in light and dark: the tour, a simulated first walk (warm-up, summary), Explore, Settings, day two and a
tip.

---

## 26. App events (2026-12-06)

The app records what people do in it, so three questions can be answered: do the home cards lead to walks, how
many installs get to a second walk, and do tips and Explore help. Always on, with or without an account; described
on the privacy page under _Usage statistics_.

**How it works**

- `events.js` (after `social-core.js`): `scoopLog(name, props)` queues an event on the phone (`scoop.events.v1`, at
  most 200), `scoopLog.once()` logs a first only once per install (`scoop.eventsOnce.v1`). Batches of up to 50 go
  to `log_events()` every 30 s, at 20 waiting, when the app goes to the background and when it comes back online.
- Each event has its name, the phone's time and the **session**; the batch adds the install id (`scoop.device.v1`,
  shared with error reports), app version, platform and your account when signed in. A session starts when the app
  opens and again after 30 minutes or more in the background (`scoop:session`).
- Props are short scalars only: `ScoopCore.cleanEventProps` (and `clean_event_props()` on the server) keeps up to
  12 keys of `[a-z_]`, drops numbers with 4+ decimals (coordinates), cuts strings to 80 characters and strips
  anything that looks like a coordinate. Callers pass counts, choices and durations, never places.
- Server (`20261206000000_app_events.sql`): the app can only add; 50 a call, 500 a day per device or account,
  50,000 a day in all; kept 180 days. The migration's header has the queries for reading them.

**Events**

| Event | Props | Logged by |
|---|---|---|
| `install` | `upgrade` (an update from before install ids) | `events.js`, first run |
| `app_open` | `cold`, `walking` | `events.js`, each session |
| `location` | `granted` (true once per install; false once per session) | `events.js` |
| `card_shown` / `card_closed` | `card`: `first_loop`, `loop`, `back`, `fading`, `done`, `circle` | `home.js`, once per card per session, not under the tour |
| `loop_length` / `loop_another` | `min` / `card` | `home.js` |
| `walk_start` | `from` (`button`, `own_way`, `nudge`, `reminder`, `circle`, `checkin`), `card`, `guided`, `loop_min`, `nth` (which walk: 1 for the first) | `home.js` (`startWalk({ from })`) |
| `walk_end` | `saved`, `restored`, `guided`, `nth` (the same as its `walk_start`, saved or not), `minutes`, `km`, `new_hexes`, `warmed_hexes` | `home.js` |
| `reminder_set` | `how` (`notification`, `calendar`), `from` (`tour`, `card`, `summary`), `ok`, `why`, `hours_ahead` | `home.js` |
| `reminder_open` | `action` (`start`, `not_today`, `tap`) | `home.js` |
| `tour_step` / `tour_skip` / `tour_done` | `step` / – / `at` | `onboard.js` |
| `location_ask` | `answer` (`allow`, `not_now`) | `onboard.js`, privacy card |
| `first_walk_plan` | `when` (`now`, `today`, `evening`, `tomorrow`, `weekend`), `how`, `ok` | `onboard.js` |
| `tip_shown` / `tip_answer` | `tip`, `auto` / `tip`, `answer` (`try`, `later`) | `explore.js` |
| `tried` | `what`, `nth` (first time only) | `explore.js` |
| `explore_open` / `tips_toggle` | `group` / `on` | `explore.js` |
| `sign_up` / `sign_in` | `confirm_email` / `method` | `social.js` |
| `invite_open` | `kind` (`friend`, `circle`), `signed_in` | `social.js`, `circles.js` |

Check-ins, landmarks, kudos, circles and signed-in walks are already in their own tables and aren't logged again.

**Tested**: `node --test` (props cleaning, the queue), `scripts/test-db.sh` with `app_events_test.sql` (can't be
read, props cleaned, bad events dropped, clock, limits, 180 days), and headless Chrome on a fresh install: tour,
location, first loop card, a walk, and the batches sent (the queue empties once they're stored).
