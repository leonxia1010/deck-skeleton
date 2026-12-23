import { el, get } from './dom.js';
import { mountCanvas, one, select } from './canvas.js';
import { mountChrome, status, top } from './chrome.js';
import { busy, discard, local, open, redo, save, sending, undo, unsaved, waiting } from './doc.js';
import { TAB } from './history.js';
import { mountKeys } from './keys.js';
import { left } from './pages.js';
import { mountPop } from './pop.js';
import { askLink, bold, colour, commit, current, italic, start, sup, underline } from './text.js';
import { enterMaster, full, mountUi, MV, openRight, Q, setView, view } from './ui.js';
import * as host from './host.ts';

var startAt = location.hash;

export function mount() {
  mountPop();
  mountChrome();
  mountUi();
  mountCanvas();
  mountKeys();
  addEventListener('beforeunload', function (e) { if (unsaved()) { e.preventDefault(); e.returnValue = ''; } });
  host.hang({
    busy: busy,
    unsaved: unsaved,
    ed: { waiting: function () { return waiting > 0 || sending; }, start: start, commit: commit, cur: current, save: save, discard: discard, undo: undo, redo: redo, bold: bold, italic: italic, underline: underline, sup: sup, link: askLink, colour: colour },
    shell: { view: function () { return view; }, set: setView, select: select, sel: one }
  });
  get('api/edit').then(function (res) {
    if (res.code !== 200) { host.toast(res.body.error); return; }
    open(res.body);
    if (!local) return;
    [top, left, status].forEach(function (n) { document.body.appendChild(n); });
    document.body.classList.add('ed-can');
    var back = el('button', '', '回到编辑');
    back.id = 'shb';
    back.onclick = function () { if (full()) document.exitFullscreen(); else setView('edit'); };
    host.addToBar(back);
    if (Q.has('show')) return;
    setView('edit');
    if (startAt) {
      try { window.history.replaceState(null, "", startAt); } catch (e) {}
      host.fromHash();
    }
    var keptTab = null, keptMaster = null;
    try { keptMaster = JSON.parse(sessionStorage.getItem(MV) || 'null'); } catch (e) {}
    if (keptMaster) enterMaster(keptMaster);
    try { keptTab = sessionStorage.getItem(TAB); sessionStorage.removeItem(TAB); } catch (e) {}
    if (keptTab) setTimeout(function () { openRight(keptTab); }, 0);
  }).catch(function () {});
}
