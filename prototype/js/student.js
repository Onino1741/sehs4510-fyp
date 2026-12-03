(function () {
  'use strict';

  var F = window.Floors;
  var S = window.Store;
  var R = window.Rules;
  var MV = window.MapView;
  var MIN = 60000;

  var floor = '4F';
  var selected = null;
  var view = null;
  var msg = null;

  function $(id) { return document.getElementById(id); }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function hm(ts) { var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }

  // The date and time typed in the two boxes.
  function chosenAt() {
    var ds = $('date').value, tm = $('timeH').value + ':' + $('timeM').value;
    if (!ds || !tm) return S.now();
    var p = ds.split('-'), t = tm.split(':');
    return new Date(+p[0], +p[1] - 1, +p[2], +t[0], +t[1] || 0, 0, 0).getTime();
  }
  // Start time of a booking: a public seat starts now when the chosen time is only just past;
  // a study room or the pod uses the exact slot (it must be at :15 or :45).
  function slotStart(meta) {
    var at = chosenAt(), now = S.now();
    if (meta && meta.type === 'seat' && at <= now) return now;     // an open seat always starts now
    return at;
  }
  function liveSlot() { return chosenAt() <= S.now(); }
  function durOf(meta) { return meta.type === 'seat' ? R.CFG.PUBLIC_MIN : (+($('dur') && $('dur').value) || 60); }
  // What stops a booking at the chosen date and time (empty text when nothing does).
  function slotProblem(meta) {
    var at = chosenAt(), now = S.now();
    if (meta.type === 'seat') {                                    // open seats: only now, only while open
      if (at > now) return 'Open seats cannot be booked in advance. Book one when you arrive.';
      if (!R.isOpenDay(now)) return 'The library is closed today.';
      if (!R.isOpenAt(now, 'seat')) return 'Open seats are closed now. Today they are open ' + R.hoursText(now, 'seat') + '.';
      return '';
    }
    var dp = R.dayProblem(at, now);
    if (dp) return dp.message;
    if (!R.isSlotStart(at)) return 'Study rooms and the pod start at 15 or 45 minutes past the hour.';
    if (at <= now - R.CFG.GRACE_MIN * MIN) return 'That slot started more than ' + R.CFG.GRACE_MIN + ' minutes ago.';
    var hp = R.hoursProblem(at);
    return hp ? hp.message : '';
  }
  function slotOk(meta) { return !slotProblem(meta); }
  function ceilSlot(ts) {                                          // next :15 / :45 at or after ts
    var d = new Date(ts);
    d.setSeconds(0, 0);
    var m = d.getMinutes();
    if (m <= 15) d.setMinutes(15);
    else if (m <= 45) d.setMinutes(45);
    else { d.setHours(d.getHours() + 1); d.setMinutes(15); }
    return d.getTime();
  }
  // A valid study-room / pod slot close to what the student chose: on the same day when that day can be booked,
  // otherwise the first free slot from now.
  function suggestSlot(meta) {
    var at = chosenAt(), now = S.now();
    if (meta && meta.type === 'seat') return new Date(now);
    var h = R.hoursOf(at, 'room');
    if (h && !R.dayProblem(at, now)) {
      var from = Math.max(at, h.open, R.dayStart(at) === R.dayStart(now) ? R.defaultStart(now) : 0);
      var s = ceilSlot(from);
      if (R.maxDuration(s) >= R.CFG.MIN_MIN) return new Date(s);
    }
    var nx = R.nextRoomSlot(now);
    return new Date(nx === null ? now : nx);
  }
  // Can the "Use ..." button fix the problem? (Not when an open seat is simply closed.)
  function fixable(meta) {
    return meta.type !== 'seat' || (chosenAt() > S.now() && R.isOpenAt(S.now(), 'seat'));
  }
  function renderHours() {
    var at = chosenAt();
    var day = new Date(at).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    $('hours').innerHTML = '<b>' + esc(day) + '</b>: ' + (R.isOpenDay(at)
      ? 'study rooms and the pod ' + R.hoursText(at, 'room') + ' · open seats ' + R.hoursText(at, 'seat')
      : 'the library is closed (Sunday)') +
      '<span>Rooms and pod: Mon–Fri 09:00–21:00, Sat 10:00–17:00 · Open seats: Mon–Sat 08:00–23:00 · Closed on Sundays</span>';
  }
  function whenLabel(ts) {
    var same = R.dayStart(ts) === R.dayStart(S.now());
    return same ? hm(ts) : new Date(ts).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + hm(ts);
  }
  function suggestLabel(d) { return whenLabel(d.getTime()); }

  function paint() {
    if (!view) return;
    var state = S.get();
    var shown = state;
    if (!liveSlot()) {
      var seats = {};
      F.byFloor(floor).forEach(function (r) {
        var start = slotStart(r);
        var end = start + durOf(r) * MIN;
        seats[r.id] = { status: R.slotTaken(state, r.id, start, end) ? 'reserved' : 'available' };
      });
      shown = { seats: seats };
    }
    view.update(shown, { selected: selected });
  }

  function draw() {
    view = MV.create($('mapWrap'), floor, {
      theme: 'light', lite: true, zoom: true, labels: true,
      onPick: function (id) { selected = id; msg = null; paint(); openSheet(); }
    });
    paint();
  }

  function currentId() {
    return ($('sid').value || '').trim().toUpperCase();
  }

  function placeOf(meta) {
    if (!meta) return 'Seat';
    if (meta.type === 'seat') return 'Public seat';
    if (meta.type === 'pod') return 'Group study pod';
    return 'Study room ' + meta.label;
  }

  function renderQuota() {
    var id = currentId();
    var cap = R.CFG.DAILY_MAX_MIN;
    var ok = R.validStudentId(id);
    var used = ok ? R.usedMinutesToday(S.get(), id, chosenAt()) : 0;
    var sessions = ok ? R.usedSessionsToday(S.get(), id, chosenAt()) : 0;
    var left = Math.max(0, cap - used);
    renderHours();
    $('quota').textContent = 'Study rooms and the pod: up to ' + R.CFG.MAX_SESSIONS + ' sessions and ' + (cap / 60) + ' hours a day · used ' +
      sessions + ' sessions, ' + used + ' min · ' + left + ' min left';
  }

  function renderMine() {
    var id = currentId();
    var b = R.validStudentId(id) ? R.activeBookingOf(S.get(), id) : null;
    var el = $('mine');
    if (!b) {
      el.textContent = 'Your booking: none';
      el.className = 'mine empty';
      return;
    }
    var meta = F.RESOURCE_BY_ID[b.seatId];
    var area = meta ? meta.zoneName : '';
    var rem = R.reminderOf(S.get(), id, S.now());
    el.textContent = 'Your booking: ' + placeOf(meta) + (area ? ' · ' + area : '') + ' · ' + b.seatId +
      (rem ? (b.continueNext
        ? ' · This session ends at ' + hm(rem.endAt) + '. Another 2 hours will start then.'
        : ' · Reminder: this session ends at ' + hm(rem.endAt) +
          '. An email was sent to your CPCE address. Press Continue to keep the seat for another 2 hours.') : '');
    el.className = rem ? 'mine warn' : 'mine';
  }

  function renderFloors() {
    $('floors').innerHTML = F.ORDER.map(function (fk) {
      return '<button type="button" data-f="' + fk + '" class="' + (fk === floor ? 'on' : '') + '">' + fk.charAt(0) + '/F</button>';
    }).join('');
  }

  function kindName(meta) { return placeOf(meta); }

  function openSheet() {
    var sheet = $('sheet');
    if (!selected) { closeSheet(); return; }
    var meta = F.RESOURCE_BY_ID[selected];
    var state = S.get();
    var seat = state.seats[selected] || { status: 'available' };
    var mine = R.activeBookingOf(state, sid());
    var own = mine && mine.seatId === selected ? mine : null;
    var start = slotStart(meta);
    var taken = !liveSlot() && R.slotTaken(state, selected, start, start + durOf(meta) * MIN);
    var status = liveSlot() ? seat.status : (taken ? 'reserved' : 'available');
    var now = S.now();
    var renewable = !own && meta.type === 'seat' && sid() && R.canRenew(state, sid(), selected, now);
    var earlyOk = own && own.status === 'upcoming' && now >= own.startAt - R.CFG.EARLY_MIN * MIN;
    var okSlot = slotOk(meta);

    var openReport = own && own.report && own.report.status === 'open' ? own.report : null;
    var html = '<div class="handle"></div><h2>' + esc(kindName(meta)) + '</h2>' +
      '<div class="sub">' + esc(meta.zoneName) + ' · ' + esc(selected) + '</div>' +
      '<span class="pill ' + status + '">' + (status === 'available' ? 'Available' : status === 'occupied' ? 'In use' : status === 'verification' ? 'Under verification' : status === 'upcoming' ? 'Not started' : 'Reserved') + '</span>';
    if (msg) html += '<div class="msg ' + msg.type + '">' + esc(msg.text) + '</div>';
    if (openReport) {
      var left = Math.max(0, Math.ceil((openReport.deadline - now) / MIN));
      html += '<p class="note">Someone reported this place as unattended. Confirm within ' + left +
        ' minute' + (left === 1 ? '' : 's') + ' or it is released. You can also use the link in the email.</p>';
    } else if (status === 'verification') {
      html += '<p class="note">This place is under verification. The student using it has 10 minutes to confirm.</p>';
    } else if (own && own.status === 'checked_in') {
      html += '<p class="note">You are checked in. Leave early to free this place for someone else.' +
        (meta.type === 'seat'
          ? (own.continueNext
            ? ' Another 2 hours will start at ' + hm(own.endAt) + '.'
            : ' In the last 15 minutes you can press Continue. The next 2 hours then starts by itself.')
          : ' The booked time still counts toward your daily limit.') + '</p>';
    } else if (own && own.status === 'upcoming') {
      html += '<p class="note">Your booking starts at ' + whenLabel(own.startAt) + '. ' + (earlyOk
        ? 'You can check in now.'
        : 'Check-in opens at ' + whenLabel(own.startAt - R.CFG.EARLY_MIN * MIN) + ' (15 minutes before). ' +
          'You can cancel until the start time.') + '</p>';
    } else if (renewable) {
      html += '<p class="note">Your 2-hour session has ended and this seat is green. Scan again within 10 minutes to continue for another 2 hours.</p>';
    } else if (meta.type === 'seat' && !okSlot) {
      html += '<p class="note">' + esc(slotProblem(meta)) + '</p>';
      if (fixable(meta)) html += '<div class="row"><button type="button" class="flat" data-act="settime">Use now</button></div>';
    } else if (meta.type === 'seat') {
      html += '<p class="note">Public seat. Book it when you arrive; it cannot be booked in advance. There is no duration to choose: the session lasts 2 hours (or until closing time), then the seat turns green. Scan the desk QR again to continue. Scan within 10 minutes of the start time to check in.</p>';
    } else if (own && own.status === 'reserved') {
      html += '<p class="note">Scan the desk QR within 10 minutes of the start time to check in. ' +
        (meta.type === 'seat' ? 'You can cancel until then.' : 'A study room or pod booking can be cancelled only before its start time.') + '</p>';
    } else if (!okSlot) {
      html += '<p class="note">' + esc(slotProblem(meta)) + '</p>';
      html += '<div class="row"><button type="button" class="flat" data-act="settime">Use ' + esc(suggestLabel(suggestSlot(meta))) + '</button></div>';
    } else {
      var maxDur = R.maxDuration(chosenAt());
      var defDur = maxDur >= 60 ? 60 : maxDur;
      html += '<div class="full"><label>Duration<select id="dur">' +
        [30, 60, 90, 120].filter(function (m) { return m <= maxDur; }).map(function (m) {
          return '<option value="' + m + '"' + (m === defDur ? ' selected' : '') + '>' + m + ' min</option>';
        }).join('') + '</select></label></div>';
      html += '<p class="note">Open that day: ' + R.hoursText(chosenAt(), 'room') + '. The session must end by closing time.</p>';
      html += '<p class="note">Scan the desk QR from 15 minutes before the start until 10 minutes after. If you do not, the booking is forfeited and its time still counts toward your daily limit.</p>';
    }
    html += '<div class="row">';
    if (openReport) html += '<button type="button" class="go" data-act="confirm">I am still here</button>';
    if (own && own.status === 'checked_in' && R.canContinuePublic(state, sid(), selected, now)) html += '<button type="button" class="go" data-act="continue">Continue</button>';
    if (!own && status === 'occupied') html += '<button type="button" class="stop" data-act="report">Report unattended</button>';
    if (own && (own.status === 'reserved' || earlyOk)) html += '<button type="button" class="go" data-act="checkin">Check in</button>';
    if (renewable) html += '<button type="button" class="go" data-act="checkin">Check in (continue)</button>';
    if (!own && !renewable && status === 'available' && okSlot) html += '<button type="button" class="go" data-act="book">Book</button>';
    if (own && (own.status === 'upcoming' || (own.status === 'reserved' && meta.type === 'seat'))) html += '<button type="button" class="stop" data-act="cancel">Cancel booking</button>';
    if (own && own.status === 'checked_in') html += '<button type="button" class="stop" data-act="leave">Leave early</button>';
    html += '<button type="button" class="flat" data-act="close">Close</button></div>';
    sheet.innerHTML = html;
    sheet.hidden = false;
    $('scrim').hidden = false;
    requestAnimationFrame(function () { sheet.classList.add('show'); });
  }

  function closeSheet() {
    var sheet = $('sheet');
    sheet.classList.remove('show');
    $('scrim').hidden = true;
    setTimeout(function () { if (!sheet.classList.contains('show')) sheet.hidden = true; }, 280);
  }

  function sid() {
    var v = currentId();
    return R.validStudentId(v) ? v : '';          // 8 digits + S or A, like a CPCE student number
  }

  var EMAIL_RE = /^\d{8}[SA]@common\.cpce-polyu\.edu\.hk$/i;
  var creating = false;

  function gateMsg(text, kind) {
    var el = $('gateMsg');
    el.textContent = text || '';
    el.className = 'gatemsg' + (kind ? ' ' + kind : '');
  }
  function authError(err) {
    var c = err && err.code;
    if (c === 'auth/email-already-in-use') return 'This email is already registered. Sign in instead.';
    if (c === 'auth/invalid-credential' || c === 'auth/wrong-password' || c === 'auth/user-not-found' || c === 'auth/invalid-login-credentials') return 'Email or password is incorrect.';
    if (c === 'auth/weak-password') return 'Password must be at least 6 characters.';
    if (c === 'auth/too-many-requests') return 'Too many attempts. Wait a moment and try again.';
    if (c === 'auth/invalid-email') return 'Use a CPCE email: 8 digits, then S or A, @common.cpce-polyu.edu.hk.';
    return (err && err.message) || 'Sign-in failed.';
  }
  function idFromEmail(email) { return String(email || '').split('@')[0].toUpperCase(); }
  function showGate(on) { $('gate').hidden = !on; }
  function showWait(on) {
    $('gateFields').hidden = on;
    $('gateWait').hidden = !on;
  }
  function rememberEmail(user) {
    if (!user || !user.email) return;
    var refresh = user.getIdToken ? user.getIdToken(true) : Promise.resolve();
    refresh.then(function () { return S.saveStudentEmail(user.uid, user.email); }).catch(function (err) {
      console.warn('Could not save the student email', err);
    });
  }
  function applyStudent(email) {
    var id = idFromEmail(email);
    $('sid').value = id;
    $('sid').readOnly = true;
    $('signout').hidden = false;
    if (R.validStudentId(id)) S.setStudent(id);
    showGate(false);
    renderQuota();
    renderMine();
    confirmFromLink();
    // The desk QR, the email link and the reminder QR are the same address (?scan=<seat>). The sheet was first
    // drawn before sign-in, when the student was still unknown, so draw it again now: it then offers
    // "I am still here", "Continue" or "Check in (continue)" as a pop-up for this student.
    if (selected) { paint(); openSheet(); }
  }
  function continueUrl() { return location.origin + location.pathname + location.search; }
  function setupAuth(auth) {
    var A = S.authLib();
    showGate(true);
    gateMsg('Checking sign-in…');
    A.onAuthStateChanged(auth, function (user) {
      if (!user) {
        showWait(false);
        $('signout').hidden = true;
        $('sid').value = '';
        $('sid').readOnly = true;
        showGate(true);
        gateMsg('');
        renderQuota();
        renderMine();
        return;
      }
      if (!user.emailVerified) {
        showWait(true);
        $('gateLead').textContent = 'Open the verification link sent to ' + user.email + ', then press the button below.';
        showGate(true);
        gateMsg('');
        return;
      }
      applyStudent(user.email);
      rememberEmail(user);
    });
    $('gateMode').addEventListener('click', function () {
      creating = !creating;
      $('gateSubmit').textContent = creating ? 'Create account' : 'Sign in';
      $('gateMode').textContent = creating ? 'Already have an account? Sign in' : 'Create an account';
      $('gatePass').autocomplete = creating ? 'new-password' : 'current-password';
      gateMsg('');
    });
    $('gateForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var email = $('gateEmail').value.trim();
      var pass = $('gatePass').value;
      if (!EMAIL_RE.test(email)) {
        gateMsg('Use a CPCE email: 8 digits, then S or A, @common.cpce-polyu.edu.hk.', 'err');
        return;
      }
      if (pass.length < 6) { gateMsg('Password must be at least 6 characters.', 'err'); return; }
      $('gateSubmit').disabled = true;
      var done = creating
        ? A.createUserWithEmailAndPassword(auth, email, pass).then(function (cred) {
            return A.sendEmailVerification(cred.user, { url: continueUrl(), handleCodeInApp: false });
          })
        : A.signInWithEmailAndPassword(auth, email, pass);
      done.then(function () { gateMsg(''); }).catch(function (err) { gateMsg(authError(err), 'err'); })
        .then(function () { $('gateSubmit').disabled = false; });
    });
    $('gateResend').addEventListener('click', function () {
      var user = auth.currentUser;
      if (!user) return;
      A.sendEmailVerification(user, { url: continueUrl(), handleCodeInApp: false })
        .then(function () { gateMsg('Verification email sent again.', 'ok'); })
        .catch(function (err) { gateMsg(authError(err), 'err'); });
    });
    $('gateRefresh').addEventListener('click', function () {
      var user = auth.currentUser;
      if (!user) return;
      A.reload(user).then(function () {
        if (auth.currentUser && auth.currentUser.emailVerified) {
          applyStudent(auth.currentUser.email);
          rememberEmail(auth.currentUser);
        } else gateMsg('The email is not verified yet. Open the link in the message first.', 'err');
      }).catch(function (err) { gateMsg(authError(err), 'err'); });
    });
    $('gateOut').addEventListener('click', function () { A.signOut(auth); });
    $('signout').addEventListener('click', function () { A.signOut(auth); });
  }

  function act(name) {
    var meta = F.RESOURCE_BY_ID[selected];
    var id = sid();
    if (id) S.setStudent(id);
    var res;
    if (name === 'close') { closeSheet(); return; }
    if (!id) {
      msg = { type: 'err', text: currentId() ? R.STUDENT_ID_HELP : 'Enter your student ID first (8 digits followed by S or A, for example xxxxxxxxS/A).' };
      openSheet(); return;
    }
    if (name === 'settime') {
      var sg = suggestSlot(meta);
      $('date').value = sg.getFullYear() + '-' + pad(sg.getMonth() + 1) + '-' + pad(sg.getDate());
      setTime(sg.getHours(), sg.getMinutes());
      msg = null;
      renderQuota(); renderMine(); paint(); openSheet();
      return;
    }
    if (name === 'continue') {
      res = S.transact(function (s, n) { return R.continuePublic(s, id, selected, n); });
      msg = res.ok
        ? { type: 'ok', text: 'Continued. Another 2 hours starts when this session ends.' }
        : { type: 'err', text: res.message };
    } else if (name === 'report') {
      res = S.transact(function (s, n) { return R.fileReport(s, id, selected, n); });
      if (res.ok) sendReportMail(res);
      msg = res.ok
        ? { type: 'ok', text: 'Reported. A message was sent to the student using this seat. They have 10 minutes to confirm.' }
        : { type: 'err', text: res.message };
    } else if (name === 'confirm') {
      var rep = ownReport(id, selected);
      res = rep ? S.transact(function (s, n) { return R.confirmReport(s, id, rep.id, n); }) : { ok: false, message: 'Report not found.' };
      msg = res.ok
        ? { type: 'ok', text: 'You confirmed that you are still here. This place stays in use.' }
        : { type: 'err', text: res.message };
    } else if (name === 'book') {
      var start = slotStart(meta);
      var dur = durOf(meta);
      res = S.transact(function (s, n) { return R.book(s, id, selected, dur, n, { kind: meta.type, startAt: start }); });
      msg = res.ok
        ? { type: 'ok', text: meta.type === 'seat'
          ? 'Booked for 2 hours. Scan the desk QR within 10 minutes of the start time.'
          : 'Booked. Scan the desk QR within 10 minutes of the start time.' }
        : { type: 'err', text: res.message };
    } else if (name === 'checkin') {
      res = S.transact(function (s, n) { return R.checkIn(s, id, selected, n); });
      msg = res.ok
        ? { type: 'ok', text: res.renewed ? 'Continued for another 2 hours. This place is in use.' : 'Checked in. This place is now in use.' }
        : { type: 'err', text: res.message };
    } else if (name === 'cancel' || name === 'leave') {
      var mine = R.activeBookingOf(S.get(), id);
      res = mine ? S.transact(function (s, n) { return R.endBooking(s, id, mine.id, n); }) : { ok: false, message: 'Booking not found.' };
      msg = res.ok
        ? { type: 'ok', text: name === 'leave' ? 'You left early. This place is available again.' : 'Cancelled.' }
        : { type: 'err', text: res.message };
    }
    if (res && res.ok) {
      try {
        var lines = {
          continue: id + ' continued open seat ' + selected,
          report: id + ' reported unattended seat ' + selected,
          confirm: id + ' confirmed still here at ' + selected,
          book: id + ' booked ' + selected,
          checkin: id + (res.renewed ? ' continued (check-in) at ' : ' checked in at ') + selected,
          cancel: id + ' cancelled booking at ' + selected,
          leave: id + ' left early from ' + selected
        };
        if (lines[name]) S.appendLog(lines[name], { page: 'student', actor: id });
      } catch (e) { /* logging must not break booking buttons */ }
    }
    paint();
    openSheet();
  }

  function fillTimeLists() {
    var hours = '', i;
    for (i = 0; i < 24; i++) hours += '<option value="' + pad(i) + '">' + pad(i) + '</option>';
    var minutes = [0, 15, 30, 45].map(function (n) {
      return '<option value="' + pad(n) + '">' + pad(n) + '</option>';
    }).join('');
    $('timeH').innerHTML = hours;
    $('timeM').innerHTML = minutes;
  }
  function setTime(h, m) {
    $('timeH').value = pad(h);
    $('timeM').value = pad(Math.floor(m / 15) * 15);
  }

  function ownReport(studentId, seatId) {
    var b = R.activeBookingOf(S.get(), studentId);
    return b && b.seatId === seatId && b.report && b.report.status === 'open' ? b.report : null;
  }
  function sendReportMail(res) {
    var cfg = window.CPCE_FIREBASE && window.CPCE_FIREBASE.mail;
    if (!cfg || !cfg.url) return;
    // A POST body is dropped when Google redirects the script, so the mailer reads the query string.
    var q = '?secret=' + encodeURIComponent(cfg.secret) +
      '&action=report&email=' + encodeURIComponent(res.email) +
      '&seatId=' + encodeURIComponent(res.booking.seatId) +
      '&reportId=' + encodeURIComponent(res.report.id);
    fetch(cfg.url + q, { mode: 'no-cors' }).catch(function () { /* response is not readable cross-origin */ });
  }
  function confirmFromLink() {
    var qp = new URLSearchParams(location.search);
    var reportId = qp.get('confirmReport');
    var studentId = sid();
    if (!reportId || !studentId) return;
    // New emails carry ?scan=<seat> as well: the seat pop-up then asks the student to press "I am still here",
    // exactly as after scanning the desk QR. Only old links (no seat in the address) confirm by themselves.
    if (qp.get('scan')) return;
    var res = S.transact(function (s, n) { return R.confirmReport(s, studentId, reportId, n); });
    msg = res.ok
      ? { type: 'ok', text: 'You confirmed that you are still here. This place stays in use.' }
      : { type: 'err', text: res.message };
    if (res.ok && history.replaceState) {
      var u = new URL(location.href);
      u.searchParams.delete('confirmReport');
      history.replaceState(null, '', u.pathname + u.search + u.hash);
    }
    if (res.booking && F.RESOURCE_BY_ID[res.booking.seatId]) {
      selected = res.booking.seatId;
      floor = F.RESOURCE_BY_ID[selected].floor;
      renderFloors();
      draw();
      openSheet();
    }
  }

  function initWhen() {
    var n = S.now();
    var d = new Date(n);
    $('date').value = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    setTime(d.getHours(), Math.floor(d.getMinutes() / 15) * 15);
  }

  function init() {
    S.init();
    fillTimeLists();
    initWhen();
    var q = new URLSearchParams(location.search);
    var scan = q.get('scan') || q.get('select');
    if (scan && F.RESOURCE_BY_ID[scan]) { floor = F.RESOURCE_BY_ID[scan].floor; selected = scan; }
    else if (F.FLOORS[q.get('floor')]) floor = q.get('floor');
    $('sid').readOnly = true;
    renderFloors();
    renderQuota();
    renderMine();
    draw();
    if (selected) openSheet();

    S.onAuth(function (auth) {
      if (!auth) {
        $('gate').hidden = true;
        $('sid').readOnly = false;
        $('sid').value = R.validStudentId(S.getStudent()) ? S.getStudent() : '';
        $('signout').hidden = true;
        renderQuota();
        renderMine();
        return;
      }
      setupAuth(auth);
    });

    $('floors').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null;
      if (!b) return;
      floor = b.getAttribute('data-f');
      selected = null;
      closeSheet();
      renderFloors();
      draw();
    });
    $('date').addEventListener('change', function () { renderQuota(); renderMine(); paint(); if (selected) openSheet(); });
    function timeChanged() { renderQuota(); renderMine(); paint(); if (selected) openSheet(); }
    $('timeH').addEventListener('change', timeChanged);
    $('timeM').addEventListener('change', timeChanged);
    $('sid').addEventListener('input', function () {
      if ($('sid').readOnly) return;
      $('sid').value = $('sid').value.toUpperCase();
      var id = sid();
      if (id) S.setStudent(id);
      renderQuota();
      renderMine();
    });
    $('scrim').addEventListener('click', function () { selected = null; msg = null; paint(); closeSheet(); });
    $('sheet').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-act]') : null;
      if (b) act(b.getAttribute('data-act'));
    });
    S.subscribe(function () { paint(); renderQuota(); renderMine(); });
    S.onReady(function () {                // the shared data has arrived: start from the shared demo clock
      initWhen(); renderQuota(); renderMine(); paint(); if (selected) openSheet();
    });
    S.onConflict(function (text) {         // another device changed the same place first
      msg = { type: 'err', text: text };
      paint(); renderMine(); if (selected) openSheet();
    });
    setInterval(function () {
      if (S.tick()) { paint(); if (selected) openSheet(); }
      renderMine();
    }, 1000);
  }

  init();
})();

