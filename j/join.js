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
  // The team this phone registered last (any event): the next link's form opens filled in with it.
  function keepTeam(p) {
    try { localStorage.setItem(STORE + 'team', JSON.stringify({ team: p.team, tag: p.tag, captain: p.captain, phone: p.phone || (lastTeam() || {}).phone || '', players: p.players })); } catch (e) { /* private mode */ }
  }
  function lastTeam() {
    try { var t = JSON.parse(localStorage.getItem(STORE + 'team') || 'null'); return t && t.team ? t : null; } catch (e) { return null; }
  }

  var CUR = { INR: '\u20b9', USD: '$', EUR: '\u20ac', GBP: '\u00a3', PKR: 'Rs ', BDT: '\u09f3', NPR: 'Rs ', AED: 'AED ', IDR: 'Rp ', PHP: '\u20b1', MYR: 'RM ' };
  function money(n, cur) {
    if (n == null || n === '') return '';
    var c = cur || 'INR';
    return (CUR[c] || c + ' ') + Number(n).toLocaleString(c === 'INR' ? 'en-IN' : 'en-US');
  }
  // Sessions: lobbies at different times, each with the same slots. An event without them is one session.
  function sessionsOf(ev) {
    return ev.sessions && ev.sessions.length ? ev.sessions : [{ n: 1, name: 'Session 1', at: ev.match_at, open: ev.open, confirmed: (ev.teams || []).length }];
  }
  // Full or not: the server now says only that (no counts); older data still has the confirmed count.
  function isFull(ev, x) {
    return x.full != null ? !!x.full : (x.confirmed || 0) >= ev.last_slot - ev.first_slot + 1;
  }
  function sess(ev, n) { var l = sessionsOf(ev); return l.filter(function (x) { return x.n === n; })[0] || l[0]; }
  function multi(ev) { return sessionsOf(ev).length > 1; }
  var pick = 0; // the session the team chose (0 = not yet)

  // What went wrong, in words a team understands.
  function says(err, ev) {
    var m = String((err && err.message) || err || '');
    if (m.indexOf('task:') === 0) {
      var t = ((ev && ev.tasks) || []).filter(function (x) { return x.id === m.slice(5); })[0];
      return 'Finish this entry task first: ' + (t ? t.title : 'the task') + '.';
    }
    if (m === 'session') return 'Pick a session first.';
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

  // A picked picture made small (a square 256 px logo, or a screenshot up to `size` px wide), uploaded to the
  // event's folder in `bucket`. Returns its path.
  function uploadPic(file, bucket, eventId, size, square) {
    return new Promise(function (done, fail) {
      var img = new Image();
      img.onload = function () {
        var c = document.createElement('canvas'), g = c.getContext('2d');
        if (square) {
          var s = Math.min(img.width, img.height);
          c.width = c.height = size;
          g.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
        } else {
          var k = Math.min(1, size / img.width);
          c.width = Math.round(img.width * k);
          c.height = Math.round(img.height * k);
          g.drawImage(img, 0, 0, c.width, c.height);
        }
        URL.revokeObjectURL(img.src);
        c.toBlob(function (blob) {
          if (!blob) return fail(new Error('logo'));
          var path = eventId + '/' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2)) + '.jpg';
          if (DEMO) return done(bucket === 'reg-logos' ? URL.createObjectURL(blob) : path);
          fetch(CLOUD.url + '/storage/v1/object/' + bucket + '/' + path, {
            method: 'POST',
            headers: { apikey: CLOUD.key, Authorization: 'Bearer ' + CLOUD.key, 'Content-Type': 'image/jpeg' },
            body: blob,
          }).then(function (r) { if (r.ok) done(path); else fail(new Error('logo')); }, function () { fail(new Error('offline')); });
        }, 'image/jpeg', square ? 0.85 : 0.8);
      };
      img.onerror = function () { fail(new Error('logo')); };
      img.src = URL.createObjectURL(file);
    });
  }
  function uploadLogo(file, eventId) { return uploadPic(file, 'reg-logos', eventId, 256, true); }

  // ------------------------------------------------------------ pages

  function hero(ev, n) {
    var many = multi(ev) && !n;
    var se = sess(ev, n || 1);
    var free = many || !isFull(ev, se);
    // Teams never see how many have registered or how many slots are left (the organiser's wish): no counts,
    // no filled-slots bar. "Full" stays, so a team knows it joins the waiting list.
    var dots = '';
    var at = multi(ev) ? se.at : ev.match_at;
    var closes = left(multi(ev) && n ? se.at : ev.closes_at);
    var prize = ev.prize_total ? money(ev.prize_total, ev.prize_currency) : ev.prize;
    var state;
    if (ev.opened === false) state = '<b>Opens ' + esc(when(ev.opens_at)) + '</b>' + (left(ev.opens_at) ? ' · in ' + esc(left(ev.opens_at)) : '');
    else if (!ev.open || (n && !se.open)) state = '<b>Registration is closed</b>';
    else if (many) state = '<b>' + sessionsOf(ev).length + ' sessions</b> · pick yours below';
    else state = (free ? '<b>Registration is open</b>' : '<b>Full</b> · new teams join the waiting list') + (closes ? ' · closes in ' + esc(closes) : '');
    return '<section class="hero"><h1>' + esc(ev.title) + '</h1>' +
      '<div class="by">' + esc([ev.org && 'by ' + ev.org, ev.game, ev.team_size === 4 ? 'Squad' : ev.team_size === 2 ? 'Duo' : ev.team_size === 1 ? 'Solo' : ''].filter(Boolean).join(' · ')) + '</div>' +
      (ev.description ? '<div class="desc">' + esc(ev.description) + '</div>' : '') +
      '<div class="meta">' +
      (at && !many ? '<div><div class="x">' + (multi(ev) ? esc(se.name) : 'Match') + '</div><div class="y">' + esc(when(at)) + '</div></div>' : '') +
      (prize ? '<div><div class="x">Prize pool</div><div class="y">' + esc(prize) + '</div></div>' : '') +
      '</div>' +
      
      '<div class="left">' + state + '</div>' +
      '</section>';
  }

  // How the prize pool is shared out (1st, 2nd …), when the organiser set it.
  function prizeCard(ev) {
    var sp = (ev.prize_splits || []).filter(function (x) { return x && x.place; });
    if (!sp.length) return '';
    return '<section class="card"><h2>Prize pool <span>' + esc(money(ev.prize_total, ev.prize_currency)) + '</span></h2><div class="prizes">' +
      sp.map(function (x, i) {
        return '<div class="pz' + (i < 3 ? ' top' + i : '') + '"><span>' + esc(x.place) + '</span><b>' + esc(x.amount != null && x.amount !== '' ? money(x.amount, ev.prize_currency) : '—') + '</b></div>';
      }).join('') + '</div></section>';
  }

  function rules(ev) {
    return ev.notes ? '<section class="card"><h2>Rules</h2><div style="white-space:pre-wrap;color:var(--soft);font-size:13.5px">' + esc(ev.notes) + '</div></section>' : '';
  }

  // The match schedule: map, when the room ID and password come (IDP), when the match starts.
  function clockOf(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return (d.getHours() % 12 || 12) + ':' + String(d.getMinutes()).padStart(2, '0') + ' ' + (d.getHours() < 12 ? 'AM' : 'PM');
  }
  var MAPN = { erangel: 'Erangel', miramar: 'Miramar', rondo: 'Rondo', sanhok: 'Sanhok', vikendi: 'Vikendi', livik: 'Livik', nusa: 'Nusa', karakin: 'Karakin', bermuda: 'Bermuda', purgatory: 'Purgatory', kalahari: 'Kalahari', nexterra: 'Nexterra' };
  function schedule(ev) {
    var ms = ev.matches || [];
    if (!ms.length) return '';
    var day = ms[0].start ? new Date(ms[0].start).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
    return '<section class="card"><h2>Schedule <span>' + esc(day) + '</span></h2><div class="sched">' + ms.map(function (m, i) {
      return '<div class="sm"><div class="smn"><b>Match ' + (i + 1) + '</b><span>' + esc(MAPN[m.map] || m.map) + '</span></div>' +
        '<div class="smt"><div><small>IDP at</small><b>' + esc(clockOf(m.idp) || '—') + '</b></div><div><small>Starts</small><b>' + esc(clockOf(m.start) || '—') + '</b></div></div></div>';
    }).join('') + '</div></section>';
  }

  // Several sessions: the team picks one first (each shows its time and whether it is open or full).
  function sessionPicker(ev, error) {
    var h = hero(ev, 0);
    if (error) h += '<div class="err">' + esc(error) + '</div>';
    h += '<section class="card"><h2>Pick your session</h2><div class="sessions">' + sessionsOf(ev).map(function (x) {
      var free = !isFull(ev, x);
      var sub = !x.open ? 'Closed' : free ? 'Open' : 'Full · waiting list';
      return '<button type="button" class="ses" data-n="' + x.n + '"' + (x.open ? '' : ' disabled') + '><b>' + esc(x.name) + '</b><span>' + esc(when(x.at)) + '</span><small>' + esc(sub) + '</small></button>';
    }).join('') + '</div></section>';
    h += prizeCard(ev) + rules(ev) + contact(ev);
    app.innerHTML = h;
    window.scrollTo(0, 0);
    $$('.ses').forEach(function (b) { b.addEventListener('click', function () { pick = Number(this.dataset.n); form(ev, null); }); });
  }



  function contact(ev) {
    if (!ev.contact) return '';
    return '<a class="btn ghost small" style="margin-bottom:12px" href="https://wa.me/' + esc(ev.contact.replace(/\D/g, '')) + '?text=' + encodeURIComponent('Hi, about ' + ev.title + ' registration') + '">Ask the organiser on WhatsApp</a>';
  }

  // The form: new team, or a team changing its details (mine).
  function form(ev, mine, error) {
    if (multi(ev) && !mine && !pick && ev.open) return sessionPicker(ev, error);
    var cur = mine ? mine.session || 1 : pick || 1;
    var own = (mine && mine.drops) || {};
    var taken = {};
    (ev.taken || []).filter(function (t) { return (t.session || 1) === cur; }).forEach(function (t) {
      if (own[t.map] && String(own[t.map]).toLowerCase() === String(t.place).toLowerCase()) return;
      taken[t.map + '|' + String(t.place).toLowerCase()] = t.slot;
    });
    var known = mine ? null : lastTeam();
    var src = mine || known;
    var hide = known ? ' kh' : '';
    var phone = (src && src.phone) || '';
    var cc = phone.indexOf('+') === 0 ? (phone.match(/^\+(91|92|880|977|94|971|966|974|60|62|63|65|1|44)/) || [])[0] || '+91' : '+91';
    var num = phone.indexOf(cc) === 0 ? phone.slice(cc.length) : phone;
    var players = (src && src.players) || [];
    var h = hero(ev, multi(ev) ? cur : 1);
    if (error) h += '<div class="err">' + esc(error) + '</div>';
    if (!ev.open && !mine) { app.innerHTML = h + schedule(ev) + prizeCard(ev) + rules(ev) + contact(ev); return; }
    if (multi(ev)) {
      var se = sess(ev, cur);
      h += '<div class="chosen"><div><b>' + esc(se.name) + '</b> · ' + esc(when(se.at)) + '</div>' + (mine ? '' : '<button type="button" class="link" id="other" style="margin:0;color:var(--act)">Change</button>') + '</div>';
    }
    h += '<form id="f" novalidate>';
    h += '<section class="card"><h2>Team</h2>';
    if (ev.ask_logo) {
      var lu = logoUrl(mine && mine.logo);
      h += '<div class="logo-pick"><label class="logo-box" id="lb">' + (lu ? '<img alt="" src="' + esc(lu) + '">' : '<span class="plus">+</span>Logo') +
        '<input type="file" id="logo" accept="image/*" hidden></label><div class="lgt">Team logo <i class="opt">optional</i><span>Shown on the slot list and posters</span></div></div>';
    }
    if (known) {
      h += '<button type="button" class="known" id="known"><span class="kt"><b>' + esc(known.team) + '</b>' + esc([known.captain, known.phone, known.players && known.players.length ? known.players.length + ' players' : ''].filter(Boolean).join(' · ')) + '</span><span class="ke">Edit</span></button>';
      h += '<div class="hint known-hint">Filled in from your last registration. Pick your drop' + (ev.ask_logo ? ' and logo' : '') + ' below.</div>';
    }
    h += '<div class="f' + hide + '"><label for="team">Team name <b class="req">*</b></label><input id="team" maxlength="30" autocomplete="off" value="' + esc(src ? src.team : '') + '"></div>';
    h += '<div class="row' + hide + '"><div class="f" style="flex:0 0 34%"><label for="tag">Tag <i class="opt">optional</i></label><input id="tag" maxlength="6" autocomplete="off" value="' + esc(src ? src.tag || '' : '') + '" placeholder="Auto"></div>' +
      '<div class="f"><label for="cap">Captain <b class="req">*</b></label><input id="cap" maxlength="30" autocomplete="off" value="' + esc(src ? src.captain : '') + '" placeholder="In-game name"></div></div>';
    // The organiser can switch the number off: then the team registers without one.
    if (ev.ask_phone !== false) h += '<div class="row' + hide + '"><div class="f cc"><label for="cc">Code</label><select id="cc">' +
      ['+91', '+92', '+880', '+977', '+94', '+971', '+966', '+974', '+60', '+62', '+63', '+65', '+1', '+44'].map(function (c) { return '<option' + (c === cc ? ' selected' : '') + '>' + c + '</option>'; }).join('') +
      '</select></div><div class="f"><label for="ph">WhatsApp number <b class="req">*</b></label><input id="ph" inputmode="tel" autocomplete="tel-national" maxlength="16" value="' + esc(num) + '"></div></div>' +
      '<div class="hint' + hide + '">Only the organiser sees your number.</div>';
    h += '</section>';
    if (ev.ask_players) {
      h += '<section class="card' + hide + '"><h2>Players <span>in-game names · optional</span></h2><div class="row" style="flex-wrap:wrap">';
      for (var i = 0; i < ev.ask_players; i++) {
        h += '<div class="f" style="flex:1 1 45%"><input class="pl" maxlength="24" autocomplete="off" placeholder="' + (i < ev.team_size ? 'Player ' + (i + 1) : 'Substitute') + '" value="' + esc(players[i] || '') + '"></div>';
      }
      h += '</div></section>';
    }
    (ev.maps || []).forEach(function (m) {
      var places = (MAPS[m] && MAPS[m].places) || [];
      h += '<section class="card"><h2>' + esc(mapName(m)) + ' drop <span>tap one · then the next map</span></h2>';
      h += '<input class="search" data-map="' + esc(m) + '" placeholder="Tap to search and pick your drop spot" autocomplete="off" value="' + esc(own[m] || '') + '">';
      h += '<div class="chips closed" data-map="' + esc(m) + '">' + places.map(function (p) {
        var t = taken[m + '|' + p.toLowerCase()];
        var on = own[m] && own[m].toLowerCase() === p.toLowerCase();
        return '<button type="button" class="chip' + (on ? ' on' : '') + '" data-place="' + esc(p) + '"' + (t != null ? ' disabled' : '') + '>' + esc(p) + (t != null ? '<small>slot ' + pad(t) + '</small>' : '') + '</button>';
      }).join('') + '</div></section>';
    });
    var proofs = (mine && mine.proofs) || {};
    (ev.tasks || []).forEach(function (t, i) {
      var v = proofs[t.id] || '';
      h += '<section class="card task" data-id="' + esc(t.id) + '" data-proof="' + esc(t.proof) + '"><h2>Entry task ' + (i + 1) + ' <span>required</span></h2>' +
        '<div style="font-size:15px;font-weight:600;margin:-4px 0 10px">' + esc(t.title) + '</div>';
      if (t.link) h += '<a class="btn ghost small" style="margin-bottom:10px" target="_blank" rel="noopener" href="' + esc(/^https?:/i.test(t.link) ? t.link : 'https://' + t.link) + '">Open ' + esc(t.link.replace(/^https?:\/\//i, '').slice(0, 40)) + '</a>';
      if (t.proof === 'tick') h += '<label class="tick"><input type="checkbox" class="pf"' + (v === 'true' ? ' checked' : '') + '> I did it</label>';
      else if (t.proof === 'screenshot') h += '<label class="shot" data-path="' + esc(v) + '">' + (v ? '\u2713 Screenshot added · tap to change' : '+ Add a screenshot as proof') + '<input type="file" accept="image/*" class="pf-file" hidden></label>';
      else h += '<input class="pf" maxlength="100" autocomplete="off" placeholder="' + esc(t.kind === 'ingame' ? 'In-game ID' : 'Your answer') + '" value="' + esc(v) + '">';
      h += '</section>';
    });
    h += schedule(ev) + prizeCard(ev) + rules(ev);
    h += '<button class="btn" id="go" type="submit">' + (mine ? 'Save changes' : 'Register team') + '</button>';
    if (mine) h += '<button class="link" type="button" id="cancel" style="color:var(--mu)">Cancel</button>';
    h += '</form>';
    h += '<div style="height:12px"></div>' + contact(ev);
    app.innerHTML = h;
    window.scrollTo(0, 0);
    wire(ev, mine, cur);
  }

  function wire(ev, mine, cur) {
    var logoPath = mine ? mine.logo : null;
    // A returning team sees one summary line; Edit (or a missing field) opens every field.
    function showAll() {
      $$('.kh').forEach(function (x) { x.classList.toggle('kh', false); });
      $$('.known, .known-hint').forEach(function (x) { x.style.display = 'none'; });
    }
    var kn = $('#known');
    if (kn) kn.addEventListener('click', function () { showAll(); $('#team').focus(); });
    var picking = null;
    var other = $('#other');
    if (other) other.addEventListener('click', function () { pick = 0; form(ev, null); });
    var shooting = [];
    $$('.pf-file').forEach(function (inp) {
      inp.addEventListener('change', function () {
        var file = this.files && this.files[0], box = this.parentNode;
        if (!file) return;
        box.firstChild.textContent = 'Uploading…';
        shooting.push(uploadPic(file, 'reg-proofs', ev.id, 1280, false).then(function (path) {
          box.dataset.path = path;
          box.firstChild.textContent = '\u2713 Screenshot added · tap to change';
        }, function (e) {
          box.firstChild.textContent = '+ Add a screenshot as proof';
          alert(says(e));
        }));
      });
    });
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
        var si = app.querySelector('.search[data-map="' + box.dataset.map + '"]');
        if (si) { si.value = was ? '' : b.dataset.place; si.blur(); }
        box.classList.add('closed');
        // Picked: move on to the next map's drop spots by itself.
        var sec = box.closest('section'), nx = sec && sec.nextElementSibling;
        if (!was && nx && nx.querySelector('.chips')) setTimeout(function () { nx.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 250);
      });
    });
    $$('.search').forEach(function (s) {
      // The drop spots show only while the team is in the search box.
      s.addEventListener('focus', function () {
        var box = app.querySelector('.chips[data-map="' + this.dataset.map + '"]');
        this.select();
        box.querySelectorAll('.chip').forEach(function (c) { c.style.display = ''; });
        box.classList.remove('closed');
        // Spare room under the page, then the search box goes to the top: the spots show above the keyboard, no scrolling.
        document.body.classList.add('kb');
        var me = this;
        setTimeout(function () { me.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 350);
      });
      s.addEventListener('blur', function () {
        setTimeout(function () { document.body.classList.remove('kb'); }, 300);
        var box = app.querySelector('.chips[data-map="' + this.dataset.map + '"]');
        setTimeout(function () { box.classList.add('closed'); }, 250);
      });
      s.addEventListener('input', function () {
        var q = this.value.trim().toLowerCase();
        app.querySelectorAll('.chips[data-map="' + this.dataset.map + '"] .chip').forEach(function (c) {
          c.style.display = !q || c.dataset.place.toLowerCase().indexOf(q) >= 0 || c.classList.contains('on') ? '' : 'none';
        });
      });
    });
    if (mine) $('#cancel').addEventListener('click', function () { status(ev, mine); });
    $$('#f input').forEach(function (i) { i.addEventListener('input', function () { i.classList.remove('bad'); }); });
    $('#f').addEventListener('submit', function (e) {
      e.preventDefault();
      var bad = null;
      [['#team', 'team_name'], ['#cap', 'captain']].forEach(function (x) {
        var el = $(x[0]);
        el.classList.toggle('bad', !el.value.trim());
        if (!el.value.trim() && !bad) bad = x[1];
      });
      var askPh = !!$('#ph');
      var digits = askPh ? $('#ph').value.replace(/\D/g, '') : '';
      if (askPh) $('#ph').classList.toggle('bad', digits.length < 8);
      if (askPh && digits.length < 8 && !bad) bad = 'phone';
      if (bad) { showAll(); showErr(says(bad)); return; }
      var proofs = {}, missing = null;
      $$('.task').forEach(function (t) {
        var kind = t.dataset.proof, v = '';
        if (kind === 'tick') v = t.querySelector('.pf').checked ? 'true' : '';
        else if (kind === 'screenshot') v = t.querySelector('.shot').dataset.path || '';
        else v = t.querySelector('.pf').value.trim();
        if (!v && !missing) missing = t.dataset.id;
        proofs[t.dataset.id] = v;
      });
      if (missing) { showErr(says('task:' + missing, ev)); return; }
      var drops = {};
      $$('.chips').forEach(function (box) { var on = box.querySelector('.chip.on'); if (on) drops[box.dataset.map] = on.dataset.place; });
      var open = null;
      $$('.chips').forEach(function (box) { if (!box.querySelector('.chip.on') && box.querySelector('.chip:not(:disabled)') && !open) open = box; });
      if (open) { open.scrollIntoView({ behavior: 'smooth', block: 'center' }); showErr('Pick your drop spot on ' + mapName(open.dataset.map) + '.'); return; }
      var go = $('#go');
      go.disabled = true;
      go.textContent = 'Sending…';
      go.classList.add('busy');
      var sent = null;
      Promise.all([picking].concat(shooting)).then(function () {
        var p = sent = {
          team: $('#team').value.trim(),
          tag: ($('#tag').value.trim() || initials($('#team').value)).slice(0, 6),
          captain: $('#cap').value.trim(),
          phone: askPh ? $('#cc').value + digits.replace(/^0+/, '') : '',
          logo: logoPath && !/^(blob:|data:)/.test(logoPath) ? logoPath : null,
          players: $$('.pl').map(function (x) { return x.value.trim(); }).filter(Boolean),
          drops: drops,
          proofs: proofs,
          session: cur,
        };
        if (DEMO && logoPath) p.logo = logoPath;
        return mine ? call('reg_edit', { p_token: mine.token, p: p }) : call('reg_submit', { p_code: ev.code, p: p });
      }).then(function (r) {
        var token = mine ? mine.token : r.token;
        remember(ev.code, token);
        keepTeam(sent);
        history.replaceState(null, '', '?e=' + encodeURIComponent(ev.code));
        return load(ev.code, token);
      }).catch(function (err) {
        go.disabled = false;
        go.classList.remove('busy');
        go.textContent = mine ? 'Save changes' : 'Register team';
        showErr(says(err, ev));
        if (String(err.message).indexOf('drop_taken:') === 0) refreshTaken(ev, mine, cur);
      });
    });
  }

  function showErr(msg) {
    var box = $('.err');
    if (!box) { box = document.createElement('div'); box.className = 'err'; app.insertBefore(box, $('#f')); }
    box.textContent = msg;
    var badField = $('input.bad');
    if (badField) { badField.focus(); badField.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    else box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  // Another team took a spot while this one was filling the form: grey it out, keep what was typed.
  function refreshTaken(ev, mine, cur) {
    call('reg_public', { p_code: ev.code }).then(function (fresh) {
      if (!fresh) return;
      var own = (mine && mine.drops) || {};
      (fresh.taken || []).filter(function (t) { return (t.session || 1) === (cur || 1); }).forEach(function (t) {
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

  // The team's own page, one compact panel: logo, name, drop spot, status, and the IDP group once approved.
  // The group link only ever arrives from the server for an approved team (reg_mine), never before.
  var STATUS = { confirmed: ['ok', 'Approved'], pending: ['wait', 'Pending approval'], waiting: ['wait', 'Pending approval'], rejected: ['no', 'Rejected'], withdrawn: ['no', 'Withdrawn'] };
  function seenGet(t) { try { return localStorage.getItem(STORE + 'seen:' + t); } catch (e) { return null; } }
  function seenSet(t, v) { try { localStorage.setItem(STORE + 'seen:' + t, v); } catch (e) { /* private mode */ } }

  // In-page popup: shown when the team opens or watches the page and finds it was approved since it last looked.
  function approvedPopup() {
    var o = document.createElement('div');
    o.className = 'pop';
    o.innerHTML = '<div class="popbox" role="dialog" aria-modal="true" aria-labelledby="pt"><div class="ic ok">\u2713</div><h2 id="pt">Your team has been approved!</h2><p>You can now access the IDP Group.</p><button class="btn" id="popok">Got it</button></div>';
    document.body.appendChild(o);
    var ok = o.querySelector('#popok');
    ok.focus();
    ok.addEventListener('click', function () { o.remove(); });
  }

  function status(ev, mine) {
    clearInterval(timer);
    var st = STATUS[mine.status] || STATUS.withdrawn;
    var maps = Object.keys(mine.drops || {});
    var drop = maps.map(function (k) { return (maps.length > 1 ? mapName(k) + ' \u00b7 ' : '') + mine.drops[k]; }).join(', ');
    var lu = logoUrl(mine.logo);
    var sub = mine.status === 'confirmed' ? (mine.slot ? 'Slot ' + pad(mine.slot) : '') : mine.status === 'waiting' ? 'You are #' + esc(mine.position) + ' in line' : '';
    var h = '<section class="panel">' +
      '<div class="who"><div class="lg2">' + (lu ? '<img alt="" src="' + esc(lu) + '">' : esc(mine.tag || initials(mine.team))) + '</div>' +
      '<div class="wn"><h1>' + esc(mine.team) + '</h1><div class="dr">' + (drop ? 'Drop: <b>' + esc(drop) + '</b>' : 'No drop spot') + '</div></div>' +
      (mine.open && STATUS[mine.status] && st[0] !== 'no' ? '<button class="edit" id="edit">Edit</button>' : '') + '</div>' +
      '<div class="stat ' + st[0] + '"><span class="dot"></span><b>' + st[1] + '</b>' + (sub ? '<span class="sub">' + sub + '</span>' : '') + '</div>';
    if (mine.status === 'confirmed' && mine.group_link) {
      h += '<div class="idp"><div class="idph">IDP group</div><button class="btn" id="copylink">Copy group link</button>' +
        (/^https?:\/\//i.test(mine.group_link) ? '<a class="open" href="' + esc(mine.group_link) + '" rel="noopener">Open group</a>' : '') + '</div>';
    } else if (mine.status === 'pending' || mine.status === 'waiting') {
      h += '<p class="lockd">The IDP group appears here once the organiser approves your team.</p>';
    }
    if (pushSupported() && (mine.status === 'pending' || mine.status === 'waiting' || mine.status === 'confirmed')) h += '<button class="btn ghost" id="pushbtn" style="margin-top:14px">Notify me about my slot</button><p class="hint" id="pushmsg" style="display:none"></p>';
    h += '</section><div class="ttl">' + esc(ev.title || '') + '</div>';
    app.innerHTML = h;
    pushButton(mine);
    window.scrollTo(0, 0);

    var cp = $('#copylink');
    if (cp) cp.addEventListener('click', function () {
      var done = function () { cp.textContent = 'Link copied'; setTimeout(function () { cp.textContent = 'Copy group link'; }, 2000); };
      if (navigator.clipboard) navigator.clipboard.writeText(mine.group_link).then(done, function () { window.prompt('Copy the group link', mine.group_link); });
      else window.prompt('Copy the group link', mine.group_link);
    });
    var ed = $('#edit');
    if (ed) ed.addEventListener('click', function () { form(ev, mine); });

    var prev = seenGet(mine.token);
    seenSet(mine.token, mine.status);
    if (mine.status === 'confirmed' && prev && prev !== 'confirmed') approvedPopup();

    if (mine.status === 'pending' || mine.status === 'waiting') {
      var check = function () {
        call('reg_mine', { p_token: mine.token }).then(function (m) {
          if (!m || m.status === mine.status) return;
          if (m.status === 'confirmed' && window.Notification && Notification.permission === 'granted') {
            notifyApproved(m.team + ' is approved!', 'You can now access the IDP Group.', location.href);
          }
          load(ev.code, mine.token);
        });
      };
      timer = setInterval(check, 10000);
      document.addEventListener('visibilitychange', function again() {
        if (!document.body.contains($('.panel'))) return document.removeEventListener('visibilitychange', again);
        if (!document.hidden) check();
      });
    }
  }

  // Phone notifications even when the page is closed: the browser's push address is saved against this team (reg_push_save)
  // and the server sends a message when the organiser's decision changes. Needs the VAPID public key below.
  var VAPID_PUBLIC = 'BLnELTMfHoc15EosXtWo44jlDibPvMBvIjpQ3EezhX6qtezISSK8s4Eu30NLvojbBES7eLZQcfeQOPlx3vKC8m8';
  function pushSupported() { return !DEMO && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
  function b64u(b64) { var p = '='.repeat((4 - b64.length % 4) % 4), r = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, function (c) { return c.charCodeAt(0); }); }
  function pushButton(mine) {
    var b = $('#pushbtn'), m = $('#pushmsg');
    if (!b) return;
    var say = function (t) { m.textContent = t; m.style.display = ''; };
    var done = function () { b.textContent = 'Notifications are on'; b.disabled = true; };
    swReady().then(function (reg) { return reg && reg.pushManager.getSubscription(); }).then(function (sub) { if (sub && Notification.permission === 'granted') done(); }).catch(function () {});
    b.addEventListener('click', function () {
      b.disabled = true;
      Notification.requestPermission().then(function (perm) {
        if (perm !== 'granted') throw new Error('Notifications are blocked for this page. Allow them in the browser settings, then tap again.');
        return swReady();
      }).then(function (reg) {
        if (!reg) throw new Error('This browser cannot show notifications.');
        return reg.pushManager.getSubscription().then(function (sub) { return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(VAPID_PUBLIC) }); });
      }).then(function (sub) {
        var j = sub.toJSON();
        return call('reg_push_save', { p_token: mine.token, p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
      }).then(done).catch(function (e) { b.disabled = false; say(e && e.message && e.message.indexOf('Notifications') === 0 ? e.message : 'Could not turn notifications on. Try again.'); });
    });
  }

  // Android Chrome refuses `new Notification()` on a page ("Illegal constructor"): it must go through a service worker.
  function swReady() {
    return 'serviceWorker' in navigator ? navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; }).catch(function () { return null; }) : Promise.resolve(null);
  }
  function notifyApproved(title, body, url) {
    var opts = { body: body, data: { url: url }, tag: 'approved', requireInteraction: true };
    swReady().then(function (reg) {
      if (reg) return reg.showNotification(title, opts);
      new Notification(title, opts);
    }).catch(function () { /* notifications blocked: the page itself still shows the approval */ });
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
      // The registration was removed by the organiser: an approved team still has its approval and its group link.
      if (token && String((e && e.message) || e).indexOf('not_found') >= 0) {
        return call('reg_mine', { p_token: token }).then(function (m) {
          if (!m) throw e;
          m.token = token;
          status({ title: m.title, code: m.code, open: false }, m);
        });
      }
      throw e;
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
          prize: null, prize_total: 150000, prize_currency: 'INR', opened: true, opens_at: null,
          prize_splits: [{ place: '1st', amount: 50000 }, { place: '2nd', amount: 30000 }, { place: '3rd', amount: 20000 }, { place: 'MVP', amount: 5000 }],
          description: 'Daily BGMI scrims · T2 and T3 teams welcome', card: 'prize',
          matches: [
            { map: 'erangel', idp: new Date(Date.now() + 25.9 * 3600e3).toISOString(), start: new Date(Date.now() + 26 * 3600e3).toISOString() },
            { map: 'miramar', idp: new Date(Date.now() + 26.4 * 3600e3).toISOString(), start: new Date(Date.now() + 26.5 * 3600e3).toISOString() },
            { map: 'rondo', idp: new Date(Date.now() + 26.9 * 3600e3).toISOString(), start: new Date(Date.now() + 27 * 3600e3).toISOString() },
          ],
          sessions: [
            { n: 1, name: '3-4 PM', at: new Date(Date.now() + 26 * 3600e3).toISOString(), open: true, confirmed: 18, waiting: 0 },
            { n: 2, name: '5-6 PM', at: new Date(Date.now() + 28 * 3600e3).toISOString(), open: true, confirmed: 25, waiting: 2 },
            { n: 3, name: '8-9 PM', at: new Date(Date.now() + 31 * 3600e3).toISOString(), open: true, confirmed: 7, waiting: 0 },
          ],
          tasks: [
            { id: 'ig', kind: 'instagram', title: 'Follow us on Instagram', link: 'instagram.com/panic.esports', proof: 'screenshot' },
            { id: 'uid', kind: 'ingame', title: 'Captain\u2019s in-game ID', link: '', proof: 'text' },
            { id: 'yt', kind: 'youtube', title: 'Subscribe on YouTube', link: 'youtube.com/@panic', proof: 'tick' },
          ],
          notes: '1. Emulators not allowed.\n2. Room ID comes 15 minutes before the match.\n3. Teaming = ban.', open: true, ask_logo: true, ask_phone: Q.get('phone') !== '0', ask_players: 5, maps: ['erangel', 'miramar', 'rondo'], unique_drops: true, auto_confirm: Q.get('auto') !== '0',
          teams: names.map(function (n, i) { return { session: 1, slot: i + 3, team: n, tag: initials(n), logo: null }; }),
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
          var ok = D.ev.auto_confirm;
          D.mine = Object.assign({ code: 'demo', status: ok ? 'confirmed' : 'pending', slot: ok ? (D.mine ? D.mine.slot : 21) : null, group_link: 'https://chat.whatsapp.com/KbR4RXEnJvZBFUcNtLNbgn', open: true }, p);
          if (fn === 'reg_submit' && ok) D.ev.teams.push({ session: p.session, slot: 21, team: p.team, tag: p.tag, logo: p.logo });
          return done({ token: 'demo', status: D.mine.status, slot: D.mine.slot });
        }
        if (fn === 'reg_mine') return done(D.mine);
        if (fn === 'reg_withdraw') { D.mine.status = 'withdrawn'; return done(D.mine); }
        fail(new Error('not_found'));
      }, 250);
    });
  }
})();
