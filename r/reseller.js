// Slot reseller page (?c=<code>): the slot list, and a box to paste team names into the free slots. The database
// (supabase/migrations/20270101100000_reseller_names.sql) decides who gets a slot, whether the organiser approves first,
// and whether this link shows the slot list (slots and free null = it does not).
(() => {
  'use strict';
  const CLOUD = window.AIMSCOR_CLOUD, code = (new URLSearchParams(location.search).get('c') || '').trim().toLowerCase();
  const app = document.querySelector('#app'), $ = (q) => app.querySelector(q);
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const two = (n) => String(n).padStart(2, '0'), count = (n) => `${n} ${n === 1 ? 'team' : 'teams'}`;
  let page = null, cur = 0, result = null, busy = false, error = '', text = '';
  // Who this is: a name for the organiser, and a random id that shows this phone its own teams and nobody else's.
  const keep = (k, v) => { try { localStorage.setItem(k, v); } catch { /* only for this visit */ } }, kept = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  let org = kept('reseller-name'), me = kept('reseller-key');
  if (!me) { me = '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16)); keep('reseller-key', me); }

  const SAYS = {
    not_found: 'This link does not work any more. Ask the organiser to send it again.', closed: 'Registration is closed, so no team was added. Ask the organiser.',
    too_many: 'Add at most 100 teams at a time.', org: 'Type your org or reseller name first.', many_waiting: 'Too many teams are waiting already. Ask the organiser to approve them first.', offline: 'No internet. Check your connection and try again.',
  };
  const says = (e) => SAYS[e.message] || 'Something went wrong. Try again.';
  async function call(fn, args) {
    if (!CLOUD) throw new Error('not_found');
    let r;
    try {
      r = await fetch(`${CLOUD.url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: CLOUD.key, Authorization: `Bearer ${CLOUD.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    } catch { throw new Error('offline'); }
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error((j && j.message) || 'error');
    return j;
  }

  // One team per line; list numbers go ("1.", "5)", "Slot 3 -"). The same rules as parseTeamList in src/logic/teams.ts.
  function names(list) {
    const lines = list.split(/\r?\n/), bare = /^\s*\d{1,3}\s+/, numbered = lines.filter((l) => bare.test(l)).length >= 2;
    return lines.map((l) => {
      const n = l.replace(/^\s*(slot\s*#?\s*\d{1,3}\s*[.):\-–]?\s+|#\d{1,3}\s*[.):\-–]?\s+|\d{1,3}\s*[.):\-–]\s+)/i, '');
      return (numbered ? n.replace(bare, '') : n).replace(/\s+/g, ' ').trim();
    }).filter((l) => /[\p{L}\p{N}]/u.test(l));
  }

  // The slot list as a poster (gfx.js): made again whenever the list, the lobby or the design changes.
  let design = '', files = [], urls = [], turn = 0;
  try { design = localStorage.getItem('gfx') || ''; } catch { /* no storage: the first design */ }
  // The event name, org name, date and time on the poster: the organiser's, until the reseller types their own. That
  // changes only the picture, stays on this phone, and never reaches the organiser. Date and time belong to one lobby.
  let typed = {};
  try { typed = JSON.parse(kept(`gfx-text-${code}`)) || {}; } catch { /* nothing typed yet */ }
  const slotOf = (k) => (k === 'date' || k === 'time' ? k + page.sessions[cur].n : k);
  function given() {
    const s = page.sessions[cur], at = s.at && new Date(s.at), day = (o) => (at ? at.toLocaleString('en-IN', o) : '');
    return { title: page.title, org: page.org || '', date: day({ weekday: 'short', day: 'numeric', month: 'short' }).replace(',', ' ·'), time: page.sessions.length > 1 ? s.name : day({ hour: 'numeric', minute: '2-digit' }) };
  }
  function texts() {
    const g = given();
    for (const k in g) g[k] = (typed[slotOf(k)] ?? g[k]).trim();
    g.title = g.title || page.title; // a poster always has a name
    return g;
  }
  let later = 0;
  function retype(k, v) {
    if (v === given()[k]) delete typed[slotOf(k)]; else typed[slotOf(k)] = v;
    keep(`gfx-text-${code}`, JSON.stringify(typed));
    clearTimeout(later); later = setTimeout(poster, 350);
  }
  const FIELDS = [['title', 'Event name', 60], ['org', 'Org name', 60], ['date', 'Date', 30], ['time', 'Time', 30]];
  async function poster() {
    const s = page.sessions[cur], mine = ++turn;
    files = []; if ($('#save')) $('#save').disabled = true;
    let blobs = null;
    try {
      blobs = await AimGfx.posters(design, texts(), s.slots);
    } catch { /* said below */ }
    if (mine !== turn || !$('#pics')) return;
    if (!blobs) { $('#pics').innerHTML = '<div class="note">The poster could not be made. Check your internet and pick a design again.</div>'; return; }
    urls.forEach((u) => URL.revokeObjectURL(u)); urls = blobs.map((b) => URL.createObjectURL(b));
    files = blobs.map((b, i) => new File([b], `slot-list${blobs.length > 1 ? `-${i + 1}` : ''}.jpg`, { type: 'image/jpeg' }));
    $('#pics').innerHTML = urls.map((u, i) => `<img src="${u}" alt="Slot list poster${urls.length > 1 ? ` ${i + 1} of ${urls.length}` : ''}">`).join('');
    $('#save').disabled = false; $('#share').hidden = !(navigator.canShare && navigator.canShare({ files }));
  }
  const save = () => files.forEach((f, i) => { const a = document.createElement('a'); a.href = urls[i]; a.download = f.name; a.click(); });

  const when = (at) => (at ? new Date(at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
  const label = () => { const n = names(text).length, ask = page.approve; return busy ? (ask ? 'Sending…' : 'Adding…') : n ? `${ask ? 'Send' : 'Add'} ${count(n)}${ask ? ' for approval' : ''}` : ask ? 'Send for approval' : 'Add teams'; };
  const ready = () => !busy && !!org.trim() && !!names(text).length;
  // What became of a team this link sent.
  const STATE = { pending: ['wait', 'Waiting for approval'], waiting: ['wait', 'On the waiting list'], confirmed: ['yes', 'Confirmed'], rejected: ['off', 'Slot full'] };

  function draw() {
    const s = page.sessions[cur], free = s.free, r = result, looks = s.slots ? AimGfx.designs(s.slots.length) : [], own = s.teams || [];
    if (s.slots && !looks.some((d) => d.id === design)) design = looks[0].id;
    app.innerHTML = `
      <div class="hero"><h1>${esc(page.title)}</h1><div class="by">${esc([page.org, when(s.at)].filter(Boolean).join(' · '))}</div>
      ${page.sessions.length > 1 ? `<div class="tabs">${page.sessions.map((x, i) => `<button data-s="${i}" class="${i === cur ? 'on' : ''}" aria-pressed="${i === cur}">${esc(x.name)}</button>`).join('')}</div>` : ''}</div>
      <div aria-live="polite">
      ${error ? `<div class="err" style="margin-top:16px">${esc(error)}</div>` : ''}
      ${r && r.no_slot.length ? `<div class="res no" id="none"><h2>${count(r.no_slot.length)} did not get a slot</h2>${r.no_slot.map((t) => `<p>${esc(t)}</p>`).join('')}<button class="btn ghost" id="copy">Copy these names</button></div>` : ''}
      ${r && r.added.length ? `<div class="res ok" id="added"><h2>${count(r.added.length)} added</h2>${r.added.map((t) => `<p>Slot ${two(t.slot)} · ${esc(t.team)}</p>`).join('')}</div>` : ''}
      ${r && r.sent && r.sent.length ? `<div class="res ok" id="sent"><h2>${count(r.sent.length)} sent to the organiser</h2>${r.sent.map((t) => `<p>${esc(t)}</p>`).join('')}<p class="why">They get a slot when the organiser approves them. Open this link again to see it.</p></div>` : ''}
      ${r && r.already.length ? `<div class="res dup" id="dup"><h2>Already in the list</h2>${r.already.map((t) => `<p>${esc(t)}</p>`).join('')}</div>` : ''}
      </div>
      ${!s.open ? `<div class="note" style="margin-top:16px">Registration is closed.${s.slots ? ' You can still see the slot list.' : ''}</div>`
        : free === 0 && !page.approve ? `<div class="note" style="margin-top:16px">All slots are taken.</div>`
        : `<div class="card"><h2>Add your teams${free === null ? '' : ` <span>${free} ${free === 1 ? 'slot' : 'slots'} free</span>`}</h2>
          ${page.approve ? '<p class="why">The organiser chooses which of your teams get a slot.</p>' : ''}<label for="org">Your org or reseller name</label><input id="org" maxlength="40" autocomplete="organization" placeholder="The organiser sees this name" value="${esc(org)}"><label for="list">Team names, one per line</label><textarea id="list" placeholder="Type or paste your team names">${esc(text)}</textarea>
          <button class="btn${busy ? ' busy' : ''}" id="go" ${ready() ? '' : 'disabled'}>${label()}</button></div>`}
      ${own.length && (page.approve || !s.slots || own.some((t) => t.status !== 'confirmed')) ? `<div class="card" id="own"><h2>Your teams <span>${own.filter((t) => t.status === 'confirmed').length} of ${own.length} confirmed</span></h2>
      <div class="teams">${own.map((t) => `<div class="t"><div class="s">${t.slot ? two(t.slot) : '–'}</div><div class="n">${esc(t.team)}</div><em class="${STATE[t.status][0]}">${STATE[t.status][1]}</em></div>`).join('')}</div></div>` : ''}
      ${!s.slots ? '' : `<div class="card gfx"><h2>Slot list poster</h2>
      <div class="tabs looks">${looks.map((d) => `<button data-d="${d.id}" class="${d.id === design ? 'on' : ''}" aria-pressed="${d.id === design}">${esc(d.name)}</button>`).join('')}</div>
      <div id="pics">${urls.length ? urls.map((u) => `<img src="${u}" alt="">`).join('') : '<img alt="">'}</div>
      <h2>Change the text on the picture</h2><p class="why">Only your picture changes. The teams and slots stay as the organiser set them.</p>
      <div class="ptx">${FIELDS.map(([k, l, n]) => `<div><label for="t-${k}">${l}</label><input id="t-${k}" data-k="${k}" maxlength="${n}" value="${esc(typed[slotOf(k)] ?? given()[k])}"></div>`).join('')}</div>
      <div class="acts"><button class="btn" id="share" hidden>Share</button><button class="btn ghost" id="save" disabled>Save picture</button></div></div>
      <div class="card"><h2>Slot list <span>${s.slots.length - free} of ${s.slots.length} taken</span></h2>
      <div class="teams">${s.slots.map((x) => `<div class="t${x.free ? ' free' : ''}"><div class="s">${two(x.slot)}</div><div class="n">${x.free ? 'Free' : esc(x.team)}</div>${x.mine ? '<em>Added here</em>' : ''}</div>`).join('')}</div></div>`}`;
    app.querySelectorAll('[data-s]').forEach((b) => { b.onclick = () => { cur = +b.dataset.s; result = null; error = ''; draw(); }; });
    if ($('#pics')) {
    app.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => {
      design = b.dataset.d; try { localStorage.setItem('gfx', design); } catch { /* only for this visit */ }
      app.querySelectorAll('[data-d]').forEach((x) => { x.className = x === b ? 'on' : ''; x.setAttribute('aria-pressed', x === b); }); poster();
    }; });
    app.querySelectorAll('[data-k]').forEach((x) => { x.oninput = () => retype(x.dataset.k, x.value); });
    $('#save').onclick = save; $('#share').onclick = () => navigator.share({ files }).catch(() => {});
    poster();
    }
    if ($('#list')) $('#list').oninput = (e) => { text = e.target.value; $('#go').textContent = label(); $('#go').disabled = !ready(); };
    if ($('#org')) $('#org').oninput = (e) => { org = e.target.value; keep('reseller-name', org); $('#go').disabled = !ready(); };
    if ($('#go')) $('#go').onclick = add;
    if ($('#copy')) $('#copy').onclick = (e) => navigator.clipboard.writeText(r.no_slot.join('\n')).then(() => { e.target.textContent = 'Copied'; }, () => { e.target.textContent = 'Could not copy'; });
  }

  async function add() {
    busy = true; error = ''; result = null; draw();
    try {
      result = await call('reg_resell_add', { p_code: code, p_session: page.sessions[cur].n, p_teams: names(text), p_org: org, p_key: me });
      text = '';
      page = (await call('reg_resell_page', { p_code: code, p_key: me }).catch(() => null)) || page;
    } catch (e) { error = says(e); }
    busy = false; draw(); scrollTo(0, 0);
  }

  async function load() {
    try {
      const p = await call('reg_resell_page', { p_code: code, p_key: me });
      if (!p) throw new Error('not_found');
      if (busy) return;
      const typing = document.activeElement && document.activeElement.matches('input, textarea');
      page = p; if (!typing) draw();
    } catch (e) {
      if (page && e.message !== 'not_found') return; // the list already on screen stays
      app.innerHTML = `<div class="win"><div class="ic no">!</div><h1>${esc(says(e))}</h1><button class="btn ghost" id="again" style="margin-top:18px">Try again</button></div>`;
      $('#again').onclick = load;
    }
  }
  // Coming back to the page shows what changed meanwhile.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  load();
})();
