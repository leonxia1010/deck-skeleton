import { el, stage, t, zh } from './dom.js';
import { one } from './canvas.js';
import { MV_NO, say } from './chrome.js';
import { isNewPage } from './doc.js';
import { history } from './history.js';
import { watch } from './live.js';
import { drawFormat } from './props.js';
import { addThread, ANCHORED, byId, changed, choose, closed, drop, each, find, flush, legacyLost, load, lost, marksOf, me, msgs, newId, partial, pathOf, refreshWhere, reply, resolve, save, served, short, snippet, state, toMd, upgrade } from './threads.js';
import { closeSide, editing, enter, inMaster, openSide, toggleSide, ui } from './ui.ts';
import * as host from './host.ts';

var bar = document.getElementById('bar');
var hover = null;
function picking() { return ui.mode.is === 'pick'; }
var scope = 'page', showResolved = false, openId = null, draft = null, drag = null, lastBox = '';

export function busyTyping() {
  return !!typed() || !!ui.side && [].some.call(panel.querySelectorAll('textarea'), function (x) { return x === document.activeElement || x.value.trim(); });
}

function copyAll() {
  var md = toMd();
  function ok() { host.toast(t('已复制全部批注', 'All comments copied'), 2000); }
  function fallback() {
    var ta = el('textarea');
    ta.value = md;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); ok(); } catch (e) {}
    ta.remove();
  }
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(md).then(ok, fallback);
  else fallback();
}

var KIND = { h1: ['标题', 'Title'], h2: ['标题', 'Title'], h3: ['小标题', 'Heading'], li: ['列表里的一条', 'List item'], td: ['表格里的一格', 'Table cell'], th: ['表头的一格', 'Header cell'],
  p: ['一段字', 'Paragraph'], img: ['图片', 'Image'], table: ['表格', 'Table'], svg: ['图', 'Graphic'] };
function whereOf(th, name) {
  var pg = name ? t('第 ' + (host.pages().indexOf(name) + 1 || '?') + ' 页', 'Slide ' + (host.pages().indexOf(name) + 1 || '?')) : t('整份稿子', 'Whole deck');
  if (!name) return pg;
  var tag = th.at ? th.at.tag : th.selector ? (/([a-z0-9]+):nth-of-type\(\d+\)$/.exec(th.selector) || [])[1] : '';
  var what = th.kind === 'area' ? t('一块区域', 'An area') : th.kind !== 'el' ? t('整页', 'Whole slide') : th.chart ? t('图表', 'Chart') : KIND[tag] ? t(KIND[tag][0], KIND[tag][1]) : t('一个块', 'A block');
  return pg + '　' + what + (th.kind === 'el' && th.quote ? '「' + short(th.quote).slice(0, 16) + '」' : '') + (host.deck.langs.length > 1 && th.lang !== host.current().lang ? ' [' + th.lang + ']' : '');
}
function ago(ts) {
  var d = (Date.now() - new Date(ts).getTime()) / 60000;
  if (!ts || isNaN(d)) return '';
  if (d < 1) return t('刚刚', 'just now');
  if (d < 60) return Math.floor(d) + t(' 分钟前', ' min ago');
  if (d < 1440) return Math.floor(d / 60) + t(' 小时前', ' h ago');
  if (d < 43200) return Math.floor(d / 1440) + t(' 天前', ' d ago');
  return ts.slice(0, 10);
}
function anchorOf(node, c) {
  var numbered = node && node !== c.el && node.closest(ANCHORED);
  if (numbered && c.el.contains(numbered)) return { kind: 'el', at: host.anchorOf(numbered), node: numbered, chart: numbered.hasAttribute('data-chart') || !!(node.closest('[data-chart]') && c.el.contains(node.closest('[data-chart]'))) };
  if (!node || node === c.el || !c.el.contains(node)) return { kind: 'page' };
  return { kind: 'el', selector: pathOf(node, c.el), node: node };
}

var panel = el('div'), pins = el('div'), card = el('div'), areaBox = el('div');
panel.id = 'rv';
pins.id = 'rv-pins';
card.id = 'rv-card';
areaBox.id = 'rv-area';

