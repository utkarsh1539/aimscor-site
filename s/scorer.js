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
  // Screenshots go up as they are (only made smaller when very large), so the reader sees every digit.
  function upload(file) {
    return new Promise(function (done, fail) {
      var img = new Image();
      img.onload = function () {
        var k = Math.min(1, 2400 / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        c.toBlob(function (blob) {
          var path = info.id + '/m' + match + '-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + Math.random().toString(36).slice(2)) + '.jpg';
          if (DEMO) return setTimeout(function () { done(path); }, 300);
          fetch(CLOUD.url + '/storage/v1/object/scorer-shots/' + path, { method: 'POST', headers: { apikey: CLOUD.key, Authorization: 'Bearer ' + CLOUD.key, 'Content-Type': 'image/jpeg' }, body: blob })
            .then(function (r) { if (r.ok) done(path); else fail(new Error('shots')); }, function () { fail(new Error('offline')); });
        }, 'image/jpeg', 0.92);
      };
      img.onerror = function () { fail(new Error('shots')); };
      img.src = URL.createObjectURL(file);
    });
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
    if (sent.length) {
      h += '<section class="card" style="margin-top:12px"><h2>Sent</h2>' + Object.keys(done).sort(function (a, b) { return a - b; }).map(function (m) {
        var used = sent.filter(function (u) { return String(u.match) === m && u.used; }).length;
        return '<div class="sent"><span>Match ' + esc(m) + '</span><span style="color:' + (used ? 'var(--ok)' : 'var(--mu)') + '">' + done[m] + ' shots · ' + (used ? 'scanned ✓' : 'waiting for the organiser') + '</span></div>';
      }).join('') + '</section>';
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
      var btn = this, bar = $('#bar'), n = 0;
      btn.disabled = true; btn.textContent = 'Sending…'; bar.hidden = false;
      Promise.all(files.map(function (f) { return upload(f.file).then(function (p) { n++; bar.firstChild.style.width = Math.round((n / files.length) * 100) + '%'; return p; }); }))
        .then(function (paths) { return call('score_add', { p_code: code, p_match: match, p_paths: paths }); })
        .then(function () { return call('score_public', { p_code: code }); })
        .then(function (fresh) { info = fresh; var m = match; files = []; match = m + 1; render('Match ' + m + ' sent. The organiser’s app reads it and updates the points table.', true); })
        .catch(function (e) { render(says(e)); });
    };
  }

  function start() {
    if (!code) { app.innerHTML = '<div class="win"><div class="ic no">!</div><h1>Open the scorer link the organiser sent you.</h1></div>'; return; }
    call('score_public', { p_code: code }).then(function (j) {
      if (!j) throw new Error('not_found');
      info = j;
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
