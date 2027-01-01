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
  // Same rules as the app (src/logic/drop-maps.ts): names without case and accents, renamed places under today's name.
  function plain(v) { return String(v || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function nowName(map, name) { var o = MAPS[map] && MAPS[map].old; return (o && o[plain(name)]) || name; }
  function placeAt(map, name, point) {
    if (point && point.n === name) return [point.x, point.y];
    var m = MAPS[map] || { places: [] }, want = plain(nowName(map, name));
    for (var i = 0; i < m.places.length; i++) if (plain(m.places[i]) === want) return m.at[i];
    return null;
  }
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
  function keepTeam(p, points) {
    try { localStorage.setItem(STORE + 'team', JSON.stringify({ team: p.team, tag: p.tag, captain: p.captain, phone: p.phone || (lastTeam() || {}).phone || '', players: p.players, drops: Object.assign({}, (lastTeam() || {}).drops, p.drops), points: Object.assign({}, (lastTeam() || {}).points, points) })); } catch (e) { /* private mode */ }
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
      '<div class="by">' + esc([ev.org && 'by ' + ev.org, ev.game === 'FREEFIRE' ? 'Free Fire' : ev.game, ev.team_size === 4 ? 'Squad' : ev.team_size === 2 ? 'Duo' : ev.team_size === 1 ? 'Solo' : ''].filter(Boolean).join(' · ')) + '</div>' +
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
    var known = mine ? null : lastTeam();
    // The team's spots: its saved ones when editing, else those of its last registration.
    var from = mine || known || {};
    spots = {}; takenBy = {};
    (ev.maps || []).forEach(function (m) {
      var n = from.drops && from.drops[m];
      if (n) spots[m] = { n: nowName(m, n), p: (from.points && from.points[m] && from.points[m].n === n && from.points[m]) || null };
      takenBy[m] = [];
    });
    var lost = [];
    (ev.taken || []).filter(function (t) { return (t.session || 1) === cur; }).forEach(function (t) {
      if (own[t.map] && plain(own[t.map]) === plain(t.place)) return;
      if (takenBy[t.map]) takenBy[t.map].push({ n: nowName(t.map, t.place), slot: t.slot });
    });
    (ev.maps || []).forEach(function (m) {
      if (spots[m] && isTaken(m, spots[m].n)) { lost.push(spots[m].n + ' on ' + mapName(m)); delete spots[m]; }
    });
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
      h += '<div class="hint known-hint">Filled in from your last registration. Check your drops' + (ev.ask_logo ? ' and add the logo' : '') + ' below.</div>';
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
    if ((ev.maps || []).length) {
      h += '<section class="card"><h2>Where do you drop? <span>optional</span></h2>';
      if (lost.length) h += '<div class="note">' + esc(lost.join(', ')) + (lost.length > 1 ? ' are' : ' is') + ' taken by another team. Pick another spot.</div>';
      if (known && Object.keys(spots).length) h += '<div class="again">\u2713 Filled from your last registration. Tap Change to move.</div>';
      h += ev.maps.map(function (m) { return '<button type="button" class="drop" data-map="' + esc(m) + '"></button>'; }).join('') + '</section>';
    }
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
    $$('.drop').forEach(function (b) {
      paintDrop(b);
      b.addEventListener('click', function () { pickDrop(b.dataset.map, function () { paintDrop(b); }); });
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
      var drops = {}, points = {};
      $$('.drop').forEach(function (b) {
        var m = b.dataset.map, at = spots[m];
        if (!at) return; // a drop spot is optional
        drops[m] = at.n;
        if (at.p) points[m] = at.p;
      });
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
        keepTeam(sent, points);
        justRegistered = !mine;
        history.replaceState(null, '', '?e=' + encodeURIComponent(ev.code));
        // The team is registered already: without the point only the pin is missing, the spot's name is saved.
        var pins = (mine && mine.points) || Object.keys(points).length ? call('reg_drop_points', { p_token: token, p_points: points }).catch(function () {}) : Promise.resolve();
        return pins.then(function () { return load(ev.code, token); });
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

  // ------------------------------------------------------------ the drop map

  // spots[map] = { n: name, p: point of a spot of the team's own or null }; takenBy[map] = [{ n, slot }].
  var spots = {}, takenBy = {};
  function isTaken(m, n) { return (takenBy[m] || []).filter(function (t) { return plain(t.n) === plain(n); })[0]; }
  function pinSvg(h) { return '<svg class="pin" aria-hidden="true" width="' + h * 0.74 + '" height="' + h + '" viewBox="0 0 74 100"><path d="M37 98C31 80 2 64 2 37a35 35 0 1 1 70 0c0 27-29 43-35 61z" fill="#9333ea" stroke="#fff" stroke-width="3"/><circle cx="37" cy="37" r="15" fill="#fff"/></svg>'; }

  // One map's button on the form: the piece of map around the spot, its name, Change.
  function paintDrop(b) {
    var m = b.dataset.map, d = spots[m], at = d && placeAt(m, d.n, d.p), w = b.clientWidth || 340, h = 140, size = at ? w * 2.2 : w, x = at ? at[0] : 50, y = at ? at[1] : 50;
    b.style.backgroundImage = 'url(maps/' + m + '.jpg)';
    b.style.backgroundSize = size + 'px ' + size + 'px';
    b.style.backgroundPosition = (w / 2 - x * size / 100) + 'px ' + (h * 0.46 - y * size / 100) + 'px';
    b.innerHTML = (at ? pinSvg(38) : '') + '<span class="bar"><span><small>' + esc(mapName(m)) + '</small><b>' + esc(d ? d.n : 'No spot yet') + '</b></span><i>' + (d ? 'Change' : 'Pick on the map') + '</i></span>';
  }

  // Full screen: the map moves under a fixed pin. On a known place the button uses it; anywhere else the team names its spot.
  function pickDrop(m, done) {
    var M = MAPS[m] || { places: [], at: [] }, d = spots[m], at = d && placeAt(m, d.n, d.p);
    var c = at ? at.slice() : [50, 50], z = at ? 2.5 : 1.15, name = d && M.places.indexOf(d.n) < 0 ? d.n : '', last = null, back = document.activeElement;
    var el = document.createElement('div');
    el.className = 'pick';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', mapName(m) + ' drop');
    el.innerHTML = '<div class="stage"><div class="map" style="background-image:url(maps/' + esc(m) + '.jpg)">' +
      M.at.map(function (p, i) { return '<i' + (isTaken(m, M.places[i]) ? ' class="tk"' : '') + ' style="left:' + p[0] + '%;top:' + p[1] + '%"></i>'; }).join('') +
      (takenBy[m] || []).map(function (t) { var p = placeAt(m, t.n); return p && t.slot ? '<em style="left:' + p[0] + '%;top:' + p[1] + '%">' + pad(t.slot) + '</em>' : ''; }).join('') +
      '</div>' + pinSvg(74) + '<div class="zoom"><button type="button" aria-label="Zoom in">+</button><button type="button" aria-label="Zoom out">\u2212</button></div></div>' +
      '<div class="find"><div><button type="button" class="bk" aria-label="Back">\u2039</button><input id="find" autocomplete="off" placeholder="Search ' + esc(mapName(m)) + '"></div><div class="found" hidden></div></div><div class="sheet"></div>';
    document.body.appendChild(el);
    document.body.classList.add('picking');
    var st = el.querySelector('.stage'), mp = el.querySelector('.map'), sh = el.querySelector('.sheet'), q = el.querySelector('#find'), list = el.querySelector('.found');
    function lay() {
      var s = st.clientWidth * z;
      c = c.map(function (v) { return Math.min(100, Math.max(0, v)); });
      mp.style.width = mp.style.height = s + 'px';
      mp.style.left = st.clientWidth / 2 - c[0] * s / 100 + 'px';
      mp.style.top = st.clientHeight * 0.52 - c[1] * s / 100 + 'px';
    }
    function nearest(x, y) {
      var best = -1, far = 1e9;
      M.at.forEach(function (p, i) { var g = Math.hypot(p[0] - x, p[1] - y); if (g < far) { far = g; best = i; } });
      return [best, far];
    }
    // The phone's Back button closes the map, not the page with the filled-in form.
    history.pushState({ pick: 1 }, '');
    function gone() { window.removeEventListener('popstate', gone); window.removeEventListener('resize', lay); el.remove(); document.body.classList.remove('picking'); if (back) back.focus({ preventScroll: true }); }
    function close() { gone(); history.back(); }
    window.addEventListener('popstate', gone);
    function use(n, p) { spots[m] = { n: n, p: p }; close(); done(); }
    // The sheet is drawn again only when the pin reaches another place, so typing is never interrupted.
    function info() {
      var n = nearest(c[0], c[1]), on = n[0] >= 0 && n[1] < 1.6, place = M.places[n[0]] || '', id = (on ? '' : '~') + place;
      if (id === last) return;
      last = id;
      var by = on && isTaken(m, place);
      if (on) {
        sh.innerHTML = '<b>' + esc(place) + '</b><p' + (by ? ' class="no"' : '') + '>' + (by ? 'Taken' + (by.slot ? ' by slot ' + pad(by.slot) : '') : 'Free') + '</p><button type="button" class="btn"' + (by ? ' disabled' : '') + '>' + (by ? 'Pick another spot' : 'Use ' + esc(place)) + '</button>';
        sh.querySelector('.btn').onclick = function () { use(place, null); };
      } else {
        sh.innerHTML = '<p>' + (place ? 'Near ' + esc(place) : '') + '</p><input id="own" maxlength="24" autocomplete="off" aria-label="Name this spot" placeholder="Name this spot" value="' + esc(name) + '"><p class="no" hidden>That name is taken by another team.</p><button type="button" class="btn">Mark here</button>';
        var inp = sh.querySelector('#own'), ok = sh.querySelector('.btn'), no = sh.querySelector('.no');
        var check = function () { name = inp.value; no.hidden = !isTaken(m, name.trim()); ok.disabled = !name.trim() || !no.hidden; };
        inp.oninput = check;
        inp.onkeydown = function (e) { if (e.key === 'Enter' && !ok.disabled) ok.click(); };
        ok.onclick = function () { var v = name.trim(); use(v, { n: v, x: Math.round(c[0] * 10) / 10, y: Math.round(c[1] * 10) / 10 }); };
        check();
      }
      lay();
    }
    function go(i) { c = M.at[i].slice(); z = Math.max(z, 2.3); lay(); info(); }
    function zoom(k) { z = Math.min(5, Math.max(0.95, z * k)); lay(); }
    var fingers = {}, moved = 0, gap = 0;
    st.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button')) return;
      try { st.setPointerCapture(e.pointerId); } catch (x) { /* old browser */ }
      if (!Object.keys(fingers).length) moved = 0;
      fingers[e.pointerId] = [e.clientX, e.clientY];
      gap = 0;
      if (document.activeElement) document.activeElement.blur();
    });
    st.addEventListener('pointermove', function (e) {
      var f = fingers[e.pointerId];
      if (!f) return;
      var dx = e.clientX - f[0], dy = e.clientY - f[1], ids = Object.keys(fingers), s = st.clientWidth * z;
      moved += Math.abs(dx) + Math.abs(dy);
      fingers[e.pointerId] = [e.clientX, e.clientY];
      c = [c[0] - dx / s * 100 / ids.length, c[1] - dy / s * 100 / ids.length];
      if (ids.length === 2) {
        var a = fingers[ids[0]], b = fingers[ids[1]], g = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (gap) z = Math.min(5, Math.max(0.95, z * g / gap));
        gap = g;
      }
      lay(); info();
    });
    function up(e) {
      if (!fingers[e.pointerId]) return;
      delete fingers[e.pointerId];
      gap = 0;
      if (e.type !== 'pointerup' || moved > 8) return;
      // A tap brings that spot under the pin; close to a place it means the place.
      var r = mp.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 100, y = (e.clientY - r.top) / r.height * 100, n = nearest(x, y);
      if (n[1] < 26 / r.width * 100) go(n[0]); else { c = [x, y]; lay(); info(); }
    }
    st.addEventListener('pointerup', up);
    st.addEventListener('pointercancel', up);
    st.addEventListener('wheel', function (e) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 0.87); }, { passive: false });
    var zb = el.querySelectorAll('.zoom button');
    zb[0].onclick = function () { zoom(1.4); };
    zb[1].onclick = function () { zoom(1 / 1.4); };
    el.querySelector('.bk').onclick = close;
    el.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    function search() {
      var v = plain(q.value);
      list.innerHTML = M.places.map(function (p, i) { return [p, i]; }).filter(function (p) { return plain(p[0]).indexOf(v) >= 0; }).sort(function (a, b) { return a[0].localeCompare(b[0]); })
        .map(function (p) { var t = isTaken(m, p[0]); return '<button type="button" data-i="' + p[1] + '">' + esc(p[0]) + (t ? '<small>' + (t.slot ? 'Slot ' + pad(t.slot) : 'Taken') + '</small>' : '') + '</button>'; }).join('');
      list.hidden = !list.innerHTML;
    }
    q.onfocus = q.oninput = search;
    q.onblur = function () { setTimeout(function () { list.hidden = true; }, 150); };
    list.onmousedown = function (e) { e.preventDefault(); };
    list.onclick = function (e) { var b = e.target.closest('button'); if (b) { go(Number(b.dataset.i)); q.value = ''; q.blur(); list.hidden = true; } };
    window.addEventListener('resize', lay);
    lay(); info();
  }

  // Another team took a spot while this one was filling the form: grey it out, keep what was typed.
  function refreshTaken(ev, mine, cur) {
    call('reg_public', { p_code: ev.code }).then(function (fresh) {
      if (!fresh) return;
      var own = (mine && mine.drops) || {};
      Object.keys(takenBy).forEach(function (m) { takenBy[m] = []; });
      (fresh.taken || []).filter(function (t) { return (t.session || 1) === (cur || 1); }).forEach(function (t) {
        if (own[t.map] && plain(own[t.map]) === plain(t.place)) return;
        if (takenBy[t.map]) takenBy[t.map].push({ n: nowName(t.map, t.place), slot: t.slot });
      });
      $$('.drop').forEach(function (b) { var m = b.dataset.map; if (spots[m] && isTaken(m, spots[m].n)) delete spots[m]; paintDrop(b); });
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
    if (pushFits(mine)) h += '<div id="alerts"></div>';
    h += '</section><div class="ttl">' + esc(ev.title || '') + '</div>';
    app.innerHTML = h;
    alerts(ev, mine);
    window.scrollTo(0, 0);

    var cp = $('#copylink');
    if (cp) cp.addEventListener('click', function () {
      var done = function () { cp.textContent = 'Link copied'; setTimeout(function () { cp.textContent = 'Copy group link'; }, 2000); };
      if (navigator.clipboard) navigator.clipboard.writeText(mine.group_link).then(done, function () { window.prompt('Copy the group link', mine.group_link); });
      else window.prompt('Copy the group link', mine.group_link);
    });
    var ed = $('#edit');
    if (ed) ed.addEventListener('click', function () {
      ed.disabled = true;
      // Where its own spots are; when that can't be read the names are still there, and saving leaves the points alone.
      call('reg_drop_points', { p_token: mine.token }).then(function (p) { mine.points = p || {}; }, function () {}).then(function () { form(ev, mine); });
    });

    var prev = seenGet(mine.token);
    seenSet(mine.token, mine.status);
    if (mine.status === 'confirmed' && prev && prev !== 'confirmed') approvedPopup();

    if (mine.status === 'pending' || mine.status === 'waiting') {
      var check = function () {
        call('reg_mine', { p_token: mine.token }).then(function (m) {
          if (!m || m.status === mine.status) return;
          // With notifications on, the server's message comes anyway.
          if (m.status === 'confirmed' && !pushOn && window.Notification && Notification.permission === 'granted') {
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

  // Phone notifications even when the page is closed (push.js): saved against this team, sent when the organiser decides.
  var PUSH = window.aimscorPush || { supported: function () { return false; }, worker: function () { return Promise.resolve(null); } }; // an old saved copy of the page has no push.js
  var pushOn = false, justRegistered = false;
  function pushFits(mine) { return !DEMO && PUSH.supported() && (mine.status === 'pending' || mine.status === 'waiting' || mine.status === 'confirmed'); }
  // Two kinds: what happens to this team, and the organiser's messages about new scrims (only after this phone said yes to them).
  function alerts(ev, mine) {
    var first = justRegistered, box = $('#alerts'), key = STORE + 'noslot-' + ev.code;
    justRegistered = false;
    pushOn = false;
    if (!box) return;
    var kinds = [
      { id: 'slot', title: 'IDP group and my slot', sub: 'Approved, slot changes, event messages' },
      { id: 'new', title: 'New scrims from ' + (ev.org || ev.title || 'this organiser'), sub: 'At most 2 a day. Turn off any time.' }];
    var save = function (s, want) {
      return call('reg_alerts', { p_token: mine.token, p_endpoint: s.endpoint, p_p256dh: s.p256dh, p_auth: s.auth, p_slot: want.slot, p_new: want.new })
        .then(function (is) {
          // Remembered, so that opening the page does not switch it on again.
          try { if (is.slot) localStorage.removeItem(key); else localStorage.setItem(key, '1'); } catch (e) { /* private window */ }
          pushOn = is.slot;
          rows(is);
        });
    };
    var ask = function () { return PUSH.offer('Allow notifications for the IDP group', (mine.status === 'confirmed' ? 'You get a message when your slot or match changes' : 'When your team is approved, you get a message that takes you to the IDP group') + ', even when the browser is closed.',
      function (s) { return save(s, { slot: true, new: true }); }, { title: kinds[0].title, sub: kinds[0].sub, more: '+ ' + kinds[1].title + ', max 2 a day' }); };
    var button = function () {
      box.innerHTML = '<button class="btn ghost" id="pushbtn" style="margin-top:14px">Allow notifications for the IDP group</button>';
      $('#pushbtn').addEventListener('click', ask);
    };
    var rows = function (is) {
      box.innerHTML = '<div class="togs"></div><p class="hint" id="pushmsg" role="alert" style="display:none"></p>'
        // The server already marks every message urgent; what a phone does to its browser only its owner can change.
        + (/Android/.test(navigator.userAgent) ? '<p class="hint" id="battery">Battery saver on? Open phone Settings → Apps → your browser → Battery and choose Unrestricted (or No restrictions), so alerts come on time.</p>' : '');
      kinds.forEach(function (k) {
        var row = PUSH.toggle({ id: k.id, title: k.title, sub: k.sub, on: is[k.id] }, function (row) {
          var want = { slot: null, new: null };
          want[k.id] = row.on;
          row.el.disabled = true;
          PUSH.turnOn(function (s) { return save(s, want); }).catch(function (e) {
            row.el.disabled = false; row.set(!row.on);
            $('#pushmsg').textContent = e.message; $('#pushmsg').style.display = '';
          });
        });
        box.firstChild.appendChild(row.el);
      });
    };
    button();
    if (Notification.permission !== 'granted') { if (first && Notification.permission === 'default') ask(); return; }
    // Allowed before (for another team): this team's own alerts are added without asking again, unless they were switched off here.
    var off = false;
    try { off = !!localStorage.getItem(key); } catch (e) { /* private window */ }
    PUSH.turnOn(function (s) { return save(s, { slot: off ? null : true, new: null }); }).catch(function () {});
  }

  function notifyApproved(title, body, url) {
    var opts = { body: body, data: { url: url }, tag: 'approved', requireInteraction: true };
    PUSH.worker().then(function (reg) {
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
  var stop = Q.get('stop');
  if (stop) { // "Stop these" on an organiser's message
    call('reg_unfollow', { p_id: stop }).then(function () {
      app.innerHTML = '<div class="win"><div class="ic">✓</div><h1>Stopped. This organiser’s messages about new scrims no longer come to this phone.</h1><a class="btn ghost" href="?e=' + encodeURIComponent(code) + '">Open the registration</a></div>';
    }).catch(function (e) { app.innerHTML = '<div class="win"><div class="ic no">!</div><h1>' + esc(says(e)) + '</h1></div>'; });
  } else if (token && !code) {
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
        if (fn === 'reg_drop_points') { if (args.p_points) D.points = args.p_points; return done(D.points || {}); }
        if (fn === 'reg_withdraw') { D.mine.status = 'withdrawn'; return done(D.mine); }
        fail(new Error('not_found'));
      }, 250);
    });
  }
})();
