(function () {
  'use strict';

  var F = window.Floors;
  var S = window.Store;
  var R = window.Rules;
  var MV = window.MapView;

  var floor = '4F';
  var selected = null;
  var flash = null;
  var view = null;
  var filters = { avail: false, power: false, pc: false };
  var log = [];                 // always keep a session copy so buttons keep working offline
  var cloudLog = [];
  var cloudLogReady = false;
  var unsubLogs = null;
  var lastSig = '';
  var panelSig = '';

  function $(id) { return document.getElementById(id); }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtClock(ts) { var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
  function fmtTime(ts) { var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function fmtCount(ms) { var s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + pad(s % 60); }
  function svgIcon(n) { return '<svg viewBox="0 0 24 24">' + MV.ICONS[n] + '</svg>'; }

  function studentId() {
    var el = $('studentId');
    var v = el ? el.value.trim().toUpperCase() : (S.getStudent() || '');
    return R.validStudentId(v) ? v : '';           // 8 digits + S or A, like a CPCE student number
  }

  function addLog(text) {
    var entry = { t: S.now(), text: text };
    log.unshift(entry);
    if (log.length > 40) log.pop();
    // Fire-and-forget: never await, never throw into click handlers.
    try { S.appendLog(text, { page: 'admin', actor: 'admin' }); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------- date / time viewer */
  // The console shows live data until a later date or time is picked. Then every place that has a booking
  // covering that moment is shown as reserved (grey), like the student page does for a chosen slot.
  var userPicked = false;           // true once the user typed a date or time
  var cache = null;                 // the state that is drawn, rebuilt on every refresh
  function dateStr(ts) { var d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function viewAt() {
    var ds = $('vdate').value, tm = $('vtimeH').value + ':' + $('vtimeM').value;
    if (!ds || !tm) return S.now();
    var p = ds.split('-'), t = tm.split(':');
    return new Date(+p[0], +p[1] - 1, +p[2], +t[0], +t[1] || 0, 0, 0).getTime();
  }
  function isFuture() { return viewAt() > S.now() + 60000; }
  function shown() {
    if (cache) return cache;
    var real = S.get();
    if (!isFuture()) { cache = real; return cache; }
    var at = viewAt(), seats = {};
    Object.keys(real.seats).forEach(function (id) {
      seats[id] = { status: R.slotTaken(real, id, at, at + 1) ? 'reserved' : 'available', bookingId: null };
    });
    cache = { seats: seats, bookings: real.bookings };
    return cache;
  }
  function dropCache() { cache = null; }
  function syncViewer() {
    var now = S.now(), a = document.activeElement;
    $('vdate').min = dateStr(now);
    if (!userPicked && !(a && (a.id === 'vdate' || a.id === 'vtimeH' || a.id === 'vtimeM'))) {
      $('vdate').value = dateStr(now);
      var slot = new Date(Math.floor(now / 900000) * 900000);
      $('vtimeH').value = pad(slot.getHours());
      $('vtimeM').value = pad(slot.getMinutes());
    }
    var at = viewAt(), fut = isFuture();
    var day = new Date(at).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    var hours = R.isOpenDay(at) ? 'rooms and pod ' + R.hoursText(at, 'room') + ' · open seats ' + R.hoursText(at, 'seat') : 'closed (Sunday)';
    $('whenbar').className = 'whenbar' + (fut ? ' future' : '');
    $('vinfo').textContent = fut
      ? 'Showing bookings for ' + day + ' ' + fmtTime(at) + ' · ' + hours + '. Press Now for live data.'
      : 'Live · ' + day + ': ' + hours;
  }
  function activeBookingsOn(id, at) {          // bookings of one place that start on the day of `at`
    var from = R.dayStart(at), to = from + 24 * 3600000, live = { upcoming: 1, reserved: 1, checked_in: 1 };
    return Object.keys(S.get().bookings).map(function (k) { return S.get().bookings[k]; })
      .filter(function (b) { return b.seatId === id && live[b.status] && b.startAt < to && b.endAt > from; })
      .sort(function (a, b) { return a.startAt - b.startAt; });
  }

  function resIds(fk, type) {
    return F.byFloor(fk).filter(function (r) { return !type || r.type === type; }).map(function (r) { return r.id; });
  }

  /* ------------------------------------------------------------------ map */
  function dim(meta) {
    if (!meta) return false;
    var on = filters.avail || filters.power || filters.pc;
    if (!on) return false;
    var st = (shown().seats[meta.id] || {}).status || 'available';
    if (filters.avail && st !== 'available') return true;
    if (filters.power && !(meta.type === 'seat' && meta.feature.power)) return true;
    if (filters.pc && !(meta.type === 'seat' && meta.feature.computer)) return true;
    return false;
  }

  function drawMap() {
    view = MV.create($('mapWrap'), floor, { theme: 'light', labels: true, zoom: true, onPick: pick });
    paintMap();
  }
  function resetMapView() {
    if (view && view.resetView) view.resetView();
  }
  function paintMap() { if (view) view.update(shown(), { selected: selected, dim: dim }); }

  function pick(id) {
    selected = id;
    flash = null;
    paintMap();
    renderPanel();
  }

  /* ------------------------------------------------------------- toolbar */
  function renderTabs() {
    var nav = $('tabs');
    nav.innerHTML = '';
    F.ORDER.forEach(function (fk) {
      var c = R.counts(shown(), resIds(fk));
      var b = document.createElement('button');
      b.className = fk === floor ? 'active' : '';
      b.innerHTML = fk.charAt(0) + '/F<small>' + c.available + ' free</small>';
      b.onclick = function () { floor = fk; selected = null; drawMap(); renderAll(true); };
      nav.appendChild(b);
    });
  }

  function renderChips() {
    var defs = [
      { k: 'avail', label: 'Available only', icon: null },
      { k: 'power', label: 'Power seats', icon: 'bolt' },
      { k: 'pc', label: 'Computer seats', icon: 'pc' }
    ];
    $('chips').innerHTML = defs.map(function (d) {
      return '<button class="chip' + (filters[d.k] ? ' on' : '') + '" data-k="' + d.k + '">' + (d.icon ? svgIcon(d.icon) : '') + d.label + '</button>';
    }).join('');
  }

  function renderLegend() {
    $('legend').innerHTML =
      '<span><i class="g"></i>Available</span><span><i class="y"></i>Reserved / verifying</span><span><i class="r"></i>Occupied</span>' +
      '<span><b class="b p">' + svgIcon('bolt') + '</b>Power</span><span><b class="b c">' + svgIcon('pc') + '</b>Computer</span>';
  }

  /* -------------------------------------------------------------- sidebar */
  function stack(c) {
    var k = 100 / Math.max(1, c.total);
    return '<div class="stack"><i class="g" style="width:' + (c.available * k) + '%"></i><i class="y" style="width:' + ((c.reserved + c.verification) * k) + '%"></i><i class="r" style="width:' + (c.occupied * k) + '%"></i></div>';
  }

  function renderKpi() {
    var all = resIds(floor);
    var c = R.counts(shown(), all);
    var util = Math.round(100 * (c.occupied + c.reserved + c.verification) / Math.max(1, c.total));
    var html = '<h2>Occupancy overview <small>' + F.FLOORS[floor].name + '</small></h2>' +
      '<div class="kpis">' +
      '<div class="kpi g"><b>' + c.available + '</b><span>Available</span></div>' +
      '<div class="kpi y"><b>' + (c.reserved + c.verification) + '</b><span>Reserved</span></div>' +
      '<div class="kpi r"><b>' + c.occupied + '</b><span>Occupied</span></div></div>' +
      stack(c) + '<div class="floors">';
    F.ORDER.forEach(function (fk) {
      var f = R.counts(shown(), resIds(fk));
      html += '<div class="frow"><b>' + fk + '</b>' + stack(f) + '<span>' + f.available + ' / ' + f.total + '</span></div>';
    });
    html += '</div><p class="meta" style="margin-top:10px">Utilisation on this floor: <b>' + util + '%</b> (reserved + occupied, seats and rooms).</p>';
    $('kpi').innerHTML = html;
  }

  function renderZones() {
    var geo = F.FLOORS[floor].geo;
    var rows = [];
    geo.zones.forEach(function (z) {
      if (!z.seatable) return;
      var ids = F.byFloor(floor).filter(function (r) { return r.type === 'seat' && r.zone === z.id; }).map(function (r) { return r.id; });
      if (ids.length) rows.push({ name: z.name, c: R.counts(shown(), ids) });
    });
    var rooms = F.byFloor(floor).filter(function (r) { return r.type !== 'seat'; }).map(function (r) { return r.id; });
    if (rooms.length) rows.push({ name: 'Study rooms and pods', c: R.counts(shown(), rooms) });
    var html = '<h2>Zone breakdown <small>free / total</small></h2>';
    rows.forEach(function (r) {
      html += '<div class="zrow"><span>' + esc(r.name) + '</span>' + stack(r.c) + '<em>' + r.c.available + '/' + r.c.total + '</em></div>';
    });
    $('zones').innerHTML = html;
  }

  function displayLogRows() {
    return cloudLogReady ? cloudLog : log;
  }
  function renderLog() {
    var rows = displayLogRows();
    var src = cloudLogReady ? 'Firebase' : 'this session';
    var html = '<h2>Edit log <small>' + src + '</small></h2>';
    if (!rows.length) {
      html += '<p class="empty">No actions yet. Staff edits, bookings, check-ins, releases and grace-period expiries are listed here.</p>';
    }
    rows.slice(0, 12).forEach(function (l) {
      var when = l.at ? String(l.at).slice(11, 16) : fmtTime(l.t);
      html += '<div class="logrow"><time>' + esc(when) + '</time><span>' + esc(l.text) + '</span></div>';
    });
    if ($('log')) $('log').innerHTML = html;
  }
  function attachCloudLogs() {
    try {
      if (unsubLogs) { unsubLogs(); unsubLogs = null; }
      if (!S.subscribeLogs) return;
      unsubLogs = S.subscribeLogs(function (rows) {
        cloudLog = rows || [];
        cloudLogReady = true;
        renderLog();
      }, 40);
    } catch (e) {
      cloudLogReady = false;
      renderLog();
    }
  }

  function renderPanel() {
    var panel = $('panel');
    if (!selected) {
      panel.innerHTML = '<h2>Inspector</h2><p class="empty">Select a seat or study room on the map to view its state and manage it. Use the filters above to highlight seats with power outlets or computers.</p>';
      return;
    }
    var meta = F.RESOURCE_BY_ID[selected];
    var fut = isFuture(), at = viewAt();
    var seat = (fut ? shown() : S.get()).seats[selected] || { status: 'available' };
    var b = !fut && seat.bookingId ? S.get().bookings[seat.bookingId] : null;
    var kind = meta.type === 'seat' ? 'Seat' : (meta.type === 'pod' ? 'Group study pod' : 'Study room');

    var html = '<h2>Inspector <small>' + kind + '</small></h2>';
    if (flash) html += '<div class="msg ' + flash.type + '">' + esc(flash.text) + '</div>';
    html += '<div class="big">' + esc(selected) + '</div><div class="meta">' + esc(meta.zoneName) + ' &middot; ' + F.FLOORS[meta.floor].label + '</div>' +
      '<p style="margin-top:8px"><span class="pill ' + seat.status + '">' + seat.status + '</span>';
    if (meta.type === 'seat') {
      html += '<span class="feat">' + (meta.feature.power ? '<b>' + svgIcon('bolt') + 'Power</b>' : '') + (meta.feature.computer ? '<b>' + svgIcon('pc') + 'Computer</b>' : '') + '</span>';
    }
    html += '</p>';

    if (b) {
      html += '<dl class="kv"><dt>Student</dt><dd>' + esc(b.studentId) + '</dd>' +
        '<dt>Booked until</dt><dd>' + fmtTime(b.endAt) + '</dd>' +
        '<dt>Booking</dt><dd>' + esc(b.status) + '</dd>' +
        (b.status === 'reserved' ? '<dt>Grace left</dt><dd id="graceLeft">' + fmtCount(b.graceDeadline - S.now()) + '</dd>' : '') + '</dl>';
    }

    if (fut) {
      var list = activeBookingsOn(selected, at);
      html += '<div class="sub">Bookings on ' + new Date(at).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) + '</div>';
      if (!list.length) html += '<p class="meta">No bookings on this day.</p>';
      else {
        html += '<div class="bklist">';
        list.forEach(function (x) {
          html += '<div class="bk"><span><b>' + fmtTime(x.startAt) + '&ndash;' + fmtTime(x.endAt) + '</b> ' + esc(x.studentId) + ' &middot; ' + esc(x.status) + '</span>' +
            (x.startAt > S.now() ? '<button class="btn danger" data-act="cancel:' + esc(x.id) + '">Cancel</button>' : '') + '</div>';
        });
        html += '</div>';
      }
    }
    html += '<div class="field"><label>Student ID<input id="studentId" value="' + esc(R.validStudentId(S.getStudent()) ? S.getStudent() : '') + '" maxlength="9" placeholder="xxxxxxxxS/A" title="8 digits followed by S or A, for example xxxxxxxxS/A"></label>';
    if (meta.type === 'seat') {
      html += '<p class="meta" style="grid-column:1/-1">Public seat. Booked for now only, while the library is open. Fixed 2-hour session (or until closing time), then the seat turns green and the student scans the desk QR again to continue. No duration to choose. Desk QR check-in is still required.</p>';
    } else {
      html += '<label>Duration<select id="duration"><option value="30">30 min</option><option value="60" selected>60 min</option><option value="90">90 min</option><option value="120">120 min</option></select></label>';
    }
    html += '</div>';
    if (fut) {
      html += '<div class="row"><button class="btn" data-act="book">Reserve for ' + fmtTime(at) + '</button></div>' +
        '<p class="meta" style="margin-top:8px">Check-in and overrides work on live data only. Press Now to go back.</p>';
    } else {
      html += '<div class="row"><button class="btn" data-act="book">Reserve</button><button class="btn ghost" data-act="checkin">Check in</button><button class="btn danger" data-act="release">Release</button></div>' +
        '<div class="sub">Admin override</div>' +
        '<div class="row"><button class="btn ghost swatch" data-act="force_available"><i style="background:var(--g)"></i>Available</button>' +
        '<button class="btn ghost swatch" data-act="force_reserved"><i style="background:var(--y)"></i>Reserved</button>' +
        '<button class="btn ghost swatch" data-act="force_occupied"><i style="background:var(--r)"></i>Occupied</button></div>';
    }
    panel.innerHTML = html;
  }

  /* --------------------------------------------------------------- actions */
  function forceStatus(id, status) {
    S.transact(function (state, n) {
      var old = state.seats[id] || { status: 'available', bookingId: null };
      if (old.bookingId && state.bookings[old.bookingId]) state.bookings[old.bookingId].status = 'cancelled';
      state.seats[id] = { status: status, bookingId: null };
      if (status !== 'available') {
        var bid = 'admin_' + n + '_' + id;
        state.bookings[bid] = {
          id: bid, seatId: id, studentId: 'ADMIN', durationMin: 60, createdAt: n, startAt: n,
          endAt: n + 60 * 60000, graceDeadline: n + 10 * 60000,
          checkedInAt: status === 'occupied' ? n : null,
          status: status === 'occupied' ? 'checked_in' : 'reserved'
        };
        state.seats[id].bookingId = bid;
      }
      return { ok: true };
    });
  }

  function setFlash(type, text) { flash = text ? { type: type, text: text } : null; }

  function perform(action) {
    if (!selected) return;
    var sid = studentId();
    var meta = F.RESOURCE_BY_ID[selected];
    var durEl = $('duration');
    var dur = meta.type === 'seat' ? 120 : (durEl ? +durEl.value : 60);
    var res;
    if ((action === 'book' || action === 'checkin') && !sid) {
      setFlash('err', R.STUDENT_ID_HELP);
      addLog('Refused: invalid student ID');
      renderAll(true);
      return;
    }
    if (action === 'book') {
      // rooms and the pod start at :15 or :45, so the console books the slot that is open now
      var wanted = isFuture() ? viewAt() : null;          // a later day or time picked in the viewer
      res = S.transact(function (s, n) {
        var o = { kind: meta.type };
        if (wanted !== null) o.startAt = wanted;
        else if (meta.type !== 'seat') o.startAt = R.defaultStart(n);
        return R.book(s, sid, selected, dur, n, o);
      });
      setFlash(res.ok ? 'ok' : 'err', res.ok ? 'Reserved for ' + sid + ' (' + dur + ' min' + (meta.type !== 'seat' ? ', from ' + fmtTime(res.booking.startAt) : '') + ').' : res.message);
      addLog(res.ok ? 'Reserved ' + selected + ' for ' + sid + ', ' + dur + ' min' : 'Rejected reservation of ' + selected + ': ' + res.message);
    } else if (action.indexOf('cancel:') === 0) {
      var bid = action.slice(7);
      res = S.transact(function (s, n) {
        var bk = s.bookings[bid];
        return bk ? R.endBooking(s, bk.studentId, bid, n) : { ok: false, message: 'Booking not found.' };
      });
      setFlash(res.ok ? 'ok' : 'err', res.ok ? 'Booking cancelled.' : res.message);
      addLog(res.ok ? 'Admin cancelled booking ' + bid : 'Cancel refused: ' + res.message);
    } else if (action === 'checkin') {
      res = S.transact(function (s, n) { return R.checkIn(s, sid, selected, n); });
      setFlash(res.ok ? 'ok' : 'err', res.ok ? 'Checked in.' : res.message);
      addLog(res.ok ? sid + ' checked in at ' + selected : 'Check-in refused at ' + selected + ': ' + res.message);
    } else if (action === 'release' || action === 'force_available') {
      forceStatus(selected, 'available'); setFlash('ok', 'Set to available.'); addLog('Admin released ' + selected);
    } else if (action === 'force_reserved') {
      forceStatus(selected, 'reserved'); setFlash('ok', 'Set to reserved.'); addLog('Admin marked ' + selected + ' as reserved');
    } else if (action === 'force_occupied') {
      forceStatus(selected, 'occupied'); setFlash('ok', 'Set to occupied.'); addLog('Admin marked ' + selected + ' as occupied');
    }
    renderAll(true);
  }

  /* ----------------------------------------------------------------- loop */
  function renderAll(force) {
    var released = S.tick();
    if (released > 0) addLog('Grace period expired: ' + released + ' reservation(s) released automatically');
    dropCache();
    syncViewer();
    paintMap();
    var st = S.get();
    var sig = JSON.stringify(shown().seats) + Object.keys(st.bookings).length + log.length + '|' + isFuture() + viewAt();
    if (force || sig !== lastSig) {
      lastSig = sig;
      renderTabs(); renderKpi(); renderZones(); renderLog();
    }
    var sel = selected && st.seats[selected] ? st.seats[selected] : null;
    var psig = (selected || '') + '|' + (sel ? sel.status + '|' + sel.bookingId : '') + '|' + (flash ? flash.text : '') + '|' + isFuture() + viewAt() +
      (isFuture() && selected ? '|' + activeBookingsOn(selected, viewAt()).map(function (x) { return x.id + x.status; }).join(',') : '');
    if (force || psig !== panelSig) { panelSig = psig; renderPanelLive(); }
    var gl = $('graceLeft');
    if (gl && sel && sel.bookingId && st.bookings[sel.bookingId]) gl.textContent = fmtCount(st.bookings[sel.bookingId].graceDeadline - S.now());
    $('clock').textContent = 'Demo clock ' + fmtClock(S.now());
  }

  // re-render the inspector without stealing focus from its inputs
  function renderPanelLive() {
    var a = document.activeElement;
    if (a && (a.id === 'studentId' || a.id === 'duration')) return;
    var keep = { sid: $('studentId') && $('studentId').value, dur: $('duration') && $('duration').value };
    renderPanel();
    if (keep.sid && $('studentId')) $('studentId').value = keep.sid;
    if (keep.dur && $('duration')) $('duration').value = keep.dur;
  }

  function wire() {
    $('panel').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-act]') : null;
      if (b) perform(b.getAttribute('data-act'));
    });
    $('panel').addEventListener('input', function (e) {
      if (e.target.id === 'studentId') { e.target.value = e.target.value.toUpperCase(); S.setStudent(e.target.value.trim()); }
    });
    $('chips').addEventListener('click', function (e) {
      var c = e.target.closest ? e.target.closest('.chip') : null;
      if (!c) return;
      var k = c.getAttribute('data-k');
      filters[k] = !filters[k];
      renderChips(); paintMap();
    });
    if ($('mapReset')) $('mapReset').onclick = resetMapView;
    $('ffday').onclick = function () { S.advanceMinutes(24 * 60); addLog('Demo clock advanced by 1 day'); renderAll(true); };
    $('ff10').onclick = function () { S.advanceMinutes(10); addLog('Demo clock advanced by 10 minutes'); renderAll(true); };
    $('crowd').onclick = function () {
      var n = S.addCrowd();
      if (S.crowdMovedClock) { userPicked = false; addLog('The library was closed, so the demo clock moved to the next opening hours'); }
      addLog(n < 0 ? 'Could not add the crowd: not connected to the database yet'
        : n === 0 ? 'No simulated students added (no free place is left)'
        : 'Added ' + n + ' simulated students (grey = just booked, red = checked in)');
      renderAll(true);
    };
    $('reset').onclick = function () {
      S.reset(); selected = null; log = []; userPicked = false;
      addLog('Reset: all bookings deleted, every place is available'); renderAll(true);
    };
    function viewerChanged() { userPicked = true; renderAll(true); }
    $('vdate').addEventListener('input', viewerChanged);
    $('vtimeH').addEventListener('change', viewerChanged);
    $('vtimeM').addEventListener('change', viewerChanged);
    $('vnow').onclick = function () { userPicked = false; renderAll(true); };
    $('adminOut').onclick = function () {
      try { sessionStorage.removeItem('cpce-admin-ok'); } catch (e) { /* ignore */ }
      location.reload();
    };
  }

  function fillTimeLists() {
    var hours = '', i;
    for (i = 0; i < 24; i++) hours += '<option value="' + pad(i) + '">' + pad(i) + '</option>';
    var minutes = [0, 15, 30, 45].map(function (n) {
      return '<option value="' + pad(n) + '">' + pad(n) + '</option>';
    }).join('');
    $('vtimeH').innerHTML = hours;
    $('vtimeM').innerHTML = minutes;
  }

  function init() {
    S.init();
    fillTimeLists();
    $('note').textContent = F.NOTE;
    var q = new URLSearchParams(location.search);
    if (F.FLOORS[q.get('floor')]) floor = q.get('floor');
    var want = q.get('select') || q.get('scan');       // ?scan=<seatId> is what a desk QR code opens
    if (want && F.RESOURCE_BY_ID[want]) floor = F.RESOURCE_BY_ID[want].floor;
    renderChips(); renderLegend();
    drawMap();
    wire();
    renderAll(true);
    if (want && F.RESOURCE_BY_ID[want]) { selected = want; paintMap(); renderPanel(); }
    S.subscribe(function () { renderAll(false); });
    S.onConflict(function (text) { setFlash('err', text); addLog('Conflict: ' + text); renderAll(true); });
    // Attach logs after wire(), so a Firestore listener problem cannot block buttons.
    try {
      S.onReady(function () { attachCloudLogs(); });
      S.onStatus(function (st) {
        if (st === 'cloud') attachCloudLogs();
        else { cloudLogReady = false; renderLog(); }
      });
    } catch (e) { cloudLogReady = false; }
    setInterval(function () { renderAll(false); }, 1000);
  }

  var ADMIN_KEY = 'cpce-admin-ok';
  if (sessionStorage.getItem(ADMIN_KEY) === '1') {
    $('adminGate').hidden = true;
    init();
  } else {
    $('adminForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var user = $('adminUser').value.trim();
      var pass = $('adminPass').value;
      if (user === 'admin' && pass === 'admin') {
        sessionStorage.setItem(ADMIN_KEY, '1');
        $('adminGate').hidden = true;
        $('adminMsg').textContent = '';
        init();
      } else {
        $('adminMsg').textContent = 'Username or password is incorrect.';
      }
    });
  }
})();

