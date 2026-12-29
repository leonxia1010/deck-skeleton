import { isObj, stage } from "./dom.js";
import * as host from "./host.ts";

export var MASTER = "[data-master]",
  DECK_FILE = "deck.forge";
export var SHAPES = [
  "rect",
  "circle",
  "ellipse",
  "trapezoid",
  "chevron",
  "home_plate",
  "arrow",
  "arc",
  "barc",
  "pie",
];

export var variants = {},
  bench = document.createElement("div");
export function setGroups(next) {
  variants = next;
}
export function pageFile(file) {
  return (
    Object.keys(variants).filter(function (page) {
      return variants[page].all.some(function (v) {
        return v.file === file;
      });
    })[0] || file
  );
}
export function pageFileOf(sec) {
  return pageFile(sec.getAttribute("data-file"));
}
export function homeKey(w) {
  return whereKey(isLayer(w) ? w : { file: pageFile(w.file) });
}
export function inUse(sec) {
  return slide({ file: pageFileOf(sec) }, sec.getAttribute("lang")) || sec;
}

export function whereOf(sec) {
  var w = { file: sec.getAttribute("data-file") };
  if (sec.getAttribute("data-layer") === "layout") w.layout = sec.getAttribute("data-name");
  return w;
}
export function addr(w) {
  var o = { file: w.file };
  if (w.layout != null) o.layout = w.layout;
  return o;
}
export function whereKey(w) {
  return JSON.stringify([w.file, w.layout == null ? null : w.layout]);
}
export function sameWhere(a, b) {
  return whereKey(a) === whereKey(b);
}
export function isLayer(w) {
  return w.file === DECK_FILE;
}
export function listOf(raw, w, lang) {
  var holder = !isLayer(w)
    ? raw[lang]
    : w.layout == null
      ? raw.master
      : isObj(raw.layouts)
        ? raw.layouts[w.layout]
        : null;
  var list = isObj(holder) ? (isLayer(w) ? holder[lang] : holder.blocks) : null;
  return Array.isArray(list) ? list : null;
}
function slides(which, from) {
  return [].filter.call((from || stage).children, function (n) {
    return n.matches(".slide" + which);
  });
}
export function slide(w, lang) {
  var mine = '[lang="' + lang + '"][data-file]',
    list = slides(mine).concat(slides(mine, bench));
  for (var k = 0; k < list.length; k++) if (sameWhere(whereOf(list[k]), w)) return list[k];
  return null;
}
export function numberOf(w) {
  var list = pageSecs(host.current().lang),
    file = pageFile(w.file);
  for (var k = 0; k < list.length; k++)
    if (w.layout == null && pageFileOf(list[k]) === file) return k + 1;
  return 0;
}
export function findBlock(list, id) {
  for (var k = 0; list && k < list.length; k++) {
    var b = list[k];
    if (!isObj(b)) continue;
    if (b.id === id) return b;
    var inner = Array.isArray(b.group) ? findBlock(b.group, id) : null;
    if (inner) return inner;
  }
  return null;
}
export function textKey(b) {
  if ("tbox" in b) return "tbox";
  if ("preset" in b) return "text";
  return (
    SHAPES.filter(function (k) {
      return k in b;
    })[0] || null
  );
}
export function cellsOf(row) {
  return Array.isArray(row) ? row : isObj(row) && Array.isArray(row.tr) ? row.tr : null;
}
export function nodeOf(r) {
  var sec = slide(r, r.lang);
  if (!sec) return null;
  var b = [].filter.call(sec.querySelectorAll(".b[data-id]"), function (n) {
    return n.getAttribute("data-id") === r.id && !n.closest(MASTER);
  })[0];
  if (!b) return null;
  return r.cell
    ? b.querySelector('.cell[data-cell="' + r.cell.join(",") + '"]')
    : b.querySelector(":scope > .tb");
}
export function pageSecs(lang) {
  return slides(':not(.old):not([data-layer])[lang="' + lang + '"]');
}
export function layersIn(lang) {
  return slides('[data-layer][lang="' + lang + '"]');
}
export function refOf(n) {
  var sec = n.closest(".slide"),
    r = addr(whereOf(sec));
  r.lang = sec.getAttribute("lang");
  r.id = n.getAttribute("data-id");
  return r;
}
export function refKey(r) {
  return JSON.stringify([r.file, r.layout == null ? null : r.layout, r.lang, r.id]);
}
export function nodeAt(r) {
  var sec = slide(r, r.lang);
  return sec
    ? [].filter.call(sec.querySelectorAll(".b[data-id]"), function (n) {
        return n.getAttribute("data-id") === r.id && !n.closest(MASTER);
      })[0] || null
    : null;
}
