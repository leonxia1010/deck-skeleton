(function () {
  'use strict';
  var D = window.DECK, stage = document.getElementById('stage');
  if (window.name === 'deck-pv:' + D.id) return;
  var NAME = 'deck-editor-name', TAB = 'deck-forge-tab:' + location.pathname, MASTER = '[data-master]';
  var SHAPES = ['rect', 'circle', 'ellipse', 'trapezoid', 'chevron', 'home_plate', 'arrow', 'arc', 'barc', 'pie'];
  var TYPED = ['tbox', 'preset'].concat(SHAPES);
  var COLOURS = ['tx1', 'tx2', 'bg1', 'bg2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
  var SHIFT = 30, SMALL = 2 / 3;
  var served = false, local = false, sending = false, cur = null, revs = {}, raws = {};
  var pend = {}, past = [], future = [], showing = null;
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

  function pageOfFile(file) { return file.replace(/^pages\//, '').replace(/\.forge$/, '').replace(/^\p{Nd}+[-_]/u, ''); }
  function fileOf(page) { return Object.keys(revs).filter(function (f) { return /^pages\//.test(f) && pageOfFile(f) === page; })[0] || null; }
  function slide(name, lang) {
    var list = stage.querySelectorAll('.slide[lang="' + lang + '"]');
    for (var k = 0; k < list.length; k++) if (list[k].getAttribute('data-page') === name) return list[k];
    return null;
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
    var raw = raws[r.file], b = raw && isObj(raw[r.lang]) ? findBlock(raw[r.lang].blocks, r.id) : null;
    if (!b) return undefined;
    if (!r.cell) return textKey(b) ? b[textKey(b)] : undefined;
    var cells = Array.isArray(b.table) ? cellsOf(b.table[r.cell[0]]) : null;
    return cells ? cells[r.cell[1]] : undefined;
  }
  function setSource(r, value) {
    var raw = raws[r.file], b = raw && isObj(raw[r.lang]) ? findBlock(raw[r.lang].blocks, r.id) : null;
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

  function whyNot(target) {
    var b = target.closest('.b[data-id]');
    if (!b) return '';
    if (target.closest(MASTER)) return t('母版里的字在页面上改不了，写成一条意见让 AI 改', 'Text in the master can’t be edited here. Leave a comment for the AI');
    if (b.closest('[data-kind="chart"]')) return t('图表里的字在页面上改不了，写成一条意见让 AI 改', 'Text in a chart can’t be edited here. Leave a comment for the AI');
    if (b.getAttribute('data-kind') === 'image') return t('「换图」还没做', '“Replace image” isn’t ready yet');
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
    var b = unit.closest('.b[data-id]'), sec = unit.closest('.slide'), at = unit.getAttribute('data-cell');
    var page = sec.getAttribute('data-page'), lang = sec.getAttribute('lang'), id = b.getAttribute('data-id');
    return { key: page + '|' + lang + '|' + id + '|' + (at || ''), page: page, lang: lang, file: fileOf(page), id: id, cell: at ? at.split(',').map(Number) : null };
  }
  function nodeOf(r) {
    var sec = slide(r.page, r.lang);
    if (!sec) return null;
    var b = [].filter.call(sec.querySelectorAll('.b[data-id]'), function (n) { return n.getAttribute('data-id') === r.id && !n.closest(MASTER); })[0];
    if (!b) return null;
    return r.cell ? b.querySelector('.cell[data-cell="' + r.cell.join(',') + '"]') : b.querySelector(':scope > .tb');
  }
  function weight(n) { var w = getComputedStyle(n).fontWeight; return w === 'bold' || +w >= 600; }
  function weights(unit) {
    var m = {};
    [].forEach.call(unit.querySelectorAll('[data-r]'), function (s) { var k = s.getAttribute('data-r'); if (!(k in m)) m[k] = weight(s); });
    return m;
  }

  function begin(unit, r) {
    cur = { el: unit, key: r.key, orig: unit.innerHTML };
    closeBox();
    warnEl.classList.remove('open');
    unit.contentEditable = 'true';
    unit.spellcheck = false;
    unit.classList.add('ed-cur');
    [].forEach.call(unit.querySelectorAll('.bu,[data-field]'), function (n) { n.contentEditable = 'false'; });
    document.body.classList.add('ed-on');
    unit.addEventListener('keydown', onKey);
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
      r = pend[m.key] = { key: m.key, page: m.page, lang: m.lang, file: m.file, id: m.id, cell: m.cell, src: src, value: src, html: unit.innerHTML, weights: weights(unit) };
    } else unbreak(unit);
    begin(unit, r);
    var range = x == null ? null : document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
    if (range && unit.contains(range.startContainer)) { range.collapse(true); var s = getSelection(); s.removeAllRanges(); s.addRange(range); }
  }
  function finish() {
    var s = cur;
    if (!s) return;
    cur = null;
    ['keydown', 'paste', 'drop', 'blur'].forEach(function (name, k) { s.el.removeEventListener(name, [onKey, onPaste, noDrop, onBlur][k]); });
    s.el.removeAttribute('contenteditable');
    s.el.removeAttribute('spellcheck');
    s.el.classList.remove('ed-cur');
    [].forEach.call(s.el.querySelectorAll('[contenteditable]'), function (n) { n.removeAttribute('contenteditable'); });
    [].forEach.call(s.el.querySelectorAll('.bu'), function (n) { if (n.parentNode.firstChild !== n) n.remove(); });
    document.body.classList.remove('ed-on');
    tools.classList.remove('open');
    refresh();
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
  function emit() {
    var d = dirty();
    document.dispatchEvent(new CustomEvent('deck:dirty', { detail: { unsaved: d.length, failed: d.filter(function (r) { return r.clash; }).length, saving: sending } }));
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
    return { text: text, src: r ? r.getAttribute('data-r') : null, bold: weight(parent), sup: s ? +s.getAttribute('data-b') || SHIFT : 0, href: a ? a.getAttribute('href') : null, colour: c ? c.getAttribute('data-c') : undefined };
  }
  function stTokens(st) { return typeof st === 'string' ? st.split(',').map(function (x) { return x.trim(); }).filter(Boolean) : []; }
  function runOf(p, list, weights) {
    var at = (p.src || '').split(':'), k = +at[0], j = at.length > 1 ? +at[1] : -1;
    var node = p.src && list[k] ? list[k].node : null, src = j >= 0 && isObj(node) && Array.isArray(node.runs) ? node.runs[j] : null;
    if (p.field) return copy(src) || { field: 'page' };
    var run = isObj(src) ? without(src, ['text']) : {}, tokens = stTokens(run.st);
    var base = p.src && p.src in weights ? weights[p.src] : p.bold;
    if (p.bold !== base) {
      var had = tokens.some(function (x) { return x.toLowerCase() === (p.bold ? '-bold' : 'bold'); });
      tokens = tokens.filter(function (x) { return !/^-?bold$/i.test(x); });
      if (!had) tokens.push(p.bold ? 'bold' : '-bold');
    }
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
        runs.push(runOf(p, list, r.weights));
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

  function onKey(e) {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); commit(); return; }
    if (e.key === 'Tab') { e.preventDefault(); return; }
    var mod = e.metaKey || e.ctrlKey;
    if (mod && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); bold(); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) document.execCommand('insertLineBreak'); else breakHere();
      return;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && !mod && !e.altKey) {
      var r = selRange(), p = r && r.collapsed ? paraOf(r.startContainer) : null, back = e.key === 'Backspace';
      var other = p && sibling(p, back ? -1 : 1);
      if (p && other && atEdge(p, r, !back)) { e.preventDefault(); if (back) join(other, p); else join(p, other); }
    }
  }
  function onPaste(e) {
    e.preventDefault();
    var text = (e.clipboardData || window.clipboardData).getData('text/plain').replace(/\r\n?/g, '\n');
    text.split('\n').forEach(function (line, k) {
      if (k) document.execCommand('insertLineBreak');
      if (line) document.execCommand('insertText', false, line);
    });
  }
  function noDrop(e) { e.preventDefault(); }
  function onBlur() {
    setTimeout(function () {
      if (!cur || tools.contains(document.activeElement) || document.activeElement === cur.el) return;
      commit();
    }, 0);
  }

  function bold() { if (selRange()) document.execCommand('bold'); }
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
    if (on) { wrapIn(r, null, isSup, change); return; }
    var size = parseFloat(getComputedStyle(r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement).fontSize);
    var s = el('sup');
    s.setAttribute('data-b', String(SHIFT));
    s.setAttribute('style', 'vertical-align:' + size * SHIFT / 100 + 'px;font-size:inherit;line-height:0');
    wrapIn(r, s, isSup, change);
  }
  function isColour(n) { return n.hasAttribute('data-c'); }
  function colour(name) {
    var r = selRange();
    if (!r || r.collapsed) { D.toast(t('先选中要上色的字', 'Select the text to colour first'), 2000); return; }
    var span = el('span');
    span.setAttribute('data-c', name);
    span.setAttribute('style', 'color:var(--' + (name || 'tx1') + ')');
    wrapIn(r, span, isColour);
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
    if (!url || url === 'https://') document.execCommand('unlink');
    else if (/^(https?:\/\/|mailto:|#)/.test(url)) document.execCommand('createLink', false, url);
    else D.toast(t('链接要以 https://、http://、mailto: 或 # 开头', 'A link must start with https://, http://, mailto: or #'), 3000);
  };
  linkInput.onblur = function () { if (cur && tools.classList.contains('open')) { tools.classList.remove('open'); restoreSel(); } };

  function go(from, to, which) {
    if (cur) { document.execCommand(which === 'before' ? 'undo' : 'redo'); return true; }
    var x = from.pop();
    while (x && !pend[x.key]) x = from.pop();
    if (!x) return false;
    to.push(x);
    showPage(pend[x.key]);
    put(pend[x.key], x[which]);
    return true;
  }
  function showPage(r) {
    var list = D.list(r.lang), c = D.current();
    for (var k = 0; k < list.length; k++) if (list[k].getAttribute('data-page') === r.page && (k !== c.index || r.lang !== c.lang)) D.show(k, r.lang);
  }
  function undo() { if (!go(past, future, 'before')) say(Object.keys(pend).length || savedOnce || hadHistory ?t('再往前的改动已经保存了，到「改动历史」里撤（⌘F）', 'Earlier changes are saved. Undo them in History (⌘F)') : t('没有可以撤销的', 'Nothing to undo')); }
  function redo() { if (!go(future, past, 'after')) say(t('没有可以重做的', 'Nothing to redo')); }

  var savedOnce = false, hadHistory = false;
  function save() {
    if (cur) commit();
    if (sending) return;
    var list = dirty().filter(function (r) { return !r.clash; });
    if (!list.length) { if (dirty().length) showClash(dirty()[0]); else emit(); return; }
    sending = true;
    closeBox();
    emit();
    var wrote = 0, files = {}, failed = null;
    list.reduce(function (chain, r) {
      return chain.then(function () {
        if (failed) return;
        var body = { file: r.file, rev: revs[r.file], lang: r.lang, id: r.id, op: 'text', value: r.value, by: who() };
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
    }, Promise.resolve()).then(function () {
      sending = false;
      savedOnce = savedOnce || wrote > 0;
      Object.keys(pend).forEach(function (k) { if (!dirtyOf(pend[k])) delete pend[k]; });
      past = past.filter(function (x) { return pend[x.key]; });
      future = future.filter(function (x) { return pend[x.key]; });
      return Promise.all(Object.keys(files).map(reload));
    }, function () {
      sending = false;
      failed = t('没存上：本地服务停了。改的字还在页面上，服务起来以后再按保存', 'Not saved: the local server stopped. Your changes are still on the page');
    }).then(function () {
      emit();
      if (failed) { D.toast(failed, 6000); return; }
      if (wrote) D.toast(t('已保存 ' + wrote + ' 处', 'Saved ' + wrote + (wrote > 1 ? ' changes' : ' change')), 1500);
      if (D.right) D.right.redraw();
      var bad = dirty().filter(function (r) { return r.clash; })[0];
      if (bad) showClash(bad);
    });
  }
  function discard() {
    if (cur) { cur.el.innerHTML = cur.orig; finish(); }
    var files = {};
    Object.keys(pend).forEach(function (k) { files[pend[k].file] = 1; });
    pend = {};
    past = [];
    future = [];
    showing = null;
    closeBox();
    return Promise.all(Object.keys(files).map(reload)).then(emit);
  }

  function apply(page) {
    revs[page.file] = page.rev;
    raws[page.file] = page.raw;
    D.langs.forEach(function (l) {
      var sec = slide(page.name, l), tpl = document.createElement('template');
      if (!sec || !page.secs[l]) return;
      tpl.innerHTML = page.secs[l];
      var fresh = tpl.content.firstElementChild, on = sec.classList.contains('on');
      [].slice.call(sec.attributes).forEach(function (a) { sec.removeAttribute(a.name); });
      [].forEach.call(fresh.attributes, function (a) { sec.setAttribute(a.name, a.value); });
      sec.classList.toggle('on', on);
      sec.textContent = '';
      while (fresh.firstChild) sec.appendChild(fresh.firstChild);
      rebreak(sec);
    });
    Object.keys(pend).forEach(function (k) {
      var r = pend[k];
      if (r.file !== page.file) return;
      r.src = sourceOf(r);
      put(r, { html: r.html, value: r.value });
    });
    if (D.renumber) D.renumber();
    document.dispatchEvent(new CustomEvent('deck:swap', { detail: page.name }));
    document.dispatchEvent(new CustomEvent('deck:show', { detail: D.current() }));
  }
  function reload(file) {
    return get('api/page?file=' + encodeURIComponent(file)).then(function (res) { if (res.code === 200) apply(res.body); });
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
    showPage(r);
    var node = nodeOf(r), mine = r.value, now = norm(plainOf(r.src));
    showing = r;
    function end(then) { showing = null; closeBox(); if (then) then(); else if (clashes().length) showClash(clashes()[0]); }
    var buttons = [[t('用我的', 'Use mine'), function () { delete r.clash; end(save); }, true],
      [t('用文件里的', 'Use the file’s'), function () { drop(r); end(); }]];
    if (D.addMark) buttons.push([t('写成一条意见给 AI', 'Turn it into a comment'), function () {
      var n = nodeOf(r);
      D.addMark('element', 'fix', norm(n ? n.textContent : '').slice(0, 40), n ? n.closest('.b[data-id]') : slide(r.page, r.lang), t('我在页面上想改成：', 'I wanted this to read: ') + norm(plainOf(mine)));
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
    if (!dirty().length) return false;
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
      if (!/^pages\//.test(res.body.file)) { reloadOnHistory(); return; }
      var list = D.list(c.lang);
      for (var k = 0; k < list.length; k++) if (list[k].getAttribute('data-page') === c.page && k !== D.current().index) D.show(k, c.lang);
      reload(res.body.file).then(function () {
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
        row.appendChild(el('p', 'rv-hint', (D.pages.indexOf(c.page) + 1 || '?') + '  ' + c.page + (D.langs.length > 1 ? '　' + c.lang : '') + '　' + (c.batch || c.label ? '' : c.what + '　') +
          (c.by ? c.by + '　' : '') + when(c.ts) + (lost ? t('　后来又改过', '　changed again since')
            : c.sync.length && j.done.indexOf(c.id) < 0 ? t('　待同步 ', '　to sync: ') + c.sync.join(t('、', ', ')) : '')));
        row.onclick = function () {
          var pages = D.list(c.lang);
          for (var k = 0; k < pages.length; k++) if (pages[k].getAttribute('data-page') === c.page) D.show(k, c.lang);
        };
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
          row.appendChild(el('span', 'rv-quote', (D.pages.indexOf(h.page) + 1) + '  ' + h.page + (D.langs.length > 1 ? '　' + h.lang : '') + (h.cell ? '　' + h.cell : '')));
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

  var top = el('div'), title = el('div', 'sh-title'), ribbon = el('div', 'sh-ribbon');
  var nameEl = el('span', 'sh-name'), saveB = keep(el('button', 'sh-pill', '保存')), saveEl = keep(el('button', 'sh-save', '已保存'));
  var whoEl = el('input'), undoB = keep(el('button', 'sh-icon', '↶')), redoB = keep(el('button', 'sh-icon', '↷')), tipEl = el('span', 'sh-tip'), tipTimer, state = { unsaved: 0 };
  top.id = 'fz-top';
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
  undoB.title = '撤销（⌘Z）';
  undoB.onclick = undo;
  redoB.title = '重做（⇧⌘Z）';
  redoB.onclick = redo;
  [nameEl, saveB, saveEl, undoB, redoB, tipEl, el('span', 'sh-gap'), whoEl].forEach(function (n) { title.appendChild(n); });
  function say(msg) { clearTimeout(tipTimer); tipEl.textContent = msg; tipTimer = setTimeout(function () { tipEl.textContent = ''; }, 4000); D.toast(msg, 3500); }
  function typing() { return !!cur; }
  function pickColour(btn) {
    var sec = D.current().el;
    under(btn, COLOURS.map(function (name) { return [name, function () { colour(name); }, getComputedStyle(sec).getPropertyValue('--' + name).trim()]; }).concat([['去掉颜色', function () { colour(''); }, '']]));
  }
  function openHistory() {
    if (!D.right) return;
    D.right.open('hi');
    setTimeout(function () { D.fit(); var i = document.querySelector('#rv .ed-replace input'); if (i) i.focus(); }, 60);
  }
  var GROUPS = [
    ['撤销', [{ label: '↶ 撤销', title: '撤销（⌘Z）', run: undo }, { label: '↷ 重做', title: '重做（⇧⌘Z）', run: redo }]],
    ['字', [{ label: 'B', cls: 'sh-b', title: '加粗（⌘B）', run: bold, when: typing }, { label: 'x²', title: '上标', run: sup, when: typing },
      { label: '链接', title: '给选中的字加链接', run: askLink, when: typing }, { label: 'A 颜色 ▾', title: '给选中的字上色', run: pickColour, when: typing }]],
    ['查找', [{ label: '查找替换', title: '查找替换（⌘F）', run: openHistory }]]
  ];
  GROUPS.forEach(function (g) {
    var group = el('div', 'sh-group'), row = el('div', 'sh-cmds');
    g[1].forEach(function (c) {
      var b = keep(el('button', 'sh-cmd' + (c.cls ? ' ' + c.cls : ''), c.label));
      b.title = c.title;
      b.onclick = function () { if (!b.hasAttribute('disabled')) c.run(b); setTimeout(refresh, 0); };
      b._c = c;
      row.appendChild(b);
    });
    group.appendChild(row);
    group.appendChild(el('div', 'sh-gname', g[0]));
    ribbon.appendChild(group);
  });
  top.appendChild(title);
  top.appendChild(ribbon);
  function refresh() {
    if (!local) return;
    nameEl.textContent = D.titles[D.current().lang];
    [].forEach.call(ribbon.querySelectorAll('.sh-cmd'), function (b) {
      if (b._c.when && !b._c.when()) b.setAttribute('disabled', ''); else b.removeAttribute('disabled');
    });
  }
  document.addEventListener('deck:dirty', function (e) {
    var d = state = e.detail, rest = d.unsaved - d.failed;
    saveEl.textContent = d.saving ? '正在保存…' : d.failed ? d.failed + ' 处没存上' + (rest ? '，' + rest + ' 处没保存' : '') : d.unsaved ? '有 ' + d.unsaved + ' 处没保存' : '已保存';
    saveEl.setAttribute('data-s', d.saving ? 'saving' : d.failed ? 'failed' : d.unsaved ? 'dirty' : 'ok');
    saveB.classList.toggle('sh-need', d.unsaved > 0);
  });
  document.addEventListener('deck:show', function () { refresh(); });

  function full() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
  D.viewport = function () {
    var body = document.body;
    if (!body.classList.contains('fz-ed') || body.classList.contains('bare') || full()) return null;
    var de = document.documentElement, side = [0, 0];
    D.insets.forEach(function (f) { var s = f(); side = [Math.max(side[0], s[0]), Math.max(side[1], s[1])]; });
    var h = top.offsetHeight;
    return { x: 0, y: h, w: de.clientWidth - side[0], h: de.clientHeight - h - side[1] };
  };
  document.addEventListener('fullscreenchange', function () { setTimeout(D.fit, 0); });

  stage.addEventListener('dblclick', function (e) {
    if (!local || sending || document.body.classList.contains('rv-pick') || document.getElementById('ov').classList.contains('open')) return;
    if (cur && cur.el.contains(e.target)) return;
    var sec = D.current().el;
    if (!sec.contains(e.target)) return;
    var why = whyNot(e.target);
    if (why) { D.toast(why, 4000); return; }
    var unit = unitAt(e.target);
    if (unit) start(unit, e.clientX, e.clientY);
  });
  addEventListener('keydown', function (e) {
    if (!local) return;
    var k = e.key, mod = e.metaKey || e.ctrlKey, low = k.length === 1 ? k.toLowerCase() : k;
    if (mod && low === 's') { e.preventDefault(); e.stopImmediatePropagation(); save(); return; }
    if (mod && !e.shiftKey && low === 'f') { e.preventDefault(); e.stopImmediatePropagation(); openHistory(); return; }
    if (cur || (e.target.closest && e.target.closest('input,textarea,select,[contenteditable]'))) return;
    if (mod && (low === 'z' || low === 'y')) { e.preventDefault(); e.stopImmediatePropagation(); if (low === 'y' || e.shiftKey) redo(); else undo(); }
  }, true);
  addEventListener('beforeunload', function (e) { if (dirty().length) { e.preventDefault(); e.returnValue = ''; } });

  D.history = history;
  D.unsaved = function () { return dirty().length; };
  D.ed = { start: start, commit: commit, cur: current, save: save, discard: discard, undo: undo, redo: redo, bold: bold, sup: sup, link: askLink, colour: colour };

  get('api/edit').then(function (res) {
    if (res.code !== 200) return;
    served = true;
    local = !!res.body.local;
    revs = res.body.revs;
    raws = res.body.raws;
    hadHistory = !!res.body.undo;
    if (!local) return;
    document.body.insertBefore(top, document.body.firstChild);
    document.body.classList.add('fz-ed', 'ed-can');
    refresh();
    D.fit();
    var tab = null;
    try { tab = sessionStorage.getItem(TAB); sessionStorage.removeItem(TAB); } catch (e) {}
    if (tab && D.right) setTimeout(function () { D.right.open(tab); D.fit(); }, 0);
  }).catch(function () {});
})();
