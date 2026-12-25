// The slot list as a poster, drawn in the browser from the live list. Measures and colours are the app's own designs
// (src/posters/new-themes.ts, mast-spec.ts, DrawnSlots in template.tsx), on the same 1080 x 1350 poster.
(() => {
  'use strict';
  const W = 1080, H = 1350, DIR = 'gfx/';
  // `area`: rows drawn on the picture, half on each side (1600 wide there). `cols`: rows printed on it, 6 a side, numbers 01-12 printed too (1152 wide).
  const ff = (y0, pitch, h, slot, name, slot2, name2) => ({ units: 1152, most: 12, rows: [y0, pitch, h], cols: [[...slot, ...name], [...slot2, ...name2]] });
  const MID = ff(560, 124.4, 110, [61, 150], [256, 561, 0, 110], [588, 678], [783, 1089, 0, 110]);
  const DESIGNS = {
    matchpoint: { name: 'Matchpoint', units: 1600, area: [57, 490, 1543, 1828], row: '#fff9f1', tile: ['#f0242c', '#d3141c'], ink: '#19191b', num: '#fff', slant: true, radius: 3, org: [79, 37, 761, 105, '#fff9f1'],
      head: { box: [42, 72, 575, 262], left: true, slant: true, font: 'anton', ink: '#fff9f1', time: '#ff4b55', ribbon: [40, 266, 530, 316], badgeInk: '#fff' } },
    eclipse: { name: 'Eclipse', units: 1600, area: [57, 533, 1543, 1856], row: '#fff8ea', tile: ['#f22c40', '#c5162a'], ink: '#191615', num: '#fff', slant: true, radius: 5, org: [489, 30, 1201, 101, '#fff5e7'],
      head: { box: [325, 72, 830, 264], slant: true, font: 'squada', ink: '#fff5e7', time: '#ff8f7a', ribbon: [281, 268, 859, 318], badgeInk: '#fff5e7', shadow: true } },
    sundown: { name: 'Sundown', units: 1600, area: [57, 494, 1543, 1844], row: '#fff2d0', tile: ['#ffd468', '#f3b02b'], ink: '#501817', num: '#501817', radius: 6, org: [383, 37, 1162, 105, '#fff5d9'],
      head: { box: [250, 72, 790, 258], font: 'staat', ink: '#fff3d0', time: '#ffca4a', ribbon: [230, 262, 814, 312], badgeInk: '#fff', shadow: true } },
    noel: { name: 'Noel', units: 1600, area: [57, 567, 1543, 1858], row: '#fffbf4', tile: ['#c2263a', '#8e1522'], ink: '#191615', num: '#fff', radius: 12, org: [542, 30, 1126, 101, '#fbfcff'],
      head: { box: [350, 70, 775, 240], font: 'passion', ink: '#fff', time: '#ffdfa8', ribbon: [273, 243, 852, 293], badgeInk: '#fbfcff', shadow: true } },
    tidal: { name: 'Tidal Pulse', ff: true, ...MID, ink: '#073044', num: '#fff', plate: '#044464', org: [330, 62, 820, 112, '#fff'],
      head: { box: [255, 112, 825, 440], font: 'teko', slant: true, ink: '#fff', time: '#6febfa', badge: '#6febfa', badgeInk: '#04343d', shadow: true } },
    astral: { name: 'Astral Orbit', ff: true, ...MID, ink: '#fff', num: '#1c1344', plate: '#f4ecfc', org: [330, 62, 820, 112, '#fff'],
      head: { box: [255, 112, 825, 440], font: 'hans', ink: '#fff', time: '#bbaeff', badge: '#bbaeff', badgeInk: '#170b3f', shadow: true } },
    skyward: { name: 'Skyward', ff: true, ...ff(481, 140.6, 123, [54, 144], [232, 564, 31, 92], [586, 675], [764, 1096, 31, 92]), ink: '#0f3080', num: '#fff', plate: '#041c4c', org: [320, 52, 700, 105, '#0f3080'],
      head: { box: [58, 178, 640, 425], left: true, slant: true, font: 'passion', ink: '#0a1a4a', time: '#1450dc', badge: '#1450dc', badgeInk: '#fff' } },
    redshift: { name: 'Redshift', ff: true, ...ff(481, 140.6, 125, [54, 145], [233, 539, 30, 96], [586, 677], [765, 1070, 30, 96]), ink: '#fff', num: '#fff', plate: '#f4343c', trim: 14, org: [320, 52, 700, 105, '#fff'],
      head: { box: [58, 122, 640, 410], left: true, slant: true, font: 'anton', ink: '#fff', time: '#ff5a62', badge: '#f0323c', badgeInk: '#fff', shadow: true } },
  };

  const loaded = {}; // one load per file; a failed one is tried again next time
  const once = (key, start) => (loaded[key] ||= start().catch((e) => { delete loaded[key]; throw e; }));
  const font = (f) => once(f, () => new FontFace('gfx-' + f, `url(${DIR}${f}.woff2)`).load().then((x) => document.fonts.add(x)));
  const picture = (f) => once(f + '.webp', () => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = `${DIR}${f}.webp`; }));
  const face = (f, size) => `${size}px gfx-${f}, system-ui, sans-serif`;

  function draw(d, pic, p, slots, all) {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    const width = (t, f, size) => { g.font = face(f, size); return g.measureText(t).width; };
    const fit = (t, f, size, w) => Math.min(size, (size * w) / Math.max(1, width(t, f, size)));
    const cap = (f) => { g.font = face(f, 100); return g.measureText('H').actualBoundingBoxAscent / 100; };
    // `y` is the middle of the capitals.
    const text = (t, f, size, x, y, ink, align = 'center') => { g.font = face(f, size); g.fillStyle = ink; g.textAlign = align; g.fillText(t, x, y + (size * cap2[f]) / 2); };
    const cap2 = Object.fromEntries(['name', 'num', 'small', d.head.font].map((f) => [f, cap(f)]));
    const box = (x, y, w, h, r) => { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); };

    g.drawImage(pic, 0, 0, W, H);
    const done = () => new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('picture'))), 'image/jpeg', 0.92));
    const u = W / d.units, [ox0, oy0, ox1, oy1] = d.org.slice(0, 4).map((v) => v * u), org = (d.area && p.org ? `Hosted by ${p.org}` : p.org).toUpperCase();
    if (org) text(org, 'small', fit(org, 'small', (oy1 - oy0) * 0.8, ox1 - ox0), (ox0 + ox1) / 2, (oy0 + oy1) / 2, d.org[4]);

    // Head: date, name (one or two lines, whichever comes out bigger), time, badge.
    const m = d.head, [x0, y0, x1, y1] = m.box, w = x1 - x0, x = m.left ? x0 : (x0 + x1) / 2, side = m.left ? 'left' : 'center', k = cap2[m.font];
    const title = p.title.toUpperCase(), words = title.split(' '), date = p.date.toUpperCase(), time = p.time.toUpperCase();
    const badgeH = m.badge ? 62 : 0, dateH = date ? (y1 - y0 < 200 ? 32 : 40) : 0, room = (y1 - y0 - dateH - badgeH) * 0.94, nameH = room * (time ? 0.66 : 0.96);
    const ways = [[title], ...words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')])];
    const best = ways.map((lines) => ({ lines, fs: Math.min(170, nameH / lines.length / (k + 0.16), ...lines.map((l) => fit(l, m.font, 170, w * 0.96))) })).sort((a, b) => b.fs - a.fs)[0];
    const lineH = best.fs * (k + 0.16), timeFs = time ? fit(time, m.font, Math.min(best.fs * 0.94, (room * 0.33) / (k + 0.14)), w * 0.96) : 0, timeH = timeFs * (k + 0.16);
    let y = y0 + (y1 - y0 - dateH - lineH * best.lines.length - timeH - badgeH) / 2;
    if (date) { text(date, 'small', fit(date, 'small', dateH * 0.75, w), x, y + dateH / 2, m.ink, side); y += dateH; }
    const big = (t, size, h, ink) => {
      g.save(); g.translate(x, y + h / 2); if (m.slant) g.transform(1, 0, -0.14, 1, 0, 0);
      if (m.shadow) { g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 8; g.shadowOffsetY = 2; }
      text(t, m.font, size, 0, 0, ink, side); g.restore(); y += h;
    };
    best.lines.forEach((l) => big(l, best.fs, lineH, m.ink));
    if (time) big(time, timeFs, timeH, m.time);
    if (m.ribbon) { const [r0, r1, r2, r3] = m.ribbon; text('SLOT LIST', 'small', 34, (r0 + r2) / 2, (r1 + r3) / 2, m.badgeInk); }
    else {
      const badgeW = width('SLOT LIST', 'small', 32) + 52, bx = m.left ? x0 : x - badgeW / 2;
      g.fillStyle = m.badge; box(bx, y + 12, badgeW, 50, 8); g.fill(); text('SLOT LIST', 'small', 32, bx + badgeW / 2, y + 37, m.badgeInk);
    }

    const team = (q) => (q.team || '').toUpperCase(), no = (q) => String(q.slot).padStart(2, '0');
    if (d.cols) {
      const [r0, pitch, rh] = d.rows, [, , n0, n1, t0, t1] = d.cols[0], fs = Math.min(...all.map((q) => fit(team(q), 'name', (t1 - t0) * u * (t0 ? 0.68 : 0.4), (n1 - n0) * u * 0.94)));
      d.cols.flatMap((c, ci) => Array.from({ length: 6 }, (_, k2) => slots[ci * 6 + k2])).forEach((q, i) => {
        const [a, b, l, , top, foot] = d.cols[Math.floor(i / 6)], ry = r0 + (i % 6) * pitch;
        // The picture prints 01 to 12: any other number, or none, goes over it.
        if (!q || q.slot !== i + 1) { g.fillStyle = d.plate; const t = d.trim || 0; g.fillRect((a + t) * u, (ry + 4 + t) * u, (b - a - 2 * t) * u, (rh - 8 - 2 * t) * u); if (q) text(no(q), 'num', 40, ((a + b) / 2) * u, (ry + rh / 2) * u, d.num); }
        if (q && q.team) text(team(q), 'name', fs, l * u + 8, (ry + (top + foot) / 2) * u, d.ink, 'left');
      });
    } else {
      // Half on each side, one size for every name on every page.
      const [ax, ay, ax1, ay1] = d.area.map((v) => v * u), gap = 12, plate = d.slant ? 92 : 80, rw = (ax1 - ax - gap) / 2, half = Math.max(1, Math.ceil(slots.length / 2)), pitch = Math.min(112, (ay1 - ay) / half), h = pitch - Math.max(7, pitch * 0.13);
      const fs = Math.min(...all.map((q) => fit(team(q), 'name', h * 0.6, rw - plate - 28)));
      slots.forEach((q, i) => {
        const rx = ax + (i >= half ? rw + gap : 0), ry = ay + (i % half) * pitch, lean = d.slant ? h * 0.125 : 0;
        g.save(); box(rx, ry, rw, h, d.radius); g.fillStyle = d.row; g.fill(); g.clip();
        const tile = g.createLinearGradient(0, ry, 0, ry + h); d.tile.forEach((k2, n) => tile.addColorStop(n, k2)); g.fillStyle = tile;
        const edge = rx + (d.slant ? 82 : plate); g.beginPath(); g.moveTo(rx, ry); g.lineTo(edge + lean, ry); g.lineTo(edge - lean, ry + h); g.lineTo(rx, ry + h); g.fill();
        text(no(q), 'num', Math.min(42, h * 0.6), rx + 40, ry + h / 2, d.num);
        if (q.team) text(team(q), 'name', fs, rx + plate + 14, ry + h / 2, d.ink, 'left');
        g.restore();
      });
    }
    text('MADE WITH AIMSCOR', 'small', 22, 60, 1316, d.org[4], 'left');
    return done();
  }

  /** The posters (as many slots on each as the design holds) as JPEG blobs. p: { title, org, date, time }; slots: { slot, team }. */
  async function posters(id, p, slots) {
    const d = DESIGNS[id], most = d.most || 26;
    const [pic] = await Promise.all([picture(id), ...['name', 'num', 'small', d.head.font].map(font)]);
    const n = Math.max(1, Math.ceil(slots.length / most)), per = d.cols ? most : Math.ceil(slots.length / n); // printed rows are filled in order
    return Promise.all(Array.from({ length: n }, (_, i) => draw(d, pic, p, slots.slice(i * per, (i + 1) * per), slots)));
  }
  /** The designs, the likely game's first: Free Fire lobbies have at most 12 teams. */
  const designs = (slots) => Object.entries(DESIGNS).map(([id, d]) => ({ id, name: d.name, ff: !!d.ff })).sort((a, b) => (slots <= 12 ? b.ff - a.ff : a.ff - b.ff));
  window.AimGfx = { posters, designs };
})();