function slideBox() { var c = host.current(), r = c.el.getBoundingClientRect(); return { r: r, k: r.width / c.el.offsetWidth || 1 }; }
function pointOf(th, c, b, corner) {
  if (th.kind === 'area') return { x: b.r.left + (th.area.x + th.area.w) * b.k, y: b.r.top + th.area.y * b.k };
  var n = th.kind === 'el' && find(th, c.el), a = n && n !== c.el ? n.getBoundingClientRect() : null;
  if (a) return th.pin ? { x: a.left + th.pin.x * a.width, y: a.top + th.pin.y * a.height } : { x: a.right, y: a.top };
  if (th.kind === 'page' && th.pin) return { x: b.r.left + th.pin.x * b.k, y: b.r.top + th.pin.y * b.k };
  return { x: b.r.right - 22 - 30 * corner.n++, y: b.r.top + 22 };
}
function pinsOn() { return document.body.classList.contains('sh') || !!ui.side; }
function here() { var c = host.current(); return marksOf(c.name).filter(function (th) { return th.lang === c.lang; }); }
function drawPins() {
  pins.innerHTML = '';
  areaBox.style.display = 'none';
  [].forEach.call(stage.querySelectorAll('.rv-hot'), function (n) { n.classList.remove('rv-hot'); });
  if (!pinsOn()) return;
  var c = host.current(), b = slideBox(), corner = { n: 0 };
  here().forEach(function (th) {
    if (closed(th) && !showResolved && th.id !== openId) return;
    var at = pointOf(th, c, b, corner), all = msgs(th), who = (all[0] && all[0].by || '').trim();
    var pin = el('button', 'rv-pin' + (closed(th) ? ' done' : '') + (th.id === openId ? ' on' : '') + (all.length && !all[all.length - 1].mine && !closed(th) ? ' new' : ''), closed(th) ? '✓' : who ? who.slice(0, 1).toUpperCase() : '…');
    pin.style.left = at.x + 'px';
    pin.style.top = at.y + 'px';
    pin.title = (all[0] ? all[0].text : '').slice(0, 60);
    pin.onclick = function (e) { e.stopPropagation(); if (openId === th.id) closeCard(); else openCard(th.id); };
    pin.onmouseenter = function () { glow(th, true); };
    pin.onmouseleave = function () { if (openId !== th.id) glow(th, false); };
    pins.appendChild(pin);
    if (th.id === openId) glow(th, true);
  });
  if (draft && draft.area) showArea(draft.area, b);
}
function showArea(a, b) {
  areaBox.style.cssText = 'display:block;left:' + (b.r.left + a.x * b.k) + 'px;top:' + (b.r.top + a.y * b.k) + 'px;width:' + a.w * b.k + 'px;height:' + a.h * b.k + 'px';
}
function glow(th, on) {
  var c = host.current();
  if (th.lang !== c.lang || marksOf(c.name).indexOf(th) < 0) return;
  if (th.kind === 'area') { if (on) showArea(th.area, slideBox()); else areaBox.style.display = 'none'; return; }
  var n = th.kind === 'el' && find(th, c.el);
  if (n && n !== c.el) n.classList.toggle('rv-hot', on);
}

