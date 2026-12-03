/* MapView: shared SVG renderer for the library floor maps.
 *   var mv = MapView.create(hostEl, '4F', { theme:'dark'|'light', labels:bool, zoom:bool, onPick:fn });
 *   mv.update(storeState, { selected:id, dim:function(meta){...} });
 * Geometry comes from Floors.GEO (traced from the official CPCE plans).
 */
(function (root) {
  'use strict';

  var F = root.Floors;
  var NS = 'http://www.w3.org/2000/svg';

  // 24x24 line icons, drawn white on a coloured chip
  var ICONS = {
    bolt: '<path d="M13.5 2 5 13.5h6L10 22l9-12h-6.2z" fill="currentColor" stroke="none"/>',
    pc: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M9 20h6M12 16v4"/>',
    opac: '<path d="M5 4h9a2 2 0 0 1 2 2v6H7a2 2 0 0 0-2 2z"/><path d="M5 14v3a2 2 0 0 0 2 2h4"/><circle cx="16.5" cy="16.5" r="3"/><path d="m18.8 18.8 2.2 2.2"/>',
    selfcheck: '<path d="M4 5h7v14H4zM13 5h7v14h-7z"/><path d="m6.5 12 1.8 1.8 3.2-3.6"/>',
    copier: '<path d="M7 9V4h10v5"/><rect x="4" y="9" width="16" height="8" rx="2"/><path d="M7 14h10v6H7z"/>',
    photocopier: '<path d="M7 9V4h10v5"/><rect x="4" y="9" width="16" height="8" rx="2"/><path d="M7 14h10v6H7z"/>',
    lift: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="m9 9 3-3 3 3M9 15l3 3 3-3"/>',
    stairs: '<path d="M3 20h5v-5h5v-5h5V5h3"/>',
    wc_m: '<circle cx="12" cy="4.5" r="2"/><path d="M9 9h6v6h-1.6v6h-2.8v-6H9z"/>',
    wc_f: '<circle cx="12" cy="4.5" r="2"/><path d="m12 9 4.2 9h-3v4h-2.4v-4h-3z"/>',
    wc_acc: '<circle cx="10" cy="4" r="2"/><path d="M10 7.5v6h5l2.5 5M7 12.5a5 5 0 1 0 6.4 6.2"/>',
    exit: '<path d="M10 3H4v18h6"/><path d="M9 12h12M17 8l4 4-4 4"/>',
    entrance: '<path d="M14 3h6v18h-6"/><path d="M3 12h12M11 8l4 4-4 4"/>',
    desk: '<path d="M3 18h18M5 18a7 7 0 0 1 14 0"/><path d="M12 8V5"/>',
    pod: '<circle cx="8" cy="9" r="2.4"/><circle cx="16" cy="9" r="2.4"/><circle cx="12" cy="16" r="2.4"/>',
    door: '<path d="M6 21V4h9l3 2v15M6 21h14"/><circle cx="13" cy="13" r=".8" fill="currentColor"/>'
  };
  var CHIP = {
    charge: 'amber', exit: 'green', entrance: 'green', pc: 'cyan'
  };

  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }
  function colourOf(status) { return status === 'available' ? 'g' : (status === 'occupied' ? 'r' : 'y'); }

  function icon(name, x, y, size, cls) {
    var k = size / 24;
    return '<g class="ic ' + (cls || '') + '" transform="translate(' + (x - size / 2) + ',' + (y - size / 2) + ') scale(' + k + ')">' + (ICONS[name] || '') + '</g>';
  }

  function chip(p) {
    var tone = CHIP[p.t] || 'cyan';
    return '<g class="poi ' + tone + ' t-' + p.t + '" transform="translate(' + p.x + ',' + p.y + ')">' +
      '<circle class="poi-halo" r="31"/><circle class="poi-bg" r="24"/>' + icon(p.t, 0, 0, 28, 'poi-ic') + '</g>';
  }

  function seatMarkup(s) {
    var h = 15;
    var back = '';
    var d = s.dir;
    if (d === 's') back = '<rect class="back" x="-11" y="-15" width="22" height="7" rx="3.5"/>';
    else if (d === 'n') back = '<rect class="back" x="-11" y="8" width="22" height="7" rx="3.5"/>';
    else if (d === 'e') back = '<rect class="back" x="-15" y="-11" width="7" height="22" rx="3.5"/>';
    else back = '<rect class="back" x="8" y="-11" width="7" height="22" rx="3.5"/>';
    var badges = '';
    if (s.power) {
      badges += '<g class="badge b-power" transform="translate(12,-12)"><circle r="8.5"/>' + icon('bolt', 0, 0, 12, 'b-ic') + '</g>';
    }
    if (s.computer) {
      badges += '<g class="badge b-pc" transform="translate(-12,-12)"><circle r="8.5"/>' + icon('pc', 0, 0, 12, 'b-ic') + '</g>';
    }
    return '<g class="seat st-available c-g" data-id="' + s.id + '" transform="translate(' + s.x + ',' + s.y + ')">' +
      '<title>' + esc(s.id) + ' | ' + esc(s.zoneName) + '</title>' +
      '<circle class="ring" r="23"/>' +
      '<rect class="chair" x="-' + h + '" y="-' + h + '" width="30" height="30" rx="8"/>' + back +
      '<rect class="gloss" x="-9" y="-9" width="18" height="6" rx="3"/>' + badges +
      '<circle class="hit" r="22"/></g>';
  }

  function build(geo, opts) {
    var P = [];
    var fp = '<path id="fp-' + geo.id + '" d="' + geo.footprint + '"/>';
    var wallD = geo.layers.wall;
    var solidD = geo.layers.solid;
    P.push('<defs>' + fp + '<path id="wl-' + geo.id + '" d="' + wallD + '" fill-rule="evenodd"/>' +
      '<path id="ms-' + geo.id + '" d="' + (geo.layers.mass || '') + '" fill-rule="evenodd"/>' +
      '<path id="sd-' + geo.id + '" d="' + solidD + '" fill-rule="evenodd"/>' +
      '<filter id="blur-' + geo.id + '" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="14"/></filter>' +
      '<filter id="blur2-' + geo.id + '" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="4"/></filter>' +
      '<pattern id="grid-' + geo.id + '" width="64" height="64" patternUnits="userSpaceOnUse"><path class="grid-ln" d="M64 0H0V64" fill="none"/></pattern>' +
      '<pattern id="hatch-' + geo.id + '" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="14" height="14" class="hatch-bg"/><rect width="5" height="14" class="hatch-ln"/></pattern>' +
      '</defs>');

    var gid = geo.id;
    // ground shadow + slab side (extrusion towards the viewer)
    var slabN = opts.lite ? 1 : 16;
    if (opts.lite) P.push('<use class="slab-shadow lite-shadow" href="#fp-' + gid + '" transform="translate(8,22)"/>');
    else P.push('<use class="slab-shadow" href="#fp-' + gid + '" transform="translate(10,34)" filter="url(#blur-' + gid + ')"/>');
    var side = '';
    for (var k = slabN; k >= 1; k--) side += '<use class="slab-side" href="#fp-' + gid + '" transform="translate(0,' + k + ')"/>';
    P.push('<g class="slab">' + side + '</g>');
    P.push('<use class="floor" href="#fp-' + gid + '"/>');
    P.push('<use class="floor-grid" href="#fp-' + gid + '" fill="url(#grid-' + gid + ')"/>');

    // zones
    var Z = ['casual', 'orange', 'lblue', 'beige', 'glass', 'news', 'bookx', 'arrivals', 'counter'];
    P.push('<g class="zones">');
    Z.forEach(function (n) { if (geo.layers[n]) P.push('<path class="z z-' + n + '" d="' + geo.layers[n] + '" fill-rule="evenodd"/>'); });
    P.push('</g>');

    // service strips (official yellow service points)
    P.push('<g class="services">');
    geo.services.forEach(function (s) { P.push('<rect class="svc" x="' + s.x + '" y="' + s.y + '" width="' + s.w + '" height="' + s.h + '" rx="5"/>'); });
    P.push('</g>');

    // raised mass blocks, solid blocks + walls. lite = phone booking map: two layers, no blur.
    var massN = opts.lite ? 1 : 12, solidN = opts.lite ? 1 : 12, wallN = opts.lite ? 1 : 10;
    if (!opts.lite) P.push('<use class="wall-shadow" href="#ms-' + gid + '" transform="translate(8,14)" filter="url(#blur2-' + gid + ')"/>');
    var mx = '';
    for (k = 1; k <= massN; k++) mx += '<use class="mass-side" href="#ms-' + gid + '" transform="translate(0,-' + (massN - k) + ')"/>';
    P.push('<g class="masses">' + mx + '<use class="mass-top" href="#ms-' + gid + '" transform="translate(0,-' + massN + ')"/></g>');
    if (!opts.lite) P.push('<use class="wall-shadow" href="#sd-' + gid + '" transform="translate(8,14)" filter="url(#blur2-' + gid + ')"/>');
    var sx = '';
    for (k = 1; k <= solidN; k++) sx += '<use class="solid-side" href="#sd-' + gid + '" transform="translate(0,-' + (solidN - k) + ')"/>';
    P.push('<g class="solids">' + sx + '<use class="solid-top" href="#sd-' + gid + '" transform="translate(0,-' + solidN + ')"/>' +
      (opts.lite ? '' : '<path class="solid-hatch" d="' + solidD + '" fill-rule="evenodd" transform="translate(0,-' + solidN + ')" fill="url(#hatch-' + gid + ')"/>') + '</g>');
    if (!opts.lite) P.push('<use class="wall-shadow" href="#wl-' + gid + '" transform="translate(8,14)" filter="url(#blur2-' + gid + ')"/>');
    var wx = '';
    for (k = 1; k <= wallN; k++) wx += '<use class="wall-side" href="#wl-' + gid + '" transform="translate(0,-' + (wallN - k) + ')"/>';
    P.push('<g class="walls">' + wx + '<use class="wall-top" href="#wl-' + gid + '" transform="translate(0,-' + wallN + ')"/></g>');

    // study rooms
    P.push('<g class="rooms">');
    geo.rooms.forEach(function (r) {
      var cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      var fs = Math.max(22, Math.min(40, Math.min(r.w, r.h) * 0.38));
      P.push('<g class="room res st-available c-g" data-id="' + r.id + '">' +
        '<title>Study Room ' + r.n + '</title>' +
        '<path class="rtile" d="' + r.d + '" fill-rule="evenodd"/>' +
        '<path class="rglow" d="' + r.d + '" fill-rule="evenodd"/>' +
        '<text class="rnum" x="' + cx + '" y="' + (cy + fs * 0.36) + '" text-anchor="middle" style="font-size:' + fs + 'px">' + r.n + '</text></g>');
    });
    geo.pods.forEach(function (p) {
      var cx = p.x + p.w / 2, cy = p.y + p.h / 2;
      P.push('<g class="room pod res st-available c-g" data-id="' + p.id + '"><title>Group Study Pod</title>' +
        '<rect class="rtile" x="' + (p.x - 6) + '" y="' + (p.y - 6) + '" width="' + (p.w + 12) + '" height="' + (p.h + 12) + '" rx="14"/>' +
        '<rect class="rglow" x="' + (p.x - 6) + '" y="' + (p.y - 6) + '" width="' + (p.w + 12) + '" height="' + (p.h + 12) + '" rx="14"/>' +
        icon('pod', cx, cy, 30, 'pod-ic') + '</g>');
    });
    P.push('</g>');

    // tables
    P.push('<g class="tables">');
    geo.tables.forEach(function (t) {
      P.push('<rect class="table" x="' + t.x + '" y="' + t.y + '" width="' + t.w + '" height="' + t.h + '" rx="8"/>');
    });
    P.push('</g>');

    // seats
    P.push('<g class="seats">');
    geo.seats.forEach(function (s) { P.push(seatMarkup(s)); });
    P.push('</g>');

    // facilities
    P.push('<g class="pois">');
    geo.pois.forEach(function (p) { P.push(chip(p)); });
    P.push('</g>');

    if (opts.labels) P.push('<g class="zlabels"></g>');
    return P.join('');
  }

  // Put each zone name in a blank part of that zone. The frame stays, the fill is transparent,
  // and the measured text is kept inside the frame so neighbouring names do not collide.
  // Raster of the walls, solid blocks and masses (1 pixel = 4 plan units), so a label never sits on them.
  var maskCache = {};
  function wallMask(geo) {
    if (maskCache[geo.id]) return maskCache[geo.id];
    var sc = 0.25, cw = Math.ceil(geo.w * sc), ch = Math.ceil(geo.h * sc), data = null, floorData = null;
    try {
      var cv = document.createElement('canvas');
      cv.width = cw; cv.height = ch;
      var cx = cv.getContext('2d');
      cx.scale(sc, sc);
      cx.fillStyle = '#000';
      ['wall', 'solid', 'mass'].forEach(function (n) {
        if (geo.layers[n]) cx.fill(new Path2D(geo.layers[n]), 'evenodd');
      });
      data = cx.getImageData(0, 0, cw, ch).data;
      cx.setTransform(1, 0, 0, 1, 0, 0);
      cx.clearRect(0, 0, cw, ch);
      cx.scale(sc, sc);
      cx.fill(new Path2D(geo.footprint), 'evenodd');
      floorData = cx.getImageData(0, 0, cw, ch).data;
    } catch (e) { data = null; floorData = null; }
    var fn = function (x0, y0, x1, y1) {          // does the plan-space rectangle touch a wall?
      if (!data) return false;
      var a = Math.max(0, Math.floor(x0 * sc)), b = Math.min(cw - 1, Math.floor(x1 * sc));
      var c = Math.max(0, Math.floor(y0 * sc)), d = Math.min(ch - 1, Math.floor(y1 * sc));
      for (var yy = c; yy <= d; yy++) {
        for (var xx = a; xx <= b; xx++) if (data[(yy * cw + xx) * 4 + 3] > 0) return true;
      }
      return false;
    };
    fn.inFloor = function (x0, y0, x1, y1) {        // the centre and the bottom edge lie on the floor plate
      if (!floorData) return true;
      var pts = [[(x0 + x1) / 2, (y0 + y1) / 2], [(x0 + x1) / 2, y1]];
      for (var i = 0; i < pts.length; i++) {
        var xx = Math.floor(pts[i][0] * sc), yy = Math.floor(pts[i][1] * sc);
        if (xx < 0 || yy < 0 || xx >= cw || yy >= ch || floorData[(yy * cw + xx) * 4 + 3] === 0) return false;
      }
      return true;
    };
    maskCache[geo.id] = fn;
    return fn;
  }

  function layoutZoneLabels(svg, geo, opts) {
    if (!opts.labels) return;
    var hostG = svg.querySelector('.zlabels');
    if (!hostG) return;
    hostG.innerHTML = '';
    var onWall = wallMask(geo);
    var lift = opts.lite ? 3 : 12;                 // walls are drawn raised, so their side face reaches up

    var blocks = [];
    function addBlock(x, y, hw, hh, isSeat) { blocks.push({ x0: x - hw, y0: y - hh, x1: x + hw, y1: y + hh, seat: !!isSeat }); }
    var tight = false;               // last resort: leave only the chair itself free of labels
    geo.seats.forEach(function (s) { addBlock(s.x, s.y, 30, 30, true); });
    geo.tables.forEach(function (t) { addBlock(t.x + t.w / 2, t.y + t.h / 2, t.w / 2 + 6, t.h / 2 + 6); });
    geo.rooms.forEach(function (r) { addBlock(r.x + r.w / 2, r.y + r.h / 2, r.w / 2 + 4, r.h / 2 + 4); });
    geo.pods.forEach(function (p) { addBlock(p.x + p.w / 2, p.y + p.h / 2, p.w / 2 + 6, p.h / 2 + 6); });
    geo.pois.forEach(function (p) { addBlock(p.x, p.y, 30, 30); });
    var placed = [];

    function clear(x0, y0, x1, y1) {
      if (x0 < 4 || y0 < 4 || x1 > geo.w - 4 || y1 > geo.h - 4) return false;
      if (onWall(x0 - 3, y0 - 2, x1 + 3, y1 + lift)) return false;
      if (y0 >= 120 && !onWall.inFloor(x0, y0, x1, y1)) return false;   // not outside the building (the strip name may sit above the top wall)
      var i, b;
      for (i = 0; i < blocks.length; i++) {
        b = blocks[i];
        var sh = tight && b.seat ? 6 : 0;
        if (x0 < b.x1 - sh && x1 > b.x0 + sh && y0 < b.y1 - sh && y1 > b.y0 + sh) return false;
      }
      for (i = 0; i < placed.length; i++) {
        b = placed[i];
        if (x0 < b.x1 + 10 && x1 > b.x0 - 10 && y0 < b.y1 + 8 && y1 > b.y0 - 8) return false;
      }
      return true;
    }

    var probe = document.createElementNS(NS, 'text');
    probe.setAttribute('class', 'zl');
    probe.setAttribute('text-anchor', 'middle');
    hostG.appendChild(probe);

    function wordWidth(str, fs) {
      probe.style.fontSize = fs + 'px';
      probe.textContent = str;
      return probe.getComputedTextLength();
    }

    function wrap(name, fs, maxW) {
      var words = name.split(' ');
      var lines = [], cur = '', i, next;
      for (i = 0; i < words.length; i++) {
        if (wordWidth(words[i], fs) > maxW) return null;
        next = cur ? cur + ' ' + words[i] : words[i];
        if (cur && wordWidth(next, fs) > maxW) { lines.push(cur); cur = words[i]; }
        else cur = next;
      }
      if (cur) lines.push(cur);
      return lines;
    }

    function ink(lines, fs) {
      probe.style.fontSize = fs + 'px';
      probe.innerHTML = lines.map(function (ln, i) {
        return '<tspan x="0" dy="' + (i === 0 ? 0 : (fs * 1.08).toFixed(1)) + '">' + esc(ln) + '</tspan>';
      }).join('');
      var b = probe.getBBox();
      var padX = Math.max(12, fs * 0.7);
      var padY = Math.max(5, fs * 0.34);
      return { bw: b.width + padX * 2, bh: b.height + padY * 2, lines: lines, fs: fs };
    }

    function find(z, m, clusterTop, clusterCx, pad) {
      pad = pad || 0;                 // narrow zones may borrow some free space around them
      var zx = z.bbox[0] - pad, zy = z.bbox[1] - pad, zw = z.bbox[2] + pad * 2, zh = z.bbox[3] + pad * 2;
      var bw = m.bw, bh = m.bh;
      var minX = zx + bw / 2 + 2, maxX = zx + zw - bw / 2 - 2;
      if (minX > maxX) return null;
      var cx = Math.min(maxX, Math.max(minX, clusterCx));
      var ys = [], xs = [cx], y, step;
      var yJust = clusterTop - bh / 2 - 6;
      ys.push(yJust);
      var yLimit = zy < 120 ? bh / 2 + 4 : zy - bh * 0.35;
      for (y = yJust - 8; y >= yLimit; y -= 8) ys.push(y);
      for (y = yJust + 8; y <= zy + zh - bh / 2; y += 8) ys.push(y);
      ys.sort(function (a, b) { return Math.abs(a - yJust) - Math.abs(b - yJust); });   // nearest rows first
      for (step = 14; step < zw; step += 14) xs.push(cx - step, cx + step);
      var i, j, x, yy, x0, y0, x1, y1;
      for (i = 0; i < ys.length; i++) {
        for (j = 0; j < xs.length; j++) {
          x = Math.min(maxX, Math.max(minX, xs[j]));
          yy = ys[i];
          x0 = x - bw / 2; y0 = yy - bh / 2; x1 = x + bw / 2; y1 = yy + bh / 2;
          // The outer wall sits on a zone that starts near the top of the plan. Keep the frame off that wall.
          if (zy < 120 && y0 < zy && y1 > zy - 6) continue;
          if (clear(x0, y0, x1, y1)) return { x: x, y: yy };
        }
      }
      return null;
    }

    var zones = geo.zones.filter(function (z) { return z.seatable; }).slice();
    zones.sort(function (a, b) { return a.bbox[2] - b.bbox[2]; });
    var fsMax = opts.lite ? 30 : 20;
    var fsMin = 13;

    zones.forEach(function (z) {
      var zx = z.bbox[0], zy = z.bbox[1], zw = z.bbox[2], zh = z.bbox[3];
      var mine = geo.seats.filter(function (s) { return s.zone === z.id; });
      var clusterTop = zy + 8, clusterCx = zx + zw / 2;
      if (mine.length) {
        clusterTop = Math.min.apply(null, mine.map(function (s) { return s.y; })) - 32;
        var xs = mine.map(function (s) { return s.x; });
        clusterCx = (Math.min.apply(null, xs) + Math.max.apply(null, xs)) / 2;
      }
      var chosen = null, fs, lines, m, spot;
      for (fs = fsMax; fs >= fsMin && !chosen; fs--) {
        lines = wrap(z.name, fs, Math.max(36, zw - 36));
        if (!lines) continue;
        m = ink(lines, fs);
        if (m.bw > zw - 4) continue;
        spot = find(z, m, clusterTop, clusterCx);
        if (spot) chosen = { m: m, spot: spot };
      }
      // A narrow zone (for example the study-room strip): let the frame use free space just outside it.
      for (var pad = 0; pad <= 300 && !chosen; pad += (pad ? 60 : 30)) {
        for (var pass = 0; pass < 2 && !chosen; pass++) {
          tight = pass === 1;
          for (fs = Math.min(fsMax, 17); fs >= fsMin && !chosen; fs--) {
            var widths = [Math.max(70, zw + pad), 130, 95];      // one long line, or a taller block that fits a gap
            for (var wi = 0; wi < widths.length && !chosen; wi++) {
              lines = wrap(z.name, fs, widths[wi]);
              if (!lines) continue;
              m = ink(lines, fs);
              spot = find(z, m, clusterTop, clusterCx, pad);
              if (spot) chosen = { m: m, spot: spot };
            }
          }
        }
      }
      tight = false;
      if (!chosen) {
        fs = fsMin;
        lines = wrap(z.name, fs, Math.max(36, zw - 8)) || z.name.split(' ');
        m = ink(lines, fs);
        var minX = zx + Math.min(m.bw, zw) / 2;
        var maxX = zx + zw - Math.min(m.bw, zw) / 2;
        var y = Math.max(m.bh / 2 + 4, clusterTop - m.bh / 2);
        if (zy < 120 && y - m.bh / 2 < zy && y + m.bh / 2 > zy - 6) y = Math.max(m.bh / 2 + 4, zy - 6 - m.bh / 2);
        spot = { x: Math.min(Math.max(clusterCx, minX), maxX), y: y };
        chosen = { m: m, spot: spot };
      }
      // A name that had to sit outside its own zone gets a thin leader and a dot inside the zone.
      var sp = chosen.spot;
      if (sp.x < zx || sp.x > zx + zw || sp.y < zy || sp.y > zy + zh) {
        var tx = zx + zw / 2, ty = zy + zh / 2;
        if (mine.length) {
          tx = mine.reduce(function (a, s) { return a + s.x; }, 0) / mine.length;
          ty = mine.reduce(function (a, s) { return a + s.y; }, 0) / mine.length;
        }
        var lead = document.createElementNS(NS, 'path');
        lead.setAttribute('class', 'zl-lead');
        lead.setAttribute('d', 'M' + sp.x.toFixed(1) + ',' + sp.y.toFixed(1) + 'L' + tx.toFixed(1) + ',' + ty.toFixed(1));
        var dot = document.createElementNS(NS, 'circle');
        dot.setAttribute('class', 'zl-dot');
        dot.setAttribute('cx', tx.toFixed(1)); dot.setAttribute('cy', ty.toFixed(1)); dot.setAttribute('r', '6');
        hostG.appendChild(lead); hostG.appendChild(dot);
      }
      var g = document.createElementNS(NS, 'g');
      g.setAttribute('class', 'zl-pill');
      g.setAttribute('transform', 'translate(' + chosen.spot.x.toFixed(1) + ',' + chosen.spot.y.toFixed(1) + ')');
      var rect = document.createElementNS(NS, 'rect');
      rect.setAttribute('x', (-chosen.m.bw / 2).toFixed(1));
      rect.setAttribute('y', (-chosen.m.bh / 2).toFixed(1));
      rect.setAttribute('width', chosen.m.bw.toFixed(1));
      rect.setAttribute('height', chosen.m.bh.toFixed(1));
      rect.setAttribute('rx', Math.min(chosen.m.bh / 2, chosen.m.fs).toFixed(1));
      var text = document.createElementNS(NS, 'text');
      text.setAttribute('class', 'zl');
      text.setAttribute('text-anchor', 'middle');
      text.style.fontSize = chosen.m.fs + 'px';
      text.innerHTML = chosen.m.lines.map(function (ln, i) {
        return '<tspan x="0" dy="' + (i === 0 ? 0 : (chosen.m.fs * 1.08).toFixed(1)) + '">' + esc(ln) + '</tspan>';
      }).join('');
      g.appendChild(rect);
      g.appendChild(text);
      hostG.appendChild(g);
      var box = text.getBBox();
      text.setAttribute('transform', 'translate(' + (-(box.x + box.width / 2)).toFixed(2) + ',' + (-(box.y + box.height / 2)).toFixed(2) + ')');
      placed.push({
        x0: chosen.spot.x - chosen.m.bw / 2,
        y0: chosen.spot.y - chosen.m.bh / 2,
        x1: chosen.spot.x + chosen.m.bw / 2,
        y1: chosen.spot.y + chosen.m.bh / 2
      });
    });
    probe.remove();
  }

  function create(host, floorId, opts) {
    opts = opts || {};
    var geo = F.FLOORS[floorId].geo;
    host.innerHTML = '';
    host.classList.remove('split');
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'mapsvg theme-' + (opts.theme || 'dark') + (opts.lite ? ' lite' : ''));
    svg.setAttribute('viewBox', '0 0 ' + geo.w + ' ' + geo.h);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.innerHTML = build(geo, opts);
    host.appendChild(svg);
    layoutZoneLabels(svg, geo, opts);

    var nodes = {};
    var alts = {};
    Array.prototype.forEach.call(svg.querySelectorAll('[data-id]'), function (n) { nodes[n.getAttribute('data-id')] = n; });

    // optional split view (wide lobby screen): same geometry, several cropped panels side by side
    if (opts.split && geo.crops) {
      host.classList.add('split');
      var panels = [svg];
      geo.crops.forEach(function (c, i) {
        var s = i === 0 ? svg : document.createElementNS(NS, 'svg');
        if (i > 0) {
          s.setAttribute('class', svg.getAttribute('class'));
          s.setAttribute('preserveAspectRatio', 'xMidYMid meet');
          s.innerHTML = build(geo, opts);
          host.appendChild(s);
          layoutZoneLabels(s, geo, opts);
          panels.push(s);
          Array.prototype.forEach.call(s.querySelectorAll('[data-id]'), function (n) {
            var id = n.getAttribute('data-id');
            (alts[id] = alts[id] || []).push(n);
          });
        }
        s.setAttribute('viewBox', c.x + ' ' + c.y + ' ' + c.w + ' ' + c.h);
        s.style.flex = Math.round(c.w) + ' 1 0';
        // fade the cut edge in plan space (bottom of the north panel / top of the south panel)
        var g = document.createElementNS(NS, 'g');
        g.setAttribute('mask', 'url(#cm' + i + ')');
        while (s.firstChild) g.appendChild(s.firstChild);
        var y0 = i === 0 ? c.y + c.h - 190 : c.y + 190;
        var y1 = i === 0 ? c.y + c.h - 40 : c.y + 40;
        var defs = document.createElementNS(NS, 'defs');
        defs.innerHTML = '<linearGradient id="cg' + i + '" gradientUnits="userSpaceOnUse" x1="0" y1="' + y0 + '" x2="0" y2="' + y1 + '">' +
          '<stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient>' +
          '<mask id="cm' + i + '" maskUnits="userSpaceOnUse" x="' + (c.x - 100) + '" y="' + (c.y - 100) + '" width="' + (c.w + 200) + '" height="' + (c.h + 200) + '">' +
          '<rect x="' + (c.x - 100) + '" y="' + (c.y - 100) + '" width="' + (c.w + 200) + '" height="' + (c.h + 200) + '" fill="url(#cg' + i + ')"/></mask>';
        s.appendChild(defs);
        s.appendChild(g);
      });
    }

    svg.addEventListener('click', function (e) {
      if (svg._dragged) return;
      var n = e.target.closest ? e.target.closest('[data-id]') : null;
      if (opts.onPick) opts.onPick(n ? n.getAttribute('data-id') : null);
    });

    var vb = { x: 0, y: 0, w: geo.w, h: geo.h };
    var resetViewFn = null;
    if (opts.zoom && opts.lite) {
      // Move a bitmap of the map on the GPU. Changing viewBox would repaint every path and drop below 30fps.
      svg.style.transformOrigin = '0 0';
      svg.style.willChange = 'transform';
      var cam = { x: 0, y: 0, s: 1 };
      var dragL = null, pinchL = null, pointersL = {}, rafL = 0, box = host;
      function applyCam() {
        if (rafL) return;
        rafL = requestAnimationFrame(function () {
          rafL = 0;
          svg.style.transform = 'translate3d(' + cam.x.toFixed(1) + 'px,' + cam.y.toFixed(1) + 'px,0) scale(' + cam.s.toFixed(3) + ')';
        });
      }
      var settle = 0;
      function metrics() {
        var r = box.getBoundingClientRect();
        var k = Math.min(r.width / vb.w, r.height / vb.h) || 1;
        return { k: k, ox: (r.width - vb.w * k) / 2, oy: (r.height - vb.h * k) / 2, w: r.width, h: r.height };
      }
      // Finger-move stays on the GPU. When the gesture ends, fold that move into the
      // viewBox and drop the CSS scale, so the vectors are drawn sharp at the new size.
      function commit() {
        if (Math.abs(cam.s - 1) < 0.004 && Math.abs(cam.x) < 0.5 && Math.abs(cam.y) < 0.5) {
          cam.x = 0; cam.y = 0; cam.s = 1;
          svg.style.transform = '';
          return;
        }
        var m = metrics();
        var vx = vb.x + (((m.w / 2 - cam.x) / cam.s) - m.ox) / m.k;
        var vy = vb.y + (((m.h / 2 - cam.y) / cam.s) - m.oy) / m.k;
        var nw = vb.w / cam.s;
        if (nw >= geo.w - 1) {
          vb.x = 0; vb.y = 0; vb.w = geo.w; vb.h = geo.h;
        } else {
          nw = Math.max(geo.w / 5, nw);
          var nh = nw * geo.h / geo.w;
          vb.x = Math.min(Math.max(vx - nw / 2, -40), geo.w - nw + 40);
          vb.y = Math.min(Math.max(vy - nh / 2, -40), geo.h - nh + 40);
          vb.w = nw; vb.h = nh;
        }
        cam.x = 0; cam.y = 0; cam.s = 1;
        svg.style.transform = '';
        svg.setAttribute('viewBox', vb.x + ' ' + vb.y + ' ' + vb.w + ' ' + vb.h);
      }
      function later() {
        clearTimeout(settle);
        settle = setTimeout(commit, 140);
      }
      function zoomAt(mx, my, ns) {
        ns = Math.min(4.5, Math.max(0.55, ns));
        cam.x = mx - (mx - cam.x) * ns / cam.s;
        cam.y = my - (my - cam.y) * ns / cam.s;
        cam.s = ns;
        applyCam();
        later();
      }
      svg.addEventListener('wheel', function (e) {
        e.preventDefault();
        var r = box.getBoundingClientRect();
        zoomAt(e.clientX - r.left, e.clientY - r.top, cam.s * (e.deltaY < 0 ? 1.12 : 1 / 1.12));
      }, { passive: false });
      svg.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        try { svg.setPointerCapture(e.pointerId); } catch (err) {}
        clearTimeout(settle);
        pointersL[e.pointerId] = { x: e.clientX, y: e.clientY };
        var ids = Object.keys(pointersL);
        if (ids.length >= 2) {
          dragL = null;
          var a = pointersL[ids[0]], b = pointersL[ids[1]];
          pinchL = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: cam.s, x: cam.x, y: cam.y };
        } else dragL = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false };
      });
      window.addEventListener('pointermove', function (e) {
        if (!pointersL[e.pointerId]) return;
        e.preventDefault();
        pointersL[e.pointerId] = { x: e.clientX, y: e.clientY };
        var ids = Object.keys(pointersL);
        if (pinchL && ids.length >= 2) {
          var a = pointersL[ids[0]], b = pointersL[ids[1]];
          var r = box.getBoundingClientRect();
          var mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
          var ns = Math.min(4, Math.max(0.8, pinchL.s * (Math.hypot(a.x - b.x, a.y - b.y) || 1) / pinchL.d));
          cam.x = mx - (mx - pinchL.x) * ns / pinchL.s;
          cam.y = my - (my - pinchL.y) * ns / pinchL.s;
          cam.s = ns;
          applyCam();
          svg._dragged = true;
          return;
        }
        if (!dragL) return;
        var dx = e.clientX - dragL.x, dy = e.clientY - dragL.y;
        if (Math.abs(dx) + Math.abs(dy) > 9) dragL.moved = true;
        if (dragL.moved) { cam.x = dragL.cx + dx; cam.y = dragL.cy + dy; applyCam(); }
      }, { passive: false });
      function endPtr(e) {
        delete pointersL[e.pointerId];
        if (Object.keys(pointersL).length < 2) pinchL = null;
        if (dragL && dragL.moved) svg._dragged = true;
        dragL = null;
        if (!Object.keys(pointersL).length) {
          // A pan or pinch just ended: ignore the click that follows it, then allow taps again.
          // (A pinch sets the flag too; it used to stay set, so seats could not be tapped after zooming.)
          if (svg._dragged) setTimeout(function () { svg._dragged = false; }, 120);
          commit();
        }
      }
      window.addEventListener('pointerup', endPtr);
      window.addEventListener('pointercancel', endPtr);   // endPtr also clears the click guard
      svg.addEventListener('dblclick', function () {
        clearTimeout(settle);
        cam.x = 0; cam.y = 0; cam.s = 1;
        svg.style.transform = '';
        vb.x = 0; vb.y = 0; vb.w = geo.w; vb.h = geo.h;
        svg.setAttribute('viewBox', '0 0 ' + geo.w + ' ' + geo.h);
      });
    } else if (opts.zoom) {
      var drag = null;
      var pointers = {};
      var pinch = null;
      var raf = 0;
      function apply() {
        if (raf) return;
        raf = requestAnimationFrame(function () {
          raf = 0;
          svg.setAttribute('viewBox', vb.x + ' ' + vb.y + ' ' + vb.w + ' ' + vb.h);
        });
      }
      function clamp() {
        vb.w = Math.min(geo.w * 1.4, Math.max(geo.w / 6, vb.w));
        vb.h = vb.w * geo.h / geo.w;
        vb.x = Math.min(Math.max(vb.x, -200), geo.w - vb.w + 200);
        vb.y = Math.min(Math.max(vb.y, -200), geo.h - vb.h + 200);
      }
      function pt(e) {
        var r = svg.getBoundingClientRect();
        var k = Math.min(r.width / vb.w, r.height / vb.h);
        var ox = (r.width - vb.w * k) / 2, oy = (r.height - vb.h * k) / 2;
        return { x: vb.x + (e.clientX - r.left - ox) / k, y: vb.y + (e.clientY - r.top - oy) / k, k: k };
      }
      svg.addEventListener('wheel', function (e) {
        e.preventDefault();
        var p = pt(e);
        var f = e.deltaY < 0 ? 0.86 : 1 / 0.86;
        var nw = Math.min(geo.w, Math.max(geo.w / 6, vb.w * f));
        var nh = nw * geo.h / geo.w;
        vb.x = p.x - (p.x - vb.x) * nw / vb.w;
        vb.y = p.y - (p.y - vb.y) * nh / vb.h;
        vb.w = nw; vb.h = nh;
        vb.x = Math.min(Math.max(vb.x, -200), geo.w - vb.w + 200);
        vb.y = Math.min(Math.max(vb.y, -200), geo.h - vb.h + 200);
        apply();
      }, { passive: false });
      function resetView() {
        vb = { x: 0, y: 0, w: geo.w, h: geo.h };
        apply();
      }
      var lastTap = 0;
      svg.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        try { svg.setPointerCapture(e.pointerId); } catch (err) {}
        pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
        var ids = Object.keys(pointers);
        if (ids.length >= 2) {
          drag = null;
          var a = pointers[ids[0]], b = pointers[ids[1]];
          pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, w: vb.w, x: vb.x, y: vb.y };
        } else {
          drag = { x: e.clientX, y: e.clientY, vx: vb.x, vy: vb.y, k: pt(e).k, moved: false };
        }
      });
      window.addEventListener('pointermove', function (e) {
        if (!pointers[e.pointerId]) return;
        e.preventDefault();
        pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
        var ids = Object.keys(pointers);
        if (pinch && ids.length >= 2) {
          var a = pointers[ids[0]], b = pointers[ids[1]];
          var d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
          var mid = pt({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
          vb.w = pinch.w * (pinch.d / d);
          vb.h = vb.w * geo.h / geo.w;
          vb.x = mid.x - (mid.x - pinch.x) * vb.w / pinch.w;
          vb.y = mid.y - (mid.y - pinch.y) * vb.h / (pinch.w * geo.h / geo.w);
          clamp();
          apply();
          svg._dragged = true;
          return;
        }
        if (!drag) return;
        var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 9) drag.moved = true;
        if (drag.moved) { vb.x = drag.vx - dx / drag.k; vb.y = drag.vy - dy / drag.k; apply(); }
      }, { passive: false });
      window.addEventListener('pointerup', function (e) {
        var wasDrag = drag && drag.moved;
        delete pointers[e.pointerId];
        if (Object.keys(pointers).length < 2) pinch = null;
        if (wasDrag) { svg._dragged = true; setTimeout(function () { svg._dragged = false; }, 0); }
        else if (e.pointerType === 'touch' && !svg._dragged) {
          var now = Date.now();
          if (now - lastTap < 320) { resetView(); lastTap = 0; }
          else lastTap = now;
        }
        drag = null;
      });
      window.addEventListener('pointercancel', function (e) { delete pointers[e.pointerId]; pinch = null; drag = null; });
      svg.addEventListener('dblclick', function () { resetView(); });
      resetViewFn = resetView;
    }

    function update(state, o) {
      o = o || {};
      var seats = state.seats;
      Object.keys(nodes).forEach(function (id) {
        var n = nodes[id];
        var st = (seats[id] && seats[id].status) || 'available';
        var key = st + (o.selected === id ? '*' : '') + (o.dim && o.dim(F.RESOURCE_BY_ID[id]) ? '-' : '');
        if (n._key === key) return;
        var had = n._key !== undefined;
        var prevSt = had ? n._key.replace(/[*-]/g, '') : st;
        n._key = key;
        if (had && prevSt !== st) {
          n.classList.add('pop');
          setTimeout(function () { n.classList.remove('pop'); }, 750);
        }
        var base = n.getAttribute('class').replace(/\b(st-\w+|c-[gyr]|sel|dim)\b/g, '').replace(/\s+/g, ' ').trim();
        var cls = base + ' st-' + st + ' c-' + colourOf(st) + (o.selected === id ? ' sel' : '') +
          (o.dim && o.dim(F.RESOURCE_BY_ID[id]) ? ' dim' : '');
        n.setAttribute('class', cls);
        (alts[id] || []).forEach(function (a) { a.setAttribute('class', cls); });
      });
    }

    return {
      svg: svg,
      update: update,
      geo: geo,
      nodes: nodes,
      resetView: function () { if (resetViewFn) resetViewFn(); }
    };
  }

  root.MapView = { create: create, icon: icon, ICONS: ICONS, colourOf: colourOf };
})(window);




