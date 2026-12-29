import { t } from "./dom.js";
import { busyTyping, redraw } from "./comments.ts";
import * as host from "./host.ts";

var KEY = "deck-review:" + location.pathname,
  SEEN = "deck-forge-seen:" + location.pathname;
export var ANCHOR = host.deck.anchor || "data-e",
  ANCHORED = "[" + ANCHOR + "]";
export var state = { v: 2, deck: "", pages: {}, all: [], choices: {} },
  doneIds = [],
  replies = {},
  dirty = false,
  unsent = false;
export var ai = { waiting: [], asks: [] },
  seen = {};
try {
  seen = JSON.parse(localStorage.getItem(SEEN)) || {};
} catch (e) {}
export var served = false;
export var serverTarget = {},
  legacyLost = {};
var seq = 0;

export function me() {
  try {
    return (localStorage.getItem("deck-editor-name") || "").trim();
  } catch (e) {
    return "";
  }
}
export function newId() {
  return "m" + Date.now().toString(36) + (seq++ ? seq.toString(36) : "");
}
export function marksOf(name, create) {
  var p = state.pages[name];
  if (!p && create) p = state.pages[name] = { marks: [] };
  return p ? p.marks : [];
}
export function each(fn) {
  state.all.forEach(function (th) {
    fn(th, "");
  });
  Object.keys(state.pages).forEach(function (n) {
    state.pages[n].marks.forEach(function (th) {
      fn(th, n);
    });
  });
}
export function byId(id) {
  var hit = null;
  each(function (th, n) {
    if (th.id === id) hit = { th: th, page: n };
  });
  return hit;
}
export function msgs(th) {
  var own = th.msgs.map(function (m) {
    return { by: m.by, ts: m.ts, text: m.text, mine: true };
  });
  var theirs = (replies[th.id] || []).map(function (r) {
    return { by: r.by || "AI", ts: r.ts || "", text: String(r.text || ""), mine: false };
  });
  return own.concat(theirs).sort(function (a, b) {
    return (a.ts || "9") < (b.ts || "9") ? -1 : (a.ts || "9") > (b.ts || "9") ? 1 : 0;
  });
}
export function closed(th) {
  return th.resolved === true || (th.resolved == null && doneIds.indexOf(th.id) >= 0);
}
export function forAi(th) {
  return th.to !== "people";
}
function waiting(th) {
  var all = msgs(th);
  return !closed(th) && all.length && all[all.length - 1].mine;
}
function answer(th) {
  var all = msgs(th),
    last = all[all.length - 1];
  return last && !last.mine && !closed(th) ? last.ts || last.text : null;
}
export function fresh(th) {
  var now = answer(th);
  return now !== null && seen[th.id] !== now;
}
export function look(th) {
  if (!fresh(th)) return;
  seen[th.id] = answer(th);
  try {
    localStorage.setItem(SEEN, JSON.stringify(seen));
  } catch (e) {}
  changed();
}
export function count(name) {
  return marksOf(name).filter(function (th) {
    return !closed(th);
  }).length;
}
export function unread() {
  var n = 0;
  each(function (th) {
    if (fresh(th)) n++;
  });
  return n;
}
export function changed() {
  document.dispatchEvent(new CustomEvent("deck:comments"));
}

export function addThread(th, page) {
  if (th.kind === "deck") state.all.push(th);
  else marksOf(page, true).push(th);
  if (th.at && served) serverTarget[th.id] = th.at.e;
}
export function reply(th, m) {
  th.msgs.push(m);
  if (closed(th)) th.resolved = false;
}
export function resolve(th, on) {
  th.resolved = on;
}
export function drop(hit) {
  var list = hit.page ? marksOf(hit.page) : state.all;
  list.splice(list.indexOf(hit.th), 1);
}
export function drawNow() {
  drawLater = false;
  redraw();
  changed();
}

export var saveTimer,
  base = blank(),
  rev = "",
  syncing = Promise.resolve(),
  drawLater = false;
