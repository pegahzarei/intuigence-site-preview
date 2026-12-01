/* ============================================================
   The Ultimate Guide: code-locked e-book reader
   Pages are AES-256-GCM encrypted (tools/guide/build.mjs). The reader sends
   email + access code to /api/guide-access, which logs the visit and returns
   the key only for a valid code. Pages render to <canvas>; there is no
   download or print path.
   ============================================================ */
(function () {
  "use strict";

  var BOOK = "assets/guide/book/";
  var TOC = [
    { n: "", t: "About this guide", p: 2 },
    { n: "", t: "Contents", p: 3 },
    { n: "00", t: "The Industrial AI Summit, Houston 2026", p: 4 },
    { n: "01", t: "Industrial AI reference architecture for Microsoft Fabric/Copilot", p: 7 },
    { n: "02", t: "Sovereign industrial AI for plant data, models and know-how", p: 12 },
    { n: "03", t: "Onboarding your plant’s data in 48 hours", p: 21 },
    { n: "04", t: "Optimizing compute and storage for industrial AI", p: 30 },
    { n: "05", t: "Industrial knowledge graphs as infrastructure for industrial AI", p: 46 },
    { n: "06", t: "Your next engineer isn’t human", p: 54 },
    { n: "07", t: "Using AI for capturing your retiring experts’ judgment", p: 61 },
    { n: "08", t: "Capturing tacit knowledge in industrial operations", p: 69 },
    { n: "09", t: "Conversational industrial AI agents for field workers", p: 77 },
    { n: "10", t: "Data security in industrial AI", p: 82 },
    { n: "11", t: "Industrial data readiness for reliable AI deployment", p: 87 }
  ];
  var KEY_STORE = "iai-guide-key", POS_STORE = "iai-guide-page", EMAIL_STORE = "iai-guide-email";
  var API = "/api/guide-access";
  var RATIO = 1.5; // page height / width

  var subtle = window.crypto && window.crypto.subtle;
  var meta = null, key = null, N = 98;
  var pendingPage = null;

  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  var track = function (name, params) { try { window.gtag && window.gtag("event", name, params || {}); } catch (e) {} };
  var pad = function (n) { return String(n).padStart(3, "0"); };
  var b64d = function (s) { return Uint8Array.from(atob(s), function (c) { return c.charCodeAt(0); }); };
  var b64e = function (u8) { var s = ""; u8.forEach(function (b) { s += String.fromCharCode(b); }); return btoa(s); };
  var normalize = function (c) { return c.toUpperCase().replace(/[^A-Z0-9]/g, ""); };

  /* ---------------------------------------------------------- crypto */
  function getMeta() {
    if (!meta) meta = fetch(BOOK + "meta.json", { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("meta " + r.status);
      return r.json();
    }).then(function (m) { N = m.pages; return m; });
    return meta;
  }
  function open(k, bytes) {
    return subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, k, bytes.slice(12));
  }
  function verify(k, m) {
    return open(k, b64d(m.check)).then(function (pt) {
      if (new TextDecoder().decode(pt) !== "intuigence-guide-ok") throw new Error("bad");
      return k;
    });
  }
  // The server checks email + code, logs the visit, and only then returns the key.
  function requestKey(email, code, m) {
    return fetch(API, {
      method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
      body: JSON.stringify({ event: "unlock", email: email, code: code })
    }).then(function (r) {
      if (r.status === 401) throw new Error("code");
      if (r.status === 400) throw new Error("email");
      if (!r.ok) throw new Error("server");
      return r.json();
    }).then(function (j) {
      return subtle.importKey("raw", b64d(j.key), "AES-GCM", true, ["decrypt"]);
    }).then(function (k) {
      return verify(k, m).catch(function () { throw new Error("server"); });
    });
  }
  function logOpen(p) {
    var email = store.get(EMAIL_STORE);
    if (!email) return;
    try {
      fetch(API, {
        method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify({ event: "open", email: email, page: p || 1 })
      }).catch(function () {});
    } catch (e) {}
  }
  function rememberKey(k, m) {
    return subtle.exportKey("raw", k).then(function (raw) {
      store.set(KEY_STORE, m.kdf.salt + "." + b64e(new Uint8Array(raw)));
    });
  }
  function restoreKey(m) {
    var s = store.get(KEY_STORE);
    if (!store.get(EMAIL_STORE)) return Promise.reject(new Error("no email")); // pre-email readers sign in again
    if (!s || s.split(".")[0] !== m.kdf.salt) return Promise.reject(new Error("none"));
    return subtle.importKey("raw", b64d(s.split(".")[1]), "AES-GCM", false, ["decrypt"])
      .then(function (k) { return verify(k, m); });
  }

  /* ---------------------------------------------------------- page images */
  var pages = new Map(), thumbs = new Map(), order = [];
  function fetchImage(path) {
    return fetch(path).then(function (r) {
      if (!r.ok) throw new Error(path + " " + r.status);
      return r.arrayBuffer();
    }).then(function (buf) { return open(key, new Uint8Array(buf)); })
      .then(function (pt) { return createImageBitmap(new Blob([pt], { type: "image/webp" })); });
  }
  function getPage(n) {
    if (!n || n < 1 || n > N) return Promise.resolve(null);
    if (!pages.has(n)) {
      pages.set(n, fetchImage(BOOK + "p" + pad(n) + ".bin").catch(function () { pages.delete(n); return null; }));
      order.push(n);
      while (order.length > 18) {
        var old = order.shift(), pr = pages.get(old);
        pages.delete(old);
        if (pr) pr.then(function (b) { b && setTimeout(function () { b.close(); }, 3000); });
      }
    }
    return pages.get(n);
  }
  function getThumb(n) {
    if (!thumbs.has(n)) thumbs.set(n, fetchImage(BOOK + "t" + pad(n) + ".bin").catch(function () { thumbs.delete(n); return null; }));
    return thumbs.get(n);
  }
  function paint(canvas, bmp, w, h) {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (bmp) { ctx.imageSmoothingQuality = "high"; ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height); }
  }

  /* ---------------------------------------------------------- reader DOM */
  var ICON = {
    list: '<svg viewBox="0 0 16 16"><path d="M5 4h9M5 8h9M5 12h9M2 4h.01M2 8h.01M2 12h.01"/></svg>',
    grid: '<svg viewBox="0 0 16 16"><path d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z"/></svg>',
    x: '<svg viewBox="0 0 16 16"><path d="M3 3l10 10M13 3L3 13"/></svg>',
    prev: '<svg viewBox="0 0 16 16"><path d="M10 3L5 8l5 5"/></svg>',
    next: '<svg viewBox="0 0 16 16"><path d="M6 3l5 5-5 5"/></svg>'
  };
  var R = null; // reader elements

  function buildReader() {
    var el = document.createElement("div");
    el.className = "reader"; el.hidden = true;
    el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "The Ultimate Guide to Industrial Agentic AI");
    el.innerHTML =
      '<div class="r-bar">' +
        '<div class="r-title"><span class="wordmark"><img src="assets/media/logo.svg" alt="" width="20" height="20"><span>Intuigence<b>AI</b></span></span>' +
        '<span class="r-name">The Ultimate Guide to Industrial Agentic AI</span></div>' +
        '<button class="r-btn" data-act="toc" aria-pressed="false">' + ICON.list + '<span class="lbl">Contents</span></button>' +
        '<button class="r-btn" data-act="grid" aria-pressed="false">' + ICON.grid + '<span class="lbl">Pages</span></button>' +
        '<button class="r-btn" data-act="close" aria-label="Close the guide">' + ICON.x + '</button>' +
      '</div>' +
      '<div class="r-stage">' +
        '<p class="r-loading mono">Opening…</p>' +
        '<div class="book"><div class="slot left"><canvas></canvas></div><div class="slot right"><canvas></canvas></div></div>' +
        '<div class="r-hit prev" data-act="prev" aria-hidden="true"></div><div class="r-hit next" data-act="next" aria-hidden="true"></div>' +
        '<div class="r-scrim" data-act="scrim"></div>' +
        '<nav class="r-drawer" aria-label="Contents"><p class="kicker">Contents</p><ol></ol></nav>' +
        '<div class="r-grid" hidden><div class="cells"></div></div>' +
      '</div>' +
      '<div class="r-bar r-foot"><div class="r-nav">' +
        '<button class="r-btn" data-act="prev" aria-label="Previous page">' + ICON.prev + '</button>' +
        '<span class="r-chapter"></span>' +
        '<input class="r-range" type="range" min="1" max="' + N + '" value="1" aria-label="Go to page">' +
        '<span class="r-count"></span>' +
        '<button class="r-btn" data-act="next" aria-label="Next page">' + ICON.next + '</button>' +
      '</div></div>';
    document.body.appendChild(el);

    R = {
      root: el, stage: el.querySelector(".r-stage"), book: el.querySelector(".book"),
      left: el.querySelector(".slot.left"), right: el.querySelector(".slot.right"),
      loading: el.querySelector(".r-loading"), range: el.querySelector(".r-range"),
      count: el.querySelector(".r-count"), chapter: el.querySelector(".r-chapter"),
      drawer: el.querySelector(".r-drawer"), scrim: el.querySelector(".r-scrim"),
      grid: el.querySelector(".r-grid"), cells: el.querySelector(".r-grid .cells"),
      tocBtn: el.querySelector('[data-act="toc"]'), gridBtn: el.querySelector('[data-act="grid"]'),
      prevBtn: el.querySelector('.r-foot [data-act="prev"]'), nextBtn: el.querySelector('.r-foot [data-act="next"]')
    };
    R.range.max = N;

    var ol = R.drawer.querySelector("ol");
    TOC.forEach(function (c) {
      var li = document.createElement("li");
      li.innerHTML = '<button type="button" data-page="' + c.p + '"><span class="mono">' + (c.n || "—") +
        '</span><span class="t"></span><span class="mono">' + c.p + "</span></button>";
      li.querySelector(".t").textContent = c.t;
      ol.appendChild(li);
    });

    el.addEventListener("click", function (e) {
      var t = e.target.closest("[data-act],[data-page]");
      if (!t) return;
      if (t.hasAttribute("data-page")) { closePanels(); go(+t.getAttribute("data-page"), true); return; }
      var a = t.getAttribute("data-act");
      if (a === "next") step(1);
      else if (a === "prev") step(-1);
      else if (a === "close") closeReader();
      else if (a === "toc") toggleDrawer();
      else if (a === "grid") toggleGrid();
      else if (a === "scrim") closePanels();
    });
    R.range.addEventListener("input", function () { R.count.textContent = R.range.value + " / " + N; });
    R.range.addEventListener("change", function () { go(+R.range.value, true); });

    var tx = null, ty = null;
    R.stage.addEventListener("touchstart", function (e) { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
    R.stage.addEventListener("touchend", function (e) {
      if (tx === null) return;
      var dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty; tx = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
    });
    ["contextmenu", "dragstart", "selectstart", "copy"].forEach(function (ev) {
      el.addEventListener(ev, function (e) { e.preventDefault(); });
    });
    var rt;
    window.addEventListener("resize", function () {
      if (el.hidden) return;
      clearTimeout(rt); rt = setTimeout(function () { render(page); }, 120);
    });
  }

  /* ---------------------------------------------------------- layout + rendering */
  var page = 1, busy = false, size = { w: 0, h: 0 }, spread = false;

  function isSpread() { return window.innerWidth >= 900 && window.innerWidth / window.innerHeight > 1.1; }
  function spreadOf(p) {
    if (!spread) return [p];
    if (p <= 1) return [null, 1];
    var l = p % 2 === 0 ? p : p - 1;
    return [l, l + 1 <= N ? l + 1 : null];
  }
  function layout() {
    spread = isSpread();
    var cs = getComputedStyle(R.stage);
    var aw = R.stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    var ah = R.stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    var cols = spread ? 2 : 1;
    var h = Math.floor(Math.min(ah, (aw / cols) * RATIO));
    size = { w: Math.floor(h / RATIO), h: h };
    R.book.className = "book " + (spread ? "spread" : "single");
    R.book.style.width = size.w * cols + "px"; R.book.style.height = size.h + "px";
    [R.left, R.right].forEach(function (s) { s.style.width = size.w + "px"; s.style.height = size.h + "px"; });
    R.right.style.display = spread ? "" : "none";
  }
  function fill(slot, n) {
    return getPage(n).then(function (bmp) {
      paint(slot.querySelector("canvas"), n ? bmp : null, size.w, size.h);
      slot.classList.toggle("filled", !!n);
      if (!n) { var c = slot.querySelector("canvas"); c.getContext("2d").clearRect(0, 0, c.width, c.height); }
    });
  }
  function render(p) {
    layout();
    page = Math.max(1, Math.min(N, p));
    var s = spreadOf(page);
    var jobs = spread ? [fill(R.left, s[0]), fill(R.right, s[1])] : [fill(R.left, s[0])];
    return Promise.all(jobs).then(function () { R.loading.hidden = true; after(); });
  }
  function after() {
    var s = spreadOf(page).filter(Boolean);
    var first = s[0], last = s[s.length - 1];
    R.count.textContent = (s.length > 1 ? first + "–" + last : first) + " / " + N;
    R.range.value = first;
    R.prevBtn.disabled = first <= 1;
    R.nextBtn.disabled = last >= N;
    var ch = chapterOf(first);
    R.chapter.textContent = ch ? (ch.n ? ch.n + "  " : "") + ch.t : "";
    R.drawer.querySelectorAll("button").forEach(function (b) { b.classList.toggle("cur", ch && +b.getAttribute("data-page") === ch.p); });
    store.set(POS_STORE, String(first));
    try { history.replaceState(null, "", "#p=" + first); } catch (e) {}
    for (var k = 1; k <= 4; k++) getPage(last + k);
    for (k = 1; k <= 2; k++) getPage(first - k);
  }
  function chapterOf(p) { var c = null; TOC.forEach(function (x) { if (x.p <= p) c = x; }); return c; }

  function go(p, jump) {
    if (busy) return;
    p = Math.max(1, Math.min(N, p));
    var ch = chapterOf(p);
    if (jump && ch && ch.n) track("guide_chapter", { chapter: ch.n + " " + ch.t });
    R.book.animate && R.book.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
    render(p);
  }

  function step(dir) {
    if (busy) return;
    var s = spreadOf(page), real = s.filter(Boolean);
    var target = dir > 0 ? real[real.length - 1] + 1 : real[0] - 1;
    if (target < 1 || target > N) return;
    var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || !R.book.animate) { render(target); return; }
    busy = true;
    (spread ? flip(dir, s, spreadOf(target), target) : slide(dir, target))
      .catch(function () { return render(target); })
      .then(function () { busy = false; });
  }

  // 3D page turn across the spine
  function flip(dir, cur, nxt, target) {
    var frontN = dir > 0 ? cur[1] : cur[0];
    var backN = dir > 0 ? nxt[0] : nxt[1];
    return Promise.all([getPage(frontN), getPage(backN), getPage(nxt[0]), getPage(nxt[1])]).then(function (b) {
      var leaf = document.createElement("div");
      leaf.className = "leaf";
      leaf.style.width = size.w + "px";
      leaf.style.left = (dir > 0 ? size.w : 0) + "px";
      leaf.style.transformOrigin = dir > 0 ? "left center" : "right center";
      leaf.innerHTML = '<div class="face front"><canvas></canvas><i class="sh"></i></div><div class="face back"><canvas></canvas><i class="sh"></i></div>';
      paint(leaf.querySelector(".front canvas"), b[0], size.w, size.h);
      paint(leaf.querySelector(".back canvas"), b[1], size.w, size.h);
      var shades = leaf.querySelectorAll(".sh");
      shades.forEach(function (s, i) {
        s.style.cssText = "position:absolute;inset:0;pointer-events:none;background:linear-gradient(" +
          ((dir > 0) === (i === 0) ? "90deg" : "270deg") + ",rgba(0,0,0,.4),transparent 75%);opacity:" + (i === 0 ? 0 : 0.6);
      });
      R.book.appendChild(leaf);
      // underneath: reveal the far page of the destination spread
      var under = dir > 0 ? fill(R.right, nxt[1]) : fill(R.left, nxt[0]);
      return under.then(function () {
        var dur = 720, ease = "cubic-bezier(.35,.1,.25,1)";
        var a = leaf.animate([{ transform: "rotateY(0deg)" }, { transform: "rotateY(" + (dir > 0 ? -180 : 180) + "deg)" }], { duration: dur, easing: ease });
        shades[0].animate([{ opacity: 0 }, { opacity: 0.6 }], { duration: dur / 2, easing: "ease-in", fill: "forwards" });
        shades[1].animate([{ opacity: 0.6 }, { opacity: 0 }], { duration: dur / 2, delay: dur / 2, easing: "ease-out", fill: "forwards" });
        return a.finished;
      }).then(function () {
        return dir > 0 ? fill(R.left, nxt[0]) : fill(R.right, nxt[1]);
      }).then(function () {
        leaf.remove(); page = target; after();
      });
    });
  }

  // single-page mode: slide
  function slide(dir, target) {
    var old = R.left.querySelector("canvas");
    var ghost = old.cloneNode(); ghost.className = "slide-out";
    ghost.getContext("2d").drawImage(old, 0, 0);
    ghost.style.width = size.w + "px"; ghost.style.height = size.h + "px";
    R.left.appendChild(ghost);
    return fill(R.left, target).then(function () {
      var a = ghost.animate([{ transform: "translateX(0)", opacity: 1 }, { transform: "translateX(" + (dir > 0 ? -60 : 60) + "%)", opacity: 0 }],
        { duration: 300, easing: "cubic-bezier(.3,.1,.2,1)" });
      R.left.querySelector("canvas:not(.slide-out)").animate([{ transform: "translateX(" + (dir > 0 ? 18 : -18) + "%)", opacity: 0.4 }, { transform: "none", opacity: 1 }],
        { duration: 300, easing: "cubic-bezier(.3,.1,.2,1)" });
      return a.finished;
    }).then(function () { ghost.remove(); page = target; after(); });
  }

  /* ---------------------------------------------------------- panels */
  function toggleDrawer(force) {
    var on = typeof force === "boolean" ? force : !R.drawer.classList.contains("open");
    if (on) toggleGrid(false);
    R.drawer.classList.toggle("open", on); R.scrim.classList.toggle("on", on);
    R.tocBtn.setAttribute("aria-pressed", on);
  }
  var gridBuilt = false, io = null;
  function toggleGrid(force) {
    var on = typeof force === "boolean" ? force : R.grid.hidden;
    if (on) toggleDrawer(false);
    R.grid.hidden = !on; R.gridBtn.setAttribute("aria-pressed", on);
    if (!on) return;
    if (!gridBuilt) {
      gridBuilt = true;
      io = "IntersectionObserver" in window ? new IntersectionObserver(function (ents) {
        ents.forEach(function (en) {
          if (!en.isIntersecting) return;
          io.unobserve(en.target);
          var n = +en.target.getAttribute("data-page"), c = en.target.querySelector("canvas");
          getThumb(n).then(function (b) { if (b) paint(c, b, 160, 240); });
        });
      }, { root: R.grid, rootMargin: "300px" }) : null;
      for (var n = 1; n <= N; n++) {
        var btn = document.createElement("button");
        btn.type = "button"; btn.setAttribute("data-page", n);
        btn.innerHTML = '<canvas width="160" height="240"></canvas><span class="mono">' + n + "</span>";
        R.cells.appendChild(btn);
        if (io) io.observe(btn); else (function (b, k) { getThumb(k).then(function (x) { x && paint(b.querySelector("canvas"), x, 160, 240); }); })(btn, n);
      }
    }
    var shown = spreadOf(page).filter(Boolean);
    R.cells.querySelectorAll("button").forEach(function (b) { b.classList.toggle("cur", shown.indexOf(+b.getAttribute("data-page")) > -1); });
    var cur = R.cells.querySelector("button.cur");
    if (cur) cur.scrollIntoView({ block: "center" });
  }
  function closePanels() { toggleDrawer(false); toggleGrid(false); }

  /* ---------------------------------------------------------- open / close */
  var lastFocus = null;
  function openReader(p) {
    if (!R) buildReader();
    lastFocus = document.activeElement;
    R.root.hidden = false;
    document.documentElement.classList.add("reading");
    R.loading.hidden = false;
    var start = p || +store.get(POS_STORE) || 1;
    render(start);
    R.root.querySelector('[data-act="close"]').focus({ preventScroll: true });
  }
  function closeReader() {
    closePanels();
    R.root.hidden = true;
    document.documentElement.classList.remove("reading");
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    updateGate();
  }

  document.addEventListener("keydown", function (e) {
    if (!R || R.root.hidden) return;
    var k = e.key;
    if ((e.ctrlKey || e.metaKey) && /^[spca]$/i.test(k)) { e.preventDefault(); return; }
    if (k === "Escape") { if (R.drawer.classList.contains("open") || !R.grid.hidden) closePanels(); else closeReader(); }
    else if (e.target === R.range) return;
    else if (k === "ArrowRight" || k === "PageDown" || k === " ") { e.preventDefault(); step(1); }
    else if (k === "ArrowLeft" || k === "PageUp") { e.preventDefault(); step(-1); }
    else if (k === "Home") go(1, true);
    else if (k === "End") go(N, true);
  });

  /* ---------------------------------------------------------- access gate */
  var form = document.querySelector("form[data-guide]");
  var input = form && form.querySelector("input[name=code]");
  var emailIn = form && form.querySelector("input[name=email]");
  var msg = form && form.querySelector(".msg");
  var btn = form && form.querySelector('button[type="submit"]');
  var fields = form ? Array.prototype.slice.call(form.querySelectorAll(".field")) : [];
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function say(text, cls) { if (msg) { msg.className = "msg" + (cls ? " " + cls : ""); msg.textContent = text || ""; } }
  function shake(field) {
    form.classList.remove("shake"); void form.offsetWidth; form.classList.add("shake");
    field.select();
  }
  function updateGate() {
    if (!form) return;
    var unlocked = !!key;
    fields.forEach(function (f) { f.hidden = unlocked; });
    var at = +store.get(POS_STORE);
    btn.textContent = unlocked ? (at > 1 ? "Continue reading at p. " + at : "Open the guide") : "Open the guide";
  }

  if (form) {
    if (!subtle) { say("Your browser can't open the guide. Try a recent Chrome, Edge, Safari or Firefox.", "err"); btn.disabled = true; }
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (key) { logOpen(pendingPage); openReader(pendingPage); pendingPage = null; return; }
      var email = emailIn.value.trim().toLowerCase();
      var code = input.value.trim();
      if (!EMAIL_RE.test(email)) { say("Enter the email address your invitation was sent to.", "err"); emailIn.focus(); return; }
      if (!normalize(code)) { say("Enter the access code from your invitation.", "err"); input.focus(); return; }
      btn.disabled = true; say("Checking your code…");
      getMeta().then(function (m) {
        return requestKey(email, code, m).then(function (k) {
          key = k; store.set(EMAIL_STORE, email); rememberKey(k, m); track("guide_unlock");
          say(""); input.value = ""; updateGate();
          openReader(pendingPage); pendingPage = null;
        }, function (err) {
          if (err.message === "code") { say("That code didn't work. Check it and try again.", "err"); shake(input); return; }
          if (err.message === "email") { say("Enter the email address your invitation was sent to.", "err"); shake(emailIn); return; }
          throw err;
        });
      }).catch(function () {
        say("We couldn't load the guide. Refresh the page or write to info@intuigence.ai.", "err");
      }).then(function () { btn.disabled = false; });
    });
  }

  document.querySelectorAll("[data-guide-page]").forEach(function (row) {
    var openAt = function () {
      var p = +row.getAttribute("data-guide-page");
      if (key) { logOpen(p); openReader(p); return; }
      pendingPage = p;
      say("Enter your email and access code to open this chapter.");
      var first = emailIn && !emailIn.value ? emailIn : input;
      if (first) { first.scrollIntoView({ block: "center", behavior: "smooth" }); first.focus({ preventScroll: true }); }
    };
    row.addEventListener("click", openAt);
    row.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openAt(); } });
  });

  // returning reader: restore the key, reopen at #p=N
  if (subtle) {
    getMeta().then(restoreKey).then(function (k) {
      key = k; updateGate();
      var m = /#p=(\d+)/.exec(location.hash);
      if (m) { logOpen(+m[1]); openReader(+m[1]); }
    }).catch(function () { store.del(KEY_STORE); updateGate(); });
  }
})();
