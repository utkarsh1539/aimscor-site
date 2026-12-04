// Scorer page: a helper the organiser trusts sends each match's result and lobby screenshots (?c=<code>).
// The organiser's AimScor app reads them and saves the match. ?demo=1 shows it with sample data.
(function () {
  'use strict';
  var Q = new URLSearchParams(location.search);
  var DEMO = Q.has('demo');
  var CLOUD = window.AIMSCOR_CLOUD;
  var app = document.getElementById('app');
  var code = (Q.get('c') || '').trim().toLowerCase();
  var files = [];
  var match = 1;
  var info = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(s) { return app.querySelector(s); }
  function says(e) {
    var m = String((e && e.message) || e || '');
    return ({ not_found: 'This link is not right. Ask the organiser to send it again.', closed: 'The organiser turned this link off.', shots: 'Add the screenshots again.', match: 'Pick the match number.', too_many: 'Too many uploads. Wait a little and try again.', offline: 'No internet. Check your connection and try again.' })[m] || 'Something went wrong. Try again.';
  }
  function call(fn, args) {
    if (DEMO) return demo(fn, args);
    if (!CLOUD) return Promise.reject(new Error('not_found'));
    return fetch(CLOUD.url + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: CLOUD.key, Authorization: 'Bearer ' + CLOUD.key, 'Content-Type': 'application/json' }, body: JSON.stringify(args) })
      .then(function (r) { return r.text().then(function (t) { var j = t ? JSON.parse(t) : null; if (!r.ok) throw new Error((j && j.message) || 'error'); return j; }); }, function () { throw new Error('offline'); });
  }
  // Screenshots go up at 1600 px on the long side: exactly what the app's reader reads at (it scales every
  // screenshot to 1600 wide), so no digit is lost, and half the size of before, so sending and scanning are quicker.
  function upload(file) {
    return new Promise(function (done, fail) {
      var img = new Image();
      img.onload = function () {
        var k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        c.toBlob(function (blob) {
          var path = info.id + '/m' + match + '-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + Math.random().toString(36).slice(2)) + '.jpg';
          if (DEMO) return setTimeout(function () { done(path); }, 300);
          fetch(CLOUD.url + '/storage/v1/object/scorer-shots/' + path, { method: 'POST', headers: { apikey: CLOUD.key, Authorization: 'Bearer ' + CLOUD.key, 'Content-Type': 'image/jpeg' }, body: blob })
            .then(function (r) { if (r.ok) done(path); else fail(new Error('shots')); }, function () { fail(new Error('offline')); });
        }, 'image/jpeg', 0.9);
      };
      img.onerror = function () { fail(new Error('shots')); };
      img.src = URL.createObjectURL(file);
    });
  }

  // ---------------------------------------------------------- kept on this phone (not on the website)
  // Every sent match's screenshots stay in this browser, so a match can be sent again (e.g. only M1) or deleted.
  function db() {
    return new Promise(function (done, fail) {
      if (!window.indexedDB) return fail(new Error('no storage'));
      var r = indexedDB.open('aimscor-scorer', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('shots'); };
      r.onsuccess = function () { done(r.result); };
      r.onerror = function () { fail(r.error); };
    });
  }
  function store(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (done, fail) {
        var tx = d.transaction('shots', mode), req = fn(tx.objectStore('shots'));
        tx.oncomplete = function () { done(req && req.result); };
        tx.onerror = function () { fail(tx.error); };
      });
    });
  }
  function keyOf(m) { return code + ':' + m; }
  function keep(m, blobs) { return store('readwrite', function (s) { return s.put(blobs, keyOf(m)); }).catch(function () {}); }
  function kept(m) { return store('readonly', function (s) { return s.get(keyOf(m)); }).catch(function () { return null; }); }
  function forgetMatch(m) { return store('readwrite', function (s) { return s.delete(keyOf(m)); }).catch(function () {}); }
  function keptList() {
    return store('readonly', function (s) { return s.getAllKeys(); }).then(function (ks) {
      return (ks || []).filter(function (k) { return String(k).indexOf(code + ':') === 0; }).map(function (k) { return Number(String(k).split(':')[1]); });
    }).catch(function () { return []; });
  }
  var onPhone = [];

  // Sends one match's screenshots (picked files or kept pictures) and keeps them on this phone.
  function sendMatch(m, blobs, bar) {
    var n = 0, was = match;
    match = m;
    return Promise.all(blobs.map(function (b) { return upload(b).then(function (p) { n++; if (bar) bar.firstChild.style.width = Math.round((n / blobs.length) * 100) + '%'; return p; }); }))
      .then(function (paths) { match = was; return call('score_add', { p_code: code, p_match: m, p_paths: paths }); })
      .then(function () { return keep(m, blobs); })
      .then(function () { return Promise.all([call('score_public', { p_code: code }), keptList()]); })
      .then(function (r) { info = r[0]; onPhone = r[1]; });
  }

  function render(msg, ok) {
    var sent = info.uploads || [];
    var done = {};
    sent.forEach(function (u) { done[u.match] = (done[u.match] || 0) + u.count; });
    var h = '<section class="hero"><h1>' + esc(info.title) + '</h1><div class="by">Scorer link · send each match’s screenshots</div></section>';
    if (msg) h += '<div class="' + (ok ? 'note' : 'err') + '"' + (ok ? ' style="background:#14261b;border-color:#275c38;color:#bbf7d0"' : '') + '>' + esc(msg) + '</div>';
    if (!info.active) { app.innerHTML = h + '<div class="win"><div class="ic no">✕</div><h1>This link is turned off</h1></div>'; return; }
    h += '<section class="card"><h2>Match</h2><div class="step"><button id="minus">−</button><b>' + match + '</b><button id="plus">+</button></div>' +
      (done[match] ? '<div class="hint" style="text-align:center;margin:4px 0 0">' + done[match] + ' screenshot' + (done[match] === 1 ? '' : 's') + ' already sent for this match</div>' : '') + '</section>';
    h += '<section class="card"><h2>Screenshots <span>results + lobby</span></h2>' +
      '<div class="hint" style="margin:0 0 8px 2px">Add the result screens (every page) and the lobby / team list, like the organiser would scan them.</div>' +
      '<div class="thumbs">' + files.map(function (f, i) { return '<div><img alt="" src="' + f.url + '"><button data-i="' + i + '" aria-label="Remove">✕</button></div>'; }).join('') + '</div>' +
      '<label class="shot">+ Add screenshots<input type="file" id="pick" accept="image/*" multiple hidden></label>' +
      '<div class="bar" id="bar" hidden><i></i></div></section>';
    h += '<button class="btn" id="send"' + (files.length ? '' : ' disabled') + '>Send match ' + match + ' to the organiser</button>';
    var ms = {};
    Object.keys(done).forEach(function (m) { ms[m] = 1; });
    onPhone.forEach(function (m) { ms[m] = 1; });
    var list = Object.keys(ms).map(Number).sort(function (a, b) { return a - b; });
    if (list.length) {
      h += '<section class="card" style="margin-top:12px"><h2>Sent <span>kept on this phone</span></h2>' + list.map(function (m) {
        var used = sent.filter(function (u) { return u.match === m && u.used; }).length;
        var here = onPhone.indexOf(m) >= 0;
        var st = done[m] ? (used ? 'scanned \u2713' : 'waiting for the organiser') : 'not sent';
        return '<div class="sent" style="align-items:center;gap:8px"><span style="flex:1"><b>M' + m + '</b> <span style="color:' + (used ? 'var(--ok)' : 'var(--mu)') + ';font-size:12.5px">' + st + '</span></span>' +
          (here ? '<button class="chip" data-again="' + m + '">Send again</button><button class="chip" data-del="' + m + '" style="color:var(--err)">Delete</button>' : '') + '</div>';
      }).join('') + '<div class="hint" style="margin:8px 0 0 2px">Did the organiser miss a match? Tap Send again for that match only. Delete removes it from this phone.</div></section>';
    }
    app.innerHTML = h;
    $('#minus').onclick = function () { match = Math.max(1, match - 1); render(); };
    $('#plus').onclick = function () { match = Math.min(50, match + 1); render(); };
    $('#pick').onchange = function () {
      Array.prototype.forEach.call(this.files || [], function (f) { if (files.length < 12) files.push({ file: f, url: URL.createObjectURL(f) }); });
      render();
    };
    Array.prototype.forEach.call(app.querySelectorAll('.thumbs button'), function (b) { b.onclick = function () { files.splice(Number(this.dataset.i), 1); render(); }; });
    $('#send').onclick = function () {
      var btn = this, bar = $('#bar'), m = match;
      btn.disabled = true; btn.textContent = 'Sending…'; bar.hidden = false;
      sendMatch(m, files.map(function (f) { return f.file; }), bar)
        .then(function () { files = []; match = m + 1; render('Match ' + m + ' sent. The organiser\u2019s app reads it and updates the points table.', true); })
        .catch(function (e) { render(says(e)); });
    };
    Array.prototype.forEach.call(app.querySelectorAll('[data-again]'), function (b) {
      b.onclick = function () {
        var m = Number(this.dataset.again);
        this.disabled = true; this.textContent = 'Sending…';
        kept(m).then(function (blobs) {
          if (!blobs || !blobs.length) throw new Error('shots');
          return sendMatch(m, blobs, null);
        }).then(function () { render('Match ' + m + ' sent again.', true); }, function (e) { render(says(e)); });
      };
    });
    Array.prototype.forEach.call(app.querySelectorAll('[data-del]'), function (b) {
      b.onclick = function () {
        var m = Number(this.dataset.del);
        if (!confirm('Delete match ' + m + ' screenshots from this phone?')) return;
        forgetMatch(m).then(keptList).then(function (l) { onPhone = l; render(); });
      };
    });
  }

  function start() {
    if (!code) { app.innerHTML = '<div class="win"><div class="ic no">!</div><h1>Open the scorer link the organiser sent you.</h1></div>'; return; }
    call('score_public', { p_code: code }).then(function (j) {
      if (!j) throw new Error('not_found');
      info = j;
      return keptList().then(function (l) { onPhone = l; return j; });
    }).then(function (j) {
      var last = 0;
      (j.uploads || []).forEach(function (u) { last = Math.max(last, u.match); });
      match = last + 1;
      render();
    }).catch(function (e) { app.innerHTML = '<div class="win"><div class="ic no">!</div><h1>' + esc(says(e)) + '</h1></div>'; });
  }

  var D;
  function demo(fn, args) {
    D = D || { id: 'demo', title: '1-3PM Scrims', active: true, uploads: [{ match: 1, count: 3, at: new Date().toISOString(), used: true }] };
    return new Promise(function (done) {
      setTimeout(function () {
        if (fn === 'score_add') { D.uploads.push({ match: args.p_match, count: args.p_paths.length, at: new Date().toISOString(), used: false }); return done('x'); }
        done(D);
      }, 200);
    });
  }
  start();
})();