export function typed() { var ta = card.classList.contains('open') && card.querySelector('textarea'); return ta ? ta.value.trim() : ''; }
function keepTyped() { var text = typed(); if (text) post(text, true); }
export function closeCard() {
  if (!openId && !draft) return false;
  keepTyped();
  openId = null;
  draft = null;
  card.classList.remove('open');
  redraw();
  return true;
}
function openCard(id) {
  var hit = byId(id);
  if (!hit) return;
  if (inMaster()) { say(MV_NO); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); return; }
  keepTyped();
  draft = null;
  openId = id;
  if (hit.page) {
    var list = host.list(hit.th.lang), c = host.current();
    if (c.name !== hit.page || c.lang !== hit.th.lang) for (var k = 0; k < list.length; k++) if (list[k].getAttribute('data-page') === hit.page) host.show(k, hit.th.lang);
  }
  openId = id;
  redraw();
  var box = card.querySelector('textarea');
  if (box) box.focus();
}
function refused() {
  if (inMaster()) { say(MV_NO); return true; }
  if (!isNewPage(host.current().name)) return false;
  host.toast(t('这一页是新的，还没保存。先保存（⌘S）再写批注', 'This slide is new and not saved yet. Save (⌘S) before commenting'), 4000);
  return true;
}
function start(a, quote, pt) {
  if (refused()) return false;
  keepTyped();
  var c = host.current();
  openId = null;
  draft = { kind: a.kind, page: c.name, lang: c.lang, at: a.at, selector: a.selector, area: a.area, pin: a.pin, chart: a.chart, quote: a.chart ? '' : quote || '', pt: pt };
  if (a.node && !pt) { var r = a.node.getBoundingClientRect(); draft.pt = { x: r.right, y: r.top }; }
  openSide('comments');
  var box = card.querySelector('textarea');
  if (box) box.focus();
  return true;
}
function post(text, quiet) {
  text = text.trim();
  if (!text) return;
  var m = { by: me(), ts: new Date().toISOString(), text: text }, was = card.querySelector('textarea');
  if (was) was.value = '';
  if (draft) {
    var th = { id: newId(), kind: draft.kind, lang: draft.lang, quote: draft.quote, msgs: [m] };
    ['at', 'selector', 'area', 'pin', 'chart'].forEach(function (k) { if (draft[k]) th[k] = draft[k]; });
    addThread(th, draft.page);
    draft = null;
    openId = th.id;
  } else {
    var hit = byId(openId);
    if (!hit) return;
    reply(hit.th, m);
  }
  save();
  if (quiet) return;
  redraw();
  var box = card.querySelector('textarea');
  if (box) box.focus();
}
function field(placeholder, send) {
  var ta = el('textarea');
  ta.placeholder = placeholder;
  ta.rows = 1;
  ta.oninput = function () { ta.style.height = 'auto'; ta.style.overflowY = ta.scrollHeight > 158 ? 'auto' : 'hidden'; ta.style.height = Math.min(ta.scrollHeight + 2, 160) + 'px'; };
  ta.onkeydown = function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); send(ta.value); }
  };
  return ta;
}
function drawCard() {
  var hit = openId && byId(openId), th = hit && hit.th, was = card.querySelector('textarea'), owner = card._for;
  var keep = was ? was.value : '', focused = !!was && document.activeElement === was;
  card.innerHTML = '';
  card._for = th ? th.id : draft;
  if (!th && !draft) { card.classList.remove('open'); openId = null; return; }
  var head = el('div', 'rv-chead'), x = el('button', 'rv-x', '×');
  head.appendChild(el('span', '', th ? whereOf(th, hit.page) : whereOf(draft, draft.kind === 'deck' ? '' : draft.page)));
  x.title = t('关掉（Esc）', 'Close (Esc)');
  x.onclick = closeCard;
  if (th) {
    var more = el('button', 'rv-x', '⋯'), menu = el('div', 'rv-menu'), sure = false;
    var flip = el('button', '', closed(th) ? t('重新打开', 'Reopen') : t('解决', 'Resolve')), del = el('button', '', t('删掉这一串', 'Delete thread'));
    flip.onclick = function () { var to = !closed(th); keepTyped(); resolve(th, to); save(); if (closed(th)) closeCard(); else redraw(); };
    del.onclick = function () {
      if (!sure) { sure = true; del.textContent = t('再点一次就删掉', 'Click again to delete'); return; }
      drop(hit);
      save();
      closeCard();
    };
    menu.appendChild(flip);
    menu.appendChild(del);
    more.title = t('更多', 'More');
    more.onclick = function () { menu.classList.toggle('open'); };
    head.appendChild(more);
    head.appendChild(menu);
  }
  head.appendChild(x);
  card.appendChild(head);
  if (partial(th || draft)) card.appendChild(el('p', 'rv-cquote', short((th || draft).quote)));
  if (th) {
    var list = el('div', 'rv-msgs');
    msgs(th).forEach(function (m) {
      var row = el('div', 'rv-msg' + (m.mine ? '' : ' theirs')), top = el('p', 'rv-who');
      top.appendChild(el('b', '', m.by || t('没署名', 'No name')));
      top.appendChild(el('span', '', ago(m.ts)));
      row.appendChild(top);
      row.appendChild(el('p', 'rv-text', m.text));
      list.appendChild(row);
    });
    card.appendChild(list);
    if (lost(th) || th.kind === 'el' && th.lang === host.current().lang && !find(th, host.current().el)) card.appendChild(el('p', 'rv-hint', t('原来挂的地方现在找不到了', 'The place it was attached to is gone')));
  }
  var foot = el('div', 'rv-cfoot'), ta = field(th ? t('回复，回车发出', 'Reply, Enter to send') : t('写批注，回车发出', 'Comment, Enter to send'), post);
  if (card._for === owner) { ta.value = keep; if (keep) ta.oninput(); }
  foot.appendChild(ta);
  var send = el('button', 'rv-btn', t('发出', 'Send'));
  send.onclick = function () { post(ta.value); };
  foot.appendChild(send);
  if (th) {
    var ok = el('button', 'rv-btn', closed(th) ? t('重新打开', 'Reopen') : t('解决', 'Resolve'));
    ok.onclick = function () { var to = !closed(th); keepTyped(); resolve(th, to); save(); if (closed(th)) closeCard(); else redraw(); };
    foot.appendChild(ok);
  }
  card.appendChild(foot);
  card.classList.add('open');
  placeCard();
  if (focused && card._for === owner) ta.focus();
  var all = card.querySelector('.rv-msgs');
  if (all) all.scrollTop = all.scrollHeight;
}
function placeCard() {
  if (!card.classList.contains('open')) return;
  var hit = openId && byId(openId), th = hit && hit.th, c = host.current(), pt = draft && draft.pt, W = card.offsetWidth, H = card.offsetHeight;
  if (th && hit.page === c.name && th.lang === c.lang) pt = pointOf(th, c, slideBox(), { n: 0 });
  if (draft && draft.area) { var b = slideBox(); pt = { x: b.r.left + (draft.area.x + draft.area.w) * b.k, y: b.r.top + draft.area.y * b.k }; }
  if (!pt) { var pr = panel.getBoundingClientRect(); pt = { x: (ui.side && pr.left > 1 ? pr.left : innerWidth) - W - 30, y: 150 }; }
  var x = pt.x + 18, y = pt.y - 12, edge = ui.side && panel.getBoundingClientRect().left > 1 ? panel.getBoundingClientRect().left : innerWidth;
  if (x + W > edge - 8) x = pt.x - W - 18;
  card.style.left = Math.max(8, x) + 'px';
  card.style.top = Math.max(8, Math.min(y, innerHeight - H - 8)) + 'px';
}

