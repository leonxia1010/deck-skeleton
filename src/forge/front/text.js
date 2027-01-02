import { copy, el, isObj, norm, same, t, without } from "./dom.js";
import { DECK_FILE, isLayer, nodeAt, nodeOf, refKey, refOf, SHAPES } from "./address.js";
import { kindOf, one, rowOp, whyNot } from "./canvas.js";
import { marks } from "./buttons.ts";
import { refresh } from "./chrome.ts";
import { dressCell } from "./looks.ts";
import { inMenu } from "./menu.ts";
import { modalOpen } from "./modal.ts";
import { say } from "./notice.ts";
import {
  act,
  flush,
  opAt,
  pend,
  preview,
  put,
  record,
  save,
  seatWords,
  showClash,
  sourceOf,
  track,
} from "./doc.js";
import { keepNote, settleNote } from "./page-notes.ts";
import { settleWeb } from "./webs.ts";
import * as host from "./host.ts";
import { LINK } from "../web/link.ts";

var TYPED = ["tbox", "preset"].concat(SHAPES);
var SHIFT = 30,
  SMALL = 2 / 3;
export var cur = null;
function cellContent(v) {
  if (!isObj(v)) return v;
  if ("runs" in v) return { runs: v.runs };
  return "text" in v ? v.text : "";
}
function paras(content) {
  if (content == null) return [{ node: null, group: 0 }];
  if (Array.isArray(content)) {
    var out = [];
    content.forEach(function (c, g) {
      paras(c).forEach(function (p) {
        out.push({ node: p.node, group: g });
      });
    });
    return out.length ? out : [{ node: null, group: 0 }];
  }
  if (isObj(content) && "runs" in content) return [{ node: content, group: 0 }];
  var text = isObj(content) ? (content.text == null ? "" : content.text) : content;
  return String(text)
    .split("\n")
    .map(function () {
      return { node: content, group: 0 };
    });
}
function canon(content) {
  return paras(content).map(function (p, k, all) {
    var node = p.node,
      props = isObj(node) ? without(node, ["text", "runs"]) : {},
      runs;
    if (isObj(node) && Array.isArray(node.runs))
      runs = node.runs.map(function (x) {
        return isObj(x) ? x : { text: String(x) };
      });
    else {
      var lines = String(
        isObj(node) ? (node.text == null ? "" : node.text) : node == null ? "" : node,
      ).split("\n");
      var at = all.slice(0, k).filter(function (q) {
        return q.node === node && q.group === p.group;
      }).length;
      runs = lines[at] ? [{ text: lines[at] }] : [];
    }
    return [props, merged(runs)];
  });
}
function merged(runs) {
  var out = [];
  runs.forEach(function (x) {
    var last = out[out.length - 1];
    if (typeof x.text === "string" && !x.text && !("field" in x)) return;
    if (
      last &&
      typeof last.text === "string" &&
      typeof x.text === "string" &&
      !("field" in last) &&
      !("field" in x) &&
      same(without(last, ["text"]), without(x, ["text"]))
    )
      last.text += x.text;
    else out.push(copy(x));
  });
  return out;
}

export function current() {
  return cur;
}

export var tools = el("div");
tools.id = "ed-bar";

