import { $, D, el, get, has } from './dom.js';
import { BIG, cancelDrag, dropSels, mountCanvas, nudge, one, picked, remove, select, whyNot } from './canvas.js';
import { help, mountChrome, MV_NO, refresh, say, status, top } from './chrome.js';
import { dirty, discard, local, makesPage, nameIn, open, ops, redo, save, sending, undo, waiting } from './doc.js';
import { history, TAB } from './history.js';
import { blankPage, copyPages, deletePages, layoutHere, left, movePages, pickAll } from './pages.js';
import { closeDlg, dlg, menu, mountPop } from './pop.js';
import { drawFormat } from './props.js';
import { askLink, bold, colour, commit, cur, current, italic, start, sup, underline, unitAt } from './text.js';
import { cameFromEdit, enterMaster, full, leaveMaster, masterOn, mountUi, MV, openHistory, openRight, play, setView, toggleMaster, toggleNotes, view } from './ui.js';

export var Q = new URLSearchParams(location.search), startAt = location.hash;

export var PASS = { v: '换给谁看', l: '换语言', c: '新建批注', n: '讲稿栏', g: '出血线', o: '总览' };

export function mount() {
  D.applied = D.applied || {};
  D.busy = function () { return !!cur || sending; };
  mountPop();
  mountChrome();
  mountUi();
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
