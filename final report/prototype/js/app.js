/* app.js - UI: floor map, booking panel, desk-QR check-in */
(function () {
  'use strict';
  var F = window.Floors, S = window.Store, R = window.Rules;
  var NS = 'http://www.w3.org/2000/svg';
  var GLYPH = { available: '\u2713', reserved: '\u2026', occupied: '\u2715', verification: '?' };
  var STATUS_TEXT = { available: 'Available', reserved: 'Reserved', occupied: 'Occupied', verification: 'Under verification' };

  var seatById = {};
  F.SEATS.forEach(function (s) { seatById[s.id] = s; });

  var floor = '4F', selected = null, chosen = 60, flash = null, lastKey = '', prevMine = null, scanSeat = null;
  var $ = function (id) { return document.getElementById(id); };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtClock(ts) { var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
  function fmtHM(ts) { var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function fmtCount(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return (h ? h + ':' + pad(m) : m) + ':' + pad(s % 60);
  }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function student() { var v = $('studentId').value.trim().toUpperCase(); return v.length >= 3 ? v : ''; }
  function svgEl(name, attrs, text) {
    var e = document.createElementNS(NS, name);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text != null) e.textContent = text;
    return e;
  }

  /* ---------- map ---------- */
  function drawShape(g, sh) {
    var el;
    if (sh.poly) el = svgEl('polygon', { points: sh.poly, 'class': 's-' + sh.cls });
    else el = svgEl('rect', { x: sh.x, y: sh.y, width: sh.w, height: sh.h, 'class': 's-' + sh.cls });
    g.appendChild(el);
    if (sh.label) g.appendChild(svgEl('text', { x: sh.lx, y: sh.ly, 'class': 'lbl' + (sh.small ? ' sm' : ''), 'text-anchor': 'middle' }, sh.label));
  }

  function drawMap() {
    var fl = F.FLOORS[floor], wrap = $('mapWrap');
    wrap.innerHTML = '';
    var svg = svgEl('svg', { viewBox: fl.viewBox, role: 'group', 'aria-label': 'Seat map of ' + fl.name, 'class': 'map' });
    var g = svgEl('g', {});
    drawShape(g, fl.base);
    (fl.extraBase || []).forEach(function (b) { drawShape(g, b); });
    fl.shapes.forEach(function (sh) { drawShape(g, sh); });
    fl.texts.forEach(function (t) {
      var attrs = { x: t.x, y: t.y, 'class': 'lbl' + (t.small ? ' sm' : '') + (t.bold ? ' bold' : ''), 'text-anchor': 'middle' };
      if (t.rot) attrs.transform = 'rotate(' + t.rot + ' ' + t.x + ' ' + t.y + ')';
      g.appendChild(svgEl('text', attrs, t.t));
    });
    fl.icons.forEach(function (ic) {
      g.appendChild(svgEl('circle', { cx: ic.x, cy: ic.y, r: 11, 'class': 'icon' }));
      g.appendChild(svgEl('text', { x: ic.x, y: ic.y + 4, 'class': 'icon-t', 'text-anchor': 'middle' }, ic.g));
    });
    svg.appendChild(g);
    var seats = svgEl('g', {});
    F.SEATS.filter(function (s) { return s.floor === floor; }).forEach(function (s) {
      var sg = svgEl('g', { transform: 'translate(' + s.x + ',' + s.y + ')', 'data-id': s.id, tabindex: 0, role: 'button' });
      sg.appendChild(svgEl('rect', { x: -9, y: -9, width: 18, height: 18, rx: 4, 'class': 'seat-box' }));
      sg.appendChild(svgEl('text', { x: 0, y: 4, 'class': 'seat-g', 'text-anchor': 'middle' }, ''));
      sg.appendChild(svgEl('title', {}, s.id));
      seats.appendChild(sg);
    });
    svg.appendChild(seats);
    wrap.appendChild(svg);
    $('floorTitle').textContent = fl.name;
    updateSeats();
    renderTabs();
  }

  function myBooking() { var sid = student(); return sid ? R.activeBookingOf(S.get(), sid) : null; }

  function updateSeats() {
    var st = S.get(), mine = myBooking();
    var nodes = $('mapWrap').querySelectorAll('g[data-id]');
    Array.prototype.forEach.call(nodes, function (n) {
      var id = n.getAttribute('data-id'), s = st.seats[id] || { status: 'available' };
      n.setAttribute('class', 'seat st-' + s.status + (id === selected ? ' selected' : '') + (mine && mine.seatId === id ? ' mine' : ''));
      n.lastChild.previousSibling.textContent = GLYPH[s.status];
      n.setAttribute('aria-label', 'Seat ' + id + ', ' + STATUS_TEXT[s.status] + (mine && mine.seatId === id ? ', your seat' : ''));
      n.lastChild.textContent = id + ' - ' + STATUS_TEXT[s.status];
    });
  }

  /* ---------- tabs + summary ---------- */
  function seatsOf(fk) { return F.SEATS.filter(function (s) { return s.floor === fk; }).map(function (s) { return s.id; }); }

  function renderTabs() {
    var nav = $('floorTabs');
    nav.innerHTML = '';
    Object.keys(F.FLOORS).forEach(function (fk) {
      var b = document.createElement('button');
      b.className = 'tab' + (fk === floor ? ' active' : '');
      b.textContent = F.FLOORS[fk].label;
      b.setAttribute('aria-pressed', fk === floor ? 'true' : 'false');
      b.onclick = function () { floor = fk; drawMap(); };
      nav.appendChild(b);
    });
  }

  function renderSummary() {
    var st = S.get(), html = '', tot = { available: 0, total: 0 };
    Object.keys(F.FLOORS).forEach(function (fk) {
      var c = R.counts(st, seatsOf(fk));
      tot.available += c.available; tot.total += c.total;
      html += '<div class="sumrow" data-floor="' + fk + '"><div class="sumtop"><b>' + F.FLOORS[fk].label + '</b><span>' +
        c.available + ' / ' + c.total + ' available</span></div><div class="bar">' +
        '<i class="g" style="width:' + (100 * c.available / c.total) + '%"></i>' +
        '<i class="y" style="width:' + (100 * c.reserved / c.total) + '%"></i>' +
        '<i class="r" style="width:' + (100 * c.occupied / c.total) + '%"></i></div></div>';
    });
    html += '<div class="sumtot">Total: <b>' + tot.available + '</b> of ' + tot.total + ' seats available</div>';
    $('summary').innerHTML = html;
    Array.prototype.forEach.call($('summary').querySelectorAll('.sumrow'), function (r) {
      r.onclick = function () { floor = r.getAttribute('data-floor'); drawMap(); };
    });
  }

  /* ---------- panel ---------- */
  function seatCardHTML(sid, st, now, used, mine) {
    if (!selected) return '<div class="card"><h2>Select a seat</h2><p class="hint">Click any seat on the map to see its status and book it.</p></div>';
    var info = seatById[selected], s = st.seats[selected], b = s.bookingId ? st.bookings[s.bookingId] : null;
    var h = '<div class="card"><h2>Seat ' + esc(selected) + '</h2><p class="hint">' + esc(info.zoneName) + ' &middot; ' + F.FLOORS[info.floor].label + '</p>' +
      '<p><span class="pill st-' + s.status + '">' + GLYPH[s.status] + ' ' + STATUS_TEXT[s.status] + '</span></p>';
    if (s.status === 'available') {
      if (!sid) h += '<p class="hint">Enter your Student ID (top right) to book.</p>';
      else if (mine) h += '<p class="hint">You already have an active booking. Finish or cancel it first.</p>';
      else {
        var remain = R.CFG.DAILY_MAX_MIN - used, opts = '';
        if (remain < R.CFG.MIN_MIN) h += '<p class="msg warn">Daily limit reached (' + R.CFG.DAILY_MAX_MIN + ' min).</p>';
        else {
          var top = Math.min(R.CFG.MAX_MIN, remain);
          if (chosen > top) chosen = top - (top % R.CFG.STEP_MIN);
          if (chosen < R.CFG.MIN_MIN) chosen = R.CFG.MIN_MIN;
          for (var m = R.CFG.MIN_MIN; m <= top; m += R.CFG.STEP_MIN) {
            opts += '<option value="' + m + '"' + (m === chosen ? ' selected' : '') + '>' + (m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min') + '</option>';
          }
          h += '<label class="lab" for="dur">Booking length</label><select id="dur">' + opts + '</select>' +
            '<button class="btn block" data-act="book">Reserve this seat</button>' +
            '<p class="hint">Starts now. Scan the desk QR within ' + R.CFG.GRACE_MIN + ' min or the seat is released.</p>';
        }
      }
    } else if (s.status === 'reserved' && b) {
      h += '<p class="hint">' + (mine && mine.id === b.id ? 'This is your reservation.' : 'Held for another student. Released in ') +
        (mine && mine.id === b.id ? '' : '<b data-count="' + b.graceDeadline + '"></b> if no one checks in.') + '</p>';
    } else if (s.status === 'occupied' && b) {
      h += '<p class="hint">In use until about <b>' + fmtHM(b.endAt) + '</b>.</p>';
    }
    return h + '</div>';
  }

  function mineCardHTML(mine, now) {
    if (!mine) return '';
    var info = seatById[mine.seatId], h = '<div class="card mine-card">';
    if (mine.status === 'reserved') {
      h += '<h2>Your reservation</h2><p><span class="pill st-reserved">\u2026 Reserved</span> Seat <b>' + esc(mine.seatId) + '</b></p>' +
        '<p class="big">Scan desk QR within <b data-count="' + mine.graceDeadline + '"></b></p>' +
        '<p class="hint">' + info.zoneName + ', ' + F.FLOORS[info.floor].label + ' &middot; ' + mine.durationMin + ' min</p>' +
        '<button class="btn block" data-act="scan">Simulate desk-QR scan</button>' +
        '<div class="row"><button class="btn small ghost" data-act="locate">Show on map</button>' +
        '<button class="btn small ghost danger" data-act="cancel">Cancel booking</button></div>';
    } else {
      h += '<h2>You are checked in</h2><p><span class="pill st-occupied">\u2715 Occupied</span> Seat <b>' + esc(mine.seatId) + '</b></p>' +
        '<p class="big">Time left <b data-count="' + mine.endAt + '"></b></p>' +
        '<p class="hint">Until ' + fmtHM(mine.endAt) + ' &middot; ' + info.zoneName + ', ' + F.FLOORS[info.floor].label + '</p>' +
        '<div class="row"><button class="btn small ghost" data-act="locate">Show on map</button>' +
        '<button class="btn small ghost danger" data-act="finish">Finish early</button></div>';
    }
    return h + '</div>';
  }

  function quotaHTML(sid, used) {
    if (!sid) return '<div class="card"><h2>Your time today</h2><p class="hint">Enter a Student ID to start (any ID with 3+ characters works in this prototype).</p></div>';
    var pct = Math.min(100, 100 * used / R.CFG.DAILY_MAX_MIN);
    return '<div class="card"><h2>Your time today</h2><div class="quota"><i style="width:' + pct + '%"></i></div>' +
      '<p class="hint"><b>' + used + '</b> / ' + R.CFG.DAILY_MAX_MIN + ' min used &middot; <b>' + Math.max(0, R.CFG.DAILY_MAX_MIN - used) + '</b> min left</p></div>';
  }

  function renderPanel(force) {
    var st = S.get(), now = S.now(), sid = student();
    var mine = sid ? R.activeBookingOf(st, sid) : null, used = sid ? R.usedMinutesToday(st, sid, now) : 0;
    var sel = selected ? st.seats[selected] : null;
    var key = [sid, mine && (mine.id + mine.status), used, selected, sel && (sel.status + sel.bookingId), chosen, flash && flash.text].join('|');
    if (key === lastKey && !force) return;
    lastKey = key;
    var h = '';
    if (flash) h += '<div class="msg ' + flash.type + '">' + esc(flash.text) + '</div>';
    h += mineCardHTML(mine, now) + seatCardHTML(sid, st, now, used, mine) + quotaHTML(sid, used);
    $('panel').innerHTML = h;
    updateCountdowns();
  }

  function updateCountdowns() {
    var now = S.now();
    Array.prototype.forEach.call(document.querySelectorAll('[data-count]'), function (e) {
      e.textContent = fmtCount(+e.getAttribute('data-count') - now);
    });
    var off = Math.round((S.get().clockOffsetMs || 0) / 60000);
    $('clock').innerHTML = 'Demo clock <b>' + fmtClock(now) + '</b>' + (off ? ' <span class="hint">(+' + off + ' min)</span>' : '');
  }

  function setFlash(type, text) { flash = text ? { type: type, text: text } : null; }

  function act(name) {
    var sid = student(), mine = myBooking();
    var res;
    if (name === 'book') {
      res = S.transact(function (s, now) { return R.book(s, sid, selected, chosen, now); });
      setFlash(res.ok ? 'ok' : 'err', res.ok ? 'Seat reserved. Scan the desk QR within ' + R.CFG.GRACE_MIN + ' minutes.' : res.message);
    } else if (name === 'scan' && mine) {
      res = S.transact(function (s, now) { return R.checkIn(s, sid, mine.seatId, now); });
      setFlash(res.ok ? 'ok' : 'err', res.ok ? 'Checked in. Enjoy your study session.' : res.message);
    } else if ((name === 'cancel' || name === 'finish') && mine) {
      res = S.transact(function (s, now) { return R.endBooking(s, sid, mine.id, now); });
      setFlash(res.ok ? 'ok' : 'err', res.ok ? (name === 'cancel' ? 'Booking cancelled. The seat is green again.' : 'Session finished. The seat is green again.') : res.message);
    } else if (name === 'locate' && mine) {
      floor = seatById[mine.seatId].floor; selected = mine.seatId; drawMap();
    }
    renderPanel(true);
  }

  /* ---------- desk-QR link (?scan=SEAT-ID) ---------- */
  function openScanModal(id) {
    var m = $('modal'), body = $('mBody');
    m.hidden = false;
    $('mSeat').textContent = seatById[id] ? 'Desk QR for seat ' + id + ' (' + seatById[id].zoneName + ', ' + F.FLOORS[seatById[id].floor].label + ')' : '';
    if (!seatById[id]) {
      body.innerHTML = '<div class="msg err">Unknown desk QR code: ' + esc(id) + '</div>';
      $('mAction').hidden = true; return;
    }
    body.innerHTML = '<label class="lab" for="mSid">Student ID</label><input id="mSid" type="text" value="' + esc(student()) + '" maxlength="20">' +
      '<div id="mResult"></div>';
    $('mAction').hidden = false;
    $('mAction').onclick = function () {
      var v = $('mSid').value.trim().toUpperCase();
      $('studentId').value = v; S.setStudent(v);
      var res = S.transact(function (s, now) { return R.checkIn(s, v.length >= 3 ? v : '', id, now); });
      $('mResult').innerHTML = '<div class="msg ' + (res.ok ? 'ok' : 'err') + '">' + esc(res.ok ? 'Check-in successful. Your seat is now red (occupied).' : res.message) + '</div>';
      if (res.ok) $('mAction').hidden = true;
      floor = seatById[id].floor; selected = id; drawMap(); renderPanel(true);
    };
  }

  function closeModal() {
    $('modal').hidden = true;
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* file:// may block */ }
  }

  /* ---------- wiring ---------- */
  function onData() {
    var mine = myBooking();
    if (prevMine && !mine) {
      var b = S.get().bookings[prevMine.id];
      if (b && b.status === 'expired') setFlash('warn', 'Your reservation for ' + b.seatId + ' was released: the desk QR was not scanned within ' + R.CFG.GRACE_MIN + ' minutes.');
      else if (b && b.status === 'completed' && b.usedMinutes == null) setFlash('ok', 'Your booked time has ended. The seat is green again.');
    }
    prevMine = mine;
    updateSeats(); renderSummary(); renderPanel(); updateCountdowns();
  }

  function init() {
    S.init();
    $('mapNote').textContent = F.NOTE;
    $('studentId').value = S.getStudent();
    $('studentId').addEventListener('input', function () {
      S.setStudent($('studentId').value.trim().toUpperCase()); setFlash(); prevMine = myBooking(); updateSeats(); renderPanel(true);
    });
    $('mapWrap').addEventListener('click', function (e) {
      var n = e.target.closest ? e.target.closest('g[data-id]') : null;
      if (n) { selected = n.getAttribute('data-id'); setFlash(); updateSeats(); renderPanel(true); }
    });
    $('mapWrap').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var n = e.target.closest ? e.target.closest('g[data-id]') : null;
      if (n) { e.preventDefault(); selected = n.getAttribute('data-id'); setFlash(); updateSeats(); renderPanel(true); }
    });
    $('panel').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-act]') : null;
      if (b) act(b.getAttribute('data-act'));
    });
    $('panel').addEventListener('change', function (e) {
      if (e.target.id === 'dur') { chosen = +e.target.value; renderPanel(true); }
    });
    $('ff5').onclick = function () { S.advanceMinutes(5); };
    $('ff10').onclick = function () { S.advanceMinutes(10); };
    $('reset').onclick = function () { S.reset(); selected = null; setFlash('ok', 'Demo data reset.'); prevMine = myBooking(); onData(); renderPanel(true); };
    $('mClose').onclick = closeModal;

    prevMine = myBooking();
    S.subscribe(onData);
    drawMap(); renderSummary(); renderPanel(true);
    setInterval(function () { S.tick(); updateCountdowns(); }, 1000);

    var q = new URLSearchParams(location.search), scan = q.get('scan');
    if (F.FLOORS[q.get('floor')]) { floor = q.get('floor'); drawMap(); }
    if (q.get('demo')) {                       // ?demo=1 : pre-book one seat on this floor (used for screenshots)
      if (!student()) { $('studentId').value = 'DEMO-001'; S.setStudent('DEMO-001'); }
      var free = F.SEATS.filter(function (s) { return s.floor === floor && S.get().seats[s.id].status === 'available'; })[3];
      if (free && !myBooking()) {
        selected = free.id;
        S.transact(function (s, now) { return R.book(s, student(), free.id, 60, now); });
      }
      updateSeats(); renderPanel(true);
    }
    if (scan) { openScanModal(scan); if (seatById[scan]) { floor = seatById[scan].floor; selected = scan; drawMap(); renderPanel(true); } }
  }
  init();
})();
