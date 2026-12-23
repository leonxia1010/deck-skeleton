import { $, copy, D, el, get, has, isObj, keep, NAME, norm, same, stage } from './dom.js';
import { addr, cellsOf, DECK_FILE, isLayer, layersIn, refOf, sameWhere, slide, textKey, whereKey, whereOf } from './address.js';
import { BIG, cancelDrag, checkLater, dropSels, fillable, fills, fillWith, follow, followSels, frame, isKeep, kindOf, mountCanvas, nudge, one, origin, own, pickAlign, picked, pickFill, pickImage, placeBox, remove, round, rowOp, rowsOf, select, setCancel, snapOn, toggleSnap, whyNot } from './canvas.js';
import { act, aimAt, dirty, discard, freeName, indexIn, landing, landOn, layoutNames, local, makesPage, nameIn, open, opFor, ops, pagesNow, pagesOn, rawOf, raws, redo, save, sending, stash, taken, undo, waiting, work } from './doc.js';
import { history, TAB } from './history.js';
import { closeDlg, dialog, dlg, menu, mountPop, openMenu, twice, under } from './pop.js';
import { addLine, askLink, bold, cellRow, colour, commit, cur, current, dropLine, isBold, isItalic, isLink, isSupNow, isUnder, italic, plainOf, start, sup, typingCell, typingPara, underline, unitAt } from './text.js';

