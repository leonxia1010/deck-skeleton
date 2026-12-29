(function () {
  "use strict";
  var D = window.DECK,
    stage = document.getElementById("stage"),
    guides = document.getElementById("guides"),
    root = document.documentElement;
  if (!guides || D.presenter) return;
  var LINES = [
    ["bleed-x", "x", "左边距"],
    ["bleed-x", "xr", "右边距"],
    ["title-top", "y", "标题上沿"],
    ["title-bottom", "y", "一行标题下沿"],
    ["title2-bottom", "y", "两行标题下沿"],
    ["body-top", "y", "内容区上沿"],
    ["body-bottom", "y", "内容区下沿"],
    ["foot-top", "y", "页脚上沿"],
    ["foot-bottom", "y", "页脚下沿"],
  ];
  var handles = [],
    saved = {};

  function get(name) {
    return Math.round(parseFloat(getComputedStyle(root).getPropertyValue("--" + name)));
  }
  function place() {
    handles.forEach(function (h) {
      var v = get(h.name);
      if (h.axis === "y") h.el.style.top = v + "px";
      else h.el.style.left = (h.axis === "x" ? v : 1920 - v) + "px";
      h.label.textContent = h.text + " " + v;
    });
  }
  function save(h, value) {
    fetch("api/grid", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: h.name, value: value }),
    })
      .then(function (r) {
        return r.text().then(function (t) {
          if (!r.ok) throw new Error(t);
          return t;
        });
      })
      .then(function (t) {
        if (value === null) {
          location.reload();
          return;
        }
        saved[h.name] = value;
        D.knownMtime = t;
        D.toast(h.text + " " + value + "，已存进稿子", 1500);
      })
      .catch(function (e) {
        if (e instanceof TypeError && D.ed.served()) {
          root.style.setProperty("--" + h.name, saved[h.name] + "px");
          place();
          D.toast(
            value === null
              ? "没恢复原值：本地服务停了"
              : "没存上：本地服务停了。线回到原来的位置了",
            4000,
          );
          return;
        }
        D.toast(
          e instanceof TypeError
            ? "只是预览，存不下来：用 bun skeleton/cli.js serve 打开才能存"
            : "没存上：" + e.message,
          4000,
        );
      });
  }

  LINES.forEach(function (l) {
    var el = document.createElement("div"),
      label = document.createElement("span");
    var h = { name: l[0], axis: l[1], text: l[2], el: el, label: label };
    el.className = "gh gh-" + (h.axis === "y" ? "y" : "x") + (h.axis === "xr" ? " gh-xr" : "");
    el.appendChild(label);
    guides.appendChild(el);
    handles.push(h);
    saved[h.name] = get(h.name);
    el.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      var moved = false;
      el.setPointerCapture(e.pointerId);
      el.classList.add("drag");
      function move(ev) {
        var r = stage.getBoundingClientRect(),
          k = r.width / 1920;
        var v = h.axis === "y" ? (ev.clientY - r.top) / k : (ev.clientX - r.left) / k;
        if (h.axis === "xr") v = 1920 - v;
        v = Math.max(0, Math.min(h.axis === "y" ? 1080 : 900, Math.round(v)));
        if (v === get(h.name)) return;
        moved = true;
        root.style.setProperty("--" + h.name, v + "px");
        place();
      }
      function up() {
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.classList.remove("drag");
        if (moved) save(h, get(h.name));
      }
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
    });
    el.addEventListener("dblclick", function () {
      save(h, null);
    });
  });

  var btn = document.createElement("button");
  btn.id = "gdb";
  btn.setAttribute("data-zh", "出血线");
  btn.setAttribute("data-en", "Guides");
  btn.setAttribute("data-key", "G");
  btn.onclick = function () {
    document.body.classList.toggle("guides");
  };
  document.getElementById("bar").appendChild(btn);
  D.labels();

  try {
    if (sessionStorage.getItem("deck-guides")) document.body.classList.add("guides");
  } catch (e) {}
  var was = document.body.classList.contains("guides");
  new MutationObserver(function () {
    var on = document.body.classList.contains("guides");
    if (on === was) return;
    was = on;
    try {
      sessionStorage.setItem("deck-guides", on ? "1" : "");
    } catch (e) {}
    if (on) {
      place();
      D.toast("出血线可以拖动｜双击一条线恢复原值", 2500);
    }
  }).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  place();
})();
