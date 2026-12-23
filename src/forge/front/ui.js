import { $, has } from './dom.js';
import { addr, DECK_FILE, isLayer, layersIn, sameWhere, whereOf } from './address.js';
import { dropSels, followSels, placeBox } from './canvas.js';
import { drawRibbon, MV_NO, refresh, say, status, top } from './chrome.js';
import { openSide, redrawSide } from './comments.js';
import { raws, work } from './doc.js';
import { buildThumbs, lastList, left, markCur } from './pages.js';
import { closeDlg, menu } from './pop.js';
import { commit, cur } from './text.js';
import * as host from './host.ts';

export var MV = 'deck-forge-master:' + location.pathname;
export var masterOn = false, cameFrom = null, mvNotes = false;

export function showAt(w, lang) {
  if (isLayer(w) !== masterOn) { if (masterOn) leaveMaster(w, lang); else enterMaster(w, lang); return; }
  var list = host.list(lang), c = host.current();
  for (var k = 0; k < list.length; k++) if (sameWhere(whereOf(list[k]), w) && (k !== c.index || lang !== c.lang)) host.show(k, lang);
}

export var view = 'show', cameFromEdit = false, editPanes = { nt: true, rv: false };
export function full() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
export function typing() { return !!cur; }
export function press(id) { return function () { var b = $(id); if (b) b.click(); }; }
function relayout() { setTimeout(function () { host.fit(); refresh(); }, 60); }
export function openRight(k, focus) {
  openSide(k);
  setTimeout(function () { host.fit(); refresh(); var i = focus && document.querySelector('#rv .ed-replace input'); if (i) i.focus(); }, 60);
}
export function right(k) { return function () { openRight(k); }; }
export function toggleRight(k) { if (has('rv-open')) { $('rvb').click(); relayout(); } else openRight(k); }
export function toggleNotes() { host.setNotes(!has('nt-open')); relayout(); }
export function toggleGuides() { document.body.classList.toggle('guides'); }
export function openHistory() { openRight('hi', true); }

export function setView(v) {
  if (v === 'show' && view === 'edit') {
    editPanes = { nt: has('nt-open'), rv: has('rv-open') };
    host.setNotes(false);
    if (editPanes.rv) $('rvb').click();
  }
  view = v;
  document.body.classList.toggle('sh', v === 'edit');
  host.restep();
  host.refilter();
  if (v === 'edit') {
    cameFromEdit = false;
    if (!has('v-nonotes')) host.setNotes(editPanes.nt);
    if (editPanes.rv && !has('rv-open') && $('rvb')) $('rvb').click();
    buildThumbs();
    drawRibbon();
  } else {
    if (cur) commit();
    menu.classList.remove('open');
    closeDlg();
  }
  host.fit();
  placeBox();
  redrawSide();
  setTimeout(function () { host.fit(); refresh(); }, 80);
}
export function layerIndex(w, lang, or) {
  var list = layersIn(lang);
  for (var k = 0; k < list.length; k++) if (sameWhere(whereOf(list[k]), w)) return k;
  return or || 0;
}
function remember() {
  try { if (masterOn) sessionStorage.setItem(MV, JSON.stringify(addr(whereOf(host.current().el)))); else sessionStorage.removeItem(MV); } catch (e) {}
}
export function enterMaster(w, lang) {
  if (masterOn || view !== 'edit') return;
  if (cur) commit();
  if ($('ov').classList.contains('open')) $('ovb').click();
  var c = host.current(), file = c.el.getAttribute('data-file'), raw = work[file] || raws[file] || {};
  lang = lang || c.lang;
  w = w || (typeof raw.layout === 'string' ? { file: DECK_FILE, layout: raw.layout } : { file: DECK_FILE });
  cameFrom = c.index;
  mvNotes = has('nt-open');
  host.setNotes(false);
  dropSels();
  masterOn = true;
  document.body.classList.add('sh-master');
  host.layers(true, layerIndex(w, lang));
  if (lang !== host.current().lang) host.show(layerIndex(w, lang), lang);
  remember();
  relayout();
}
export function leaveMaster(w, lang) {
  if (!masterOn) return;
  if (cur) commit();
  dropSels();
  masterOn = false;
  document.body.classList.remove('sh-master');
  host.layers(false, cameFrom || 0);
  cameFrom = null;
  if (w) showAt(w, lang || host.current().lang);
  if (mvNotes && !has('v-nonotes')) host.setNotes(true);
  mvNotes = false;
  remember();
  host.renumber();
  relayout();
}
export function toggleMaster() { if (masterOn) leaveMaster(); else enterMaster(); }
export function play(fromStart) {
  if (masterOn) { say(MV_NO); return; }
  cameFromEdit = true;
  setView('show');
  if (fromStart) host.show(0);
  var de = document.documentElement, req = de.requestFullscreen || de.webkitRequestFullscreen;
  if (req && !Q.has('nofs')) try { var r = req.call(de); if (r && r.catch) r.catch(function () {}); } catch (e) {}
}

export function mountUi() {
  host.hang({ viewport: function () {
    if (view !== 'edit') return null;
    var pad = 22, nt = $('nt'), l = left.offsetWidth, t = top.offsetHeight, r = has('rv-open') ? $('rv').offsetWidth : 0;
    var b = status.offsetHeight + (nt && has('nt-open') ? nt.offsetHeight : 0);
    return { x: l + pad, y: t + pad, w: innerWidth - l - r - pad * 2, h: innerHeight - t - b - pad * 2 };
  } });
  document.addEventListener('fullscreenchange', function () { if (!full() && view === 'show' && cameFromEdit) setView('edit'); });
  document.addEventListener('deck:show', function () {
    if (view !== 'edit') return;
    var c = host.current();
    var here = whereOf(c.el);
    followSels(here, c.lang);
    if (masterOn) remember();
    if (host.list() !== lastList) buildThumbs(); else markCur();
    refresh();
  });
  document.addEventListener('deck:version', function () { if (view === 'edit') { buildThumbs(); refresh(); } });
}

export var Q = new URLSearchParams(location.search);
