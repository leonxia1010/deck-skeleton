import { $, D, el, get } from './dom.js';
import { mountCanvas, one, select } from './canvas.js';
import { mountChrome, MV_NO, say, status, top } from './chrome.js';
import { dirty, discard, local, makesPage, nameIn, open, ops, redo, save, sending, undo, waiting } from './doc.js';
import { history, TAB } from './history.js';
import { mountKeys } from './keys.js';
import { left } from './pages.js';
import { mountPop } from './pop.js';
import { drawFormat } from './props.js';
import { askLink, bold, colour, commit, cur, current, italic, start, sup, underline } from './text.js';
import { enterMaster, full, masterOn, mountUi, MV, openRight, setView, view } from './ui.js';

export var Q = new URLSearchParams(location.search), startAt = location.hash;

export function mount() {
  D.applied = D.applied || {};
  D.busy = function () { return !!cur || sending; };
  mountPop();
  mountChrome();
  mountUi();
  mountCanvas();
  D.rightTabs = [{ key: 'fm', zh: '格式', en: 'Format', at: 1, when: function () { return view === 'edit'; }, draw: drawFormat }];
  mountKeys();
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
