import { copy, el, isObj, keep, norm } from './dom.js';
import { cellsOf, refOf, textKey } from './address.js';
import { checkLater, fillable, fills, fillWith, frame, isKeep, kindOf, origin, own, picked, pickImage, round, rowOp, rowsOf, select } from './canvas.js';
import { redrawSide } from './comments.js';
import { act, opFor, rawOf } from './doc.js';
import { say } from './notice.ts';
import { hiddenPage, hidePages, layerTitle } from './pages.js';
import { commandGroups } from './side.ts';
import { plainOf } from './text.js';
import { inMaster } from './ui.ts';
import * as host from './host.ts';

function parasOf(b) {
  var v = b[textKey(b)];
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') return v.split('\n').map(function (x) { return { text: x }; });
  return v == null ? [] : [v];
}
function paraOp(n, op, at, more) {
  var b = rawOf(n);
  if (op === 'para-del' && b && parasOf(b).length < 2) { say('只剩一段了。要删整块，选中它按 Delete'); return; }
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
      mini('↑', '上移', function () { if (k) run('move', k, { to: k - 1 }); else say('已经在最上面了'); }),
      mini('↓', '下移', function () { if (k < list.length - 1) run('move', k, { to: k + 1 }); else say('已经在最下面了'); }),
      mini('复制', '在下面复制一' + noun, function () { run('add', k + 1, { value: copy(v) }); }), mini('删', '删掉这一' + noun, function () { run('del', k); })]);
  });
  row(g, '', mini('＋ ' + add, '在最后' + add, function () { run('add', list.length); }));
}
export function drawFormat(into) {
  drawFacts(into);
  into.appendChild(commandGroups());
}
function drawFacts(into) {
  var p = picked(), n = p.length === 1 ? p[0] : null, g;
  if (p.length > 1) {
    sec(into, '选中 ' + p.length + ' 样');
    if (fillable(p).length) fillPanel(into, fillable(p));
    return;
  }
  if (!n) {
    g = sec(into, inMaster() ? '这一张' : '第 ' + (host.current().index + 1) + ' 页，共 ' + host.list().length + ' 页');
    row(g, '名字', el('span', 'sh-val', inMaster() ? layerTitle(host.current().el) : host.current().name));
    if (!inMaster()) {
      var here = host.current().el.getAttribute('data-file'), hid = keep(el('button', 'sh-opt sh-box' + (hiddenPage(here) ? ' on' : ''), '放映和导出时跳过这一页'));
      hid.onclick = function () { hidePages([here]); redrawSide(); };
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
