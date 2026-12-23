// Spectator page: a helper the organiser trusts sends each match's result and lobby screenshots (?c=<code>, &m=<match>).
// That is all it does: the organiser's AimScor app reads them, and the organiser checks what is not clear.
// ?demo=1 shows the page with sample data.
(() => {
  'use strict';
  const Q = new URLSearchParams(location.search), DEMO = Q.has('demo'), CLOUD = window.AIMSCOR_CLOUD;
  const code = (Q.get('c') || '').trim().toLowerCase(), MAX = 12;
  const $ = (q, r = document) => r.querySelector(q), app = $('#app'), bar = $('#bar');
  const on = (q, f, r = document) => r.querySelectorAll(q).forEach((b) => { b.onclick = () => f(b); });
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const el = (h) => { const t = document.createElement('template'); t.innerHTML = h; return t.content; };
  const S = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  let info = null, cur = 1, message = '', sending = 0, onPhone = [];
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
  // Made smaller one at a time (each full picture takes a lot of memory on a small phone); they go up several at once.
  let shrinking = Promise.resolve();
  async function upload(m, blob, progress) {
    const body = await (shrinking = shrinking.catch(() => {}).then(() => small(blob)));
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
    while (busy < 5 && queue.length) { busy++; queue.shift()().finally(() => { busy--; pump(); }); }
  }
  async function sent(m, paths, blobs) {
    await call('score_add', { p_code: code, p_match: m, p_paths: paths });
    // Sent: said straight away. The copy on this phone is made meanwhile.
    delete redo[m];
    info.uploads.push({ match: m });
    keep(m, blobs).then(keptList).then((k) => { onPhone = k; if (m === cur && !sending) render(); });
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
  }
  /** The kept screenshots of a match go up again. */
  async function sendKept(m) {
    sending = m; message = ''; render();
    try {
      const blobs = await kept(m), up = [];
      if (!(blobs && blobs.length)) throw new Error('gone');
      up.push(...await Promise.all(blobs.map((b) => upload(m, b, () => {}))));
      await sent(m, up, blobs);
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

  const isSent = (m) => !redo[m] && info.uploads.some((u) => u.match === m);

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
    const done = isSent(cur), l = picked[cur] || [], n = Math.min(50, Math.max(6, cur, ...info.uploads.map((u) => u.match + 1))), nums = Array.from({ length: n }, (_, i) => i + 1);
    const x0 = $('.ms')?.scrollLeft || 0;
    let h = `<h1>${esc(info.title)}</h1><nav class="ms" aria-label="Matches">${nums.map((m) => `<button data-m="${m}" class="${isSent(m) ? 'saved' : ''} ${m === cur ? 'on' : ''}" aria-label="Match ${m}${isSent(m) ? ', sent' : ''}" ${m === cur ? 'aria-current="true"' : ''}>${m}</button>`).join('')}</nav>`;
    if (message) h += `<p class="msg" role="alert">${esc(message)}</p>`;
    if (!done) h += `<h2>Match ${cur}</h2><p id="sub" role="status">${upText(l)}</p>${l.length ? '<div class="thumbs" id="th"></div>' : `<button class="add" id="add">${S('M12 5v14M5 12h14')}Add screenshots</button>`}${redo[cur] ? '<button class="link" id="back">Back</button>' : ''}`;
    else if (sending === cur) h += mid('<div class="big spin"></div>', 'Sending', 'Keep this page open.');
    else {
      h += mid(`<div class="big">${S('M5 12.5l4.5 4.5L19 7.5')}</div>`, `Match ${cur} sent`, 'Nothing more to do.');
      h += `<div class="extra"><button class="link" id="redo">Send other screenshots</button>${onPhone.includes(cur) ? '<button class="link" id="again">Send the same ones again</button><button class="link" id="del">Delete them from this phone</button>' : ''}</div>`;
    }
    app.replaceChildren(el(h));
    thumbs();
    $('.ms').scrollLeft = x0;
    $('.ms .on').scrollIntoView({ block: 'nearest', inline: 'nearest' });
    on('[data-m]', (b) => go(Number(b.dataset.m)));
    on('#add', choose);
    on('#back', () => { delete redo[cur]; render(); });
    on('#redo', () => { redo[cur] = true; message = ''; render(); });
    on('#again', () => void sendKept(cur));
    on('#del', (b) => { if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again to delete them'; return; } forget(cur).then(keptList).then((k) => { onPhone = k; render(); }); });

    if (sending) return button('Sending…', null, true);
    if (!done) return button('Send', () => void send(), !l.length);
    const next = nums.find((m) => m > cur && !isSent(m)) || nums.find((m) => !isSent(m));
    if (next) button(`Next: match ${next}`, () => go(next));
    else button('');
  }

  let D;
  function demo(fn, args) {
    D ??= { id: 'demo', title: '1-3PM Scrims', active: true, uploads: [{ match: 1 }] };
    if (fn === 'score_add') D.uploads.push({ match: args.p_match });
    return new Promise((done) => setTimeout(() => done(JSON.parse(JSON.stringify(D))), 200));
  }

  const stop = (t) => { button(''); app.innerHTML = mid('', esc(t), ''); };
  (async () => {
    if (!code) return stop('Open the spectator link the organiser sent you.');
    try {
      const j = await call('score_public', { p_code: code });
      if (!j) throw new Error('not_found');
      info = { ...j, uploads: j.uploads || [] };
      onPhone = await keptList();
    } catch (e) { return stop(says(e)); }
    const last = Math.max(0, ...info.uploads.map((x) => x.match)), m = Math.trunc(Number(Q.get('m')));
    cur = m >= 1 && m <= 50 ? m : Math.min(50, last + 1);
    render();
  })();
})();
