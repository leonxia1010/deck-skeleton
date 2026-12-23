import { el, get } from './dom.js';
import { mountCanvas, one, select } from './canvas.js';
import { mountChrome, status, top } from './chrome.js';
import { perform } from './commands.ts';
import { busy, discard, local, open, redo, save, sending, undo, unsaved, waiting } from './doc.js';
import { TAB } from './history.js';
import { mountKeys } from './keys.js';
import { left } from './pages.js';
import { mountPop } from './pop.js';
import { askLink, bold, colour, commit, current, italic, start, sup, underline } from './text.js';
import { editing, go, mountUi, query, rememberedLayer, revealSide } from './ui.ts';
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
    shell: { view: function () { return editing() ? 'edit' : 'show'; }, set: function (at) { go({ at: at, from: null }); }, select: select, sel: one }
  });
  get('api/edit').then(function (res) {
    if (res.code !== 200) { host.toast(res.body.error); return; }
    open(res.body);
    if (!local) return;
    [top, left, status].forEach(function (n) { document.body.appendChild(n); });
    document.body.classList.add('ed-can');
    var back = el('button', '', '回到编辑');
    back.id = 'shb';
    back.setAttribute('data-cmd', 'show-exit');
    back.onclick = function () { perform('show-exit'); };
    host.addToBar(back);
    if (query.has('show')) return;
    go({ at: 'edit' });
    if (startAt) {
      try { window.history.replaceState(null, "", startAt); } catch (e) {}
      host.fromHash();
    }
    var keptTab = null, keptLayer = rememberedLayer();
    if (keptLayer) go({ at: 'master', layer: keptLayer });
    try { keptTab = sessionStorage.getItem(TAB); sessionStorage.removeItem(TAB); } catch (e) {}
    if (keptTab) setTimeout(function () { revealSide(keptTab); }, 0);
  }).catch(function () {});
}
