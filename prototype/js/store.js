/*
 * store.js - data layer.
 *
 * Two modes with the same interface (the pages do not know which one is used):
 *   cloud  - Firebase Firestore (used when js/firebase-config.js contains a project; shared by all devices)
 *   local  - this browser only (localStorage); used when there is no Firebase config, with ?local=1,
 *            or when the cloud cannot be reached
 *
 *   subscribe(cb)  ~ onSnapshot(): cb is called now and after every change (also from other devices)
 *   transact(fn)   ~ runTransaction(): apply a rule to the data and save the result
 *
 * Cloud data model (the draft schema in the report, plus a clock document):
 *   seats/{seatId}        status, bookingId, rev
 *   bookings/{bookingId}  seatId, studentId, kind, durationMin, startAt, endAt, graceDeadline, checkedInAt,
 *                         status, endedBy, noShow, renewed, renewedFrom
 *   meta/clock            offsetMs  (the demo clock, shared by every device)
 *
 * How it works: every device keeps a copy of both collections, kept fresh by onSnapshot. A rule from
 * rules.js runs on that copy at once, so the screen answers immediately. The changed documents are then
 * written in a Firestore transaction. Every seat has a revision number (rev): if another device changed the
 * same seat first, the transaction is rejected, the copy is refreshed and the rule is run again on the new
 * data, so the same seat can never be booked twice.
 */