function lineSource() {
  return window.forgeLineSource;
}
function unbreak(unit) {
  [].forEach.call(unit.querySelectorAll(".p"), function (p) {
    var saved = lineSource() && lineSource().get(p);
    if (saved !== undefined) p.innerHTML = saved;
    if (lineSource()) lineSource().delete(p);
    p.style.whiteSpace = "";
  });
}
export function rebreak(roots) {
  roots = [].concat(roots);
  if (!window.forgeBreakLines || !roots.length) return;
  roots.forEach(function (root) {
    [].forEach.call(root.querySelectorAll(".p"), function (p) {
      if (lineSource()) lineSource().delete(p);
    });
  });
  laying(roots[0], function () {
    window.forgeBreakLines.apply(null, roots);
  });
}
function undrawn(node) {
  var plain = node.cloneNode(true),
    drawn = node.querySelectorAll(".p");
  [].forEach.call(plain.querySelectorAll(".p"), function (p, k) {
    var saved = lineSource() && lineSource().get(drawn[k]);
    if (saved !== undefined) p.innerHTML = saved;
    p.style.whiteSpace = "pre";
    p.style.whiteSpace = "";
  });
  return plain;
}
function keyOf(node) {
  return JSON.stringify([
    node.nodeName,
    node.getAttribute("data-id"),
    node.getAttribute("data-master"),
    node.getAttribute("data-layout"),
  ]);
}
function movedOnly(from, to) {
  return (
    from.className === to.className &&
    ["width", "height"].every(function (side) {
      return from.style[side] === to.style[side];
    })
  );
}
function dressAs(node, model) {
  [].slice.call(node.attributes).forEach(function (a) {
    if (!model.hasAttribute(a.name)) node.removeAttribute(a.name);
  });
  [].forEach.call(model.attributes, function (a) {
    if (node.getAttribute(a.name) !== a.value) node.setAttribute(a.name, a.value);
  });
  return node;
}
export function redraw(page, fresh) {
  var was = new Map(),
    at = page.firstElementChild,
    made = [];
  function pass(gone) {
    var node = at;
    at = node.nextElementSibling;
    was.delete(keyOf(node));
    if (gone) node.remove();
  }
  dressAs(page, fresh);
  [].forEach.call(page.children, function (n) {
    was.set(keyOf(n), n);
  });
  [].slice.call(fresh.children).forEach(function (n) {
    var kept = was.get(keyOf(n));
    if (!kept || !movedOnly(kept, n) || !dressAs(undrawn(kept), n).isEqualNode(undrawn(n))) {
      page.insertBefore(n, at);
      made.push(n);
      return;
    }
    while (at !== kept) pass(true);
    dressAs(kept, n);
    pass(false);
  });
  while (at) pass(true);
  rebreak(made);
}
export function laying(node, run) {
  var page = node.closest(".slide");
  page.classList.add("fz-lay");
  run();
  page.classList.remove("fz-lay");
}
export function unitAt(target) {
  var b = target.closest(".b[data-id]");
  if (!b) return null;
  var td = target.closest("td");
  if (td && b.contains(td)) return td.querySelector(".cell[data-cell]");
  if (TYPED.indexOf(b.getAttribute("data-kind")) < 0) return null;
  return b.querySelector(":scope > .tb");
}
export function wordsOf(block) {
  return unitAt(block.querySelector(":scope > .tb") || block);
}
function metaOf(unit) {
  var r = refOf(unit.closest(".b[data-id]")),
    at = unit.getAttribute("data-cell");
  r.key = refKey(r) + "|" + (at || "");
  r.cell = at ? at.split(",").map(Number) : null;
  return r;
}
function weight(n) {
  var w = getComputedStyle(n).fontWeight;
  return w === "bold" || +w >= 600;
}
function underOf(n, unit) {
  for (; n && n !== unit; n = n.parentElement)
    if (n.tagName === "U" || /underline/.test(n.style.textDecorationLine)) return true;
  return false;
}
function unders(unit) {
  var m = {};
  [].forEach.call(unit.querySelectorAll("[data-r]"), function (s) {
    var k = s.getAttribute("data-r");
    if (!(k in m)) m[k] = underOf(s, unit);
  });
  return m;
}
function slant(n) {
  var f = getComputedStyle(n).fontStyle;
  return f === "italic" || f.indexOf("oblique") === 0;
}
function slants(unit) {
  var m = {};
  [].forEach.call(unit.querySelectorAll("[data-r]"), function (s) {
    var k = s.getAttribute("data-r");
    if (!(k in m)) m[k] = slant(s);
  });
  return m;
}
function weights(unit) {
  var m = {};
  [].forEach.call(unit.querySelectorAll("[data-r]"), function (s) {
    var k = s.getAttribute("data-r");
    if (!(k in m)) m[k] = weight(s);
  });
  return m;
}

