(function () {
  "use strict";
  var D = window.DECK,
    NOTES = D.notes || {};
  var bar = document.getElementById("bar");
  var KEY = "deck-notes:" + D.id + location.pathname;
  var PV = "deck-pv:" + D.id;
  var presenter = window.name === PV;

  function zh() {
    return /^zh/.test(document.documentElement.lang);
  }
  function t(a, b) {
    return zh() ? a : b;
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function noteOf(name, lang) {
    var n = NOTES[name];
    return (n && n[lang]) || "";
  }
  function fill(box, c) {
    var n = noteOf(c.name, c.lang);
    if (D.noteFilter) n = D.noteFilter(n);
    box.innerHTML = n;
    if (!n) box.appendChild(el("p", "nt-empty", t("这一页没写讲稿", "No notes for this slide")));
    box.scrollTop = 0;
  }
  function small() {
    return matchMedia("(max-width:640px),(max-height:500px)").matches;
  }

  var peer = presenter ? window.opener : null,
    remote = "",
    busy = false;
  function here() {
    var c = D.current();
    return c.name + "/" + c.lang + (D.stepAt ? "/" + D.stepAt() : "");
  }
  function layered() {
    return !!(D.inLayers && D.inLayers());
  }
  function send(type) {
    if (!peer || peer.closed || layered()) return;
    var c = D.current();
    try {
      peer.postMessage(
        {
          kind: "deck-pv",
          deck: D.id,
          type: type,
          index: c.index,
          page: c.name,
          lang: c.lang,
          step: D.stepAt ? D.stepAt() : null,
          ver: D.version ? D.version() : null,
        },
        "*",
      );
    } catch (e) {}
  }
  addEventListener("message", function (e) {
    var m = e.data;
    if (!m || m.kind !== "deck-pv" || m.deck !== D.id) return;
    var fresh = peer !== e.source;
    peer = e.source;
    if (layered()) {
      remote = "";
      return;
    }
    if (m.type === "hello" || (m.type === "ping" && fresh)) {
      send("go");
      return;
    }
    if (m.type !== "go") return;
    if (m.ver && D.setVersion) D.setVersion(m.ver);
    var names = D.list(m.lang).map(function (s) {
        return s.getAttribute("data-page");
      }),
      at = m.page ? names.indexOf(m.page) : m.index;
    if (at < 0) {
      remote = here();
      return;
    }
    remote = names[at] + "/" + m.lang + (D.stepAt && m.step != null ? "/" + m.step : "");
    if (here() === remote) return;
    busy = true;
    try {
      D.show(at, m.lang);
      if (D.setStep && m.step != null) D.setStep(m.step);
    } finally {
      busy = false;
    }
    moved();
  });
  function moved() {
    if (!busy && !layered() && here() !== remote) {
      remote = here();
      send("go");
    }
  }
  document.addEventListener("deck:show", moved);
  document.addEventListener("deck:step", moved);
  document.addEventListener("deck:version", function () {
    remote = here();
    send("go");
  });

  if (presenter) {
    presenterView();
    return;
  }

  var panel = el("div"),
    head = el("div", "nt-head"),
    title = el("b"),
    pvb = el("button", "nt-btn"),
    close = el("button", "nt-x", "×"),
    body = el("div", "nt-body");
  panel.id = "nt";
  head.appendChild(title);
  head.appendChild(pvb);
  head.appendChild(close);
  panel.appendChild(head);
  panel.appendChild(body);
  document.body.appendChild(panel);
  panel.addEventListener(
    "touchstart",
    function (e) {
      e.stopPropagation();
    },
    { passive: true },
  );
  var isOpen = false;

  function render() {
    var c = D.current();
    title.textContent = t("讲稿", "Notes") + "　" + (c.index + 1) + " / " + D.list().length;
    pvb.textContent = t("讲者视图", "Presenter view");
    pvb.title = t(
      "开第二个窗口：这页的讲稿、下一页、计时（P）",
      "Open a second window with notes, next slide and timer (P)",
    );
    close.title = t("收起讲稿（N）", "Close notes (N)");
    fill(body, c);
  }
  function setOpen(on, keep) {
    isOpen = on;
    panel.classList.toggle("open", on);
    document.body.classList.toggle("nt-open", on);
    if (!keep)
      try {
        localStorage.setItem(KEY, on ? "1" : "");
      } catch (e) {}
    if (on) {
      render();
      document.dispatchEvent(new CustomEvent("deck:panel", { detail: "nt" }));
    }
    D.fit();
  }
  function off() {
    if (!document.body.classList.contains("v-nonotes")) return false;
    D.toast(t("这个版本不带讲稿", "This version has no speaker notes"), 2000);
    return true;
  }
  function toggle() {
    if (!off()) setOpen(!isOpen);
  }
  D.setNotes = function (on) {
    if (on && off()) return;
    if (on !== isOpen) setOpen(on, true);
  };
  document.addEventListener("deck:panel", function (e) {
    if (e.detail !== "nt" && isOpen && small()) setOpen(false);
  });
  document.addEventListener("deck:show", function () {
    if (isOpen) render();
  });
  close.onclick = toggle;
  pvb.onclick = openPresenter;

  D.insets.push(function () {
    if (!isOpen) return [0, 0];
    var r = panel.getBoundingClientRect();
    if (!r.width) return [0, 0];
    if (r.left > 1) return [r.width, 0];
    var b = bar.getBoundingClientRect(),
      H = document.documentElement.clientHeight;
    return [0, H - Math.min(r.top, b.height ? b.top - 8 : r.top)];
  });

  function openPresenter() {
    if (off()) return;
    var w = window.open(location.href, PV, "popup,width=1280,height=800");
    if (!w) {
      D.toast(
        t(
          "浏览器拦下了新窗口。允许这个网页弹出窗口，再按 P",
          "The browser blocked the new window. Allow pop-ups for this page, then press P again",
        ),
        5000,
      );
      return;
    }
    peer = w;
    try {
      w.focus();
    } catch (e) {}
  }

  addEventListener("keydown", function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest("input,textarea,select,[contenteditable]")) return;
    if (e.key === "n" || e.key === "N") {
      e.preventDefault();
      toggle();
    } else if (e.key === "p" || e.key === "P") {
      e.preventDefault();
      openPresenter();
    }
  });

  var btn = el("button");
  btn.id = "ntb";
  btn.setAttribute("data-zh", "讲稿");
  btn.setAttribute("data-en", "Notes");
  btn.setAttribute("data-key", "N");
  btn.onclick = toggle;
  bar.insertBefore(btn, document.getElementById("kb"));
  D.labels();
  (D.extraKeys = D.extraKeys || []).push(
    ["N", "讲稿：这一页怎么讲", "Speaker notes for this slide"],
    [
      "P",
      "讲者视图：第二个窗口看讲稿、下一页、计时",
      "Presenter view: notes, next slide and timer in a second window",
    ],
  );

  try {
    if (localStorage.getItem(KEY) === "1") setOpen(true);
  } catch (e) {}

  function presenterView() {
    document.body.classList.add("pv");
    var root = el("div"),
      side = el("div", "pv-side"),
      foot = el("div", "pv-foot");
    var nextLabel = el("p", "pv-label"),
      next = el("div", "pv-next"),
      notesLabel = el("p", "pv-label"),
      notes = el("div", "pv-notes");
    var prev = el("button", "", "‹"),
      num = el("span", "pv-n"),
      fwd = el("button", "", "›");
    var time = el("span", "pv-time"),
      pause = el("button"),
      reset = el("button"),
      clock = el("span", "pv-clock");
    root.id = "pv";
    [nextLabel, next, notesLabel, notes].forEach(function (n) {
      side.appendChild(n);
    });
    [prev, num, fwd, time, pause, reset, clock].forEach(function (n) {
      foot.appendChild(n);
    });
    root.appendChild(side);
    root.appendChild(foot);
    document.body.appendChild(root);

    var TK = "deck-pv-timer:" + D.id,
      clockState;
    try {
      clockState = JSON.parse(sessionStorage.getItem(TK));
    } catch (e) {}
    if (!clockState) clockState = { acc: 0, start: Date.now(), running: true };
    function saveClock() {
      try {
        sessionStorage.setItem(TK, JSON.stringify(clockState));
      } catch (e) {}
    }
    saveClock();
    function elapsed() {
      return clockState.acc + (clockState.running ? Date.now() - clockState.start : 0);
    }
    function two(n) {
      return (n < 10 ? "0" : "") + n;
    }
    function tick() {
      var s = Math.floor(elapsed() / 1000),
        h = Math.floor(s / 3600),
        d = new Date();
      time.textContent = (h ? h + ":" : "") + two(Math.floor(s / 60) % 60) + ":" + two(s % 60);
      clock.textContent = two(d.getHours()) + ":" + two(d.getMinutes());
      root.classList.toggle("pv-paused", !clockState.running);
    }
    pause.onclick = function () {
      if (clockState.running) clockState.acc = elapsed();
      else clockState.start = Date.now();
      clockState.running = !clockState.running;
      saveClock();
      render();
    };
    reset.onclick = function () {
      clockState.acc = 0;
      clockState.start = Date.now();
      saveClock();
      tick();
    };
    prev.onclick = function () {
      D.go(-1);
    };
    fwd.onclick = next.onclick = function () {
      D.go(1);
    };

    function render() {
      var c = D.current(),
        list = D.list(c.lang),
        n = list[c.index + 1];
      document.title = t("讲者视图", "Presenter view") + "｜" + D.titles[c.lang];
      nextLabel.textContent = t("下一页", "Next slide");
      notesLabel.textContent = t("讲稿", "Notes");
      num.textContent = c.index + 1 + " / " + list.length;
      prev.title = t("上一页", "Previous slide");
      fwd.title = t("下一页", "Next slide");
      pause.textContent = clockState.running ? t("暂停", "Pause") : t("继续", "Resume");
      reset.textContent = t("重新计时", "Reset timer");
      fill(notes, c);
      var w = next.clientWidth || side.clientWidth;
      next.style.height = Math.round(D.size ? (w * D.size[1]) / D.size[0] : (w * 9) / 16) + "px";
      next.innerHTML = "";
      if (n) {
        var copy = D.apart(n.cloneNode(true));
        copy.removeAttribute("id");
        copy.classList.add("on");
        copy.style.transform = "scale(" + w / (D.size ? D.size[0] : 1920) + ")";
        next.appendChild(copy);
      } else next.appendChild(el("p", "pv-end", t("这是最后一页", "This is the last slide")));
      tick();
    }

    D.insets.push(function () {
      return [side.getBoundingClientRect().width, foot.getBoundingClientRect().height];
    });
    addEventListener(
      "keydown",
      function (e) {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (/^[nNpPhH]$/.test(e.key)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      true,
    );
    document.addEventListener("deck:show", render);
    addEventListener("resize", render);
    setInterval(tick, 500);
    D.fit();
    render();
    send("hello");
    setInterval(function () {
      send("ping");
    }, 2000);
  }
})();
