import { $, el, keep, NAME, stage } from './dom.js';
import { whereKey, whereOf } from './address.js';
import { placeBox } from './canvas.js';
import { commandOf, faceOf, helpRows, menuItem, perform, tipOf, usable } from './commands.ts';
import { discard } from './doc.js';
import { layerTitle, rows } from './pages.js';
import { twice, under } from './pop.js';
import { colour, cur } from './text.js';
import { count } from './threads.js';
import { editing, inMaster } from './ui.ts';
import * as host from './host.ts';

export var COLOURS = ['tx1', 'tx2', 'bg1', 'bg2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];

var PT_PER_PX = 0.5;
export var tab = 0, tipTimer, state = { unsaved: 0, failed: 0, pages: {} };
export function say(msg) { tip(msg); host.toast(msg, 3500); }
export function tip(msg) { clearTimeout(tipTimer); tipEl.textContent = msg; tipTimer = setTimeout(function () { tipEl.textContent = ''; }, 4000); }
export function pickColour(btn) {
  var sec = host.current().el;
  under(btn, COLOURS.map(function (name) { return [name, function () { colour(name); }, getComputedStyle(sec).getPropertyValue('--' + name).trim()]; }).concat([menuItem('text-color-clear', undefined, '')]));
}

export var top = el('div'), status = el('div');
top.id = 'sh-top';
status.id = 'sh-status';
var TABS = [
  ['开始', [
    ['撤销', ['undo', 'redo']],
    ['页', ['page-new-dialog', 'page-duplicate', 'page-hide']],
    ['版式', ['page-layout-menu', 'layout-new', 'layout-duplicate', 'layout-rename', 'layout-delete']],
    ['字', ['text-bold', 'text-italic', 'text-underline', 'text-superscript', 'text-link-add', 'text-color-menu']],
    ['填充', ['fill-menu']],
    ['对齐', ['align-menu', 'snap-toggle']],
    ['段落', ['text-add-paragraph-button', 'text-del-paragraph-button']],
    ['查找', ['find-open']]
  ]],
  ['插入', [
    ['页', [['page-new-dialog', '新建页']]],
    ['图片', ['image-replace-button']],
    ['表格', ['table-row-add-typing', 'table-row-del-typing']]
  ]],
  ['设计', [
    ['版面', [['view-guides', '出血线']]]
  ]],
  ['放映', [
    ['开始放映', ['show-from-start', 'show-from-current']],
    ['讲的人', ['presenter-open']]
  ]],
  ['审阅', [
    ['批注', ['comment-new', 'comment-panel-toggle']],
    ['历史', ['history-open']]
  ]],
  ['视图', [
    ['视图', ['view-edit', 'view-overview', 'view-show', 'master-enter']],
    ['显示', ['notes-toggle', 'view-right-toggle', 'view-guides']],
    ['帮助', ['view-shortcuts']]
  ]]
];
var LOOKS = { 'text-bold': ' sh-b', 'text-italic': ' sh-i', 'text-underline': ' sh-u' };
function wire(b, id, title) {
  b.setAttribute('data-cmd', id);
  b.title = title || tipOf(id);
  b.addEventListener('click', function () { if (!b.hasAttribute('disabled')) perform(id, { button: b }); });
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
saveEl.onclick = function () {
  under(saveEl, [state.unsaved ? menuItem('save', '保存　⌘S') : ['保存　⌘S', ''],
    state.unsaved ? twice('放弃 ' + state.unsaved + ' 处没保存的改动', '再点一次：这 ' + state.unsaved + ' 处改动就没了', discard) : ['放弃没保存的改动', '']]);
};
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
    g[1].forEach(function (c) {
      var id = [].concat(c)[0];
      row.appendChild(wire(keep(el('button', 'sh-cmd' + (LOOKS[id] || ''), faceOf(id))), id, [].concat(c)[1]));
    });
    box.appendChild(row);
    box.appendChild(el('div', 'sh-gname', g[0]));
    ribbon.appendChild(box);
  });
  refresh();
}

var pageEl = el('span'), tipEl = el('span', 'sh-tip'), notesB = el('button', 'sh-chk', '讲稿栏'), rightB = el('button', 'sh-chk', '批注'), seg = el('span', 'sh-seg'), zoomEl = el('span', 'sh-zoom');
var vEdit = el('button', 'on', '编辑'), vOv = el('button', '', '总览'), vShow = el('button', '', '放映'), helpB = el('button', 'sh-help', '? 快捷键');
zoomEl.title = '缩放：适应窗口，跟着窗口大小变。100% 是转成 PPT 后的实际大小';
helpB.onclick = function (e) { e.stopPropagation(); };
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
  verP.style.display = $('verb') ? '' : 'none';
  if ($('verb')) verP.textContent = '给谁看：' + $('verb').textContent;
  langP.style.display = host.deck.langs.length > 1 ? '' : 'none';
  langP.textContent = '语言：' + host.deck.langs.map(function (l) { return /^zh/.test(l) ? '中文' : l.toUpperCase(); }).join(' / ');
  langP.title = '现在是' + (/^zh/.test(c.lang) ? '中文' : c.lang.toUpperCase()) + '，点一下换（L）';
  notesB.style.display = $('ntb') ? '' : 'none';
  rightB.style.display = $('rvb') ? '' : 'none';
  var m = /scale\(([\d.]+)\)/.exec(stage.style.transform || '');
  zoomEl.textContent = m ? Math.round(m[1] / PT_PER_PX * 100) + '%' : '';
  marks();
  placeBox();
}
export function marks() {
  if (!editing()) return;
  [top, status].forEach(function (bar) {
    [].forEach.call(bar.querySelectorAll('[data-cmd]'), function (b) {
      var id = b.getAttribute('data-cmd'), on = commandOf(id).on;
      b.toggleAttribute('disabled', !usable(id));
      if (on) b.classList.toggle('on', on());
    });
  });
}
export function help() {
  var kbp = host.shortcutList();
  if (kbp.classList.contains('open')) { kbp.classList.remove('open'); return; }
  kbp.innerHTML = '';
  kbp.appendChild(el('b', '', '编辑视图的快捷键'));
  helpRows().forEach(function (r) { var p = el('p'); p.appendChild(el('kbd', '', r[0])); p.appendChild(el('span', '', r[1])); kbp.appendChild(p); });
  kbp.classList.add('open');
}

export var MV_NO = '母版视图里不能用，按 M 回到普通视图';

export function mountChrome() {
  wire(saveB, 'save', '保存（⌘S）：没保存的改动写进文件');
  wire(undoB, 'undo');
  wire(redoB, 'redo');
  wire(verP, 'audience-switch');
  wire(langP, 'lang-switch');
  wire(goB, 'show-from-current');
  wire(notesB, 'notes-toggle', '显示或收起页面下面的讲稿栏（N）');
  wire(rightB, 'comment-panel-toggle');
  wire(vEdit, 'view-edit', '现在在编辑视图');
  wire(vOv, 'view-overview', '总览：所有页排在一起（O）');
  wire(vShow, 'view-show', '从这一页放映（⌘↩），Esc 回来');
  wire(helpB, 'view-shortcuts');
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
