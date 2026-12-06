/* Scoop: the first open. A short tour, privacy with the location request, then
 * a plan for the first walk, so the tour ends with a time to walk rather than
 * an empty map.
 *
 *   welcome → inside → heat → privacy → plan
 *   "Skip the tour" on the welcome card goes straight to privacy.
 *
 * The plan sets one reminder on the phone (Android app) or adds the walk to
 * your calendar (web), through home.js. "I'm out now" closes the tour and the
 * home card shows a first loop from where you are.
 *
 * Location denied, now or any time later ('scoop:location-denied'): "Location
 * is off", with how to turn it back on.
 */
(() => {
  'use strict';

  const S = window.scoop;
  const core = window.ScoopCore;
  if (!S || !core) return;

  const { el: h, fill, HEAT_BANDS } = S;
  const $ = (id) => document.getElementById(id);
  const ONBOARDED_KEY = 'scoop.onboarded.v1';
  const STEPS = ['welcome', 'inside', 'heat', 'privacy', 'plan'];

  const load = (k, fallback) => {
    try { const raw = localStorage.getItem(k); return raw === null ? fallback : JSON.parse(raw); } catch (e) { return fallback; }
  };
  const save = (k, v) => {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full: the tour shows again, that's all */ }
  };

  // App events (events.js): each step shown, skipping, the location answer and the first walk's plan.
  const log = (name, props) => { if (window.scoopLog) window.scoopLog(name, props); };

  /** What's showing ('welcome' … 'plan', 'denied'), or null. */
  let step = null;
  /** The steps you came through, for the back button. */
  let trail = [];
  /** The first-open flow is under way: "Location is off" leads back to the plan. */
  let inFlow = false;
  let insideTab = 'walk';
  let picked = 'tomorrow';

  const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const weekday = (ms) => new Date(ms).toLocaleDateString([], { weekday: 'long' });
  const shortDay = (ms) => new Date(ms).toLocaleDateString([], { weekday: 'short' });

  // ---------- drawings (fixed markup: nothing here comes from a user) ----------

  const hexPoints = (r) => {
    const w = r * 0.866;
    return `0,${-r} ${w},${-r / 2} ${w},${r / 2} 0,${r} ${-w},${r / 2} ${-w},${-r / 2}`;
  };
  const heat = (i) => HEAT_BANDS[i] || HEAT_BANDS[0];
  /** A hex in a heat band: fill, darker stroke, as on the map. */
  const hex = (x, y, r, band, { opacity = null, extra = '' } = {}) => {
    const b = heat(band);
    return `<polygon transform="translate(${x} ${y})" points="${hexPoints(r)}" fill="${b.color}" fill-opacity="${opacity === null ? b.fill : opacity}" stroke="${b.stroke}" stroke-width="1.2"${extra}/>`;
  };
  function art(markup, viewBox, label) {
    const box = h('div', label ? { class: 'onb-art', role: 'img', 'aria-label': label } : { class: 'onb-art', 'aria-hidden': 'true' });
    box.innerHTML = `<svg viewBox="${viewBox}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${markup}</svg>`;
    return box;
  }
  function glyph(markup, cls = 'onb-glyph') {
    const span = h('span', { class: cls, 'aria-hidden': 'true' });
    span.innerHTML = `<svg viewBox="0 0 24 24">${markup}</svg>`;
    return span;
  }
  const ARROW = '<path d="M5 12h14M13 6l6 6-6 6"/>';
  const CHECK = '<path d="M5 12l5 5L20 7"/>';
  const CALENDAR = '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>';

  const ART = {
    // A loop through new streets, its first hexes lit, you on it.
    walk: () => art(`
      <rect class="land" width="326" height="124"/>
      <path class="water" d="M0 0H40C32 50 46 90 30 124H0Z"/>
      <g class="street"><path d="M40 30L326 44" stroke-width="7"/><path d="M40 96L326 86" stroke-width="7"/><path d="M120 0L112 124" stroke-width="6"/><path d="M236 0L246 124" stroke-width="5"/></g>
      ${[[116, 40], [135, 40], [154, 40], [173, 40], [116, 59]].map(([x, y]) => hex(x, y, 11, 0)).join('')}
      <path class="casing" d="M116 37L240 43L244 90L114 94Z" stroke-width="7" stroke-linejoin="round"/>
      <path class="route" d="M116 37L240 43L244 90L114 94Z" stroke-width="3.5" stroke-linejoin="round"/>
      <circle class="you ring" cx="192" cy="41" r="7" stroke-width="3"/>
      <rect class="chip" x="190" y="99" width="126" height="20" rx="10"/>
      <text class="txt" x="253" y="113" text-anchor="middle" font-size="11">Loop · 16 min · 1.3 km</text>`, '0 0 326 124'),
    // Your heat, your first badge, your weeks.
    map: () => art(`
      <rect class="panel" width="326" height="124"/>
      ${[[40, 42, 0], [63, 42, 1], [86, 42, 2], [109, 42, 3], [51, 62, 0], [74, 62, 1], [97, 62, 3], [120, 62, 4], [40, 82, 1], [63, 82, 2], [86, 82, 4]]
        .map(([x, y, b]) => hex(x, y, 13, b, { opacity: 1 })).join('')}
      <polygon transform="translate(182 55)" points="${hexPoints(25)}" fill="${heat(0).color}"/>
      <text x="182" y="62" text-anchor="middle" font-size="19" class="on-badge">1</text>
      <text class="txt" x="182" y="100" text-anchor="middle" font-size="11">First steps</text>
      <g class="bars"><rect x="236" y="74" width="12" height="20" rx="3" opacity=".45"/><rect x="253" y="62" width="12" height="32" rx="3" opacity=".45"/><rect x="270" y="50" width="12" height="44" rx="3" opacity=".45"/><rect x="287" y="34" width="12" height="60" rx="3"/></g>
      <text class="txt" x="267" y="112" text-anchor="middle" font-size="11">New hexes a week</text>`, '0 0 326 124'),
    // Where neighbours walk, a landmark to find, the weekly matchup.
    hood: () => art(`
      <rect class="land" width="326" height="124"/>
      <g class="street"><path d="M0 34L326 46" stroke-width="7"/><path d="M150 0L140 124" stroke-width="6"/></g>
      <g class="community">${[[30, 40, 0.6], [49, 40, 0.5], [68, 40, 0.6], [87, 40, 0.4], [106, 40, 0.5], [125, 40, 0.6], [144, 59, 0.5], [144, 78, 0.4], [135, 97, 0.3], [40, 59, 0.3]]
        .map(([x, y, o]) => `<polygon transform="translate(${x} ${y})" points="${hexPoints(11)}" fill-opacity="${o}"/>`).join('')}</g>
      <rect class="pin" x="74" y="70" width="28" height="28" rx="8" stroke-width="2" stroke-dasharray="4 3"/>
      <text class="pin-q" x="88" y="90" text-anchor="middle" font-size="16">?</text>
      <rect class="chip" x="180" y="62" width="136" height="34" rx="17"/>
      <circle class="ember" cx="196" cy="79" r="4"/>
      <text class="txt muted" x="206" y="83" font-size="12">Zamalek <tspan class="us">34</tspan> – <tspan class="them">31</tspan> Dokki</text>`, '0 0 326 124'),
    // Friends and circles, meeting up.
    people: () => art(`
      <rect class="pine-tint" width="326" height="124"/>
      <g class="pine-line" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round"><path d="M70 40L163 70"/><path d="M70 100L163 70"/><path d="M256 40L163 70"/><path d="M256 100L163 70"/></g>
      <g font-size="15" text-anchor="middle">
        <circle class="pine" cx="70" cy="40" r="17"/><text class="on-pine" x="70" y="45">M</text>
        <circle class="pine" cx="70" cy="100" r="17"/><text class="on-pine" x="70" y="105">S</text>
        <circle class="pine" cx="256" cy="40" r="17"/><text class="on-pine" x="256" y="45">N</text>
        <circle class="you" cx="256" cy="100" r="17"/><text class="on-you" x="256" y="104" font-size="12">You</text>
      </g>
      <path class="pin-fill" d="M163 88s-14-12.4-14-23a14 14 0 0128 0c0 10.6-14 23-14 23z" stroke-width="2.5"/>
      <circle class="pine" cx="163" cy="65" r="5"/>`, '0 0 326 124'),
  };

  /** Seven hexes: today, two months on, one walk later. */
  function heatStages() {
    const flower = [[48, 44], [69, 44], [27, 44], [58.5, 26], [37.5, 26], [58.5, 62], [37.5, 62]];
    const stage = (bands, label, tag) => h('div', { class: 'onb-stage' },
      art(`<rect class="panel" width="96" height="88"/>${flower.map(([x, y], i) => hex(x, y, 12, bands[i], { opacity: 1 })).join('')}${tag
        ? '<rect class="you" x="58" y="3" width="36" height="18" rx="9"/><text class="on-you" x="76" y="16" text-anchor="middle" font-size="10.5">+pts</text>' : ''}`, '0 0 96 88'),
      h('span', {}, label));
    return h('div', { class: 'onb-stages', role: 'img', 'aria-label': 'A hex is hot today, cools over two months, and one walk warms it back up' },
      stage([0, 0, 0, 0, 0, 0, 0], 'Today'),
      glyph(ARROW, 'onb-arrow'),
      stage([2, 3, 2, 3, 4, 2, 3], '2 months on'),
      glyph(ARROW, 'onb-arrow'),
      stage([0, 0, 0, 0, 0, 0, 0], 'One walk later', true));
  }

  /** Your walk, and what friends see of it when you're signed in. */
  function privacyPanels() {
    const cells = [[40, 30], [57, 30], [74, 30], [91, 30], [99.5, 45], [108, 60], [99.5, 75], [82, 75], [65, 75]];
    const hexes = (o) => cells.map(([x, y]) => hex(x, y, 10, 0, { opacity: o })).join('');
    return h('div', { class: 'onb-privacy', role: 'img', 'aria-label': 'Your walk: the route and its hexes. What friends see, signed in: only the hexes, no route.' },
      h('div', {}, art(`<rect class="land" width="140" height="104"/><g class="street"><path d="M0 52L140 46" stroke-width="5"/><path d="M54 0L50 104" stroke-width="4"/></g>${hexes(0.72)}
        <path class="route" d="M36 34C50 26 70 34 92 28C104 40 112 52 100 72C88 80 72 72 62 78" stroke-width="3" stroke-linecap="round"/><circle class="you ring" cx="62" cy="78" r="5" stroke-width="2"/>`, '0 0 140 104'),
      h('b', {}, 'Your walk')),
      glyph(ARROW, 'onb-arrow'),
      h('div', {}, art(`<rect class="panel" width="140" height="104"/>${hexes(0.45)}`, '0 0 140 104'), h('b', {}, 'What friends see')));
  }

  // ---------- the cards ----------

  const dots = (i) => h('div', { class: 'dots', 'aria-hidden': 'true' }, STEPS.map((_, k) => h('span', { class: k === i ? 'on' : '' })));
  const text = (title, body) => h('div', { class: 'onb-text' }, h('h1', { class: 'onb-title', id: 'onbTitle' }, title), body ? h('p', { class: 'body' }, body) : null);
  const actions = (...kids) => h('div', { class: 'onb-actions' }, kids);
  const primary = (label, onclick) => h('button', { type: 'button', class: 'btn', onclick }, label);
  const ghost = (label, onclick) => h('button', { type: 'button', class: 'btn ghost', onclick }, label);

  function welcomeCard() {
    return [
      h('div', { class: 'onb-mark', 'aria-hidden': 'true' },
        h('span', { class: 'onb-word' }, 'scoop'),
        h('div', { class: 'onb-hexes' }, HEAT_BANDS.map((b, i) => h('div', { class: 'onb-hex lit', style: `background:${b.stroke};animation-delay:${i * 0.12}s` },
          h('i', { style: `background:${b.color}` }))))),
      text('Walk your city. Watch it warm up.',
        'Every street-sized hex you walk lights up on your map. Your neighbours are warming theirs too, and together you warm up your district.'),
      h('ol', { class: 'onb-steps' },
        ["See what's inside: about a minute", 'Allow location, keep your routes private', 'Plan your first walk']
          .map((t, i) => h('li', {}, h('span', { 'aria-hidden': 'true' }, String(i + 1)), t))),
      dots(0),
      actions(primary('Show me around', () => go('inside')), ghost('Skip the tour', () => { log('tour_skip', {}); go('privacy'); })),
    ];
  }

  const AREAS = [
    { id: 'walk', label: 'Walk', color: 'var(--accent)', items: [
      ['Hexes fill in as you go', 'Tap Start walk. Every street-sized hex you pass lights up.'],
      ['Loops planned for you', '15, 20 or 30 minutes, through streets you haven’t walked.'],
      ['Forgot to start?', 'Scoop notices you walking and offers to start. The last minute counts.'],
      ['Bring recent walks', 'Import last week’s walks from Strava, Komoot or Garmin.'],
    ] },
    { id: 'map', label: 'Your map', color: 'var(--you)', items: [
      ['Heat', 'Hexes cool over months. Walk them again to warm them up.'],
      ['Points and badges', 'Each walk earns the points its hexes had cooled off.'],
      ['Trends and places', 'New hexes and km by week, and every district you’ve explored.'],
      ['Share your map', 'A picture of your map, with privacy zones left out.'],
    ] },
    { id: 'hood', label: 'Neighbourhood', color: 'var(--community-0)', items: [
      ['Landmarks', 'Notes neighbours leave on a hex. Walk past one to find it.'],
      ['Where people walk', 'See which streets your neighbours keep warm.'],
      ['Weekly matchup', 'Your district against a nearby rival, every week.'],
      ['Five firsts', 'Small things to do in your first weeks. Finish them and you’re a local.'],
    ] },
    { id: 'people', label: 'People', color: 'var(--friend)', items: [
      ['Friends', 'Compare maps and give kudos. Friendships renew every 30 days.'],
      ['Circles', '2 to 8 people who walk together each week.'],
      ['Check-ins', 'At cafés and places you walk to. Check in with a friend for a meetup.'],
      ['Ranks', 'Circles against circles in your district and city.'],
    ] },
  ];

  function insideCard() {
    const cur = AREAS.find((a) => a.id === insideTab) || AREAS[0];
    return [
      text('What’s inside', 'Four things Scoop does. Tap one to see more. It’s all in Me → Explore Scoop later.'),
      h('div', { class: 'onb-tiles', role: 'tablist', 'aria-label': 'Areas of Scoop' },
        AREAS.map((a) => h('button', {
          type: 'button', role: 'tab', id: `onbTab-${a.id}`, 'aria-selected': String(a.id === cur.id), 'aria-controls': 'onbPanel',
          onclick: () => { insideTab = a.id; render(); const t = $(`onbTab-${a.id}`); if (t) t.focus({ preventScroll: true }); },
        }, h('span', { class: 'onb-dot', style: `background:${a.color}`, 'aria-hidden': 'true' }),
        h('span', {}, h('b', {}, a.label), h('small', {}, `${a.items.length} things`))))),
      ART[cur.id](),
      h('div', { class: 'onb-list', role: 'tabpanel', id: 'onbPanel', 'aria-labelledby': `onbTab-${cur.id}` },
        cur.items.map(([t, b]) => h('div', {}, h('b', {}, t), h('span', {}, b)))),
      dots(1),
      actions(primary('Next', () => go('heat'))),
    ];
  }

  function heatCard() {
    return [
      text('Hexes cool when you stay away', 'Nothing is ever lost. Heat halves every 30 days, and one walk through warms a hex right back up.'),
      heatStages(),
      h('div', { class: 'onb-list onb-points' },
        h('div', {}, h('span', {}, 'A hex you’ve never walked'), h('b', {}, '+1 pt')),
        h('div', {}, h('span', {}, 'Your regulars (2, 4, 8 visits)'), h('b', {}, 'worth more')),
        h('div', {}, h('span', {}, 'Each walk earns back'), h('b', {}, 'what cooled off'))),
      dots(2),
      actions(primary('Next', () => go('privacy'))),
    ];
  }

  function privacyCard() {
    const done = () => { save(ONBOARDED_KEY, true); inFlow = true; };
    return [
      privacyPanels(),
      text('Private by default', 'Scoop needs your location while you walk, to light up hexes and show what’s nearby.'),
      h('ul', { class: 'onb-checks' },
        ['No account needed to walk and build your map.',
          'Signed in, friends see which hexes you’ve explored, never when and never your route.',
          'Neighbours see “an explorer”. Friends are up to you.',
          'Privacy zones hide home and work completely.'].map((t) => h('li', {}, glyph(CHECK), t))),
      dots(3),
      actions(
        primary('Allow location', () => { log('location_ask', { answer: 'allow' }); done(); S.requestLocation(); go('plan'); }),
        ghost('Not now', () => { log('location_ask', { answer: 'not_now' }); done(); go('plan'); })),
    ];
  }

  // ---------- planning the first walk ----------

  const home = () => window.scoopHome || null;
  const canRemind = () => !!(home() && home().canRemind());

  /** The four choices, with what the button and the footnote say for each. */
  function planOptions() {
    return core.firstWalkTimes(Date.now()).map((o) => {
      if (o.id === 'now') return { ...o, label: 'I’m out now', sub: 'Start from here' };
      if (o.id === 'today') return { ...o, label: 'Later today', sub: time(o.at), when: `at ${time(o.at)}`, short: `Today, ${time(o.at)}` };
      if (o.id === 'evening') return { ...o, label: 'Tomorrow evening', sub: time(o.at), when: `tomorrow at ${time(o.at)}`, short: `Tomorrow, ${time(o.at)}` };
      if (o.id === 'tomorrow') return { ...o, label: 'Tomorrow', sub: time(o.at), when: `tomorrow at ${time(o.at)}`, short: `Tomorrow, ${time(o.at)}` };
      return { ...o, label: o.next ? 'Next weekend' : 'This weekend', sub: `${shortDay(o.at)} ${time(o.at)}`, when: `${weekday(o.at)} at ${time(o.at)}`, short: `${weekday(o.at)}, ${time(o.at)}` };
    });
  }

  function planCard() {
    const opts = planOptions();
    if (!opts.some((o) => o.id === picked)) picked = 'tomorrow';
    const cur = opts.find((o) => o.id === picked);
    const remind = canRemind();
    const now = cur.id === 'now';
    const label = now ? 'Show me a loop' : remind ? `Remind me ${cur.when}` : 'Add to calendar';
    const foot = now ? 'Your first hexes light up after 100 m.'
      : remind ? 'One reminder on this phone. You can cancel it in Settings.'
        : 'Saves an event to your calendar. Nothing is sent to Scoop.';
    const confirm = async () => {
      if (now) {
        log('first_walk_plan', { when: 'now', how: 'now', ok: true });
        finish();
        if (!S.position()) S.requestLocation();
        return;
      }
      const ok = remind ? await home().remind(cur.at, cur.short, { first: true }) : home() && home().addToCalendar(cur.at, { first: true });
      log('first_walk_plan', { when: cur.id, how: remind ? 'reminder' : 'calendar', ok: !!ok });
      if (ok) finish();
    };
    return [
      h('div', { class: 'onb-icon', 'aria-hidden': 'true' }, glyph(CALENDAR, 'onb-glyph')),
      text('When’s your first walk?', remind || now
        ? 'Pick a time and Scoop will remind you once. A 15-minute loop from your door is plenty.'
        : 'Pick a time and add it to your calendar. A 15-minute loop from your door is plenty.'),
      dots(4),
      h('div', { class: 'onb-plan', role: 'radiogroup', 'aria-label': 'First walk' },
        opts.map((o) => h('button', {
          type: 'button', role: 'radio', 'aria-checked': String(o.id === picked),
          onclick: () => { picked = o.id; render(); const b = document.querySelector('.onb-plan [aria-checked="true"]'); if (b) b.focus({ preventScroll: true }); },
        }, h('b', {}, o.label), h('span', {}, o.sub)))),
      actions(primary(label, confirm), ghost('Not now', finish)),
      h('p', { class: 'onb-foot' }, foot),
    ];
  }

  // ---------- location is off ----------

  function deniedCard() {
    const how = S.isNative
      ? 'Scoop can’t light up hexes without it. Turn it on in Settings → Apps → Scoop → Location, then come back.'
      : 'Scoop can’t light up hexes without it. Allow location for this site in your browser settings, then come back.';
    return [
      h('div', { class: 'onb-icon', 'aria-hidden': 'true' }, glyph('<path d="M12 21s-7-6.2-7-11.5a7 7 0 0114 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>', 'onb-glyph')),
      text('Location is off', how),
      inFlow
        ? actions(primary('Try again', () => { S.requestLocation(); go('plan', false); }), ghost('Not now', () => go('plan', false)))
        : actions(primary('Try again', () => { S.requestLocation(); hide(); }), ghost('Look around the map', hide)),
    ];
  }

  // ---------- showing it ----------

  const CARDS = { welcome: welcomeCard, inside: insideCard, heat: heatCard, privacy: privacyCard, plan: planCard, denied: deniedCard };

  function render() {
    if (!step) return;
    const card = $('onboardCard');
    card.dataset.step = step;
    $('onboard').dataset.step = step;
    fill(card, CARDS[step]());
  }

  /** Show a step; `remember` keeps the one you're leaving for the back button. */
  function go(next, remember = true) {
    if (step !== next) log('tour_step', { step: next });
    if (step && remember && step !== next) trail.push(step);
    step = next;
    // The plan needs home.js for reminders and calendars; without it, the tour ends here.
    if (step === 'plan' && !home()) { finish(); return; }
    S.closeSheet();
    $('onboard').hidden = false;
    render();
    const card = $('onboardCard');
    card.scrollTop = 0;
    const first = card.querySelector('.onb-actions .btn');
    if (first) first.focus({ preventScroll: true });
  }

  function hide() {
    step = null;
    trail = [];
    $('onboard').hidden = true;
  }

  function finish() {
    log('tour_done', { at: step || 'none' });
    save(ONBOARDED_KEY, true);
    inFlow = false;
    hide();
    S.emit('onboarded', {});
  }

  /** Android back: a step back in the tour. False on the first card, so the app goes to the background. */
  function back() {
    if (!step) return false;
    if (step === 'denied') { if (inFlow) go('plan', false); else hide(); return true; }
    if (step === 'plan') { finish(); return true; }
    const prev = trail.pop();
    if (!prev) return false;
    step = prev;
    render();
    return true;
  }

  document.addEventListener('scoop:location-denied', () => go('denied', false));

  const card = $('onboardCard');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-labelledby', 'onbTitle');

  window.scoopOnboard = { back, show: (s) => go(s || 'welcome'), get step() { return step; } };

  // First open, nothing walked yet: the tour.
  if (!load(ONBOARDED_KEY, false) && !S.visited.size) go('welcome');
})();