export function addMark(kind, tag, quote, node, note) {
  var c = host.current(), a = anchorOf(node, c);
  if (!start(a, a.kind === 'el' ? quote : '')) return false;
  if (note) post(note);
  return true;
}

function chips(list, value, onPick) {
  var row = el('div', 'rv-chips');
  list.forEach(function (item) {
    var b = el('button', item[0] === value ? 'on' : '', zh() ? item[1] : item[2]);
    b.onclick = function () { onPick(item[0] === value ? '' : item[0]); };
    row.appendChild(b);
  });
  return row;
}
export function redrawSide() { if (ui.side) render(); }
export function redraw() { if (ui.side) render(); else { drawPins(); drawCard(); } }

var PANELS = [['comments', '批注', 'Comments'], ['format', '格式', 'Format', drawFormat], ['history', '历史', 'History', history]];
export function offered(panel) { return panel === 'comments' || !host.isPresenter && (panel === 'history' || editing()); }
function render() {
  var c = host.current();
  panel.innerHTML = '';
  var head = el('div', 'rv-head');
  head.appendChild(el('b', '', inMaster() ? t('母版视图', 'Master view') : t('第 ' + (c.index + 1) + ' 页', 'Slide ' + (c.index + 1))));
  var close = el('button', 'rv-x', '×');
  close.title = t('收起右栏', 'Close the panel');
  close.onclick = closeSide;
  head.appendChild(close);
  panel.appendChild(head);
  var all = PANELS.filter(function (x) { return offered(x[0]); }), mine = all.filter(function (x) { return x[0] === ui.side; })[0];
  if (all.length > 1) {
    var tabs = el('div', 'rv-tabs');
    all.forEach(function (x) {
      var b = el('button', x === mine ? 'on' : '', zh() ? x[1] : x[2]);
      b.onclick = function () { openSide(x[0]); };
      tabs.appendChild(b);
    });
    panel.appendChild(tabs);
  }
  if (mine[3]) {
    var box = el('div', 'rv-marks');
    panel.appendChild(box);
    mine[3](box);
    drawPins();
    drawCard();
    return;
  }
  marksOf(c.name).forEach(function (th) { if (th.lang === c.lang) upgrade(th, c.el); });

  var bar2 = el('div', 'rv-bar'), seg = el('div', 'rv-seg'), res = el('label', 'rv-check'), box2 = el('input'), more = el('button', 'rv-x', '⋯'), menu = el('div', 'rv-menu');
  [['page', t('这一页', 'This slide')], ['all', t('全部', 'All')]].forEach(function (x) {
    var n = 0;
    each(function (th, name) { if (!closed(th) && (x[0] === 'all' || name === c.name)) n++; });
    var b = el('button', scope === x[0] ? 'on' : '', x[1] + (n ? ' ' + n : ''));
    b.onclick = function () { scope = x[0]; render(); };
    seg.appendChild(b);
  });
  box2.type = 'checkbox';
  box2.checked = showResolved;
  box2.onchange = function () { showResolved = box2.checked; render(); };
  res.appendChild(box2);
  res.appendChild(document.createTextNode(t('显示已解决', 'Show resolved')));
  var copy = el('button', '', t('复制全部批注', 'Copy all comments'));
  copy.onclick = function () { menu.classList.remove('open'); copyAll(); };
  menu.appendChild(copy);
  more.title = t('更多', 'More');
  more.onclick = function () { menu.classList.toggle('open'); };
  [seg, res, more, menu].forEach(function (n) { bar2.appendChild(n); });
  panel.appendChild(bar2);

  var add = el('button', 'rv-btn rv-new' + (picking() ? ' on' : ''), picking() ? t('点页面上一处，或拖一个框', 'Click a spot or drag a box') : t('＋ 新建批注', '+ New comment'));
  add.title = t('新建批注（C）', 'New comment (C)');
  add.onclick = function () { newComment(); };
  add.disabled = inMaster();
  panel.appendChild(add);
  var whole = field(t('对整份稿子说一句，回车发出', 'Say something about the whole deck, Enter to send'), function (v) {
    if (!v.trim()) return;
    addThread({ id: newId(), kind: 'deck', lang: c.lang, quote: '', msgs: [{ by: me(), ts: new Date().toISOString(), text: v.trim() }] });
    scope = 'all';
    save();
    render();
  });
  whole.className = 'rv-whole';
  whole.disabled = inMaster();
  panel.appendChild(whole);

  var rows = [];
  each(function (th, name) {
    if (scope === 'page' && name !== c.name) return;
    if (closed(th) && !showResolved) return;
    var m = msgs(th);
    rows.push({ th: th, name: name, m: m, last: m.length ? m[m.length - 1].ts || '' : '' });
  });
  rows.sort(function (a, b) { return a.last < b.last ? 1 : a.last > b.last ? -1 : 0; });
  var list = el('div', 'rv-list');
  rows.forEach(function (x) {
    var th = x.th, m = x.m, gone = !closed(th) && (lost(th) || legacyLost[th.id] || th.kind === 'el' && x.name === c.name && th.lang === c.lang && !find(th, c.el));
    var row = el('button', 'rv-th' + (closed(th) ? ' done' : '') + (th.id === openId ? ' on' : ''));
    row.appendChild(el('span', 'rv-where', (closed(th) ? '✓ ' : '') + whereOf(th, x.name) + (gone ? t('　找不到原位置', '  place lost') : '')));
    row.appendChild(el('span', 'rv-text', m[0] ? m[0].text : ''));
    var meta = el('span', 'rv-meta', ((m[0] && m[0].by) || t('没署名', 'No name')) + '　' + ago(x.last) + (m.length > 1 ? '　' + (m.length - 1) + t(' 条回复', m.length > 2 ? ' replies' : ' reply') : ''));
    if (m.length && !m[m.length - 1].mine && !closed(th)) meta.appendChild(el('i', '', t('有新回复', 'New reply')));
    row.appendChild(meta);
    row.onclick = function () { openCard(th.id); };
    row.onmouseenter = function () { glow(th, true); };
    row.onmouseleave = function () { if (openId !== th.id) glow(th, false); };
    list.appendChild(row);
  });
  if (!rows.length) list.appendChild(el('p', 'rv-hint', scope === 'page' ? t('这一页没有批注', 'No comments on this slide') : t('没有批注', 'No comments')));
  panel.appendChild(list);

  if (host.deck.compare && !host.deck.compareArchive && host.deck.old.indexOf(c.name) >= 0) {
    panel.appendChild(el('p', 'rv-sub', t('这一页用哪版（Tab 对比）', 'Which version to use (Tab to compare)')));
    panel.appendChild(chips([['new', '新版', 'New'], ['old', '旧版 ' + host.deck.compare, 'Old ' + host.deck.compare]], state.choices[c.name] || '', function (v) {
      choose(c.name, v);
      save();
      render();
    }));
  }
  if (!served) panel.appendChild(el('p', 'rv-hint', t('批注只存在这台电脑的浏览器里，要带走请点 ⋯ 复制', 'Comments stay in this browser only. Use ⋯ to copy them')));
  drawPins();
  drawCard();
}

