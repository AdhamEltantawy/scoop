/**
 * Places you've explored: every country, city and district you have a hex in
 * (my_places() on the server, so it's the same on every phone), and share
 * cards for your places and your badges.
 *
 * Only ever yours: friends and explorers see counts and countries on your
 * profile, never this list.
 *
 * Built on window.scoopKit from social.js; adds kit.openPlaces and kit.loadPlaces.
 */
(() => {
  'use strict';

  const S = window.scoop;
  const kit = window.scoopKit;
  const core = window.ScoopCore;
  const cards = window.scoopCards;
  if (!S || !kit || !core || !cards) return;
  const { sb, check, fail, h, fill, sheetHead, cancelled } = kit;
  const { toast } = S;
  const $ = (id) => document.getElementById(id);

  const FRESH_MS = 60000;
  let cache = null; // { rows, at, uid }

  /** my_places() rows, reused for a minute (the Me sheet and this one both ask). */
  async function loadPlaces({ fresh = false } = {}) {
    const me = kit.uid();
    if (!fresh && cache && cache.uid === me && Date.now() - cache.at < FRESH_MS) return cache.rows;
    const rows = check(await sb.rpc('my_places'));
    cache = { rows, at: Date.now(), uid: me };
    return rows;
  }

  const areaName = (n) => n.name || (n.id && window.scoopAreas && (window.scoopAreas.info(n.id) || {}).name) || null;
  const since = (t) => (t ? `since ${new Date(t).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}` : '');
  const hexes = (n) => `${Number(n).toLocaleString()} ${Number(n) === 1 ? 'hex' : 'hexes'}`;

  // ---------- the sheet ----------

  let cardKind = 'places';
  let previewUrl = null;

  async function openPlaces() {
    if (!kit.profile) return kit.openSignIn();
    const body = $('placesBody');
    fill(body, sheetHead('Places you\'ve explored'), h('span', { class: 'fine' }, 'Loading…'));
    S.openSheet('placesSheet');
    let rows;
    try {
      rows = await loadPlaces();
    } catch (err) {
      fill(body, sheetHead('Places you\'ve explored'), h('span', { class: 'fine' }, 'Couldn\'t load your places. Check your connection and try again.'));
      return;
    }
    render(rows);
  }

  function render(rows) {
    const counts = core.placeCounts(rows);
    const tree = core.placesTree(rows);
    const body = $('placesBody');
    const empty = !counts.countries && !counts.cities && !counts.districts;
    fill(body,
      sheetHead('Places you\'ve explored'),
      h('div', { class: 'tiles3' },
        tile(counts.countries, counts.countries === 1 ? 'country' : 'countries'),
        tile(counts.cities, counts.cities === 1 ? 'city' : 'cities'),
        tile(counts.districts, counts.districts === 1 ? 'district' : 'districts')),
      empty ? h('span', { class: 'fine' }, tree.unplaced
        ? 'Your hexes haven\'t been placed on the map yet. They will be after your next sync.'
        : 'Walk somewhere and the places you explore show up here.') : null,
      sharePanel(rows, counts),
      tree.countries.length ? h('div', { class: 'block' },
        h('span', { class: 'label' }, 'Where you\'ve been'),
        h('div', { class: 'places' }, tree.countries.map(countryNode))) : null,
      h('div', { class: 'block' },
        tree.unplaced ? h('span', { class: 'fine' }, `${hexes(tree.unplaced)} not placed yet: they're looked up as you sync.`) : null,
        h('span', { class: 'fine' }, 'Only you see this list. Friends, and explorers if your profile is public, see how many places and which countries.')));
  }

  const tile = (n, label) => h('div', { class: 'tile' },
    h('span', { class: 'tile-num' }, Number(n).toLocaleString()), h('span', { class: 'tile-lbl' }, label));

  const placeHead = (n, tag = 'summary') => h(tag, { class: 'place-head' },
    h('span', { class: 'place-name', dir: 'auto' }, areaName(n) || 'Unnamed place'),
    h('span', { class: 'place-meta' }, [hexes(n.hexes), since(n.first)].filter(Boolean).join(' · ')));

  function countryNode(c) {
    const title = c.id ? c : { ...c, name: 'Somewhere not yet placed' };
    const otherLabel = c.id ? `Other places in ${areaName(c) || 'this country'}` : 'Other places';
    return h('details', { class: 'place country', open: true },
      c.id ? placeHead(title) : h('summary', { class: 'place-head' }, h('span', { class: 'place-name' }, 'Not in a country yet')),
      c.cities.map((ci) => ci.districts.length
        ? h('details', { class: 'place city' }, placeHead(ci), h('div', { class: 'place-list' }, ci.districts.map((d) => placeHead(d, 'div'))))
        : h('div', { class: 'place city leaf' }, placeHead(ci, 'div'))),
      c.other.length ? h('details', { class: 'place city' },
        h('summary', { class: 'place-head' }, h('span', { class: 'place-name muted' }, otherLabel),
          h('span', { class: 'place-meta' }, `${c.other.length} ${c.other.length === 1 ? 'district' : 'districts'}`)),
        h('div', { class: 'place-list' }, c.other.map((d) => placeHead(d, 'div')))) : null);
  }

  function sharePanel(rows, counts) {
    const seg = h('div', { class: 'seg sm' });
    const img = h('img', { class: 'card-preview', alt: '' });
    const btn = h('button', { class: 'btn md' }, 'Share');
    const draw = async () => {
      img.alt = cardKind === 'places' ? 'Your places card' : 'Your badges card';
      const canvas = await drawCard(cardKind, rows, counts);
      const blob = await cards.toBlob(canvas);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(blob);
      img.src = previewUrl;
      btn.onclick = async () => {
        try {
          await kit.shareFile(blob, `scoop-${cardKind}-${new Date().toISOString().slice(0, 10)}.png`,
            cardKind === 'places' ? 'Places I\'ve explored' : 'My Scoop badges');
        } catch (err) {
          if (!cancelled(err)) fail(err);
        }
      };
    };
    S.segmented(seg, [['places', 'Places'], ['badges', 'Badges']], cardKind, (v) => {
      cardKind = v;
      draw().catch(() => toast('Couldn\'t draw the card'));
    });
    draw().catch(() => toast('Couldn\'t draw the card'));
    return h('div', { class: 'panel' },
      h('span', { class: 'panel-title' }, 'Share your stats'),
      seg, img, btn);
  }

  // ---------- cards ----------

  async function drawCard(kind, rows, counts) {
    await cards.fontsReady();
    return kind === 'badges' ? badgesCard(counts) : placesCard(rows, counts);
  }

  function title(ctx, text, sub) {
    const { COLORS, DISPLAY, BODY } = cards;
    ctx.fillStyle = COLORS.ink;
    ctx.font = `700 84px ${DISPLAY}`;
    ctx.fillText(text, 48, 260);
    if (sub) {
      ctx.fillStyle = COLORS.muted;
      ctx.font = `500 34px ${BODY}`;
      ctx.fillText(sub, 48, 316);
    }
  }

  function label(ctx, text, x, y) {
    const { COLORS, BODY } = cards;
    ctx.fillStyle = COLORS.muted;
    ctx.font = `700 26px ${BODY}`;
    ctx.fillText(text.toUpperCase(), x, y);
  }

  /** Counts, countries and your top cities. Never district names. */
  function placesCard(rows, counts) {
    const { canvas, ctx } = cards.newCard();
    const { COLORS, BODY } = cards;
    const named = (kind) => rows.filter((r) => r.kind === kind && r.id).map((r) => areaName(r)).filter(Boolean);
    const countries = named('country');
    const cities = named('city');
    const total = rows.reduce((n, r) => n + (r.kind === 'country' || r.kind === 'none' ? Number(r.hexes) || 0 : 0), 0);
    const firsts = rows.map((r) => r.first_visited).filter(Boolean).sort();
    const nothing = (c, y) => {
      c.fillStyle = COLORS.muted;
      c.font = `500 30px ${BODY}`;
      c.fillText('Not placed yet', 88, y + 34);
      return y + 44;
    };
    // The panel's contents from `top`; returns where they end.
    const panelBody = (c, top) => {
      label(c, 'Countries', 88, top + 70);
      let y = countries.length ? cards.chips(c, countries, 88, top + 96, 904, { maxRows: 2 }) : nothing(c, top + 96);
      label(c, 'Top cities', 88, y + 70);
      y = cities.length
        ? cards.chips(c, cities.slice(0, 5), 88, y + 96, 904, { maxRows: 2, fill: '#FBE3DD', color: COLORS.accentDark })
        : nothing(c, y + 96);
      if (cities.length > 5) {
        c.fillStyle = COLORS.muted;
        c.font = `500 28px ${BODY}`;
        c.fillText(`and ${cities.length - 5} more`, 88, y + 48);
        y += 48;
      }
      y += 90;
      c.fillStyle = COLORS.muted;
      c.font = `500 30px ${BODY}`;
      if (firsts.length) {
        c.fillText(`Exploring since ${new Date(firsts[0]).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}`, 88, y);
      }
      c.textAlign = 'right';
      c.fillStyle = COLORS.ink;
      c.font = `700 34px ${BODY}`;
      c.fillText(`${total.toLocaleString()} ${total === 1 ? 'hex' : 'hexes'} walked`, 992, y);
      c.textAlign = 'left';
      return y + 50;
    };
    // Measure first, then centre the numbers and the panel between the title and the footer.
    const panelH = panelBody(cards.newCard().ctx, 0);
    const blockH = 150 + 40 + panelH;
    const top = Math.max(360, 360 + (1220 - 360 - blockH) / 2);
    cards.header(ctx);
    title(ctx, 'Places I\'ve explored', 'On foot, one hexagon at a time');
    cards.statRow(ctx, [
      [counts.countries.toLocaleString(), counts.countries === 1 ? 'country' : 'countries'],
      [counts.cities.toLocaleString(), counts.cities === 1 ? 'city' : 'cities'],
      [counts.districts.toLocaleString(), counts.districts === 1 ? 'district' : 'districts'],
    ], top + 96, 96);
    cards.panel(ctx, 40, top + 190, 1000, panelH);
    panelBody(ctx, top + 190);
    cards.footer(ctx, 'Exploring on foot with Scoop');
    return canvas;
  }

  /** Every badge, earned ones lit, with your place counts underneath. */
  function badgesCard(counts) {
    const { canvas, ctx } = cards.newCard();
    const { COLORS, BODY } = cards;
    const all = Object.entries(core.BADGES);
    const earned = S.earnedBadges();
    cards.header(ctx);
    title(ctx, 'My badges', `${earned.size} of ${all.length} earned`);
    cards.panel(ctx, 40, 370, 1000, 760);
    cards.badgeGrid(ctx, all, earned, 60, 420, 960, { cols: 4, r: 70 });
    const line = core.placesLine(counts);
    if (line) {
      ctx.textAlign = 'center';
      ctx.fillStyle = COLORS.ink;
      ctx.font = `600 34px ${BODY}`;
      ctx.fillText(line, cards.W / 2, 1200);
      ctx.textAlign = 'left';
    }
    cards.footer(ctx, 'Exploring on foot with Scoop');
    return canvas;
  }

  kit.openPlaces = openPlaces;
  kit.loadPlaces = loadPlaces;
})();