function begin(unit, r) {
  cur = {
    el: unit,
    r: r,
    get key() {
      return r.key;
    },
    orig: unit.innerHTML,
    undo: [],
    redo: [],
    kind: null,
  };
  unit.contentEditable = "true";
  unit.spellcheck = false;
  unit.classList.add("ed-cur");
  [].forEach.call(unit.querySelectorAll(".bu,[data-field]"), function (n) {
    n.contentEditable = "false";
  });
  document.body.classList.add("ed-on");
  unit.addEventListener("beforeinput", onInput);
  unit.addEventListener("mousedown", caretMoved);
  unit.addEventListener("paste", onPaste);
  unit.addEventListener("drop", noDrop);
  unit.addEventListener("blur", onBlur);
  unit.focus();
  refresh();
}
export function start(unit, x, y) {
  if (cur && cur.el === unit) return;
  commit();
  var m = metaOf(unit);
  if (!m.file) return;
  var r = pend[m.key];
  if (r && r.clash) {
    showClash(r);
    return;
  }
  if (!r) {
    var src = sourceOf(m);
    if (src === undefined) {
      host.toast(
        t(
          "这一块在文件里找不到了，等页面换上新内容再改",
          "This block is no longer in the file. The page updates by itself, then try again",
        ),
        4000,
      );
      return;
    }
    unbreak(unit);
    if (m.cell && !unit.querySelector("[data-r]")) dressCell(unit);
    r = track(
      Object.assign(m, {
        src: src,
        value: src,
        drawn: src,
        html: unit.innerHTML,
        weights: weights(unit),
        unders: unders(unit),
        slants: slants(unit),
      }),
    );
  } else unbreak(unit);
  begin(unit, r);
  var range =
    x == null ? null : document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
  if (range && unit.contains(range.startContainer)) {
    range.collapse(true);
    var s = getSelection();
    s.removeAllRanges();
    s.addRange(range);
  }
}
export function canType(n) {
  return (
    !!n &&
    !whyNot(n) &&
    (!!wordsOf(n) || (TYPED.indexOf(kindOf(n)) >= 0 && sourceOf(refOf(n)) !== undefined))
  );
}
export function typeIn(n) {
  var unit = wordsOf(n);
  if (unit) {
    start(unit);
    getSelection().selectAllChildren(unit);
    return;
  }
  seatWords(n).then(function (box) {
    if (box && one() === box.parentNode) start(box);
  });
}
export function finish() {
  var s = cur;
  if (!s) return;
  cur = null;
  ["beforeinput", "mousedown", "paste", "drop", "blur"].forEach(function (name, k) {
    s.el.removeEventListener(name, [onInput, caretMoved, onPaste, noDrop, onBlur][k]);
  });
  s.el.removeAttribute("contenteditable");
  s.el.removeAttribute("spellcheck");
  s.el.classList.remove("ed-cur");
  [].forEach.call(s.el.querySelectorAll("[contenteditable]"), function (n) {
    n.removeAttribute("contenteditable");
  });
  [].forEach.call(s.el.querySelectorAll(".bu"), function (n) {
    if (n.parentNode.firstChild !== n) n.remove();
  });
  document.body.classList.remove("ed-on");
  tools.classList.remove("open");
  refresh();
  flush();
}
export function textOf(unit) {
  var c = unit.cloneNode(true);
  [].forEach.call(c.querySelectorAll(".bu"), function (n) {
    n.remove();
  });
  return norm(c.textContent);
}
function rebreakSeated(unit) {
  if (unit.closest(".slide")) rebreak(unit);
}
export function commit() {
  settleNote();
  settleWeb();
  var s = cur;
  if (!s) return;
  var r = pend[s.key] || track(s.r),
    value = read(s.el, r),
    empty = !textOf(s.el) && !s.el.querySelector("[data-field]");
  finish();
  if (s.el.hasAttribute("data-seat")) {
    delete pend[r.key];
    if (!empty) {
      s.el.removeAttribute("data-seat");
      Object.assign(r, { src: value, value: value, html: s.el.innerHTML });
      act([opAt(r, "text", { value: value })]);
      return;
    }
    s.el.remove();
    refresh();
    return;
  }
  if (empty && !r.cell) {
    s.el.innerHTML = s.orig;
    rebreakSeated(s.el);
    host.toast(
      t("一段字不能留空，放回原来的字了", "A block can’t be left empty. The text was put back"),
      3000,
    );
    return;
  }
  var html = s.el.innerHTML;
  if (html === s.orig) {
    rebreakSeated(s.el);
    return;
  }
  record({
    key: r.key,
    before: { html: r.html, value: r.value },
    after: { html: html, value: value },
  });
  put(r, { html: html, value: value });
  if (isLayer(r)) preview(DECK_FILE);
}
export function saveHere() {
  var s = cur,
    at = null;
  if (s) {
    s.el.normalize();
    at = snap();
  }
  keepNote(save);
  if (s && !cur && !modalOpen()) carryOn(s, at);
}
function carryOn(s, at) {
  var r = s.r,
    home = nodeAt(r),
    unit = nodeOf(r);
  if (!home || (!unit && r.cell)) return;
  if (!unit) unit = home.appendChild(s.el);
  unbreak(unit);
  begin(unit, pend[r.key] || track(r));
  cur.undo = s.undo;
  cur.redo = s.redo;
  caretTo(at);
}

