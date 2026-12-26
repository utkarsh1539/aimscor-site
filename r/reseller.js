// Slot reseller page (?c=<code>): the slot list, and a box to paste team names into the free slots. The database
// (supabase/migrations/20261228000000_registration_reseller.sql and 20261229000000_reseller_approval.sql) decides who
// gets a slot, whether the organiser approves first, and whether this link shows the slot list (slots null = it does not).
(() => {
  'use strict';
  const CLOUD = window.AIMSCOR_CLOUD, code = (new URLSearchParams(location.search).get('c') || '').trim().toLowerCase();
  const app = document.querySelector('#app'), $ = (q) => app.querySelector(q);
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const two = (n) => String(n).padStart(2, '0'), count = (n) => `${n} ${n === 1 ? 'team' : 'teams'}`;
  let page = null, cur = 0, result = null, busy = false, error = '', text = '';

  const SAYS = {
    not_found: 'This link does not work any more. Ask the organiser to send it again.', closed: 'Registration is closed, so no team was added. Ask the organiser.',
    too_many: 'Add at most 100 teams at a time.', offline: 'No internet. Check your connection and try again.',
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
  async function poster() {
    const s = page.sessions[cur], mine = ++turn, at = s.at && new Date(s.at), day = (o) => (at ? at.toLocaleString('en-IN', o) : '');
    files = [];
    let blobs = null;
    try {
      blobs = await AimGfx.posters(design, { title: page.title, org: page.org || '', date: day({ weekday: 'short', day: 'numeric', month: 'short' }).replace(',', ' ·'), time: page.sessions.length > 1 ? s.name : day({ hour: 'numeric', minute: '2-digit' }) }, s.slots);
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
  // What became of a team this link sent.
  const STATE = { pending: ['wait', 'Waiting for approval'], waiting: ['wait', 'On the waiting list'], confirmed: ['yes', 'Confirmed'], rejected: ['off', 'Declined'] };

  function draw() {
    const s = page.sessions[cur], free = s.free ?? s.slots.filter((x) => x.free).length, r = result, looks = s.slots ? AimGfx.designs(s.slots.length) : [], own = s.teams || [];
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
        : !free ? `<div class="note" style="margin-top:16px">${own.some((t) => t.status === 'pending') ? 'No more free slots. Your teams below are waiting for the organiser.' : 'All slots are taken.'}</div>`
        : `<div class="card"><h2>Add your teams <span>${free} ${free === 1 ? 'slot' : 'slots'} free</span></h2>
          ${page.approve ? '<p class="why">The organiser approves each team before it gets a slot.</p>' : ''}<label for="list">Team names, one per line</label><textarea id="list" placeholder="Type or paste your team names">${esc(text)}</textarea>
          <button class="btn${busy ? ' busy' : ''}" id="go" ${busy || !names(text).length ? 'disabled' : ''}>${label()}</button></div>`}
      ${own.length && (page.approve || !s.slots || own.some((t) => t.status !== 'confirmed')) ? `<div class="card" id="own"><h2>Your teams <span>${own.filter((t) => t.status === 'confirmed').length} of ${own.length} confirmed</span></h2>
      <div class="teams">${own.map((t) => `<div class="t"><div class="s">${t.slot ? two(t.slot) : '–'}</div><div class="n">${esc(t.team)}</div><em class="${STATE[t.status][0]}">${STATE[t.status][1]}</em></div>`).join('')}</div></div>` : ''}
      ${!s.slots ? '<div class="note" id="hidden" style="margin-top:16px">The full slot list is not shown on this link. Ask the organiser if you need it.</div>' : `<div class="card gfx"><h2>Slot list poster</h2>
      <div class="tabs looks">${looks.map((d) => `<button data-d="${d.id}" class="${d.id === design ? 'on' : ''}" aria-pressed="${d.id === design}">${esc(d.name)}</button>`).join('')}</div>
      <div id="pics">${urls.length ? urls.map((u) => `<img src="${u}" alt="">`).join('') : '<img alt="">'}</div>
      <div class="acts"><button class="btn" id="share" hidden>Share</button><button class="btn ghost" id="save" disabled>Save picture</button></div></div>
      <div class="card"><h2>Slot list <span>${s.slots.length - free} of ${s.slots.length} taken</span></h2>
      <div class="teams">${s.slots.map((x) => `<div class="t${x.free ? ' free' : ''}"><div class="s">${two(x.slot)}</div><div class="n">${x.free ? 'Free' : esc(x.team)}</div>${x.mine ? '<em>Added here</em>' : ''}</div>`).join('')}</div></div>`}`;
    app.querySelectorAll('[data-s]').forEach((b) => { b.onclick = () => { cur = +b.dataset.s; result = null; error = ''; draw(); }; });
    if ($('#pics')) {
    app.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => {
      design = b.dataset.d; try { localStorage.setItem('gfx', design); } catch { /* only for this visit */ }
      app.querySelectorAll('[data-d]').forEach((x) => { x.className = x === b ? 'on' : ''; x.setAttribute('aria-pressed', x === b); }); poster();
    }; });
    $('#save').onclick = save; $('#share').onclick = () => navigator.share({ files }).catch(() => {});
    poster();
    }
    if ($('#list')) $('#list').oninput = (e) => { text = e.target.value; $('#go').textContent = label(); $('#go').disabled = !names(text).length; };
    if ($('#go')) $('#go').onclick = add;
    if ($('#copy')) $('#copy').onclick = (e) => navigator.clipboard.writeText(r.no_slot.join('\n')).then(() => { e.target.textContent = 'Copied'; }, () => { e.target.textContent = 'Could not copy'; });
  }

  async function add() {
    busy = true; error = ''; result = null; draw();
    try {
      result = await call('reg_resell_add', { p_code: code, p_session: page.sessions[cur].n, p_teams: names(text) });
      text = '';
      page = (await call('reg_resell_page', { p_code: code }).catch(() => null)) || page;
    } catch (e) { error = says(e); }
    busy = false; draw(); scrollTo(0, 0);
  }

  async function load() {
    try {
      const p = await call('reg_resell_page', { p_code: code });
      if (!p) throw new Error('not_found');
      if (busy) return;
      const typing = document.activeElement && document.activeElement.id === 'list';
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
