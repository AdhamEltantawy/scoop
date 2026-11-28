/**
 * Share cards: 1080×1350 images drawn on a canvas. The map card (social.js),
 * and the places and badges cards (places.js) share this look.
 *
 * Exposes window.scoopCards. No network; fonts are the page's own.
 */
(() => {
  'use strict';

  const W = 1080;
  const H = 1350;
  const COLORS = {
    bg: '#F5F0E8', panel: '#FFFFFF', ink: '#1E1A16', muted: '#6E655B',
    accent: '#E0301E', accentDark: '#9A1D0E', friend: '#0B7A62', line: 'rgba(26, 26, 26, 0.12)',
  };
  const DISPLAY = "'Bricolage Grotesque', system-ui, sans-serif";
  const BODY = "'Instrument Sans', system-ui, sans-serif";

  /** A blank card: canvas and context, background painted. */
  function newCard() {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, W, H);
    return { canvas, ctx };
  }

  /** Waits (briefly) for the card fonts, so the first card isn't drawn in a fallback. */
  async function fontsReady() {
    if (!document.fonts || !document.fonts.load) return;
    try {
      await Promise.race([
        Promise.all([document.fonts.load(`700 60px ${DISPLAY}`), document.fonts.load(`500 28px ${BODY}`)]),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch (e) { /* draw with whatever is there */ }
  }

  /** "Scoop" on the left, today's date (or `right`) on the right. */
  function header(ctx, right) {
    ctx.fillStyle = COLORS.ink;
    ctx.font = `700 68px ${DISPLAY}`;
    ctx.textAlign = 'left';
    ctx.fillText('Scoop', 48, 112);
    ctx.fillStyle = COLORS.muted;
    ctx.font = `500 32px ${BODY}`;
    ctx.textAlign = 'right';
    ctx.fillText(right || new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }), W - 48, 108);
    ctx.textAlign = 'left';
  }

  /** A row of big numbers with labels underneath; the first in the accent colour. */
  function statRow(ctx, stats, y = 1152, size = 60) {
    const colW = (W - 80) / stats.length;
    stats.forEach(([num, lbl], i) => {
      const x = 40 + colW * i + colW / 2;
      ctx.textAlign = 'center';
      ctx.fillStyle = i === 0 ? COLORS.accent : COLORS.ink;
      ctx.font = `700 ${size}px ${DISPLAY}`;
      ctx.fillText(num, x, y);
      ctx.fillStyle = COLORS.muted;
      ctx.font = `500 28px ${BODY}`;
      ctx.fillText(lbl, x, y + 44);
    });
    ctx.textAlign = 'left';
  }

  /** The line at the bottom. */
  function footer(ctx, text, y = 1290) {
    ctx.textAlign = 'center';
    ctx.fillStyle = COLORS.friend;
    ctx.font = `600 28px ${BODY}`;
    ctx.fillText(text, W / 2, y);
    ctx.textAlign = 'left';
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  }

  /** A white rounded panel. */
  function panel(ctx, x, y, w, h, r = 40) {
    roundRect(ctx, x, y, w, h, r);
    ctx.fillStyle = COLORS.panel;
    ctx.fill();
  }

  /** Cuts `text` with an ellipsis so it fits `max` px in the current font. */
  function fit(ctx, text, max) {
    let t = String(text);
    if (ctx.measureText(t).width <= max) return t;
    while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
    return t + '…';
  }

  /**
   * Pills that wrap, from (x, y) inside width `w`. Stops before `maxRows`
   * rows and adds "+N more". Returns the y below the last row.
   */
  function chips(ctx, names, x, y, w, { maxRows = 3, size = 30, fill = '#EFE7DA', color = COLORS.ink } = {}) {
    const hgt = size + 26;
    const gap = 14;
    ctx.font = `600 ${size}px ${BODY}`;
    let cx = x;
    let row = 0;
    let shown = 0;
    for (const name of names) {
      const label = fit(ctx, name, w - 40);
      const cw = ctx.measureText(label).width + 40;
      if (cx + cw > x + w && cx > x) {
        row++;
        cx = x;
      }
      if (row >= maxRows) break;
      roundRect(ctx, cx, y + row * (hgt + gap), cw, hgt, hgt / 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.fillStyle = color;
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cx + 20, y + row * (hgt + gap) + hgt / 2 + 1);
      ctx.textBaseline = 'alphabetic';
      cx += cw + gap;
      shown++;
    }
    const rest = names.length - shown;
    if (rest > 0) {
      ctx.fillStyle = COLORS.muted;
      ctx.font = `500 ${size - 4}px ${BODY}`;
      const label = `+${rest} more`;
      if (row >= maxRows) row = maxRows - 1;
      const lw = ctx.measureText(label).width;
      const lx = Math.min(cx, x + w - lw);
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx, y + row * (hgt + gap) + hgt / 2 + 1);
      ctx.textBaseline = 'alphabetic';
    }
    return y + (Math.min(row, maxRows - 1) + 1) * (hgt + gap) - gap;
  }

  function hexPath(ctx, cx, cy, r) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i - Math.PI / 2;
      const px = cx + r * Math.cos(a);
      const py = cy + r * Math.sin(a);
      if (i) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    }
    ctx.closePath();
  }

  /**
   * Badges as hexagons in a grid of `cols`: earned ones filled, the rest faint.
   * `badges`: [[key, {glyph, label}]]; `earned`: a Set of keys.
   */
  function badgeGrid(ctx, badges, earned, x, y, w, { cols = 4, r = 70 } = {}) {
    const colW = w / cols;
    const rowH = r * 2 + 70;
    badges.forEach(([key, b], i) => {
      const cx = x + colW * (i % cols) + colW / 2;
      const cy = y + Math.floor(i / cols) * rowH + r;
      const got = earned.has(key);
      hexPath(ctx, cx, cy, r);
      ctx.fillStyle = got ? COLORS.accent : '#EFE7DA';
      ctx.fill();
      if (got) {
        ctx.strokeStyle = COLORS.accentDark;
        ctx.lineWidth = 4;
        ctx.stroke();
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = got ? '#FFFFFF' : '#B9AE9F';
      ctx.font = `700 ${b.glyph.length > 3 ? 32 : 40}px ${DISPLAY}`;
      ctx.fillText(b.glyph, cx, cy + 2);
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = got ? COLORS.ink : '#B9AE9F';
      ctx.font = `600 24px ${BODY}`;
      ctx.fillText(fit(ctx, b.label, colW - 12), cx, cy + r + 40);
      ctx.textAlign = 'left';
    });
    return y + Math.ceil(badges.length / cols) * rowH;
  }

  const toBlob = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));

  window.scoopCards = {
    W, H, COLORS, DISPLAY, BODY,
    newCard, fontsReady, header, statRow, footer, panel, roundRect, fit, chips, hexPath, badgeGrid, toBlob,
  };
})();