var MV = 'deck-forge-master:' + location.pathname;
export var COLOURS = ['tx1', 'tx2', 'bg1', 'bg2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
export var masterOn = false, cameFrom = null, mvNotes = false, naming = null;
var picks = [], pickFrom = null;

export function showAt(w, lang) {
  if (isLayer(w) !== masterOn) { if (masterOn) leaveMaster(w, lang); else enterMaster(w, lang); return; }
  var list = D.list(lang), c = D.current();
  for (var k = 0; k < list.length; k++) if (sameWhere(whereOf(list[k]), w) && (k !== c.index || lang !== c.lang)) D.show(k, lang);
}

export function land() {
  var first = landing && landing[0];
  if (!first || !slide({ file: first }, D.current().lang)) return;
  picks = landing;
  pickFrom = first;
  landOn(null);
  showAt({ file: first }, D.current().lang);
  markCur();
}

var Q = new URLSearchParams(location.search), PT_PER_PX = 0.5, startAt = location.hash;
export var view = 'show', cameFromEdit = false, tab = 0, lastList = null, tipTimer, state = { unsaved: 0, failed: 0, pages: {} }, editPanes = { nt: true, rv: false };
function full() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
function typing() { return !!cur; }
function press(id) { return function () { var b = $(id); if (b) b.click(); }; }
function relayout() { setTimeout(function () { D.fit(); refresh(); }, 60); }
export function openRight(k, focus) {
  if (!D.right) return;
  D.right.open(k);
  setTimeout(function () { D.fit(); refresh(); var i = focus && document.querySelector('#rv .ed-replace input'); if (i) i.focus(); }, 60);
}
function right(k) { return function () { openRight(k); }; }
function toggleRight(k) { if (has('rv-open')) { $('rvb').click(); relayout(); } else openRight(k); }
function toggleNotes() { if (D.setNotes) D.setNotes(!has('nt-open')); relayout(); }
function toggleGuides() { document.body.classList.toggle('guides'); }
function openHistory() { openRight('hi', true); }
export function say(msg) { tip(msg); D.toast(msg, 3500); }
export function tip(msg) { clearTimeout(tipTimer); tipEl.textContent = msg; tipTimer = setTimeout(function () { tipEl.textContent = ''; }, 4000); }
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
  aimAt({ layout: name, then: op === 'layout-add' ? function () { rename(rowOf(D.current().el)); } : null });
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

export var top = el('div'), left = el('div'), status = el('div');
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
export function rows() { return [].filter.call(left.children, function (r) { return r._s; }); }
export function paint(row) {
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
  left.appendChild(dropBar);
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

var dropBar = el('div', 'sh-dropline');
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
  landOn(steps.map(function (o) { return o.file; }));
  if (!layOut(list, steps, '复制了 ' + files.length + ' 页，⌘Z 能撤销')) landOn(null);
}
function layoutHere() { var p = pageOf(D.current().el.getAttribute('data-file')); return p ? p.layout : null; }
function blankPage(layout) {
  var o = { file: newPage('page', []), op: 'page-add', after: D.current().el.getAttribute('data-file'), value: layout };
  landOn([o.file]);
  if (!layOut(pagesNow(), [o], '新建了一页空白页，⌘Z 能撤销')) landOn(null);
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

export function refresh() {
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
export function marks() {
  if (view !== 'edit') return;
  [].forEach.call(ribbon.querySelectorAll('.sh-cmd'), function (b) {
    var k = b._c, off = k.when && !k.when();
    if (off) b.setAttribute('disabled', ''); else b.removeAttribute('disabled');
    b.classList.toggle('on', !!(k.on && k.on()));
  });
}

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
export function layerName(sec) { return sec.getAttribute('data-layer') === 'layout' ? sec.getAttribute('data-name') : '母版'; }
function layerTitle(sec) { return sec.getAttribute('data-layer') === 'layout' ? '版式「' + sec.getAttribute('data-name') + '」' : '母版'; }
export function layerIndex(w, lang, or) {
  var list = layersIn(lang);
  for (var k = 0; k < list.length; k++) if (sameWhere(whereOf(list[k]), w)) return k;
  return or || 0;
}
function remember() {
  try { if (masterOn) sessionStorage.setItem(MV, JSON.stringify(addr(whereOf(D.current().el)))); else sessionStorage.removeItem(MV); } catch (e) {}
}
export function enterMaster(w, lang) {
  if (masterOn || view !== 'edit') return;
  if (cur) commit();
  if ($('ov').classList.contains('open')) $('ovb').click();
  var c = D.current(), file = c.el.getAttribute('data-file'), raw = work[file] || raws[file] || {};
  lang = lang || c.lang;
  w = w || (typeof raw.layout === 'string' ? { file: DECK_FILE, layout: raw.layout } : { file: DECK_FILE });
  cameFrom = c.index;
  mvNotes = has('nt-open');
  if (D.setNotes) D.setNotes(false);
  dropSels();
  masterOn = true;
  document.body.classList.add('sh-master');
  D.layers(true, layerIndex(w, lang));
  if (lang !== D.current().lang) D.show(layerIndex(w, lang), lang);
  remember();
  relayout();
}
export function leaveMaster(w, lang) {
  if (!masterOn) return;
  if (cur) commit();
  dropSels();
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

function parasOf(b) {
  var v = b[textKey(b)];
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') return v.split('\n').map(function (x) { return { text: x }; });
  return v == null ? [] : [v];
}
function paraOp(n, op, at, more) {
  var b = rawOf(n);
  if (op === 'para-del' && b && parasOf(b).length < 2) { tip('只剩一段了。要删整块，选中它按 Delete'); return; }
  act([opFor(n, op, Object.assign({ at: at }, more || {}))]);
  select([n]);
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
      checkLater([refOf(n)]);
    };
    return i;
  }
  row(g, '位置', [el('span', 'sh-unit', '横'), field(0, '横向位置'), el('span', 'sh-unit', '竖'), field(1, '竖向位置')]);
  row(g, '大小', [el('span', 'sh-unit', '宽'), field(2, '宽'), el('span', 'sh-unit', '高'), field(3, '高')]);
}

export function movePicks(to) { picks = picks.map(to); if (pickFrom) pickFrom = to(pickFrom); }

export function mount() {
  D.applied = D.applied || {};
  D.busy = function () { return !!cur || sending; };
  mountPop();
  document.addEventListener('deck:comments', counts);
  document.addEventListener('selectionchange', function () { if (cur) marks(); });
  document.addEventListener('deck:dirty', function (e) {
    var d = state = e.detail, rest = d.unsaved - d.failed;
    setTimeout(refresh, 0);
    saveEl.textContent = d.saving ? '正在保存…' : d.failed ? d.failed + ' 处没存上' + (rest ? '，' + rest + ' 处没保存' : '') : d.unsaved ? '有 ' + d.unsaved + ' 处没保存' : '已保存';
    saveEl.setAttribute('data-s', d.saving ? 'saving' : d.failed ? 'failed' : d.unsaved ? 'dirty' : 'ok');
    saveB.classList.toggle('sh-need', d.unsaved > 0);
    rows().forEach(function (r) { r.classList.toggle('dirty', !!d.pages[whereKey(whereOf(r._s))]); });
  });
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
    followSels(here, c.lang);
    if (masterOn) remember();
    if (D.list() !== lastList) buildThumbs(); else markCur();
    refresh();
  });
  document.addEventListener('deck:version', function () { if (view === 'edit') { buildThumbs(); refresh(); } });
  addEventListener('resize', function () { setTimeout(refresh, 0); });
  mountCanvas();
  D.rightTabs = [{ key: 'fm', zh: '格式', en: 'Format', at: 1, when: function () { return view === 'edit'; }, draw: drawFormat }];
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
      dropSels();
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
    open(res.body);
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
}
