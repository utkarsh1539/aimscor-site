// Notifications from the browser, shared by the team page (j/) and the scorer page (s/). The browser's push address is
// saved on the server by the page (save); the server then sends messages also when the page is closed.
window.aimscorPush = (function () {
  'use strict';
  // The public half of the key the server signs with (VAPID_PUBLIC_KEY there). Not a secret.
  var KEY = 'BOBRcGzgfU9LSTCGenct9vk6uru5voH9aySpmpSb2T-_uxANwylxFS__777bFsxHFk3gt-ajThSMmpRUrsFxXfo';
  var SW = document.currentScript.src.replace(/push\.js.*$/, 'sw.js');
  var BLOCKED = 'Notifications are blocked for this page. Allow them in the browser settings, then tap again.';

  function supported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
  function bytes(b64) { var p = '='.repeat((4 - b64.length % 4) % 4), r = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, function (c) { return c.charCodeAt(0); }); }
  // Android Chrome refuses `new Notification()` on a page: it must go through a service worker.
  function worker() {
    if (!('serviceWorker' in navigator)) return Promise.resolve(null);
    return navigator.serviceWorker.register(SW).then(function (reg) {
      var w = reg.active || reg.waiting || reg.installing;
      if (reg.active || !w) return reg;
      return new Promise(function (done) { w.addEventListener('statechange', function () { if (w.state === 'activated') done(reg); }); });
    }).catch(function () { return null; });
  }
  /** Asks for permission (needs a tap), then save({endpoint, p256dh, auth}). Rejects with a message to show. */
  function turnOn(save) {
    return Notification.requestPermission().then(function (p) {
      if (p !== 'granted') throw new Error(BLOCKED);
      return worker();
    }).then(function (reg) {
      if (!reg) throw new Error('nope');
      return reg.pushManager.getSubscription().then(function (sub) {
        // Made with an older key: the server can no longer send to it.
        var k = sub && sub.options && sub.options.applicationServerKey;
        return k && String(new Uint8Array(k)) !== String(bytes(KEY)) ? sub.unsubscribe().then(function () { return null; }) : sub;
      }).then(function (sub) { return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(KEY) }); });
    }).then(function (sub) {
      var j = sub.toJSON();
      return save({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
    }).catch(function (e) { throw new Error(e && e.message === BLOCKED ? BLOCKED : 'Could not turn notifications on. Try again.'); });
  }
  /** The pop-up that offers it. The browser's own question comes only after a tap on Allow. */
  function offer(title, body, save) {
    return new Promise(function (done) {
      var o = document.createElement('div');
      o.className = 'pop';
      o.innerHTML = '<div class="popbox" role="dialog" aria-modal="true" aria-labelledby="pn"><div class="ic bell"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg></div><h2 id="pn"></h2><p></p><button class="btn" id="pyes">Allow notifications</button><button class="btn ghost" id="pno">Not now</button></div>';
      o.querySelector('h2').textContent = title;
      var p = o.querySelector('p'), yes = o.querySelector('#pyes'), no = o.querySelector('#pno');
      p.textContent = body;
      var close = function (on) { document.removeEventListener('keydown', esc); o.remove(); done(on); };
      var esc = function (e) { if (e.key === 'Escape') close(false); };
      document.addEventListener('keydown', esc);
      no.addEventListener('click', function () { close(false); });
      yes.addEventListener('click', function () {
        yes.disabled = true;
        turnOn(save).then(function () { close(true); }, function (e) { yes.disabled = false; p.textContent = e.message; p.style.color = 'var(--err)'; });
      });
      document.body.appendChild(o);
      yes.focus();
    });
  }
  return { supported: supported, worker: worker, turnOn: turnOn, offer: offer };
})();
