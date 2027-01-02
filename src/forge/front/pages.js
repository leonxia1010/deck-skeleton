import { el, isObj, same, t } from "./dom.js";
import { DECK_FILE, homeKey, inUse, pageFile, pageFileOf, slide, whereOf } from "./address.js";
import { follow, select, setCancel } from "./canvas.js";
import { commandButton } from "./buttons.ts";
import { dirtyState } from "./chrome.ts";
import {
  act,
  aimAt,
  askAgain,
  freeName,
  indexIn,
  isNewPage,
  landing,
  landOn,
  layoutNames,
  mustKeep,
  nameIn,
  pagesNow,
  pagesOn,
  raws,
  stash,
  taken,
  work,
} from "./doc.js";
import { icon } from "./icons.ts";
import { openMenu } from "./menu.ts";
import { layoutMenu, pageMenu } from "./menus.ts";
import { readerNames } from "../audience.ts";
import { say } from "./notice.ts";
import { commit } from "./text.js";
import { remarked, sectionsOf } from "../sections.ts";
import {
  drawSections,
  followSection,
  moveSection,
  showingOne,
  startsHere,
  wholeSection,
} from "./sections.ts";
import { count } from "./threads.js";
import { fresh } from "./fresh.ts";
import { editing, inMaster, setRail, showAt, ui } from "./ui.ts";
import { openTakes } from "./overview.ts";
import { groupAt } from "./variants.ts";
import * as host from "./host.ts";

export var naming = null;
var picks = [],
  pickFrom = null,
  scrolledTo = null;

export function land() {
  var first = landing && landing[0];
  if (!first || !slide({ file: first }, host.current().lang)) return;
  picks = landing;
  pickFrom = first;
  landOn(null);
  showAt({ file: first }, host.current().lang);
  markCur();
}

export var lastList = null;
export function rowOf(sec) {
  return (
    rows().filter(function (r) {
      return r._s === sec;
    })[0] || null
  );
}
export function rename(row) {
  if (!row || naming || row._s.getAttribute("data-layer") !== "layout") return;
  commit();
  if (!ui.rail) setRail(true);
  var label = row.querySelector(".fe-ln"),
    was = row._s.getAttribute("data-name");
  typeName(label, was, function (now) {
    label.textContent = layerName(row._s);
    if (now !== null) act([{ file: DECK_FILE, layout: was, op: "rename", value: now }]);
  });
}
export function typeName(label, was, done, back) {
  var input = el("input");
  input.value = was;
  var seen = input.value;
  label.textContent = "";
  label.appendChild(input);
  naming = function (keep, entered) {
    var now = input.value.trim();
    naming = null;
    return done(keep && now !== seen ? now : null, keep, !!entered);
  };
  input.onkeydown = function (e) {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key !== "Enter" && e.key !== "Escape") return;
    e.preventDefault();
    naming(e.key === "Enter", e.key === "Enter");
    if (back) back();
    else left.focus();
  };
  input.onblur = function () {
    if (naming) naming(true);
  };
  input.onmousedown = function (e) {
    e.stopPropagation();
  };
  input.focus();
  input.select();
}
function make(op) {
  commit();
  if (naming) naming(true);
  var source = whereOf(host.current().el).layout,
    name = freeName(op, source, layoutNames()),
    o = { file: DECK_FILE, op: op, value: name };
  if (source != null) o.layout = source;
  act([o]);
  aimAt({
    layout: name,
    then:
      op === "layout-add"
        ? function () {
            rename(rowOf(host.current().el));
          }
        : null,
  });
}
export function addLayout() {
  make("layout-add");
}
export function copyLayout() {
  make("layout-copy");
}
export function dropLayout() {
  commit();
  if (naming) naming(true);
  var name = whereOf(host.current().el).layout,
    on = pagesOn(name);
  if (on.length) {
    say(
      "第 " +
        on.join("、") +
        " 页在用「" +
        name +
        "」，删不了。先给" +
        (on.length > 1 ? "它们" : "它") +
        "换版式",
    );
    return;
  }
  act([{ file: DECK_FILE, layout: name, op: "layout-del" }]);
}
function usedBy(name) {
  var on = pagesOn(name);
  return on.length ? "第 " + on.join("、") + " 页在用" : "没有页面在用";
}
export function followers(sec) {
  if (sec.getAttribute("data-layer") === "layout")
    return pagesOn(sec.getAttribute("data-name")).length;
  var layouts = (work[DECK_FILE] || raws[DECK_FILE] || {}).layouts || {};
  return pagesNow().filter(function (p) {
    return (
      (work[p.file] || raws[p.file] || {}).master !== false &&
      !(p.layout && layouts[p.layout] && layouts[p.layout].master === false)
    );
  }).length;
}
export function pickLayout(at) {
  var c = host.current(),
    w = whereOf(c.el),
    raw = work[w.file] || raws[w.file] || {};
  var now = typeof raw.layout === "string" ? raw.layout : null;
  openMenu(
    at,
    layoutNames()
      .concat([null])
      .map(function (name) {
        return {
          label: name === null ? "无" : name,
          ticked: name === now,
          run: function () {
            if (name !== now) act([{ file: w.file, lang: c.lang, op: "layout", value: name }]);
          },
        };
      }),
  );
}

