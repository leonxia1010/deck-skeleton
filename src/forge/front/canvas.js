import { el, isBare, keep, num, onDesk, post, same, stage, t } from "./dom.js";
import { addr, DECK_FILE, MASTER, nodeAt, refKey, refOf, sameWhere, whereOf } from "./address.js";
import { marks } from "./buttons.ts";
import { commandOf, menuItem, usable } from "./commands.ts";
import { chartOpens } from "./chart.ts";
import { pageSeen } from "./compare.ts";
import { act, flush, flushSoon, keepStored, local, opAt, opFor, rawOf, reserve } from "./doc.js";
import { placeFloat } from "./float.ts";
import { icon } from "./icons.ts";
import { openMenu } from "./menu.ts";
import { blockMenu, COLOURS } from "./menus.ts";
import { addPicture } from "./insert.ts";
import { say } from "./notice.ts";
import { left } from "./pages.js";
import { follow as followHeld, markLayer } from "./props.ts";
import { canType, cellRow, commit, cur, start, typeIn, unitAt } from "./text.js";
import { editing, inMaster, revealSide, showAt, ui, working } from "./ui.ts";
import { readerNames } from "../audience.ts";
import { offPage, tooFar, turnedBox } from "../offpage.ts";
import { enterWeb } from "./webs.ts";
import { SHAPES } from "../../pptx/shape-kinds.ts";
import * as host from "./host.ts";

function masterWhy(target) {
  var m = target.closest(MASTER),
    name = m && m.getAttribute("data-layout");
  if (!m) return "";
  if (inMaster())
    return t(
      "这是母版里的，在左边点「母版」改",
      "This is on the master. Pick Master on the left to edit it",
    );
  return name
    ? t(
        "这是版式「" + name + "」里的，按 M 到母版视图里改",
        "This is on the layout “" + name + "”. Press M to edit it in Master view",
      )
    : t(
        "这是母版里的，按 M 到母版视图里改",
        "This is on the master. Press M to edit it in Master view",
      );
}
export function whyNot(target) {
  var b = target.closest(".b[data-id]");
  if (!b) return "";
  if (target.closest(MASTER)) return masterWhy(target);
  if (b.closest('[data-kind="keep"]')) return KEEP_WHY;
  var chart = b.closest('[data-kind="chart"]');
  if (chart && !chartOpens(chart))
    return t(
      "这张图在页面上改不了，写成一条意见让 AI 改",
      "This chart can’t be edited here. Leave a comment for the AI",
    );
  return "";
}

export var SCALE = 2,
  BIG = 10,
  MIN = 4,
  SNAP = 8,
  SNAP_KEY = "deck-forge-snap",
  snapOn = true,
  loose = false;
try {
  snapOn = localStorage.getItem(SNAP_KEY) !== "0";
} catch (e) {}
export function toggleSnap() {
  snapOn = !snapOn;
  try {
    localStorage.setItem(SNAP_KEY, snapOn ? "1" : "0");
  } catch (e) {}
}
var FILLABLE = ["tbox", "preset", "path", "lines"].concat(SHAPES);
export var KEEP_WHY = "这是原件（模板里搬不过来的东西），只能删";
export var sels = [],
  ghost = {},
  pressing = false,
  cancelDrag = null,
  justDragged = false,
  checkAfter = [];
var locked = null,
  hovered = null,
  rowNow = -1,
  bent = new WeakMap();
var frameEl = el("div"),
  hoverEl = el("div"),
  marksEl = el("div"),
  guidesEl = el("div"),
  guideX = el("i"),
  guideY = el("i"),
  lassoEl = el("div");
frameEl.id = "sh-box";
hoverEl.id = "fe-hover";
marksEl.id = "sh-marks";
guidesEl.id = "sh-guides";
lassoEl.id = "sh-lasso";
guidesEl.appendChild(guideX);
guidesEl.appendChild(guideY);