function bounds(n) {
  return n.nodeType === 1 && n.classList.contains("p");
}
function blocksIn(unit) {
  var list = [];
  (function walk(node) {
    [].forEach.call(node.childNodes, function (c) {
      if (c.nodeType === 1 && bounds(c))
        list.push({ k: +c.getAttribute("data-k") || 0, nodes: [c] });
      else if (c.nodeType === 1 && c.tagName === "DIV" && !c.hasAttribute("data-r")) walk(c);
      else {
        var last = list[list.length - 1];
        if (last && last.loose) last.nodes.push(c);
        else list.push({ loose: true, k: last ? last.k : 0, nodes: [c] });
      }
    });
  })(unit);
  return list;
}
function pieces(nodes, unit) {
  var out = [];
  function walk(n) {
    if (n.nodeType === 3) {
      var text = n.data.replace(/​/g, "");
      if (text) out.push(piece(n.parentElement, text, unit));
      return;
    }
    if (n.nodeType !== 1 || n.classList.contains("bu")) return;
    if (n.hasAttribute("data-field")) {
      out.push({ field: true, src: n.getAttribute("data-r") });
      return;
    }
    if (n.tagName === "BR") {
      out.push({ br: true });
      return;
    }
    [].forEach.call(n.childNodes, walk);
  }
  nodes.forEach(walk);
  if (out.length && out[out.length - 1].br) out.pop();
  return out;
}
function inside(n, unit, sel) {
  var hit = n.closest(sel);
  return hit && unit.contains(hit) ? hit : null;
}
function piece(parent, text, unit) {
  var r = inside(parent, unit, "[data-r]"),
    s = inside(parent, unit, "sup"),
    a = inside(parent, unit, "a[href]"),
    c = inside(parent, unit, "[data-c]");
  return {
    text: text,
    src: r ? r.getAttribute("data-r") : null,
    bold: weight(parent),
    italic: slant(parent),
    under: underOf(parent, unit),
    sup: s ? +s.getAttribute("data-b") || SHIFT : 0,
    href: a ? a.getAttribute("href") : null,
    colour: c ? c.getAttribute("data-c") : undefined,
  };
}
function stTokens(st) {
  return typeof st === "string"
    ? st
        .split(",")
        .map(function (x) {
          return x.trim();
        })
        .filter(Boolean)
    : [];
}
function sets(run, name) {
  return (
    isObj(run) &&
    (stTokens(run.st).some(function (x) {
      var low = x.toLowerCase();
      return low === name || low === "-" + name || low.charAt(0) === "@";
    }) ||
      (name === "bold" && "weight" in run))
  );
}
function plainLook(node, k, j, name, seen) {
  var runs = isObj(node) && Array.isArray(node.runs) ? node.runs : [];
  for (var i = 0; i < runs.length; i++) {
    var r = runs[i];
    if (i !== j && k + ":" + i in seen && !sets(r, name) && !(isObj(r) && (r.href || r.field)))
      return seen[k + ":" + i];
  }
}
function flag(tokens, name, now, base, plain) {
  if (now === base) return tokens;
  var had = tokens.some(function (x) {
    return x.toLowerCase() === (now ? "-" : "") + name;
  });
  tokens = tokens.filter(function (x) {
    var low = x.toLowerCase();
    return low !== name && low !== "-" + name;
  });
  if (!had || plain !== now) tokens.push((now ? "" : "-") + name);
  return tokens;
}
function runOf(p, list, weights, unders, slants) {
  var at = (p.src || "").split(":"),
    k = +at[0],
    j = at.length > 1 ? +at[1] : -1;
  var node = p.src && list[k] ? list[k].node : null,
    src = j >= 0 && isObj(node) && Array.isArray(node.runs) ? node.runs[j] : null;
  if (p.field) return copy(src) || { field: "page" };
  var run = isObj(src) ? without(src, ["text"]) : {},
    tokens = stTokens(run.st);
  function set(name, now, seen) {
    var mine =
      tokens.some(function (x) {
        return x.charAt(0) === "@";
      }) ||
      (name === "bold" && "weight" in run);
    tokens = flag(
      tokens,
      name,
      now,
      p.src && p.src in seen ? seen[p.src] : now,
      mine ? undefined : plainLook(node, k, j, name, seen),
    );
  }
  set("bold", p.bold, weights);
  set("italic", p.italic, slants);
  if (!p.href) set("underline", p.under, unders);
  if (p.colour !== undefined) {
    tokens = tokens.filter(function (x) {
      return x.charAt(0) !== "#";
    });
    delete run.color;
    if (p.colour) tokens.push("#" + p.colour);
  }
  if (tokens.length) run.st = tokens.join(", ");
  else delete run.st;
  if (p.href) run.href = p.href;
  else if (LINK.test(run.href)) delete run.href;
  if (p.sup) run.baseline = p.sup;
  else delete run.baseline;
  run.text = p.text;
  return run;
}
function read(unit, r) {
  var list = paras(r.cell ? cellContent(r.drawn) : r.drawn);
  var items = blocksIn(unit)
    .map(function (b) {
      var ps = pieces(b.nodes, unit);
      if (b.loose && !ps.length) return null;
      var runs = [];
      ps.forEach(function (p) {
        if (p.br) {
          var last = runs[runs.length - 1];
          if (last && typeof last.text === "string" && !("field" in last)) last.text += "\n";
          else runs.push({ text: "\n" });
          return;
        }
        runs.push(runOf(p, list, r.weights, r.unders, r.slants));
      });
      runs = merged(runs);
      var src = list[b.k] || list[0],
        para = isObj(src.node) ? without(src.node, ["text", "runs"]) : {};
      var plain =
        runs.length === 1 && Object.keys(runs[0]).length === 1 && runs[0].text.indexOf("\n") < 0;
      if (!runs.length) para.text = "";
      else if (plain) para.text = runs[0].text;
      else para.runs = runs;
      return { para: para, group: src.group };
    })
    .filter(Boolean);
  var value = r.cell ? cellValue(items, r.drawn) : textValue(items, r.drawn);
  return same(
    canon(r.cell ? cellContent(value) : value),
    canon(r.cell ? cellContent(r.src) : r.src),
  ) &&
    (!r.cell ||
      same(
        without(isObj(value) ? value : {}, ["text", "runs"]),
        without(isObj(r.src) ? r.src : {}, ["text", "runs"]),
      ))
    ? r.src
    : value;
}
function onlyText(p) {
  return Object.keys(p).length === 1 && "text" in p;
}
function textValue(items, source) {
  var out = [];
  items.forEach(function (it) {
    var last = out[out.length - 1];
    var lines =
      !Array.isArray(source) ||
      /\n/.test(
        isObj(source[it.group]) ? String(source[it.group].text || "") : String(source[it.group]),
      );
    if (
      lines &&
      last &&
      last.group === it.group &&
      "text" in last.para &&
      "text" in it.para &&
      same(without(last.para, ["text"]), without(it.para, ["text"]))
    )
      last.para.text += "\n" + it.para.text;
    else out.push({ para: it.para, group: it.group });
  });
  var list = out.map(function (x) {
    return x.para;
  });
  if (list.length === 1 && !Array.isArray(source))
    return typeof source === "string" && onlyText(list[0]) ? list[0].text : list[0];
  return list;
}
function cellValue(items, source) {
  var runs = [];
  items.forEach(function (it, k) {
    if (k) runs.push({ text: "\n" });
    if ("text" in it.para) runs.push({ text: it.para.text });
    else runs = runs.concat(it.para.runs);
  });
  runs = merged(runs);
  var props = isObj(source) ? without(source, ["text", "runs"]) : {};
  if (
    runs.every(function (x) {
      return Object.keys(x).length === 1 && typeof x.text === "string";
    })
  ) {
    var text = runs
      .map(function (x) {
        return x.text;
      })
      .join("");
    if (!isObj(source)) return text;
    props.text = text;
    return props;
  }
  props.runs = runs;
  return props;
}