export var left = el("div");
left.id = "fe-ths";
left.tabIndex = 0;
export function onRail() {
  return left.contains(document.activeElement) && !naming;
}
export function currentRow() {
  return rowOf(host.current().el).querySelector(".fe-bx");
}

var io = window.IntersectionObserver
  ? new IntersectionObserver(
      function (items) {
        items.forEach(function (it) {
          if (it.isIntersecting && !it.target._done) paint(it.target);
        });
      },
      { root: left, rootMargin: "400px" },
    )
  : null;
export function rows() {
  return [].filter.call(left.children, function (r) {
    return r._s;
  });
}
export function paint(row) {
  var box = row.querySelector(".fe-fr"),
    c = host.apart((row._take ? row._s : inUse(row._s)).cloneNode(true));
  c.classList.remove("on");
  [].forEach.call(c.querySelectorAll("[contenteditable],.ed-cur"), function (n) {
    n.removeAttribute("contenteditable");
    n.classList.remove("ed-cur");
  });
  box.innerHTML = "";
  box.appendChild(c);
  row._done = true;
}
export function pageMarks(s) {
  var marks = el("span", "fe-mk"),
    f = s.getAttribute("data-page-for");
  if (s.hasAttribute("data-hidden")) marks.appendChild(icon("eyeClosed"));
  if (f) {
    var who = el("span", "fe-for", readerNames(host.deck.versions || [], f.split(" ")));
    who.title = "只给" + who.textContent;
    marks.appendChild(who);
  }
  if (!s.getAttribute("data-layer")) {
    var said = el("span", "fe-said-count");
    said.appendChild(icon("comment"));
    said.appendChild(el("span"));
    marks.appendChild(said);
  }
  var group = !s.getAttribute("data-layer") && editing() && groupAt(s.getAttribute("data-file"));
  if (group) {
    var some = el(
      "button",
      "fe-takes",
      group.all.findIndex(function (v) {
        return v.n === group.use;
      }) +
        1 +
        "/" +
        group.all.length,
    );
    some.type = "button";
    some.title =
      "这一页有 " + group.all.length + " 个方案，正在用方案 " + group.use + "。点开并排看";
    some.onmousedown = function (e) {
      e.preventDefault();
      e.stopPropagation();
    };
    some.onclick = function (e) {
      e.stopPropagation();
      openTakes(pageFileOf(s));
    };
    marks.appendChild(some);
  }
  marks.appendChild(el("i", "fe-unsaved"));
  return marks;
}
export function buildThumbs() {
  var list = host.list();
  lastList = list;
  if (io) io.disconnect();
  left.innerHTML = "";
  left.style.setProperty("--k", 150 / host.deck.size[0]);
  list.forEach(function (s, k) {
    var layer = s.getAttribute("data-layer");
    var row = el(
      "div",
      "fe-th" +
        (dirtyState().pages[homeKey(whereOf(s))] ? " dirty" : "") +
        (!host.inVersion(s) ? " off" : ""),
    );
    var no = el("span", "fe-no"),
      marks = pageMarks(s),
      box = el("div", "fe-bx"),
      pic = el("div", "fe-fr");
    if (!layer) no.appendChild(el("b", "", k + 1));
    no.appendChild(marks);
    pic.style.aspectRatio = host.deck.size.join("/");
    box.appendChild(pic);
    box.appendChild(
      commandButton(layer ? "layout-context-menu" : "page-context-menu", "icon", "", "fe-more"),
    );
    row.appendChild(no);
    row.appendChild(box);
    if (layer) {
      var name = el("b", "fe-ln", layerName(s));
      row.appendChild(name);
      if (layer === "layout") {
        name.ondblclick = function () {
          rename(row);
        };
        row.onmouseenter = function () {
          row.title = usedBy(s.getAttribute("data-name"));
        };
      }
    }
    row._s = s;
    row.onmousedown = function (e) {
      if (e.target.closest(".fe-more")) return;
      if (!layer) {
        thumbDown(e, row);
        return;
      }
      if (e.button) return;
      e.preventDefault();
      commit();
      left.focus();
      host.show(host.list().indexOf(s));
    };
    row.oncontextmenu = function (e) {
      e.preventDefault();
      rowMenu({ x: e.clientX, y: e.clientY }, row);
    };
    left.appendChild(row);
    if (io) io.observe(row);
    else paint(row);
  });
  drawSections();
  left.appendChild(dropBar);
  markCur();
  counts();
}
export function counts() {
  rows().forEach(function (r) {
    var n = count(r._s.getAttribute("data-page")),
      said = r.querySelector(".fe-said-count");
    if (n) r.setAttribute("data-c", n);
    else r.removeAttribute("data-c");
    if (said) said.lastChild.textContent = n || "";
  });
}
var shutAway = [];
export function shutPages(files) {
  shutAway = files;
}
export function markCur() {
  var i = host.current().index,
    here = pageFileOf(host.current().el);
  followSection();
  picks = picks.filter(function (f) {
    return f === here || shutAway.indexOf(f) < 0;
  });
  if (picks.indexOf(here) < 0) picks = [here];
  rows().forEach(function (r, k) {
    r.classList.toggle("cur", k === i);
    r.classList.toggle("fe-fresh", fresh(r._s, k === i));
    r.classList.toggle(
      "pick",
      !inMaster() && picks.length > 1 && picks.indexOf(pageFileOf(r._s)) >= 0,
    );
  });
  var c = rows()[i];
  if (c && c !== scrolledTo) c.scrollIntoView({ block: "nearest" });
  scrolledTo = c;
}