export function round(f) {
  return f.map(function (v) {
    return Math.round(v * 100) / 100;
  });
}
function half(v) {
  return Math.round(v);
}
function isBlock(n) {
  return !!n && n.nodeType === 1 && n.classList.contains("b") && n.hasAttribute("data-id");
}
export function kindOf(n) {
  return n.getAttribute("data-kind");
}
function visible(n) {
  return n.getClientRects().length > 0;
}
export function picked() {
  var page = host.current().el;
  return sels.map(nodeAt).filter(function (n) {
    return n && page.contains(n) && visible(n);
  });
}
export function one() {
  var p = picked();
  return p.length === 1 ? p[0] : null;
}
export function lockedOne() {
  var page = host.current().el;
  return locked && sameWhere(locked, whereOf(page))
    ? [].filter.call(page.querySelectorAll(MASTER + "[data-id]"), function (n) {
        return (
          n.getAttribute("data-id") === locked.id &&
          n.getAttribute("data-layout") === locked.from &&
          visible(n)
        );
      })[0] || null
    : null;
}
function hull(fs) {
  fs = fs.filter(Boolean);
  if (!fs.length) return null;
  var l = Math.min.apply(
      null,
      fs.map(function (f) {
        return f[0];
      }),
    ),
    t = Math.min.apply(
      null,
      fs.map(function (f) {
        return f[1];
      }),
    );
  var r = Math.max.apply(
      null,
      fs.map(function (f) {
        return f[0] + f[2];
      }),
    ),
    b = Math.max.apply(
      null,
      fs.map(function (f) {
        return f[1] + f[3];
      }),
    );
  return [l, t, r - l, b - t];
}
function loosePath(n) {
  var b = /^(path|lines)$/.test(kindOf(n)) && rawOf(n),
    d = b && n.querySelector(":scope > svg > path");
  if (
    !d ||
    (Array.isArray(b.bbox) && b.bbox.length === 4) ||
    ["left", "top", "width", "height"].every(function (k) {
      return typeof b[k] === "number";
    })
  )
    return null;
  var v = (d.getAttribute("d").match(/-?[\d.]+(?:e-?\d+)?/gi) || []).map(Number),
    xs = v.filter(function (_, k) {
      return k % 2 === 0;
    }),
    ys = v.filter(function (_, k) {
      return k % 2;
    });
  if (!xs.length) return null;
  var x = Math.min.apply(null, xs),
    y = Math.min.apply(null, ys);
  return [x, y, Math.max.apply(null, xs) - x, Math.max.apply(null, ys) - y];
}
function isLoose(n) {
  return n.style.width === "" && !loosePath(n);
}
function pieces(n) {
  return [].filter.call(n.children, isBlock);
}
function around(e) {
  return [Math.min(e[0], e[2]), Math.min(e[1], e[3]), Math.abs(e[2] - e[0]), Math.abs(e[3] - e[1])];
}
function add(f, by, sign) {
  return [f[0] + by[0] * sign, f[1] + by[1] * sign].concat(f.slice(2));
}
function drawn(n) {
  var free = loosePath(n);
  if (free) return free;
  if (bent.has(n)) return around(bent.get(n));
  if (n.style.width !== "")
    return [
      num(n.style.left) / SCALE,
      num(n.style.top) / SCALE,
      num(n.style.width) / SCALE,
      num(n.style.height) / SCALE,
    ];
  return hull(pieces(n).map(own));
}
export function own(n) {
  var g = ghost[refKey(refOf(n))];
  return g ? g.slice() : drawn(n);
}
export function origin(n) {
  var x = 0,
    y = 0;
  for (var p = n.parentElement; p && !p.classList.contains("slide"); p = p.parentElement)
    if (isBlock(p) && !isLoose(p)) {
      x += own(p)[0];
      y += own(p)[1];
    }
  return [x, y];
}
function grown(n, style, none) {
  var v = n.style[style].split(" ");
  return [
    v[0] ? parseFloat(v[0]) : none,
    v[1] ? parseFloat(v[1]) : none === 1 && v[0] ? parseFloat(v[0]) : none,
  ];
}
function carried(n) {
  return grown(n, "translate", 0).map(function (v) {
    return v / SCALE;
  });
}
function lift(n) {
  var by = [0, 0];
  for (var p = n.parentElement; p && isBlock(p) && isLoose(p); p = p.parentElement)
    by = add(by, carried(p), 1);
  return by;
}
function standing(n) {
  var up = lift(n),
    k = grown(n, "scale", 1),
    f = isLoose(n) ? add(add(own(n), up, -1), carried(n), -1) : drawn(n);
  return {
    box: isLoose(n) ? [f[0], f[1], f[2] / k[0], f[3] / k[1]] : f,
    off: add(origin(n), up, 1),
  };
}
function onto(f, from, to) {
  var k = [2, 3].map(function (j) {
    return from[j] ? to[j] / from[j] : 1;
  });
  return [
    to[0] + (f[0] - from[0]) * k[0],
    to[1] + (f[1] - from[1]) * k[1],
    f[2] * k[0],
    f[3] * k[1],
  ];
}
function haunt(n, to) {
  if (!isLoose(n)) {
    ghost[refKey(refOf(n))] = to.slice();
    return;
  }
  var from = own(n);
  pieces(n)
    .map(function (c) {
      return [c, onto(own(c), from, to)];
    })
    .forEach(function (x) {
      haunt(x[0], x[1]);
    });
}
export function frame(n) {
  var f = own(n),
    o = origin(n);
  return f && [f[0] + o[0], f[1] + o[1], f[2], f[3]];
}
function turn(n) {
  var m = /rotate\(([-\d.]+)deg\)/.exec(n.style.transform || "");
  return m ? +m[1] : 0;
}
function zoom() {
  var page = host.current().el;
  return page.getBoundingClientRect().width / page.offsetWidth;
}
function slideOf(r) {
  var s = host.current().el.getBoundingClientRect(),
    k = zoom() * SCALE;
  return [(r.left - s.left) / k, (r.top - s.top) / k, r.width / k, r.height / k];
}
function put(node, r) {
  node.style.cssText =
    "display:block;left:" +
    r.left +
    "px;top:" +
    r.top +
    "px;width:" +
    r.width +
    "px;height:" +
    r.height +
    "px";
}
export function screenBox(n) {
  return onScreen(seen(n));
}
function onScreen(f) {
  var s = host.current().el.getBoundingClientRect(),
    k = zoom() * SCALE;
  return { left: s.left + f[0] * k, top: s.top + f[1] * k, width: f[2] * k, height: f[3] * k };
}
function seen(n) {
  var deg = turn(n),
    f = frame(n);
  if (!deg) return f;
  if (!ghost[refKey(refOf(n))]) return slideOf(n.getBoundingClientRect());
  return turnedBox(f, deg);
}
function sizeOf(page) {
  return [page.offsetWidth / SCALE, page.offsetHeight / SCALE];
}
export function outOfReach(o) {
  var n = /^(bbox|line)$/.test(o.op) && nodeAt(o),
    page = n && n.parentElement;
  return (
    !!page &&
    page.classList.contains("slide") &&
    tooFar(turnedBox(o.op === "line" ? around(o.value) : o.value, turn(n)), sizeOf(page))
  );
}
function lineEnds(n) {
  var e = bent.get(n) || writtenEnds(rawOf(n)),
    o = origin(n);
  if (!e) return null;
  var f = around(e),
    to = own(n),
    a = onto([e[0], e[1], 0, 0], f, to),
    z = onto([e[2], e[3], 0, 0], f, to);
  return [a[0] + o[0], a[1] + o[1], z[0] + o[0], z[1] + o[1]];
}
function writtenEnds(b) {
  var m =
    b && typeof b.line === "string"
      ? /^\s*([-\d.eE]+)\s*,\s*([-\d.eE]+)\s*->\s*([-\d.eE]+)\s*,\s*([-\d.eE]+)\s*$/.exec(b.line)
      : null;
  if (!m) return null;
  var box = Array.isArray(b.bbox) ? b.bbox : [0, 0],
    x = +box[0] || 0,
    y = +box[1] || 0;
  return [x + +m[1], y + +m[2], x + +m[3], y + +m[4]];
}
function chain(target) {
  var list = [],
    sec = host.current().el;
  if (!sec.contains(target) || target.closest(MASTER)) return [];
  for (var n = target; n && n !== sec; n = n.parentElement) if (isBlock(n)) list.unshift(n);
  for (var k = 0; k < list.length - 1; k++)
    if (list[k].style.transform) list = list.slice(0, k + 1);
  return list.filter(visible);
}
export function select(nodes) {
  locked = null;
  var list = [].concat(nodes || []).filter(Boolean);
  list = list.filter(function (n) {
    return !list.some(function (m) {
      return m !== n && m.contains(n);
    });
  });
  sels = list.map(refOf);
  if (list.length && document.activeElement === left) left.blur();
  if (list.length && !cur) getSelection().removeAllRanges();
  chosenAnew();
}
export function selectLocked(n) {
  sels = [];
  locked = Object.assign(refOf(n), { from: n.getAttribute("data-layout") });
  if (document.activeElement === left) left.blur();
  chosenAnew();
}
function chosenAnew() {
  placeBox();
  marks();
}
export function editLocked() {
  var n = lockedOne(),
    layer = { file: DECK_FILE },
    id = n.getAttribute("data-id"),
    lang = host.current().lang;
  if (n.hasAttribute("data-layout")) layer.layout = n.getAttribute("data-layout");
  showAt(layer, lang);
  select(nodeAt(Object.assign({ lang: lang, id: id }, layer)));
}
function toggle(list) {
  var p = picked(),
    it =
      list.filter(function (x) {
        return !p.some(function (n) {
          return n !== x && x.contains(n);
        });
      })[0] || list[list.length - 1];
  select(
    p.indexOf(it) >= 0
      ? p.filter(function (n) {
          return n !== it;
        })
      : p.concat([it]),
  );
}

