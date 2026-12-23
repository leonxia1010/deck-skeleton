(function () {
  'use strict';
  var D = window.DECK, stage = document.getElementById('stage');
  if (window.name === 'deck-pv:' + D.id) return;
  var NAME = 'deck-editor-name', TAB = 'deck-forge-tab:' + location.pathname, MV = 'deck-forge-master:' + location.pathname, MASTER = '[data-master]', DECK_FILE = 'deck.forge';
  var SHAPES = ['rect', 'circle', 'ellipse', 'trapezoid', 'chevron', 'home_plate', 'arrow', 'arc', 'barc', 'pie'];
  var TYPED = ['tbox', 'preset'].concat(SHAPES);
  var COLOURS = ['tx1', 'tx2', 'bg1', 'bg2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
  var SHIFT = 30, SMALL = 2 / 3;
  var served = false, local = false, sending = false, cur = null, revs = {}, raws = {};
  var pend = {}, past = [], future = [], showing = null, ops = [], work = {}, masterOn = false, cameFrom = null, mvNotes = false, naming = null, aim = null, renumbered = false;
  var disk = [], taken = [], stash = {}, laid = '', picks = [], pickFrom = null, landing = null;
  D.applied = D.applied || {};

  function zh() { return /^zh/.test(document.documentElement.lang); }
  function t(a, b) { return zh() ? a : b; }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function norm(s) { return s.replace(/​/g, '').replace(/[ \t\n\r\f]+/g, ' ').replace(/^ | $/g, ''); }
  function who() { try { return (localStorage.getItem(NAME) || '').trim(); } catch (e) { return ''; } }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function copy(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  function without(o, keys) { var out = {}; Object.keys(o).forEach(function (k) { if (keys.indexOf(k) < 0) out[k] = o[k]; }); return out; }
  function keep(b) { b.onmousedown = function (e) { e.preventDefault(); }; return b; }
  function post(path, body) {
    return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { code: r.status, body: j }; }); });
  }
  function get(path) { return fetch(path).then(function (r) { return r.json().then(function (j) { return { code: r.status, body: j }; }); }); }

  function whereOf(sec) {
    var w = { file: sec.getAttribute('data-file') };
    if (sec.getAttribute('data-layer') === 'layout') w.layout = sec.getAttribute('data-name');
    return w;
  }
  function addr(w) { var o = { file: w.file }; if (w.layout != null) o.layout = w.layout; return o; }
  function whereKey(w) { return JSON.stringify([w.file, w.layout == null ? null : w.layout]); }
  function sameWhere(a, b) { return whereKey(a) === whereKey(b); }
  function isLayer(w) { return w.file === DECK_FILE; }
  function listOf(raw, w, lang) {
    var holder = !isLayer(w) ? raw[lang] : w.layout == null ? raw.master : isObj(raw.layouts) ? raw.layouts[w.layout] : null;
    var list = isObj(holder) ? (isLayer(w) ? holder[lang] : holder.blocks) : null;
    return Array.isArray(list) ? list : null;
  }
  function blockOf(r) { var raw = work[r.file] || raws[r.file]; return raw ? findBlock(listOf(raw, r, r.lang), r.id) : null; }
  function slide(w, lang) {
    var list = stage.querySelectorAll('.slide[lang="' + lang + '"][data-file]');
    for (var k = 0; k < list.length; k++) if (sameWhere(whereOf(list[k]), w)) return list[k];
    return null;
  }
  function numberOf(w) {
    var list = stage.querySelectorAll('.slide:not(.old):not([data-layer])[lang="' + D.current().lang + '"]');
    for (var k = 0; k < list.length; k++) if (sameWhere(whereOf(list[k]), w)) return k + 1;
    return 0;
  }
  function showAt(w, lang) {
    if (isLayer(w) !== masterOn) { if (masterOn) leaveMaster(w, lang); else enterMaster(w, lang); return; }
    var list = D.list(lang), c = D.current();
    for (var k = 0; k < list.length; k++) if (sameWhere(whereOf(list[k]), w) && (k !== c.index || lang !== c.lang)) D.show(k, lang);
  }
  function findBlock(list, id) {
    for (var k = 0; list && k < list.length; k++) {
      var b = list[k];
      if (!isObj(b)) continue;
      if (b.id === id) return b;
      var inner = Array.isArray(b.group) ? findBlock(b.group, id) : null;
      if (inner) return inner;
    }
    return null;
  }
  function textKey(b) {
    if ('tbox' in b) return 'tbox';
    if ('preset' in b) return 'text';
    return SHAPES.filter(function (k) { return k in b; })[0] || null;
  }
  function cellsOf(row) { return Array.isArray(row) ? row : isObj(row) && Array.isArray(row.tr) ? row.tr : null; }
  function sourceOf(r) {
    var b = blockOf(r);
    if (!b) return undefined;
    if (!r.cell) return textKey(b) ? b[textKey(b)] : undefined;
    var cells = Array.isArray(b.table) ? cellsOf(b.table[r.cell[0]]) : null;
    return cells ? cells[r.cell[1]] : undefined;
  }
  function setSource(r, value) {
    var raw = raws[r.file], b = raw ? findBlock(listOf(raw, r, r.lang), r.id) : null;
    if (!b) return;
    if (!r.cell) { b[textKey(b)] = copy(value); return; }
    cellsOf(b.table[r.cell[0]])[r.cell[1]] = copy(value);
  }
  function cellContent(v) {
    if (!isObj(v)) return v;
    if ('runs' in v) return { runs: v.runs };
    return 'text' in v ? v.text : '';
  }
  function paras(content) {
    if (content == null) return [{ node: null, group: 0 }];
    if (Array.isArray(content)) {
      var out = [];
      content.forEach(function (c, g) { paras(c).forEach(function (p) { out.push({ node: p.node, group: g }); }); });
      return out.length ? out : [{ node: null, group: 0 }];
    }
    if (isObj(content) && 'runs' in content) return [{ node: content, group: 0 }];
    var text = isObj(content) ? (content.text == null ? '' : content.text) : content;
    return String(text).split('\n').map(function () { return { node: content, group: 0 }; });
  }
  function canon(content) {
    return paras(content).map(function (p, k, all) {
      var node = p.node, props = isObj(node) ? without(node, ['text', 'runs']) : {}, runs;
      if (isObj(node) && Array.isArray(node.runs)) runs = node.runs.map(function (x) { return isObj(x) ? x : { text: String(x) }; });
      else {
        var lines = String(isObj(node) ? (node.text == null ? '' : node.text) : node == null ? '' : node).split('\n');
        var at = all.slice(0, k).filter(function (q) { return q.node === node && q.group === p.group; }).length;
        runs = lines[at] ? [{ text: lines[at] }] : [];
      }
      return [props, merged(runs)];
    });
  }
  function merged(runs) {
    var out = [];
    runs.forEach(function (x) {
      var last = out[out.length - 1];
      if (typeof x.text === 'string' && !x.text && !('field' in x)) return;
      if (last && typeof last.text === 'string' && typeof x.text === 'string' && !('field' in last) && !('field' in x) && same(without(last, ['text']), without(x, ['text']))) last.text += x.text;
      else out.push(copy(x));
    });
    return out;
  }

  function current() { return cur; }
  D.busy = function () { return !!cur || sending; };

  var tools = el('div'), box = el('div'), warnEl = el('div'), menu = el('div');
  tools.id = 'ed-bar';
  box.id = 'ed-box';
  warnEl.id = 'ed-warn';
  menu.id = 'sh-menu';
  [tools, box, warnEl, menu].forEach(function (n) { document.body.appendChild(n); });
  function near(node, rect, below) {
    node.style.left = Math.max(8, Math.min(rect.left, innerWidth - node.offsetWidth - 8)) + 'px';
    var top = below ? rect.bottom + 8 : rect.top - node.offsetHeight - 8;
    if (top < 8) top = rect.bottom + 8;
    node.style.top = Math.max(8, Math.min(top, innerHeight - node.offsetHeight - 8)) + 'px';
  }
  function closeBox() { box.classList.remove('open'); box.innerHTML = ''; }
  function openBox(rect, lines, buttons) {
    box.innerHTML = '';
    lines.forEach(function (l) { box.appendChild(el('p', l[1] || '', l[0])); });
    var row = el('div', 'ed-row');
    buttons.forEach(function (b) {
      var btn = el('button', b[2] ? 'ed-main' : '', b[0]);
      btn.onclick = b[1];
      row.appendChild(btn);
    });
    box.appendChild(row);
    box.classList.add('open');
    near(box, rect, true);
  }
  function openMenu(x, y, items) {
    menu.innerHTML = '';
    items.forEach(function (it) {
      var b = keep(el('button'));
      if (it[2] !== undefined) { var dot = el('i', 'sh-dot'); if (it[2]) dot.style.background = it[2]; b.appendChild(dot); }
      b.appendChild(document.createTextNode(it[0]));
      if (typeof it[1] === 'string') b.setAttribute('disabled', '');
      else b.onclick = function () { if (it[1](b) !== true) menu.classList.remove('open'); };
      menu.appendChild(b);
    });
    menu.classList.add('open');
    menu.style.left = Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px';
  }
  function under(btn, items) { var r = btn.getBoundingClientRect(); openMenu(r.left, r.bottom + 4, items); }
  function twice(label, again, run) {
    return [label, function (b) {
      if (b.armed) { run(); return; }
      b.armed = true;
      b.lastChild.data = again;
      return true;
    }];
  }
  document.addEventListener('mousedown', function (e) {
    if (box.classList.contains('open') && !box.contains(e.target) && !showing) closeBox();
    if (!warnEl.contains(e.target)) warnEl.classList.remove('open');
    if (!menu.contains(e.target)) menu.classList.remove('open');
  });

  function lineSource() { return window.forgeLineSource; }
  function unbreak(unit) {
    [].forEach.call(unit.querySelectorAll('.p'), function (p) {
      var saved = lineSource() && lineSource().get(p);
      if (saved !== undefined) p.innerHTML = saved;
      if (lineSource()) lineSource().delete(p);
      p.style.whiteSpace = '';
    });
  }
  function rebreak(root) {
    if (!window.forgeBreakLines) return;
    [].forEach.call(root.querySelectorAll('.p'), function (p) { if (lineSource()) lineSource().delete(p); });
    stage.classList.add('fz-lay');
    window.forgeBreakLines(root);
    stage.classList.remove('fz-lay');
  }

  function masterWhy(target) {
    var m = target.closest(MASTER), name = m && m.getAttribute('data-layout');
    if (!m) return '';
    if (masterOn) return t('这是母版里的，在左边点「母版」改', 'This is on the master. Pick Master on the left to edit it');
    return name ? t('这是版式「' + name + '」里的，按 M 到母版视图里改', 'This is on the layout “' + name + '”. Press M to edit it in Master view') : t('这是母版里的，按 M 到母版视图里改', 'This is on the master. Press M to edit it in Master view');
  }
  function whyNot(target) {
    var b = target.closest('.b[data-id]');
    if (!b) return '';
    if (target.closest(MASTER)) return masterWhy(target);
    if (b.closest('[data-kind="keep"]')) return KEEP_WHY;
    if (b.closest('[data-kind="chart"]')) return t('图表里的字在页面上改不了，写成一条意见让 AI 改', 'Text in a chart can’t be edited here. Leave a comment for the AI');
    return '';
  }
  function unitAt(target) {
    var b = target.closest('.b[data-id]');
    if (!b) return null;
    var td = target.closest('td');
    if (td && b.contains(td)) return td.querySelector('.cell[data-cell]');
    if (TYPED.indexOf(b.getAttribute('data-kind')) < 0) return null;
    return b.querySelector(':scope > .tb');
  }
  function metaOf(unit) {
    var r = refOf(unit.closest('.b[data-id]')), at = unit.getAttribute('data-cell');
    r.key = refKey(r) + '|' + (at || '');
    r.cell = at ? at.split(',').map(Number) : null;
    return r;
  }
  function nodeOf(r) {
    var sec = slide(r, r.lang);
    if (!sec) return null;
    var b = [].filter.call(sec.querySelectorAll('.b[data-id]'), function (n) { return n.getAttribute('data-id') === r.id && !n.closest(MASTER); })[0];
    if (!b) return null;
    return r.cell ? b.querySelector('.cell[data-cell="' + r.cell.join(',') + '"]') : b.querySelector(':scope > .tb');
  }
  function weight(n) { var w = getComputedStyle(n).fontWeight; return w === 'bold' || +w >= 600; }
  function underOf(n, unit) { for (; n && n !== unit; n = n.parentElement) if (n.tagName === 'U' || /underline/.test(n.style.textDecorationLine)) return true; return false; }
  function unders(unit) {
    var m = {};
    [].forEach.call(unit.querySelectorAll('[data-r]'), function (s) { var k = s.getAttribute('data-r'); if (!(k in m)) m[k] = underOf(s, unit); });
    return m;
  }
  function slant(n) { var f = getComputedStyle(n).fontStyle; return f === 'italic' || f.indexOf('oblique') === 0; }
  function slants(unit) {
    var m = {};
    [].forEach.call(unit.querySelectorAll('[data-r]'), function (s) { var k = s.getAttribute('data-r'); if (!(k in m)) m[k] = slant(s); });
    return m;
  }
  function weights(unit) {
    var m = {};
    [].forEach.call(unit.querySelectorAll('[data-r]'), function (s) { var k = s.getAttribute('data-r'); if (!(k in m)) m[k] = weight(s); });
    return m;
  }

  function begin(unit, r) {
    cur = { el: unit, key: r.key, orig: unit.innerHTML, undo: [], redo: [], kind: null };
    closeBox();
    warnEl.classList.remove('open');
    unit.contentEditable = 'true';
    unit.spellcheck = false;
    unit.classList.add('ed-cur');
    [].forEach.call(unit.querySelectorAll('.bu,[data-field]'), function (n) { n.contentEditable = 'false'; });
    document.body.classList.add('ed-on');
    unit.addEventListener('keydown', onKey);
    unit.addEventListener('beforeinput', onInput);
    unit.addEventListener('mousedown', onDown);
    unit.addEventListener('paste', onPaste);
    unit.addEventListener('drop', noDrop);
    unit.addEventListener('blur', onBlur);
    unit.focus();
    refresh();
  }
  function start(unit, x, y) {
    if (cur && cur.el === unit) return;
    if (cur) commit();
    var m = metaOf(unit);
    if (!m.file) return;
    var r = pend[m.key];
    if (r && r.clash) { showClash(r); return; }
    if (!r) {
      var src = sourceOf(m);
      if (src === undefined) { D.toast(t('这一块在文件里找不到了，刷新再改', 'This block is no longer in the file. Reload and try again'), 4000); return; }
      unbreak(unit);
      r = pend[m.key] = Object.assign(m, { src: src, value: src, html: unit.innerHTML, weights: weights(unit), unders: unders(unit), slants: slants(unit) });
    } else unbreak(unit);
    begin(unit, r);
    var range = x == null ? null : document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
    if (range && unit.contains(range.startContainer)) { range.collapse(true); var s = getSelection(); s.removeAllRanges(); s.addRange(range); }
  }
  function finish() {
    var s = cur;
    if (!s) return;
    cur = null;
    ['keydown', 'beforeinput', 'mousedown', 'paste', 'drop', 'blur'].forEach(function (name, k) { s.el.removeEventListener(name, [onKey, onInput, onDown, onPaste, noDrop, onBlur][k]); });
    s.el.removeAttribute('contenteditable');
    s.el.removeAttribute('spellcheck');
    s.el.classList.remove('ed-cur');
    [].forEach.call(s.el.querySelectorAll('[contenteditable]'), function (n) { n.removeAttribute('contenteditable'); });
    [].forEach.call(s.el.querySelectorAll('.bu'), function (n) { if (n.parentNode.firstChild !== n) n.remove(); });
    document.body.classList.remove('ed-on');
    tools.classList.remove('open');
    refresh();
    flush();
  }
  function flush() {
    if (cur || pressing) return;
    var list = queued;
    queued = [];
    list.forEach(function (x) { paintPage(x[0], x[1]); });
  }
  function textOf(unit) { var c = unit.cloneNode(true); [].forEach.call(c.querySelectorAll('.bu'), function (n) { n.remove(); }); return norm(c.textContent); }
  function commit() {
    var s = cur;
    if (!s) return;
    var r = pend[s.key], value = read(s.el, r), empty = !textOf(s.el) && !s.el.querySelector('[data-field]');
    finish();
    if (empty && !r.cell) {
      s.el.innerHTML = s.orig;
      rebreak(s.el);
      D.toast(t('一段字不能留空，放回原来的字了', 'A block can’t be left empty. The text was put back'), 3000);
      return;
    }
    var html = s.el.innerHTML;
    if (html === s.orig) { rebreak(s.el); return; }
    past.push({ key: r.key, before: { html: r.html, value: r.value }, after: { html: html, value: value } });
    future = [];
    put(r, { html: html, value: value });
    if (isLayer(r)) preview(DECK_FILE);
  }
  function dirtyOf(r) { return !same(r.value, r.src); }
  function dirty() { return Object.keys(pend).map(function (k) { return pend[k]; }).filter(dirtyOf); }
  function put(r, state) {
    r.html = state.html;
    r.value = state.value;
    if (!dirtyOf(r)) delete r.clash;
    var n = nodeOf(r);
    if (n && !(cur && cur.el === n)) {
      if (n.innerHTML !== r.html) n.innerHTML = r.html;
      rebreak(n);
      n.classList.toggle('ed-dirty', dirtyOf(r) && !r.clash);
      n.classList.toggle('ed-clash', !!r.clash);
      if (!n.getAttribute('class')) n.removeAttribute('class');
    }
    emit();
  }
  function isRename(o) { return o.op === 'rename'; }
  function makes(o) { return o.op === 'layout-add' || o.op === 'layout-copy'; }
  function drops(o) { return o.op === 'layout-del'; }
  function layoutNames() {
    var deck = raws[DECK_FILE], names = isObj(deck) && isObj(deck.layouts) ? Object.keys(deck.layouts) : [];
    ops.forEach(function (o) {
      var k = names.indexOf(o.layout);
      if (makes(o)) names.splice(k < 0 ? names.length : k + 1, 0, o.value);
      else if (k >= 0 && isRename(o)) names[k] = o.value;
      else if (k >= 0 && drops(o)) names.splice(k, 1);
    });
    return names;
  }
  function isWhole(o) { return /^page-/.test(o.op); }
  function isList(o) { return isWhole(o) && !/^page-(hide|show)$/.test(o.op); }
  function makesPage(o) { return o.op === 'page-add' || o.op === 'page-copy'; }
  function nameIn(file) { return file.replace(/^pages\//, '').replace(/\.forge$/, '').replace(/^\p{Nd}+[-_]/u, ''); }
  function indexIn(list, file) { return list.map(function (p) { return p.file; }).indexOf(file); }
  function pagesNow() {
    var list = disk.map(function (f) {
      var raw = raws[f] || {};
      return { file: f, name: nameIn(f), layout: typeof raw.layout === 'string' ? raw.layout : null, hidden: raw.hidden === true, for: Array.isArray(raw.for) && raw.for.length ? raw.for : null };
    });
    ops.forEach(function (o) {
      var k = indexIn(list, o.file);
      if (makesPage(o)) {
        var from = o.op === 'page-add' ? { layout: o.value, hidden: false, for: null } : list[indexIn(list, o.of)];
        if (from) list.splice(indexIn(list, o.after) + 1, 0, Object.assign({}, from, { file: o.file, name: nameIn(o.file) }));
      } else if (o.op === 'page-order') list.sort(function (a, b) { return o.value.indexOf(a.file) - o.value.indexOf(b.file); });
      else if (isRename(o)) list.forEach(function (p) { if (p.layout === o.layout) p.layout = o.value; });
      else if (k < 0) return;
      else if (o.op === 'page-del') list.splice(k, 1);
      else if (o.op === 'page-hide' || o.op === 'page-show') list[k].hidden = o.op === 'page-hide';
      else if (o.op === 'layout') list[k].layout = o.value;
    });
    return list;
  }
  function known(file) { return file === DECK_FILE || indexIn(pagesNow(), file) >= 0; }
  function pagesOn(name) { return pagesNow().map(function (p, k) { return p.layout === name ? k + 1 : 0; }).filter(Boolean); }
  function pageSecs(lang) { return [].slice.call(stage.querySelectorAll('.slide:not(.old):not([data-layer])[lang="' + lang + '"]')); }
  function layPages() {
    if (!disk.length) return;
    var list = pagesNow(), there = list.filter(function (p) { return slide({ file: p.file }, D.langs[0]) || stash[p.file]; }), now = JSON.stringify(there.map(function (p) { return [p.file, p.hidden]; }));
    if (now === laid) return;
    laid = now;
    var here = D.current().name;
    D.langs.forEach(function (lang) {
      var end = layersIn(lang)[0];
      pageSecs(lang).forEach(function (s) {
        var file = s.getAttribute('data-file');
        if (indexIn(list, file) >= 0) return;
        (stash[file] = stash[file] || {})[lang] = s;
        s.classList.remove('on');
        s.remove();
      });
      there.forEach(function (p, k) {
        var s = slide({ file: p.file }, lang) || stash[p.file][lang];
        if (pageSecs(lang)[k] !== s) end.parentNode.insertBefore(s, pageSecs(lang)[k] || end);
        s.toggleAttribute('data-hidden', p.hidden);
      });
    });
    D.pages = there.map(function (p) { return p.name; });
    if (!masterOn) D.reread(here);
    if (D.renumber) D.renumber();
    if (D.right) D.right.redraw();
    land();
  }
  function land() {
    var first = landing && landing[0];
    if (!first || !slide({ file: first }, D.current().lang)) return;
    picks = landing;
    pickFrom = first;
    landing = null;
    showAt({ file: first }, D.current().lang);
    markCur();
  }
  function rekey(map, to) {
    var was = Object.assign({}, map);
    Object.keys(map).forEach(function (k) { delete map[k]; });
    Object.keys(was).forEach(function (k) { map[to(k)] = was[k]; });
    return map;
  }
  function once(list) { return list.filter(function (x, k) { return list.indexOf(x) === k; }); }
  function refile(moves) {
    var to = function (f) { return Object.prototype.hasOwnProperty.call(moves, f) ? moves[f] : f; }, steps = past.concat(future), keys = {};
    [revs, raws, work, stash, paintedAt, asked].forEach(function (map) { rekey(map, to); });
    once(steps.reduce(function (all, x) { return all.concat(x.ops || []); }, ops)).forEach(function (o) {
      ['file', 'of', 'after'].forEach(function (k) { if (o[k] != null) o[k] = to(o[k]); });
      if (o.op === 'page-order') { o.value = o.value.map(to); o.moved = o.moved.map(to); }
    });
    once(steps.reduce(function (all, x) { return all.concat(x.took || [], x.later || []); }, Object.keys(pend).map(function (k) { return pend[k]; }))).forEach(function (r) {
      var was = r.key;
      r.file = to(r.file);
      r.key = keys[was] = refKey(r) + was.slice(was.lastIndexOf('|'));
    });
    rekey(pend, function (k) { return keys[k]; });
    steps.forEach(function (x) { if (x.key) x.key = keys[x.key] || x.key; });
    sels.forEach(function (o) { o.file = to(o.file); });
    picks = picks.map(to);
    if (pickFrom) pickFrom = to(pickFrom);
    D.langs.forEach(function (lang) {
      pageSecs(lang).concat(Object.keys(stash).map(function (f) { return stash[f][lang]; }).filter(Boolean)).forEach(function (s) { s.setAttribute('data-file', to(s.getAttribute('data-file'))); });
    });
  }
  function settle(b) {
    if (b.moves) refile(b.moves);
    if (!b.pages) return;
    disk = b.pages;
    if (b.rev) { revs[b.file] = b.rev; raws[b.file] = raws[b.file] || copy(work[b.file]) || {}; }
    Object.keys(raws).forEach(function (f) { if (f !== DECK_FILE && disk.indexOf(f) < 0) { delete raws[f]; delete revs[f]; } });
  }
  function freeName(op, source, taken) {
    var base = op === 'layout-add' ? '版式' : source + ' 副本', n = op === 'layout-add' ? 1 : 2, name = op === 'layout-add' ? base + ' ' + n++ : base;
    while (taken.indexOf(name) >= 0) name = base + ' ' + n++;
    return name;
  }
  function relink(o, to) {
    var was = o.value, later = ops.slice(ops.indexOf(o) + 1), kept = true;
    later.forEach(function (x) {
      if (!kept) return;
      if (x.op === 'layout' || x.op === 'page-add') { if (x.value === was) x.value = to; return; }
      if (x.layout !== was) return;
      x.layout = to;
      kept = !isRename(x) && !drops(x);
    });
    if (kept) Object.keys(pend).forEach(function (k) {
      var r = pend[k];
      if (!isLayer(r) || r.layout !== was) return;
      delete pend[k];
      r.layout = to;
      r.key = refKey(r) + k.slice(k.lastIndexOf('|'));
      pend[r.key] = r;
      past.concat(future).forEach(function (x) { if (x.key === k) x.key = r.key; });
    });
    o.value = to;
  }
  function wherever(o) {
    var name = isRename(o) || makes(o) ? o.value : o.layout;
    ops.slice(ops.indexOf(o) + 1).forEach(function (x) { if (isRename(x) && x.layout === name) name = x.value; });
    return name == null ? addr(o) : { file: o.file, layout: name };
  }
  function emit() {
    var d = dirty(), pages = {};
    d.forEach(function (r) { pages[whereKey(r)] = 1; });
    ops.forEach(function (o) { (o.moved || [wherever(o)]).forEach(function (w) { pages[whereKey(o.moved ? { file: w } : w)] = 1; }); });
    document.dispatchEvent(new CustomEvent('deck:dirty', { detail: { unsaved: d.length + ops.length, failed: d.filter(function (r) { return r.clash; }).length, saving: sending, pages: pages } }));
  }

  function bounds(n) { return n.nodeType === 1 && n.classList.contains('p'); }
  function blocksIn(unit) {
    var list = [];
    (function walk(node) {
      [].forEach.call(node.childNodes, function (c) {
        if (c.nodeType === 1 && bounds(c)) list.push({ k: +c.getAttribute('data-k') || 0, nodes: [c] });
        else if (c.nodeType === 1 && c.tagName === 'DIV' && !c.hasAttribute('data-r')) walk(c);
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
        var text = n.data.replace(/​/g, '');
        if (text) out.push(piece(n.parentElement, text, unit));
        return;
      }
      if (n.nodeType !== 1 || n.classList.contains('bu')) return;
      if (n.hasAttribute('data-field')) { out.push({ field: true, src: n.getAttribute('data-r') }); return; }
      if (n.tagName === 'BR') { out.push({ br: true }); return; }
      [].forEach.call(n.childNodes, walk);
    }
    nodes.forEach(walk);
    if (out.length && out[out.length - 1].br) out.pop();
    return out;
  }
  function inside(n, unit, sel) { var hit = n.closest(sel); return hit && unit.contains(hit) ? hit : null; }
  function piece(parent, text, unit) {
    var r = inside(parent, unit, '[data-r]'), s = inside(parent, unit, 'sup'), a = inside(parent, unit, 'a[href]'), c = inside(parent, unit, '[data-c]');
    return { text: text, src: r ? r.getAttribute('data-r') : null, bold: weight(parent), italic: slant(parent), under: underOf(parent, unit), sup: s ? +s.getAttribute('data-b') || SHIFT : 0, href: a ? a.getAttribute('href') : null, colour: c ? c.getAttribute('data-c') : undefined };
  }
  function stTokens(st) { return typeof st === 'string' ? st.split(',').map(function (x) { return x.trim(); }).filter(Boolean) : []; }
  function sets(run, name) {
    return isObj(run) && (stTokens(run.st).some(function (x) { var low = x.toLowerCase(); return low === name || low === '-' + name || low.charAt(0) === '@'; }) || name === 'bold' && 'weight' in run);
  }
  function plainLook(node, k, j, name, seen) {
    var runs = isObj(node) && Array.isArray(node.runs) ? node.runs : [];
    for (var i = 0; i < runs.length; i++) {
      var r = runs[i];
      if (i !== j && (k + ':' + i) in seen && !sets(r, name) && !(isObj(r) && (r.href || r.field))) return seen[k + ':' + i];
    }
  }
  function flag(tokens, name, now, base, plain) {
    if (now === base) return tokens;
    var had = tokens.some(function (x) { return x.toLowerCase() === (now ? '-' : '') + name; });
    tokens = tokens.filter(function (x) { var low = x.toLowerCase(); return low !== name && low !== '-' + name; });
    if (!had || plain !== now) tokens.push((now ? '' : '-') + name);
    return tokens;
  }
  function runOf(p, list, weights, unders, slants) {
    var at = (p.src || '').split(':'), k = +at[0], j = at.length > 1 ? +at[1] : -1;
    var node = p.src && list[k] ? list[k].node : null, src = j >= 0 && isObj(node) && Array.isArray(node.runs) ? node.runs[j] : null;
    if (p.field) return copy(src) || { field: 'page' };
    var run = isObj(src) ? without(src, ['text']) : {}, tokens = stTokens(run.st);
    function set(name, now, seen) {
      var mine = tokens.some(function (x) { return x.charAt(0) === '@'; }) || name === 'bold' && 'weight' in run;
      tokens = flag(tokens, name, now, p.src && p.src in seen ? seen[p.src] : now, mine ? undefined : plainLook(node, k, j, name, seen));
    }
    set('bold', p.bold, weights);
    set('italic', p.italic, slants);
    if (!p.href) set('underline', p.under, unders);
    if (p.colour !== undefined) {
      tokens = tokens.filter(function (x) { return x.charAt(0) !== '#'; });
      delete run.color;
      if (p.colour) tokens.push('#' + p.colour);
    }
    if (tokens.length) run.st = tokens.join(', '); else delete run.st;
    if (p.href) run.href = p.href; else delete run.href;
    if (p.sup) run.baseline = p.sup; else delete run.baseline;
    run.text = p.text;
    return run;
  }
  function read(unit, r) {
    var list = paras(r.cell ? cellContent(r.src) : r.src);
    var items = blocksIn(unit).map(function (b) {
      var ps = pieces(b.nodes, unit);
      if (b.loose && !ps.length) return null;
      var runs = [];
      ps.forEach(function (p) {
        if (p.br) { var last = runs[runs.length - 1]; if (last && typeof last.text === 'string' && !('field' in last)) last.text += '\n'; else runs.push({ text: '\n' }); return; }
        runs.push(runOf(p, list, r.weights, r.unders, r.slants));
      });
      runs = merged(runs);
      var src = list[b.k] || list[0], para = isObj(src.node) ? without(src.node, ['text', 'runs']) : {};
      var plain = runs.length === 1 && Object.keys(runs[0]).length === 1 && runs[0].text.indexOf('\n') < 0;
      if (!runs.length) para.text = '';
      else if (plain) para.text = runs[0].text;
      else para.runs = runs;
      return { para: para, group: src.group };
    }).filter(Boolean);
    var value = r.cell ? cellValue(items, r.src) : textValue(items, r.src);
    return same(canon(r.cell ? cellContent(value) : value), canon(r.cell ? cellContent(r.src) : r.src)) && (!r.cell || same(without(isObj(value) ? value : {}, ['text', 'runs']), without(isObj(r.src) ? r.src : {}, ['text', 'runs']))) ? r.src : value;
  }
  function onlyText(p) { return Object.keys(p).length === 1 && 'text' in p; }
  function textValue(items, source) {
    var out = [];
    items.forEach(function (it) {
      var last = out[out.length - 1];
      var lines = !Array.isArray(source) || /\n/.test(isObj(source[it.group]) ? String(source[it.group].text || '') : String(source[it.group]));
      if (lines && last && last.group === it.group && 'text' in last.para && 'text' in it.para && same(without(last.para, ['text']), without(it.para, ['text']))) last.para.text += '\n' + it.para.text;
      else out.push({ para: it.para, group: it.group });
    });
    var list = out.map(function (x) { return x.para; });
    if (list.length === 1 && !Array.isArray(source)) return typeof source === 'string' && onlyText(list[0]) ? list[0].text : list[0];
    return list;
  }
  function cellValue(items, source) {
    var runs = [];
    items.forEach(function (it, k) {
      if (k) runs.push({ text: '\n' });
      if ('text' in it.para) runs.push({ text: it.para.text }); else runs = runs.concat(it.para.runs);
    });
    runs = merged(runs);
    var props = isObj(source) ? without(source, ['text', 'runs']) : {};
    if (runs.every(function (x) { return Object.keys(x).length === 1 && typeof x.text === 'string'; })) {
      var text = runs.map(function (x) { return x.text; }).join('');
      if (!isObj(source)) return text;
      props.text = text;
      return props;
    }
    props.runs = runs;
    return props;
  }

  function selRange() {
    var s = getSelection();
    return s.rangeCount && cur && cur.el.contains(s.getRangeAt(0).commonAncestorContainer) ? s.getRangeAt(0) : null;
  }
  function paraOf(n) { var p = n && (n.nodeType === 1 ? n : n.parentElement); p = p && p.closest('.p'); return p && cur.el.contains(p) ? p : null; }
  function hasText(p) { var c = p.cloneNode(true); [].forEach.call(c.querySelectorAll('.bu'), function (n) { n.remove(); }); return !!c.textContent.replace(/​/g, '') || !!c.querySelector('[data-field]'); }
  function placeholder(p) { if (!hasText(p) && !p.querySelector('br')) p.appendChild(document.createElement('br')); }
  function caretAtStart(p) {
    var r = document.createRange(), w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT), n;
    while ((n = w.nextNode())) if (!n.parentElement.closest('.bu')) break;
    if (n) r.setStart(n, 0);
    else { var bu = p.querySelector(':scope > .bu'); if (bu) r.setStartAfter(bu); else r.setStart(p, 0); }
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
    if (!p || cur.el.hasAttribute('data-cell')) { document.execCommand('insertLineBreak'); return; }
    var tail = document.createRange();
    tail.setStart(r.startContainer, r.startOffset);
    tail.setEnd(p, p.childNodes.length);
    var frag = tail.extractContents(), np = p.cloneNode(false), bu = p.querySelector(':scope > .bu');
    [].forEach.call(frag.querySelectorAll('.bu'), function (n) { n.remove(); });
    if (bu) np.appendChild(bu.cloneNode(true));
    np.appendChild(frag);
    p.parentNode.insertBefore(np, p.nextSibling);
    [p, np].forEach(placeholder);
    caretAtStart(np);
  }
  function atEdge(p, r, end) {
    var g = document.createRange();
    g.selectNodeContents(p);
    if (end) g.setStart(r.endContainer, r.endOffset); else g.setEnd(r.startContainer, r.startOffset);
    var c = g.cloneContents();
    [].forEach.call(c.querySelectorAll('.bu'), function (n) { n.remove(); });
    return !c.textContent.replace(/​/g, '') && !c.querySelector('[data-field]');
  }
  function sibling(p, dir) { for (var n = dir < 0 ? p.previousElementSibling : p.nextElementSibling; n; n = dir < 0 ? n.previousElementSibling : n.nextElementSibling) if (n.classList.contains('p')) return n; return null; }
  function join(a, b) {
    if (!hasText(a)) [].forEach.call(a.querySelectorAll('br'), function (n) { n.remove(); });
    if (!hasText(b)) [].forEach.call(b.querySelectorAll('br'), function (n) { n.remove(); });
    var last = a.lastChild;
    [].slice.call(b.childNodes).forEach(function (n) { if (!(n.nodeType === 1 && n.classList.contains('bu'))) a.appendChild(n); });
    b.remove();
    placeholder(a);
    if (!last) { caretAtStart(a); return; }
    var r = document.createRange();
    r.setStartAfter(last);
    r.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  }

  function spot(node, off) {
    var path = [];
    for (var n = node; n && n !== cur.el; n = n.parentNode) path.unshift([].indexOf.call(n.parentNode.childNodes, n));
    return n ? { path: path, off: off } : null;
  }
  function place(at) {
    var n = cur.el;
    at.path.forEach(function (k) { n = n && n.childNodes[k]; });
    return n ? [n, Math.min(at.off, n.nodeType === 3 ? n.data.length : n.childNodes.length)] : null;
  }
  function snap() {
    var r = selRange();
    return { html: cur.el.innerHTML, from: r && spot(r.startContainer, r.startOffset), to: r && spot(r.endContainer, r.endOffset) };
  }
  function lay(state) {
    cur.el.innerHTML = state.html;
    var a = state.from && place(state.from), b = state.to && place(state.to);
    if (!a || !b) return;
    var r = document.createRange();
    r.setStart(a[0], a[1]);
    r.setEnd(b[0], b[1]);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  }
  function undoable(run) {
    if (!cur) { run(); return; }
    var before = snap(), at = cur;
    at.kind = 'busy';
    run();
    at.kind = null;
    if (at.el.innerHTML === before.html) return;
    at.undo.push(before);
    at.redo = [];
  }
  function step(back) {
    var from = back ? cur.undo : cur.redo, x = from.pop();
    if (!x) return;
    (back ? cur.redo : cur.undo).push(snap());
    cur.kind = null;
    lay(x);
    marks();
    refresh();
  }
  function onInput(e) {
    if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') { e.preventDefault(); step(e.inputType === 'historyUndo'); return; }
    var kind = /^delete/.test(e.inputType) ? 'delete' : 'insert';
    if (cur.kind === kind || cur.kind === 'busy') return;
    cur.undo.push(snap());
    cur.redo = [];
    cur.kind = kind;
  }
  function onDown() { cur.kind = null; }
  function onKey(e) {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); commit(); return; }
    if (e.key === 'Tab') { e.preventDefault(); return; }
    var mod = e.metaKey || e.ctrlKey;
    if (/^(Arrow|Home|End|Page)/.test(e.key)) cur.kind = null;
    if (mod && (e.key === 'z' || e.key === 'Z' || e.key === 'y' || e.key === 'Y')) { e.preventDefault(); step(!e.shiftKey && e.key.toLowerCase() === 'z'); return; }
    if (mod && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); bold(); marks(); return; }
    if (mod && (e.key === 'i' || e.key === 'I')) { e.preventDefault(); italic(); marks(); return; }
    if (mod && (e.key === 'u' || e.key === 'U')) { e.preventDefault(); underline(); marks(); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      undoable(function () { if (e.shiftKey) document.execCommand('insertLineBreak'); else breakHere(); });
      return;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && !mod && !e.altKey) {
      var r = selRange(), p = r && r.collapsed ? paraOf(r.startContainer) : null, back = e.key === 'Backspace';
      var other = p && sibling(p, back ? -1 : 1);
      if (p && other && atEdge(p, r, !back)) { e.preventDefault(); undoable(function () { if (back) join(other, p); else join(p, other); }); }
    }
  }
  function onPaste(e) {
    e.preventDefault();
    var text = (e.clipboardData || window.clipboardData).getData('text/plain').replace(/\r\n?/g, '\n');
    undoable(function () {
      text.split('\n').forEach(function (line, k) {
        if (k) document.execCommand('insertLineBreak');
        if (line) document.execCommand('insertText', false, line);
      });
    });
  }
  function noDrop(e) { e.preventDefault(); }
  function onBlur() {
    setTimeout(function () {
      if (!cur || tools.contains(document.activeElement) || document.activeElement === cur.el) return;
      commit();
    }, 0);
  }

  function bold() { if (selRange()) undoable(function () { document.execCommand('bold'); }); }
  function italic() { if (selRange()) undoable(function () { document.execCommand('italic'); }); }
  function underline() { if (selRange() && !isLink()) undoable(function () { document.execCommand('underline'); }); }
  function all(test, command) {
    var r = selRange();
    if (!r) return false;
    if (r.collapsed) return command ? document.queryCommandState(command) : test(r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement);
    var texts = textsIn(r).filter(function (n) { return !(n === r.startContainer && r.startOffset >= n.data.length) && !(n === r.endContainer && r.endOffset === 0); });
    return texts.length > 0 && texts.every(function (n) { return test(n.parentElement); });
  }
  function isBold() { return all(weight, 'bold'); }
  function isItalic() { return all(slant, 'italic'); }
  function isUnder() { return all(function (n) { return underOf(n, cur.el); }, 'underline'); }
  function isSupNow() { return all(function (n) { return !!inside(n, cur.el, 'sup'); }); }
  function isLink() { return all(function (n) { return !!inside(n, cur.el, 'a[href]'); }); }
  function textsIn(r) {
    var out = [], w = document.createTreeWalker(r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentNode : r.commonAncestorContainer, NodeFilter.SHOW_TEXT), n;
    while ((n = w.nextNode())) if (r.intersectsNode(n) && n.data.replace(/​/g, '') && !n.parentElement.closest('.bu')) out.push(n);
    return out;
  }
  function unwrap(s) { while (s.firstChild) s.parentNode.insertBefore(s.firstChild, s); s.remove(); }
  function lift(r, match) {
    var n = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement, top = null;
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
    if (!top.textContent) { r.setStartBefore(top); r.collapse(true); top.remove(); }
  }
  function isSup(n) { return n.tagName === 'SUP'; }
  function sized(root, smaller) {
    [].forEach.call(root.querySelectorAll ? root.querySelectorAll('[style]') : [], function (n) {
      if (!n.style.fontSize || n.tagName === 'SUP') return;
      if (smaller) { n.setAttribute('data-fs', n.style.fontSize); n.style.fontSize = parseFloat(n.style.fontSize) * SMALL + 'px'; }
      else if (n.hasAttribute('data-fs')) { n.style.fontSize = n.getAttribute('data-fs'); n.removeAttribute('data-fs'); }
    });
  }
  function wrapIn(r, wrapper, match, change) {
    var frag = r.extractContents();
    [].slice.call(frag.querySelectorAll('*')).filter(match).forEach(function (n) { if (change) change(n, false); unwrap(n); });
    lift(r, match);
    if (wrapper) { if (change) change(frag, true); wrapper.appendChild(frag); r.insertNode(wrapper); getSelection().selectAllChildren(wrapper); return; }
    if (change) change(frag, false);
    var first = frag.firstChild, last = frag.lastChild;
    r.insertNode(frag);
    if (first) { var s = document.createRange(); s.setStartBefore(first); s.setEndAfter(last); getSelection().removeAllRanges(); getSelection().addRange(s); }
  }
  function sup() {
    var r = selRange();
    if (!r || r.collapsed) { D.toast(t('先选中要做上标的字', 'Select the text first'), 2000); return; }
    var texts = textsIn(r), on = texts.length && texts.every(function (n) { return !!inside(n.parentElement, cur.el, 'sup'); });
    var change = function (root, small) { sized(root, small); };
    if (on) { undoable(function () { wrapIn(r, null, isSup, change); }); return; }
    var size = parseFloat(getComputedStyle(r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement).fontSize);
    var s = el('sup');
    s.setAttribute('data-b', String(SHIFT));
    s.setAttribute('style', 'vertical-align:' + size * SHIFT / 100 + 'px;font-size:inherit;line-height:0');
    undoable(function () { wrapIn(r, s, isSup, change); });
  }
  function isColour(n) { return n.hasAttribute('data-c'); }
  function colour(name) {
    var r = selRange();
    if (!r || r.collapsed) { D.toast(t('先选中要上色的字', 'Select the text to colour first'), 2000); return; }
    var span = el('span');
    span.setAttribute('data-c', name);
    span.setAttribute('style', 'color:var(--' + (name || 'tx1') + ')');
    undoable(function () { wrapIn(r, span, isColour); });
  }

  var linkInput = el('input'), savedRange = null;
  tools.appendChild(linkInput);
  function restoreSel() {
    cur.el.focus();
    if (savedRange) { var s = getSelection(); s.removeAllRanges(); s.addRange(savedRange); }
  }
  function askLink() {
    savedRange = selRange();
    if (!savedRange || savedRange.collapsed) { D.toast(t('先选中要加链接的字', 'Select the text to link first'), 2000); return; }
    var a = (savedRange.startContainer.parentElement || cur.el).closest('a');
    linkInput.placeholder = t('链接地址，回车确认；留空是去掉链接', 'Link address, Enter to confirm; empty removes the link');
    linkInput.value = a && cur.el.contains(a) ? a.getAttribute('href') : 'https://';
    tools.classList.add('open');
    near(tools, cur.el.getBoundingClientRect(), false);
    linkInput.focus();
  }
  linkInput.onkeydown = function (e) {
    e.stopPropagation();
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    var url = linkInput.value.trim();
    tools.classList.remove('open');
    restoreSel();
    if (e.key === 'Escape') return;
    if (!url || url === 'https://') undoable(function () { document.execCommand('unlink'); });
    else if (/^(https?:\/\/|mailto:|#)/.test(url)) undoable(function () { document.execCommand('createLink', false, url); });
    else D.toast(t('链接要以 https://、http://、mailto: 或 # 开头', 'A link must start with https://, http://, mailto: or #'), 3000);
  };
  linkInput.onblur = function () { if (cur && tools.classList.contains('open')) { tools.classList.remove('open'); restoreSel(); } };

  function go(from, to, which) {
    if (cur) { step(which === 'before'); return true; }
    var x = from.pop();
    while (x && !x.ops && !pend[x.key]) x = from.pop();
    if (!x) return false;
    to.push(x);
    if (x.ops && x.ops.some(isWhole)) {
      if (masterOn) leaveMaster();
      var undoing = which === 'before', back = x.ops.filter(function (y) { return undoing ? y.op === 'page-del' : makesPage(y); }).map(function (y) { return y.file; });
      landing = back.length ? back : null;
      if (undoing) unstageOps(x); else stageOps(x);
      return true;
    }
    if (x.ops) {
      var o = x.ops.filter(function (y) { return makes(y) || drops(y); })[0] || x.ops[0], back = which === 'before';
      if (makes(o) || drops(o)) {
        if (makes(o) === back) showAt({ file: DECK_FILE, layout: o.layout }, D.current().lang);
        else {
          if (!masterOn) enterMaster({ file: DECK_FILE });
          aim = { layout: makes(o) ? o.value : o.layout };
        }
      } else showAt(isRename(o) && back ? { file: o.file, layout: o.value } : o, o.lang || D.current().lang);
      if (back) unstageOps(x); else stageOps(x);
      return true;
    }
    showAt(pend[x.key], pend[x.key].lang);
    put(pend[x.key], x[which]);
    if (isLayer(pend[x.key])) preview(DECK_FILE);
    return true;
  }
  function undo() { if (naming) naming(true); if (!go(past, future, 'before')) say(Object.keys(pend).length || savedOnce || hadHistory ?t('再往前的改动已经保存了，到「改动历史」里撤（⌘F）', 'Earlier changes are saved. Undo them in History (⌘F)') : t('没有可以撤销的', 'Nothing to undo')); }
  function redo() { if (naming) naming(true); if (!go(future, past, 'after')) say(t('没有可以重做的', 'Nothing to redo')); }

  var savedOnce = false, hadHistory = false;
  function save() {
    if (cur) commit();
    if (naming) naming(true);
    if (sending) return;
    var list = dirty().filter(function (r) { return !r.clash; });
    if (!list.length && !ops.length) { if (dirty().length) showClash(dirty()[0]); else emit(); return; }
    sending = true;
    renumbered = false;
    closeBox();
    emit();
    var wrote = 0, files = {}, failed = null, images = [], last = null;
    ops.slice().reduce(function (chain, o) {
      return chain.then(function () {
        if (failed) return;
        var body = without(o, ['file']);
        body.file = o.file;
        body.rev = revs[o.of || o.file];
        if (isList(o)) body.pages = disk;
        body.by = who();
        if (last) body.join = last;
        if (isRename(o)) body.revs = revs;
        return post('api/edit', body).then(function (res) {
          if (!isList(o)) files[o.file] = 1;
          if (res.code !== 200) { failed = res.body.error || t('没存上', 'Not saved'); return; }
          if (isList(o)) { settle(res.body); rekey(files, function (f) { return (res.body.moves || {})[f] || f; }); } else revs[o.file] = res.body.rev;
          Object.assign(revs, res.body.revs || {});
          (res.body.files || []).forEach(function (f) { files[f] = 1; });
          if (res.body.change && res.body.change.id !== last) wrote++;
          if (res.body.change) last = res.body.change.id;
          if (res.body.token) D.applied[res.body.token] = 1;
          ops = ops.filter(function (x) { return x !== o; });
          if (o.op === 'image' && stored.indexOf(o.src) >= 0 && images.indexOf(o.src) < 0) images.push(o.src);
        });
      });
    }, Promise.resolve()).then(function () { return failed ? null : list.reduce(function (chain, r) {
      return chain.then(function () {
        if (failed) return;
        var body = Object.assign(addr(r), { rev: revs[r.file], lang: r.lang, id: r.id, op: 'text', value: r.value, by: who() });
        if (r.cell) body.cell = r.cell;
        return post('api/edit', body).then(function (res) {
          if (res.code === 200) {
            revs[r.file] = res.body.rev;
            if (res.body.token) D.applied[res.body.token] = 1;
            setSource(r, r.value);
            r.src = r.value;
            files[r.file] = 1;
            wrote++;
          } else if (res.code === 409) {
            r.clash = res.body.error || t('没存上', 'Not saved');
            files[r.file] = 1;
          } else failed = res.body.error || t('没存上', 'Not saved');
        });
      });
    }, Promise.resolve()); }).then(function () {
      sending = false;
      savedOnce = savedOnce || wrote > 0;
      Object.keys(pend).forEach(function (k) { if (!dirtyOf(pend[k])) delete pend[k]; });
      past = past.filter(function (x) { if (!x.ops) return pend[x.key]; x.ops = x.ops.filter(function (o) { return ops.indexOf(o) >= 0; }); return x.ops.length; });
      future = future.filter(function (x) { return !x.ops && pend[x.key]; });
      return Promise.all(Object.keys(files).filter(known).map(reload)).then(layPages);
    }, function () {
      sending = false;
      failed = t('没存上：本地服务停了。改的字还在页面上，服务起来以后再按保存', 'Not saved: the local server stopped. Your changes are still on the page');
    }).then(function () {
      emit();
      if (failed && renumbered) { renumbered = false; save(); return; }
      if (failed) { D.toast(failed, 6000); return; }
      if (wrote) D.toast(t('已保存 ' + wrote + ' 处', 'Saved ' + wrote + (wrote > 1 ? ' changes' : ' change')) + images.map(function (src) { return t('。新图存成了 ' + src + '，记得在 assets/来源.md 补上它的来源', '. The new image is ' + src + '; add its source to assets/来源.md'); }).join(''), images.length ? 6000 : 1500);
      if (D.right) D.right.redraw();
      var bad = dirty().filter(function (r) { return r.clash; })[0];
      if (bad) showClash(bad);
    });
  }
  function discard() {
    if (cur) { cur.el.innerHTML = cur.orig; finish(); }
    if (naming) naming(false);
    var files = {};
    Object.keys(pend).forEach(function (k) { files[pend[k].file] = 1; });
    ops.forEach(function (o) { files[o.file] = 1; });
    pend = {};
    ops = [];
    work = {};
    ghost = {};
    past = [];
    future = [];
    showing = null;
    aim = null;
    landing = null;
    closeBox();
    layPages();
    return Promise.all(Object.keys(files).filter(known).map(reload)).then(emit);
  }

  function apply(page, at) {
    revs[page.file] = page.rev;
    raws[page.file] = page.raw;
    work[page.file] = null;
    paintPage(page, at || ++paints);
  }
  function layersIn(lang) { return stage.querySelectorAll('.slide[data-layer][lang="' + lang + '"]'); }
  function fitLayers(fresh) {
    var changed = false;
    D.langs.forEach(function (lang) {
      var want = fresh.filter(function (n) { return n.hasAttribute('data-layer') && n.getAttribute('lang') === lang; }), have = [].slice.call(layersIn(lang));
      if (!want.length || want.length === have.length) return;
      changed = true;
      have.splice(want.length).forEach(function (n) { n.remove(); });
      while (have.length < want.length) {
        var n = want[have.length].cloneNode(false);
        have[have.length - 1].after(n);
        have.push(n);
      }
    });
    return changed;
  }
  function paintPage(page, at) {
    if (cur || pressing) { queued.push([page, at]); return; }
    var fresh = page.secs.map(function (html) {
      var tpl = document.createElement('template');
      tpl.innerHTML = html;
      return tpl.content.firstElementChild;
    });
    if (page.notes && D.notes) Object.assign(D.notes, page.notes);
    var made = fresh.filter(function (n) { return !n.hasAttribute('data-layer') && known(n.getAttribute('data-file')) && !slide(whereOf(n), n.getAttribute('lang')); });
    made.forEach(function (n) { var file = n.getAttribute('data-file'); (stash[file] = stash[file] || {})[n.getAttribute('lang')] = n.cloneNode(false); });
    if (made.length) layPages();
    var painted = [], names = {}, layers = {}, stale = (paintedAt[DECK_FILE] || 0) > at, was = D.current(), here = whereOf(was.el), refit = !stale && fitLayers(fresh);
    if (refit && naming) naming(true);
    Object.keys(ghost).forEach(function (k) { if (JSON.parse(k)[0] === page.file) delete ghost[k]; });
    fresh.forEach(function (fresh) {
      var lang = fresh.getAttribute('lang'), from = fresh.getAttribute('data-file'), sec;
      if (fresh.hasAttribute('data-layer')) {
        layers[lang] = (layers[lang] || 0) + 1;
        sec = layersIn(lang)[layers[lang] - 1];
      } else sec = slide(whereOf(fresh), lang);
      if (!sec || (paintedAt[from] || 0) > at) return;
      paintedAt[from] = at;
      var on = sec.classList.contains('on');
      [].slice.call(sec.attributes).forEach(function (a) { sec.removeAttribute(a.name); });
      [].forEach.call(fresh.attributes, function (a) { sec.setAttribute(a.name, a.value); });
      sec.classList.toggle('on', on);
      sec.textContent = '';
      while (fresh.firstChild) sec.appendChild(fresh.firstChild);
      rebreak(sec);
      painted.push(sec);
      if (sec.hasAttribute('data-page')) names[sec.getAttribute('data-page')] = 1;
    });
    if (refit && masterOn) D.layers(true, layerIndex(here, was.lang, was.index));
    Object.keys(pend).forEach(function (k) {
      var r = pend[k], sec = slide(r, r.lang);
      if (painted.indexOf(sec) < 0) return;
      r.src = sourceOf(r);
      put(r, { html: r.html, value: r.value });
    });
    if (D.renumber) D.renumber();
    rows().forEach(function (r) {
      if (painted.indexOf(r._s) < 0) return;
      var name = r.querySelector('.sh-lname');
      if (name && !name.firstElementChild) name.textContent = layerName(r._s);
      if (r._done) paint(r);
    });
    emit();
    Object.keys(names).forEach(function (name) { document.dispatchEvent(new CustomEvent('deck:swap', { detail: name })); });
    document.dispatchEvent(new CustomEvent('deck:show', { detail: D.current() }));
    placeBox();
    warnAfter();
    if (D.right && has('rv-open') && D.right.tab() === 'fm') D.right.redraw();
    if (aim && masterOn && slide({ file: DECK_FILE, layout: aim.layout }, D.current().lang)) {
      var then = aim.then;
      showAt({ file: DECK_FILE, layout: aim.layout }, D.current().lang);
      aim = null;
      if (then) then();
    }
  }
  function reload(file) {
    return get('api/page?file=' + encodeURIComponent(file)).then(function (res) {
      if (res.code !== 200) return;
      apply(res.body);
      if (shownOn(file)) return preview(file);
    });
  }

  function clashes() { return dirty().filter(function (x) { return x.clash; }); }
  function plainOf(v) {
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) return v.map(plainOf).join('\n');
    if (!isObj(v)) return '';
    if (Array.isArray(v.runs)) return v.runs.map(function (x) { return typeof x === 'string' ? x : isObj(x) && typeof x.text === 'string' ? x.text : ''; }).join('');
    return typeof v.text === 'string' ? v.text : '';
  }
  function showClash(r) {
    showAt(r, r.lang);
    var node = nodeOf(r), mine = r.value, now = norm(plainOf(r.src));
    showing = r;
    function end(then) { showing = null; closeBox(); if (then) then(); else if (clashes().length) showClash(clashes()[0]); }
    var buttons = [[t('用我的', 'Use mine'), function () { delete r.clash; end(save); }, true],
      [t('用文件里的', 'Use the file’s'), function () { drop(r); end(); }]];
    if (D.addMark && !isLayer(r)) buttons.push([t('写成一条意见给 AI', 'Turn it into a comment'), function () {
      var n = nodeOf(r);
      if (!D.addMark('element', 'fix', norm(n ? n.textContent : '').slice(0, 40), n ? n.closest('.b[data-id]') : slide(r, r.lang), t('我在页面上想改成：', 'I wanted this to read: ') + norm(plainOf(mine)))) return;
      drop(r);
      end();
    }]);
    openBox((node || stage).getBoundingClientRect(), [[r.clash], [now ? t('文件里现在是：', 'The file now says: ') + now : t('文件里现在是空的', 'The file has nothing here now'), 'ed-now']], buttons);
  }
  function drop(r) {
    delete pend[r.key];
    past = past.filter(function (x) { return x.key !== r.key; });
    future = future.filter(function (x) { return x.key !== r.key; });
    reload(r.file).then(emit);
  }

  function blocked() {
    if (cur) commit();
    if (!dirty().length && !ops.length) return false;
    D.toast(t('先保存（⌘S）或放弃没保存的改动，再用这个', 'Save (⌘S) or discard your unsaved changes first'), 4000);
    return true;
  }
  function reloadOnHistory() {
    try { sessionStorage.setItem(TAB, 'hi'); } catch (e) {}
    fetch('api/mtime').then(function () { location.reload(); }, function () { location.reload(); });
  }
  function undoOne(c) {
    if (sending || blocked()) return;
    sending = true;
    post('api/undo', { id: c.id }).then(function (res) {
      sending = false;
      if (res.code !== 200) { D.toast(res.body.error || t('没撤掉', 'Not undone'), 5000); return; }
      if (res.body.token) D.applied[res.body.token] = 1;
      settle(res.body);
      if (!isList(c)) showAt(c, c.lang || D.current().lang);
      else if (masterOn) leaveMaster();
      if (c.op === 'page-del') landing = [res.body.file];
      if (drops(c)) aim = { layout: c.layout };
      Promise.all((res.body.files || [res.body.file]).filter(known).map(reload)).then(function () {
        layPages();
        D.toast(t('已撤掉', 'Undone'), 1200);
        if (D.right) D.right.redraw();
      });
    }, function () { sending = false; D.toast(t('没撤掉：本地服务停了', 'Not undone: the local server stopped'), 4000); });
  }

  function when(ts) {
    var d = new Date(ts), p = function (n) { return ('0' + n).slice(-2); };
    return isNaN(d) ? ts.slice(5, 16).replace('T', ' ') : p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function clip(s, n) { s = norm(s); return s.length > n ? s.slice(0, n) + '…' : s; }
  function why() {
    if (!served) return t('要在页面上改，先在稿子目录里启动本地服务：bun skeleton/cli.js serve', 'To edit here, start the local server in the deck folder first: bun skeleton/cli.js serve');
    if (!local) return t('只能在开着本地服务的那台电脑上改。这里能看、能提意见', 'Editing only works on the computer that runs the local server. Here you can view and comment');
    return '';
  }
  function history(into) {
    into.innerHTML = '';
    if (!served || !local) { into.appendChild(el('p', 'rv-hint', why())); return; }
    into.appendChild(replaceForm());
    var list = el('div', 'rv-marks');
    into.appendChild(list);
    get('api/changes').then(function (res) {
      if (res.code !== 200) { list.appendChild(el('p', 'rv-hint', res.body.error || '')); return; }
      var j = res.body, entries = [], batches = {};
      j.changes.slice().reverse().forEach(function (c) {
        var home = c.batch && batches[c.batch];
        if (c.batch && !home) {
          home = batches[c.batch] = el('div', 'rv-marks');
          entries.push(home);
          var n = j.changes.filter(function (x) { return x.batch === c.batch; }).length, head = el('div', 'ed-batch');
          head.appendChild(el('span', '', c.what + t('，' + n + ' 处', ', ' + n + ' places')));
          var all = el('button', 'rv-btn', t('整批撤掉', 'Undo all'));
          all.onclick = function () {
            if (blocked()) return;
            post('api/undo', { batch: c.batch }).then(function (r) {
              if (r.code !== 200) { D.toast(r.body.error, 5000); return; }
              if (r.body.left) D.toast(t(r.body.left + ' 处后来又改过，没撤', r.body.left + ' places changed since and were left'), 5000);
              if (r.body.token) D.applied[r.body.token] = 1;
              reloadOnHistory();
            });
          };
          head.appendChild(all);
          home.appendChild(head);
        }
        var lost = j.gone.indexOf(c.id) >= 0;
        var row = el('div', 'rv-mark' + (j.done.indexOf(c.id) >= 0 || lost ? ' done' : '')), top = el('div', 'rv-mark-top');
        top.appendChild(el('span', 'rv-quote', c.label ? c.what + '　' + c.label : '「' + (clip(c.old, 40) || t('（空）', '(empty)')) + '」→「' + (clip(c.new, 40) || t('（空）', '(empty)')) + '」'));
        var back = el('button', 'rv-btn', t('撤掉', 'Undo'));
        back.onclick = function (e) { e.stopPropagation(); undoOne(c); };
        if (!lost) top.appendChild(back);
        row.appendChild(top);
        row.appendChild(el('p', 'rv-hint', (isLayer(c) ? '' : (numberOf(c) || '?') + '  ') + c.page + (D.langs.length > 1 && c.lang ? '　' + c.lang : '') + '　' + (c.batch || c.label ? '' : c.what + '　') +
          (c.by ? c.by + '　' : '') + when(c.ts) + (lost ? t('　后来又改过', '　changed again since')
            : c.sync.length && j.done.indexOf(c.id) < 0 ? t('　待同步 ', '　to sync: ') + c.sync.join(t('、', ', ')) : '')));
        row.onclick = function () { showAt(c, c.lang || D.current().lang); };
        if (home) home.appendChild(row); else entries.push(row);
      });
      var older = el('button', 'rv-btn');
      function more() {
        entries.splice(0, 200).forEach(function (n) { list.insertBefore(n, older); });
        older.textContent = t('更早的 ' + entries.length + ' 条', entries.length + ' earlier');
        if (!entries.length) older.remove();
      }
      older.onclick = more;
      list.appendChild(older);
      if (!entries.length) list.appendChild(el('p', 'rv-hint', t('还没有存档，也还没有在页面上改过东西', 'No archives and nothing edited on the page yet')));
      more();
    }).catch(function () {});
  }
  function replaceForm() {
    var form = el('div', 'ed-replace'), find = el('input'), to = el('input'), all = el('input'), go = el('button', 'rv-btn', t('查一下会改到哪', 'Find what would change')), out = el('div', 'rv-marks');
    find.placeholder = t('全部替换：查找', 'Replace all: find');
    to.placeholder = t('替换为', 'Replace with');
    form.appendChild(find);
    form.appendChild(to);
    if (D.langs.length > 1) {
      var lab = el('label', 'rv-hint');
      all.type = 'checkbox';
      lab.appendChild(all);
      lab.appendChild(document.createTextNode(t(' 所有语言（不勾只换当前语言）', ' All languages (otherwise the current one only)')));
      form.appendChild(lab);
    }
    form.appendChild(go);
    form.appendChild(out);
    function body(write) { return { find: find.value, to: to.value, langs: all.checked ? null : [D.current().lang], by: who(), write: write }; }
    go.onclick = function () {
      if (!find.value) return;
      post('api/replace', body(false)).then(function (r) {
        out.innerHTML = '';
        if (r.code !== 200) { out.appendChild(el('p', 'rv-hint', r.body.error)); return; }
        r.body.hits.forEach(function (h) {
          var row = el('div', 'rv-mark');
          row.appendChild(el('span', 'rv-quote', (isLayer(h) ? h.page : numberOf(h) + '  ' + h.page) + (D.langs.length > 1 ? '　' + h.lang : '') + (h.cell ? '　' + h.cell : '')));
          row.appendChild(el('p', 'rv-hint', '「' + clip(h.old, 60) + '」'));
          out.appendChild(row);
        });
        if (!r.body.hits.length) { out.appendChild(el('p', 'rv-hint', t('没找到', 'Nothing found'))); return; }
        var ok = el('button', 'rv-btn rv-main', t('换掉这 ' + r.body.hits.length + ' 处', 'Replace these ' + r.body.hits.length));
        ok.onclick = function () {
          if (blocked()) return;
          post('api/replace', body(true)).then(function (w) {
            if (w.code !== 200) { D.toast(w.body.error, 5000); return; }
            if (w.body.token) D.applied[w.body.token] = 1;
            reloadOnHistory();
          });
        };
        out.appendChild(ok);
      });
    };
    [find, to].forEach(function (i) { i.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter') go.onclick(); }; });
    return form;
  }


  var Q = new URLSearchParams(location.search), PT_PER_PX = 0.5, startAt = location.hash;
  var view = 'show', cameFromEdit = false, tab = 0, lastList = null, tipTimer, state = { unsaved: 0, failed: 0, pages: {} }, editPanes = { nt: true, rv: false };
  function $(id) { return document.getElementById(id); }
  function has(c) { return document.body.classList.contains(c); }
  function full() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
  function typing() { return !!cur; }
  function press(id) { return function () { var b = $(id); if (b) b.click(); }; }
  function relayout() { setTimeout(function () { D.fit(); refresh(); }, 60); }
  function openRight(k, focus) {
    if (!D.right) return;
    D.right.open(k);
    setTimeout(function () { D.fit(); refresh(); var i = focus && document.querySelector('#rv .ed-replace input'); if (i) i.focus(); }, 60);
  }
  function right(k) { return function () { openRight(k); }; }
  function toggleRight(k) { if (has('rv-open')) { $('rvb').click(); relayout(); } else openRight(k); }
  function toggleNotes() { if (D.setNotes) D.setNotes(!has('nt-open')); relayout(); }
  function toggleGuides() { document.body.classList.toggle('guides'); }
  function openHistory() { openRight('hi', true); }
  function say(msg) { tip(msg); D.toast(msg, 3500); }
  function tip(msg) { clearTimeout(tipTimer); tipEl.textContent = msg; tipTimer = setTimeout(function () { tipEl.textContent = ''; }, 4000); }
  function pickColour(btn) {
    var sec = D.current().el;
    under(btn, COLOURS.map(function (name) { return [name, function () { colour(name); }, getComputedStyle(sec).getPropertyValue('--' + name).trim()]; }).concat([['去掉颜色', function () { colour(''); }, '']]));
  }
  function fmt(label, cls, run, title, on) { return { label: label, cls: cls, run: run, when: typing, title: title, on: on }; }
  function onPages() { return !masterOn; }
  function onLayout() { return masterOn && D.current().el.getAttribute('data-layer') === 'layout'; }
  function rowOf(sec) { return rows().filter(function (r) { return r._s === sec; })[0] || null; }
  function rename(row) {
    if (!row || naming || row._s.getAttribute('data-layer') !== 'layout') return;
    if (cur) commit();
    var label = row.querySelector('.sh-lname'), was = row._s.getAttribute('data-name'), input = el('input');
    input.value = was;
    var seen = input.value;
    label.textContent = '';
    label.appendChild(input);
    naming = function (keep) {
      var now = input.value.trim();
      naming = null;
      label.textContent = layerName(row._s);
      if (keep && now !== seen) act([{ file: DECK_FILE, layout: was, op: 'rename', value: now }]);
    };
    input.onkeydown = function (e) {
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault();
      naming(e.key === 'Enter');
      left.focus();
    };
    input.onblur = function () { if (naming) naming(true); };
    input.onmousedown = function (e) { e.stopPropagation(); };
    input.focus();
    input.select();
  }
  function make(op) {
    if (cur) commit();
    if (naming) naming(true);
    var source = whereOf(D.current().el).layout, name = freeName(op, source, layoutNames()), o = { file: DECK_FILE, op: op, value: name };
    if (source != null) o.layout = source;
    act([o]);
    aim = { layout: name };
    if (op === 'layout-add') aim.then = function () { rename(rowOf(D.current().el)); };
  }
  function addLayout() { make('layout-add'); }
  function copyLayout() { make('layout-copy'); }
  function dropLayout() {
    if (cur) commit();
    if (naming) naming(true);
    var name = whereOf(D.current().el).layout, on = pagesOn(name);
    if (on.length) { say('第 ' + on.join('、') + ' 页在用「' + name + '」，删不了。先给' + (on.length > 1 ? '它们' : '它') + '换版式'); return; }
    act([{ file: DECK_FILE, layout: name, op: 'layout-del' }]);
  }
  function usedBy(name) { var on = pagesOn(name); return on.length ? '第 ' + on.join('、') + ' 页在用' : '没有页面在用'; }
  function pickLayout(btn) {
    var c = D.current(), w = whereOf(c.el), raw = work[w.file] || raws[w.file] || {};
    var now = typeof raw.layout === 'string' ? raw.layout : null;
    under(btn, layoutNames().concat([null]).map(function (name) {
      return [(name === now ? '✓ ' : '　') + (name === null ? '无' : name), function () { if (name !== now) act([{ file: w.file, lang: c.lang, op: 'layout', value: name }]); }];
    }));
    [].forEach.call(menu.children, function (b) { if (b.textContent.charAt(0) === '✓') b.scrollIntoView({ block: 'nearest' }); });
  }

  var top = el('div'), left = el('div'), status = el('div');
  top.id = 'sh-top';
  left.id = 'sh-left';
  status.id = 'sh-status';
  left.tabIndex = 0;
  var TABS = [
    ['开始', [
      ['撤销', [{ label: '↶ 撤销', title: '撤销（⌘Z）', run: undo }, { label: '↷ 重做', title: '重做（⇧⌘Z）', run: redo }]],
      ['页', [{ label: '新建页', title: '在这一页后面新建一页（缩略图栏里按回车）', run: newPageDlg, when: onPages }, { label: '复制页', title: '复制选中的页，放在后面（缩略图栏里 ⌘D）', run: function () { copyPages(); }, when: onPages },
        { label: '隐藏页', title: '放映和导出时跳过选中的页，再点一次取消隐藏', run: function () { hidePages(); }, on: function () { return !masterOn && chosen().every(hiddenPage); }, when: onPages }]],
      ['版式', [{ label: '版式 ▾', title: '给这一页换版式', run: pickLayout, when: onPages },
        { label: '新建', title: '在这个版式后面新建一个空版式', run: addLayout, when: function () { return masterOn; } }, { label: '复制', title: '复制这个版式', run: copyLayout, when: onLayout },
        { label: '重命名', title: '给这个版式改名', run: function () { rename(rowOf(D.current().el)); }, when: onLayout }, { label: '删除', title: '删除这个版式', run: dropLayout, when: onLayout }]],
      ['字', [fmt('B', 'sh-b', bold, '加粗（⌘B）', isBold), fmt('I', 'sh-i', italic, '斜体（⌘I）', isItalic), { label: 'U', cls: 'sh-u', run: underline, when: function () { return typing() && !isLink(); }, title: '下划线（⌘U）', on: function () { return !isLink() && isUnder(); } }, fmt('x²', '', sup, '上标', isSupNow), fmt('链接', '', askLink, '给选中的字加链接', isLink), fmt('A 颜色 ▾', '', pickColour, '给选中的字上色')]],
      ['填充', [{ label: '填充 ▾', title: '给选中的框、形状或一段字换底色', run: pickFill, when: function () { return fillable(picked()).length > 0; } }]],
      ['对齐', [{ label: '对齐 ▾', title: '选中两样以上：靠左、靠右、居中；三样以上能等距', run: pickAlign, when: function () { return picked().length >= 2; } },
        { label: '自动对齐', title: '拖动和改大小时自动贴线。按住 ⌥ 拖，这一次不贴', run: toggleSnap, on: function () { return snapOn; } }]],
      ['段落', [{ label: '加一条', title: '在这一条下面加一条。打字时按回车也行', run: addLine, when: function () { return !!(cur && typingPara()); } },
        { label: '删这一条', title: '删掉光标所在的这一条', run: dropLine, when: function () { return !!(cur && typingPara()); } }]],
      ['查找', [{ label: '查找替换', title: '查找替换（⌘F）', run: openHistory }]]
    ]],
    ['插入', [
      ['页', [{ label: '新建页', run: newPageDlg, when: onPages }]],
      ['图片', [{ label: '换图', title: '选中一张图再点；双击图片也行', run: function () { var n = one(); if (!n || kindOf(n) !== 'image') tip('先点一下要换的那张图'); else pickImage(n); } }]],
      ['表格', [{ label: '加一行', title: '在光标所在的这一行下面加一行', run: function () { cellRow('row-add'); }, when: function () { return !!typingCell(); } },
        { label: '删一行', title: '删掉光标所在的这一行', run: function () { cellRow('row-del'); }, when: function () { return !!typingCell(); } }]]
    ]],
    ['设计', [
      ['版面', [{ label: '出血线', run: toggleGuides, on: function () { return has('guides'); } }]]
    ]],
    ['放映', [
      ['开始放映', [{ label: '从头放', title: '从头放映（⇧⌘↩）', run: function () { play(true); }, when: onPages }, { label: '从这一页放', title: '从这一页放映（⌘↩）', run: function () { play(false); }, when: onPages }]],
      ['讲的人', [{ label: '讲者视图', run: function () { var b = document.querySelector('#nt .nt-btn'); if (b) b.click(); }, when: function () { return !!$('nt') && onPages(); } }]]
    ]],
    ['审阅', [
      ['批注', [{ label: '新建批注', title: '新建批注（⇧⌘M）。选中了东西就挂在它上面；没选就点页面上一处或拖一个框（C）', run: function () { D.newComment(); }, on: function () { return has('rv-pick'); }, when: onPages },
        { label: '批注栏', title: '显示或收起右栏', run: function () { toggleRight('rv'); }, on: function () { return has('rv-open'); } }]],
      ['历史', [{ label: '改动历史和存档', run: right('hi') }]]
    ]],
    ['视图', [
      ['视图', [{ label: '编辑', on: onPages, run: function () { leaveMaster(); } }, { label: '总览', title: '总览（O）', run: press('ovb'), when: onPages }, { label: '放映', title: '从这一页放映（⌘↩）', run: function () { play(false); }, when: onPages },
        { label: '母版', title: '母版视图（M）：看和改母版、各个版式', run: toggleMaster, on: function () { return masterOn; } }]],
      ['显示', [{ label: '讲稿栏', title: '讲稿栏（N）', run: toggleNotes, on: function () { return has('nt-open'); }, when: function () { return !!$('ntb') && onPages(); } },
        { label: '右栏', title: '显示或收起右栏', run: function () { toggleRight('rv'); }, on: function () { return has('rv-open'); } },
        { label: '出血线', title: '出血线（G）', run: toggleGuides, on: function () { return has('guides'); } }]],
      ['帮助', [{ label: '快捷键', title: '快捷键说明（?）', run: help }]]
    ]]
  ];
  function button(c) {
    var b = keep(el('button', 'sh-cmd' + (c.cls ? ' ' + c.cls : ''), c.label));
    b.title = c.title || c.label;
    b.onclick = function () {
      if (b.hasAttribute('disabled')) return;
      c.run(b);
      marks();
      setTimeout(refresh, 0);
    };
    b._c = c;
    return b;
  }

  var title = el('div', 'sh-title'), tabs = el('div', 'sh-tabs'), ribbon = el('div', 'sh-ribbon');
  var nameEl = el('span', 'sh-name'), saveB = keep(el('button', 'sh-pill', '保存')), saveEl = keep(el('button', 'sh-save', '已保存'));
  var whoEl = el('input'), verP = el('button', 'sh-pill'), langP = el('button', 'sh-pill');
  var undoB = keep(el('button', 'sh-icon', '↶')), redoB = keep(el('button', 'sh-icon', '↷')), goB = el('button', 'sh-pill sh-go', '▶ 放映');
  whoEl.placeholder = '你的名字';
  whoEl.title = '改动记录里写是谁改的。记在这台电脑的浏览器里';
  try { whoEl.value = localStorage.getItem(NAME) || ''; } catch (e) {}
  whoEl.onchange = function () { try { localStorage.setItem(NAME, whoEl.value.trim().slice(0, 40)); } catch (e) {} };
  whoEl.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') whoEl.blur(); };
  saveB.title = '保存（⌘S）：没保存的改动写进文件';
  saveB.onclick = save;
  saveEl.onclick = function () {
    under(saveEl, [['保存　⌘S', state.unsaved ? save : ''],
      state.unsaved ? twice('放弃 ' + state.unsaved + ' 处没保存的改动', '再点一次：这 ' + state.unsaved + ' 处改动就没了', discard) : ['放弃没保存的改动', '']]);
  };
  verP.title = '换给谁看（V）';
  verP.onclick = function () { if ($('verb')) $('verb').click(); refresh(); };
  langP.onclick = function () { if ($('lang')) $('lang').click(); };
  undoB.title = '撤销（⌘Z）';
  undoB.onclick = undo;
  redoB.title = '重做（⇧⌘Z）';
  redoB.onclick = redo;
  goB.title = '从这一页放映（⌘↩）';
  goB.onclick = function () { play(false); };
  [nameEl, saveB, saveEl, undoB, redoB, el('span', 'sh-gap'), whoEl, verP, langP, goB].forEach(function (n) { title.appendChild(n); });
  TABS.forEach(function (tb, k) {
    var b = el('button', '', tb[0]);
    b.onclick = function () { tab = k; drawRibbon(); };
    tabs.appendChild(b);
  });
  [title, tabs, ribbon].forEach(function (n) { top.appendChild(n); });
  function drawRibbon() {
    [].forEach.call(tabs.children, function (b, k) { b.classList.toggle('on', k === tab); });
    ribbon.innerHTML = '';
    TABS[tab][1].forEach(function (g) {
      var box = el('div', 'sh-group'), row = el('div', 'sh-cmds');
      g[1].forEach(function (c) { row.appendChild(button(c)); });
      box.appendChild(row);
      box.appendChild(el('div', 'sh-gname', g[0]));
      ribbon.appendChild(box);
    });
    refresh();
  }

  var pageEl = el('span'), tipEl = el('span', 'sh-tip'), notesB = el('button', 'sh-chk', '讲稿栏'), rightB = el('button', 'sh-chk', '批注'), seg = el('span', 'sh-seg'), zoomEl = el('span', 'sh-zoom');
  var vEdit = el('button', 'on', '编辑'), vOv = el('button', '', '总览'), vShow = el('button', '', '放映'), helpB = el('button', 'sh-help', '? 快捷键');
  notesB.title = '显示或收起页面下面的讲稿栏（N）';
  notesB.onclick = toggleNotes;
  rightB.title = '显示或收起右栏';
  rightB.onclick = function () { toggleRight('rv'); };
  vEdit.title = '现在在编辑视图';
  vEdit.onclick = function () { leaveMaster(); };
  vOv.title = '总览：所有页排在一起（O）';
  vOv.onclick = press('ovb');
  vShow.title = '从这一页放映（⌘↩），Esc 回来';
  vShow.onclick = function () { play(false); };
  zoomEl.title = '缩放：适应窗口，跟着窗口大小变。100% 是转成 PPT 后的实际大小';
  helpB.title = '快捷键说明（?）';
  helpB.onclick = function (e) { e.stopPropagation(); help(); };
  [vEdit, vOv, vShow].forEach(function (b) { seg.appendChild(b); });
  [pageEl, tipEl, el('span', 'sh-gap'), notesB, rightB, el('i', 'sh-sep'), seg, el('i', 'sh-sep'), zoomEl, helpB].forEach(function (n) { status.appendChild(n); });

  var io = window.IntersectionObserver ? new IntersectionObserver(function (items) {
    items.forEach(function (it) { if (it.isIntersecting && !it.target._done) paint(it.target); });
  }, { root: left, rootMargin: '400px' }) : null;
  function rows() { return [].filter.call(left.children, function (r) { return r._s; }); }
  function paint(row) {
    var box = row.lastChild, c = row._s.cloneNode(true);
    c.classList.remove('on');
    [].forEach.call(c.querySelectorAll('[contenteditable],.ed-cur'), function (n) { n.removeAttribute('contenteditable'); n.classList.remove('ed-cur'); });
    box.innerHTML = '';
    box.appendChild(c);
    row._done = true;
  }
  function whoName(list) { var v = (D.versions || []).filter(function (x) { return list.indexOf(x.audience) >= 0; })[0]; return '只给' + (v ? v.name.zh || v.id : list.join('、')); }
  function buildThumbs() {
    var list = D.list();
    lastList = list;
    if (io) io.disconnect();
    left.innerHTML = '';
    list.forEach(function (s, k) {
      var f = s.getAttribute('data-page-for'), layer = s.getAttribute('data-layer');
      var row = el('div', 'sh-th' + (layer ? ' sh-layer' + (layer === 'layout' ? ' sh-sub' : '') : '') + (state.pages[whereKey(whereOf(s))] ? ' dirty' : '') + (D.inVersion && !D.inVersion(s) ? ' off' : ''));
      row.appendChild(el('i', '', layer ? '' : k + 1));
      if (layer) row.appendChild(el('b', 'sh-lname', layerName(s)));
      if (layer === 'layout') {
        row.lastChild.ondblclick = function () { rename(row); };
        row.onmouseenter = function () { row.title = usedBy(s.getAttribute('data-name')); };
      }
      if (layer) row.oncontextmenu = function (e) {
        e.preventDefault();
        if (naming) naming(true);
        D.show(D.list().indexOf(s));
        openMenu(e.clientX, e.clientY, [['新建版式', addLayout]].concat(layer === 'layout' ? [['复制版式', copyLayout], ['重命名版式', function () { rename(rowOf(D.current().el)); }], ['删除版式', dropLayout]] : []));
      };
      if (f) row.appendChild(el('b', 'sh-tag', whoName(f.split(' '))));
      row.appendChild(el('div'));
      row._s = s;
      row.onmousedown = layer ? function (e) {
        if (e.button) return;
        e.preventDefault();
        if (cur) commit();
        left.focus();
        D.show(D.list().indexOf(s));
      } : function (e) { thumbDown(e, row); };
      if (!layer) row.oncontextmenu = function (e) { e.preventDefault(); pageMenu(e, s); };
      left.appendChild(row);
      if (io) io.observe(row); else paint(row);
    });
    left.appendChild(dropLine);
    markCur();
    counts();
  }
  function counts() {
    rows().forEach(function (r) {
      var n = D.commentCount ? D.commentCount(r._s.getAttribute('data-page')) : 0;
      if (n) r.setAttribute('data-c', n); else r.removeAttribute('data-c');
    });
  }
  function markCur() {
    var i = D.current().index, here = D.current().el.getAttribute('data-file');
    if (picks.indexOf(here) < 0) picks = [here];
    rows().forEach(function (r, k) {
      r.classList.toggle('cur', k === i);
      r.classList.toggle('pick', !masterOn && picks.length > 1 && picks.indexOf(r._s.getAttribute('data-file')) >= 0);
    });
    var c = rows()[i];
    if (c && c.scrollIntoView) c.scrollIntoView({ block: 'nearest' });
  }
  document.addEventListener('deck:comments', counts);

  var dropLine = el('div', 'sh-dropline'), dlg = el('div');
  dlg.id = 'sh-dlg';
  document.body.appendChild(dlg);
  function filesNow() { return pagesNow().map(function (p) { return p.file; }); }
  function chosen() { var here = D.current().el.getAttribute('data-file'); return filesNow().filter(function (f) { return f === here || picks.indexOf(f) >= 0; }); }
  function pageOf(file) { var list = pagesNow(); return list[indexIn(list, file)]; }
  function hiddenPage(file) { var p = pageOf(file); return !!p && p.hidden; }
  function numbers(files, list) { return files.map(function (f) { return indexIn(list, f) + 1; }).join('、'); }
  function goPage(file) { showAt({ file: file }, D.current().lang); }
  function thumbDown(e, row) {
    if (e.button) return;
    e.preventDefault();
    if (cur) commit();
    select(null);
    left.focus();
    var file = row._s.getAttribute('data-file'), all = filesNow();
    if (e.metaKey || e.ctrlKey) {
      if (picks.indexOf(file) < 0) { picks.push(file); pickFrom = file; goPage(file); }
      else if (picks.length > 1) {
        picks = picks.filter(function (f) { return f !== file; });
        if (D.current().el === row._s) goPage(picks[picks.length - 1]);
      }
      markCur();
      return;
    }
    if (e.shiftKey && pickFrom && all.indexOf(pickFrom) >= 0) {
      var a = all.indexOf(pickFrom), b = all.indexOf(file);
      picks = all.slice(Math.min(a, b), Math.max(a, b) + 1);
      goPage(file);
      markCur();
      return;
    }
    follow(e, function () { return dragPages(file); }, function () { pickOnly(file); });
  }
  function pickOnly(file) { picks = [file]; pickFrom = file; goPage(file); markCur(); }
  function dragPages(file) {
    if (picks.indexOf(file) < 0) pickOnly(file);
    var moving = chosen(), at = -1, done = false;
    document.body.classList.add('sh-paging');
    function stop() { done = true; dropLine.style.display = 'none'; document.body.classList.remove('sh-paging'); cancelDrag = null; }
    cancelDrag = stop;
    return {
      move: function (ev) {
        if (done) return;
        var list = rows(), box = left.getBoundingClientRect(), y = ev.clientY;
        if (y < box.top + 30) left.scrollTop -= 12; else if (y > box.bottom - 30) left.scrollTop += 12;
        at = list.length;
        for (var j = 0; j < list.length; j++) { var r = list[j].getBoundingClientRect(); if (y < r.top + r.height / 2) { at = j; break; } }
        var edge = at < list.length ? list[at].getBoundingClientRect().top : list[list.length - 1].getBoundingClientRect().bottom;
        dropLine.style.cssText = 'display:block;top:' + (edge - box.top + left.scrollTop - 1) + 'px';
      },
      end: function () {
        if (done) return;
        stop();
        if (at >= 0) dropPages(moving, at);
      }
    };
  }
  function pageMenu(e, s) {
    var file = s.getAttribute('data-file');
    if (picks.indexOf(file) < 0) pickOnly(file);
    left.focus();
    var files = chosen(), many = files.length > 1 ? '这 ' + files.length + ' 页' : '这一页';
    openMenu(e.clientX, e.clientY, [['从这一页放映', function () { play(false); }], ['新建页', function () { blankPage(layoutHere()); }], ['复制' + many, function () { copyPages(); }],
      [(files.every(hiddenPage) ? '取消隐藏' : '隐藏') + many, function () { hidePages(); }], ['删除' + many, deletePages]]);
  }
  function dupNames(list) {
    var seen = {}, out = '';
    list.forEach(function (p, k) { if (!out && seen[p.name] != null) out = '第 ' + (seen[p.name] + 1) + ' 页和第 ' + (k + 1) + ' 页都叫 ' + p.name + '，先改掉一个名字'; else if (seen[p.name] == null) seen[p.name] = k; });
    return out;
  }
  function emptyIn(list) {
    var gone = (D.versions || []).filter(function (v) { return !list.some(function (p) { return !p.hidden && (!p.for || p.for.indexOf(v.audience) >= 0); }); });
    return gone.length ? '这样' + gone.map(function (v) { return '「' + (v.name.zh || v.id) + '」'; }).join('') + '就一页都不剩了，没做' : '';
  }
  function layOut(list, steps, msg) {
    var why = dupNames(pagesNow()) || (!list.length ? '至少要留一页，最后一页不能删' : '') || emptyIn(list);
    if (why) { say(why); return false; }
    act(steps);
    tip(msg);
    return true;
  }
  function hidePages(files) {
    files = files || chosen();
    var list = pagesNow(), on = !files.every(hiddenPage), turning = files.filter(function (f) { return hiddenPage(f) !== on; });
    if (!on) {
      var lacks = turning.map(function (f) { return D.langs.filter(function (l) { return !isObj((work[f] || raws[f] || {})[l]); })[0]; }).filter(Boolean)[0];
      if (lacks) { say('这一页没有' + (/^zh/.test(lacks) ? '中文' : /^en/.test(lacks) ? '英文' : lacks) + '，取消隐藏以后整份稿子拼不出来，先让 AI 补上'); return; }
    }
    turning.forEach(function (f) { list[indexIn(list, f)].hidden = on; });
    layOut(list, turning.map(function (f) { return { file: f, op: on ? 'page-hide' : 'page-show' }; }), (on ? '隐藏了' : '取消隐藏了') + '第 ' + numbers(files, list) + ' 页，⌘Z 能撤销');
  }
  function deletePages() {
    var files = chosen(), list = pagesNow();
    layOut(list.filter(function (p) { return files.indexOf(p.file) < 0; }), files.map(function (f) { return { file: f, op: 'page-del' }; }), '删掉了第 ' + numbers(files, list) + ' 页，保存以后才真删；⌘Z 能撤销');
  }
  function reorder(files, list) {
    var order = list.map(function (p) { return p.file; });
    if (same(order, filesNow())) return;
    layOut(list, [{ file: files[0], op: 'page-order', moved: files, value: order }], '挪到了第 ' + numbers(files, list) + ' 页，⌘Z 能撤销');
  }
  function movePages(by) {
    var list = pagesNow(), files = chosen(), at = files.map(function (f) { return indexIn(list, f); });
    if (by < 0 ? at[0] === 0 : at[at.length - 1] === list.length - 1) { tip(by < 0 ? '已经在最前面了' : '已经在最后面了'); return; }
    (by < 0 ? at : at.slice().reverse()).forEach(function (i) {
      var j = i + by;
      if (j < 0 || j >= list.length || files.indexOf(list[j].file) >= 0) return;
      var x = list[i]; list[i] = list[j]; list[j] = x;
    });
    reorder(files, list);
  }
  function dropPages(files, at) {
    var list = pagesNow(), held = function (p) { return files.indexOf(p.file) >= 0; }, rest = function (part) { return part.filter(function (p) { return !held(p); }); };
    reorder(files, rest(list.slice(0, at)).concat(list.filter(held), rest(list.slice(at))));
  }
  function newPage(base, also) {
    var used = taken.concat(pagesNow().map(function (p) { return p.name; }), Object.keys(stash).map(nameIn), also), name = base, k = 1;
    while (used.indexOf(name) >= 0) name = base + '-' + (++k);
    also.push(name);
    return 'pages/00-' + name + '.forge';
  }
  function copyPages(files) {
    files = files || chosen();
    var list = pagesNow(), after = files[files.length - 1], also = [], steps = files.map(function (f) {
      var o = { file: newPage(nameIn(f), also), op: 'page-copy', of: f, after: after };
      after = o.file;
      return o;
    });
    landing = steps.map(function (o) { return o.file; });
    if (!layOut(list, steps, '复制了 ' + files.length + ' 页，⌘Z 能撤销')) landing = null;
  }
  function layoutHere() { var p = pageOf(D.current().el.getAttribute('data-file')); return p ? p.layout : null; }
  function blankPage(layout) {
    var o = { file: newPage('page', []), op: 'page-add', after: D.current().el.getAttribute('data-file'), value: layout };
    landing = [o.file];
    if (!layOut(pagesNow(), [o], '新建了一页空白页，⌘Z 能撤销')) landing = null;
  }
  function closeDlg() { dlg.classList.remove('open'); dlg.innerHTML = ''; }
  dlg.onmousedown = function (e) { if (e.target === dlg) closeDlg(); };
  function dialog(name, build) {
    var card = el('div', 'sh-dcard'), head = el('div', 'sh-dhead'), body = el('div', 'sh-dbody'), foot = el('div', 'sh-dfoot'), x = el('button', 'sh-x', '×'), cancel = el('button', 'sh-pill', '取消');
    head.appendChild(el('b', '', name));
    x.onclick = cancel.onclick = closeDlg;
    head.appendChild(x);
    [head, body, foot].forEach(function (n) { card.appendChild(n); });
    dlg.innerHTML = '';
    dlg.appendChild(card);
    dlg.classList.add('open');
    build(body, foot);
    foot.appendChild(cancel);
  }
  function layoutPic(name) {
    var pic = el('span', 'sh-pic'), sec = [].filter.call(layersIn(D.current().lang), function (s) { return name === null ? s.getAttribute('data-layer') === 'master' : s.getAttribute('data-name') === name; })[0];
    pic.style.aspectRatio = D.size.join('/');
    if (sec) pic.appendChild(sec.cloneNode(true));
    return pic;
  }
  function newPageDlg() {
    if (cur) commit();
    dialog('新建页', function (body, foot) {
      var grid = el('div', 'sh-lay'), now = layoutHere(), copyOne = el('span', 'sh-pic sh-copy'), i = el('i'), go = el('button', 'sh-pill sh-go', '新建');
      i.style.cssText = 'left:6%;top:8%;width:88%;height:84%';
      copyOne.appendChild(i);
      function add(label, pic, on, run) {
        var b = el('button', on ? 'on' : '');
        b.appendChild(pic);
        b.appendChild(el('span', '', label));
        b._run = run;
        b.onclick = function () { [].forEach.call(grid.children, function (o) { o.classList.toggle('on', o === b); }); go.focus(); };
        grid.appendChild(b);
      }
      add('复制这一页', copyOne, false, function () { copyPages([D.current().el.getAttribute('data-file')]); });
      layoutNames().concat([null]).forEach(function (name) { add(name === null ? '无' : name, layoutPic(name), name === now, function () { blankPage(name); }); });
      body.appendChild(grid);
      go.onclick = function () { var run = grid.querySelector('.on')._run; closeDlg(); left.focus(); run(); };
      foot.appendChild(go);
      [].forEach.call(grid.querySelectorAll('.sh-pic > .slide'), function (s) { s.style.setProperty('--k', s.parentNode.clientWidth / D.size[0]); });
      grid.querySelector('.on').scrollIntoView({ block: 'nearest' });
      go.focus();
    });
  }

  function refresh() {
    if (view !== 'edit') return;
    var c = D.current(), list = D.list();
    nameEl.textContent = D.titles[c.lang];
    pageEl.textContent = masterOn ? '母版视图　' + layerTitle(c.el) : '第 ' + (c.index + 1) + ' 页，共 ' + list.length + ' 页';
    [goB, vOv, vShow, notesB].forEach(function (b) { b.toggleAttribute('disabled', masterOn); });
    vEdit.classList.toggle('on', !masterOn);
    verP.style.display = $('verb') ? '' : 'none';
    if ($('verb')) verP.textContent = '给谁看：' + $('verb').textContent;
    langP.style.display = D.langs.length > 1 ? '' : 'none';
    langP.textContent = '语言：' + D.langs.map(function (l) { return /^zh/.test(l) ? '中文' : l.toUpperCase(); }).join(' / ');
    langP.title = '现在是' + (/^zh/.test(c.lang) ? '中文' : c.lang.toUpperCase()) + '，点一下换（L）';
    notesB.classList.toggle('on', has('nt-open') && !has('v-nonotes'));
    notesB.style.display = $('ntb') ? '' : 'none';
    rightB.classList.toggle('on', has('rv-open'));
    rightB.style.display = $('rvb') ? '' : 'none';
    var m = /scale\(([\d.]+)\)/.exec(stage.style.transform || '');
    zoomEl.textContent = m ? Math.round(m[1] / PT_PER_PX * 100) + '%' : '';
    marks();
    placeBox();
  }
  function marks() {
    if (view !== 'edit') return;
    [].forEach.call(ribbon.querySelectorAll('.sh-cmd'), function (b) {
      var k = b._c, off = k.when && !k.when();
      if (off) b.setAttribute('disabled', ''); else b.removeAttribute('disabled');
      b.classList.toggle('on', !!(k.on && k.on()));
    });
  }
  document.addEventListener('selectionchange', function () { if (cur) marks(); });
  document.addEventListener('deck:dirty', function (e) {
    var d = state = e.detail, rest = d.unsaved - d.failed;
    setTimeout(refresh, 0);
    saveEl.textContent = d.saving ? '正在保存…' : d.failed ? d.failed + ' 处没存上' + (rest ? '，' + rest + ' 处没保存' : '') : d.unsaved ? '有 ' + d.unsaved + ' 处没保存' : '已保存';
    saveEl.setAttribute('data-s', d.saving ? 'saving' : d.failed ? 'failed' : d.unsaved ? 'dirty' : 'ok');
    saveB.classList.toggle('sh-need', d.unsaved > 0);
    rows().forEach(function (r) { r.classList.toggle('dirty', !!d.pages[whereKey(whereOf(r._s))]); });
  });

  var PASS = { v: '换给谁看', l: '换语言', c: '新建批注', n: '讲稿栏', g: '出血线', o: '总览' };
  function help() {
    var kbp = $('kbp'), list = [['点一下', '选中一块：框、字、图、表格、线。组里的东西再点一下选中它'], ['双击字', '进去打字'], ['⇧ 点', '多选'], ['从空白处拉框', '框住的整块都选上，按住 ⇧ 是加选'],
      ['Esc', '打字时：退出打字。选中时：什么都不选'], ['回车', '选中一块字时进去打字并全选'],
      ['拖', '按住没选中的东西拖，动的是它所在的整块；按住选中的拖，选中几样就一起动；打字时拖虚线框的边，动的是这一块。靠近别的块的边、中线和出血线会吸过去，出红线。拖到一半按 Esc 不挪了。选中后拖八个圆点改大小，图片拖四个角保持比例；线拖两头'],
      ['对齐', '选中两样以上，点「开始」里的「对齐 ▾」：左右上下、居中；三样以上能等距'], ['⌥ 拖', '这一次不自动贴线；「开始」里的「自动对齐」能一直关掉'], ['方向键', '选中时：挪 1 磅，按住 Shift 挪 10 磅'], ['Delete　退格', '选中时：删掉选中的，⌘Z 能撤销'], ['双击图片', '换一张图；把图片文件拖到图上也行'],
      ['⌘S', '保存'], ['⌘Z　⇧⌘Z', '撤销、重做'], ['⌘B　⌘I　⌘U', '加粗、斜体、下划线'], ['⌘F', '查找替换和改动历史'],
      ['⇧⌘M', '新建批注：挂在选中的东西或选中的字上'], ['回车（打字时）', '从光标处拆出新的一段，列表里多一条。表格格子里是换行'], ['⇧回车', '打字时换行'],
      ['↑　↓', '没选中时：上一页、下一页'], ['⌘↩　⇧⌘↩', '从这一页放映、从头放映；Esc 回来'], ['M', '母版视图：看和改母版、各个版式。再按 M 或 Esc 回来']];
    Object.keys(PASS).forEach(function (k) { if (k !== 'l' || D.langs.length > 1) list.push([k.toUpperCase(), '没选中时：' + PASS[k]]); });
    if (kbp.classList.contains('open')) { kbp.classList.remove('open'); return; }
    kbp.innerHTML = '';
    kbp.appendChild(el('b', '', '编辑视图的快捷键'));
    list.forEach(function (r) { var p = el('p'); p.appendChild(el('kbd', '', r[0])); p.appendChild(el('span', '', r[1])); kbp.appendChild(p); });
    kbp.classList.add('open');
  }

  function setView(v) {
    if (v === 'show' && view === 'edit') {
      editPanes = { nt: has('nt-open'), rv: has('rv-open') };
      if (D.setNotes) D.setNotes(false);
      if (editPanes.rv) $('rvb').click();
    }
    view = v;
    document.body.classList.toggle('sh', v === 'edit');
    if (D.restep) D.restep();
    if (D.refilter) D.refilter();
    if (v === 'edit') {
      cameFromEdit = false;
      if (D.setNotes && !has('v-nonotes')) D.setNotes(editPanes.nt);
      if (editPanes.rv && !has('rv-open') && $('rvb')) $('rvb').click();
      buildThumbs();
      drawRibbon();
    } else {
      if (cur) commit();
      menu.classList.remove('open');
      closeDlg();
    }
    D.fit();
    placeBox();
    if (D.right) D.right.redraw();
    setTimeout(function () { D.fit(); refresh(); }, 80);
  }
  function layerName(sec) { return sec.getAttribute('data-layer') === 'layout' ? sec.getAttribute('data-name') : '母版'; }
  function layerTitle(sec) { return sec.getAttribute('data-layer') === 'layout' ? '版式「' + sec.getAttribute('data-name') + '」' : '母版'; }
  function layerIndex(w, lang, or) {
    var list = layersIn(lang);
    for (var k = 0; k < list.length; k++) if (sameWhere(whereOf(list[k]), w)) return k;
    return or || 0;
  }
  function remember() {
    try { if (masterOn) sessionStorage.setItem(MV, JSON.stringify(addr(whereOf(D.current().el)))); else sessionStorage.removeItem(MV); } catch (e) {}
  }
  function enterMaster(w, lang) {
    if (masterOn || view !== 'edit') return;
    if (cur) commit();
    if ($('ov').classList.contains('open')) $('ovb').click();
    var c = D.current(), file = c.el.getAttribute('data-file'), raw = work[file] || raws[file] || {};
    lang = lang || c.lang;
    w = w || (typeof raw.layout === 'string' ? { file: DECK_FILE, layout: raw.layout } : { file: DECK_FILE });
    cameFrom = c.index;
    mvNotes = has('nt-open');
    if (D.setNotes) D.setNotes(false);
    sels = [];
    masterOn = true;
    document.body.classList.add('sh-master');
    D.layers(true, layerIndex(w, lang));
    if (lang !== D.current().lang) D.show(layerIndex(w, lang), lang);
    remember();
    relayout();
  }
  function leaveMaster(w, lang) {
    if (!masterOn) return;
    if (cur) commit();
    sels = [];
    masterOn = false;
    document.body.classList.remove('sh-master');
    D.layers(false, cameFrom || 0);
    cameFrom = null;
    if (w) showAt(w, lang || D.current().lang);
    if (mvNotes && D.setNotes && !has('v-nonotes')) D.setNotes(true);
    mvNotes = false;
    remember();
    if (D.renumber) D.renumber();
    relayout();
  }
  function toggleMaster() { if (masterOn) leaveMaster(); else enterMaster(); }
  var MV_NO = '母版视图里不能用，按 M 回到普通视图';
  function play(fromStart) {
    if (masterOn) { say(MV_NO); return; }
    cameFromEdit = true;
    setView('show');
    if (fromStart) D.show(0);
    var de = document.documentElement, req = de.requestFullscreen || de.webkitRequestFullscreen;
    if (req && !Q.has('nofs')) try { var r = req.call(de); if (r && r.catch) r.catch(function () {}); } catch (e) {}
  }
  D.viewport = function () {
    if (view !== 'edit') return null;
    var pad = 22, nt = $('nt'), l = left.offsetWidth, t = top.offsetHeight, r = has('rv-open') ? $('rv').offsetWidth : 0;
    var b = status.offsetHeight + (nt && has('nt-open') ? nt.offsetHeight : 0);
    return { x: l + pad, y: t + pad, w: innerWidth - l - r - pad * 2, h: innerHeight - t - b - pad * 2 };
  };
  document.addEventListener('fullscreenchange', function () { if (!full() && view === 'show' && cameFromEdit) setView('edit'); });
  document.addEventListener('deck:show', function () {
    if (view !== 'edit') return;
    var c = D.current();
    var here = whereOf(c.el);
    sels = sels.filter(function (r) { return sameWhere(r, here); }).map(function (r) { return Object.assign(addr(here), { lang: c.lang, id: r.id }); });
    if (masterOn) remember();
    if (D.list() !== lastList) buildThumbs(); else markCur();
    refresh();
  });
  document.addEventListener('deck:version', function () { if (view === 'edit') { buildThumbs(); refresh(); } });
  addEventListener('resize', function () { setTimeout(refresh, 0); });


  var SCALE = 2, BIG = 10, MIN = 4, SNAP = 8, SNAP_KEY = 'deck-forge-snap', snapOn = true, loose = false;
  try { snapOn = localStorage.getItem(SNAP_KEY) !== '0'; } catch (e) {}
  function toggleSnap() { snapOn = !snapOn; try { localStorage.setItem(SNAP_KEY, snapOn ? '1' : '0'); } catch (e) {} }
  var FILLABLE = ['tbox', 'preset', 'path', 'lines'].concat(SHAPES);
  var KEEP_WHY = '这是原件（模板里搬不过来的东西），只能删';
  var sels = [], ghost = {}, stored = [], asked = {}, paints = 0, paintedAt = {}, queued = [], pressing = false, waiting = 0, cancelDrag = null, justDragged = false, checkAfter = [];
  var frameEl = el('div'), marksEl = el('div'), guidesEl = el('div'), guideX = el('i'), guideY = el('i'), lassoEl = el('div');
  frameEl.id = 'sh-box';
  marksEl.id = 'sh-marks';
  guidesEl.id = 'sh-guides';
  lassoEl.id = 'sh-lasso';
  guidesEl.appendChild(guideX);
  guidesEl.appendChild(guideY);
  [frameEl, marksEl, guidesEl, lassoEl].forEach(function (n) { document.body.appendChild(n); });

  function num(v) { return parseFloat(v) || 0; }
  function round(f) { return f.map(function (v) { return Math.round(v * 100) / 100; }); }
  function half(v) { return Math.round(v); }
  function isBlock(n) { return !!n && n.nodeType === 1 && n.classList.contains('b') && n.hasAttribute('data-id'); }
  function kindOf(n) { return n.getAttribute('data-kind'); }
  function refOf(n) { var sec = n.closest('.slide'), r = addr(whereOf(sec)); r.lang = sec.getAttribute('lang'); r.id = n.getAttribute('data-id'); return r; }
  function refKey(r) { return JSON.stringify([r.file, r.layout == null ? null : r.layout, r.lang, r.id]); }
  function nodeAt(r) {
    var sec = slide(r, r.lang);
    return sec ? [].filter.call(sec.querySelectorAll('.b[data-id]'), function (n) { return n.getAttribute('data-id') === r.id && !n.closest(MASTER); })[0] || null : null;
  }
  function visible(n) { return n.getClientRects().length > 0; }
  function picked() { var page = D.current().el; return sels.map(nodeAt).filter(function (n) { return n && page.contains(n) && visible(n); }); }
  function one() { var p = picked(); return p.length === 1 ? p[0] : null; }
  function rawOf(n) { return blockOf(refOf(n)); }
  function hull(fs) {
    fs = fs.filter(Boolean);
    if (!fs.length) return null;
    var l = Math.min.apply(null, fs.map(function (f) { return f[0]; })), t = Math.min.apply(null, fs.map(function (f) { return f[1]; }));
    var r = Math.max.apply(null, fs.map(function (f) { return f[0] + f[2]; })), b = Math.max.apply(null, fs.map(function (f) { return f[1] + f[3]; }));
    return [l, t, r - l, b - t];
  }
  function loosePath(n) {
    var b = /^(path|lines)$/.test(kindOf(n)) && rawOf(n), d = b && n.querySelector(':scope > svg > path');
    if (!d || Array.isArray(b.bbox) && b.bbox.length === 4 || ['left', 'top', 'width', 'height'].every(function (k) { return typeof b[k] === 'number'; })) return null;
    var v = (d.getAttribute('d').match(/-?[\d.]+(?:e-?\d+)?/gi) || []).map(Number), xs = v.filter(function (_, k) { return k % 2 === 0; }), ys = v.filter(function (_, k) { return k % 2; });
    if (!xs.length) return null;
    var x = Math.min.apply(null, xs), y = Math.min.apply(null, ys);
    return [x, y, Math.max.apply(null, xs) - x, Math.max.apply(null, ys) - y];
  }
  function drawn(n) {
    var free = loosePath(n);
    if (free) return free;
    if (n.style.width !== '') return [num(n.style.left) / SCALE, num(n.style.top) / SCALE, num(n.style.width) / SCALE, num(n.style.height) / SCALE];
    return hull([].filter.call(n.children, isBlock).map(drawn));
  }
  function own(n) { var g = ghost[refKey(refOf(n))]; return g ? g.slice() : drawn(n); }
  function origin(n) {
    var x = 0, y = 0;
    for (var p = n.parentElement; p && !p.classList.contains('slide'); p = p.parentElement) if (p.classList.contains('b')) { x += num(p.style.left) / SCALE; y += num(p.style.top) / SCALE; }
    return [x, y];
  }
  function frame(n) { var f = own(n), o = origin(n); return f && [f[0] + o[0], f[1] + o[1], f[2], f[3]]; }
  function turn(n) { var m = /rotate\(([-\d.]+)deg\)/.exec(n.style.transform || ''); return m ? +m[1] : 0; }
  function zoom() { var page = D.current().el; return page.getBoundingClientRect().width / page.offsetWidth; }
  function slideOf(r) { var s = D.current().el.getBoundingClientRect(), k = zoom() * SCALE; return [(r.left - s.left) / k, (r.top - s.top) / k, r.width / k, r.height / k]; }
  function onScreen(f) { var s = D.current().el.getBoundingClientRect(), k = zoom() * SCALE; return { left: s.left + f[0] * k, top: s.top + f[1] * k, width: f[2] * k, height: f[3] * k }; }
  function seen(n) { return turn(n) && !ghost[refKey(refOf(n))] ? slideOf(n.getBoundingClientRect()) : frame(n); }
  function lineEnds(n) {
    var b = rawOf(n), m = b && typeof b.line === 'string' ? /^\s*([-\d.eE]+)\s*,\s*([-\d.eE]+)\s*->\s*([-\d.eE]+)\s*,\s*([-\d.eE]+)\s*$/.exec(b.line) : null;
    if (!m) return null;
    var box = Array.isArray(b.bbox) ? b.bbox : [0, 0], o = origin(n), x = o[0] + (+box[0] || 0), y = o[1] + (+box[1] || 0);
    return [x + +m[1], y + +m[2], x + +m[3], y + +m[4]];
  }
  function chain(target) {
    var list = [], sec = D.current().el;
    if (!sec.contains(target) || target.closest(MASTER)) return [];
    for (var n = target; n && n !== sec; n = n.parentElement) if (isBlock(n)) list.unshift(n);
    for (var k = 0; k < list.length - 1; k++) if (list[k].style.transform) list = list.slice(0, k + 1);
    return list.filter(visible);
  }
  function select(nodes) {
    var list = [].concat(nodes || []).filter(Boolean);
    list = list.filter(function (n) { return !list.some(function (m) { return m !== n && m.contains(n); }); });
    sels = list.map(refOf);
    if (list.length && document.activeElement === left) left.blur();
    if (list.length && !cur) getSelection().removeAllRanges();
    placeBox();
    marks();
    if (D.right && has('rv-open') && D.right.tab() === 'fm') D.right.redraw();
  }
  function toggle(list) {
    var p = picked(), it = list.filter(function (x) { return !p.some(function (n) { return n !== x && x.contains(n); }); })[0] || list[list.length - 1];
    select(p.indexOf(it) >= 0 ? p.filter(function (n) { return n !== it; }) : p.concat([it]));
  }

  function opAt(r, op, more) { return Object.assign(addr(r), { lang: r.lang, id: r.id, op: op }, more || {}); }
  function opFor(n, op, more) { return opAt(refOf(n), op, more); }
  function touches(r, o) {
    if (o.op === 'layout-add') return false;
    if (isWhole(o)) return r.file === (o.op === 'page-copy' ? o.of : o.op === 'page-del' ? o.file : null);
    if (isRename(o) || o.op === 'layout-copy' || drops(o)) return isLayer(r) && r.layout === o.layout;
    if (!sameWhere(r, o) || r.id !== o.id) return false;
    if (o.op === 'delete' || /^row-/.test(o.op)) return true;
    return /^para-/.test(o.op) && r.lang === o.lang && !r.cell;
  }
  function act(list, keepGhost) {
    if (cur) commit();
    if (!list.length) return;
    var x = { ops: [], took: [] };
    list.forEach(function (o) {
      Object.keys(pend).forEach(function (k) {
        var r = pend[k];
        if (!touches(r, o)) return;
        if (dirtyOf(r) && !/^(delete|layout-del|page-del)$/.test(o.op)) x.ops.push(opAt(r, 'text', r.cell ? { value: r.value, cell: r.cell } : { value: r.value }));
        x.took.push(r);
        delete pend[k];
      });
      x.ops.push(o);
    });
    if (!keepGhost) list.forEach(function (o) { if (o.op === 'bbox') ghost[refKey(o)] = o.value.slice(); });
    past.push(x);
    future = [];
    stageOps(x);
  }
  function filesOf(x) { var f = {}; x.ops.forEach(function (o) { if (!/^page-(order|hide|show)$/.test(o.op)) f[o.file] = 1; }); return Object.keys(f).filter(known); }
  function stageOps(x) {
    x.took.forEach(function (r) { delete pend[r.key]; });
    (x.later || []).forEach(function (r) { pend[r.key] = r; });
    ops = ops.concat(x.ops);
    layPages();
    filesOf(x).forEach(preview);
    emit();
  }
  function unstageOps(x) {
    ops = ops.filter(function (o) { return x.ops.indexOf(o) < 0; });
    x.later = Object.keys(pend).map(function (k) { return pend[k]; }).filter(function (r) { return x.ops.some(function (o) { return touches(r, o); }); });
    x.later.forEach(function (r) { delete pend[r.key]; });
    x.took.forEach(function (r) { pend[r.key] = r; });
    layPages();
    filesOf(x).forEach(preview);
    emit();
  }
  function shownOn(file) {
    var paged = ops.some(isList), list = ops.filter(function (o) { return paged || file === DECK_FILE || o.file === file || isLayer(o) || o.op === 'layout'; });
    var texts = dirty().filter(isLayer).map(function (r) { return opAt(r, 'text', r.cell ? { value: r.value, cell: r.cell } : { value: r.value }); });
    return list.length || texts.length ? { ops: list, texts: texts } : null;
  }
  function preview(file) {
    if (!known(file)) return Promise.resolve();
    var sent = shownOn(file), mine = sent ? sent.ops.filter(function (o) { return o.file === file; }) : [], named = sent ? sent.ops.map(function (o) { return o.value; }) : [], n = asked[file] = (asked[file] || 0) + 1, at = ++paints;
    var ask = sent ? post('api/preview', { file: file, ops: sent.ops, texts: sent.texts }) : get('api/page?file=' + encodeURIComponent(file));
    waiting++;
    return ask.then(function (res) {
      waiting--;
      if (asked[file] !== n) return;
      if (res.code !== 200) { D.toast(res.body.error || t('预览没出来', 'Preview failed'), 5000); return; }
      if (!sent) { apply(res.body, at); return; }
      if (res.body.failed) {
        var bad = sent.ops[res.body.failed.at], deck = res.body.raws[DECK_FILE], names = deck && isObj(deck.layouts) ? Object.keys(deck.layouts) : [];
        if (ops.indexOf(bad) < 0 || bad.value !== named[res.body.failed.at]) return preview(file);
        if (makes(bad) && names.indexOf(bad.value) >= 0) {
          relink(bad, freeName(bad.op, bad.layout, names.concat(ops.map(function (o) { return makes(o) || isRename(o) ? o.value : null; }))));
          renumbered = true;
          return preview(file);
        }
        if (isRename(bad)) relink(bad, bad.layout);
        aim = null;
        ops = ops.filter(function (o) { return o !== bad; });
        past.concat(future).forEach(function (x) { if (x.ops) x.ops = x.ops.filter(function (o) { return o !== bad; }); });
        past = past.filter(function (x) { return !x.ops || x.ops.length; });
        future = future.filter(function (x) { return !x.ops || x.ops.length; });
        say(res.body.failed.error);
        layPages();
        emit();
        if (bad.file !== file) preview(bad.file);
        return preview(file);
      }
      work[file] = mine.length || ops.some(isRename) ? res.body.raw : null;
      if (file === DECK_FILE) once(Object.keys(raws).concat(pagesNow().map(function (p) { return p.file; }))).forEach(function (f) {
        var now = res.body.raws[f];
        if (f !== file) work[f] = now && !same(now, raws[f]) ? now : null;
      });
      paintPage(res.body, at);
    }, function () { waiting--; D.toast(t('预览没出来：本地服务停了', 'Preview failed: the local server stopped'), 4000); });
  }
  function guide(gx, gy) {
    var o = D.current().el.getBoundingClientRect(), k = zoom() * SCALE;
    guideX.style.cssText = gx == null ? '' : 'display:block;left:' + (o.left + gx * k) + 'px;top:' + o.top + 'px;width:1px;height:' + o.height + 'px';
    guideY.style.cssText = gy == null ? '' : 'display:block;top:' + (o.top + gy * k) + 'px;left:' + o.left + 'px;height:1px;width:' + o.width + 'px';
  }
  function nearest(start, size, lines) {
    if (!snapOn || loose) return null;
    var best = null, lim = SNAP / (zoom() * SCALE);
    lines.forEach(function (line) {
      (size ? [0, size / 2, size] : [0]).forEach(function (off) {
        var d = line - (start + off);
        if (Math.abs(d) <= lim && (!best || Math.abs(d) < Math.abs(best.d))) best = { d: d, at: line };
      });
    });
    return best;
  }
  function snapLines(moving) {
    var sec = D.current().el, w = sec.offsetWidth / SCALE, h = sec.offsetHeight / SCALE, x = [0, w / 2, w], y = [0, h / 2, h];
    [].forEach.call(document.querySelectorAll('#guides .fz-v'), function (g) { x.push(num(g.style.left) / SCALE); });
    [].forEach.call(document.querySelectorAll('#guides .fz-h'), function (g) { y.push(num(g.style.top) / SCALE); });
    [].forEach.call(sec.querySelectorAll('.b[data-id]'), function (n) {
      if (!visible(n) || moving.some(function (m) { return m === n || m.contains(n) || n.contains(m); })) return;
      var r = seen(n);
      if (!r || !r[2] && !r[3]) return;
      x.push(Math.round(r[0]), Math.round(r[0] + r[2] / 2), Math.round(r[0] + r[2]));
      y.push(Math.round(r[1]), Math.round(r[1] + r[3] / 2), Math.round(r[1] + r[3]));
    });
    return { x: x, y: y };
  }
  function stretch(s, h, dx, dy, lines, keepRatio) {
    var b = s.slice(), gx = null, gy = null, x2 = s[0] + s[2], y2 = s[1] + s[3];
    if (h.indexOf('e') >= 0) { gx = nearest(x2 + dx, 0, lines.x); b[2] = Math.max(MIN, x2 + dx + (gx ? gx.d : 0) - s[0]); }
    if (h.indexOf('w') >= 0) { gx = nearest(s[0] + dx, 0, lines.x); b[0] = Math.min(s[0] + dx + (gx ? gx.d : 0), x2 - MIN); b[2] = x2 - b[0]; }
    if (h.indexOf('s') >= 0) { gy = nearest(y2 + dy, 0, lines.y); b[3] = Math.max(MIN, y2 + dy + (gy ? gy.d : 0) - s[1]); }
    if (h.indexOf('n') >= 0) { gy = nearest(s[1] + dy, 0, lines.y); b[1] = Math.min(s[1] + dy + (gy ? gy.d : 0), y2 - MIN); b[3] = y2 - b[1]; }
    if (keepRatio && h.length === 2 && s[2] && s[3]) {
      b[3] = b[2] * s[3] / s[2];
      if (h.indexOf('n') >= 0) b[1] = y2 - b[3];
      gy = null;
    }
    return { b: b, gx: gx && (h.indexOf('e') >= 0 ? b[0] + b[2] : b[0]), gy: gy && (h.indexOf('s') >= 0 ? b[1] + b[3] : b[1]) };
  }
  function spin(s, h, dx, dy, deg) {
    var a = deg * Math.PI / 180, c = Math.cos(a), si = Math.sin(a), lx = dx * c + dy * si, ly = -dx * si + dy * c, w = s[2], ht = s[3], cx = 0, cy = 0, v;
    if (h.indexOf('e') >= 0) { v = Math.max(MIN, w + lx); cx = (v - w) / 2; w = v; }
    if (h.indexOf('w') >= 0) { v = Math.max(MIN, w - lx); cx = -(v - w) / 2; w = v; }
    if (h.indexOf('s') >= 0) { v = Math.max(MIN, ht + ly); cy = (v - ht) / 2; ht = v; }
    if (h.indexOf('n') >= 0) { v = Math.max(MIN, ht - ly); cy = -(v - ht) / 2; ht = v; }
    var mx = s[0] + s[2] / 2 + cx * c - cy * si, my = s[1] + s[3] / 2 + cx * si + cy * c;
    return { b: [mx - w / 2, my - ht / 2, w, ht], gx: null, gy: null };
  }
  function shift(n, to) {
    var d = drawn(n), o = origin(n);
    n.style.translate = (to[0] - o[0] - d[0]) * SCALE + 'px ' + (to[1] - o[1] - d[1]) * SCALE + 'px';
  }
  function reshape(n, s, b) {
    var o = origin(n), d = drawn(n);
    if (n.style.width !== '' && kindOf(n) !== 'line' && !loosePath(n)) {
      n.style.left = (b[0] - o[0]) * SCALE + 'px';
      n.style.top = (b[1] - o[1]) * SCALE + 'px';
      n.style.width = b[2] * SCALE + 'px';
      n.style.height = b[3] * SCALE + 'px';
      return;
    }
    n.style.transformOrigin = (d[0] * SCALE - num(n.style.left)) + 'px ' + (d[1] * SCALE - num(n.style.top)) + 'px';
    n.style.translate = (b[0] - o[0] - d[0]) * SCALE + 'px ' + (b[1] - o[1] - d[1]) * SCALE + 'px';
    n.style.scale = (s[2] ? b[2] / s[2] : 1) + ' ' + (s[3] ? b[3] / s[3] : 1);
  }
  function bend(n, e) {
    var svg = n.querySelector(':scope > svg'), ln = svg && svg.querySelector('line'), f = frame(n);
    if (!ln) return;
    var pad = -num(svg.style.left) / SCALE;
    ln.setAttribute('x1', e[0] - f[0] + pad);
    ln.setAttribute('y1', e[1] - f[1] + pad);
    ln.setAttribute('x2', e[2] - f[0] + pad);
    ln.setAttribute('y2', e[3] - f[1] + pad);
  }
  function restore(keep) {
    keep.forEach(function (x) { if (x[1] === null) x[0].removeAttribute('style'); else x[0].setAttribute('style', x[1]); if (x[2]) x[2].forEach(function (a) { x[3].setAttribute(a[0], a[1]); }); });
  }
  addEventListener('click', function (e) {
    if (!justDragged) return;
    justDragged = false;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, true);
  function isKeep(n) { return kindOf(n) === 'keep'; }
  function carry(e, nodes, handle) {
    var k = zoom() * SCALE, sx = e.clientX, sy = e.clientY, dropped = false, result = null, ends = null;
    nodes = nodes.filter(function (n) { return document.body.contains(n); });
    if (!nodes.length) return null;
    if (nodes.some(isKeep)) { tip(KEEP_WHY); return null; }
    var starts = nodes.map(frame), all = hull(nodes.map(seen)) || starts[0];
    var lines = snapLines(nodes), deg = handle && turn(nodes[0]), first = handle === 'p0' || handle === 'p1' ? lineEnds(nodes[0]) : null;
    var ln = first && nodes[0].querySelector(':scope > svg line');
    var keep = nodes.map(function (n, j) { return [n, n.getAttribute('style'), j || !ln ? null : ['x1', 'y1', 'x2', 'y2'].map(function (a) { return [a, ln.getAttribute(a)]; }), ln]; });
    getSelection().removeAllRanges();
    document.body.classList.add('sh-dragging');
    function stop() { document.body.classList.remove('sh-dragging'); guide(); cancelDrag = null; }
    cancelDrag = function () { if (dropped) return; dropped = true; restore(keep); stop(); placeBox(); };
    return {
      move: function (ev) {
        if (dropped) return;
        loose = ev.altKey;
        var dx = (ev.clientX - sx) / k, dy = (ev.clientY - sy) / k, gx = null, gy = null;
        if (first) {
          var j = handle === 'p0' ? 0 : 2, x = half(first[j] + dx), y = half(first[j + 1] + dy), nx = nearest(x, 0, lines.x), ny = nearest(y, 0, lines.y);
          ends = first.slice();
          ends[j] = nx ? nx.at : x;
          ends[j + 1] = ny ? ny.at : y;
          gx = nx && nx.at;
          gy = ny && ny.at;
          bend(nodes[0], ends);
          result = [[Math.min(ends[0], ends[2]), Math.min(ends[1], ends[3]), Math.abs(ends[2] - ends[0]), Math.abs(ends[3] - ends[1])]];
        } else if (!handle) {
          dx = half(dx);
          dy = half(dy);
          var hx = nearest(all[0] + dx, all[2], lines.x), hy = nearest(all[1] + dy, all[3], lines.y);
          if (hx) { dx += hx.d; gx = hx.at; }
          if (hy) { dy += hy.d; gy = hy.at; }
          result = starts.map(function (s) { return [s[0] + dx, s[1] + dy, s[2], s[3]]; });
          nodes.forEach(function (n, i) { shift(n, result[i]); });
        } else {
          var r = deg ? spin(starts[0], handle, half(dx), half(dy), deg) : stretch(starts[0], handle, half(dx), half(dy), lines, kindOf(nodes[0]) === 'image');
          result = [r.b];
          gx = r.gx;
          gy = r.gy;
          reshape(nodes[0], starts[0], r.b);
        }
        guide(gx, gy);
        placeBox(result, ends);
      },
      end: function () {
        if (dropped) return;
        stop();
        justDragged = true;
        setTimeout(function () { justDragged = false; }, 0);
        if (!result) return;
        var list = [];
        if (ends) {
          var o = origin(nodes[0]);
          if (!same(round(ends), round(first))) list.push(opFor(nodes[0], 'line', { value: round([ends[0] - o[0], ends[1] - o[1], ends[2] - o[0], ends[3] - o[1]]) }));
        } else nodes.forEach(function (n, j) {
          var f = result[j], o = origin(n);
          if (!same(round(f), round(starts[j]))) list.push(opFor(n, 'bbox', { value: round([f[0] - o[0], f[1] - o[1], f[2], f[3]]) }));
        });
        if (!list.length) { restore(keep); placeBox(); return; }
        checkAfter = nodes.map(refOf);
        act(list);
        placeBox();
      }
    };
  }
  function lasso(e) {
    var sx = e.clientX, sy = e.clientY, base = e.shiftKey ? picked() : [], page = D.current().el, before = picked(), dropped = false;
    var blocks = [].filter.call(page.querySelectorAll('.b[data-id]:not([data-master])'), function (n) { return n.parentElement === page && visible(n); });
    var whole = blocks.map(function (n) { return [n, onScreen(seen(n))]; });
    function stop() { lassoEl.style.cssText = ''; cancelDrag = null; }
    cancelDrag = function () { dropped = true; stop(); select(before); };
    return {
      move: function (ev) {
        if (dropped) return;
        var r = { left: Math.min(sx, ev.clientX), top: Math.min(sy, ev.clientY), right: Math.max(sx, ev.clientX), bottom: Math.max(sy, ev.clientY) };
        lassoEl.style.cssText = 'display:block;left:' + r.left + 'px;top:' + r.top + 'px;width:' + (r.right - r.left) + 'px;height:' + (r.bottom - r.top) + 'px';
        var got = whole.filter(function (p) { var q = p[1]; return q.left >= r.left - 1 && q.top >= r.top - 1 && q.left + q.width <= r.right + 1 && q.top + q.height <= r.bottom + 1; }).map(function (p) { return p[0]; });
        select(base.concat(got.filter(function (n) { return base.indexOf(n) < 0; })));
      },
      end: stop
    };
  }
  function follow(e, begin, onTap) {
    var sx = e.clientX, sy = e.clientY, run = null, done = false;
    pressing = true;
    function move(ev) {
      if (done) return;
      if (run) { run.move(ev); return; }
      if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 5) return;
      run = begin();
      if (!run) { off(); flush(); return; }
      run.move(ev);
    }
    function up() { off(); if (run) run.end(); else if (onTap) onTap(); flush(); }
    function off() { done = true; pressing = false; document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); }
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  }
  function missed(n, e) {
    if (!n || !loosePath(n)) return false;
    var r = onScreen(frame(n));
    return e.clientX < r.left || e.clientX > r.left + r.width || e.clientY < r.top || e.clientY > r.top + r.height;
  }
  function hit(e) {
    if (!missed(e.target.closest && e.target.closest('.b[data-id]'), e)) return e.target;
    var all = document.elementsFromPoint(e.clientX, e.clientY);
    for (var k = 0; k < all.length; k++) if (!missed(all[k].closest('.b[data-id]'), e)) return all[k];
    return e.target;
  }
  function onPress(e) {
    if (view !== 'edit' || e.button || !local || sending || has('rv-pick') || $('ov').classList.contains('open')) return;
    if (cur && cur.el.contains(e.target)) return;
    var target = hit(e), list = chain(target), master = masterWhy(target);
    var a = document.activeElement;
    if (a && a !== document.body && a.blur) a.blur();
    if (cur) commit();
    e.preventDefault();
    if (!list.length) {
      follow(e, function () { return lasso(e); }, function () { if (!e.shiftKey) select(null); if (master) tip(master); });
      return;
    }
    if (e.shiftKey) { follow(e, function () { return lasso(e); }, function () { toggle(list); }); return; }
    var p = picked(), held = list.filter(function (n) { return p.indexOf(n) >= 0; })[0];
    if (held && p.length > 1) { follow(e, function () { return carry(e, p, ''); }, function () { select([held]); }); return; }
    var i = held ? list.indexOf(held) : -1, it = i >= 0 && i < list.length - 1 ? list[i + 1] : held || list[0];
    var whole = it === list[list.length - 1] && it.style.transform && it !== target.closest('.b[data-id]');
    follow(e, function () { if (!held) select([list[0]]); return carry(e, [held || list[0]], ''); }, function () { select([it]); if (whole) tip('转过或翻过的组里的东西不单独动，动的是整个组'); });
  }
  stage.addEventListener('mousedown', onPress);
  document.addEventListener('mousemove', function (e) {
    if (e.buttons || view !== 'edit' || !local) return;
    var on = stage.contains(e.target) && !has('rv-pick') && !(cur && cur.el.contains(e.target)) && chain(hit(e)).length > 0;
    document.body.classList.toggle('sh-movable', on);
  });
  stage.addEventListener('dragstart', function (e) { if (view === 'edit') e.preventDefault(); });

  function handleOn(n, d) {
    return function (e) {
      if (e.button) return;
      e.preventDefault();
      e.stopPropagation();
      if (cur) { commit(); select([n]); }
      follow(e, function () { return carry(e, [n], d); });
    };
  }
  function placeBox(fs, ends) {
    var p = picked(), words = cur && D.current().el.contains(cur.el) ? cur.el.closest('.b[data-id]') : null;
    marksEl.innerHTML = '';
    if (view === 'edit' && p.length > 1) p.forEach(function (n, j) {
      var r = onScreen(fs ? fs[j] : seen(n)), i = el('i');
      i.style.cssText = 'left:' + (r.left - 4) + 'px;top:' + (r.top - 4) + 'px;width:' + (r.width + 8) + 'px;height:' + (r.height + 8) + 'px';
      marksEl.appendChild(i);
    });
    var n = words || (p.length === 1 ? p[0] : null);
    if (view !== 'edit' || !n) { frameEl.style.display = 'none'; return; }
    var f = fs && !words ? fs[0] : frame(n), a = onScreen(f), deg = words ? 0 : turn(n);
    frameEl.style.cssText = 'display:block;left:' + (a.left - 4) + 'px;top:' + (a.top - 4) + 'px;width:' + (a.width + 8) + 'px;height:' + (a.height + 8) + 'px' + (deg ? ';transform:rotate(' + deg + 'deg)' : '');
    frameEl.className = words ? 'sh-typing' : '';
    frameEl.innerHTML = '';
    if (words) {
      ['n', 'e', 's', 'w'].forEach(function (d) { var h = el('b', 'sh-edge-' + d); h.onmousedown = handleOn(words, ''); frameEl.appendChild(h); });
      return;
    }
    if (isKeep(n)) return;
    var line = kindOf(n) === 'line' ? ends || lineEnds(n) : null;
    if (line) {
      [0, 2].forEach(function (j) {
        var h = el('i'), s = onScreen([line[j], line[j + 1], 0, 0]);
        h.style.cssText = 'left:' + (s.left - a.left + 4) + 'px;top:' + (s.top - a.top + 4) + 'px;cursor:crosshair';
        h.onmousedown = handleOn(n, j ? 'p1' : 'p0');
        frameEl.appendChild(h);
      });
      return;
    }
    ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach(function (d) {
      var h = el('i', 'sh-h-' + d);
      h.onmousedown = handleOn(n, d);
      frameEl.appendChild(h);
    });
    if (kindOf(n) === 'table' && !fs) [].forEach.call(n.querySelectorAll('tr'), function (tr, r) {
      var b = tr.getBoundingClientRect(), g = el('span', 'sh-rowbtn');
      g.style.top = (b.top - a.top + 4 + b.height / 2 - 9) + 'px';
      [['＋', '在下面加一行', function () { rowOp(n, 'row-add', r + 1); }], ['−', '删掉这一行', function () { rowOp(n, 'row-del', r); }]].forEach(function (c) {
        var btn = keep(el('button', '', c[0]));
        btn.title = c[1];
        btn.onclick = function (ev) { ev.stopPropagation(); c[2](); };
        g.appendChild(btn);
      });
      frameEl.appendChild(g);
    });
  }
  function warnAfter() {
    var list = checkAfter.map(nodeAt).filter(Boolean), page = D.current().el, w = page.offsetWidth / SCALE, h = page.offsetHeight / SCALE;
    checkAfter = [];
    list.some(function (n) {
      var f = seen(n);
      if (f && (f[0] + f[2] <= 0 || f[1] + f[3] <= 0 || f[0] >= w || f[1] >= h)) { say('挪到页面外面了，放映和导出都看不见。⌘Z 撤回'); return true; }
      var tb = n.querySelector(':scope > .tb');
      if (tb && (tb.scrollHeight > tb.clientHeight + 2 || tb.scrollWidth > tb.clientWidth + 2)) { say('框比里面的东西小，里面的东西露到框外面了'); return true; }
      return false;
    });
  }

  function nudge(dx, dy) {
    var p = picked();
    if (!p.length) return;
    if (p.some(isKeep)) { tip(KEEP_WHY); return; }
    act(p.map(function (n) { var f = own(n); return opFor(n, 'bbox', { value: round([f[0] + dx, f[1] + dy, f[2], f[3]]) }); }));
    checkAfter = p.map(refOf);
    p.forEach(function (n) { shift(n, frame(n)); });
    placeBox();
  }
  function align(a) {
    var p = picked(), X = /^(l|cx|r|dx)$/.test(a), key = X ? 0 : 1, len = X ? 2 : 3, spread = /^d/.test(a);
    if (p.length < (spread ? 3 : 2)) return;
    if (p.some(isKeep)) { tip(KEEP_WHY); return; }
    var rs = p.map(function (n) { return { n: n, r: seen(n), f: own(n) }; }), list = [];
    var lo = Math.min.apply(null, rs.map(function (q) { return q.r[key]; })), hi = Math.max.apply(null, rs.map(function (q) { return q.r[key] + q.r[len]; }));
    function shove(q, d) {
      if (Math.abs(d) < 0.01) return;
      var f = q.f.slice();
      f[key] = Math.round(f[key] + d);
      list.push(opFor(q.n, 'bbox', { value: round(f) }));
    }
    if (spread) {
      rs.sort(function (q, s) { return q.r[key] - s.r[key]; });
      var gap = (hi - lo - rs.reduce(function (sum, q) { return sum + q.r[len]; }, 0)) / (rs.length - 1), at = lo;
      rs.forEach(function (q) { shove(q, at - q.r[key]); at += q.r[len] + gap; });
    } else rs.forEach(function (q) { shove(q, /^(l|t)$/.test(a) ? lo - q.r[key] : /^(r|b)$/.test(a) ? hi - q.r[key] - q.r[len] : (lo + hi - q.r[len]) / 2 - q.r[key]); });
    act(list);
  }
  function pickAlign(btn) {
    under(btn, [['左对齐', 'l'], ['水平居中', 'cx'], ['右对齐', 'r'], ['顶对齐', 't'], ['垂直居中', 'cy'], ['底对齐', 'b'], ['横向等距', 'dx'], ['纵向等距', 'dy']].map(function (a) {
      return [a[0], /^d/.test(a[1]) && picked().length < 3 ? '' : function () { align(a[1]); }];
    }));
  }
  function remove() {
    var p = picked();
    if (!p.length) return;
    act(p.map(function (n) { return opFor(n, 'delete'); }));
    select(null);
    say('删掉了 ' + p.length + ' 样，⌘Z 能撤销');
  }

  function fillable(nodes) { return nodes.filter(function (n) { return FILLABLE.indexOf(kindOf(n)) >= 0; }); }
  function fillWith(nodes, v) {
    var list = nodes.filter(function (n) { var b = rawOf(n); return b && !same(b.fill == null ? 'none' : b.fill, v == null ? 'none' : v); }).map(function (n) { return opFor(n, 'fill', { value: v }); });
    act(list);
  }
  function fills() {
    var sec = D.current().el;
    return COLOURS.map(function (name) { return [name, '#' + name, getComputedStyle(sec).getPropertyValue('--' + name).trim()]; }).concat([['无填充', null, '']]);
  }
  function pickFill(btn) {
    var nodes = fillable(picked());
    under(btn, fills().map(function (f) { return [f[0], function () { fillWith(nodes, f[1]); }, f[2]]; }).concat([['更多颜色…', function () { openRight('fm'); }]]));
  }

  var picker = el('input'), pickFor = null;
  picker.type = 'file';
  picker.accept = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml';
  picker.style.display = 'none';
  document.body.appendChild(picker);
  function useImage(n, file) {
    if (!file || !n) return;
    if (!/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(file.type)) { tip('图片只能是 png、jpg、gif、webp、svg'); return; }
    var r = refOf(n), b = rawOf(n), f = own(n), reader = new FileReader(), probe = new Image();
    reader.onload = function () { probe.src = reader.result; };
    probe.onload = probe.onerror = function () {
      var w = probe.naturalWidth, h = probe.naturalHeight, list = [];
      if (b && !b.clip && w && h && f[2] && f[3] && Math.abs(f[2] / f[3] - w / h) > 0.01) {
        var fit = w / h > f[2] / f[3] ? [f[0], f[1] + (f[3] - f[2] * h / w) / 2, f[2], f[2] * h / w] : [f[0] + (f[2] - f[3] * w / h) / 2, f[1], f[3] * w / h, f[3]];
        list.push(opAt(r, 'bbox', { value: round(fit) }));
      }
      post('api/asset', { data: reader.result, name: file.name, near: b && typeof b.image === 'string' ? b.image : '' }).then(function (res) {
        if (res.code !== 200) { D.toast(res.body.error || t('图没存上', 'The image was not stored'), 5000); return; }
        if (res.body.token) D.applied[res.body.token] = 1;
        if (stored.indexOf(res.body.src) < 0) stored.push(res.body.src);
        act([opAt(r, 'image', { src: res.body.src })].concat(list));
        sels = [r];
        placeBox();
      }, function () { D.toast(t('图没存上：本地服务停了', 'Not stored: the local server stopped'), 4000); });
    };
    reader.readAsDataURL(file);
  }
  picker.onchange = function () { useImage(pickFor, picker.files[0]); picker.value = ''; };
  function pickImage(n) { pickFor = n; picker.click(); }
  stage.addEventListener('dragover', function (e) {
    if (view === 'edit' && e.dataTransfer && [].indexOf.call(e.dataTransfer.types, 'Files') >= 0) e.preventDefault();
  });
  stage.addEventListener('drop', function (e) {
    if (view !== 'edit' || !e.dataTransfer || !e.dataTransfer.files.length) return;
    e.preventDefault();
    var b = e.target.closest && e.target.closest('.b[data-id]');
    if (b && b.closest(MASTER)) { tip(masterWhy(b)); return; }
    var img = chain(e.target).filter(function (n) { return kindOf(n) === 'image'; }).pop();
    if (!img) tip('把图片拖到要换的那张图上'); else useImage(img, e.dataTransfer.files[0]);
  });

  function parasOf(b) {
    var v = b[textKey(b)];
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') return v.split('\n').map(function (x) { return { text: x }; });
    return v == null ? [] : [v];
  }
  function rowsOf(b) { return Array.isArray(b.table) ? b.table : []; }
  function paraOp(n, op, at, more) {
    var b = rawOf(n);
    if (op === 'para-del' && b && parasOf(b).length < 2) { tip('只剩一段了。要删整块，选中它按 Delete'); return; }
    act([opFor(n, op, Object.assign({ at: at }, more || {}))]);
    select([n]);
  }
  function rowOp(n, op, at, more) {
    var b = rawOf(n);
    if (op === 'row-del' && b && rowsOf(b).length < 2) { tip('只剩一行了。要删整个表格，选中它按 Delete'); return; }
    act([opFor(n, op, Object.assign({ at: at }, more || {}))]);
    select([n]);
  }
  function typingPara() { var r = selRange(); return r && !cur.el.hasAttribute('data-cell') ? paraOf(r.startContainer) : null; }
  function addLine() {
    var p = typingPara();
    if (!p) return;
    var r = document.createRange();
    r.selectNodeContents(p);
    r.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    undoable(breakHere);
  }
  function dropLine() {
    var p = typingPara(), other = p && (sibling(p, -1) || sibling(p, 1));
    if (!other) { tip('只剩一段了。要删整块，选中它按 Delete'); return; }
    undoable(function () { p.remove(); caretAtStart(other); });
  }
  function typingCell() { return cur && cur.el.hasAttribute('data-cell') ? cur.el : null; }
  function cellRow(op) {
    var c = typingCell();
    if (!c) return;
    var n = c.closest('.b[data-id]'), r = +c.getAttribute('data-cell').split(',')[0];
    commit();
    rowOp(n, op, op === 'row-add' ? r + 1 : r);
  }

  function sec(into, name) { var g = el('div', 'sh-sec'); g.appendChild(el('div', 'sh-sec-h', name)); into.appendChild(g); return g; }
  function row(into, label, nodes) {
    var r = el('div', 'sh-row');
    if (label) r.appendChild(el('span', 'sh-lab', label));
    [].concat(nodes).forEach(function (n) { r.appendChild(n); });
    into.appendChild(r);
    return r;
  }
  function hint(into, text) { into.appendChild(el('p', 'sh-hint', text)); }
  function brief(v, len) { var c = cellsOf(v), s = norm(c ? c.map(plainOf).join(' ') : plainOf(v)); return s ? (s.length > len ? s.slice(0, len) + '…' : s) : '（空）'; }
  function mini(label, title, run) { var b = keep(el('button', 'sh-cmd sh-mini', label)); b.title = title; b.onclick = run; return b; }
  function items(into, name, noun, list, run, add) {
    var g = sec(into, name + '，' + list.length + ' ' + noun);
    list.forEach(function (v, k) {
      row(g, '', [el('span', 'sh-item', (k + 1) + '　' + brief(v, 12)),
        mini('↑', '上移', function () { if (k) run('move', k, { to: k - 1 }); else tip('已经在最上面了'); }),
        mini('↓', '下移', function () { if (k < list.length - 1) run('move', k, { to: k + 1 }); else tip('已经在最下面了'); }),
        mini('复制', '在下面复制一' + noun, function () { run('add', k + 1, { value: copy(v) }); }), mini('删', '删掉这一' + noun, function () { run('del', k); })]);
    });
    row(g, '', mini('＋ ' + add, '在最后' + add, function () { run('add', list.length); }));
  }
  function drawFormat(into) {
    var p = picked(), n = p.length === 1 ? p[0] : null, g;
    if (p.length > 1) {
      sec(into, '选中 ' + p.length + ' 样');
      if (fillable(p).length) fillPanel(into, fillable(p));
      return;
    }
    if (!n) {
      g = sec(into, masterOn ? '这一张' : '这一页');
      row(g, '名字', el('span', 'sh-val', masterOn ? layerTitle(D.current().el) : D.current().name));
      if (!masterOn) {
        var here = D.current().el.getAttribute('data-file'), hid = keep(el('button', 'sh-opt sh-box' + (hiddenPage(here) ? ' on' : ''), '放映和导出时跳过这一页'));
        hid.onclick = function () { hidePages([here]); if (D.right) D.right.redraw(); };
        row(g, '隐藏', hid);
      }
      hint(into, '点页面上的字、图片、表格或图表，这里换成它能改的东西');
      return;
    }
    var b = rawOf(n) || {}, kind = kindOf(n);
    if (kind !== 'table' && textKey(b) && b[textKey(b)] !== undefined) {
      var ps = parasOf(b), listy = ps.length && ps.every(function (x) { return isObj(x) && x.list; });
      items(into, listy ? '这个列表' : '这一块字', listy ? '条' : '段', ps, function (what, at, more) { paraOp(n, 'para-' + what, at, more); }, listy ? '加一条' : '加一段');
    }
    if (kind === 'table') items(into, '这张表', '行', rowsOf(b), function (what, at, more) { rowOp(n, 'row-' + what, at, more); }, '加一行');
    if (kind === 'image') {
      g = sec(into, '图片');
      row(g, '', mini('换一张图…', '选一张图换掉这一张；把图片文件拖到图上也行', function () { pickImage(n); }));
    }
    if (fillable([n]).length) fillPanel(into, [n]);
    geometry(into, n);
  }
  function fillPanel(into, nodes) {
    var g = sec(into, '填充'), grid = el('div', 'sh-sw'), custom = el('input');
    fills().forEach(function (f) {
      var b = keep(el('button')), dot = el('i');
      if (f[2]) dot.style.background = f[2];
      b.appendChild(dot);
      b.appendChild(document.createTextNode(f[0]));
      b.onclick = function () { fillWith(nodes, f[1]); };
      grid.appendChild(b);
    });
    custom.type = 'color';
    custom.title = '自选颜色';
    custom.onchange = function () { fillWith(nodes, custom.value.toUpperCase()); };
    grid.appendChild(custom);
    g.appendChild(grid);
  }
  function geometry(into, n) {
    var f = frame(n), g = sec(into, '位置和大小');
    function field(k, title) {
      var i = el('input', 'sh-num');
      i.type = 'number';
      i.step = '0.5';
      i.title = title + '（磅）';
      i.value = Math.round(f[k] * 10) / 10;
      i.disabled = isKeep(n);
      i.onkeydown = function (e) { e.stopPropagation(); };
      i.onchange = function () {
        var to = own(n);
        to[k] = +i.value - (k < 2 ? origin(n)[k] : 0);
        if (to[2] < 0 || to[3] < 0) return;
        act([opFor(n, 'bbox', { value: round(to) })]);
        checkAfter = [refOf(n)];
      };
      return i;
    }
    row(g, '位置', [el('span', 'sh-unit', '横'), field(0, '横向位置'), el('span', 'sh-unit', '竖'), field(1, '竖向位置')]);
    row(g, '大小', [el('span', 'sh-unit', '宽'), field(2, '宽'), el('span', 'sh-unit', '高'), field(3, '高')]);
  }
  D.rightTabs = [{ key: 'fm', zh: '格式', en: 'Format', at: 1, when: function () { return view === 'edit'; }, draw: drawFormat }];

  stage.addEventListener('dblclick', function (e) {
    if (!local || view !== 'edit' || sending || has('rv-pick') || $('ov').classList.contains('open')) return;
    if (cur && cur.el.contains(e.target)) return;
    var sec = D.current().el;
    if (!sec.contains(e.target)) return;
    var why = whyNot(e.target);
    if (why) { D.toast(why, 4000); return; }
    var img = chain(e.target).filter(function (n) { return kindOf(n) === 'image'; }).pop();
    if (img) { select([img]); pickImage(img); return; }
    var unit = unitAt(e.target);
    if (unit) { sels = []; start(unit, e.clientX, e.clientY); }
  });
  addEventListener('keydown', function (e) {
    if (!local) return;
    var k = e.key, mod = e.metaKey || e.ctrlKey, low = k.length === 1 ? k.toLowerCase() : k;
    if (view !== 'edit') {
      if (k === 'Escape' && cameFromEdit && !full() && !$('ov').classList.contains('open')) { e.stopImmediatePropagation(); e.preventDefault(); setView('edit'); }
      return;
    }
    if ($('ov').classList.contains('open') || has('rv-pick')) return;
    var field = e.target.closest && e.target.closest('input,textarea,select,#rv button,#rv-card button');
    function stop(keepDefault) { e.stopImmediatePropagation(); if (!keepDefault) e.preventDefault(); }
    if (dlg.classList.contains('open')) { stop(k !== 'Escape'); if (k === 'Escape') closeDlg(); return; }
    if (k === 'Escape' && cancelDrag) { stop(); cancelDrag(); return; }
    if (mod && low === 's') { stop(); save(); return; }
    if (mod && k === 'Enter') { stop(); if (cur && !e.shiftKey) commit(); else play(e.shiftKey); return; }
    if (mod && !e.shiftKey && low === 'f') { stop(); openHistory(); return; }
    if (field) return;
    if (mod && (low === 'z' || low === 'y')) { if (cur) return; stop(); if (low === 'y' || e.shiftKey) redo(); else undo(); return; }
    if (!cur && !masterOn && !e.altKey && document.activeElement === left) {
      if (mod && low === 'a') { stop(); picks = filesNow(); markCur(); return; }
      if (mod && low === 'd') { stop(); copyPages(); return; }
      if (mod && (k === 'ArrowUp' || k === 'ArrowDown')) { stop(); movePages(k === 'ArrowUp' ? -1 : 1); return; }
      if (!mod && k === 'Enter') { stop(); blankPage(layoutHere()); return; }
      if (!mod && (k === 'Delete' || k === 'Backspace')) { stop(); deletePages(); return; }
    }
    if (cur || mod || e.altKey) return;
    if (k === 'Escape') {
      stop();
      if (D.rvEsc && D.rvEsc()) return;
      if (menu.classList.contains('open')) menu.classList.remove('open');
      else if ($('kbp').classList.contains('open')) $('kbp').classList.remove('open');
      else if (picked().length) select(null);
      else if (masterOn) leaveMaster();
      return;
    }
    if (/^Arrow/.test(k) && picked().length) {
      stop();
      var by = e.shiftKey ? BIG : 1;
      nudge(k === 'ArrowLeft' ? -by : k === 'ArrowRight' ? by : 0, k === 'ArrowUp' ? -by : k === 'ArrowDown' ? by : 0);
      return;
    }
    if ((k === 'Delete' || k === 'Backspace') && picked().length) { stop(); remove(); return; }
    if (k === 'Enter' && one() && unitAt(one().querySelector(':scope > .tb') || one()) && !whyNot(one())) {
      stop();
      var u = unitAt(one().querySelector(':scope > .tb'));
      sels = [];
      start(u);
      getSelection().selectAllChildren(u);
      return;
    }
    if (/^Arrow/.test(k)) { stop(); D.show(D.current().index + (k === 'ArrowDown' || k === 'ArrowRight' ? 1 : -1)); return; }
    if (k === 'PageUp' || k === 'PageDown' || k === 'Home' || k === 'End') return;
    if (k.length === 1) {
      if (k === '?' || k === '？') { stop(); help(); }
      else if (low === 'm') { stop(); toggleMaster(); }
      else if (masterOn && (low === 'n' || low === 'o')) { stop(); say(MV_NO); }
      else if (low === 'n') { stop(); if (has('v-nonotes')) $('ntb').click(); else toggleNotes(); }
      else if (PASS[low]) setTimeout(function () { D.fit(); refresh(); }, 80);
      else stop();
    }
  }, true);
  addEventListener('beforeunload', function (e) { if (dirty().length || ops.length) { e.preventDefault(); e.returnValue = ''; } });

  D.noComment = function (quiet) { if (masterOn && !quiet) say(MV_NO); return masterOn; };
  D.history = history;
  D.unsaved = function () { return dirty().length + ops.length; };
  D.ed = { waiting: function () { return waiting > 0 || sending; }, start: start, commit: commit, cur: current, save: save, discard: discard, undo: undo, redo: redo, bold: bold, italic: italic, underline: underline, sup: sup, link: askLink, colour: colour,
    pages: { fresh: function (name) { return ops.some(function (o) { return makesPage(o) && nameIn(o.file) === name; }); } } };
  D.shell = { view: function () { return view; }, set: setView, select: select, sel: one };

  get('api/edit').then(function (res) {
    if (res.code !== 200) { D.toast(res.body.error); return; }
    served = true;
    local = !!res.body.local;
    revs = res.body.revs;
    raws = res.body.raws;
    disk = res.body.pages;
    taken = res.body.taken;
    laid = JSON.stringify(pagesNow().map(function (p) { return [p.file, p.hidden]; }));
    hadHistory = !!res.body.undo;
    if (!local) return;
    [top, left, status].forEach(function (n) { document.body.appendChild(n); });
    document.body.classList.add('ed-can');
    var back = el('button', '', '回到编辑'), bar = $('bar');
    back.id = 'shb';
    back.onclick = function () { if (full()) document.exitFullscreen(); else setView('edit'); };
    bar.appendChild(back);
    if (Q.has('show')) return;
    setView('edit');
    if (startAt) {
      try { window.history.replaceState(null, "", startAt); } catch (e) {}
      D.fromHash();
    }
    var keptTab = null, keptMaster = null;
    try { keptMaster = JSON.parse(sessionStorage.getItem(MV) || 'null'); } catch (e) {}
    if (keptMaster) enterMaster(keptMaster);
    try { keptTab = sessionStorage.getItem(TAB); sessionStorage.removeItem(TAB); } catch (e) {}
    if (keptTab) setTimeout(function () { openRight(keptTab); }, 0);
  }).catch(function () {});
})();
