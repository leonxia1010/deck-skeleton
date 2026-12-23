import { el, isObj, same } from './dom.js';
import { DECK_FILE, layersIn, slide, whereKey, whereOf } from './address.js';
import { follow, select, setCancel } from './canvas.js';
import { counts, say, state, tip } from './chrome.js';
import { act, aimAt, freeName, indexIn, landing, landOn, layoutNames, nameIn, pagesNow, pagesOn, raws, stash, taken, work } from './doc.js';
import { closeDlg, dialog, menu, openMenu, under } from './pop.js';
import { commit, cur } from './text.js';
import { inMaster, play, showAt } from './ui.ts';
import * as host from './host.ts';

export var naming = null;
var picks = [], pickFrom = null;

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
export function rowOf(sec) { return rows().filter(function (r) { return r._s === sec; })[0] || null; }
export function rename(row) {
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
  var source = whereOf(host.current().el).layout, name = freeName(op, source, layoutNames()), o = { file: DECK_FILE, op: op, value: name };
  if (source != null) o.layout = source;
  act([o]);
  aimAt({ layout: name, then: op === 'layout-add' ? function () { rename(rowOf(host.current().el)); } : null });
}
export function addLayout() { make('layout-add'); }
export function copyLayout() { make('layout-copy'); }
export function dropLayout() {
  if (cur) commit();
  if (naming) naming(true);
  var name = whereOf(host.current().el).layout, on = pagesOn(name);
  if (on.length) { say('第 ' + on.join('、') + ' 页在用「' + name + '」，删不了。先给' + (on.length > 1 ? '它们' : '它') + '换版式'); return; }
  act([{ file: DECK_FILE, layout: name, op: 'layout-del' }]);
}
function usedBy(name) { var on = pagesOn(name); return on.length ? '第 ' + on.join('、') + ' 页在用' : '没有页面在用'; }
export function pickLayout(btn) {
  var c = host.current(), w = whereOf(c.el), raw = work[w.file] || raws[w.file] || {};
  var now = typeof raw.layout === 'string' ? raw.layout : null;
  under(btn, layoutNames().concat([null]).map(function (name) {
    return [(name === now ? '✓ ' : '　') + (name === null ? '无' : name), function () { if (name !== now) act([{ file: w.file, lang: c.lang, op: 'layout', value: name }]); }];
  }));
  [].forEach.call(menu.children, function (b) { if (b.textContent.charAt(0) === '✓') b.scrollIntoView({ block: 'nearest' }); });
}

export var left = el('div');
left.id = 'sh-left';
left.tabIndex = 0;