function guide(gx, gy) {
  var o = host.current().el.getBoundingClientRect(),
    k = zoom() * SCALE;
  guideX.style.cssText =
    gx == null
      ? ""
      : "display:block;left:" +
        (o.left + gx * k) +
        "px;top:" +
        o.top +
        "px;width:1px;height:" +
        o.height +
        "px";
  guideY.style.cssText =
    gy == null
      ? ""
      : "display:block;top:" +
        (o.top + gy * k) +
        "px;left:" +
        o.left +
        "px;height:1px;width:" +
        o.width +
        "px";
}
function nearest(start, size, lines) {
  if (!snapOn || loose) return null;
  var best = null,
    lim = SNAP / (zoom() * SCALE);
  lines.forEach(function (line) {
    (size ? [0, size / 2, size] : [0]).forEach(function (off) {
      var d = line - (start + off);
      if (Math.abs(d) <= lim && (!best || Math.abs(d) < Math.abs(best.d)))
        best = { d: d, at: line };
    });
  });
  return best;
}
function snapLines(moving) {
  var sec = host.current().el,
    w = sec.offsetWidth / SCALE,
    h = sec.offsetHeight / SCALE,
    x = [0, w / 2, w],
    y = [0, h / 2, h];
  [].forEach.call(document.querySelectorAll("#guides .fz-v"), function (g) {
    x.push(num(g.style.left) / SCALE);
  });
  [].forEach.call(document.querySelectorAll("#guides .fz-h"), function (g) {
    y.push(num(g.style.top) / SCALE);
  });
  [].forEach.call(sec.querySelectorAll(".b[data-id]"), function (n) {
    if (
      !visible(n) ||
      moving.some(function (m) {
        return m === n || m.contains(n) || n.contains(m);
      })
    )
      return;
    var r = seen(n);
    if (!r || (!r[2] && !r[3])) return;
    x.push(Math.round(r[0]), Math.round(r[0] + r[2] / 2), Math.round(r[0] + r[2]));
    y.push(Math.round(r[1]), Math.round(r[1] + r[3] / 2), Math.round(r[1] + r[3]));
  });
  return { x: x, y: y };
}
function stretch(s, h, dx, dy, lines, keepRatio) {
  var b = s.slice(),
    gx = null,
    gy = null,
    x2 = s[0] + s[2],
    y2 = s[1] + s[3];
  if (h.indexOf("e") >= 0) {
    gx = nearest(x2 + dx, 0, lines.x);
    b[2] = Math.max(MIN, x2 + dx + (gx ? gx.d : 0) - s[0]);
  }
  if (h.indexOf("w") >= 0) {
    gx = nearest(s[0] + dx, 0, lines.x);
    b[0] = Math.min(s[0] + dx + (gx ? gx.d : 0), x2 - MIN);
    b[2] = x2 - b[0];
  }
  if (h.indexOf("s") >= 0) {
    gy = nearest(y2 + dy, 0, lines.y);
    b[3] = Math.max(MIN, y2 + dy + (gy ? gy.d : 0) - s[1]);
  }
  if (h.indexOf("n") >= 0) {
    gy = nearest(s[1] + dy, 0, lines.y);
    b[1] = Math.min(s[1] + dy + (gy ? gy.d : 0), y2 - MIN);
    b[3] = y2 - b[1];
  }
  if (keepRatio && h.length === 2 && s[2] && s[3]) {
    b[2] = Math.max(b[2], (MIN * s[2]) / s[3]);
    b[3] = (b[2] * s[3]) / s[2];
    if (h.indexOf("w") >= 0) b[0] = x2 - b[2];
    if (h.indexOf("n") >= 0) b[1] = y2 - b[3];
    gy = null;
  }
  return {
    b: b,
    gx: gx && (h.indexOf("e") >= 0 ? b[0] + b[2] : b[0]),
    gy: gy && (h.indexOf("s") >= 0 ? b[1] + b[3] : b[1]),
  };
}
function spin(s, h, dx, dy, deg) {
  var a = (deg * Math.PI) / 180,
    c = Math.cos(a),
    si = Math.sin(a),
    lx = dx * c + dy * si,
    ly = -dx * si + dy * c,
    w = s[2],
    ht = s[3],
    cx = 0,
    cy = 0,
    v;
  if (h.indexOf("e") >= 0) {
    v = Math.max(MIN, w + lx);
    cx = (v - w) / 2;
    w = v;
  }
  if (h.indexOf("w") >= 0) {
    v = Math.max(MIN, w - lx);
    cx = -(v - w) / 2;
    w = v;
  }
  if (h.indexOf("s") >= 0) {
    v = Math.max(MIN, ht + ly);
    cy = (v - ht) / 2;
    ht = v;
  }
  if (h.indexOf("n") >= 0) {
    v = Math.max(MIN, ht - ly);
    cy = -(v - ht) / 2;
    ht = v;
  }
  var mx = s[0] + s[2] / 2 + cx * c - cy * si,
    my = s[1] + s[3] / 2 + cx * si + cy * c;
  return { b: [mx - w / 2, my - ht / 2, w, ht], gx: null, gy: null };
}
function shift(n, at, to) {
  n.style.translate =
    (to[0] - at.off[0] - at.box[0]) * SCALE +
    "px " +
    (to[1] - at.off[1] - at.box[1]) * SCALE +
    "px";
}
function reshape(n, at, b) {
  var d = at.box;
  if (n.style.width !== "" && kindOf(n) !== "line" && !loosePath(n)) {
    n.style.translate = "";
    n.style.left = (b[0] - at.off[0]) * SCALE + "px";
    n.style.top = (b[1] - at.off[1]) * SCALE + "px";
    n.style.width = b[2] * SCALE + "px";
    n.style.height = b[3] * SCALE + "px";
    return;
  }
  n.style.transformOrigin =
    d[0] * SCALE - num(n.style.left) + "px " + (d[1] * SCALE - num(n.style.top)) + "px";
  shift(n, at, b);
  n.style.scale = (d[2] ? b[2] / d[2] : 1) + " " + (d[3] ? b[3] / d[3] : 1);
}
function bend(n, at, e) {
  var svg = n.querySelector(":scope > svg"),
    ln = svg && svg.querySelector("line");
  if (!ln) return;
  var x = at.off[0] + (num(n.style.left) + num(svg.style.left)) / SCALE,
    y = at.off[1] + (num(n.style.top) + num(svg.style.top)) / SCALE;
  n.style.translate = n.style.scale = "";
  ln.setAttribute("x1", e[0] - x);
  ln.setAttribute("y1", e[1] - y);
  ln.setAttribute("x2", e[2] - x);
  ln.setAttribute("y2", e[3] - y);
}
function restore(keep) {
  keep.forEach(function (x) {
    if (x[1] === null) x[0].removeAttribute("style");
    else x[0].setAttribute("style", x[1]);
    if (x[2])
      x[2].forEach(function (a) {
        x[3].setAttribute(a[0], a[1]);
      });
  });
}
export function isKeep(n) {
  return kindOf(n) === "keep";
}
function carry(e, nodes, handle) {
  var k = zoom() * SCALE,
    sx = e.clientX,
    sy = e.clientY,
    dropped = false,
    result = null,
    ends = null;
  nodes = nodes.filter(function (n) {
    return document.body.contains(n);
  });
  if (!nodes.length) return null;
  if (nodes.some(isKeep)) {
    say(KEEP_WHY);
    return null;
  }
  var starts = nodes.map(frame),
    stands = nodes.map(standing),
    all = hull(nodes.map(seen)) || starts[0];
  var lines = snapLines(nodes),
    deg = handle && turn(nodes[0]),
    first = handle === "p0" || handle === "p1" ? lineEnds(nodes[0]) : null;
  var ln = first && nodes[0].querySelector(":scope > svg line");
  var keep = nodes.map(function (n, j) {
    return [
      n,
      n.getAttribute("style"),
      j || !ln
        ? null
        : ["x1", "y1", "x2", "y2"].map(function (a) {
            return [a, ln.getAttribute(a)];
          }),
      ln,
    ];
  });
  getSelection().removeAllRanges();
  document.body.classList.add("sh-dragging");
  function stop() {
    document.body.classList.remove("sh-dragging");
    guide();
    cancelDrag = null;
  }
  cancelDrag = function () {
    if (dropped) return;
    dropped = true;
    restore(keep);
    stop();
    placeBox();
  };
  return {
    move: function (ev) {
      if (dropped) return;
      loose = ev.altKey;
      var dx = (ev.clientX - sx) / k,
        dy = (ev.clientY - sy) / k,
        gx = null,
        gy = null;
      if (first) {
        var j = handle === "p0" ? 0 : 2,
          x = half(first[j] + dx),
          y = half(first[j + 1] + dy),
          nx = nearest(x, 0, lines.x),
          ny = nearest(y, 0, lines.y);
        ends = first.slice();
        ends[j] = nx ? nx.at : x;
        ends[j + 1] = ny ? ny.at : y;
        gx = nx && nx.at;
        gy = ny && ny.at;
        bend(nodes[0], stands[0], ends);
        result = [
          [
            Math.min(ends[0], ends[2]),
            Math.min(ends[1], ends[3]),
            Math.abs(ends[2] - ends[0]),
            Math.abs(ends[3] - ends[1]),
          ],
        ];
      } else if (!handle) {
        dx = half(dx);
        dy = half(dy);
        var hx = nearest(all[0] + dx, all[2], lines.x),
          hy = nearest(all[1] + dy, all[3], lines.y);
        if (hx) {
          dx += hx.d;
          gx = hx.at;
        }
        if (hy) {
          dy += hy.d;
          gy = hy.at;
        }
        result = starts.map(function (s) {
          return [s[0] + dx, s[1] + dy, s[2], s[3]];
        });
        nodes.forEach(function (n, i) {
          shift(n, stands[i], result[i]);
        });
      } else {
        var r = deg
          ? spin(starts[0], handle, half(dx), half(dy), deg)
          : stretch(starts[0], handle, half(dx), half(dy), lines, kindOf(nodes[0]) === "image");
        result = [r.b];
        gx = r.gx;
        gy = r.gy;
        reshape(nodes[0], stands[0], r.b);
      }
      guide(gx, gy);
      placeBox(result, ends);
    },
    end: function () {
      if (dropped) return;
      stop();
      justDragged = true;
      setTimeout(function () {
        justDragged = false;
      }, 0);
      if (!result) return;
      var list = [],
        straight = bent.get(nodes[0]);
      if (ends) {
        var o = origin(nodes[0]);
        if (!same(round(ends), round(first))) {
          list.push(
            opFor(nodes[0], "line", {
              value: round([ends[0] - o[0], ends[1] - o[1], ends[2] - o[0], ends[3] - o[1]]),
            }),
          );
          bent.set(
            nodes[0],
            ends.map(function (v, k) {
              return v - stands[0].off[k % 2];
            }),
          );
        }
      } else
        nodes.forEach(function (n, j) {
          var f = result[j],
            o = origin(n);
          if (!same(round(f), round(starts[j])))
            list.push(opFor(n, "bbox", { value: round([f[0] - o[0], f[1] - o[1], f[2], f[3]]) }));
        });
      if (!list.length) {
        restore(keep);
        placeBox();
        return;
      }
      checkAfter = nodes.map(refOf);
      if (!act(list)) {
        checkAfter = [];
        if (straight) bent.set(nodes[0], straight);
        else bent.delete(nodes[0]);
        restore(keep);
      }
      placeBox();
    },
  };
}
function lasso(e) {
  var sx = e.clientX,
    sy = e.clientY,
    base = e.shiftKey ? picked() : [],
    page = host.current().el,
    before = picked(),
    dropped = false;
  var blocks = [].filter.call(
    page.querySelectorAll(".b[data-id]:not([data-master])"),
    function (n) {
      return n.parentElement === page && visible(n);
    },
  );
  var whole = blocks.map(function (n) {
    return [n, onScreen(seen(n))];
  });
  function stop() {
    lassoEl.style.cssText = "";
    cancelDrag = null;
  }
  cancelDrag = function () {
    dropped = true;
    stop();
    select(before);
  };
  return {
    move: function (ev) {
      if (dropped) return;
      var r = {
        left: Math.min(sx, ev.clientX),
        top: Math.min(sy, ev.clientY),
        right: Math.max(sx, ev.clientX),
        bottom: Math.max(sy, ev.clientY),
      };
      lassoEl.style.cssText =
        "display:block;left:" +
        r.left +
        "px;top:" +
        r.top +
        "px;width:" +
        (r.right - r.left) +
        "px;height:" +
        (r.bottom - r.top) +
        "px";
      var got = whole
        .filter(function (p) {
          var q = p[1];
          return (
            q.left >= r.left - 1 &&
            q.top >= r.top - 1 &&
            q.left + q.width <= r.right + 1 &&
            q.top + q.height <= r.bottom + 1
          );
        })
        .map(function (p) {
          return p[0];
        });
      select(
        base.concat(
          got.filter(function (n) {
            return base.indexOf(n) < 0;
          }),
        ),
      );
    },
    end: stop,
  };
}
export function follow(e, begin, onTap) {
  var sx = e.clientX,
    sy = e.clientY,
    run = null,
    done = false;
  pressing = true;
  function move(ev) {
    if (done) return;
    if (run) {
      run.move(ev);
      return;
    }
    if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 5) return;
    run = begin();
    if (!run) {
      off();
      flush();
      return;
    }
    run.move(ev);
  }
  function up() {
    off();
    if (run) run.end();
    else if (onTap) onTap();
    flushSoon();
  }
  function off() {
    done = true;
    pressing = false;
    document.removeEventListener("mousemove", move);
    document.removeEventListener("mouseup", up);
  }
  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", up);
}
function missed(n, e) {
  if (!n || !loosePath(n)) return false;
  var r = onScreen(frame(n));
  return (
    e.clientX < r.left ||
    e.clientX > r.left + r.width ||
    e.clientY < r.top ||
    e.clientY > r.top + r.height
  );
}
function hit(e) {
  if (e.target.isConnected && !missed(e.target.closest && e.target.closest(".b[data-id]"), e))
    return e.target;
  var all = document.elementsFromPoint(e.clientX, e.clientY);
  for (var k = 0; k < all.length; k++) if (!missed(all[k].closest(".b[data-id]"), e)) return all[k];
  return e.target.isConnected ? e.target : stage;
}
function onPress(e) {
  if (!working() || e.button || !local) return;
  if (cur && cur.el.contains(e.target)) return;
  var a = document.activeElement;
  if (a && a !== document.body && a.blur) a.blur();
  commit();
  e.preventDefault();
  var target = hit(e),
    list = chain(target),
    master = target.closest(MASTER);
  if (!list.length) {
    follow(
      e,
      function () {
        return lasso(e);
      },
      function () {
        if (master) selectLocked(master);
        else if (!e.shiftKey) select(null);
      },
    );
    return;
  }
  if (e.shiftKey) {
    follow(
      e,
      function () {
        return lasso(e);
      },
      function () {
        toggle(list);
      },
    );
    return;
  }
  var p = picked(),
    held = list.filter(function (n) {
      return p.indexOf(n) >= 0;
    })[0];
  if (held && p.length > 1) {
    follow(
      e,
      function () {
        return carry(e, p, "");
      },
      function () {
        select([held]);
      },
    );
    return;
  }
  var it = list[list.length - 1],
    whole = it.style.transform && it !== target.closest(".b[data-id]"),
    grab = held || list[0];
  follow(
    e,
    function () {
      select([grab]);
      return carry(e, [grab], "");
    },
    function () {
      select([it]);
      if (whole) say("转过或翻过的组里的东西不单独动，动的是整个组");
    },
  );
}

