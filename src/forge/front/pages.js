import { el, isObj, same } from './dom.js';
import { DECK_FILE, layersIn, slide, whereKey, whereOf } from './address.js';
import { follow, select, setCancel } from './canvas.js';
import { commandButton } from './buttons.ts';
import { dirtyState } from './chrome.ts';
import { act, aimAt, freeName, indexIn, landing, landOn, layoutNames, nameIn, pagesNow, pagesOn, raws, stash, taken, work } from './doc.js';
import { icon } from './icons.ts';
import { openMenu } from './menu.ts';
import { layoutMenu, pageMenu } from './menus.ts';
import { closeModal, openModal } from './modal.ts';
import { readerNames } from '../audience.ts';
import { say } from './notice.ts';
import { commit } from './text.js';
import { count } from './threads.js';
import { fresh } from './fresh.ts';
import { inMaster, setRail, showAt, ui } from './ui.ts';
import * as host from './host.ts';

export var naming = null;
var picks = [], pickFrom = null, scrolledTo = null;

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
  commit();
  if (!ui.rail) setRail(true);
  var label = row.querySelector('.fe-ln'), was = row._s.getAttribute('data-name'), input = el('input');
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
  commit();
  if (naming) naming(true);
  var source = whereOf(host.current().el).layout, name = freeName(op, source, layoutNames()), o = { file: DECK_FILE, op: op, value: name };
  if (source != null) o.layout = source;
  act([o]);
  aimAt({ layout: name, then: op === 'layout-add' ? function () { rename(rowOf(host.current().el)); } : null });
}
export function addLayout() { make('layout-add'); }
export function copyLayout() { make('layout-copy'); }
export function dropLayout() {
  commit();
  if (naming) naming(true);
  var name = whereOf(host.current().el).layout, on = pagesOn(name);
  if (on.length) { say('第 ' + on.join('、') + ' 页在用「' + name + '」，删不了。先给' + (on.length > 1 ? '它们' : '它') + '换版式'); return; }
  act([{ file: DECK_FILE, layout: name, op: 'layout-del' }]);
}
function usedBy(name) { var on = pagesOn(name); return on.length ? '第 ' + on.join('、') + ' 页在用' : '没有页面在用'; }
export function followers(sec) {
  if (sec.getAttribute('data-layer') === 'layout') return pagesOn(sec.getAttribute('data-name')).length;
  var layouts = (work[DECK_FILE] || raws[DECK_FILE] || {}).layouts || {};
  return pagesNow().filter(function (p) { return (work[p.file] || raws[p.file] || {}).master !== false && !(p.layout && layouts[p.layout] && layouts[p.layout].master === false); }).length;
}
export function pickLayout(at) {
  var c = host.current(), w = whereOf(c.el), raw = work[w.file] || raws[w.file] || {};
  var now = typeof raw.layout === 'string' ? raw.layout : null;
  openMenu(at, layoutNames().concat([null]).map(function (name) {
    return { label: name === null ? '无' : name, ticked: name === now, run: function () { if (name !== now) act([{ file: w.file, lang: c.lang, op: 'layout', value: name }]); } };
  }));
}

export var left = el('div');
left.id = 'fe-ths';
left.tabIndex = 0;
export function onRail() { return left.contains(document.activeElement) && !naming; }
export function currentRow() { return rowOf(host.current().el).querySelector('.fe-bx'); }

