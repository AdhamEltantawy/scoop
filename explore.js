/* Scoop: Explore Scoop, and one tip at the right moment.
 *
 * Explore Scoop (Me → Explore Scoop) lists every feature, grouped as in the
 * first open's tour, and ticks each off once you've used it. Each row's
 * "Show me" opens the real thing. The neighbourhood firsts are in it: it
 * replaces "Your first week".
 *
 * Tips: at most one a day, about something you haven't tried, shown when it's
 * useful (right after a walk, from your second on). "Later" brings it back
 * another day; Settings turns tips off. All of it stays on this phone.
 */
(() => {
  'use strict';

  const S = window.scoop;
  const core = window.ScoopCore;
  if (!S || !core) return;

  const { el: h, fill } = S;
  const $ = (id) => document.getElementById(id);
  const TRIED_KEY = 'scoop.tried.v1';
  const TIPS_KEY = 'scoop.tips.v1';
  const GPX_KEY = 'scoop.gpxImported.v1';
  const ZONES_KEY = 'scoop.zones.v1';
  const TIP_WAIT_MS = 10 * 60000; // after a walk, a tip waits this long at most for the map to be free

  const load = (k, fallback) => {
    try { const raw = localStorage.getItem(k); return raw === null ? fallback : JSON.parse(raw); } catch (e) { return fallback; }
  };
  const save = (k, v) => {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full: it's only ticks and tips */ }
  };
  const kit = () => window.scoopKit || null;
  // App events (events.js): features tried for the first time, Explore opened, tips shown and answered.
  const log = (name, props) => { if (window.scoopLog) window.scoopLog(name, props); };
  const signedIn = () => !!(kit() && kit().profile);

  // ---------- what there is ----------

  const GROUPS = [
    { id: 'walk', label: 'Walk', color: 'var(--accent)' },
    { id: 'map', label: 'Your map', color: 'var(--you)' },
    { id: 'hood', label: 'Neighbourhood', color: 'var(--community-0)' },
    { id: 'people', label: 'People', color: 'var(--friend)' },
    { id: 'privacy', label: 'Privacy', color: 'var(--privacy)' },
  ];

  /** Scroll to something in a sheet that's opening, and make it glow for a moment. */
  function point(id) {
    setTimeout(() => {
      const target = $(id);
      if (!target) return;
      const spot = target.closest('.panel, .toggle-row, .list-row, .btn, .block') || target;
      spot.scrollIntoView({ block: 'center', behavior: window.scoopCelebrate && window.scoopCelebrate.reduced() ? 'auto' : 'smooth' });
      spot.classList.remove('ex-flash');
      void spot.offsetWidth;
      spot.classList.add('ex-flash');
      setTimeout(() => spot.classList.remove('ex-flash'), 1800);
    }, 380);
  }
  const inSettings = (id) => { S.openSettings(); point(id); };
  const inMe = (id) => { S.openMe(); point(id); };
  const onMap = (msg) => { S.closeSheet(); if (msg) S.toast(msg, 4000); };
  /** A first's own "Go" (social.js): to the nearest welcome landmark, the check-in, the landmark sheet… */
  function first(k) {
    const acts = kit() && kit().firstActions ? kit().firstActions() : null;
    if (acts && acts[k]) acts[k].act();
    if (k === 'found') setTimeout(() => { if (!S.currentSheet()) S.toast('Walk past a ? on the map to find what a neighbour left', 4000); }, 50);
  }
  function showCommunity() {
    if (kit() && !kit().communityOn) { inSettings('settingsMapExtra'); return; }
    S.closeSheet();
    const p = S.position();
    if (p) S.map.setView(p.latlng, Math.max(S.map.getZoom(), 15));
    S.toast('Violet hexes are where neighbours walk. Tap one to see how warm it is.', 4500);
  }
  const friendsTab = () => kit().openSocialTab('friends');

  /**
   * Every feature. needs: an account. community: only with community features.
   * show: what "Show me" does.
   */
  const ITEMS = [
    { g: 'walk', k: 'walk', t: 'Start a walk', b: 'Hexes fill in as you go', show: () => onMap('Tap Start walk and head out') },
    { g: 'walk', k: 'loop', t: 'Walk a suggested loop', b: '15, 20 or 30 minutes', show: () => onMap('Your loop is on the card below: tap Start this loop') },
    { g: 'walk', k: 'reminders', t: 'Turn on walk reminders', b: 'Scoop offers a walk when you’re out', only: () => !!S.WalkReminder, show: () => inSettings('btnReminder') },
    { g: 'walk', k: 'import', t: 'Import a recent walk', b: 'From Strava, Komoot or Garmin', show: () => inSettings('btnImportGpx') },
    { g: 'map', k: 'badge', t: 'Earn a badge', b: 'First steps and more', show: () => inMe('badgeGrid') },
    { g: 'map', k: 'rewarm', t: 'Warm a hex back up', b: 'Walk somewhere you’ve been', show: () => onMap('Walk a street you’ve walked before: it warms right back up') },
    { g: 'map', k: 'trends', t: 'See your trends', b: 'New hexes and km by week', show: () => inMe('trendChart') },
    { g: 'map', k: 'share', t: 'Share your map', b: 'A picture, privacy zones left out', show: () => inMe('btnShareCard') },
    { g: 'hood', k: 'found', t: 'Find a landmark', b: 'Walk past a ? on the map', needs: true, community: true, show: () => first('found') },
    { g: 'hood', k: 'left', t: 'Leave a landmark', b: 'A note for the next explorer', needs: true, community: true, show: () => first('left') },
    { g: 'hood', k: 'coffee', t: 'Check in at a café', b: 'Places you walk to', needs: true, community: true, show: () => first('coffee') },
    { g: 'hood', k: 'community', t: 'See where people walk', b: 'Violet hexes on the map', community: true, show: showCommunity },
    { g: 'hood', k: 'matchup', t: 'Help win the weekly matchup', b: 'Your district against its rival', needs: true, community: true, show: () => kit().openSocialTab('challenges') },
    { g: 'people', k: 'friend', t: 'Add a friend', b: 'Share your invite', needs: true, community: true, show: friendsTab },
    { g: 'people', k: 'compare', t: 'Compare maps', b: 'Yours and a friend’s, side by side', needs: true, community: true, show: friendsTab },
    { g: 'people', k: 'circle', t: 'Start or join a circle', b: '2 to 8 people, weekly walks', needs: true, community: true,
      show: () => (window.scoopCircles ? (S.closeSheet(), window.scoopCircles.openIntro()) : friendsTab()) },
    { g: 'privacy', k: 'zone', t: 'Add a privacy zone', b: 'Hide home or work completely', show: () => $('btnZones').click() },
  ];
  const items = () => ITEMS.filter((i) => (!i.community || kit()) && (!i.only || i.only()));

  // ---------- what you've tried ----------

  let reminderOn = false;
  let friendsSeen = false;
  let lastFirsts = null;

  /** From this phone alone, at once. */
  function quickState() {
    const tried = load(TRIED_KEY, {});
    const st = { ...tried };
    st.walk = S.walks.length > 0 || S.visited.size > 0;
    st.import = !!tried.import || (load(GPX_KEY, []) || []).length > 0;
    st.badge = S.earnedBadges().size > 0;
    st.rewarm = !!tried.rewarm || [...S.visits.values()].some((n) => n > 1);
    st.zone = (load(ZONES_KEY, []) || []).length > 0;
    st.reminders = reminderOn;
    st.friend = !!tried.friend || friendsSeen;
    const f = kit() && kit().firstsNow ? kit().firstsNow() : null;
    if (f) Object.assign(st, { found: !!f.found, left: !!f.left, coffee: !!f.coffee });
    const circles = window.scoopCircles ? window.scoopCircles.circles : [];
    st.circle = !!tried.circle || (circles && circles.length > 0) || !!(f && f.met);
    return st;
  }

  /** Plus your account: firsts, friends, and the walk reminder's status. */
  async function fullState() {
    const k = kit();
    const jobs = [];
    if (S.WalkReminder) {
      jobs.push(S.WalkReminder.getStatus().then((s) => { reminderOn = !!(s.enabled && s.activityAllowed && s.notificationsAllowed); }).catch(() => {}));
    }
    if (k && k.profile) {
      jobs.push(k.loadFirsts().catch(() => null).then((f) => { lastFirsts = f; }));
      if (!friendsSeen && k.loadFriends) {
        jobs.push(k.loadFriends().then((rows) => {
          if (rows.some((r) => r.status === 'accepted')) { friendsSeen = true; markTried('friend'); }
        }).catch(() => {}));
      }
    }
    await Promise.all(jobs);
    const st = quickState();
    if (lastFirsts) Object.assign(st, { found: !!lastFirsts.found, left: !!lastFirsts.left, coffee: !!lastFirsts.coffee, circle: st.circle || !!lastFirsts.met });
    return st;
  }

  function markTried(what) {
    const tried = load(TRIED_KEY, {});
    if (tried[what]) return;
    tried[what] = Date.now();
    save(TRIED_KEY, tried);
    log('tried', { what, nth: Object.keys(tried).length });
  }
  document.addEventListener('scoop:tried', (e) => {
    const what = e.detail && e.detail.what;
    if (!what) return;
    markTried(what);
    if (S.currentSheet() === 'exploreSheet') render(quickState());
  });
  // Warming a hex back up is a walk through one you'd walked before.
  document.addEventListener('scoop:walk-stop', (e) => {
    const d = e.detail || {};
    if (d.saved && d.walk && (d.cells || []).length > (d.walk.newCells || 0)) markTried('rewarm');
  });
  document.addEventListener('scoop:cleared', () => { save(TRIED_KEY, {}); });

  // ---------- the sheet ----------

  let openGroup = null;

  function render(st) {
    const list = items();
    const done = list.filter((i) => st[i.k]).length;
    const byGroup = GROUPS.map((g) => ({ ...g, items: list.filter((i) => i.g === g.id) })).filter((g) => g.items.length);
    if (!openGroup || !byGroup.some((g) => g.id === openGroup)) {
      const todo = byGroup.find((g) => g.items.some((i) => !st[i.k]));
      openGroup = (todo || byGroup[0]).id;
    }
    const color = (g) => GROUPS.find((x) => x.id === g).color;
    fill($('exploreBody'), h('div', { class: 'stack explore' },
      h('div', { class: 'sheet-head' }, h('span', { class: 'sheet-title' }, 'Explore Scoop'),
        h('button', { class: 'icon-btn sm', 'data-close': true, 'aria-label': 'Close' }, '✕')),
      h('div', { class: 'ex-progress' },
        h('div', { class: 'ex-progress-top' }, h('b', {}, `${done} of ${list.length} tried`), h('span', {}, 'Tick them off by using them')),
        h('div', { class: 'ex-hexes', 'aria-hidden': 'true' },
          list.map((i) => h('span', { style: st[i.k] ? `background:${color(i.g)}` : null })))),
      h('div', { class: 'ex-groups' }, byGroup.map((g) => {
        const isOpen = g.id === openGroup;
        const n = g.items.filter((i) => st[i.k]).length;
        return h('div', { class: 'ex-group' },
          h('button', {
            type: 'button', class: 'ex-head', 'aria-expanded': String(isOpen), 'aria-controls': `ex-${g.id}`,
            onclick: () => { openGroup = isOpen ? '' : g.id; render(st); },
          }, h('span', { class: 'ex-dot', style: `background:${g.color}`, 'aria-hidden': 'true' }),
          h('b', {}, g.label), h('span', { class: 'ex-count' }, `${n} of ${g.items.length}`),
          h('span', { class: 'ex-chev', 'aria-hidden': 'true' })),
          isOpen ? h('div', { class: 'ex-items', id: `ex-${g.id}` }, g.items.map((i) => {
            const ok = !!st[i.k];
            const account = i.needs && !signedIn();
            return h('div', { class: ok ? 'ex-item done' : 'ex-item' },
              h('span', { class: 'ex-mark', 'aria-hidden': 'true' }, ok ? '✓' : null),
              h('span', { class: 'ex-text' }, h('span', { class: 'ex-title' }, i.t, ok ? h('span', { class: 'sr-only' }, ' (tried)') : null), h('small', {}, i.b)),
              ok ? null : h('button', {
                type: 'button', class: 'btn outline ex-go',
                onclick: () => (account ? kit().openSignIn() : i.show()),
              }, account ? 'Sign in' : 'Show me'));
          })) : null);
      }))));
  }

  async function open(group) {
    log('explore_open', { group: group || 'none' });
    if (group) openGroup = group;
    S.openSheet('exploreSheet');
    render(quickState());
    const st = await fullState();
    if (S.currentSheet() === 'exploreSheet') render(st);
  }

  // In Me: the way in, with how much you've tried.
  function meRow(st) {
    const box = $('meExplore');
    if (!box) return;
    const list = items();
    const done = list.filter((i) => st[i.k]).length;
    fill(box, h('div', { class: 'list-card' },
      h('button', { class: 'list-row', onclick: () => open() },
        h('span', {}, 'Explore Scoop'),
        h('span', { class: done < list.length ? 'row-val accent' : 'row-val' }, `${done} of ${list.length} tried`),
        h('span', { class: 'chev' }, '›'))));
  }
  document.addEventListener('scoop:me-open', async () => {
    meRow(quickState());
    meRow(await fullState());
  });

  // Settings: tips on or off, and the way into Explore Scoop.
  document.addEventListener('scoop:settings-open', () => {
    const box = $('settingsHelp');
    if (!box) return;
    const on = !load(TIPS_KEY, {}).off;
    const toggle = h('button', {
      type: 'button', class: 'toggle-row', role: 'switch', 'aria-checked': String(on),
      onclick: () => {
        const s = load(TIPS_KEY, {});
        s.off = !s.off;
        save(TIPS_KEY, s);
        log('tips_toggle', { on: !s.off });
        toggle.setAttribute('aria-checked', String(!s.off));
        if (s.off) hideTip();
      },
    }, h('span', {}, 'Tips', h('small', {}, 'One a day at most, about something you haven’t tried yet')), h('span', { class: 'switch' }, h('span')));
    box.hidden = false;
    fill(box,
      h('span', { class: 'label' }, 'Help'),
      toggle,
      h('div', { class: 'list-card' },
        h('button', { class: 'list-row', onclick: () => open() }, h('span', {}, 'Explore Scoop'), h('span', { class: 'chev' }, '›'))));
  });

  // ---------- one tip at the right moment ----------

  const TIPS = {
    left: { anchor: 'btnLandmark', needs: true, title: 'Leave a landmark here',
      body: 'A note on this hex. Neighbours who walk past get told about it, and you hear when someone finds it.',
      act: () => $('btnLandmark').click() },
    coffee: { anchor: 'btnCheckin', needs: true, title: 'Check in where you stop',
      body: 'At a café or anywhere you walked to. Check in with a friend there and it counts as a meetup.',
      act: () => $('btnCheckin').click() },
    friend: { anchor: 'btnSocial', needs: true, title: 'Walk with a friend',
      body: 'Share your invite and compare maps. Friendships renew every 30 days, so it stays the people you walk with.',
      act: friendsTab },
    share: { anchor: 'btnMe', title: 'Share your map',
      body: 'A picture of the part of the map you’re looking at, with privacy zones left out.',
      act: () => $('btnShareCard').click() },
    zone: { anchor: 'btnMe', title: 'Hide home and work',
      body: 'A privacy zone keeps the hexes around them out of everything you share.',
      act: () => $('btnZones').click() },
    reminders: { anchor: 'btnMe', only: () => !!S.WalkReminder, title: 'Forget to tap Start?',
      body: 'Scoop can notice when you’re walking and offer to start a walk.',
      act: () => inSettings('btnReminder') },
    trends: { anchor: 'btnMe', title: 'Your weeks, side by side',
      body: 'New hexes and km, week by week, in Me.',
      act: () => inMe('trendChart') },
  };

  let tipEl = null;
  let tipAnchor = null;
  let tipWaitUntil = 0;
  let tipTimer = null;

  const visible = (node) => !!node && node.getClientRects().length > 0;
  /** Nothing else on the map: no sheet, tour, dialog, celebration or banner, and not walking. */
  function mapIsFree() {
    if (S.walking() || S.currentSheet()) return false;
    if (!$('onboard').hidden || !$('dialog').hidden) return false;
    if (window.scoopCelebrate && window.scoopCelebrate.momentOpen) return false;
    return !document.querySelector('.nudge:not([hidden])');
  }

  async function tryTip() {
    if (!tipWaitUntil || Date.now() > tipWaitUntil) { stopWaiting(); return; }
    if (tipEl || !mapIsFree()) return;
    stopWaiting();
    const state = load(TIPS_KEY, {});
    if (core.pickTip(['x'], state, Date.now()) === null) return; // off, or one already today
    const st = await fullState();
    const candidates = Object.keys(TIPS).filter((k) => {
      const t = TIPS[k];
      if (st[k] || (t.needs && !signedIn()) || (t.only && !t.only())) return false;
      return visible($(t.anchor));
    });
    const key = core.pickTip(candidates, state, Date.now());
    if (key && mapIsFree()) showTip(key, { auto: true });
  }
  function stopWaiting() {
    tipWaitUntil = 0;
    clearInterval(tipTimer);
    tipTimer = null;
  }

  /** auto: picked after a walk (rather than from Explore's Show me). */
  function showTip(key, { auto = false } = {}) {
    const t = TIPS[key];
    const anchor = $(t.anchor);
    hideTip();
    log('tip_shown', { tip: key, auto });
    const now = Date.now();
    save(TIPS_KEY, { ...load(TIPS_KEY, {}), lastShown: now });
    tipAnchor = anchor;
    anchor.classList.add('tip-anchor');
    tipEl = h('div', { class: 'tip', role: 'dialog', 'aria-labelledby': 'tipTitle', 'aria-describedby': 'tipBody' },
      h('span', { class: 'tip-kicker' }, 'New to you'),
      h('b', { class: 'tip-title', id: 'tipTitle' }, t.title),
      h('span', { class: 'tip-body', id: 'tipBody' }, t.body),
      h('div', { class: 'tip-actions' },
        h('button', { type: 'button', class: 'tip-try', onclick: () => { log('tip_answer', { tip: key, answer: 'try' }); hideTip(); t.act(); } }, 'Try it'),
        h('button', {
          type: 'button', class: 'tip-later',
          onclick: () => { log('tip_answer', { tip: key, answer: 'later' }); save(TIPS_KEY, core.tipLater(load(TIPS_KEY, {}), key, Date.now())); hideTip(); },
        }, 'Later')),
      h('span', { class: 'tip-arrow', 'aria-hidden': 'true' }));
    document.body.append(tipEl);
    placeTip();
    tipEl.querySelector('.tip-try').focus({ preventScroll: true });
  }

  /** Next to the button it's about: to its left on the map's edge, above it in the bottom row. */
  function placeTip() {
    if (!tipEl || !tipAnchor) return;
    const r = tipAnchor.getBoundingClientRect();
    if (!r.width) { hideTip(); return; }
    const W = innerWidth;
    const H = innerHeight;
    const width = Math.min(260, W - 32);
    tipEl.style.width = `${width}px`;
    const th = tipEl.offsetHeight;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const beside = !tipAnchor.closest('.bottom-row') && r.left - width - 14 >= 8;
    tipEl.classList.toggle('beside', beside);
    if (beside) {
      const top = Math.max(12, Math.min(H - th - 12, cy - th + 44));
      tipEl.style.left = `${r.left - width - 14}px`;
      tipEl.style.top = `${top}px`;
      tipEl.style.setProperty('--arrow', `${Math.max(16, Math.min(th - 16, cy - top))}px`);
    } else {
      const left = Math.max(12, Math.min(W - width - 12, cx - width / 2));
      tipEl.style.left = `${left}px`;
      tipEl.style.top = `${Math.max(12, r.top - th - 14)}px`;
      tipEl.style.setProperty('--arrow', `${Math.max(18, Math.min(width - 18, cx - left))}px`);
    }
  }

  function hideTip() {
    if (tipAnchor) tipAnchor.classList.remove('tip-anchor');
    tipAnchor = null;
    if (tipEl) tipEl.remove();
    tipEl = null;
  }

  // Right after a walk (your second on), once the summary is closed and the map is free.
  document.addEventListener('scoop:walk-stop', (e) => {
    const d = e.detail || {};
    if (!d.saved || S.walks.length < 2) return;
    tipWaitUntil = Date.now() + TIP_WAIT_MS;
    clearInterval(tipTimer);
    tipTimer = setInterval(tryTip, 1500);
  });
  document.addEventListener('scoop:walk-start', () => { stopWaiting(); hideTip(); });
  // Anything else opening over the map takes the tip away (it still counts as today's).
  setInterval(() => { if (tipEl && !mapIsFree()) hideTip(); }, 700);
  addEventListener('resize', placeTip);

  window.scoopExplore = { open, showTip: (k) => (TIPS[k] ? showTip(k) : null), hideTip };
})();