function handleOn(n, d) {
  return function (e) {
    if (e.button) return;
    e.preventDefault();
    e.stopPropagation();
    if (cur) {
      var r = refOf(n);
      commit();
      n = nodeAt(r);
      select(n ? [n] : null);
    }
    follow(e, function () {
      return carry(e, [n], d);
    });
  };
}
export function placeBox(fs, ends) {
  var p = picked(),
    words = cur && host.current().el.contains(cur.el) ? cur.el.closest(".b[data-id]") : null,
    n = words || (p.length === 1 ? p[0] : null);
  drawMarks(editing() && !n ? p : [], fs);
  drawFrame(editing() ? n || lockedOne() : null, words, fs, ends);
  drawReaders();
  drawHover();
  placeFloat();
  followHeld(fs);
}
function drawMarks(nodes, fs) {
  marksEl.innerHTML = "";
  if (nodes.length < 2) return;
  var all = nodes.map(function (n, j) {
    return fs ? fs[j] : seen(n);
  });
  put(marksEl.appendChild(el("b")), onScreen(hull(all)));
  all.forEach(function (f) {
    put(marksEl.appendChild(el("i")), onScreen(f));
  });
}
var MOST_TAGS = 3;
function ownSet(page, marked) {
  var who = marked.length > 1 && marked[0].getAttribute("data-for");
  return (
    !!who &&
    [].every.call(page.querySelectorAll(".b"), function (n) {
      return (
        !visible(n) ||
        n.parentElement.closest(".b") ||
        n.hasAttribute("data-master") ||
        n.querySelector('[data-field="page"]') ||
        n.getAttribute("data-for") === who
      );
    })
  );
}
function drawReaders() {
  if (ui.view.at !== "edit") return;
  var page = pageSeen(),
    marked = [].filter.call(page.querySelectorAll(".b[data-for]"), visible),
    own = ownSet(page, marked),
    summed = [];
  var tag = function (n, words) {
    var r = n.getBoundingClientRect(),
      made = marksEl.appendChild(el("span", "fe-readers", words));
    made.style.left = r.right + "px";
    made.style.top = r.top + "px";
  };
  var groups = {};
  marked.forEach(function (n) {
    var who = n.getAttribute("data-for");
    (groups[who] = groups[who] || []).push(n);
  });
  Object.keys(groups).forEach(function (who) {
    var all = groups[who],
      names = readerNames(host.versions(), who.split(" "));
    if (own) summed.push(names + "单独一套");
    else if (all.length > MOST_TAGS) summed.push(all.length + " 块只给" + names);
    else
      all.forEach(function (n) {
        tag(n, names);
      });
  });
  if (summed.length) tag(page, summed.join("，"));
}
function drawFrame(n, words, fs, ends) {
  frameEl.innerHTML = "";
  frameEl.className = words ? "sh-typing" : "";
  if (!n) {
    frameEl.style.display = "none";
    return;
  }
  var f = fs && !words ? fs[0] : frame(n),
    a = onScreen(f),
    deg = words ? 0 : turn(n);
  put(frameEl, a);
  if (deg) frameEl.style.transform = "rotate(" + deg + "deg)";
  if (n.closest(MASTER)) {
    frameEl.className = "fe-locked";
    return;
  }
  if (isKeep(n)) return;
  var line = !words && kindOf(n) === "line" ? ends || lineEnds(n) : null;
  if (line) {
    frameEl.className = "fe-ends";
    [0, 2].forEach(function (j) {
      var h = el("i"),
        s = onScreen([line[j], line[j + 1], 0, 0]);
      h.style.cssText =
        "left:" + (s.left - a.left) + "px;top:" + (s.top - a.top) + "px;cursor:crosshair";
      h.onmousedown = handleOn(n, j ? "p1" : "p0");
      frameEl.appendChild(h);
    });
    return;
  }
  ["n", "e", "s", "w"].concat(words ? [] : ["nw", "ne", "se", "sw"]).forEach(function (d) {
    var h = el(d.length === 1 ? "b" : "i", (words ? "sh-edge-" : "sh-h-") + d);
    h.onmousedown = handleOn(n, words ? "" : d);
    frameEl.appendChild(h);
  });
  if (kindOf(n) === "table" && !fs) rowButtons(n, a);
}
function rowButtons(n, a) {
  var at = typingRow(n),
    rows = n.querySelectorAll("tr");
  [at, rowNow].forEach(function (r, k, both) {
    if (!rows[r] || both.indexOf(r) !== k) return;
    var b = rows[r].getBoundingClientRect(),
      g = el("span", "sh-rowbtn");
    g.style.top = b.top - a.top + b.height / 2 + "px";
    [
      ["minus", "删掉这一行", "row-del", r],
      ["plus", "在下面加一行", "row-add", r + 1],
    ].forEach(function (c) {
      var btn = keep(el("button"));
      btn.title = c[1];
      btn.appendChild(icon(c[0]));
      btn.onclick = function (ev) {
        ev.stopPropagation();
        if (r === at) {
          cellRow(c[2]);
          return;
        }
        commit();
        rowOp(n, c[2], c[3]);
      };
      g.appendChild(btn);
    });
    frameEl.appendChild(g);
  });
}
function typingRow(n) {
  return cur && n.contains(cur.el) ? +cur.el.getAttribute("data-cell").split(",")[0] : -1;
}
function rowUnder(e) {
  var n = cur ? cur.el.closest(".b[data-id]") : one();
  if (!n || kindOf(n) !== "table") return -1;
  var r = n.getBoundingClientRect();
  if (e.clientX < r.left - 56 || e.clientX > r.right) return -1;
  return [].findIndex.call(n.querySelectorAll("tr"), function (tr) {
    var q = tr.getBoundingClientRect();
    return e.clientY >= q.top && e.clientY < q.bottom;
  });
}
export function hoverOn(n) {
  if (n === hovered) return;
  hovered = n;
  drawHover();
}
function drawHover() {
  var n = hovered && editing() && !pressing && host.current().el.contains(hovered) ? hovered : null,
    p = picked();
  if (n && (p.indexOf(n) >= 0 || n === lockedOne() || (cur && n.contains(cur.el)) || !visible(n)))
    n = null;
  hoverEl.style.cssText = "";
  if (n) {
    hoverEl.className = n.closest(MASTER) ? "fe-locked" : "";
    put(hoverEl, onScreen(frame(n)));
    hoverEl.style.transform = n.style.transform;
  }
  markLayer(n);
}
export function warnAfter() {
  var list = checkAfter.map(nodeAt).filter(Boolean),
    size = sizeOf(host.current().el);
  checkAfter = [];
  list.some(function (n) {
    var f = seen(n);
    if (f && offPage(f, size)) {
      say("放在页面外面了：只有编辑时看得到，放映和发给客户的文件里没有它");
      return true;
    }
    var tb = n.querySelector(":scope > .tb");
    if (tb && (tb.scrollHeight > tb.clientHeight + 2 || tb.scrollWidth > tb.clientWidth + 2)) {
      say("框比里面的东西小，里面的东西露到框外面了");
      return true;
    }
    return false;
  });
}

