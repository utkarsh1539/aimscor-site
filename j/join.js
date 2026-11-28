// Team registration page. Opened from the organiser's link: ?e=<code> to register, ?t=<token> for a team's own
// page. Talks to the AimScor cloud through the reg_* functions (supabase/migrations/*_registration.sql); the
// public key in config.js only lets it call those. ?demo=1 shows the page with sample data, without the cloud.
(function () {
  'use strict';
  var Q = new URLSearchParams(location.search);
  var DEMO = Q.has('demo');
  var CLOUD = window.AIMSCOR_CLOUD;
  var MAPS = window.AIMSCOR_MAPS || {};
  var app = document.getElementById('app');
  var STORE = 'aimscor-reg-';
  var timer = null;

  // ------------------------------------------------------------ helpers

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function $(sel) { return app.querySelector(sel); }
  function $$(sel) { return Array.prototype.slice.call(app.querySelectorAll(sel)); }
  function pad(n) { return n == null ? '' : String(n).padStart(2, '0'); }
  function mapName(id) { return (MAPS[id] && MAPS[id].name) || id; }
  function when(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return d.toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  }
  function left(iso) {
    if (!iso) return '';
    var ms = new Date(iso) - Date.now();
    if (ms <= 0) return '';
    var m = Math.round(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
    return d >= 1 ? d + 'd ' + (h % 24) + 'h' : h >= 1 ? h + 'h ' + (m % 60) + 'm' : m + ' min';
  }
  function initials(name) {
    var w = String(name || '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
    if (!w.length) return '';
    if (w.length === 1) return w[0].slice(0, 3).toUpperCase();
    return w.slice(0, 4).map(function (x) { return x[0]; }).join('').toUpperCase();
  }
  function logoUrl(path) {
    if (!path) return '';
    if (/^(https?:|data:|blob:)/.test(path)) return path;
    return CLOUD ? CLOUD.url + '/storage/v1/object/public/reg-logos/' + path.split('/').map(encodeURIComponent).join('/') : '';
  }
  function remember(code, token) { try { localStorage.setItem(STORE + code, token); } catch (e) { /* private mode */ } }
  function recall(code) { try { return localStorage.getItem(STORE + code); } catch (e) { return null; } }
  function forget(code) { try { localStorage.removeItem(STORE + code); } catch (e) { /* private mode */ } }

  // What went wrong, in words a team understands.
  function says(err) {
    var m = String((err && err.message) || err || '');
    if (m.indexOf('drop_taken:') === 0) {
      var p = m.split(':');
      return p.slice(2).join(':') + ' on ' + mapName(p[1]) + ' was just taken by another team. Pick another spot.';
    }
    return ({
      not_found: 'This link is not right. Ask the organiser to send it again.',
      closed: 'Registration is closed.',
      phone_limit: 'This WhatsApp number has already registered 2 teams.',
      too_many: 'Too many tries. Wait a few minutes and try again.',
      team_name: 'Write your team name (up to 30 letters).',
      tag: 'The tag can be up to 6 letters.',
      captain: 'Write the captain’s name (up to 30 letters).',
      phone: 'Write a full WhatsApp number.',
      logo: 'The logo did not upload. Try another picture.',
      not_active: 'This team is no longer registered.',
      offline: 'No internet. Check your connection and try again.',
    })[m] || 'Something went wrong. Try again.';
  }

  // ------------------------------------------------------------ cloud

  function call(fn, args) {
    if (DEMO) return demo(fn, args);
    if (!CLOUD) return Promise.reject(new Error('not_found'));
    return fetch(CLOUD.url + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: { apikey: CLOUD.key, Authorization: 'Bearer ' + CLOUD.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    }).then(function (res) {
      return res.text().then(function (txt) {
        var j = txt ? JSON.parse(txt) : null;
        if (!res.ok) throw new Error((j && j.message) || 'error');
        return j;
      });
    }, function () { throw new Error('offline'); });
  }

  // A picked picture, cut square and made small (256 px), uploaded to the event's folder. Returns its path.
  function uploadLogo(file, eventId) {
    return new Promise(function (done, fail) {
      var img = new Image();
      img.onload = function () {
        var s = Math.min(img.width, img.height), c = document.createElement('canvas');
        c.width = c.height = 256;
        c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 256, 256);
        URL.revokeObjectURL(img.src);
        c.toBlob(function (blob) {
          if (!blob) return fail(new Error('logo'));
          var path = eventId + '/' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2)) + '.jpg';
          if (DEMO) return done(URL.createObjectURL(blob));
          fetch(CLOUD.url + '/storage/v1/object/reg-logos/' + path, {
            method: 'POST',
            headers: { apikey: CLOUD.key, Authorization: 'Bearer ' + CLOUD.key, 'Content-Type': 'image/jpeg' },
            body: blob,
          }).then(function (r) { if (r.ok) done(path); else fail(new Error('logo')); }, function () { fail(new Error('offline')); });
        }, 'image/jpeg', 0.85);
      };
      img.onerror = function () { fail(new Error('logo')); };
      img.src = URL.createObjectURL(file);
    });
  }

  // ------------------------------------------------------------ pages

  function hero(ev) {
    var cap = ev.last_slot - ev.first_slot + 1, n = ev.teams.length, free = Math.max(0, cap - n);
    var dots = '';
    var shown = Math.min(cap, 32);
    for (var i = 0; i < shown; i++) dots += '<i class="' + (i < Math.round((n / cap) * shown) ? 'f' : '') + '"></i>';
    var closes = left(ev.closes_at);
    return '<section class="hero"><h1>' + esc(ev.title) + '</h1>' +
      '<div class="by">' + esc([ev.org && 'by ' + ev.org, ev.game, ev.team_size === 4 ? 'Squad' : ev.team_size === 2 ? 'Duo' : ev.team_size === 1 ? 'Solo' : ''].filter(Boolean).join(' · ')) + '</div>' +
      '<div class="meta">' +
      (ev.match_at ? '<div><div class="x">Match</div><div class="y">' + esc(when(ev.match_at)) + '</div></div>' : '') +
      (ev.prize ? '<div><div class="x">Prize pool</div><div class="y">' + esc(ev.prize) + '</div></div>' : '') +
      '</div>' +
      '<div class="dots">' + dots + '</div>' +
      '<div class="left">' + (ev.open ? (free ? '<b>' + free + '</b> slot' + (free === 1 ? '' : 's') + ' left' : '<b>Full</b> · new teams join the waiting list') +
        (closes ? ' · closes in ' + esc(closes) : '') : '<b>Registration is closed</b>') + '</div>' +
      '</section>';
  }

  function teamList(ev) {
    if (!ev.teams.length) return '';
    var more = ev.teams.length > 8;
    return '<section class="card"><h2>Teams in <span>' + ev.teams.length + ' of ' + (ev.last_slot - ev.first_slot + 1) + '</span></h2><div class="teams' + (more ? ' few' : '') + '">' +
      ev.teams.map(function (t) {
        var u = logoUrl(t.logo);
        return '<div class="t"><div class="s">' + pad(t.slot) + '</div><div class="lg">' + (u ? '<img alt="" src="' + esc(u) + '">' : esc(t.tag || initials(t.team))) + '</div><div class="n">' + esc(t.team) + '</div></div>';
      }).join('') + '</div>' + (more ? '<button class="btn ghost small" style="margin-top:8px" onclick="this.previousSibling.classList.remove(\'few\');this.remove()">Show all ' + ev.teams.length + ' teams</button>' : '') + '</section>';
  }

  function contact(ev) {
    if (!ev.contact) return '';
    return '<a class="btn ghost small" style="margin-bottom:12px" href="https://wa.me/' + esc(ev.contact.replace(/\D/g, '')) + '?text=' + encodeURIComponent('Hi, about ' + ev.title + ' registration') + '">Ask the organiser on WhatsApp</a>';
  }

  // The form: new team, or a team changing its details (mine).
  function form(ev, mine, error) {
    var own = (mine && mine.drops) || {};
    var taken = {};
    (ev.taken || []).forEach(function (t) {
      if (own[t.map] && String(own[t.map]).toLowerCase() === String(t.place).toLowerCase()) return;
      taken[t.map + '|' + String(t.place).toLowerCase()] = t.slot;
    });
    var phone = (mine && mine.phone) || '';
    var cc = phone.indexOf('+') === 0 ? (phone.match(/^\+(91|92|880|977|94|971|966|974|60|62|63|65|1|44)/) || [])[0] || '+91' : '+91';
    var num = phone.indexOf(cc) === 0 ? phone.slice(cc.length) : phone;
    var players = (mine && mine.players) || [];
    var h = hero(ev);
    if (error) h += '<div class="err">' + esc(error) + '</div>';
    if (!ev.open && !mine) { app.innerHTML = h + contact(ev) + teamList(ev); return; }
    h += '<form id="f" novalidate>';
    h += '<section class="card"><h2>Team</h2>';
    if (ev.ask_logo) {
      var lu = logoUrl(mine && mine.logo);
      h += '<div class="logo-pick"><label class="logo-box" id="lb">' + (lu ? '<img alt="" src="' + esc(lu) + '">' : '<span class="plus">+</span>Logo') +
        '<input type="file" id="logo" accept="image/*" hidden></label><div style="font-size:13px;color:var(--mu)">Team logo<br><span style="font-size:12px;color:var(--fa)">Shown on the slot list and posters</span></div></div>';
    }
    h += '<div class="f"><label for="team">Team name</label><input id="team" maxlength="30" autocomplete="off" value="' + esc(mine ? mine.team : '') + '"></div>';
    h += '<div class="row"><div class="f" style="flex:0 0 34%"><label for="tag">Tag</label><input id="tag" maxlength="6" autocomplete="off" value="' + esc(mine ? mine.tag || '' : '') + '" placeholder="Auto"></div>' +
      '<div class="f"><label for="cap">Captain</label><input id="cap" maxlength="30" autocomplete="off" value="' + esc(mine ? mine.captain : '') + '" placeholder="In-game name"></div></div>';
    h += '<div class="row"><div class="f cc"><label for="cc">Code</label><select id="cc">' +
      ['+91', '+92', '+880', '+977', '+94', '+971', '+966', '+974', '+60', '+62', '+63', '+65', '+1', '+44'].map(function (c) { return '<option' + (c === cc ? ' selected' : '') + '>' + c + '</option>'; }).join('') +
      '</select></div><div class="f"><label for="ph">WhatsApp number</label><input id="ph" inputmode="tel" autocomplete="tel-national" maxlength="16" value="' + esc(num) + '"></div></div>';
    h += '<div class="hint">Only the organiser sees your number.</div></section>';
    if (ev.ask_players) {
      h += '<section class="card"><h2>Players <span>in-game names</span></h2><div class="row" style="flex-wrap:wrap">';
      for (var i = 0; i < ev.ask_players; i++) {
        h += '<div class="f" style="flex:1 1 45%"><input class="pl" maxlength="24" autocomplete="off" placeholder="' + (i < ev.team_size ? 'Player ' + (i + 1) : 'Substitute') + '" value="' + esc(players[i] || '') + '"></div>';
      }
      h += '</div></section>';
    }
    (ev.maps || []).forEach(function (m) {
      var places = (MAPS[m] && MAPS[m].places) || [];
      h += '<section class="card"><h2>' + esc(mapName(m)) + ' drop <span>tap one</span></h2>';
      if (places.length > 12) h += '<input class="search" data-map="' + esc(m) + '" placeholder="Search a place" autocomplete="off">';
      h += '<div class="chips" data-map="' + esc(m) + '">' + places.map(function (p) {
        var t = taken[m + '|' + p.toLowerCase()];
        var on = own[m] && own[m].toLowerCase() === p.toLowerCase();
        return '<button type="button" class="chip' + (on ? ' on' : '') + '" data-place="' + esc(p) + '"' + (t != null ? ' disabled' : '') + '>' + esc(p) + (t != null ? '<small>slot ' + pad(t) + '</small>' : '') + '</button>';
      }).join('') + '</div></section>';
    });
    if (ev.notes) h += '<section class="card"><h2>Rules</h2><div style="white-space:pre-wrap;color:var(--soft);font-size:13.5px">' + esc(ev.notes) + '</div></section>';
    h += '<button class="btn" id="go" type="submit">' + (mine ? 'Save changes' : 'Register team') + '</button>';
    if (mine) h += '<button class="link" type="button" id="cancel" style="color:var(--mu)">Cancel</button>';
    h += '</form>';
    h += '<div style="height:12px"></div>' + contact(ev) + teamList(ev);
    app.innerHTML = h;
    window.scrollTo(0, 0);
    wire(ev, mine);
  }

  function wire(ev, mine) {
    var logoPath = mine ? mine.logo : null;
    var picking = null;
    var tagTouched = Boolean(mine && mine.tag);
    $('#tag').addEventListener('input', function () { tagTouched = this.value.trim() !== ''; });
    $('#team').addEventListener('input', function () { if (!tagTouched) $('#tag').placeholder = initials(this.value) || 'Auto'; });
    $('#cap').addEventListener('input', function () {
      var first = $('.pl');
      if (first && (!first.value || first.dataset.auto)) { first.value = this.value; first.dataset.auto = '1'; }
    });
    $$('.pl').forEach(function (p) { p.addEventListener('input', function () { delete this.dataset.auto; }); });
    var lf = $('#logo');
    if (lf) lf.addEventListener('change', function () {
      var file = this.files && this.files[0];
      if (!file) return;
      $('#lb').innerHTML = '<div class="spin" style="width:24px;height:24px"></div>';
      picking = uploadLogo(file, ev.id).then(function (path) {
        logoPath = path;
        $('#lb').innerHTML = '<img alt="" src="' + esc(logoUrl(path) || URL.createObjectURL(file)) + '">';
      }, function (e) {
        $('#lb').innerHTML = '<span class="plus">+</span>Logo';
        alert(says(e));
      });
    });
    $$('.chips').forEach(function (box) {
      box.addEventListener('click', function (e) {
        var b = e.target.closest('.chip');
        if (!b || b.disabled) return;
        var was = b.classList.contains('on');
        box.querySelectorAll('.chip').forEach(function (c) { c.classList.remove('on'); });
        if (!was) b.classList.add('on');
      });
    });
    $$('.search').forEach(function (s) {
      s.addEventListener('input', function () {
        var q = this.value.trim().toLowerCase();
        app.querySelectorAll('.chips[data-map="' + this.dataset.map + '"] .chip').forEach(function (c) {
          c.style.display = !q || c.dataset.place.toLowerCase().indexOf(q) >= 0 || c.classList.contains('on') ? '' : 'none';
        });
      });
    });
    if (mine) $('#cancel').addEventListener('click', function () { status(ev, mine); });
    $('#f').addEventListener('submit', function (e) {
      e.preventDefault();
      var bad = null;
      [['#team', 'team_name'], ['#cap', 'captain']].forEach(function (x) {
        var el = $(x[0]);
        el.classList.toggle('bad', !el.value.trim());
        if (!el.value.trim() && !bad) bad = x[1];
      });
      var digits = $('#ph').value.replace(/\D/g, '');
      $('#ph').classList.toggle('bad', digits.length < 8);
      if (digits.length < 8 && !bad) bad = 'phone';
      if (bad) { showErr(says(bad)); return; }
      var drops = {};
      $$('.chips').forEach(function (box) { var on = box.querySelector('.chip.on'); if (on) drops[box.dataset.map] = on.dataset.place; });
      var go = $('#go');
      go.disabled = true;
      go.textContent = 'Sending…';
      Promise.resolve(picking).then(function () {
        var p = {
          team: $('#team').value.trim(),
          tag: ($('#tag').value.trim() || initials($('#team').value)).slice(0, 6),
          captain: $('#cap').value.trim(),
          phone: $('#cc').value + digits.replace(/^0+/, ''),
          logo: logoPath && !/^(blob:|data:)/.test(logoPath) ? logoPath : null,
          players: $$('.pl').map(function (x) { return x.value.trim(); }).filter(Boolean),
          drops: drops,
        };
        if (DEMO && logoPath) p.logo = logoPath;
        return mine ? call('reg_edit', { p_token: mine.token, p: p }) : call('reg_submit', { p_code: ev.code, p: p });
      }).then(function (r) {
        var token = mine ? mine.token : r.token;
        remember(ev.code, token);
        history.replaceState(null, '', '?e=' + encodeURIComponent(ev.code));
        return load(ev.code, token);
      }).catch(function (err) {
        go.disabled = false;
        go.textContent = mine ? 'Save changes' : 'Register team';
        showErr(says(err));
        if (String(err.message).indexOf('drop_taken:') === 0) refreshTaken(ev, mine);
      });
    });
  }

  function showErr(msg) {
    var box = $('.err');
    if (!box) { box = document.createElement('div'); box.className = 'err'; app.insertBefore(box, $('#f')); }
    box.textContent = msg;
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  // Another team took a spot while this one was filling the form: grey it out, keep what was typed.
  function refreshTaken(ev, mine) {
    call('reg_public', { p_code: ev.code }).then(function (fresh) {
      if (!fresh) return;
      var own = (mine && mine.drops) || {};
      (fresh.taken || []).forEach(function (t) {
        if (own[t.map] && own[t.map].toLowerCase() === String(t.place).toLowerCase()) return;
        app.querySelectorAll('.chips[data-map="' + t.map + '"] .chip').forEach(function (c) {
          if (c.dataset.place.toLowerCase() === String(t.place).toLowerCase()) {
            c.classList.remove('on');
            c.disabled = true;
            if (!c.querySelector('small')) c.insertAdjacentHTML('beforeend', '<small>slot ' + pad(t.slot) + '</small>');
          }
        });
      });
    });
  }

  // The team's own page: where it stands, the group link once confirmed, edit and withdraw.
  function status(ev, mine) {
    clearInterval(timer);
    var drops = Object.keys(mine.drops || {}).map(function (k) { return mapName(k) + ' ' + mine.drops[k]; }).join(' · ');
    var h = '';
    if (mine.status === 'confirmed') {
      h += '<div class="win"><div class="ic ok">✓</div><h1>' + esc(mine.team) + ' is in!</h1><p>' + esc(ev.title) + (ev.match_at ? ' · ' + esc(when(ev.match_at)) : '') + '</p></div>';
      h += '<section class="card center"><div style="font-size:12px;color:var(--mu)">Your slot</div><div class="slotbig">' + pad(mine.slot) + '</div>' +
        (drops ? '<div style="font-size:13px;color:var(--mu);margin-top:6px">' + esc(drops) + '</div>' : '') + '</section>';
      if (mine.group_link) h += '<a class="btn wa" href="' + esc(mine.group_link) + '" rel="noopener">Join the WhatsApp group</a>';
      h += '<div class="btns">' + (ev.match_at ? '<a class="btn ghost" id="cal" target="_blank" rel="noopener">Add to calendar</a>' : '') + (mine.open ? '<button class="btn ghost" id="edit">Edit details</button>' : '') + '</div>';
    } else if (mine.status === 'waiting') {
      h += '<div class="win"><div class="ic wait">⏳</div><h1>You’re #' + esc(mine.position) + ' on the waiting list</h1><p>All slots are full. If a team pulls out, ' + esc(mine.team) + ' moves up by itself and this page shows your slot and the group link.</p></div>';
      h += '<div class="btns">' + (mine.open ? '<button class="btn ghost" id="edit">Edit details</button>' : '') + '</div>';
    } else if (mine.status === 'pending') {
      h += '<div class="win"><div class="ic wait">⏳</div><h1>Sent! Waiting for the organiser</h1><p>' + esc(mine.team) + ' gets a slot as soon as the organiser confirms. Keep this page: it updates by itself.</p></div>';
      h += '<div class="btns">' + (mine.open ? '<button class="btn ghost" id="edit">Edit details</button>' : '') + '</div>';
    } else if (mine.status === 'rejected') {
      h += '<div class="win"><div class="ic no">✕</div><h1>Not accepted this time</h1><p>The organiser did not take ' + esc(mine.team) + ' for ' + esc(ev.title) + '. Ask them on WhatsApp if you think this is a mistake.</p></div>';
    } else {
      h += '<div class="win"><div class="ic no">✕</div><h1>' + esc(mine.team) + ' pulled out</h1><p>Your slot went to the next team.</p></div>';
    }
    if (['confirmed', 'waiting', 'pending'].indexOf(mine.status) >= 0 && mine.open) h += '<button class="link" id="out">Withdraw my team</button>';
    h += '<div style="height:12px"></div>' + contact(ev);
    if (ev.open) h += '<button class="btn ghost small" id="another" style="margin-bottom:12px">Register another team</button>';
    h += teamList(ev);
    h += '<a class="ad" href="https://play.google.com/store/apps/details?id=com.aimscor.app" rel="noopener">Organiser? Make points tables &amp; posters in seconds with <b>AimScor</b></a>';
    app.innerHTML = h;
    window.scrollTo(0, 0);
    var cal = $('#cal');
    if (cal) {
      var start = new Date(ev.match_at), end = new Date(start.getTime() + 2 * 3600e3);
      var f = function (d) { return d.toISOString().replace(/[-:]|\.\d{3}/g, ''); };
      cal.href = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(ev.title + ' · slot ' + pad(mine.slot)) +
        '&dates=' + f(start) + '/' + f(end) + '&details=' + encodeURIComponent((ev.org ? 'By ' + ev.org + '\n' : '') + (mine.group_link || ''));
    }
    var ed = $('#edit');
    if (ed) ed.addEventListener('click', function () { form(ev, mine); });
    var out = $('#out');
    if (out) out.addEventListener('click', function () {
      if (!confirm('Withdraw ' + mine.team + ' from ' + ev.title + '? Your slot goes to the next team.')) return;
      call('reg_withdraw', { p_token: mine.token }).then(function () { load(ev.code, mine.token); }, function (e) { alert(says(e)); });
    });
    var an = $('#another');
    if (an) an.addEventListener('click', function () { forget(ev.code); form(ev, null); });
    if (mine.status === 'pending' || mine.status === 'waiting') {
      timer = setInterval(function () {
        call('reg_mine', { p_token: mine.token }).then(function (m) { if (m && m.status !== mine.status) load(ev.code, mine.token); });
      }, 20000);
    }
  }

  function load(code, token) {
    return call('reg_public', { p_code: code }).then(function (ev) {
      if (!ev) throw new Error('not_found');
      if (!token) return form(ev, null);
      return call('reg_mine', { p_token: token }).then(function (m) {
        if (!m || m.code !== ev.code) { forget(code); return form(ev, null); }
        m.token = token;
        status(ev, m);
      });
    }).catch(function (e) {
      app.innerHTML = '<div class="win"><div class="ic no">!</div><h1>' + esc(says(e)) + '</h1></div>';
    });
  }

  // ------------------------------------------------------------ start

  var code = (Q.get('e') || '').trim().toLowerCase();
  var token = Q.get('t');
  if (token && !code) {
    call('reg_mine', { p_token: token }).then(function (m) {
      if (!m) throw new Error('not_found');
      remember(m.code, token);
      history.replaceState(null, '', '?e=' + encodeURIComponent(m.code));
      return load(m.code, token);
    }).catch(function (e) { app.innerHTML = '<div class="win"><div class="ic no">!</div><h1>' + esc(says(e)) + '</h1></div>'; });
  } else if (code) {
    load(code, recall(code));
  } else {
    app.innerHTML = '<div class="win"><div class="ic no">!</div><h1>Open the registration link the organiser sent you.</h1></div>';
  }

  // ------------------------------------------------------------ sample data (?demo=1)

  var D;
  function demo(fn, args) {
    if (!D) {
      var names = ['Soul Esports', 'Team Echo', 'Ground Zero', 'Blaze Gaming', 'Orbit 8', 'Vortex X', 'Crown Clan', 'Hydra Squad', 'Rogue Unit', 'Phantom Five', 'Night Owls', 'Iron Wolves', 'Storm Riders', 'Red Hawks', 'Zero Gravity', 'Last Stand', 'Kings Guard', 'Ghost Unit'];
      D = {
        ev: {
          id: 'demo', code: 'demo', title: '1-3PM Scrims', org: 'PANIC ESPORTS', contact: '+919812925831', game: 'BGMI', team_size: 4,
          first_slot: 3, last_slot: 25, match_at: new Date(Date.now() + 26 * 3600e3).toISOString(), closes_at: new Date(Date.now() + 25 * 3600e3).toISOString(),
          prize: '₹2,000', notes: '', open: true, ask_logo: true, ask_players: 5, maps: ['erangel', 'miramar', 'rondo'], unique_drops: true, auto_confirm: true,
          teams: names.map(function (n, i) { return { slot: i + 3, team: n, tag: initials(n), logo: null }; }),
          taken: [{ map: 'erangel', place: 'Pochinki', slot: 3 }, { map: 'erangel', place: 'Rozhok', slot: 5 }, { map: 'erangel', place: 'Yasnaya Polyana', slot: 9 },
            { map: 'miramar', place: 'Pecado', slot: 3 }, { map: 'rondo', place: 'Stadium', slot: 7 }],
        },
        mine: null,
      };
    }
    return new Promise(function (done, fail) {
      setTimeout(function () {
        if (fn === 'reg_public') return done(D.ev);
        if (fn === 'reg_submit' || fn === 'reg_edit') {
          var p = args.p;
          D.mine = Object.assign({ code: 'demo', status: 'confirmed', slot: D.mine ? D.mine.slot : 21, group_link: 'https://chat.whatsapp.com/KbR4RXEnJvZBFUcNtLNbgn', open: true }, p);
          if (fn === 'reg_submit') D.ev.teams.push({ slot: 21, team: p.team, tag: p.tag, logo: p.logo });
          return done({ token: 'demo', status: 'confirmed', slot: 21 });
        }
        if (fn === 'reg_mine') return done(D.mine);
        if (fn === 'reg_withdraw') { D.mine.status = 'withdrawn'; return done(D.mine); }
        fail(new Error('not_found'));
      }, 250);
    });
  }
})();