var io = window.IntersectionObserver ? new IntersectionObserver(function (items) {
  items.forEach(function (it) { if (it.isIntersecting && !it.target._done) paint(it.target); });
}, { root: left, rootMargin: '400px' }) : null;
export function rows() { return [].filter.call(left.children, function (r) { return r._s; }); }
export function paint(row) {
  var box = row.lastChild, c = row._s.cloneNode(true);
  c.classList.remove('on');
  [].forEach.call(c.querySelectorAll('[contenteditable],.ed-cur'), function (n) { n.removeAttribute('contenteditable'); n.classList.remove('ed-cur'); });
  box.innerHTML = '';
  box.appendChild(c);
  row._done = true;
}
function whoName(list) { var v = (host.deck.versions || []).filter(function (x) { return list.indexOf(x.audience) >= 0; })[0]; return '只给' + (v ? v.name.zh || v.id : list.join('、')); }
export function buildThumbs() {
  var list = host.list();
  lastList = list;
  if (io) io.disconnect();
  left.innerHTML = '';
  list.forEach(function (s, k) {
    var f = s.getAttribute('data-page-for'), layer = s.getAttribute('data-layer');
    var row = el('div', 'sh-th' + (layer ? ' sh-layer' + (layer === 'layout' ? ' sh-sub' : '') : '') + (state.pages[whereKey(whereOf(s))] ? ' dirty' : '') + (!host.inVersion(s) ? ' off' : ''));
    row.appendChild(el('i', '', layer ? '' : k + 1));
    if (layer) row.appendChild(el('b', 'sh-lname', layerName(s)));
    if (layer === 'layout') {
      row.lastChild.ondblclick = function () { rename(row); };
      row.onmouseenter = function () { row.title = usedBy(s.getAttribute('data-name')); };
    }
    if (layer) row.oncontextmenu = function (e) {
      e.preventDefault();
      if (naming) naming(true);
      host.show(host.list().indexOf(s));
      openMenu(e.clientX, e.clientY, [['新建版式', addLayout]].concat(layer === 'layout' ? [['复制版式', copyLayout], ['重命名版式', function () { rename(rowOf(host.current().el)); }], ['删除版式', dropLayout]] : []));
    };
    if (f) row.appendChild(el('b', 'sh-tag', whoName(f.split(' '))));
    row.appendChild(el('div'));
    row._s = s;
    row.onmousedown = layer ? function (e) {
      if (e.button) return;
      e.preventDefault();
      if (cur) commit();
      left.focus();
      host.show(host.list().indexOf(s));
    } : function (e) { thumbDown(e, row); };
    if (!layer) row.oncontextmenu = function (e) { e.preventDefault(); pageMenu(e, s); };
    left.appendChild(row);
    if (io) io.observe(row); else paint(row);
  });
  left.appendChild(dropBar);
  markCur();
  counts();
}
export function markCur() {
  var i = host.current().index, here = host.current().el.getAttribute('data-file');
  if (picks.indexOf(here) < 0) picks = [here];
  rows().forEach(function (r, k) {
    r.classList.toggle('cur', k === i);
    r.classList.toggle('pick', !inMaster() && picks.length > 1 && picks.indexOf(r._s.getAttribute('data-file')) >= 0);
  });
  var c = rows()[i];
  if (c && c.scrollIntoView) c.scrollIntoView({ block: 'nearest' });
}