export function nudge(dx, dy) {
  var p = picked(),
    fixed = lockedOne();
  if (fixed) {
    say(masterWhy(fixed));
    return;
  }
  if (!p.length) return;
  if (p.some(isKeep)) {
    say(KEEP_WHY);
    return;
  }
  var stands = p.map(standing);
  if (
    !act(
      p.map(function (n) {
        var f = own(n);
        return opFor(n, "bbox", { value: round([f[0] + dx, f[1] + dy, f[2], f[3]]) });
      }),
    )
  )
    return;
  checkAfter = p.map(refOf);
  p.forEach(function (n, j) {
    shift(n, stands[j], frame(n));
  });
  placeBox();
}
function pageEnds(across) {
  var page = host.current().el,
    lines = [].map.call(
      document.querySelectorAll("#guides .fz-" + (across ? "v" : "h")),
      function (g) {
        return num(across ? g.style.left : g.style.top) / SCALE;
      },
    );
  return lines.length > 1
    ? [Math.min.apply(null, lines), Math.max.apply(null, lines)]
    : [0, (across ? page.offsetWidth : page.offsetHeight) / SCALE];
}
export function align(a) {
  var p = picked(),
    X = /^(l|cx|r|dx)$/.test(a),
    key = X ? 0 : 1,
    len = X ? 2 : 3,
    spread = /^d/.test(a);
  if (p.length < (spread ? 3 : 1)) return;
  if (p.some(isKeep)) {
    say(KEEP_WHY);
    return;
  }
  var rs = p.map(function (n) {
      return { n: n, r: seen(n), f: own(n) };
    }),
    list = [];
  var ends =
    p.length > 1
      ? rs.map(function (q) {
          return [q.r[key], q.r[key] + q.r[len]];
        })
      : [pageEnds(X)];
  var lo = Math.min.apply(
      null,
      ends.map(function (q) {
        return q[0];
      }),
    ),
    hi = Math.max.apply(
      null,
      ends.map(function (q) {
        return q[1];
      }),
    );
  function shove(q, d) {
    if (Math.abs(d) < 0.01) return;
    var f = q.f.slice();
    f[key] = Math.round(f[key] + d);
    list.push(opFor(q.n, "bbox", { value: round(f) }));
  }
  if (spread) {
    rs.sort(function (q, s) {
      return q.r[key] - s.r[key];
    });
    var gap =
        (hi -
          lo -
          rs.reduce(function (sum, q) {
            return sum + q.r[len];
          }, 0)) /
        (rs.length - 1),
      at = lo;
    rs.forEach(function (q) {
      shove(q, at - q.r[key]);
      at += q.r[len] + gap;
    });
  } else
    rs.forEach(function (q) {
      shove(
        q,
        /^(l|t)$/.test(a)
          ? lo - q.r[key]
          : /^(r|b)$/.test(a)
            ? hi - q.r[key] - q.r[len]
            : (lo + hi - q.r[len]) / 2 - q.r[key],
      );
    });
  act(list);
}
export function pickAlign(at) {
  openMenu(
    at,
    [
      "align-left",
      "align-center-x",
      "align-right",
      "-",
      "align-top",
      "align-center-y",
      "align-bottom",
      "-",
      "distribute-x",
      "distribute-y",
    ].map(function (id) {
      return id === "-" ? id : menuItem(id, { icon: commandOf(id).icon });
    }),
  );
}
export function remove() {
  var p = picked(),
    fixed = lockedOne();
  if (fixed) {
    say(masterWhy(fixed));
    return;
  }
  if (!p.length) return;
  act(
    p.map(function (n) {
      return opFor(n, "delete");
    }),
  );
  select(null);
  say("删掉了 " + p.length + " 样，⌘Z 能撤销");
}

