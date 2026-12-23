import { $, has } from './dom.js';
import { BIG, cancelDrag, dropSels, nudge, one, picked, remove, select, whyNot } from './canvas.js';
import { help, MV_NO, refresh, say } from './chrome.js';
import { closeCard } from './comments.js';
import { local, redo, save, undo } from './doc.js';
import { blankPage, copyPages, deletePages, layoutHere, left, movePages, pickAll } from './pages.js';
import { closeDlg, dlg, menu } from './pop.js';
import { commit, cur, start, unitAt } from './text.js';
import { cameFromEdit, full, leaveMaster, masterOn, openHistory, play, setView, toggleMaster, toggleNotes, view } from './ui.js';
import * as host from './host.ts';

export var PASS = { v: '换给谁看', l: '换语言', c: '新建批注', n: '讲稿栏', g: '出血线', o: '总览' };

export function mountKeys() {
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
      if (closeCard()) return;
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
    if (/^Arrow/.test(k)) { stop(); host.show(host.current().index + (k === 'ArrowDown' || k === 'ArrowRight' ? 1 : -1)); return; }
    if (k === 'PageUp' || k === 'PageDown' || k === 'Home' || k === 'End') return;
    if (k.length === 1) {
      if (k === '?' || k === '？') { stop(); help(); }
      else if (low === 'm') { stop(); toggleMaster(); }
      else if (masterOn && (low === 'n' || low === 'o')) { stop(); say(MV_NO); }
      else if (low === 'n') { stop(); if (has('v-nonotes')) $('ntb').click(); else toggleNotes(); }
      else if (PASS[low]) setTimeout(function () { host.fit(); refresh(); }, 80);
      else stop();
    }
  }, true);
}