(function (root) {
  'use strict';

  var KEY = 'cpce-seat-proto-v2';
  var STUDENT_KEY = 'cpce-seat-proto-student';
  var SEED_NO = 2026;
  var SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';

  var listeners = [], readyCbs = [], statusCbs = [], conflictCbs = [];
  var state = null;
  var mode = 'local';          // 'local' | 'cloud'
  var status = 'local';        // local | connecting | cloud | error
  var statusText = '';
  var cloud = null;            // { db, fs, auth, authMod } once the SDK is loaded
  var auth = null;             // Firebase Auth, or null when this page is not using the cloud
  var authMod = null;
  var authReady = false;
  var authReadyCbs = [];

  function allSeatIds() { return root.Floors.SEATS.map(function (s) { return s.id; }); }
  function realNow() { return Date.now(); }
  function qs() { try { return new URLSearchParams(location.search); } catch (e) { return new URLSearchParams(''); } }

  function emptyState() {
    var s = { seats: {}, bookings: {}, clockOffsetMs: 0, version: 1 };
    allSeatIds().forEach(function (id) { s.seats[id] = { status: 'available', bookingId: null }; });
    return s;
  }
  function notify() { listeners.slice().forEach(function (fn) { fn(state); }); }
  function setStatus(s, text) {
    status = s; statusText = text || '';
    statusCbs.slice().forEach(function (fn) { fn(status, statusText); });
    badge();
  }

  /* ------------------------------------------------------------------ badge */
  var badgeEl = null;
  function badge() {
    if (typeof document === 'undefined') return;
    if (status === 'local') { if (badgeEl) badgeEl.hidden = true; return; }
    if (!badgeEl) {
      if (!document.body) return;
      badgeEl = document.createElement('div');
      badgeEl.className = 'netbadge';
      document.body.appendChild(badgeEl);
    }
    badgeEl.hidden = false;
    badgeEl.setAttribute('data-s', status);
    badgeEl.textContent = status === 'cloud' ? 'Live \u00b7 Firebase' :
      status === 'connecting' ? (statusText || 'Connecting\u2026') : (statusText || 'Cloud unavailable \u00b7 data kept in this browser');
  }

  // Simulated "other students" at the very first start: only with ?crowd=1 (used for screenshots).
  // During a demo use addCrowd() (the admin "Add crowd" button) instead.
  function crowdOn() { return qs().get('crowd') === '1'; }
  /* ------------------------------------------------------------- local mode */
  function localLoad() {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { /* storage blocked */ }
    if (raw) {
      try { state = JSON.parse(raw); } catch (e) { state = null; }
    }
    // Demo helper: open any page with ?demo=2026-10-26T10:15 to start fresh demo data at that moment
    // (the demo clock then runs from there). Only in local mode: the shared cloud data is never reset this way.
    var demo = null;
    if (!localLoad.done) {
      var p = qs().get('demo'), t = p ? new Date(p).getTime() : NaN;
      demo = isNaN(t) ? null : t;
      localLoad.done = true;
    }
    if (demo !== null) state = null;
    if (!state || !state.seats) {
      var at = demo !== null ? demo : realNow();
      state = root.Rules.seed(allSeatIds(), at, SEED_NO, crowdOn());
      state.clockOffsetMs = at - realNow();
      localSave();
    }
    allSeatIds().forEach(function (id) {          // keep data in step with the current floor plan
      if (!state.seats[id]) state.seats[id] = { status: 'available', bookingId: null };
    });
  }
  function localSave() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignore */ } }

  /* ------------------------------------------------------------- cloud mode */
  var sent = {};               // 's:<id>' / 'b:<id>' -> serialised copy of what the server holds
  var sentClock = 0;
  var revs = {};               // seat id -> revision number held by the server
  var queue = Promise.resolve();
  var got = { seats: false, bookings: false, meta: false };
  var metaExists = false, seatCount = 0, seeding = false;

  function stable(o) {                      // JSON with sorted keys, so equal documents compare equal
    if (o === null || typeof o !== 'object') return JSON.stringify(o === undefined ? null : o);
    if (Array.isArray(o)) return '[' + o.map(stable).join(',') + ']';
    return '{' + Object.keys(o).sort().filter(function (k) { return o[k] !== undefined; })
      .map(function (k) { return JSON.stringify(k) + ':' + stable(o[k]); }).join(',') + '}';
  }
  function clean(o) { return JSON.parse(JSON.stringify(o)); }       // drops undefined, which Firestore rejects
  function seatDoc(id) {
    var s = state.seats[id] || { status: 'available', bookingId: null };
    return { status: s.status, bookingId: s.bookingId || null };
  }

  // Documents that differ from what the server holds.
  function changes() {
    var out = { seats: {}, bookings: {}, removed: [], clock: null, any: false };
    Object.keys(state.seats).forEach(function (id) {
      var d = seatDoc(id);
      if (sent['s:' + id] !== stable(d)) { out.seats[id] = d; out.any = true; }
    });
    Object.keys(state.bookings).forEach(function (id) {
      var d = clean(state.bookings[id]);
      if (sent['b:' + id] !== stable(d)) {
        out.bookings[id] = d; out.any = true;
        // a booking always touches its seat document (new revision), even when the seat colour is unchanged
        if (d.seatId && !out.seats[d.seatId]) out.seats[d.seatId] = seatDoc(d.seatId);
      }
    });
    Object.keys(sent).forEach(function (k) {
      if (k.charAt(0) === 'b' && !state.bookings[k.slice(2)]) { out.removed.push(k.slice(2)); out.any = true; }
    });
    if ((state.clockOffsetMs || 0) !== sentClock) { out.clock = state.clockOffsetMs || 0; out.any = true; }
    return out;
  }
  function markSent(ch) {
    Object.keys(ch.seats).forEach(function (id) { sent['s:' + id] = stable(ch.seats[id]); });
    Object.keys(ch.bookings).forEach(function (id) { sent['b:' + id] = stable(ch.bookings[id]); });
    ch.removed.forEach(function (id) { delete sent['b:' + id]; });
    if (ch.clock !== null) sentClock = ch.clock;
  }

  function conflictMsg(text) { conflictCbs.slice().forEach(function (fn) { fn(text); }); }

  // Queue the changed documents for writing. check = true for a student's action (revision check),
  // false for time-based changes (every device computes the same result, so no check is needed).
  function push(check, redo, retried) {
    var ch = changes();
    if (!ch.any) return;
    var base = {};
    if (check) Object.keys(ch.seats).forEach(function (id) { base[id] = revs[id] || 0; });
    markSent(ch);
    // The server will hold base + 1 for every seat written; keep our copy of the revision in step.
    Object.keys(ch.seats).forEach(function (id) { revs[id] = (check ? base[id] : (revs[id] || 0)) + 1; });
    queue = queue.then(function () { return commitRetry(ch, check, base, 0); }).catch(function (err) {
      if (err && err.conflict) {
        return resync().then(function () {
          if (redo && !retried) {                      // run the rule again on the fresh data
            var res = redo();
            if (res && res.ok === false) {
              conflictMsg(res.message || 'Someone else changed this place first.');
            } else {
              push(true, null, true);
              conflictMsg('Another device changed this place at the same time. Your action was applied to the latest data.');
            }
          } else {
            conflictMsg('Another device changed this place at the same time. Please check and try again.');
          }
          notify();
        });
      }
      console.error('Firestore write failed', err);
      setStatus('error', 'Could not save to Firebase: ' + ((err && err.code) || 'error'));
      return resync().then(notify);
    });
  }

  // Firestore may answer "resource-exhausted" / "unavailable" for a moment when many writes follow each other
  // (for example Add crowd and then Reset on the same 300 places). Wait a little and try again.
  var RETRY_CODES = { 'resource-exhausted': 1, 'unavailable': 1, 'aborted': 1, 'deadline-exceeded': 1 };
  function commitRetry(ch, check, base, n) {
    return commit(ch, check, base).catch(function (err) {
      if (err && !err.conflict && RETRY_CODES[err.code] && n < 4) {
        return new Promise(function (res) { setTimeout(res, 1500 * (n + 1)); })
          .then(function () { return commitRetry(ch, check, base, n + 1); });
      }
      throw err;
    });
  }

  function commit(ch, check, base) {
    var fs = cloud.fs, db = cloud.db;
    var sIds = Object.keys(ch.seats), bIds = Object.keys(ch.bookings);
    if (check) {
      return fs.runTransaction(db, function (tx) {
        return Promise.all(sIds.map(function (id) { return tx.get(fs.doc(db, 'seats', id)); })).then(function (snaps) {
          snaps.forEach(function (snap, i) {
            var remote = snap.exists() ? (snap.data().rev || 0) : 0;
            if (remote !== base[sIds[i]]) { var e = new Error('conflict'); e.conflict = true; throw e; }
          });
          sIds.forEach(function (id) {
            var d = ch.seats[id]; d.rev = base[id] + 1;
            tx.set(fs.doc(db, 'seats', id), d);
          });
          bIds.forEach(function (id) { tx.set(fs.doc(db, 'bookings', id), ch.bookings[id]); });
          ch.removed.forEach(function (id) { tx.delete(fs.doc(db, 'bookings', id)); });
          if (ch.clock !== null) tx.set(fs.doc(db, 'meta', 'clock'), { offsetMs: ch.clock });
        });
      });
    }
    // Time-based changes and resets: plain batches (at most 400 writes each).
    var ops = [];
    sIds.forEach(function (id) { ops.push(function (b) { b.set(fs.doc(db, 'seats', id), { status: ch.seats[id].status, bookingId: ch.seats[id].bookingId, rev: fs.increment(1) }, { merge: true }); }); });
    bIds.forEach(function (id) { ops.push(function (b) { b.set(fs.doc(db, 'bookings', id), ch.bookings[id]); }); });
    ch.removed.forEach(function (id) { ops.push(function (b) { b.delete(fs.doc(db, 'bookings', id)); }); });
    if (ch.clock !== null) ops.push(function (b) { b.set(fs.doc(db, 'meta', 'clock'), { offsetMs: ch.clock }); });
    var p = Promise.resolve(), i;
    for (i = 0; i < ops.length; i += 400) {
      (function (slice) {
        p = p.then(function () {
          var b = fs.writeBatch(db);
          slice.forEach(function (op) { op(b); });
          return b.commit();
        });
      })(ops.slice(i, i + 400));
    }
    return p;
  }

  // Replace the local copy with what the server holds now.
  function resync() {
    var fs = cloud.fs, db = cloud.db;
    return Promise.all([
      fs.getDocsFromServer(fs.collection(db, 'seats')),
      fs.getDocsFromServer(fs.collection(db, 'bookings')),
      fs.getDocFromServer(fs.doc(db, 'meta', 'clock'))
    ]).then(function (r) {
      var fresh = emptyState();
      sent = {}; revs = {};
      r[0].forEach(function (d) {
        var v = d.data();
        fresh.seats[d.id] = { status: v.status, bookingId: v.bookingId || null };
        revs[d.id] = v.rev || 0;
        sent['s:' + d.id] = stable({ status: v.status, bookingId: v.bookingId || null });
      });
      r[1].forEach(function (d) { fresh.bookings[d.id] = d.data(); sent['b:' + d.id] = stable(d.data()); });
      fresh.clockOffsetMs = r[2].exists() ? (r[2].data().offsetMs || 0) : 0;
      sentClock = fresh.clockOffsetMs;
      state = fresh;
    }).catch(function (e) { console.error('resync failed', e); });
  }

  function seedCloud() {
    var at = realNow();
    state = root.Rules.seed(allSeatIds(), at, SEED_NO, crowdOn());
    state.clockOffsetMs = 0;
    sent = {}; revs = {}; sentClock = -1;
    push(false, null, true);
    queue = queue.then(function () { finishReady(); });
  }

  function finishReady() {
    if (status === 'cloud') return;
    setStatus('cloud');
    mode = 'cloud';
    readyCbs.slice().forEach(function (fn) { fn(); });
    notify();
  }
  function maybeReady() {
    if (!(got.seats && got.bookings && got.meta) || status === 'cloud' || seeding) return;
    if (!metaExists && seatCount === 0) { seeding = true; seedCloud(); return; }
    finishReady();
  }

  function notifyAuth() {
    if (authReady) return;
    authReady = true;
    authReadyCbs.splice(0).forEach(function (fn) { fn(auth); });
  }

  function startCloud(cfg) {
    setStatus('connecting');
    setTimeout(function () {
      if (status === 'connecting') setStatus('connecting', 'Still connecting\u2026 check the network');
    }, 10000);
    Promise.all([
      import(SDK + 'firebase-app.js'),
      import(SDK + 'firebase-firestore.js'),
      import(SDK + 'firebase-auth.js')
    ]).then(function (m) {
      var app = m[0].initializeApp(cfg.firebase);
      var fs = m[1];
      var db = fs.getFirestore(app);
      if (cfg.emulator) fs.connectFirestoreEmulator(db, cfg.emulator.host || '127.0.0.1', cfg.emulator.port || 8081);
      authMod = m[2];
      auth = authMod.getAuth(app);
      cloud = { db: db, fs: fs, auth: auth, authMod: authMod };
      notifyAuth();
      startLogs();
      state = emptyState();

      fs.onSnapshot(fs.collection(db, 'seats'), function (snap) {
        snap.docChanges().forEach(function (c) {
          var id = c.doc.id, v = c.doc.data();
          if (c.type === 'removed') { delete revs[id]; delete sent['s:' + id]; return; }
          state.seats[id] = { status: v.status, bookingId: v.bookingId || null };
          revs[id] = v.rev || 0;
          sent['s:' + id] = stable({ status: v.status, bookingId: v.bookingId || null });
        });
        seatCount = snap.size; got.seats = true; maybeReady(); if (status === 'cloud') notify();
      }, onErr);
      fs.onSnapshot(fs.collection(db, 'bookings'), function (snap) {
        snap.docChanges().forEach(function (c) {
          var id = c.doc.id;
          if (c.type === 'removed') { delete state.bookings[id]; delete sent['b:' + id]; return; }
          state.bookings[id] = c.doc.data();
          sent['b:' + id] = stable(c.doc.data());
        });
        got.bookings = true; maybeReady(); if (status === 'cloud') notify();
      }, onErr);
      fs.onSnapshot(fs.doc(db, 'meta', 'clock'), function (snap) {
        metaExists = snap.exists();
        state.clockOffsetMs = metaExists ? (snap.data().offsetMs || 0) : 0;
        sentClock = state.clockOffsetMs;
        got.meta = true; maybeReady(); if (status === 'cloud') notify();
      }, onErr);
    }).catch(function (err) { fallback(err); });
  }
  function onErr(err) { console.error('Firestore listener error', err); fallback(err); }

  // The cloud cannot be used: keep working on this browser only.
  function fallback(err) {
    console.warn('Firebase unavailable, using browser storage instead.', err);
    mode = 'local';
    localLoad();
    setStatus('error', 'Cloud unavailable \u00b7 data kept in this browser');
    notifyAuth();
    readyCbs.slice().forEach(function (fn) { fn(); });
    notify();
  }

  // Activity log is stored in Firestore, not in this browser tab.
  // Saved documents use wallT (capital T) as the sort time. Reading wallt misses every
  // existing line, which is why the list stayed empty. The listener only reads.
  var savedLogs = [];
  var pendingLogs = [];
  var logsStarted = false;
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function logWhen(v) {
    if (v && typeof v.at === 'string' && v.at) return v.at;
    var n = 0;
    if (v && typeof v.wallT === 'number') n = v.wallT;
    else if (v && typeof v.wallt === 'number') n = v.wallt;
    else if (v && typeof v.t === 'number') n = v.t;
    if (!n) return '';
    var d = new Date(n);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' +
      pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }
  function startLogs() {
    if (logsStarted || !cloud) return;
    logsStarted = true;
    var fs = cloud.fs;
    var q = fs.query(fs.collection(cloud.db, 'logs'), fs.orderBy('wallT', 'desc'), fs.limit(40));
    fs.onSnapshot(q, function (snap) {
      var rows = [], seen = {};
      snap.forEach(function (d) {
        var v = d.data() || {};
        if (!v.text) return;
        var stamp = typeof v.wallT === 'number' ? v.wallT : (typeof v.t === 'number' ? v.t : 0);
        var who = v.actor || v.page || '';
        var row = { id: d.id, when: logWhen(v), text: String(v.text), wallT: stamp, actor: who };
        rows.push(row);
        seen[row.wallT + '|' + row.text] = 1;
      });
      savedLogs = rows;
      pendingLogs = pendingLogs.filter(function (p) { return !seen[p.wallT + '|' + p.text]; });
      notify();
    }, function (err) { console.warn('activity log', err); });
  }

  var reminderSent = {};
  function sendDueReminders() {
    var mail = root.CPCE_FIREBASE && root.CPCE_FIREBASE.mail;
    var R = root.Rules;
    if (!mail || !mail.url || !state || !R.dueReminders) return;
    R.dueReminders(state, Store.now()).forEach(function (b) {
      if (reminderSent[b.id]) return;
      reminderSent[b.id] = true;
      var res = Store.transact(function (s, n) { return R.markReminded(s, b.id, n); });
      if (!res || !res.ok) { reminderSent[b.id] = false; return; }
      var d = new Date(b.endAt);
      var endAt = (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
      var q = '?secret=' + encodeURIComponent(mail.secret) + '&action=remind&email=' + encodeURIComponent(res.email) +
        '&seatId=' + encodeURIComponent(b.seatId) + '&endAt=' + encodeURIComponent(endAt);
      fetch(mail.url + q, { mode: 'no-cors' }).catch(function () { /* cross-origin response is not readable */ });
    });
  }
  var Store = {
    init: function () {
      var cfg = root.CPCE_FIREBASE;
      var emu = qs().get('emulator');            // ?emulator=127.0.0.1:8081 : the local Firestore emulator (testing)
      if (emu) {
        var hp = emu.split(':');
        cfg = { firebase: { apiKey: 'demo', projectId: 'demo-cpce', appId: 'demo' },
          emulator: { host: hp[0] || '127.0.0.1', port: +hp[1] || 8081 } };
      }
      var forceLocal = !!qs().get('local');
      if (cfg && cfg.firebase && !forceLocal) {
        mode = 'cloud';
        state = emptyState();
        startCloud(cfg);
        return;
      }
      mode = 'local';
      localLoad();
      setStatus('local');
      notifyAuth();
      window.addEventListener('storage', function (e) {
        if (e.key === KEY && mode === 'local') { localLoad(); notify(); }   // another tab changed the data
      });
    },
    mode: function () { return mode; },
    status: function () { return status; },
    isReady: function () { return mode === 'local' || status === 'cloud'; },
    onReady: function (fn) { if (Store.isReady()) fn(); else readyCbs.push(fn); },
    onStatus: function (fn) { statusCbs.push(fn); },
    onConflict: function (fn) { conflictCbs.push(fn); },
    subscribe: function (fn) {
      listeners.push(fn); fn(state);
      return function () { listeners = listeners.filter(function (f) { return f !== fn; }); };
    },
    get: function () { return state; },
    now: function () { return realNow() + ((state && state.clockOffsetMs) || 0); },
    transact: function (fn) {
      if (mode === 'cloud') {
        if (status !== 'cloud') return { ok: false, code: 'OFFLINE', message: 'Not connected to the database yet. Please try again in a moment.' };
        var res = fn(state, Store.now());
        push(true, function () { return fn(state, Store.now()); }, false);
        notify();
        return res;
      }
      localLoad();
      var r = fn(state, Store.now());
      localSave(); notify();
      return r;
    },
    tick: function () {                      // time-based auto-release
      function snap(s) {
        var m = {};
        if (!s || !s.bookings) return m;
        Object.keys(s.bookings).forEach(function (id) {
          var b = s.bookings[id];
          m[id] = b.status + '|' + b.endAt;
        });
        return m;
      }
      function noteAuto(before) {
        Object.keys(state.bookings).forEach(function (id) {
          var b = state.bookings[id];
          var prev = before[id];
          if (!prev || prev === b.status + '|' + b.endAt) return;
          var text = '';
          if (b.status === 'expired' && b.noShow) text = b.studentId + ' missed check-in at ' + b.seatId + '; the place was released';
          else if (b.status === 'expired') text = b.studentId + ' could not start ' + b.seatId + '; the booking was released';
          else if (b.status === 'completed' && b.endedBy === 'report') text = 'No confirmation at ' + b.seatId + '; the place was released';
          else if (b.status === 'completed' && b.endedBy === 'time') text = b.studentId + ' finished at ' + b.seatId;
          else if (b.status === 'reserved') text = b.studentId + ' reservation at ' + b.seatId + ' is now active';
          else if (b.status === 'checked_in' && prev.slice(prev.indexOf('|') + 1) !== String(b.endAt)) text = b.studentId + ' continued at ' + b.seatId;
          if (!text) return;
          var docId = ('sys-' + id + '-' + b.status + '-' + (b.endedBy || '') + '-' + (b.endAt || '')).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 140);
          Store.record(text, 'system', docId);
        });
      }
      if (mode === 'cloud') {
        if (status !== 'cloud') return 0;
        var before = snap(state);
        var c = root.Rules.sweep(state, Store.now());
        if (c > 0) { noteAuto(before); push(false, null, true); notify(); }
        sendDueReminders();
        return c;
      }
      localLoad();
      var beforeLocal = snap(state);
      var n = root.Rules.sweep(state, Store.now());
      if (n > 0) { noteAuto(beforeLocal); localSave(); notify(); }
      sendDueReminders();
      return n;
    },
    advanceMinutes: function (m) {
      Store.transact(function (s) { s.clockOffsetMs = (s.clockOffsetMs || 0) + m * 60000; root.Rules.sweep(s, realNow() + s.clockOffsetMs); });
    },
    reset: function () {
      if (mode === 'cloud') {
        if (status !== 'cloud') return;
        var fresh = root.Rules.seed(allSeatIds(), realNow(), SEED_NO, false);   // Reset = every place free, no bookings
        fresh.clockOffsetMs = 0;
        state.seats = fresh.seats; state.bookings = fresh.bookings; state.clockOffsetMs = 0;
        push(false, null, true);
        notify();
        return;
      }
      state = root.Rules.seed(allSeatIds(), realNow(), SEED_NO, false);
      localSave(); notify();
    },
    addCrowd: function () {                  // fill free places with simulated students (grey / green / red)
      var seedNo = 1 + Math.floor(Math.random() * 1e6), n = 0, R = root.Rules;
      Store.crowdMovedClock = false;
      if (Store.isReady() && !R.isOpenAt(Store.now(), 'seat')) {
        // The library is closed at the demo time, so nobody would be inside: move the demo clock to
        // two hours after the next opening time first.
        var t = Store.now(), target = null, k;
        for (k = 0; k < 8 && target === null; k++) {
          var d = new Date(t); d.setDate(d.getDate() + k);
          var h = R.hoursOf(d.getTime(), 'seat');
          if (h && h.open + 120 * 60000 > t) target = Math.max(h.open + 120 * 60000, t);
        }
        if (target !== null) { Store.advanceMinutes(Math.round((target - t) / 60000)); Store.crowdMovedClock = true; }
      }
      var res = Store.transact(function (s, now) { n = root.Rules.addCrowd(s, allSeatIds(), now, seedNo); return { ok: true }; });
      return res && res.ok ? n : -1;
    },
    getStudent: function () { try { return localStorage.getItem(STUDENT_KEY) || ''; } catch (e) { return ''; } },
    setStudent: function (id) { try { localStorage.setItem(STUDENT_KEY, id); } catch (e) { /* ignore */ } },
    onAuth: function (fn) { if (authReady) fn(auth); else authReadyCbs.push(fn); },
    authLib: function () { return authMod; },
    // Only the signed-in student's email is stored. The password stays in Firebase Authentication.
    saveStudentEmail: function (uid, email) {
      if (!cloud || !uid || !email) return Promise.resolve();
      return cloud.fs.setDoc(cloud.fs.doc(cloud.db, 'students', uid), { email: email });
    },
    activity: function () {
      var out = pendingLogs.concat(savedLogs), seen = {}, res = [];
      out.forEach(function (r) {
        var k = (r.wallT || '') + '|' + r.text;
        if (seen[k]) return;
        seen[k] = 1;
        res.push(r);
      });
      return res.slice(0, 40);
    },
    // One new document per action. Reset does not delete these.
    // docId is set for automatic events so every open page writes the same line once.
    record: function (text, page, docId) {
      text = String(text || '').slice(0, 220);
      if (!text) return;
      var wallT = Date.now(), d = new Date();
      var at = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' +
        pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
      var who = (page === 'student' || page === 'system') ? page : 'admin';
      var row = { text: text, wallT: wallT, at: at, page: who, actor: who };
      if (!docId) {
        pendingLogs.unshift({ when: at, text: text, wallT: wallT, actor: who });
        if (pendingLogs.length > 20) pendingLogs.pop();
        notify();
      }
      if (mode !== 'cloud' || !cloud) return;
      var write = docId
        ? cloud.fs.setDoc(cloud.fs.doc(cloud.db, 'logs', docId), row)
        : cloud.fs.addDoc(cloud.fs.collection(cloud.db, 'logs'), row);
      write.catch(function (err) {
        if (docId && err && (err.code === 'permission-denied' || err.code === 'already-exists')) return;
        console.warn('could not save activity log', err);
      });
    }
  };
  root.Store = Store;
})(window);