export function fillable(nodes) {
  return nodes.filter(function (n) {
    return FILLABLE.indexOf(kindOf(n)) >= 0;
  });
}
export function fillWith(nodes, v) {
  var list = nodes
    .filter(function (n) {
      var b = rawOf(n);
      return b && !same(b.fill == null ? "none" : b.fill, v == null ? "none" : v);
    })
    .map(function (n) {
      return opFor(n, "fill", { value: v });
    });
  act(list);
}
export function fills() {
  var sec = host.current().el;
  return COLOURS.map(function (name) {
    return [
      name,
      "#" + name,
      getComputedStyle(sec)
        .getPropertyValue("--" + name)
        .trim(),
    ];
  });
}
export function pickFill(at) {
  var nodes = fillable(picked());
  var now = rawOf(nodes[0]).fill;
  function choice(f) {
    return {
      label: f[0],
      swatch: f[2],
      on: f[1] !== null && f[1] === now,
      run: function () {
        fillWith(nodes, f[1]);
      },
    };
  }
  openMenu(at, [
    { swatches: fills().map(choice) },
    choice(["无填充", null, ""]),
    menuItem("fill-more"),
  ]);
}

var picker = el("input"),
  picking = null;
picker.type = "file";
picker.accept = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml";
picker.style.display = "none";
export function storeImage(file, near, then, failed) {
  var gone = failed || function () {};
  if (!file) return;
  if (!/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(file.type)) {
    gone();
    say("图片只能是 png、jpg、gif、webp、svg");
    return;
  }
  var reader = new FileReader(),
    probe = new Image();
  reader.onload = function () {
    probe.src = reader.result;
  };
  probe.onload = probe.onerror = function () {
    post("api/asset", { data: reader.result, name: file.name, near: near }).then(
      function (res) {
        if (res.code !== 200) {
          gone();
          host.toast(res.body.error || t("图没存上", "The image was not stored"), 5000);
          return;
        }
        keepStored(res.body.src);
        then(res.body.src, probe.naturalWidth, probe.naturalHeight);
      },
      function () {
        gone();
        host.toast(t("图没存上：本地服务停了", "Not stored: the local server stopped"), 4000);
      },
    );
  };
  reader.readAsDataURL(file);
}
function useImage(n, file) {
  if (!n) return;
  var id = refOf(n).id,
    old = rawOf(n),
    was = old && (kindOf(n) === "html" ? old.poster || old.html : old.image);
  var land = reserve(function (nodes, here) {
    if (here) select([nodes[0]]);
  });
  storeImage(
    file,
    typeof was === "string" ? was : "",
    function (src, w, h) {
      land(function (page, lang) {
        var r = Object.assign(addr(whereOf(page)), { lang: lang, id: id }),
          n = nodeAt(r),
          b = n && rawOf(n),
          f = n && own(n),
          web = n && kindOf(n) === "html",
          list = [];
        if (!n) {
          say("新图还没到，要换的那张就删掉了，没换");
          return list;
        }
        if (
          b &&
          !web &&
          !b.clip &&
          w &&
          h &&
          f[2] &&
          f[3] &&
          Math.abs(f[2] / f[3] - w / h) > 0.01
        ) {
          var fit =
            w / h > f[2] / f[3]
              ? [f[0], f[1] + (f[3] - (f[2] * h) / w) / 2, f[2], (f[2] * h) / w]
              : [f[0] + (f[2] - (f[3] * w) / h) / 2, f[1], (f[3] * w) / h, f[3]];
          list.push(opAt(r, "bbox", { value: round(fit) }));
        }
        return [opAt(r, "image", { src: src })].concat(list);
      });
    },
    function () {
      land(null);
    },
  );
}
picker.onchange = function () {
  picking(picker.files[0]);
  picker.value = "";
};
export function pickFile(then) {
  picking = then;
  picker.click();
}
export function pickImage(n) {
  pickFile(function (file) {
    useImage(n, file);
  });
}
function fillsPage(n) {
  var f = frame(n),
    page = host.current().el;
  return f[2] >= page.offsetWidth / SCALE - 1 && f[3] >= page.offsetHeight / SCALE - 1;
}
export function rowsOf(b) {
  return Array.isArray(b.table) ? b.table : [];
}
export function rowOp(n, op, at, more) {
  var b = rawOf(n);
  if (op === "row-del" && b && rowsOf(b).length < 2) {
    say("只剩一行了。要删整个表格，选中它按 Delete");
    return;
  }
  act([opFor(n, op, Object.assign({ at: at }, more || {}))]);
  select([n]);
}

