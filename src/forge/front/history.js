import { el, get, NAME, norm, post, t, who } from './dom.js';
import { isLayer, numberOf } from './address.js';
import { redrawSide } from './comments.js';
import { aimAt, applied, dirty, drops, hold, isList, known, landOn, layPages, local, ops, reload, sending, served, settle } from './doc.js';
import { commit, cur } from './text.js';
import { go, inMaster, showAt } from './ui.ts';
import * as host from './host.ts';

export var TAB = 'deck-forge-tab:' + location.pathname;

function blocked() {
  if (cur) commit();
  if (!dirty().length && !ops.length) return false;
  host.toast(t('先保存（⌘S）或放弃没保存的改动，再用这个', 'Save (⌘S) or discard your unsaved changes first'), 4000);
  return true;
}
function reloadOnHistory() {
  try { sessionStorage.setItem(TAB, 'history'); } catch (e) {}
  fetch('api/mtime').then(function () { location.reload(); }, function () { location.reload(); });
}
function undoOne(c) {
  if (sending || blocked()) return;
  hold(true);
  post('api/undo', { id: c.id }).then(function (res) {
    hold(false);
    if (res.code !== 200) { host.toast(res.body.error || t('没撤掉', 'Not undone'), 5000); return; }
    if (res.body.token) applied[res.body.token] = 1;
    settle(res.body);
    if (!isList(c)) showAt(c, c.lang || host.current().lang);
    else if (inMaster()) go({ at: 'edit' });
    if (c.op === 'page-del') landOn([res.body.file]);
    if (drops(c)) aimAt({ layout: c.layout });
    Promise.all((res.body.files || [res.body.file]).filter(known).map(reload)).then(function () {
      layPages();
      host.toast(t('已撤掉', 'Undone'), 1200);
      redrawSide();
    });
  }, function () { hold(false); host.toast(t('没撤掉：本地服务停了', 'Not undone: the local server stopped'), 4000); });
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
export function history(into) {
  into.innerHTML = '';
  if (!served || !local) { into.appendChild(el('p', 'rv-hint', why())); return; }
  into.appendChild(signature());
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
            if (r.code !== 200) { host.toast(r.body.error, 5000); return; }
            if (r.body.left) host.toast(t(r.body.left + ' 处后来又改过，没撤', r.body.left + ' places changed since and were left'), 5000);
            if (r.body.token) applied[r.body.token] = 1;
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
      row.appendChild(el('p', 'rv-hint', (isLayer(c) ? '' : (numberOf(c) || '?') + '  ') + c.page + (host.deck.langs.length > 1 && c.lang ? '　' + c.lang : '') + '　' + (c.batch || c.label ? '' : c.what + '　') +
        (c.by ? c.by + '　' : '') + when(c.ts) + (lost ? t('　后来又改过', '　changed again since')
          : c.sync.length && j.done.indexOf(c.id) < 0 ? t('　待同步 ', '　to sync: ') + c.sync.join(t('、', ', ')) : '')));
      row.onclick = function () { showAt(c, c.lang || host.current().lang); };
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
function signature() {
  var row = el('label', 'fe-who', t('你的名字', 'Your name')), input = el('input');
  input.value = who();
  input.maxLength = 40;
  input.title = t('改动历史里写是谁改的。记在这台电脑的浏览器里', 'Shown in the history as who made the change. Kept in this browser');
  input.onchange = function () { try { localStorage.setItem(NAME, input.value.trim()); } catch (e) {} };
  input.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') input.blur(); };
  row.appendChild(input);
  return row;
}
function replaceForm() {
  var form = el('div', 'ed-replace'), find = el('input'), to = el('input'), all = el('input'), go = el('button', 'rv-btn', t('查一下会改到哪', 'Find what would change')), out = el('div', 'rv-marks');
  find.placeholder = t('全部替换：查找', 'Replace all: find');
  to.placeholder = t('替换为', 'Replace with');
  form.appendChild(find);
  form.appendChild(to);
  if (host.deck.langs.length > 1) {
    var lab = el('label', 'rv-hint');
    all.type = 'checkbox';
    lab.appendChild(all);
    lab.appendChild(document.createTextNode(t(' 所有语言（不勾只换当前语言）', ' All languages (otherwise the current one only)')));
    form.appendChild(lab);
  }
  form.appendChild(go);
  form.appendChild(out);
  function body(write) { return { find: find.value, to: to.value, langs: all.checked ? null : [host.current().lang], by: who(), write: write }; }
  go.onclick = function () {
    if (!find.value) return;
    post('api/replace', body(false)).then(function (r) {
      out.innerHTML = '';
      if (r.code !== 200) { out.appendChild(el('p', 'rv-hint', r.body.error)); return; }
      r.body.hits.forEach(function (h) {
        var row = el('div', 'rv-mark');
        row.appendChild(el('span', 'rv-quote', (isLayer(h) ? h.page : numberOf(h) + '  ' + h.page) + (host.deck.langs.length > 1 ? '　' + h.lang : '') + (h.cell ? '　' + h.cell : '')));
        row.appendChild(el('p', 'rv-hint', '「' + clip(h.old, 60) + '」'));
        out.appendChild(row);
      });
      if (!r.body.hits.length) { out.appendChild(el('p', 'rv-hint', t('没找到', 'Nothing found'))); return; }
      var ok = el('button', 'rv-btn rv-main', t('换掉这 ' + r.body.hits.length + ' 处', 'Replace these ' + r.body.hits.length));
      ok.onclick = function () {
        if (blocked()) return;
        post('api/replace', body(true)).then(function (w) {
          if (w.code !== 200) { host.toast(w.body.error, 5000); return; }
          if (w.body.token) applied[w.body.token] = 1;
          reloadOnHistory();
        });
      };
      out.appendChild(ok);
    });
  };
  [find, to].forEach(function (i) { i.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter') go.onclick(); }; });
  return form;
}