var dropBar = el('div', 'sh-dropline');
function filesNow() { return pagesNow().map(function (p) { return p.file; }); }
export function chosen() { var here = host.current().el.getAttribute('data-file'); return filesNow().filter(function (f) { return f === here || picks.indexOf(f) >= 0; }); }
function pageOf(file) { var list = pagesNow(); return list[indexIn(list, file)]; }
export function hiddenPage(file) { var p = pageOf(file); return !!p && p.hidden; }
function numbers(files, list) { return files.map(function (f) { return indexIn(list, f) + 1; }).join('、'); }
function goPage(file) { showAt({ file: file }, host.current().lang); }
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
      if (host.current().el === row._s) goPage(picks[picks.length - 1]);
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
  function stop() { done = true; dropBar.style.display = 'none'; document.body.classList.remove('sh-paging'); setCancel(null); }
  setCancel(stop);
  return {
    move: function (ev) {
      if (done) return;
      var list = rows(), box = left.getBoundingClientRect(), y = ev.clientY;
      if (y < box.top + 30) left.scrollTop -= 12; else if (y > box.bottom - 30) left.scrollTop += 12;
      at = list.length;
      for (var j = 0; j < list.length; j++) { var r = list[j].getBoundingClientRect(); if (y < r.top + r.height / 2) { at = j; break; } }
      var edge = at < list.length ? list[at].getBoundingClientRect().top : list[list.length - 1].getBoundingClientRect().bottom;
      dropBar.style.cssText = 'display:block;top:' + (edge - box.top + left.scrollTop - 1) + 'px';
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
  var gone = (host.deck.versions || []).filter(function (v) { return !list.some(function (p) { return !p.hidden && (!p.for || p.for.indexOf(v.audience) >= 0); }); });
  return gone.length ? '这样' + gone.map(function (v) { return '「' + (v.name.zh || v.id) + '」'; }).join('') + '就一页都不剩了，没做' : '';
}
function layOut(list, steps, msg) {
  var why = dupNames(pagesNow()) || (!list.length ? '至少要留一页，最后一页不能删' : '') || emptyIn(list);
  if (why) { say(why); return false; }
  act(steps);
  tip(msg);
  return true;
}
export function hidePages(files) {
  files = files || chosen();
  var list = pagesNow(), on = !files.every(hiddenPage), turning = files.filter(function (f) { return hiddenPage(f) !== on; });
  if (!on) {
    var lacks = turning.map(function (f) { return host.deck.langs.filter(function (l) { return !isObj((work[f] || raws[f] || {})[l]); })[0]; }).filter(Boolean)[0];
    if (lacks) { say('这一页没有' + (/^zh/.test(lacks) ? '中文' : /^en/.test(lacks) ? '英文' : lacks) + '，取消隐藏以后整份稿子拼不出来，先让 AI 补上'); return; }
  }
  turning.forEach(function (f) { list[indexIn(list, f)].hidden = on; });
  layOut(list, turning.map(function (f) { return { file: f, op: on ? 'page-hide' : 'page-show' }; }), (on ? '隐藏了' : '取消隐藏了') + '第 ' + numbers(files, list) + ' 页，⌘Z 能撤销');
}
export function deletePages() {
  var files = chosen(), list = pagesNow();
  layOut(list.filter(function (p) { return files.indexOf(p.file) < 0; }), files.map(function (f) { return { file: f, op: 'page-del' }; }), '删掉了第 ' + numbers(files, list) + ' 页，保存以后才真删；⌘Z 能撤销');
}
function reorder(files, list) {
  var order = list.map(function (p) { return p.file; });
  if (same(order, filesNow())) return;
  layOut(list, [{ file: files[0], op: 'page-order', moved: files, value: order }], '挪到了第 ' + numbers(files, list) + ' 页，⌘Z 能撤销');
}
export function movePages(by) {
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
export function copyPages(files) {
  files = files || chosen();
  var list = pagesNow(), after = files[files.length - 1], also = [], steps = files.map(function (f) {
    var o = { file: newPage(nameIn(f), also), op: 'page-copy', of: f, after: after };
    after = o.file;
    return o;
  });
  landOn(steps.map(function (o) { return o.file; }));
  if (!layOut(list, steps, '复制了 ' + files.length + ' 页，⌘Z 能撤销')) landOn(null);
}
export function layoutHere() { var p = pageOf(host.current().el.getAttribute('data-file')); return p ? p.layout : null; }
export function blankPage(layout) {
  var o = { file: newPage('page', []), op: 'page-add', after: host.current().el.getAttribute('data-file'), value: layout };
  landOn([o.file]);
  if (!layOut(pagesNow(), [o], '新建了一页空白页，⌘Z 能撤销')) landOn(null);
}
function layoutPic(name) {
  var pic = el('span', 'sh-pic'), sec = [].filter.call(layersIn(host.current().lang), function (s) { return name === null ? s.getAttribute('data-layer') === 'master' : s.getAttribute('data-name') === name; })[0];
  pic.style.aspectRatio = host.deck.size.join('/');
  if (sec) pic.appendChild(sec.cloneNode(true));
  return pic;
}
export function newPageDlg() {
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
    add('复制这一页', copyOne, false, function () { copyPages([host.current().el.getAttribute('data-file')]); });
    layoutNames().concat([null]).forEach(function (name) { add(name === null ? '无' : name, layoutPic(name), name === now, function () { blankPage(name); }); });
    body.appendChild(grid);
    go.onclick = function () { var run = grid.querySelector('.on')._run; closeDlg(); left.focus(); run(); };
    foot.appendChild(go);
    [].forEach.call(grid.querySelectorAll('.sh-pic > .slide'), function (s) { s.style.setProperty('--k', s.parentNode.clientWidth / host.deck.size[0]); });
    grid.querySelector('.on').scrollIntoView({ block: 'nearest' });
    go.focus();
  });
}
export function layerName(sec) { return sec.getAttribute('data-layer') === 'layout' ? sec.getAttribute('data-name') : '母版'; }
export function layerTitle(sec) { return sec.getAttribute('data-layer') === 'layout' ? '版式「' + sec.getAttribute('data-name') + '」' : '母版'; }

export function pickAll() { picks = filesNow(); markCur(); }
export function movePicks(to) { picks = picks.map(to); if (pickFrom) pickFrom = to(pickFrom); }
