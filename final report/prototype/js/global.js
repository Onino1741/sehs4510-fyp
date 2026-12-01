(function () {
  'use strict';

  var F = window.Floors;
  var S = window.Store;
  var R = window.Rules;
  var MV = window.MapView;

  var ORDER = ['6F', '5F', '4F'];           // top of the building at the top of the rail
  var ROTATE_MS = 15000;
  var PAUSE_MS = 60000;

  var floor = '4F';
  var view = null;
  var pausedUntil = 0;
  var rotateTimer = null;
  var q = new URLSearchParams(location.search);

  function $(id) { return document.getElementById(id); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function draw() {
    view = MV.create($('mapWrap'), floor, { theme: 'dark', split: true });
    view.update(S.get());
  }

  function ids(fk) { return F.byFloor(fk).filter(function (r) { return r.type === 'seat'; }).map(function (r) { return r.id; }); }

  function renderRail() {
    var host = $('rail');
    if (!host.children.length) {
      host.innerHTML = ORDER.map(function (fk) {
        return '<button class="fcard" data-f="' + fk + '"><span class="fn"></span><span class="free"><i></i><b></b></span>' +
          '<span class="mini"><b class="g"></b><b class="y"></b><b class="r"></b></span><span class="tick"></span></button>';
      }).join('');
      host.addEventListener('click', function (e) {
        var b = e.target.closest('.fcard');
        if (!b) return;
        pausedUntil = Date.now() + PAUSE_MS;
        go(b.getAttribute('data-f'));
      });
    }
    Array.prototype.forEach.call(host.children, function (b) {
      var fk = b.getAttribute('data-f');
      var c = R.counts(S.get(), ids(fk));
      b.classList.toggle('active', fk === floor);
      b.querySelector('.fn').innerHTML = fk.charAt(0) + '<small>F</small>';
      b.querySelector('.free b').textContent = c.available;
      var k = 100 / Math.max(1, c.total);
      b.querySelector('.mini .g').style.width = (c.available * k) + '%';
      b.querySelector('.mini .y').style.width = ((c.reserved + c.verification) * k) + '%';
      b.querySelector('.mini .r').style.width = (c.occupied * k) + '%';
    });
  }

  function restartTick() {
    var t = document.querySelector('.fcard.active .tick');
    Array.prototype.forEach.call(document.querySelectorAll('.tick'), function (n) { n.classList.remove('run'); });
    if (t && q.get('rotate') !== '0') {
      void t.offsetWidth;
      t.style.setProperty('--dur', ROTATE_MS + 'ms');
      t.classList.add('run');
    }
  }

  function go(fk) {
    if (fk === floor && view) return;
    floor = fk;
    draw();
    renderRail();
    restartTick();
  }

  function legend() {
    function seat(c, extra) {
      return '<svg viewBox="-24 -24 48 48" class="mapsvg theme-dark"><g class="seat c-' + c + ' st-' + (c === 'g' ? 'available' : c === 'r' ? 'occupied' : 'reserved') + '">' +
        '<rect class="chair" x="-15" y="-15" width="30" height="30" rx="8"/><rect class="back" x="-11" y="-15" width="22" height="7" rx="3.5"/>' +
        '<rect class="gloss" x="-9" y="-9" width="18" height="6" rx="3"/>' + (extra || '') + '</g></svg>';
    }
    function badge(kind) {
      var n = kind === 'bolt' ? 'power' : 'pc';
      return '<svg viewBox="-24 -24 48 48" class="mapsvg theme-dark"><g class="badge b-' + n + '"><circle r="17"/>' + MV.icon(kind, 0, 0, 24, 'b-ic') + '</g></svg>';
    }
    function room(c) {
      return '<svg viewBox="-24 -24 48 48" class="mapsvg theme-dark"><g class="room c-' + c + '"><rect class="rtile" x="-17" y="-14" width="34" height="28" rx="6"/></g></svg>';
    }
    function tag(icon, label) {
      return '<span class="tag">' + icon + (label ? '<small>' + label + '</small>' : '') + '</span>';
    }
    $('legend').innerHTML =
      tag(seat('g'), 'Available') + tag(seat('y'), 'Reserved') + tag(seat('r'), 'In use') +
      '<span class="sep"></span>' +
      tag(room('g'), 'Available') + tag(room('y'), 'Reserved') + tag(room('r'), 'In use') +
      '<span class="sep"></span>' +
      tag(badge('bolt')) + tag(badge('pc'));
  }

  function paint() {
    if (!view) return;
    view.update(S.get());
    renderRail();
  }

  function clock() {
    var d = new Date(S.now());
    $('clock').textContent = pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function startRotate() {
    if (q.get('rotate') === '0') return;
    rotateTimer = setInterval(function () {
      if (Date.now() < pausedUntil) return;
      var i = ORDER.indexOf(floor);
      go(ORDER[(i + 1) % ORDER.length]);
    }, ROTATE_MS);
  }

  function init() {
    S.init();
    if (F.FLOORS[q.get('floor')]) floor = q.get('floor');
    legend();
    draw();
    renderRail();
    restartTick();
    clock();
    S.subscribe(paint);
    setInterval(function () { S.tick(); paint(); clock(); }, 1000);
    startRotate();
  }

  init();
})();