export function setCancel(stop) {
  cancelDrag = stop;
}
export function checkLater(refs) {
  checkAfter = refs;
}
export function dropSels() {
  sels = [];
  locked = null;
}
export function followSels(here, lang) {
  sels = sels
    .filter(function (r) {
      return sameWhere(r, here);
    })
    .map(function (r) {
      return Object.assign(addr(here), { lang: lang, id: r.id });
    });
}
export function rename(to) {
  var was = ghost;
  sels.forEach(to);
  ghost = {};
  Object.keys(was).forEach(function (k) {
    var v = JSON.parse(k),
      r = { file: v[0], lang: v[2], id: v[3] };
    if (v[1] !== null) r.layout = v[1];
    to(r);
    ghost[refKey(r)] = was[k];
  });
}
export function clearGhost() {
  ghost = {};
}
export function dropGhost(file) {
  Object.keys(ghost).forEach(function (k) {
    if (JSON.parse(k)[0] === file) delete ghost[k];
  });
}
export function ghostOps(list) {
  list.forEach(function (o) {
    var n = nodeAt(o);
    if (o.op === "bbox" && n) haunt(n, o.value);
    if (o.op === "line") ghost[refKey(o)] = around(o.value);
  });
}

export function mountCanvas() {
  (local ? [hoverEl] : []).concat(frameEl, marksEl, guidesEl, lassoEl).forEach(function (n) {
    document.body.appendChild(n);
  });
  addEventListener(
    "click",
    function (e) {
      if (!justDragged) return;
      justDragged = false;
      e.stopImmediatePropagation();
      e.preventDefault();
    },
    true,
  );
  ["click", "auxclick"].forEach(function (kind) {
    addEventListener(
      kind,
      function (e) {
        if (editing() && e.target.closest && e.target.closest(".slide a[href]")) e.preventDefault();
      },
      true,
    );
  });
  stage.addEventListener("mousedown", onPress);
  document.addEventListener("mousedown", function (e) {
    if (isBare(e.target)) onPress(e);
  });
  document.addEventListener("mousemove", function (e) {
    if (e.buttons || !editing() || !local) return;
    var inside = working() && stage.contains(e.target),
      under = inside && hit(e),
      list = inside && !(cur && cur.el.contains(e.target)) ? chain(under) : [],
      row = rowUnder(e);
    document.body.classList.toggle("sh-movable", list.length > 0);
    if (!e.target.closest || !e.target.closest(".fe-layer"))
      hoverOn(list[list.length - 1] || (inside && under.closest(MASTER)) || null);
    if (row === rowNow) return;
    rowNow = row;
    placeBox();
  });
  stage.addEventListener("dragstart", function (e) {
    if (editing()) e.preventDefault();
  });
  document.body.appendChild(picker);
  document.addEventListener("dragover", function (e) {
    if (
      onDesk(e.target) &&
      editing() &&
      e.dataTransfer &&
      [].indexOf.call(e.dataTransfer.types, "Files") >= 0
    )
      e.preventDefault();
  });
  document.addEventListener("drop", function (e) {
    if (!onDesk(e.target) || !editing() || !e.dataTransfer || !e.dataTransfer.files.length) return;
    e.preventDefault();
    var b = e.target.closest && e.target.closest(".b[data-id]");
    if (b && b.closest(MASTER) && kindOf(b) === "image" && !fillsPage(b)) {
      say(masterWhy(b));
      return;
    }
    var img = chain(e.target)
      .filter(function (n) {
        return kindOf(n) === "image";
      })
      .pop();
    if (img) {
      useImage(img, e.dataTransfer.files[0]);
      return;
    }
    var drop = slideOf({ left: e.clientX, top: e.clientY, width: 0, height: 0 });
    addPicture(e.dataTransfer.files[0], [drop[0], drop[1]]);
  });
  stage.addEventListener("contextmenu", function (e) {
    if (!working() || !local || cur) return;
    e.preventDefault();
    var list = chain(hit(e)),
      p = picked();
    if (!list.length) {
      var master = hit(e).closest(MASTER);
      if (master) selectLocked(master);
      return;
    }
    if (
      !list.some(function (n) {
        return p.indexOf(n) >= 0;
      })
    )
      select([list[list.length - 1]]);
    p = picked();
    blockMenu(
      { x: e.clientX, y: e.clientY },
      { words: usable("text-edit-enter"), image: p.length === 1 && kindOf(p[0]) === "image" },
    );
  });
  stage.addEventListener("dblclick", function (e) {
    if (!working() || !local) return;
    if (cur && cur.el.contains(e.target)) return;
    var sec = host.current().el;
    if (!sec.contains(e.target)) return;
    var why = whyNot(e.target);
    if (why) {
      host.toast(why, 4000);
      return;
    }
    var img = chain(e.target)
      .filter(function (n) {
        return kindOf(n) === "image";
      })
      .pop();
    if (img) {
      select([img]);
      pickImage(img);
      return;
    }
    var chart = chain(e.target)
      .filter(function (n) {
        return kindOf(n) === "chart";
      })
      .pop();
    if (chart) {
      select([chart]);
      revealSide("format");
      return;
    }
    var web = chain(e.target)
      .filter(function (n) {
        return kindOf(n) === "html";
      })
      .pop();
    if (web) {
      select([web]);
      void enterWeb(web);
      return;
    }
    var unit = unitAt(e.target);
    if (unit) {
      select([unit.closest(".b[data-id]")]);
      start(unit, e.clientX, e.clientY);
      return;
    }
    var blank = chain(hit(e)).pop();
    if (canType(blank)) {
      select([blank]);
      typeIn(blank);
    }
  });
}