function blank() {
  return { v: 2, deck: "", pages: {}, all: [], choices: {} };
}
function copy(x) {
  return JSON.parse(JSON.stringify(x));
}
function canon(x) {
  return JSON.stringify(x, function (k, v) {
    return v && typeof v === "object" && !Array.isArray(v)
      ? Object.keys(v)
          .sort()
          .reduce(function (o, key) {
            o[key] = v[key];
            return o;
          }, {})
      : v;
  });
}
function threadsOf(s) {
  var out = {};
  (s.all || []).forEach(function (th) {
    out[th.id] = { th: th, page: "" };
  });
  Object.keys(s.pages || {}).forEach(function (n) {
    (s.pages[n].marks || []).forEach(function (th) {
      out[th.id] = { th: th, page: n };
    });
  });
  return out;
}
function merge(file) {
  if (!file || file.v !== 2) file = blank();
  var was = threadsOf(base),
    mine = threadsOf(state),
    theirs = threadsOf(file),
    moved = false;
  Object.keys(theirs).forEach(function (id) {
    var o = was[id],
      m = mine[id],
      f = theirs[id];
    if (o && !m) return;
    if (m && (!o || canon(m.th) !== canon(o.th))) {
      f.th.msgs.forEach(function (x) {
        if (
          m.th.msgs.some(function (y) {
            return y.ts === x.ts && y.text === x.text;
          })
        )
          return;
        m.th.msgs.push(copy(x));
        moved = true;
      });
      return;
    }
    if (m && canon(m.th) === canon(f.th)) return;
    if (m) {
      Object.keys(m.th).forEach(function (k) {
        delete m.th[k];
      });
      Object.assign(m.th, copy(f.th));
    } else (f.page ? marksOf(f.page, true) : state.all).push(copy(f.th));
    moved = true;
  });
  Object.keys(mine).forEach(function (id) {
    if (theirs[id] || !was[id] || canon(mine[id].th) !== canon(was[id].th)) return;
    var list = mine[id].page ? marksOf(mine[id].page) : state.all;
    list.splice(list.indexOf(mine[id].th), 1);
    moved = true;
  });
  var fc = file.choices || {},
    bc = base.choices || {};
  Object.keys(Object.assign({}, bc, fc)).forEach(function (k) {
    if (state.choices[k] !== bc[k] || state.choices[k] === fc[k]) return;
    if (fc[k] == null) delete state.choices[k];
    else state.choices[k] = fc[k];
    moved = true;
  });
  return moved;
}
function hear(s) {
  var was = JSON.stringify([doneIds, replies, ai]);
  doneIds = s.done || [];
  replies = s.replies || {};
  ai = s.ai || { waiting: [], asks: [] };
  Object.assign(serverTarget, s.where || {});
  return was !== JSON.stringify([doneIds, replies, ai]);
}
export function handed(res) {
  ai = { waiting: res.waiting, asks: res.asks };
}
function refusal(r) {
  return r.text().then(function (text) {
    var said = text;
    try {
      said = JSON.parse(text).error || text;
    } catch (e) {}
    throw new Error(said);
  });
}
function unsaved(e) {
  return e instanceof TypeError
    ? t("没存上：本地服务停了", "Not saved: the local server stopped")
    : t("没存上：", "Not saved: ") + e.message.replace(/^没写：/, "");
}
function sync(force) {
  return fetch("api/review")
    .then(function (r) {
      return r.ok ? r.json() : refusal(r);
    })
    .then(function (s) {
      var mine = canon(state) !== canon(base);
      var news = hear(s),
        moved = merge(s.state);
      if (news || moved) {
        if (busyTyping()) drawLater = true;
        else {
          redraw();
          changed();
        }
      }
      base = s.state && s.state.v === 2 ? s.state : blank();
      rev = s.rev;
      if (!mine && !force) return;
      var body = JSON.stringify({ state: state, md: toMd(), rev: s.rev }),
        sent = JSON.parse(body).state;
      return fetch("api/review", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: body,
      }).then(function (r) {
        if (r.status === 409) return sync(force);
        if (!r.ok) return refusal(r);
        base = sent;
        return r.json().then(
          function (j) {
            rev = j.rev;
          },
          function () {},
        );
      });
    });
}
export function save() {
  dirty = true;
  unsent = false;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
  changed();
}
export function flush(force) {
  clearTimeout(saveTimer);
  dirty = false;
  if (served) {
    return (syncing = syncing
      .then(function () {
        return sync(force === true);
      })
      .then(
        function () {
          unsent = false;
          return "";
        },
        function (e) {
          var why = unsaved(e);
          if (!unsent) host.toast(why, 6000);
          unsent = canon(state) !== canon(base);
          return why;
        },
      ));
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (e) {}
  return Promise.resolve("");
}

var OLD_TAG = { fix: "要改", keep: "保留", ask: "有疑问", risk: "有风险" };
function adopt(s) {
  s = s || {};
  if (s.v === 2) {
    state = { v: 2, deck: "", pages: s.pages || {}, all: s.all || [], choices: s.choices || {} };
    return false;
  }
  var out = { v: 2, deck: "", pages: {}, all: [], choices: s.choices || {} },
    lang = host.deck.langs[0],
    any = false;
  function first(text, ts) {
    return [{ by: "", ts: ts || new Date().toISOString(), text: text }];
  }
  if ((s.deck || "").trim()) {
    out.all.push({ id: newId(), kind: "deck", lang: lang, quote: "", msgs: first(s.deck.trim()) });
    any = true;
  }
  Object.keys(s.pages || {}).forEach(function (name) {
    var p = s.pages[name],
      marks = [],
      verdict = p.status === "revise" ? "要改" : p.status === "drop" ? "删掉这一页" : "";
    var whole = [verdict, (p.note || "").trim()].filter(Boolean).join("：");
    if (whole) marks.push({ id: newId(), kind: "page", lang: lang, quote: "", msgs: first(whole) });
    (p.marks || []).forEach(function (m) {
      var th = {
        id: m.id,
        kind: "el",
        lang: m.lang,
        quote: m.quote || "",
        msgs: first(
          [OLD_TAG[m.tag], (m.note || "").trim()].filter(Boolean).join("：") || "（没写）",
          m.ts,
        ),
      };
      if (m.at) th.at = m.at;
      else if (m.selector) th.selector = m.selector;
      else th.kind = "page";
      marks.push(th);
    });
    if (marks.length) {
      out.pages[name] = { marks: marks };
      any = true;
    }
  });
  state = out;
  return any;
}
export function load(done) {
  fetch("api/review")
    .then(function (r) {
      if (!r.ok) throw 0;
      return r.json();
    })
    .then(function (s) {
      served = true;
      var moved = adopt(s.state);
      base = moved || !s.state || s.state.v !== 2 ? blank() : copy(s.state);
      rev = s.rev;
      hear(s);
      if (moved) dirty = true;
      done();
    })
    .catch(function () {
      try {
        if (adopt(JSON.parse(localStorage.getItem(KEY) || "{}"))) void flush();
      } catch (e) {}
      done();
    });
}

function two(n) {
  return (n < 10 ? "0" : "") + n;
}
function stamp(ts) {
  var d = new Date(ts);
  return isNaN(d)
    ? ""
    : two(d.getMonth() + 1) +
        "-" +
        two(d.getDate()) +
        " " +
        two(d.getHours()) +
        ":" +
        two(d.getMinutes());
}
function partial(th) {
  return (
    th.kind === "el" &&
    !!th.quote &&
    !!th.at &&
    squash(th.quote.replace(/…$/, "")) !== squash(th.at.text) &&
    th.quote !== snippet2(th.at.text)
  );
}
function snippet2(text) {
  var x = squash(text);
  return x.length > 40 ? x.slice(0, 40) + "…" : x;
}
function spotMd(th) {
  return (th.variant ? "方案 " + th.variant + "，" : "") + placeMd(th);
}
function placeMd(th) {
  if (th.kind === "area")
    return (
      "一块区域（左 " +
      th.area.x +
      "，上 " +
      th.area.y +
      "，宽 " +
      th.area.w +
      "，高 " +
      th.area.h +
      "，页面 " +
      th.area.W +
      "×" +
      th.area.H +
      (th.blocks ? "，里面是块 " + th.blocks.join("、") : "") +
      "）"
    );
  if (th.kind !== "el") return "整页";
  return th.at
    ? (th.chart ? "图表 " : "") +
        (host.deck.anchor ? "块 " + th.at.e : "<" + th.at.tag + ">") +
        (th.at.text.trim() ? "「" + short(th.at.text) + "」" : "") +
        (lost(th) ? "（现在的稿子里找不到这个位置了）" : "")
    : th.selector || "整页";
}
function threadMd(th, withSpot) {
  var out = [
    "- 编号 " +
      th.id +
      (withSpot
        ? "｜" +
          (host.deck.langs.length > 1 ? th.lang + "，" : "") +
          "位置：" +
          spotMd(th) +
          (partial(th) ? "｜选中的字「" + th.quote + "」" : "")
        : ""),
  ];
  msgs(th).forEach(function (m) {
    out.push(
      "  - " +
        (m.by || "没署名") +
        (stamp(m.ts) ? "（" + stamp(m.ts) + "）" : "") +
        "：" +
        m.text.replace(/\s*\n\s*/g, " "),
    );
  });
  return out;
}
function pageMd(name, title, wanted) {
  var open = marksOf(name).filter(wanted),
    pick = state.choices[name];
  if (!open.length && !pick) return [];
  var out = [title, ""];
  if (pick)
    out.push("这一页用：" + (pick === "old" ? "旧版（" + host.deck.compare + "）" : "新版"), "");
  open.forEach(function (th) {
    out = out.concat(threadMd(th, true));
  });
  if (open.length) out.push("");
  return out;
}
function forAiNow(th) {
  return forAi(th) && waiting(th);
}
export function toMd(everyone) {
  var out = [],
    wanted = everyone ? waiting : forAiNow,
    deck = state.all.filter(wanted);
  if (deck.length) {
    out.push("## 整份稿子", "");
    deck.forEach(function (th) {
      out = out.concat(threadMd(th, false));
    });
    out.push("");
  }
  host.pages().forEach(function (name, k) {
    out = out.concat(pageMd(name, "## 第 " + (k + 1) + " 页 " + name, wanted));
  });
  Object.keys(state.pages).forEach(function (name) {
    if (host.pages().indexOf(name) < 0)
      out = out.concat(pageMd(name, "## 现在稿子里没有的页面 " + name, wanted));
  });
  return (
    "# 批注：" +
    host.deck.titles[host.deck.langs[0]] +
    "\n\n" +
    (out.length ? out.join("\n") : "（没有等着回的批注）\n") +
    "\n每处理完一条，跑：bun skeleton/cli.js reply <编号> '怎么改的，一两句' --by 名字\n它盖上时间，写进 review/replies.json。不要自己写时间，也不要改这个文件和 comments.json。\n"
  );
}

export function pathOf(node, root) {
  var parts = [];
  while (node && node !== root) {
    var n = 1,
      s = node;
    while ((s = s.previousElementSibling)) if (s.tagName === node.tagName) n++;
    parts.unshift(node.tagName.toLowerCase() + ":nth-of-type(" + n + ")");
    node = node.parentElement;
  }
  return parts.join(" > ");
}
function bySelector(mark, root) {
  if (!mark.selector) return root;
  try {
    return root.querySelector(":scope > " + mark.selector);
  } catch (e) {
    return null;
  }
}
function squash(s) {
  return s.replace(/[ \t\n\r\f]+/g, " ").trim();
}
function short(s) {
  s = squash(s);
  return s.length > 40 ? s.slice(0, 40) + "…" : s;
}
function anchored(root, e) {
  return root.querySelector("[" + ANCHOR + '="' + String(e).replace(/["\\]/g, "\\$&") + '"]');
}
function byAt(a, root) {
  function same(n) {
    return (
      n.tagName.toLowerCase() === a.tag && squash(host.stillOf(n).textContent) === squash(a.text)
    );
  }
  var n = anchored(root, a.e);
  if (n && same(n)) return n;
  var hits = [].filter.call(root.querySelectorAll(ANCHORED), same);
  return hits.length === 1 ? hits[0] : null;
}
export function find(mark, root) {
  if (!mark.at) return legacyLost[mark.id] ? null : bySelector(mark, root);
  if (!served || !(mark.id in serverTarget)) return byAt(mark.at, root);
  return serverTarget[mark.id] == null ? null : anchored(root, serverTarget[mark.id]);
}
export function lost(m) {
  return !!m.at && served && m.id in serverTarget && serverTarget[m.id] == null;
}
export function upgrade(m, root) {
  if (m.at || !m.selector) return;
  var n = bySelector(m, root),
    quote = squash(m.quote.replace(/…$/, ""));
  if (
    !n ||
    !n.hasAttribute(ANCHOR) ||
    (squash(n.textContent).indexOf(quote) < 0 && snippet(n) !== m.quote)
  ) {
    legacyLost[m.id] = true;
    return;
  }
  m.at = host.anchorOf(n);
  delete m.selector;
  if (served) serverTarget[m.id] = m.at.e;
  save();
}
export function refreshWhere() {
  if (served)
    void flush().then(function () {
      redraw();
      changed();
    });
}
export function snippet(node) {
  var s = node.textContent.trim().replace(/\s+/g, " ");
  if (s) return s.length > 40 ? s.slice(0, 40) + "…" : s;
  return (
    "<" +
    node.tagName.toLowerCase() +
    (node.className && typeof node.className === "string"
      ? "." + node.className.trim().split(/\s+/).join(".")
      : "") +
    ">"
  );
}
