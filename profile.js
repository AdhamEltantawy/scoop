/**
 * Profiles: what a friend, or an explorer if you made yours public, sees of
 * you. Opened from the ranks, the Friends tab, the feed, and Me ("See your
 * profile").
 *
 * profile_of() on the server decides what shows: nothing at all for a
 * private profile you aren't friends with (or someone blocked, banned or held
 * back after reports), and no km, walks or district for an explorer.
 *
 * Built on window.scoopKit from social.js; adds kit.openProfile.
 */
(() => {
  'use strict';

  const S = window.scoop;
  const kit = window.scoopKit;
  const core = window.ScoopCore;
  if (!S || !kit || !core) return;
  const { sb, check, fail, h, fill, sheetHead, avatar, nameOf, fmtKm, fmtPts } = kit;
  const $ = (id) => document.getElementById(id);

  const month = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  const day = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

  let token = 0;

  /** Opens `id`'s profile; `back` is where Back goes (else it just closes). */
  async function openProfile(id, { back } = {}) {
    if (!kit.profile) return kit.openSignIn();
    const mine = ++token;
    const body = $('profileBody');
    const reopen = () => openProfile(id, { back });
    fill(body, sheetHead('Profile'), h('span', { class: 'fine' }, 'Loading…'));
    S.openSheet('profileSheet');
    let p;
    try {
      p = check(await sb.rpc('profile_of', { target: id }))[0] || null;
    } catch (err) {
      if (mine !== token) return;
      fill(body, sheetHead('Profile'),
        h('span', { class: 'body' }, 'Couldn\'t load this profile. Check your connection and try again.'),
        backBtn(back));
      return;
    }
    if (mine !== token) return;
    fill(body, h('div', { class: 'stack' }, p ? render(p, { back, reopen }) : [
      sheetHead('Profile'),
      h('div', { class: 'panel' },
        h('span', { class: 'panel-title' }, 'This profile is private'),
        h('span', { class: 'body' }, 'Only their friends can see it. Ask them for an invite to compare maps.')),
      backBtn(back),
    ]));
  }

  const backBtn = (back) => (back ? h('button', { class: 'btn ghost', onclick: back }, 'Back') : null);

  const tile = (n, label) => h('div', { class: 'tile' },
    h('span', { class: 'tile-num' }, n), h('span', { class: 'tile-lbl' }, label));

  function render(p, { back, reopen }) {
    const name = nameOf(p);
    const counts = { countries: Number(p.countries) || 0, cities: Number(p.cities) || 0, districts: Number(p.districts) || 0 };
    const line = core.placesLine(counts);
    const countries = (p.country_list || []).map((c) => c.name || (window.scoopAreas && (window.scoopAreas.info(c.id) || {}).name)).filter(Boolean);
    const earned = new Map((p.badges || []).map((b) => [b.key, b.earned_at]));
    const allBadges = Object.entries(core.BADGES);
    const tag = p.is_me ? ['You', 'me'] : p.is_friend ? ['Friend', 'ok'] : ['Explorer', 'quiet'];
    const full = p.is_me || p.is_friend;

    return [
      sheetHead(p.is_me ? 'Your profile' : 'Profile'),
      h('div', { class: 'me-head' },
        avatar(name, `lg${p.is_me ? ' me' : ''}`),
        h('div', { class: 'me-who' },
          h('span', { class: 'me-name', dir: 'auto' }, name),
          h('span', { class: 'me-sub' }, [`@${p.username}`, p.joined ? `joined ${month(p.joined)}` : null].filter(Boolean).join(' · '))),
        h('span', { class: `chip status ${tag[1]}` }, tag[0])),
      h('div', { class: 'tiles3' },
        tile(fmtPts(p.score), 'score'),
        tile(Number(p.hexes).toLocaleString(), 'hexes'),
        tile(String(p.best_streak || 0), 'best streak')),
      full ? h('div', { class: 'tiles3' },
        tile(fmtPts(p.week), 'pts this week'),
        tile(fmtKm(p.km || 0), 'km walked'),
        tile(Number(p.walks || 0).toLocaleString(), Number(p.walks) === 1 ? 'walk' : 'walks')) : null,
      h('div', { class: 'block' },
        h('span', { class: 'label' }, 'Places explored'),
        h('span', { class: 'body' }, line || 'None placed yet'),
        full && p.district_name ? h('span', { class: 'fine', dir: 'auto' }, `Walks most in ${p.district_name}`) : null,
        countries.length ? h('div', { class: 'chips' }, countries.map((c) => h('span', { class: 'chip quiet', dir: 'auto' }, c))) : null,
        p.is_me ? h('button', { class: 'link', onclick: () => kit.openPlaces && kit.openPlaces() }, 'See all your places') : null),
      h('div', { class: 'block' },
        h('span', { class: 'label' }, `Badges · ${earned.size} of ${allBadges.length}`),
        h('div', { class: 'badge-grid' }, allBadges.map(([key, b]) => h('div', {
          class: earned.has(key) ? 'badge earned' : 'badge',
          title: `${b.label}: ${b.desc}` + (earned.has(key) ? ` · earned ${day(earned.get(key))}` : ''),
        }, h('div', { class: 'hex' }, b.glyph), h('span', { class: 'name' }, b.label),
        earned.has(key) ? h('span', { class: 'when' }, month(earned.get(key))) : null)))),
      actions(p, { back, reopen }),
      backBtn(back),
    ];
  }

  function actions(p, { back, reopen }) {
    if (p.is_me) {
      return h('div', { class: 'list-card' },
        h('button', { class: 'list-row', onclick: () => S.openSettings() },
          h('span', {}, p.public_profile ? 'Explorers can see this' : 'Only friends can see this'),
          h('span', { class: 'row-val' }, 'Settings'),
          h('span', { class: 'chev', 'aria-hidden': 'true' }, '›')));
    }
    const who = { id: p.user_id, username: p.username, display_name: p.display_name };
    const mod = kit.mod;
    return h('div', { class: 'list-card' },
      p.is_friend ? null : friendRow(p, reopen),
      p.is_friend && kit.compareWith ? h('button', {
        class: 'list-row', onclick: () => kit.compareWith(who).catch(fail),
      }, h('span', {}, 'Compare maps'), h('span', { class: 'chev', 'aria-hidden': 'true' }, '›')) : null,
      mod ? h('button', {
        class: 'list-row', onclick: () => mod.person({ id: p.user_id, name: nameOf(p) }, { back: reopen, changed: back || S.closeSheet }),
      }, h('span', { dir: 'auto' }, `Report or block ${nameOf(p)}`), h('span', { class: 'chev', 'aria-hidden': 'true' }, '›')) : null);
  }

  /** Add friend, or where a request between you stands. */
  function friendRow(p, reopen) {
    const name = nameOf(p);
    if (p.request === 'sent') {
      return h('div', { class: 'list-row' }, h('span', {}, 'Friend request sent'),
        h('span', { class: 'row-val' }, `Waiting for ${name}`));
    }
    const accept = p.request === 'received';
    return h('button', {
      class: 'list-row',
      onclick: async (e) => {
        e.currentTarget.disabled = true;
        try {
          if (accept) {
            check(await sb.rpc('respond_friend_request', { other: p.user_id, accept: true }));
            S.toast(`You and ${name} are friends now`);
          } else {
            const r = check(await sb.rpc('add_friend', { target: p.user_id }))[0];
            S.toast(r && r.status === 'accepted' ? `You and ${name} are friends now` : `Friend request sent to ${name}`);
          }
          reopen();
        } catch (err) {
          e.currentTarget.disabled = false;
          fail(err);
        }
      },
    }, h('span', { dir: 'auto' }, accept ? `Accept ${name}'s friend request` : 'Add friend'),
    h('span', { class: 'row-val accent' }, accept ? 'Accept' : 'Ask'),
    h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'));
  }

  kit.openProfile = openProfile;
})();
