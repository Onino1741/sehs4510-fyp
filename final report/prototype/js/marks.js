/* Status shapes on seats and rooms, so green / grey / red are not the only cue. */
(function () {
  var NS = "http://www.w3.org/2000/svg";
  var MARK = {
    available: '<text class="ink" y="5" text-anchor="middle">A</text>',
    reserved: '<circle class="ringink dash" r="9"/><text class="ink" y="5" text-anchor="middle">R</text>',
    verification: '<text class="ink q" y="6" text-anchor="middle">?</text>',
    occupied: '<g class="ink"><circle cy="-4.2" r="3.3"/><path d="M-6.4 8.2c0-4.6 2.6-6.4 6.4-6.4s6.4 1.8 6.4 6.4z"/></g>'
  };
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }
  function statusOf(el) {
    var c = el.getAttribute("class") || "";
    if (/\bst-available\b/.test(c)) return "available";
    if (/\bst-verification\b/.test(c)) return "verification";
    if (/\bst-occupied\b/.test(c)) return "occupied";
    if (/\bst-reserved\b/.test(c) || /\bst-upcoming\b/.test(c)) return "reserved";
    if (/\bc-r\b/.test(c)) return "occupied";
    if (/\bc-y\b/.test(c)) return "reserved";
    return "available";
  }
  function place(el, g) {
    if (g.getAttribute("data-at") === "1") return;
    if (!el.classList.contains("room")) {
      g.setAttribute("transform", "translate(0,1)");
      g.setAttribute("data-at", "1");
      return;
    }
    var tile = el.querySelector(".rtile");
    if (!tile || !tile.getBBox) return;
    var b;
    try { b = tile.getBBox(); } catch (e) { return; }
    if (!b.width) return;
    var small = b.width < 80;
    var sc = small ? 0.7 : Math.max(0.9, Math.min(1.5, Math.min(b.width, b.height) / 70));
    var y = small ? (b.y + b.height / 2) : (b.y + Math.min(b.height * 0.2, 26));
    g.setAttribute("transform", "translate(" + (b.x + b.width / 2) + "," + y + ") scale(" + sc + ")");
    g.setAttribute("data-at", "1");
  }
  function ensure(el) {
    if (!el) return;
    var st = statusOf(el);
    var g = el.querySelector(".mk");
    if (!g) {
      g = document.createElementNS(NS, "g");
      g.setAttribute("class", "mk");
      el.appendChild(g);
    }
    if (g.getAttribute("data-st") !== st) {
      g.setAttribute("data-st", st);
      g.innerHTML = MARK[st];
    }
    place(el, g);
  }
  function stamp(root) {
    if (!root || !root.querySelectorAll) return;
    try { each(root.querySelectorAll("[data-id]"), ensure); } catch (e) { /* a mark must not stop Reset */ }
  }
  if (window.MapView && window.MapView.create && !window.MapView.create._mk) {
    var orig = window.MapView.create;
    var wrapped = function (host) {
      var view = orig.apply(this, arguments);
      var upd = view.update;
      view.update = function () {
        var out = upd.apply(this, arguments);
        stamp(host);
        return out;
      };
      stamp(host);
      return view;
    };
    wrapped._mk = true;
    window.MapView.create = wrapped;
  }
  var leg = document.getElementById("legend");
  if (leg && window.MutationObserver) {
    var busy = false;
    new MutationObserver(function () {
      if (busy) return;
      busy = true;
      each(leg.querySelectorAll(".seat, .room"), ensure);
      if (!leg.querySelector(".st-verification")) {
        var src = leg.querySelector(".seat.st-reserved");
        var tag = src && src.closest ? src.closest(".tag") : null;
        if (tag) {
          var neu = tag.cloneNode(true);
          var seat = neu.querySelector(".seat");
          seat.setAttribute("class", (seat.getAttribute("class") || "").replace(/\bst-reserved\b/, "st-verification"));
          var old = neu.querySelector(".mk");
          if (old) old.parentNode.removeChild(old);
          var cap = neu.querySelector("small");
          if (cap) cap.textContent = "Verifying";
          tag.parentNode.insertBefore(neu, tag.nextSibling);
          ensure(seat);
        }
      }
      busy = false;
    }).observe(leg, { childList: true });
  }
})();