var io = window.IntersectionObserver ? new IntersectionObserver(function (items) {
  items.forEach(function (it) { if (it.isIntersecting && !it.target._done) paint(it.target); });
}, { root: left, rootMargin: '400px' }) : null;
export function rows() { return [].filter.call(left.children, function (r) { return r._s; }); }
export function paint(row) {
  var box = row.querySelector('.fe-fr'), c = row._s.cloneNode(true);
  c.classList.remove('on');
  [].forEach.call(c.querySelectorAll('[contenteditable],.ed-cur'), function (n) { n.removeAttribute('contenteditable'); n.classList.remove('ed-cur'); });
  box.innerHTML = '';
  box.appendChild(c);
  row._done = true;
}
export function pageMarks(s) {
  var marks = el('span', 'fe-mk'), f = s.getAttribute('data-page-for');
  if (s.hasAttribute('data-hidden')) marks.appendChild(icon('eyeClosed'));
  if (f) {
    var who = el('span', 'fe-for', readerNames(host.deck.versions || [], f.split(' ')));
    who.title = '只给' + who.textContent;
    marks.appendChild(who);
  }
  if (!s.getAttribute('data-layer')) {
    var said = el('span', 'fe-said-count');
    said.appendChild(icon('comment'));
    said.appendChild(el('span'));
    marks.appendChild(said);
  }
  marks.appendChild(el('i', 'fe-unsaved'));
  return marks;
}
export function buildThumbs() {
  var list = host.list();
  lastList = list;
  if (io) io.disconnect();
  left.innerHTML = '';
  left.style.setProperty('--k', 150 / host.deck.size[0]);
  list.forEach(function (s, k) {
    var layer = s.getAttribute('data-layer');
    var row = el('div', 'fe-th' + (dirtyState().pages[whereKey(whereOf(s))] ? ' dirty' : '') + (!host.inVersion(s) ? ' off' : ''));
    var no = el('span', 'fe-no'), marks = pageMarks(s), box = el('div', 'fe-bx'), pic = el('div', 'fe-fr');
    if (!layer) no.appendChild(el('b', '', k + 1));
    no.appendChild(marks);
    pic.style.aspectRatio = host.deck.size.join('/');
    box.appendChild(pic);
    box.appendChild(commandButton(layer ? 'layout-context-menu' : 'page-context-menu', 'icon', '', 'fe-more'));
    row.appendChild(no);
    row.appendChild(box);
    if (layer) {
      var name = el('b', 'fe-ln', layerName(s));
      row.appendChild(name);
      if (layer === 'layout') {
        name.ondblclick = function () { rename(row); };
        row.onmouseenter = function () { row.title = usedBy(s.getAttribute('data-name')); };
      }
    }
    row._s = s;
    row.onmousedown = function (e) {
      if (e.target.closest('.fe-more')) return;
      if (!layer) { thumbDown(e, row); return; }
      if (e.button) return;
      e.preventDefault();
      commit();
      left.focus();
      host.show(host.list().indexOf(s));
    };
    row.oncontextmenu = function (e) { e.preventDefault(); rowMenu({ x: e.clientX, y: e.clientY }, row); };
    left.appendChild(row);
    if (io) io.observe(row); else paint(row);
  });
  left.appendChild(dropBar);
  markCur();
  counts();
}
export function counts() {
  rows().forEach(function (r) {
    var n = count(r._s.getAttribute('data-page')), said = r.querySelector('.fe-said-count');
    if (n) r.setAttribute('data-c', n); else r.removeAttribute('data-c');
    if (said) said.lastChild.textContent = n || '';
  });
}
export function markCur() {
  var i = host.current().index, here = host.current().el.getAttribute('data-file');
  if (picks.indexOf(here) < 0) picks = [here];
  rows().forEach(function (r, k) {
    r.classList.toggle('cur', k === i);
    r.classList.toggle('fe-fresh', fresh(r._s, k === i));
    r.classList.toggle('pick', !inMaster() && picks.length > 1 && picks.indexOf(r._s.getAttribute('data-file')) >= 0);
  });
  var c = rows()[i];
  if (c && c !== scrolledTo) c.scrollIntoView({ block: 'nearest' });
  scrolledTo = c;
}