var dropBar = el("div", "fe-dropline");
function filesNow() {
  return pagesNow().map(function (p) {
    return p.file;
  });
}
function filesSeen() {
  return filesNow().filter(function (f) {
    return shutAway.indexOf(f) < 0;
  });
}
export function chosen() {
  var here = pageFileOf(host.current().el);
  return filesNow().filter(function (f) {
    return f === here || picks.indexOf(f) >= 0;
  });
}
function pageOf(file) {
  var list = pagesNow();
  return list[indexIn(list, file)];
}
export function hiddenPage(file) {
  var p = pageOf(file);
  return !!p && p.hidden;
}
function numbers(files, list) {
  return files
    .map(function (f) {
      return indexIn(list, f) + 1;
    })
    .join("、");
}
function goPage(file) {
  if (inMaster() || pageFileOf(host.current().el) !== file)
    showAt({ file: file }, host.current().lang);
}
function thumbDown(e, row) {
  if (e.button) return;
  e.preventDefault();
  commit();
  select(null);
  left.focus();
  var file = pageFileOf(row._s),
    all = filesSeen();
  if (e.metaKey || e.ctrlKey) {
    if (picks.indexOf(file) < 0) {
      picks.push(file);
      pickFrom = file;
      goPage(file);
    } else if (picks.length > 1) {
      picks = picks.filter(function (f) {
        return f !== file;
      });
      if (host.current().el === row._s) goPage(picks[picks.length - 1]);
    }
    markCur();
    return;
  }
  if (e.shiftKey && pickFrom && all.indexOf(pickFrom) >= 0) {
    var a = all.indexOf(pickFrom),
      b = all.indexOf(file);
    picks = all.slice(Math.min(a, b), Math.max(a, b) + 1);
    goPage(file);
    markCur();
    return;
  }
  follow(
    e,
    function () {
      return dragPages(file);
    },
    function () {
      pickOnly(file);
    },
  );
}
export function pickOnly(file) {
  picks = [file];
  pickFrom = file;
  goPage(file);
  markCur();
}
function dragPages(file) {
  if (picks.indexOf(file) < 0) pickOnly(file);
  var moving = chosen();
  return dragDown(spotAt, function (to) {
    dropPages(moving, to.at, to.under);
  });
}
export function dragDown(aim, drop) {
  var to = null,
    done = false;
  document.body.classList.add("sh-paging");
  function stop() {
    done = true;
    dropBar.style.display = "none";
    document.body.classList.remove("sh-paging");
    setCancel(null);
  }
  setCancel(stop);
  return {
    move: function (ev) {
      if (done) return;
      var box = left.getBoundingClientRect(),
        y = ev.clientY;
      if (y < box.top + 30) left.scrollTop -= 12;
      else if (y > box.bottom - 30) left.scrollTop += 12;
      to = aim(y);
      dropBar.style.cssText = "display:block;top:" + (to.edge - box.top + left.scrollTop) + "px";
    },
    end: function () {
      if (done) return;
      stop();
      if (to) drop(to);
    },
  };
}
export function railItems() {
  return [].filter.call(left.children, function (n) {
    return (n._s || n._pages) && !n.hidden;
  });
}
function spotAt(y) {
  var items = railItems(),
    files = filesNow(),
    k = showingOne() ? 1 : 0;
  while (k < items.length && y >= middle(items[k])) k++;
  var above = items[k - 1],
    below = items[k],
    edge = below
      ? below.getBoundingClientRect().top - 10
      : above.getBoundingClientRect().bottom + 7;
  function after(file) {
    return { at: files.indexOf(file) + 1, edge: edge };
  }
  if (above && above._pages)
    return above.classList.contains("shut")
      ? after(above._pages[above._pages.length - 1])
      : { at: files.indexOf(above._pages[0]), under: above._pages[0], edge: edge };
  if (!below) return after(pageFileOf(above._s));
  return { at: files.indexOf(below._s ? pageFileOf(below._s) : below._pages[0]), edge: edge };
}
function middle(n) {
  var r = n.getBoundingClientRect();
  return r.top + r.height / 2;
}
export function rowMenu(at, from) {
  var row = from || at.closest(".fe-th"),
    layer = row._s.getAttribute("data-layer");
  commit();
  if (naming) naming(true);
  left.focus();
  if (layer) {
    host.show(host.list().indexOf(row._s));
    layoutMenu(at, layer === "master");
    return;
  }
  var file = pageFileOf(row._s);
  if (picks.indexOf(file) < 0) pickOnly(file);
  var files = chosen();
  pageMenu(
    at,
    files.length > 1 ? "这 " + files.length + " 页" : "这一页",
    files.every(hiddenPage),
    files,
  );
}
function dupNames(list) {
  var seen = {},
    out = "";
  list.forEach(function (p, k) {
    if (!out && seen[p.name] != null)
      out =
        "第 " +
        (seen[p.name] + 1) +
        " 页和第 " +
        (k + 1) +
        " 页都叫 " +
        p.name +
        "，先改掉一个名字";
    else if (seen[p.name] == null) seen[p.name] = k;
  });
  return out;
}
function emptyIn(list) {
  var gone = (host.deck.versions || []).filter(function (v) {
    return !list.some(function (p) {
      return !p.hidden && (!p.for || p.for.indexOf(v.audience) >= 0);
    });
  });
  return gone.length
    ? "这样" +
        gone
          .map(function (v) {
            return "「" + (v.name.zh || v.id) + "」";
          })
          .join("") +
        "就一页都不剩了，没做"
    : "";
}
export function langName(l) {
  return /^zh/.test(l) ? "中文" : /^en/.test(l) ? "英文" : l;
}
export function layOut(list, steps, msg) {
  var why =
    dupNames(pagesNow()) || (!list.length ? "至少要留一页，最后一页不能删" : "") || emptyIn(list);
  if (why) {
    say(why);
    return false;
  }
  var had = sectionNames();
  act(steps);
  say(msg + emptied(had));
  return true;
}
function sectionNames() {
  return sectionsOf(pagesNow())
    .map(function (s) {
      return s.name;
    })
    .filter(Boolean);
}
function emptied(had) {
  sectionNames().forEach(function (name) {
    had.splice(had.indexOf(name), 1);
  });
  return had.length
    ? "。" +
        had
          .map(function (name) {
            return "「" + name + "」";
          })
          .join("") +
        "没有页了，这一节也就没了"
    : "";
}
export function hidePages(files) {
  files = files || chosen();
  var list = pagesNow(),
    on = !files.every(hiddenPage),
    turning = files.filter(function (f) {
      return hiddenPage(f) !== on;
    });
  if (!on) {
    var lacks = turning
      .map(function (f) {
        return host.deck.langs.filter(function (l) {
          return !isObj((work[f] || raws[f] || {})[l]);
        })[0];
      })
      .filter(Boolean)[0];
    if (lacks) {
      say("这一页没有" + langName(lacks) + "，取消隐藏以后整份稿子拼不出来，先让 AI 补上");
      return;
    }
  }
  turning.forEach(function (f) {
    list[indexIn(list, f)].hidden = on;
  });
  layOut(
    list,
    turning.map(function (f) {
      return { file: f, op: on ? "page-hide" : "page-show" };
    }),
    (on ? "隐藏了" : "取消隐藏了") + "第 " + numbers(files, list) + " 页，⌘Z 能撤销",
  );
}
export function deletePages() {
  if (
    mustKeep &&
    !chosen().every(function (f) {
      return isNewPage(nameIn(f));
    })
  ) {
    void askAgain().then(function (answered) {
      if (!answered) say("没删：本地服务停了");
      else if (mustKeep) say(mustKeep);
      else deleteChosen();
    });
    return;
  }
  deleteChosen();
}
function deleteChosen() {
  var files = chosen(),
    list = pagesNow();
  layOut(
    list.filter(function (p) {
      return files.indexOf(p.file) < 0;
    }),
    files.map(function (f) {
      return { file: f, op: "page-del" };
    }),
    "删掉了第 " + numbers(files, list) + " 页，保存以后才真删；⌘Z 能撤销",
  );
}
function reorder(files, list, under, msg) {
  var order = list.map(function (p) {
      return p.file;
    }),
    moved = !same(order, filesNow());
  if (!moved && !remarked(pagesNow(), order, { moved: files, under: under }).size) return;
  layOut(
    list,
    [
      Object.assign(
        { file: files[0], op: "page-order", moved: files, value: order },
        under ? { under: under } : {},
      ),
    ],
    (msg ||
      (moved
        ? "挪到了第 " + numbers(files, list) + " 页"
        : "挪到了" + (under ? "后" : "前") + "一节")) + "，⌘Z 能撤销",
  );
}
export function movePages(by) {
  var list = pagesNow(),
    files = chosen(),
    at = files.map(function (f) {
      return indexIn(list, f);
    }),
    whole = wholeSection(files),
    first = at[0],
    last = at[at.length - 1],
    under;
  if (whole) {
    moveSection(whole, by);
    return;
  }
  if (by < 0 ? first === 0 : last === list.length - 1) {
    say(by < 0 ? "已经在最前面了" : "已经在最后面了");
    return;
  }
  if (last - first === files.length - 1) {
    if (by < 0 && startsHere(list[first].file)) {
      reorder(files, list);
      return;
    }
    if (by > 0 && startsHere(list[last + 1].file)) {
      reorder(files, list, list[last + 1].file);
      return;
    }
    if (by < 0 && startsHere(list[first - 1].file)) under = list[first - 1].file;
  }
  (by < 0 ? at : at.slice().reverse()).forEach(function (i) {
    var j = i + by;
    if (j < 0 || j >= list.length || files.indexOf(list[j].file) >= 0) return;
    var x = list[i];
    list[i] = list[j];
    list[j] = x;
  });
  reorder(files, list, under);
}
export function dropPages(files, at, under, msg) {
  var list = pagesNow(),
    held = function (p) {
      return files.indexOf(p.file) >= 0;
    },
    rest = function (part) {
      return part.filter(function (p) {
        return !held(p);
      });
    };
  reorder(
    files,
    rest(list.slice(0, at)).concat(list.filter(held), rest(list.slice(at))),
    under,
    msg,
  );
}
export function newPage(base, also) {
  var used = taken.concat(
      pagesNow().map(function (p) {
        return p.name;
      }),
      Object.keys(stash).map(nameIn),
      also,
    ),
    name = base,
    k = 1;
  while (used.indexOf(name) >= 0) name = base + "-" + ++k;
  also.push(name);
  return "pages/00-" + name + ".forge";
}
export function copyPages(files) {
  files = files || chosen();
  var list = pagesNow(),
    after = files[files.length - 1],
    also = [],
    steps = files.map(function (f) {
      var o = { file: newPage(nameIn(f), also), op: "page-copy", of: f, after: after };
      after = o.file;
      return o;
    });
  landOn(
    steps.map(function (o) {
      return o.file;
    }),
  );
  if (!layOut(list, steps, "复制了 " + files.length + " 页，⌘Z 能撤销")) landOn(null);
}
export function layoutHere() {
  var file = host.current().el.getAttribute("data-file"),
    p = pageOf(file),
    raw = work[file] || raws[file];
  return p
    ? p.layout
    : raw && pageFile(file) !== file && typeof raw.layout === "string"
      ? raw.layout
      : null;
}
export function pageToAdd(layout, sample) {
  var o = {
    file: newPage("page", []),
    op: "page-add",
    after: pageFileOf(host.current().el),
    value: layout,
  };
  return sample ? Object.assign(o, { kit: sample }) : o;
}
export function addPage(layout, sample) {
  var o = pageToAdd(layout, sample && sample.name);
  landOn([o.file]);
  if (
    !layOut(
      pagesNow(),
      [o],
      "新建了一页" +
        (sample ? "「" + t(sample.title.zh, sample.title.en) + "」" : "空白页") +
        "，⌘Z 能撤销",
    )
  )
    landOn(null);
}
export function layerName(sec) {
  return sec.getAttribute("data-layer") === "layout" ? sec.getAttribute("data-name") : "母版";
}
export function layerTitle(sec) {
  return sec.getAttribute("data-layer") === "layout"
    ? "版式「" + sec.getAttribute("data-name") + "」"
    : "母版";
}

export function pickAll() {
  picks = filesSeen();
  markCur();
}
export function movePicks(to) {
  picks = picks.map(to);
  if (pickFrom) pickFrom = to(pickFrom);
}
