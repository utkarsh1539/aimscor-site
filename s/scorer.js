// Spectator page: a helper the organiser trusts sends each match's result and lobby screenshots (?c=<code>, &m=<match>).
// The organiser's AimScor app reads them and saves the match. What the app was not sure about is asked here (the app
// shares its reading: src/logic/spectator-fix.ts). ?demo=1 shows the page with sample data.
(() => {
  'use strict';
  const Q = new URLSearchParams(location.search), DEMO = Q.has('demo'), CLOUD = window.AIMSCOR_CLOUD;
  const code = (Q.get('c') || '').trim().toLowerCase(), MAX = 12;
  const $ = (q, r = document) => r.querySelector(q), app = $('#app'), bar = $('#bar');
  const on = (q, f, r = document) => r.querySelectorAll(q).forEach((b) => { b.onclick = () => f(b); });
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const el = (h) => { const t = document.createElement('template'); t.innerHTML = h; return t.content; };
  const S = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  let info = null, cur = 1, message = '', sending = 0, pushOn = false, onPhone = [];
  const picked = {}; // match -> [{ blob, url, up: 0..100, path, bad }]: they go up while the spectator is still picking
  const redo = {}; // match -> true: sending other screenshots for a match that was sent before

  function says(e) {
    const m = String((e && e.message) || e || '');
    return ({ not_found: 'This link is not right. Ask the organiser to send it again.', closed: 'The organiser turned this link off.', shots: 'A screenshot did not go up. Tap Send again.', match: 'Pick the match number.', too_many: 'Too many uploads. Wait a little and try again.', offline: 'No internet. Check your connection and try again.', late: 'The organiser already has this match.', gone: 'The screenshots are no longer on this phone. Add them again.' })[m] || 'Something went wrong. Try again.';
  }
  async function call(fn, args) {
    if (DEMO) return demo(fn, args);
    if (!CLOUD) throw new Error('not_found');
    let r;
    try {
      r = await fetch(`${CLOUD.url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: CLOUD.key, Authorization: `Bearer ${CLOUD.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    } catch { throw new Error('offline'); }
    const t = await r.text(), j = t ? JSON.parse(t) : null;
    if (!r.ok) throw new Error((j && j.message) || 'error');
    return j;
  }

  // ---------------------------------------------------------- sending
  // Screenshots go up at 1600 px on the long side: exactly what the app's reader reads at, so no digit is lost.
  const small = (blob) => new Promise((done, fail) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      c.toBlob((b) => (b ? done(b) : fail(new Error('shots'))), 'image/jpeg', 0.9);
    };
    img.onerror = () => { URL.revokeObjectURL(img.src); fail(new Error('shots')); };
    img.src = URL.createObjectURL(blob);
  });
  async function upload(m, blob, progress) {
    const body = await small(blob);
    const path = `${info.id}/m${m}-${crypto.randomUUID ? crypto.randomUUID() : Date.now() + Math.random().toString(36).slice(2)}.jpg`;
    if (DEMO) { await new Promise((r) => setTimeout(r, 400)); return path; }
    return new Promise((done, fail) => {
      const x = new XMLHttpRequest(); // fetch does not tell how much went up
      x.open('POST', `${CLOUD.url}/storage/v1/object/scorer-shots/${path}`);
      for (const [k, v] of Object.entries({ apikey: CLOUD.key, Authorization: `Bearer ${CLOUD.key}`, 'Content-Type': 'image/jpeg' })) x.setRequestHeader(k, v);
      x.upload.onprogress = (e) => { if (e.lengthComputable) progress(Math.min(95, (e.loaded / e.total) * 100)); };
      x.onload = () => (x.status < 300 ? done(path) : fail(new Error('shots')));
      x.onerror = () => fail(new Error('offline'));
      x.send(body);
    });
  }
  // Two at a time: more would use too much memory on a small phone.
  let busy = 0;
  const queue = [];
  function start(m, f) {
    f.bad = null; f.up = 0;
    f.job = new Promise((done) => queue.push(async () => {
      if (!f.off) try { f.path = await upload(m, f.blob, (n) => { f.up = n; const i = f.node && $('i', f.node); if (i) i.style.width = `${n}%`; }); f.up = 100; } catch (e) { f.bad = e; }
      done();
      if (m === cur) thumbs();
    }));
    pump();
  }
  function pump() {
    while (busy < 2 && queue.length) { busy++; queue.shift()().finally(() => { busy--; pump(); }); }
  }
  async function sent(m, paths, blobs) {
    await call('score_add', { p_code: code, p_match: m, p_paths: paths });
    await keep(m, blobs);
    delete redo[m]; delete fixing[m];
    info = await call('score_public', { p_code: code });
    onPhone = await keptList();
  }
  async function send() {
    const m = cur, list = picked[m];
    sending = m; message = ''; render();
    try {
      list.filter((f) => f.bad).forEach((f) => start(m, f));
      await Promise.all(list.map((f) => f.job));
      const bad = list.find((f) => f.bad);
      if (bad) throw bad.bad;
      await sent(m, list.map((f) => f.path), list.map((f) => f.blob));
      list.forEach((f) => URL.revokeObjectURL(f.url));
      delete picked[m];
    } catch (e) { message = says(e); }
    sending = 0; render();
    if (!message) offerPush();
  }
  /** The kept screenshots of a match go up again; extra = the page that was missing (what is up already is not sent twice). */
  async function sendKept(m, paths, extra) {
    sending = m; message = ''; render();
    try {
      const blobs = await kept(m);
      if (!paths && !(blobs && blobs.length)) throw new Error('gone');
      const now = extra || blobs, up = [];
      for (const b of now) up.push(await upload(m, b, () => {}));
      await sent(m, [...(paths || []), ...up], extra ? [...(blobs || []), ...extra] : blobs);
    } catch (e) { message = says(e); }
    sending = 0; render();
  }

  // ---------------------------------------------------------- kept on this phone (not on the website)
  // Every sent match's screenshots stay in this browser: to check a match, to send it again, or to delete it.
  const db = () => new Promise((done, fail) => {
    if (!window.indexedDB) return fail(new Error('no storage'));
    const r = indexedDB.open('aimscor-scorer', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('shots');
    r.onsuccess = () => done(r.result);
    r.onerror = () => fail(r.error);
  });
  const store = async (mode, fn) => {
    const d = await db();
    return new Promise((done, fail) => {
      const tx = d.transaction('shots', mode), req = fn(tx.objectStore('shots'));
      tx.oncomplete = () => done(req && req.result);
      tx.onerror = () => fail(tx.error);
    });
  };
  const inTab = {}; // a private window keeps nothing: the match can still be checked while the page is open
  const keyOf = (m) => `${code}:${m}`;
  const keep = (m, blobs) => { inTab[m] = blobs; return store('readwrite', (s) => s.put(blobs, keyOf(m))).catch(() => {}); };
  const kept = async (m) => inTab[m] || store('readonly', (s) => s.get(keyOf(m))).catch(() => null);
  const forget = (m) => { delete inTab[m]; return store('readwrite', (s) => s.delete(keyOf(m))).catch(() => {}); };
  const keptList = () => store('readonly', (s) => s.getAllKeys()).catch(() => []).then((ks) => [...new Set([...Object.keys(inTab).map(Number), ...(ks || []).filter((k) => String(k).startsWith(`${code}:`)).map((k) => Number(String(k).split(':')[1]))])]);

  // ---------------------------------------------------------- what became of each match
  // Written by the organiser's phone (supabase/migrations/20261222000000_alerts.sql). The last send of a match counts.
  const latest = () => Object.fromEntries((info.uploads || []).map((u) => [u.match, u]));
  function stateOf(m) {
    const u = latest()[m];
    if (!u || redo[m]) return 'new';
    if (u.used || u.status === 'saved' || u.why === 'already_saved') return 'done';
    if (u.left) return 'left';
    if (u.status === 'failed') return 'failed';
    if (u.status === 'check') return u.fix ? 'fix' : 'left';
    return u.status === 'reading' ? 'reading' : 'waiting';
  }
  const SAY = { done: 'done', failed: 'needs other screenshots', fix: 'needs a check', left: 'with the organiser', reading: 'being read', waiting: 'sent' };

  // ---------------------------------------------------------- checking a match
  const fixing = {}; // match -> { id, paths, r (the reading), pics (addresses of the kept screenshots), slots, kills, names, away }
  async function loadFix(m) {
    if (fixing[m]) return;
    const f = (fixing[m] = { slots: {}, kills: {}, names: {}, away: null });
    try {
      const [j, blobs] = await Promise.all([call('score_reading', { p_code: code, p_match: m }), kept(m)]);
      if (!j || j.reading.v !== 1) throw new Error('late');
      // The pictures are only on the phone that sent them, in the order they were sent.
      const pics = blobs && blobs.length === j.paths.length ? blobs.map((b) => URL.createObjectURL(b)) : null;
      Object.assign(f, { id: j.id, paths: j.paths, r: j.reading, pics });
    } catch (e) { delete fixing[m]; if (m === cur) { message = says(e); if (e.message === 'late') await refresh(); } }
    if (m === cur) render();
  }
  const F = () => fixing[cur];
  const slotOf = (i) => { const f = F(), a = f.r.rows[i]; return a.ask.team ? f.slots[i] ?? null : a.slot; };
  const nameOf = (n) => F().names[n] || (F().r.teams.find((t) => t.slot === n) || {}).name || '';
  const killsOf = (i) => F().kills[i] || F().r.rows[i].players.map((p) => (F().r.rows[i].ask.kills && (p.killsUnsure || p.killsUnread) ? null : p.kills));
  const needs = (i) => { const f = F(), a = f.r.rows[i].ask, n = slotOf(i); return n === null ? 'team' : !nameOf(n) ? 'name' : a.kills && !f.kills[i] ? 'kills' : ''; };
  const taken = () => F().r.rows.map((_, i) => slotOf(i));
  /** Teams of the list with no result, and whether a whole page seems to be missing (more teams than open results). */
  const noResult = () => F().r.missing.map((m) => m.slot).filter((n) => !taken().includes(n));
  const noLobby = () => !F().r.cards.length && F().r.rows.some((r) => r.ask.team);
  const pageMissing = () => { const f = F(); return noLobby() || f.r.gaps.length > 0 || (!f.away && noResult().length > f.r.rows.filter((_, i) => slotOf(i) === null).length); };

  const view = (s) => (s && s.pic !== null && F().pics ? F().pics[s.pic] : null);
  /** A team's panel, cut out of its screenshot. */
  function cut(s, label) {
    const url = view(s);
    if (!url) return '';
    const [x0, y0, x1, y1] = s.box.map(Number), w = Math.max(0.01, x1 - x0), h = Math.max(0.01, y1 - y0);
    return `style="aspect-ratio:${(w * s.aspect) / h}"><img alt="${esc(label)}" src="${url}" style="width:${100 / w}%;height:${100 / h}%;left:${(-x0 / w) * 100}%;top:${(-y0 / h) * 100}%"`;
  }
  const cardOf = (n) => F().r.cards.find((c) => c.slot === n);
  const lobbyPic = (n, tag = 'button') => { const c = cardOf(n), p = c && cut(c, `Lobby, slot ${n}`); return p ? `<${tag} class="im" ${tag === 'button' ? `data-l="${n}" ` : ''}${p}></${tag}>` : `<div class="none">${c ? `Slot ${n}. The organiser has this lobby picture` : `Slot ${n} is not in the lobby pictures`}</div>`; };
  const resultPic = (i, tag = 'button') => { const p = cut(F().r.rows[i].shot, `Result, place ${F().r.rows[i].place}`); return p ? `<${tag} class="im" ${tag === 'button' ? `data-r="${i}" ` : ''}${p}></${tag}>` : '<div class="none">No picture</div>'; };

  function checkScreen() {
    const f = F(), rows = f.r.rows, open = rows.filter((_, i) => needs(i)).length;
    // A team without a result is red only while a result without a team may be theirs.
    const waiting = rows.some((_, i) => slotOf(i) === null), list = [
      ...rows.map((r, i) => ({ i, n: slotOf(i), need: needs(i), place: r.place })),
      ...noResult().map((n) => ({ i: null, n, need: waiting ? 'result' : '', place: 999 })),
    ].sort((a, b) => !!b.need - !!a.need || a.place - b.place);
    const total = (i) => killsOf(i).reduce((a, b) => a + b, 0);
    return `<h2 class="c">Check match ${cur}</h2><p>${open ? `<b class="rd">${open} to fix</b>, ${rows.length - open} team${rows.length - open === 1 ? ' is' : 's are'} fine` : 'All fixed. Look once more, then save.'}</p>
      <div class="hd"><span>Lobby</span><span>Result</span></div>${list.map(({ i, n, need, place }) => `<section class="pr ${need ? 'bad' : ''}"><div class="duo">${n === null ? '<div class="none">Not found in lobby</div>' : lobbyPic(n)}${i === null ? `<div class="none">${need ? 'Not in results' : 'Did not play'}</div>` : resultPic(i)}</div>
      <div class="tl"><div><strong>${n === null ? 'Which team?' : esc(nameOf(n) || 'No team name')}</strong><small>${i === null ? `Slot ${n}` : need === 'team' ? `Place ${place}, team not found` : need === 'name' ? `Slot ${n}, place ${place}` : need === 'kills' ? `Place ${place}, check kills` : `Slot ${n}, place ${place}, ${total(i)} kill${total(i) === 1 ? '' : 's'}`}</small></div>${i === null ? '' : `<button class="ed" data-e="${i}">${{ team: 'Choose', name: 'Add name', kills: 'Fix' }[need] || 'Edit'}</button>`}</div></section>`).join('')}
      <button class="link" id="skip">Not sure, leave it to the organiser</button>`;
  }
  function pageScreen() {
    const gaps = F().r.gaps, list = noResult();
    return `<h2>${noLobby() ? 'The lobby is missing' : 'A page is missing'}</h2><p>${noLobby() ? 'Without the lobby screenshots the teams cannot be found.' : gaps.length ? `There is no result for place ${gaps.join(', ')}.` : `${list.length === 1 ? 'This team is' : 'These teams are'} not in your results.`}</p>
      ${noLobby() || !list.length ? '' : `<ul>${list.map((n) => `<li><b>${n}</b>${esc(nameOf(n))}</li>`).join('')}</ul>`}
      ${gaps.length || noLobby() ? '' : '<button class="link" id="none">They did not play</button>'}<button class="link" id="skip">Leave it to the organiser</button>`;
  }
  const act = (i) => ({ team: link, name: naming }[needs(i)] || edit)(i);
  async function saveFix(fixes) {
    const m = cur, f = fixing[m];
    sending = m; message = ''; render();
    try {
      await call('score_fix', { p_code: code, p_upload: f.id, p_fixes: fixes });
      (f.pics || []).forEach((u) => URL.revokeObjectURL(u));
      delete fixing[m];
    } catch (e) { message = says(e); if (e.message === 'late') delete fixing[m]; }
    await refresh();
    sending = 0; render();
  }

  // ---------------------------------------------------------- sheets
  function open(h, cls) {
    const d = document.createElement('dialog');
    if (cls) d.className = cls;
    d.append(el(h));
    d.onclose = () => d.remove();
    d.onclick = (e) => { if (e.target === d && cls) d.close(); };
    document.body.append(d);
    on('.x', () => d.close(), d);
    d.showModal();
    return d;
  }
  const X = '<button class="x" aria-label="Close">✕</button>';
  function link(i) {
    let pick = null;
    const f = F(), used = taken(), free = [...new Set([...noResult(), ...f.r.cards.map((c) => c.slot), ...f.r.teams.map((t) => t.slot)])].filter((n) => !used.some((x, j) => x === n && j !== i)).sort((a, b) => !!cardOf(b) - !!cardOf(a) || a - b);
    const d = open(`${X}<h2>Which team is this?</h2><p>Find the same players in the lobby.</p><p class="lab">Result, place ${f.r.rows[i].place}</p>${resultPic(i, 'div')}<p class="lab">Lobby, teams with no result</p>
      <div class="lob">${free.map((n) => `<div class="lc"><button data-p="${n}" aria-pressed="false">${view(cardOf(n)) ? lobbyPic(n, 'div') : ''}<strong>${n}. ${esc(nameOf(n) || 'No team name')}</strong></button></div>`).join('')}</div><button class="btn" id="ok" disabled>This team</button>`, 'sh');
    on('[data-p]', (b) => { pick = Number(b.dataset.p); d.querySelectorAll('[data-p]').forEach((x) => { x.setAttribute('aria-pressed', x === b); x.parentNode.classList.toggle('on', x === b); }); $('#ok', d).disabled = false; }, d);
    on('#ok', () => { f.slots[i] = pick; d.close(); render(); }, d);
  }
  function naming(i) {
    const f = F(), n = slotOf(i);
    const d = open(`${X}<h2>Name this team</h2><p>Slot ${n} has no name in the team list.</p><div class="two"><div><p class="lab">Lobby</p>${lobbyPic(n, 'div')}</div><div><p class="lab">Result, place ${f.r.rows[i].place}</p>${resultPic(i, 'div')}</div></div>
      <label class="lab" for="tn">Team name</label><input class="in" id="tn" maxlength="30" autocomplete="off"><button class="btn" id="ok" disabled>Add name</button>`, 'sh'), t = $('#tn', d);
    t.oninput = () => { $('#ok', d).disabled = !t.value.trim(); };
    on('#ok', () => { f.names[n] = t.value.trim(); d.close(); render(); }, d);
  }
  function edit(i) {
    const f = F(), r = f.r.rows[i], ks = killsOf(i), who = r.players.map((p, j) => (p.unread || !p.name ? `Player ${j + 1}` : p.name));
    const d = open(`${X}<h2>${esc(nameOf(slotOf(i)))}</h2><p>Place ${r.place}. Check the kills.</p><p class="lab">Result</p>${resultPic(i, 'div')}
      ${who.map((t, j) => `<div class="pk"><span>${esc(t)}</span><button data-d="${j}" aria-label="One kill less for ${esc(t)}">−</button><input id="k${j}" inputmode="numeric" maxlength="2" aria-label="Kills of ${esc(t)}" placeholder="?" value="${ks[j] ?? ''}"><button data-u="${j}" aria-label="One kill more for ${esc(t)}">+</button></div>`).join('')}
      ${r.ask.team ? '<button class="link" id="other">Choose another team</button>' : ''}${f.names[slotOf(i)] ? '<button class="link" id="ren">Change the name</button>' : ''}<button class="btn" id="ok">Done</button>`, 'sh');
    const all = [...d.querySelectorAll('.pk input')];
    const upd = () => { all.forEach((x) => { x.value = x.value.replace(/\D/g, ''); x.classList.toggle('un', !x.value); }); $('#ok', d).disabled = all.some((x) => !x.value); };
    d.oninput = upd;
    on('[data-d],[data-u]', (b) => { const x = all[b.dataset.d ?? b.dataset.u]; x.value = Math.max(0, Math.min(99, x.value === '' ? 0 : Number(x.value) + (b.dataset.u ? 1 : -1))); upd(); }, d);
    upd();
    on('#other', () => { d.close(); link(i); }, d);
    on('#ren', () => { d.close(); naming(i); }, d);
    on('#ok', () => { const now = all.map((x) => Number(x.value)); if (r.ask.kills || now.some((k, j) => k !== r.players[j].kills)) f.kills[i] = now; else delete f.kills[i]; d.close(); render(); }, d);
  }
  /** The whole screenshot, with the team marked. */
  function full(s, title) {
    const url = view(s);
    if (!url) return;
    const [x0, y0, x1, y1] = s.box, d = open(`<header>${title}<button class="x" aria-label="Close">✕</button></header><div class="fs"><span><img alt="Full screenshot" src="${url}"><i style="left:${x0 * 100}%;top:${y0 * 100}%;width:${(x1 - x0) * 100}%;height:${(y1 - y0) * 100}%"></i></span></div>`), w = $('.fs', d), img = $('img', d);
    const mid = () => { w.scrollLeft = Math.min(((x0 + x1) / 2) * img.clientWidth - w.clientWidth / 2, x0 * img.clientWidth - 8); };
    if (img.complete) mid(); else img.onload = mid;
  }

  // ---------------------------------------------------------- the page
  function button(text, f, off) {
    $('#barbox').hidden = !text;
    bar.innerHTML = text ? `<button class="btn" id="go" ${off ? 'disabled' : ''}>${text}</button>` : '';
    if (text) $('#go').onclick = f;
  }
  function go(m) { cur = m; message = ''; render(); scrollTo(0, 0); }
  const upText = (l) => { const left = l.filter((f) => f.up < 100).length; return !l.length ? 'All result pages and the lobby' : left ? `${l.length - left} of ${l.length} uploaded` : 'All uploaded'; };
  function thumbs() {
    const box = $('#th'), l = picked[cur] || [];
    if (!box) return;
    $('#sub').textContent = upText(l);
    box.replaceChildren(...l.map((f, i) => {
      f.node = document.createElement('div');
      f.node.className = `th${f.up >= 100 ? ' up' : ''}`;
      f.node.append(el(`<img alt="Screenshot ${i + 1}" src="${f.url}">${f.up < 100 && !f.bad ? `<i style="width:${f.up}%"></i>` : ''}${sending ? '' : `<button data-x="${i}" aria-label="Remove screenshot ${i + 1}"><span>✕</span></button>`}${f.bad && !sending ? `<button class="again" data-t="${i}">Try again</button>` : ''}`));
      return f.node;
    }));
    if (l.length < MAX && !sending) box.append(el('<button class="more" id="add" aria-label="Add more screenshots">+</button>'));
    on('#add', choose);
    on('[data-x]', (b) => { const [f] = l.splice(Number(b.dataset.x), 1); f.off = true; URL.revokeObjectURL(f.url); render(); });
    on('[data-t]', (b) => { start(cur, l[b.dataset.t]); thumbs(); });
  }
  const pictures = (many, f) => { const i = document.createElement('input'); i.type = 'file'; i.id = 'pick'; i.accept = 'image/*'; i.multiple = many; i.hidden = true; i.onchange = () => { const l = [...i.files]; i.remove(); if (l.length) f(l); }; $('#pick')?.remove(); document.body.append(i); i.click(); };
  function choose() {
    const m = cur;
    pictures(true, (files) => {
      const l = (picked[m] ??= []);
      for (const blob of files.slice(0, MAX - l.length)) { const f = { blob, url: URL.createObjectURL(blob), up: 0 }; l.push(f); start(m, f); }
      message = files.length && l.length === MAX ? `At most ${MAX} screenshots for one match.` : '';
      render();
    });
  }
  const mid = (icon, title, text) => `<div class="mid" role="status">${icon}<h2${icon ? '' : ' style="margin-top:80px"'}>${title}</h2><p>${text}</p></div>`;
  function render() {
    if (!info.active) { button(''); app.innerHTML = mid('', 'This link is turned off', 'Ask the organiser to turn it on.'); return; }
    const st = stateOf(cur), u = latest()[cur], l = picked[cur] || [], n = Math.min(50, Math.max(6, cur, ...Object.keys(latest()).map((m) => Number(m) + 1))), nums = Array.from({ length: n }, (_, i) => i + 1);
    if (st === 'fix' && !fixing[cur]) void loadFix(cur);
    const f = fixing[cur], ready = st === 'fix' && f && f.r, x0 = $('.ms')?.scrollLeft || 0;
    let h = `<h1>${esc(info.title)}</h1><nav class="ms" aria-label="Matches">${nums.map((m) => { const s = stateOf(m), warn = s === 'fix' || s === 'failed'; return `<button data-m="${m}" class="${s === 'done' ? 'saved' : warn ? 'ask' : ''} ${m === cur ? 'on' : ''}" aria-label="Match ${m}${SAY[s] ? `, ${SAY[s]}` : ''}" ${m === cur ? 'aria-current="true"' : ''}>${m}${m !== cur && warn ? '<i></i>' : ''}</button>`; }).join('')}</nav>`;
    if (message) h += `<p class="msg" role="alert">${esc(message)}</p>`;
    const spin = '<div class="big spin"></div>';
    if (sending && sending === cur && st !== 'new') h += mid(spin, 'Sending', 'Keep this page open.');
    else if (st === 'new') h += `<h2>Match ${cur}</h2><p id="sub" role="status">${upText(l)}</p>${l.length ? '<div class="thumbs" id="th"></div>' : `<button class="add" id="add">${S('M12 5v14M5 12h14')}Add screenshots</button>`}${redo[cur] ? '<button class="link" id="back">Back</button>' : ''}`;
    else if (st === 'waiting') h += mid(spin, `Match ${cur} sent`, 'Waiting for the organiser’s phone.');
    else if (st === 'reading') h += mid(spin, `Match ${cur} sent`, 'Being read now.');
    else if (st === 'done') h += mid(`<div class="big">${S('M5 12.5l4.5 4.5L19 7.5')}</div>`, `Match ${cur} ${u.status === 'saved' || u.why === 'already_saved' ? 'saved' : 'is with the organiser'}`, '');
    else if (st === 'left') h += mid('', `Match ${cur} is with the organiser`, u.why === 'missing_teams' && !u.left ? 'They will check it: some teams are missing. If you left out a page, send all pages again.' : 'They will check it. Nothing more to do.');
    else if (st === 'failed') h += `<h2>${u.why === 'other_game' ? 'Wrong screenshots' : 'No result screen found'}</h2><p>${u.why === 'other_game' ? 'These are from another game. Send the right ones.' : 'Send all result pages and the lobby again.'}</p>`;
    else if (!ready) h += mid(spin, `Check match ${cur}`, 'Loading.');
    else h += !f.pics ? `<h2>Match ${cur} needs a check</h2><p>Open this link on the phone that sent the screenshots: the pictures are only there.</p><button class="link" id="skip">Leave it to the organiser</button>` : pageMissing() ? pageScreen() : checkScreen();
    if (!sending && u && st !== 'new' && !(ready && f.pics)) {
      h += `<div class="extra"><button class="link" id="redo">Send other screenshots</button>${onPhone.includes(cur) ? '<button class="link" id="again">Send the same ones again</button><button class="link" id="del">Delete them from this phone</button>' : ''}${!DEMO && PUSH.supported() && !pushOn ? '<button class="link" id="tell">Tell me if something is wrong</button>' : ''}</div>`;
    }
    app.replaceChildren(el(h));
    thumbs();
    const ms = $('.ms');
    ms.scrollLeft = x0;
    if (ms.dataset) $('.ms .on').scrollIntoView({ block: 'nearest', inline: 'nearest' });
    on('[data-m]', (b) => go(Number(b.dataset.m)));
    on('#add', choose);
    on('#back', () => { delete redo[cur]; render(); });
    on('#redo', () => { redo[cur] = true; message = ''; render(); });
    on('#again', () => void sendKept(cur));
    on('#del', (b) => { if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again to delete them'; return; } forget(cur).then(keptList).then((k) => { onPhone = k; render(); }); });
    on('#tell', (b) => { b.disabled = true; PUSH.turnOn(savePush).then(() => { pushOn = true; message = ''; render(); }, (e) => { message = e.message; render(); }); });
    on('#skip', () => void saveFix({ left: true }));
    on('#none', () => { f.away = true; render(); });
    on('[data-l]', (b) => full(cardOf(Number(b.dataset.l)), 'Lobby'));
    on('[data-r]', (b) => full(f.r.rows[b.dataset.r].shot, 'Result'));
    on('[data-e]', (b) => act(Number(b.dataset.e)));

    if (sending) return button('Sending…', null, true);
    if (st === 'new') return button('Send', () => void send(), !l.length);
    if (st === 'failed') return button('Add screenshots', () => { redo[cur] = true; render(); });
    if (ready && f.pics) {
      if (pageMissing()) return button(noLobby() ? 'Add the lobby' : 'Add the missing page', () => { const m = cur; pictures(true, (files) => { if (f.paths.length + files.length > MAX) { message = `At most ${MAX} screenshots for one match.`; return render(); } void sendKept(m, f.paths, files); }); });
      const todo = f.r.rows.map((_, i) => i).filter(needs);
      return button(todo.length ? `Fix next (${todo.length} left)` : `Save match ${cur}`, () => (todo.length ? act(todo[0]) : void saveFix({ slots: f.slots, kills: f.kills, names: f.names, away: noResult() })));
    }
    const other = nums.find((m) => m !== cur && ['fix', 'failed'].includes(stateOf(m))), next = nums.find((m) => stateOf(m) === 'new' && m !== cur);
    if (other) button(`Check match ${other}`, () => go(other));
    else if (next) button(`Next: match ${next}`, () => go(next));
    else button('');
  }

  async function refresh() {
    const j = await call('score_public', { p_code: code }).catch(() => null);
    if (!j || JSON.stringify(j) === JSON.stringify(info)) return false;
    info = j;
    return true;
  }
  // Every 4 seconds while a match waits or is being read, every 12 while the organiser checks one.
  let tick = 0;
  setInterval(async () => {
    tick++;
    if (document.hidden || !info || !info.active || sending) return;
    const all = Object.keys(latest()).map((m) => stateOf(Number(m)));
    if (!(all.some((s) => s === 'waiting' || s === 'reading') || (tick % 3 === 0 && all.some((s) => s === 'left' || s === 'fix')))) return;
    const was = stateOf(cur);
    if (!(await refresh()) || sending) return;
    for (const m of Object.keys(fixing)) if (stateOf(Number(m)) !== 'fix') delete fixing[m];
    if (stateOf(cur) !== was) $('dialog')?.close();
    else if ($('dialog')) return;
    render();
  }, 4000);

  const PUSH = window.aimscorPush || { supported: () => false }; // an old saved copy of the page has no push.js
  const savePush = (s) => call('score_push_save', { p_code: code, p_endpoint: s.endpoint, p_p256dh: s.p256dh, p_auth: s.auth });
  // After the first match is sent: the pop-up that offers notifications, once per link on this phone.
  function offerPush() {
    if (DEMO || !PUSH.supported()) return;
    const yes = () => { pushOn = true; if (!$('dialog')) render(); };
    if (Notification.permission === 'granted') return void PUSH.turnOn(savePush).then(yes, () => {});
    const k = `aimscor-scorer-asked:${code}`;
    let asked = true;
    try { asked = !!localStorage.getItem(k); localStorage.setItem(k, '1'); } catch { /* private window: the link on the page stays */ }
    if (asked || Notification.permission !== 'default') return;
    PUSH.offer('Get told if something is wrong?', 'Your phone shows a notification when a match needs a quick check from you, also when this page is closed.', savePush).then((ok) => { if (ok) yes(); });
  }

  let D;
  function demo(fn, args) {
    D ??= { id: 'demo', title: '1-3PM Scrims', active: true, uploads: [{ match: 1, count: 3, status: 'saved', used: true }] };
    if (fn === 'score_add') D.uploads.push({ match: args.p_match, count: args.p_paths.length, status: 'saved', used: true });
    return new Promise((done) => setTimeout(() => done(JSON.parse(JSON.stringify(D))), 200));
  }

  const stop = (t) => { button(''); app.innerHTML = mid('', esc(t), ''); };
  (async () => {
    if (!code) return stop('Open the spectator link the organiser sent you.');
    try {
      const j = await call('score_public', { p_code: code });
      if (!j) throw new Error('not_found');
      info = j;
      onPhone = await keptList();
    } catch (e) { return stop(says(e)); }
    const last = Math.max(0, ...info.uploads.map((x) => x.match)), m = Math.trunc(Number(Q.get('m')));
    cur = m >= 1 && m <= 50 ? m : Math.min(50, last + 1); // a tapped notification opens its match
    render();
    if (last && !DEMO && PUSH.supported() && Notification.permission === 'granted') offerPush();
  })();
})();