function selRange() {
  var s = getSelection();
  return s.rangeCount && cur && cur.el.contains(s.getRangeAt(0).commonAncestorContainer)
    ? s.getRangeAt(0)
    : null;
}
function paraOf(n) {
  var p = n && (n.nodeType === 1 ? n : n.parentElement);
  p = p && p.closest(".p");
  return p && cur.el.contains(p) ? p : null;
}
function hasText(p) {
  var c = p.cloneNode(true);
  [].forEach.call(c.querySelectorAll(".bu"), function (n) {
    n.remove();
  });
  return !!c.textContent.replace(/​/g, "") || !!c.querySelector("[data-field]");
}
function placeholder(p) {
  if (!hasText(p) && !p.querySelector("br")) p.appendChild(document.createElement("br"));
}
function caretAtStart(p) {
  var r = document.createRange(),
    w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT),
    n;
  while ((n = w.nextNode())) if (!n.parentElement.closest(".bu")) break;
  if (n) r.setStart(n, 0);
  else {
    var bu = p.querySelector(":scope > .bu");
    if (bu) r.setStartAfter(bu);
    else r.setStart(p, 0);
  }
  r.collapse(true);
  var s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
}
function breakHere() {
  var r = selRange();
  if (!r) return;
  r.deleteContents();
  var p = paraOf(r.startContainer);
  if (!p || cur.el.hasAttribute("data-cell")) {
    document.execCommand("insertLineBreak");
    return;
  }
  var tail = document.createRange();
  tail.setStart(r.startContainer, r.startOffset);
  tail.setEnd(p, p.childNodes.length);
  var frag = tail.extractContents(),
    np = p.cloneNode(false),
    bu = p.querySelector(":scope > .bu");
  [].forEach.call(frag.querySelectorAll(".bu"), function (n) {
    n.remove();
  });
  if (bu) np.appendChild(bu.cloneNode(true));
  np.appendChild(frag);
  p.parentNode.insertBefore(np, p.nextSibling);
  [p, np].forEach(placeholder);
  caretAtStart(np);
}
function atEdge(p, r, end) {
  var g = document.createRange();
  g.selectNodeContents(p);
  if (end) g.setStart(r.endContainer, r.endOffset);
  else g.setEnd(r.startContainer, r.startOffset);
  var c = g.cloneContents();
  [].forEach.call(c.querySelectorAll(".bu"), function (n) {
    n.remove();
  });
  return !c.textContent.replace(/​/g, "") && !c.querySelector("[data-field]");
}
function sibling(p, dir) {
  for (
    var n = dir < 0 ? p.previousElementSibling : p.nextElementSibling;
    n;
    n = dir < 0 ? n.previousElementSibling : n.nextElementSibling
  )
    if (n.classList.contains("p")) return n;
  return null;
}
function join(a, b) {
  if (!hasText(a))
    [].forEach.call(a.querySelectorAll("br"), function (n) {
      n.remove();
    });
  if (!hasText(b))
    [].forEach.call(b.querySelectorAll("br"), function (n) {
      n.remove();
    });
  var last = a.lastChild;
  [].slice.call(b.childNodes).forEach(function (n) {
    if (!(n.nodeType === 1 && n.classList.contains("bu"))) a.appendChild(n);
  });
  b.remove();
  placeholder(a);
  if (!last) {
    caretAtStart(a);
    return;
  }
  var r = document.createRange();
  r.setStartAfter(last);
  r.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
}

