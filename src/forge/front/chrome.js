import { $, el, has, keep, NAME, stage } from './dom.js';
import { whereKey, whereOf } from './address.js';
import { fillable, kindOf, one, pickAlign, picked, pickFill, pickImage, placeBox, snapOn, toggleSnap } from './canvas.js';
import { newComment } from './comments.js';
import { discard, redo, save, undo } from './doc.js';
import { PASS } from './keys.js';
import { addLayout, chosen, copyLayout, copyPages, dropLayout, hiddenPage, hidePages, layerTitle, newPageDlg, pickLayout, rename, rowOf, rows } from './pages.js';
import { twice, under } from './pop.js';
import { addLine, askLink, bold, cellRow, colour, cur, dropLine, isBold, isItalic, isLink, isSupNow, isUnder, italic, sup, typingCell, typingPara, underline } from './text.js';
import { count } from './threads.js';
import { editing, flipSide, go, inMaster, onPages, openFind, play, revealSide, toggleGuides, toggleNotes, ui } from './ui.ts';
import * as host from './host.ts';

export var COLOURS = ['tx1', 'tx2', 'bg1', 'bg2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];

var PT_PER_PX = 0.5;
export var tab = 0, tipTimer, state = { unsaved: 0, failed: 0, pages: {} };
export function say(msg) { tip(msg); host.toast(msg, 3500); }
export function tip(msg) { clearTimeout(tipTimer); tipEl.textContent = msg; tipTimer = setTimeout(function () { tipEl.textContent = ''; }, 4000); }
function pickColour(btn) {
  var sec = host.current().el;
  under(btn, COLOURS.map(function (name) { return [name, function () { colour(name); }, getComputedStyle(sec).getPropertyValue('--' + name).trim()]; }).concat([['去掉颜色', function () { colour(''); }, '']]));
}
function fmt(label, cls, run, title, on) { return { label: label, cls: cls, run: run, when: typing, title: title, on: on }; }
function typing() { return !!cur; }
function onLayout() { return inMaster() && host.current().el.getAttribute('data-layer') === 'layout'; }

export var top = el('div'), status = el('div');
top.id = 'sh-top';
status.id = 'sh-status';
var TABS = [
  ['开始', [
    ['撤销', [{ label: '↶ 撤销', title: '撤销（⌘Z）', run: undo }, { label: '↷ 重做', title: '重做（⇧⌘Z）', run: redo }]],
    ['页', [{ label: '新建页', title: '在这一页后面新建一页（缩略图栏里按回车）', run: newPageDlg, when: onPages }, { label: '复制页', title: '复制选中的页，放在后面（缩略图栏里 ⌘D）', run: function () { copyPages(); }, when: onPages },
      { label: '隐藏页', title: '放映和导出时跳过选中的页，再点一次取消隐藏', run: function () { hidePages(); }, on: function () { return onPages() && chosen().every(hiddenPage); }, when: onPages }]],
    ['版式', [{ label: '版式 ▾', title: '给这一页换版式', run: pickLayout, when: onPages },
      { label: '新建', title: '在这个版式后面新建一个空版式', run: addLayout, when: inMaster }, { label: '复制', title: '复制这个版式', run: copyLayout, when: onLayout },
      { label: '重命名', title: '给这个版式改名', run: function () { rename(rowOf(host.current().el)); }, when: onLayout }, { label: '删除', title: '删除这个版式', run: dropLayout, when: onLayout }]],
    ['字', [fmt('B', 'sh-b', bold, '加粗（⌘B）', isBold), fmt('I', 'sh-i', italic, '斜体（⌘I）', isItalic), { label: 'U', cls: 'sh-u', run: underline, when: function () { return typing() && !isLink(); }, title: '下划线（⌘U）', on: function () { return !isLink() && isUnder(); } }, fmt('x²', '', sup, '上标', isSupNow), fmt('链接', '', askLink, '给选中的字加链接', isLink), fmt('A 颜色 ▾', '', pickColour, '给选中的字上色')]],
    ['填充', [{ label: '填充 ▾', title: '给选中的框、形状或一段字换底色', run: pickFill, when: function () { return fillable(picked()).length > 0; } }]],
    ['对齐', [{ label: '对齐 ▾', title: '选中两样以上：靠左、靠右、居中；三样以上能等距', run: pickAlign, when: function () { return picked().length >= 2; } },
      { label: '自动对齐', title: '拖动和改大小时自动贴线。按住 ⌥ 拖，这一次不贴', run: toggleSnap, on: function () { return snapOn; } }]],
    ['段落', [{ label: '加一条', title: '在这一条下面加一条。打字时按回车也行', run: addLine, when: function () { return !!(cur && typingPara()); } },
      { label: '删这一条', title: '删掉光标所在的这一条', run: dropLine, when: function () { return !!(cur && typingPara()); } }]],
    ['查找', [{ label: '查找替换', title: '查找替换（⌘F）', run: openFind }]]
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
    ['批注', [{ label: '新建批注', title: '新建批注（⇧⌘M）。选中了东西就挂在它上面；没选就点页面上一处或拖一个框（C）', run: newComment, on: function () { return ui.mode.is === 'pick'; }, when: onPages },
      { label: '批注栏', title: '显示或收起右栏', run: function () { flipSide('comments'); }, on: function () { return !!ui.side; } }]],
    ['历史', [{ label: '改动历史和存档', run: function () { revealSide('history'); } }]]
  ]],
  ['视图', [
    ['视图', [{ label: '编辑', on: onPages, run: function () { go({ at: 'edit' }); } }, { label: '总览', title: '总览（O）', run: function () { go({ at: 'over' }); }, when: onPages }, { label: '放映', title: '从这一页放映（⌘↩）', run: function () { play(false); }, when: onPages },
      { label: '母版', title: '母版视图（M）：看和改母版、各个版式', run: function () { go({ at: inMaster() ? 'edit' : 'master' }); }, on: inMaster }]],
    ['显示', [{ label: '讲稿栏', title: '讲稿栏（N）', run: toggleNotes, on: function () { return has('nt-open'); }, when: function () { return !!$('ntb') && onPages(); } },
      { label: '右栏', title: '显示或收起右栏', run: function () { flipSide('comments'); }, on: function () { return !!ui.side; } },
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
export function drawRibbon() {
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
rightB.onclick = function () { flipSide('comments'); };
vEdit.title = '现在在编辑视图';
vEdit.onclick = function () { go({ at: 'edit' }); };
vOv.title = '总览：所有页排在一起（O）';
vOv.onclick = function () { go({ at: 'over' }); };
vShow.title = '从这一页放映（⌘↩），Esc 回来';
vShow.onclick = function () { play(false); };
zoomEl.title = '缩放：适应窗口，跟着窗口大小变。100% 是转成 PPT 后的实际大小';
helpB.title = '快捷键说明（?）';
helpB.onclick = function (e) { e.stopPropagation(); help(); };
[vEdit, vOv, vShow].forEach(function (b) { seg.appendChild(b); });
[pageEl, tipEl, el('span', 'sh-gap'), notesB, rightB, el('i', 'sh-sep'), seg, el('i', 'sh-sep'), zoomEl, helpB].forEach(function (n) { status.appendChild(n); });

export function counts() {
  rows().forEach(function (r) {
    var n = count(r._s.getAttribute('data-page'));
    if (n) r.setAttribute('data-c', n); else r.removeAttribute('data-c');
  });
}

export function refresh() {
  if (!editing()) return;
  var c = host.current(), list = host.list();
  nameEl.textContent = host.deck.titles[c.lang];
  pageEl.textContent = inMaster() ? '母版视图　' + layerTitle(c.el) : '第 ' + (c.index + 1) + ' 页，共 ' + list.length + ' 页';
  [goB, vOv, vShow, notesB].forEach(function (b) { b.toggleAttribute('disabled', inMaster()); });
  vEdit.classList.toggle('on', onPages());
  verP.style.display = $('verb') ? '' : 'none';
  if ($('verb')) verP.textContent = '给谁看：' + $('verb').textContent;
  langP.style.display = host.deck.langs.length > 1 ? '' : 'none';
  langP.textContent = '语言：' + host.deck.langs.map(function (l) { return /^zh/.test(l) ? '中文' : l.toUpperCase(); }).join(' / ');
  langP.title = '现在是' + (/^zh/.test(c.lang) ? '中文' : c.lang.toUpperCase()) + '，点一下换（L）';
  notesB.classList.toggle('on', has('nt-open') && !has('v-nonotes'));
  notesB.style.display = $('ntb') ? '' : 'none';
  rightB.classList.toggle('on', !!ui.side);
  rightB.style.display = $('rvb') ? '' : 'none';
  var m = /scale\(([\d.]+)\)/.exec(stage.style.transform || '');
  zoomEl.textContent = m ? Math.round(m[1] / PT_PER_PX * 100) + '%' : '';
  marks();
  placeBox();
}
export function marks() {
  if (!editing()) return;
  [].forEach.call(ribbon.querySelectorAll('.sh-cmd'), function (b) {
    var k = b._c, off = k.when && !k.when();
    if (off) b.setAttribute('disabled', ''); else b.removeAttribute('disabled');
    b.classList.toggle('on', !!(k.on && k.on()));
  });
}
export function help() {
  var kbp = $('kbp'), list = [['点一下', '选中一块：框、字、图、表格、线。组里的东西再点一下选中它'], ['双击字', '进去打字'], ['⇧ 点', '多选'], ['从空白处拉框', '框住的整块都选上，按住 ⇧ 是加选'],
    ['Esc', '打字时：退出打字。选中时：什么都不选'], ['回车', '选中一块字时进去打字并全选'],
    ['拖', '按住没选中的东西拖，动的是它所在的整块；按住选中的拖，选中几样就一起动；打字时拖虚线框的边，动的是这一块。靠近别的块的边、中线和出血线会吸过去，出红线。拖到一半按 Esc 不挪了。选中后拖八个圆点改大小，图片拖四个角保持比例；线拖两头'],
    ['对齐', '选中两样以上，点「开始」里的「对齐 ▾」：左右上下、居中；三样以上能等距'], ['⌥ 拖', '这一次不自动贴线；「开始」里的「自动对齐」能一直关掉'], ['方向键', '选中时：挪 1 磅，按住 Shift 挪 10 磅'], ['Delete　退格', '选中时：删掉选中的，⌘Z 能撤销'], ['双击图片', '换一张图；把图片文件拖到图上也行'],
    ['⌘S', '保存'], ['⌘Z　⇧⌘Z', '撤销、重做'], ['⌘B　⌘I　⌘U', '加粗、斜体、下划线'], ['⌘F', '查找替换和改动历史'],
    ['⇧⌘M', '新建批注：挂在选中的东西或选中的字上'], ['回车（打字时）', '从光标处拆出新的一段，列表里多一条。表格格子里是换行'], ['⇧回车', '打字时换行'],
    ['↑　↓', '没选中时：上一页、下一页'], ['⌘↩　⇧⌘↩', '从这一页放映、从头放映；Esc 回来'], ['M', '母版视图：看和改母版、各个版式。再按 M 或 Esc 回来']];
  Object.keys(PASS).forEach(function (k) { if (k !== 'l' || host.deck.langs.length > 1) list.push([k.toUpperCase(), '没选中时：' + PASS[k]]); });
  if (kbp.classList.contains('open')) { kbp.classList.remove('open'); return; }
  kbp.innerHTML = '';
  kbp.appendChild(el('b', '', '编辑视图的快捷键'));
  list.forEach(function (r) { var p = el('p'); p.appendChild(el('kbd', '', r[0])); p.appendChild(el('span', '', r[1])); kbp.appendChild(p); });
  kbp.classList.add('open');
}

export var MV_NO = '母版视图里不能用，按 M 回到普通视图';

export function mountChrome() {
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
  addEventListener('resize', function () { setTimeout(refresh, 0); });
}
