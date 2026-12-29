(function () {
  "use strict";
  var D = window.DECK,
    V = D.versions || [],
    bar = document.getElementById("bar");
  if (!V.length) return;
  var KEY = "deck-version:" + D.id + location.pathname;
  function zh() {
    return /^zh/.test(document.documentElement.lang);
  }

  var merged = [],
    single = V.map(function (v) {
      return { v: v, all: [v] };
    }),
    cur = null;
  V.forEach(function (v) {
    var g = null;
    merged.forEach(function (x) {
      if (x.all[0].id === v.same) g = x;
    });
    if (g) g.all.push(v);
    else merged.push({ v: v, all: [v] });
  });
  function editing() {
    return !!(D.shell && D.shell.view() === "edit");
  }
  function groups() {
    return editing() ? single : merged;
  }
  var notesOnly =
    merged.length === 2 &&
    V.every(function (v) {
      return v.body === V[0].body;
    }) &&
    !merged[0].v.notes !== !merged[1].v.notes;
  function name(g, isZh) {
    if (notesOnly && !editing())
      return g.v.notes ? (isZh ? "带讲稿" : "With notes") : isZh ? "不带讲稿" : "No notes";
    return g.all
      .map(function (v) {
        return (isZh ? v.name.zh : v.name.en) || v.id;
      })
      .join(isZh ? "、" : ", ");
  }
  function groupOf(id) {
    var list = groups();
    for (var k = 0; k < list.length; k++)
      for (var j = 0; j < list[k].all.length; j++) if (list[k].all[j].id === id) return list[k];
    return null;
  }
  function has(el, who) {
    var f = el.getAttribute("data-for");
    return !f || f.split(/\s+/).indexOf(who) >= 0;
  }
  function inVersion(sec, v) {
    var f = sec.getAttribute("data-page-for");
    return !sec.hasAttribute("data-hidden") && (!f || f.split(/\s+/).indexOf(v.audience) >= 0);
  }

  var btn = null;
  function number(v) {
    D.langs.forEach(function (l) {
      var k = 0;
      (D.all ? D.all(l) : D.list(l)).forEach(function (sec) {
        var n = sec.querySelector(":scope > .pgno"),
          on = inVersion(sec, v);
        if (on) k++;
        if (n) n.textContent = on ? k : "";
      });
    });
  }
  function apply(g, first) {
    cur = g;
    var v = g.v;
    document.body.setAttribute("data-aud", v.audience);
    document.body.classList.toggle("v-nonotes", !v.notes);
    D.noteFilter = function (html) {
      if (!v.notes) return "";
      var box = document.createElement("div");
      box.innerHTML = html;
      [].forEach.call(box.querySelectorAll("[data-for]"), function (n) {
        if (has(n, v.notes)) n.removeAttribute("data-for");
        else n.remove();
      });
      return box.textContent.trim() ? box.innerHTML : "";
    };
    D.setFilter(
      editing()
        ? null
        : function (sec) {
            return inVersion(sec, v);
          },
    );
    number(v);
    if (btn) {
      btn.setAttribute("data-zh", name(g, true));
      btn.setAttribute("data-en", name(g, false));
      D.labels();
    }
    D.fit();
    if (first) return;
    try {
      localStorage.setItem(KEY, v.id);
    } catch (e) {}
    document.dispatchEvent(new CustomEvent("deck:version", { detail: v.id }));
  }

  D.version = function () {
    return cur ? cur.v.id : null;
  };
  D.setVersion = function (id) {
    var g = groupOf(id);
    if (g && g !== cur) apply(g);
  };
  D.inVersion = function (sec) {
    return !cur || inVersion(sec, cur.v);
  };
  D.refilter = function () {
    if (cur) apply(groupOf(cur.v.id) || groups()[0], true);
  };
  D.renumber = function () {
    if (cur) number(cur.v);
  };

  function next() {
    var list = groups(),
      at = list.indexOf(groupOf(cur.v.id));
    apply(list[(at + 1) % list.length]);
    var shown = editing()
      ? D.all().filter(function (s) {
          return inVersion(s, cur.v);
        }).length
      : D.list().length;
    D.toast(name(cur, zh()) + (zh() ? "｜" + shown + " 页" : " | " + shown + " slides"), 2000);
  }

  if (single.length > 1) {
    btn = document.createElement("button");
    btn.id = "verb";
    btn.setAttribute("data-key", "V");
    btn.onclick = next;
    bar.insertBefore(btn, document.getElementById("lang"));
    (D.extraKeys = D.extraKeys || []).push([
      "V",
      "换一种版本看：" +
        merged
          .map(function (g) {
            return name(g, true);
          })
          .join("、"),
      "Switch version: " +
        merged
          .map(function (g) {
            return name(g, false);
          })
          .join(", "),
    ]);
    addEventListener("keydown", function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target.closest && e.target.closest("input,textarea,select,[contenteditable]")) return;
      if (e.key === "v" || e.key === "V") {
        e.preventDefault();
        next();
      }
    });
  }

  var saved = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch (e) {}
  apply(groupOf(saved) || groups()[0], true);
  D.fromHash();
})();