function spot(node, off) {
  var path = [];
  for (var n = node; n && n !== cur.el; n = n.parentNode)
    path.unshift([].indexOf.call(n.parentNode.childNodes, n));
  return n ? { path: path, off: off } : null;
}
function place(at) {
  var n = cur.el;
  at.path.forEach(function (k) {
    n = n && n.childNodes[k];
  });
  return n ? [n, Math.min(at.off, n.nodeType === 3 ? n.data.length : n.childNodes.length)] : null;
}
function snap() {
  var r = selRange();
  return {
    html: cur.el.innerHTML,
    from: r && spot(r.startContainer, r.startOffset),
    to: r && spot(r.endContainer, r.endOffset),
  };
}
function lay(state) {
  cur.el.innerHTML = state.html;
  caretTo(state);
}
function caretTo(state) {
  var a = state.from && place(state.from),
    b = state.to && place(state.to);
  if (!a || !b) return;
  var r = document.createRange();
  r.setStart(a[0], a[1]);
  r.setEnd(b[0], b[1]);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
}
function undoable(run) {
  if (!cur) {
    run();
    return;
  }
  var before = snap(),
    at = cur;
  at.kind = "busy";
  run();
  at.kind = null;
  if (at.el.innerHTML === before.html) return;
  at.undo.push(before);
  at.redo = [];
}
export function step(back) {
  var from = back ? cur.undo : cur.redo,
    x = from.pop();
  if (!x) return;
  (back ? cur.redo : cur.undo).push(snap());
  cur.kind = null;
  lay(x);
  marks();
  refresh();
}
function onInput(e) {
  if (e.inputType === "historyUndo" || e.inputType === "historyRedo") {
    e.preventDefault();
    step(e.inputType === "historyUndo");
    return;
  }
  var kind = /^delete/.test(e.inputType) ? "delete" : "insert";
  if (cur.kind === kind || cur.kind === "busy") return;
  cur.undo.push(snap());
  cur.redo = [];
  cur.kind = kind;
}
function edgeOf(back) {
  var r = selRange(),
    p = r && r.collapsed ? paraOf(r.startContainer) : null,
    other = p && sibling(p, back ? -1 : 1);
  return p && other && atEdge(p, r, !back) ? [p, other] : null;
}
export function canMerge(back) {
  return !!edgeOf(back);
}
export function mergeParas(back) {
  var at = edgeOf(back);
  if (at)
    undoable(function () {
      if (back) join(at[1], at[0]);
      else join(at[0], at[1]);
    });
}
export function splitPara() {
  undoable(breakHere);
}
export function breakLine() {
  undoable(function () {
    document.execCommand("insertLineBreak");
  });
}
export function caretMoved() {
  cur.kind = null;
}
function onPaste(e) {
  e.preventDefault();
  var text = (e.clipboardData || window.clipboardData)
    .getData("text/plain")
    .replace(/\r\n?/g, "\n");
  undoable(function () {
    text.split("\n").forEach(function (line, k) {
      if (k) document.execCommand("insertLineBreak");
      if (line) document.execCommand("insertText", false, line);
    });
  });
}
function noDrop(e) {
  e.preventDefault();
}
function onBlur() {
  setTimeout(function () {
    if (
      !cur ||
      inMenu(document.activeElement) ||
      tools.contains(document.activeElement) ||
      document.activeElement === cur.el
    )
      return;
    commit();
  }, 0);
}

