import { $, D, el, get, has, keep, NAME, stage } from './dom.js';
import { addr, DECK_FILE, isLayer, layersIn, sameWhere, whereKey, whereOf } from './address.js';
import { BIG, cancelDrag, dropSels, fillable, followSels, kindOf, mountCanvas, nudge, one, pickAlign, picked, pickFill, pickImage, placeBox, remove, select, snapOn, toggleSnap, whyNot } from './canvas.js';
import { dirty, discard, local, makesPage, nameIn, open, ops, raws, redo, save, sending, undo, waiting, work } from './doc.js';
import { history, TAB } from './history.js';
import { addLayout, blankPage, buildThumbs, chosen, copyLayout, copyPages, deletePages, dropLayout, hiddenPage, hidePages, lastList, layerTitle, layoutHere, left, markCur, movePages, newPageDlg, pickAll, pickLayout, rename, rowOf, rows } from './pages.js';
import { closeDlg, dlg, menu, mountPop, twice, under } from './pop.js';
import { drawFormat } from './props.js';
import { addLine, askLink, bold, cellRow, colour, commit, cur, current, dropLine, isBold, isItalic, isLink, isSupNow, isUnder, italic, start, sup, typingCell, typingPara, underline, unitAt } from './text.js';

var MV = 'deck-forge-master:' + location.pathname;
export var COLOURS = ['tx1', 'tx2', 'bg1', 'bg2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
export var masterOn = false, cameFrom = null, mvNotes = false;

export function showAt(w, lang) {
  if (isLayer(w) !== masterOn) { if (masterOn) leaveMaster(w, lang); else enterMaster(w, lang); return; }
  var list = D.list(lang), c = D.current();
  for (var k = 0; k < list.length; k++) if (sameWhere(whereOf(list[k]), w) && (k !== c.index || lang !== c.lang)) D.show(k, lang);
}

var Q = new URLSearchParams(location.search), PT_PER_PX = 0.5, startAt = location.hash;
export var view = 'show', cameFromEdit = false, tab = 0, tipTimer, state = { unsaved: 0, failed: 0, pages: {} }, editPanes = { nt: true, rv: false };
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

var top = el('div'), status = el('div');
top.id = 'sh-top';
status.id = 'sh-status';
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

export function counts() {
  rows().forEach(function (r) {
    var n = D.commentCount ? D.commentCount(r._s.getAttribute('data-page')) : 0;
    if (n) r.setAttribute('data-c', n); else r.removeAttribute('data-c');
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
export function play(fromStart) {
  if (masterOn) { say(MV_NO); return; }
  cameFromEdit = true;
  setView('show');
  if (fromStart) D.show(0);
  var de = document.documentElement, req = de.requestFullscreen || de.webkitRequestFullscreen;
  if (req && !Q.has('nofs')) try { var r = req.call(de); if (r && r.catch) r.catch(function () {}); } catch (e) {}
}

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
      if (mod && low === 'a') { stop(); pickAll(); return; }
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