var dropBar = el('div', 'fe-dropline');
function filesNow() { return pagesNow().map(function (p) { return p.file; }); }
export function chosen() { var here = host.current().el.getAttribute('data-file'); return filesNow().filter(function (f) { return f === here || picks.indexOf(f) >= 0; }); }
function pageOf(file) { var list = pagesNow(); return list[indexIn(list, file)]; }
export function hiddenPage(file) { var p = pageOf(file); return !!p && p.hidden; }
function numbers(files, list) { return files.map(function (f) { return indexIn(list, f) + 1; }).join('、'); }
function goPage(file) { showAt({ file: file }, host.current().lang); }
function thumbDown(e, row) {
  if (e.button) return;
  e.preventDefault();
  commit();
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
export function pickOnly(file) { picks = [file]; pickFrom = file; goPage(file); markCur(); }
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
      var edge = at < list.length ? list[at].getBoundingClientRect().top - 10 : list[list.length - 1].getBoundingClientRect().bottom + 7;
      dropBar.style.cssText = 'display:block;top:' + (edge - box.top + left.scrollTop) + 'px';
    },
    end: function () {
      if (done) return;
      stop();
      if (at >= 0) dropPages(moving, at);
    }
  };
}
export function rowMenu(at, from) {
  var row = from || at.closest('.fe-th'), layer = row._s.getAttribute('data-layer');
  commit();
  if (naming) naming(true);
  left.focus();
  if (layer) {
    host.show(host.list().indexOf(row._s));
    layoutMenu(at, layer === 'master');
    return;
  }
  var file = row._s.getAttribute('data-file');
  if (picks.indexOf(file) < 0) pickOnly(file);
  var files = chosen();
  pageMenu(at, files.length > 1 ? '这 ' + files.length + ' 页' : '这一页', files.every(hiddenPage));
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
export function langName(l) { return /^zh/.test(l) ? '中文' : /^en/.test(l) ? '英文' : l; }
export function layOut(list, steps, msg) {
  var why = dupNames(pagesNow()) || (!list.length ? '至少要留一页，最后一页不能删' : '') || emptyIn(list);
  if (why) { say(why); return false; }
  act(steps);
  say(msg);
  return true;
}
export function hidePages(files) {
  files = files || chosen();
  var list = pagesNow(), on = !files.every(hiddenPage), turning = files.filter(function (f) { return hiddenPage(f) !== on; });
  if (!on) {
    var lacks = turning.map(function (f) { return host.deck.langs.filter(function (l) { return !isObj((work[f] || raws[f] || {})[l]); })[0]; }).filter(Boolean)[0];
    if (lacks) { say('这一页没有' + langName(lacks) + '，取消隐藏以后整份稿子拼不出来，先让 AI 补上'); return; }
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
  if (by < 0 ? at[0] === 0 : at[at.length - 1] === list.length - 1) { say(by < 0 ? '已经在最前面了' : '已经在最后面了'); return; }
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
export function newPage(base, also) {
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
  var pic = el('span', 'fe-pic'), sec = [].filter.call(layersIn(host.current().lang), function (s) { return name === null ? s.getAttribute('data-layer') === 'master' : s.getAttribute('data-name') === name; })[0];
  pic.style.aspectRatio = host.deck.size.join('/');
  if (sec) pic.appendChild(sec.cloneNode(true));
  return pic;
}
export function newPageDlg() {
  commit();
  openModal('new-page', '新建一页', function (grid, foot) {
    var now = layoutHere(), copyOne = el('span', 'fe-pic fe-copy'), i = el('i'), go = el('button', 'fe-b fe-main', '新建');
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
    go.onclick = function () { var run = grid.querySelector('.on')._run; closeModal(); left.focus(); run(); };
    foot.appendChild(commandButton('page-new-dialog-cancel', 'text'));
    foot.appendChild(go);
    [].forEach.call(grid.querySelectorAll('.fe-pic > .slide'), function (s) { s.style.setProperty('--k', s.parentNode.clientWidth / host.deck.size[0]); });
    grid.querySelector('.on').scrollIntoView({ block: 'nearest' });
    go.focus();
  });
}
export function layerName(sec) { return sec.getAttribute('data-layer') === 'layout' ? sec.getAttribute('data-name') : '母版'; }
export function layerTitle(sec) { return sec.getAttribute('data-layer') === 'layout' ? '版式「' + sec.getAttribute('data-name') + '」' : '母版'; }

export function pickAll() { picks = filesNow(); markCur(); }
export function movePicks(to) { picks = picks.map(to); if (pickFrom) pickFrom = to(pickFrom); }