function wholeUnit() {
  var b = cur ? null : one(),
    unit = b && !whyNot(b) ? wordsOf(b) : null;
  return unit && textOf(unit) ? unit : null;
}
export function holdsWords() {
  return !!cur || !!wholeUnit();
}
function openWhole() {
  var unit = wholeUnit();
  if (unit) start(unit);
  if (cur) getSelection().selectAllChildren(unit);
  return !!cur;
}
function closeWhole() {
  commit();
  getSelection().removeAllRanges();
}
function onWords(run) {
  if (cur) {
    if (selRange()) undoable(run);
    return;
  }
  if (!openWhole()) return;
  undoable(run);
  closeWhole();
}
function reach() {
  var unit = wholeUnit();
  if (!unit) return selRange();
  var r = document.createRange();
  r.selectNodeContents(unit);
  return r;
}
export function bold() {
  onWords(function () {
    document.execCommand("bold");
  });
}
export function italic() {
  onWords(function () {
    document.execCommand("italic");
  });
}
export function underline() {
  if (!isLink())
    onWords(function () {
      document.execCommand("underline");
    });
}
function all(test, command) {
  var r = reach();
  if (!r) return false;
  if (r.collapsed)
    return command
      ? document.queryCommandState(command)
      : test(r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement);
  var texts = textsIn(r).filter(function (n) {
    return (
      !(n === r.startContainer && r.startOffset >= n.data.length) &&
      !(n === r.endContainer && r.endOffset === 0)
    );
  });
  return (
    texts.length > 0 &&
    texts.every(function (n) {
      return test(n.parentElement);
    })
  );
}
export function isBold() {
  return all(weight, "bold");
}
export function isItalic() {
  return all(slant, "italic");
}
export function isUnder() {
  return all(function (n) {
    return underOf(n, cur ? cur.el : n.closest(".tb"));
  }, "underline");
}
export function isSupNow() {
  return all(function (n) {
    return !!n.closest("sup");
  });
}
export function isLink() {
  return all(function (n) {
    return !!n.closest("a[href]");
  });
}
export function colourNow() {
  var r = reach(),
    first = r && !r.collapsed && textsIn(r)[0],
    n = first || (r && r.startContainer) || (cur && cur.el);
  return n ? getComputedStyle(n.nodeType === 1 ? n : n.parentElement).color : "";
}
function textsIn(r) {
  var out = [],
    w = document.createTreeWalker(
      r.commonAncestorContainer.nodeType === 3
        ? r.commonAncestorContainer.parentNode
        : r.commonAncestorContainer,
      NodeFilter.SHOW_TEXT,
    ),
    n;
  while ((n = w.nextNode()))
    if (r.intersectsNode(n) && n.data.replace(/​/g, "") && !n.parentElement.closest(".bu"))
      out.push(n);
  return out;
}
function unwrap(s) {
  while (s.firstChild) s.parentNode.insertBefore(s.firstChild, s);
  s.remove();
}
function lift(r, match) {
  var n = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement,
    top = null;
  for (; n && n !== cur.el; n = n.parentElement) if (match(n)) top = n;
  if (!top) return;
  var tail = document.createRange();
  tail.setStart(r.startContainer, r.startOffset);
  tail.setEnd(top, top.childNodes.length);
  var right = top.cloneNode(false);
  right.appendChild(tail.extractContents());
  top.parentNode.insertBefore(right, top.nextSibling);
  r.setStartAfter(top);
  r.collapse(true);
  if (!right.textContent) right.remove();
  if (!top.textContent) {
    r.setStartBefore(top);
    r.collapse(true);
    top.remove();
  }
}
function isSup(n) {
  return n.tagName === "SUP";
}
function sized(root, smaller) {
  [].forEach.call(root.querySelectorAll ? root.querySelectorAll("[style]") : [], function (n) {
    if (!n.style.fontSize || n.tagName === "SUP") return;
    if (smaller) {
      n.setAttribute("data-fs", n.style.fontSize);
      n.style.fontSize = parseFloat(n.style.fontSize) * SMALL + "px";
    } else if (n.hasAttribute("data-fs")) {
      n.style.fontSize = n.getAttribute("data-fs");
      n.removeAttribute("data-fs");
    }
  });
}
function wrapIn(r, wrapper, match, change) {
  var frag = r.extractContents();
  [].slice
    .call(frag.querySelectorAll("*"))
    .filter(match)
    .forEach(function (n) {
      if (change) change(n, false);
      unwrap(n);
    });
  lift(r, match);
  if (wrapper) {
    if (change) change(frag, true);
    wrapper.appendChild(frag);
    r.insertNode(wrapper);
    getSelection().selectAllChildren(wrapper);
    return;
  }
  if (change) change(frag, false);
  var first = frag.firstChild,
    last = frag.lastChild;
  r.insertNode(frag);
  if (first) {
    var s = document.createRange();
    s.setStartBefore(first);
    s.setEndAfter(last);
    getSelection().removeAllRanges();
    getSelection().addRange(s);
  }
}
function perParagraph(r) {
  if (paraOf(r.commonAncestorContainer)) return [r];
  var ps = [].filter.call(cur.el.querySelectorAll(".p"), function (p) {
    return r.intersectsNode(p) && hasText(p);
  });
  return ps.length
    ? ps
        .map(function (p) {
          var q = document.createRange(),
            bu = p.querySelector(":scope > .bu");
          q.selectNodeContents(p);
          if (bu) q.setStartAfter(bu);
          if (p.contains(r.startContainer)) q.setStart(r.startContainer, r.startOffset);
          if (p.contains(r.endContainer)) q.setEnd(r.endContainer, r.endOffset);
          return q;
        })
        .filter(function (q) {
          return !q.collapsed;
        })
    : [r];
}
function wrapEach(r, wrapper, match, change) {
  var done = perParagraph(r).map(function (q) {
      wrapIn(q, wrapper && wrapper.cloneNode(false), match, change);
      return getSelection().getRangeAt(0);
    }),
    over = document.createRange();
  if (done.length < 2) return;
  over.setStart(done[0].startContainer, done[0].startOffset);
  over.setEnd(done[done.length - 1].endContainer, done[done.length - 1].endOffset);
  getSelection().removeAllRanges();
  getSelection().addRange(over);
}
export function sup() {
  var r = selRange();
  if (!r || r.collapsed) {
    host.toast(t("先选中要做上标的字", "Select the text first"), 2000);
    return;
  }
  var texts = textsIn(r),
    on =
      texts.length &&
      texts.every(function (n) {
        return !!inside(n.parentElement, cur.el, "sup");
      });
  var change = function (root, small) {
    sized(root, small);
  };
  if (on) {
    undoable(function () {
      wrapEach(r, null, isSup, change);
    });
    return;
  }
  var size = parseFloat(
    getComputedStyle(
      r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement,
    ).fontSize,
  );
  var s = el("sup");
  s.setAttribute("data-b", String(SHIFT));
  s.setAttribute(
    "style",
    "vertical-align:" + (size * SHIFT) / 100 + "px;font-size:inherit;line-height:0",
  );
  undoable(function () {
    wrapEach(r, s, isSup, change);
  });
}
function isColour(n) {
  return n.hasAttribute("data-c");
}
export function colour(name) {
  var r = reach();
  if (!r || r.collapsed) {
    host.toast(t("先选中要上色的字", "Select the text to colour first"), 2000);
    return;
  }
  var span = el("span");
  span.setAttribute("data-c", name);
  span.setAttribute("style", "color:var(--" + (name || "tx1") + ")");
  onWords(function () {
    wrapEach(selRange(), span, isColour);
  });
}