export function showSide() {
  panel.classList.toggle('open', !!ui.side);
  document.body.classList.toggle('rv-open', !!ui.side);
  host.fit();
  try { sessionStorage.setItem('rv-open', ui.side ? '1' : ''); } catch (e) {}
  redraw();
  if (ui.side) document.dispatchEvent(new CustomEvent('deck:panel', { detail: 'rv' }));
}

export function showMode() {
  drag = null;
  if (hover) { hover.classList.remove('rv-hover'); hover = null; }
  if (!picking()) { redraw(); return; }
  closeCard();
  host.toast(t('点页面上一处，或拖一个框｜回车批注整页｜Esc 退出', 'Click a spot or drag a box | Enter for the whole slide | Esc to leave'), 3500);
}
export function cardOpen() { return !!(openId || draft); }
export function commentOnPage() { start({ kind: 'page' }, ''); }
export function panelField() { var a = document.activeElement; return a && panel.contains(a) && a.closest('input,textarea,select') ? a : null; }
export function newComment() {
  if (refused()) return;
  var c = host.current(), s = getSelection(), txt = String(s).trim(), n = s.rangeCount ? s.anchorNode : null, u = n && (n.nodeType === 1 ? n : n.parentElement);
  var picked = one();
  if (txt && u && c.el.contains(u)) { var box = s.getRangeAt(0).getBoundingClientRect(); start(anchorOf(u, c), txt.length > 200 ? txt.slice(0, 200) + '…' : txt, { x: box.right, y: box.top }); }
  else if (picked && c.el.contains(picked)) start(anchorOf(picked, c), snippet(picked));
  else enter({ is: picking() ? 'idle' : 'pick' });
}
function inPage(e) { var b = slideBox(); return { x: Math.round((e.clientX - b.r.left) / b.k), y: Math.round((e.clientY - b.r.top) / b.k), b: b }; }