var linkInput = el("input"),
  savedRange = null,
  linkWhole = false;
tools.appendChild(linkInput);
function restoreSel() {
  cur.el.focus();
  if (savedRange) {
    var s = getSelection();
    s.removeAllRanges();
    s.addRange(savedRange);
  }
}
function near(node, rect, below) {
  node.style.left = Math.max(8, Math.min(rect.left, innerWidth - node.offsetWidth - 8)) + "px";
  var top = below ? rect.bottom + 8 : rect.top - node.offsetHeight - 8;
  if (top < 8) top = rect.bottom + 8;
  node.style.top = Math.max(8, Math.min(top, innerHeight - node.offsetHeight - 8)) + "px";
}
export function askLink(at) {
  var beside = at && at.getBoundingClientRect();
  linkWhole = !cur;
  if (linkWhole && !openWhole()) return;
  savedRange = selRange();
  if (!savedRange || savedRange.collapsed) {
    host.toast(t("先选中要加链接的字", "Select the text to link first"), 2000);
    return;
  }
  var first = textsIn(savedRange)[0],
    a = first && first.parentElement.closest("a");
  linkInput.placeholder = t(
    "链接地址，回车确认；留空是去掉链接",
    "Link address, Enter to confirm; empty removes the link",
  );
  linkInput.value = a && cur.el.contains(a) ? a.getAttribute("href") : "https://";
  tools.classList.add("open");
  near(tools, beside || cur.el.getBoundingClientRect(), !!beside);
  linkInput.focus();
}
linkInput.onkeydown = function (e) {
  e.stopPropagation();
  if (e.key !== "Enter" && e.key !== "Escape") return;
  e.preventDefault();
  var url = linkInput.value.trim();
  tools.classList.remove("open");
  restoreSel();
  if (e.key === "Enter") {
    if (!url || url === "https://")
      undoable(function () {
        document.execCommand("unlink");
      });
    else if (LINK.test(url))
      undoable(function () {
        document.execCommand("createLink", false, url);
      });
    else
      host.toast(
        t(
          "链接要以 https://、http://、mailto:、tel: 或 # 开头",
          "A link must start with https://, http://, mailto:, tel: or #",
        ),
        3000,
      );
  }
  if (linkWhole) closeWhole();
};
linkInput.onblur = function () {
  if (cur && tools.classList.contains("open")) {
    tools.classList.remove("open");
    restoreSel();
    if (linkWhole) closeWhole();
  }
};
export function plainOf(v) {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(plainOf).join("\n");
  if (!isObj(v)) return "";
  if (Array.isArray(v.runs))
    return v.runs
      .map(function (x) {
        return typeof x === "string" ? x : isObj(x) && typeof x.text === "string" ? x.text : "";
      })
      .join("");
  return typeof v.text === "string" ? v.text : "";
}
export function typingPara() {
  var r = selRange();
  return r && !cur.el.hasAttribute("data-cell") ? paraOf(r.startContainer) : null;
}
export function addLine() {
  var p = typingPara();
  if (!p) return;
  var r = document.createRange();
  r.selectNodeContents(p);
  r.collapse(false);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
  undoable(breakHere);
}
export function dropLine() {
  var p = typingPara(),
    other = p && (sibling(p, -1) || sibling(p, 1));
  if (!other) {
    say("只剩一段了。要删整块，选中它按 Delete");
    return;
  }
  undoable(function () {
    p.remove();
    caretAtStart(other);
  });
}
export function typingCell() {
  return cur && cur.el.hasAttribute("data-cell") ? cur.el : null;
}
export function cellRow(op) {
  var c = typingCell();
  if (!c) return;
  var n = c.closest(".b[data-id]"),
    r = +c.getAttribute("data-cell").split(",")[0];
  commit();
  rowOp(n, op, op === "row-add" ? r + 1 : r);
}