var btn = el('button');
btn.id = 'rvb';
btn.setAttribute('data-zh', '批注');
btn.setAttribute('data-en', 'Comments');
btn.setAttribute('data-key', 'C');
btn.onclick = toggleSide;

export function mount() {
  document.addEventListener('deck:swap', refreshWhere);
  [panel, areaBox, pins, card].forEach(function (n) { document.body.appendChild(n); });
  host.addInset(function () {
    if (!ui.side) return [0, 0];
    var r = panel.getBoundingClientRect();
    if (!r.width) return [0, 0];
    if (r.left > 1) return [r.width, 0];
    var b = bar.getBoundingClientRect(), H = document.documentElement.clientHeight;
    return [0, H - Math.min(r.top, b.height ? b.top - 8 : r.top)];
  });
  document.addEventListener('deck:panel', function (e) {
    if (e.detail !== 'rv' && matchMedia('(max-width:640px),(max-height:500px)').matches) closeSide();
  });
  setInterval(function () {
    var r = host.current().el.getBoundingClientRect(), key = [r.left, r.top, r.width, pinsOn()].join();
    if (key === lastBox) return;
    lastBox = key;
    drawPins();
    placeCard();
  }, 200);
  stage.addEventListener('mouseover', function (e) {
    if (!picking() || drag && drag.moved) return;
    if (hover) hover.classList.remove('rv-hover');
    hover = host.current().el.contains(e.target) && e.target !== host.current().el ? e.target.closest(ANCHORED) || e.target : null;
    if (hover) hover.classList.add('rv-hover');
  });
  stage.addEventListener('mousedown', function (e) {
    if (!picking() || e.button || !host.current().el.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    if (draft) closeCard();
    drag = { x: e.clientX, y: e.clientY, from: inPage(e), target: e.target, moved: false };
  }, true);
  addEventListener('mousemove', function (e) {
    if (!drag) return;
    if (!drag.moved && Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) < 8) return;
    drag.moved = true;
    if (hover) { hover.classList.remove('rv-hover'); hover = null; }
    var p = inPage(e), c = host.current().el, W = c.offsetWidth, H = c.offsetHeight;
    var x1 = Math.max(0, Math.min(drag.from.x, p.x)), y1 = Math.max(0, Math.min(drag.from.y, p.y)), x2 = Math.min(W, Math.max(drag.from.x, p.x)), y2 = Math.min(H, Math.max(drag.from.y, p.y));
    drag.area = { x: x1, y: y1, w: x2 - x1, h: y2 - y1, W: W, H: H };
    showArea(drag.area, p.b);
  }, true);
  addEventListener('mouseup', function (e) {
    if (!drag) return;
    var d = drag, c = host.current();
    drag = null;
    if (d.moved) { if (d.area.w > 12 && d.area.h > 12) start({ kind: 'area', area: d.area }, ''); else areaBox.style.display = 'none'; return; }
    var a = anchorOf(d.target === c.el ? null : d.target.closest(ANCHORED) || d.target, c);
    if (a.kind === 'el') { var r = a.node.getBoundingClientRect(); a.pin = { x: +((e.clientX - r.left) / r.width).toFixed(3), y: +((e.clientY - r.top) / r.height).toFixed(3) }; }
    else a.pin = { x: d.from.x, y: d.from.y };
    start(a, a.kind === 'el' ? snippet(a.node) : '', { x: e.clientX, y: e.clientY });
  }, true);
  stage.addEventListener('click', function (e) {
    if (!picking()) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  document.addEventListener('mousedown', function (e) {
    [].forEach.call(document.querySelectorAll('.rv-menu.open'), function (m) { if (!m.contains(e.target) && !(m.previousElementSibling && m.previousElementSibling.contains(e.target))) m.classList.remove('open'); });
    if (picking() || !card.classList.contains('open') || card.contains(e.target) || pins.contains(e.target) || panel.contains(e.target)) return;
    var ta = card.querySelector('textarea');
    if (!ta || !ta.value.trim()) closeCard();
  });
  addEventListener('keydown', function (e) {
    var field = e.target.closest && e.target.closest('input,textarea,select,[contenteditable]');
    function stop() { e.preventDefault(); e.stopImmediatePropagation(); }
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && (e.key === 'm' || e.key === 'M')) { stop(); newComment(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('#rv button,#rv-card button')) { e.stopImmediatePropagation(); return; }
    if (e.key === 'Escape') {
      if (e.isComposing || e.keyCode === 229) return;
      if (closeCard()) stop();
      else if (picking()) { enter({ is: 'idle' }); stop(); }
      else if (field && panel.contains(field)) { field.blur(); stop(); }
      return;
    }
    if (field) return;
    if (picking() && e.key === 'Enter') { stop(); commentOnPage(); }
    else if (e.key === 'c' || e.key === 'C') { newComment(); stop(); }
  }, true);
  document.addEventListener('deck:show', function () {
    keepTyped();
    var hit = openId && byId(openId), c = host.current();
    if (draft || hit && hit.page && (hit.page !== c.name || hit.th.lang !== c.lang)) { openId = null; draft = null; }
    redraw();
  });
  host.addToBar(btn);
  host.addShortcut('C', '批注：点一处或拖一个框，写一句', 'Comment: click a spot or drag a box', 'V');
  load(function () {
    var was = '';
    try { was = sessionStorage.getItem('rv-open'); } catch (e) {}
    if (was && !ui.side) openSide('comments'); else drawPins();
    changed();
    if (!served) return;
    flush(true);
    watch();
  });
}
