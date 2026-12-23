import { copy, get, isObj, norm, once, post, same, stage, t, who, without } from './dom.js';
import { addr, cellsOf, DECK_FILE, findBlock, isLayer, layersIn, listOf, nodeOf, pageSecs, refKey, refOf, sameWhere, slide, textKey, whereKey, whereOf } from './address.js';
import { clearGhost, dropGhost, ghostOps, moveSels, placeBox, pressing, warnAfter } from './canvas.js';
import { say, warn } from './notice.ts';
import { addMark, redrawSide } from './comments.js';
import { land, layerName, movePicks, naming, paint, rows } from './pages.js';
import { closeBox, openBox } from './pop.js';
import { commit, cur, finish, plainOf, rebreak, step } from './text.js';
import { go, inMaster, layerIndex, showAt, ui } from './ui.ts';
import * as host from './host.ts';

export var applied = {}, served = false, local = false, sending = false, revs = {}, raws = {};
export var pend = {}, past = [], future = [], showing = null, ops = [], work = {}, aim = null, renumbered = false;
export var disk = [], taken = [], stash = {}, laid = '', landing = null;

export function open(body) {
  served = true;
  local = !!body.local;
  revs = body.revs;
  raws = body.raws;
  disk = body.pages;
  taken = body.taken;
  laid = JSON.stringify(pagesNow().map(function (p) { return [p.file, p.hidden]; }));
  hadHistory = !!body.undo;
}
export function hold(on) { sending = on; }
export function landOn(files) { landing = files; }
export function aimAt(layer) { aim = layer; }
export function keepStored(src) { if (stored.indexOf(src) < 0) stored.push(src); }
export function track(r) { return pend[r.key] = r; }
export function record(x) { past.push(x); future = []; }

function blockOf(r) { var raw = work[r.file] || raws[r.file]; return raw ? findBlock(listOf(raw, r, r.lang), r.id) : null; }
export function sourceOf(r) {
  var b = blockOf(r);
  if (!b) return undefined;
  if (!r.cell) return textKey(b) ? b[textKey(b)] : undefined;
  var cells = Array.isArray(b.table) ? cellsOf(b.table[r.cell[0]]) : null;
  return cells ? cells[r.cell[1]] : undefined;
}
function setSource(r, value) {
  var raw = raws[r.file], b = raw ? findBlock(listOf(raw, r, r.lang), r.id) : null;
  if (!b) return;
  if (!r.cell) { b[textKey(b)] = copy(value); return; }
  cellsOf(b.table[r.cell[0]])[r.cell[1]] = copy(value);
}

export function flush() {
  if (cur || pressing) return;
  var list = queued;
  queued = [];
  list.forEach(function (x) { paintPage(x[0], x[1]); });
}
function dirtyOf(r) { return !same(r.value, r.src); }
export function dirty() { return Object.keys(pend).map(function (k) { return pend[k]; }).filter(dirtyOf); }
export function put(r, state) {
  r.html = state.html;
  r.value = state.value;
  if (!dirtyOf(r)) delete r.clash;
  var n = nodeOf(r);
  if (n && !(cur && cur.el === n)) {
    if (n.innerHTML !== r.html) n.innerHTML = r.html;
    rebreak(n);
    n.classList.toggle('ed-dirty', dirtyOf(r) && !r.clash);
    n.classList.toggle('ed-clash', !!r.clash);
    if (!n.getAttribute('class')) n.removeAttribute('class');
  }
  emit();
}
function isRename(o) { return o.op === 'rename'; }
function makes(o) { return o.op === 'layout-add' || o.op === 'layout-copy'; }
export function drops(o) { return o.op === 'layout-del'; }
export function layoutNames() {
  var deck = raws[DECK_FILE], names = isObj(deck) && isObj(deck.layouts) ? Object.keys(deck.layouts) : [];
  ops.forEach(function (o) {
    var k = names.indexOf(o.layout);
    if (makes(o)) names.splice(k < 0 ? names.length : k + 1, 0, o.value);
    else if (k >= 0 && isRename(o)) names[k] = o.value;
    else if (k >= 0 && drops(o)) names.splice(k, 1);
  });
  return names;
}
function isWhole(o) { return /^page-/.test(o.op); }
export function isList(o) { return isWhole(o) && !/^page-(hide|show)$/.test(o.op); }
export function makesPage(o) { return o.op === 'page-add' || o.op === 'page-copy'; }
export function nameIn(file) { return file.replace(/^pages\//, '').replace(/\.forge$/, '').replace(/^\p{Nd}+[-_]/u, ''); }
export function indexIn(list, file) { return list.map(function (p) { return p.file; }).indexOf(file); }
export function pagesNow() {
  var list = disk.map(function (f) {
    var raw = raws[f] || {};
    return { file: f, name: nameIn(f), layout: typeof raw.layout === 'string' ? raw.layout : null, hidden: raw.hidden === true, for: Array.isArray(raw.for) && raw.for.length ? raw.for : null };
  });
  ops.forEach(function (o) {
    var k = indexIn(list, o.file);
    if (makesPage(o)) {
      var from = o.op === 'page-add' ? { layout: o.value, hidden: false, for: null } : list[indexIn(list, o.of)];
      if (from) list.splice(indexIn(list, o.after) + 1, 0, Object.assign({}, from, { file: o.file, name: nameIn(o.file) }));
    } else if (o.op === 'page-order') list.sort(function (a, b) { return o.value.indexOf(a.file) - o.value.indexOf(b.file); });
    else if (isRename(o)) list.forEach(function (p) { if (p.layout === o.layout) p.layout = o.value; });
    else if (k < 0) return;
    else if (o.op === 'page-del') list.splice(k, 1);
    else if (o.op === 'page-hide' || o.op === 'page-show') list[k].hidden = o.op === 'page-hide';
    else if (o.op === 'layout') list[k].layout = o.value;
  });
  return list;
}
export function known(file) { return file === DECK_FILE || indexIn(pagesNow(), file) >= 0; }
export function pagesOn(name) { return pagesNow().map(function (p, k) { return p.layout === name ? k + 1 : 0; }).filter(Boolean); }
export function layPages() {
  if (!disk.length) return;
  var list = pagesNow(), there = list.filter(function (p) { return slide({ file: p.file }, host.deck.langs[0]) || stash[p.file]; }), now = JSON.stringify(there.map(function (p) { return [p.file, p.hidden]; }));
  if (now === laid) return;
  laid = now;
  var here = host.current().name;
  host.deck.langs.forEach(function (lang) {
    var end = layersIn(lang)[0];
    pageSecs(lang).forEach(function (s) {
      var file = s.getAttribute('data-file');
      if (indexIn(list, file) >= 0) return;
      (stash[file] = stash[file] || {})[lang] = s;
      s.classList.remove('on');
      s.remove();
    });
    there.forEach(function (p, k) {
      var s = slide({ file: p.file }, lang) || stash[p.file][lang];
      if (pageSecs(lang)[k] !== s) end.parentNode.insertBefore(s, pageSecs(lang)[k] || end);
      s.toggleAttribute('data-hidden', p.hidden);
    });
  });
  host.setPages(there.map(function (p) { return p.name; }));
  if (!inMaster()) host.reread(here);
  host.renumber();
  redrawSide();
  land();
}
function rekey(map, to) {
  var was = Object.assign({}, map);
  Object.keys(map).forEach(function (k) { delete map[k]; });
  Object.keys(was).forEach(function (k) { map[to(k)] = was[k]; });
  return map;
}
function refile(moves) {
  var to = function (f) { return Object.prototype.hasOwnProperty.call(moves, f) ? moves[f] : f; }, steps = past.concat(future), keys = {};
  [revs, raws, work, stash, paintedAt, asked].forEach(function (map) { rekey(map, to); });
  once(steps.reduce(function (all, x) { return all.concat(x.ops || []); }, ops)).forEach(function (o) {
    ['file', 'of', 'after'].forEach(function (k) { if (o[k] != null) o[k] = to(o[k]); });
    if (o.op === 'page-order') { o.value = o.value.map(to); o.moved = o.moved.map(to); }
  });
  once(steps.reduce(function (all, x) { return all.concat(x.took || [], x.later || []); }, Object.keys(pend).map(function (k) { return pend[k]; }))).forEach(function (r) {
    var was = r.key;
    r.file = to(r.file);
    r.key = keys[was] = refKey(r) + was.slice(was.lastIndexOf('|'));
  });
  rekey(pend, function (k) { return keys[k]; });
  steps.forEach(function (x) { if (x.key) x.key = keys[x.key] || x.key; });
  moveSels(to);
  movePicks(to);
  host.deck.langs.forEach(function (lang) {
    pageSecs(lang).concat(Object.keys(stash).map(function (f) { return stash[f][lang]; }).filter(Boolean)).forEach(function (s) { s.setAttribute('data-file', to(s.getAttribute('data-file'))); });
  });
}
export function settle(b) {
  if (b.moves) refile(b.moves);
  if (!b.pages) return;
  disk = b.pages;
  if (b.rev) { revs[b.file] = b.rev; raws[b.file] = raws[b.file] || copy(work[b.file]) || {}; }
  Object.keys(raws).forEach(function (f) { if (f !== DECK_FILE && disk.indexOf(f) < 0) { delete raws[f]; delete revs[f]; } });
}
export function freeName(op, source, taken) {
  var base = op === 'layout-add' ? '版式' : source + ' 副本', n = op === 'layout-add' ? 1 : 2, name = op === 'layout-add' ? base + ' ' + n++ : base;
  while (taken.indexOf(name) >= 0) name = base + ' ' + n++;
  return name;
}
function relink(o, to) {
  var was = o.value, later = ops.slice(ops.indexOf(o) + 1), kept = true;
  later.forEach(function (x) {
    if (!kept) return;
    if (x.op === 'layout' || x.op === 'page-add') { if (x.value === was) x.value = to; return; }
    if (x.layout !== was) return;
    x.layout = to;
    kept = !isRename(x) && !drops(x);
  });
  if (kept) Object.keys(pend).forEach(function (k) {
    var r = pend[k];
    if (!isLayer(r) || r.layout !== was) return;
    delete pend[k];
    r.layout = to;
    r.key = refKey(r) + k.slice(k.lastIndexOf('|'));
    pend[r.key] = r;
    past.concat(future).forEach(function (x) { if (x.key === k) x.key = r.key; });
  });
  o.value = to;
}
function wherever(o) {
  var name = isRename(o) || makes(o) ? o.value : o.layout;
  ops.slice(ops.indexOf(o) + 1).forEach(function (x) { if (isRename(x) && x.layout === name) name = x.value; });
  return name == null ? addr(o) : { file: o.file, layout: name };
}
function emit() {
  var d = dirty(), pages = {};
  d.forEach(function (r) { pages[whereKey(r)] = 1; });
  ops.forEach(function (o) { (o.moved || [wherever(o)]).forEach(function (w) { pages[whereKey(o.moved ? { file: w } : w)] = 1; }); });
  document.dispatchEvent(new CustomEvent('deck:dirty', { detail: { unsaved: d.length + ops.length, failed: d.filter(function (r) { return r.clash; }).length, saving: sending, pages: pages } }));
}

function travel(from, to, which) {
  if (cur) { step(which === 'before'); return true; }
  var x = from.pop();
  while (x && !x.ops && !pend[x.key]) x = from.pop();
  if (!x) return false;
  to.push(x);
  if (x.ops && x.ops.some(isWhole)) {
    if (inMaster()) go({ at: 'edit' });
    var undoing = which === 'before', back = x.ops.filter(function (y) { return undoing ? y.op === 'page-del' : makesPage(y); }).map(function (y) { return y.file; });
    landing = back.length ? back : null;
    if (undoing) unstageOps(x); else stageOps(x);
    return true;
  }
  if (x.ops) {
    var o = x.ops.filter(function (y) { return makes(y) || drops(y); })[0] || x.ops[0], back = which === 'before';
    if (makes(o) || drops(o)) {
      if (makes(o) === back) showAt({ file: DECK_FILE, layout: o.layout }, host.current().lang);
      else {
        if (!inMaster()) go({ at: 'master', layer: { file: DECK_FILE } });
        aim = { layout: makes(o) ? o.value : o.layout };
      }
    } else showAt(isRename(o) && back ? { file: o.file, layout: o.value } : o, o.lang || host.current().lang);
    if (back) unstageOps(x); else stageOps(x);
    return true;
  }
  showAt(pend[x.key], pend[x.key].lang);
  put(pend[x.key], x[which]);
  if (isLayer(pend[x.key])) preview(DECK_FILE);
  return true;
}
export function canUndo() { return past.length > 0; }
export function canRedo() { return future.length > 0; }
export function undo() { if (naming) naming(true); if (!travel(past, future, 'before')) say(Object.keys(pend).length || savedOnce || hadHistory ?t('再往前的改动已经保存了，到「改动历史」里撤（⌘F）', 'Earlier changes are saved. Undo them in History (⌘F)') : t('没有可以撤销的', 'Nothing to undo')); }
export function redo() { if (naming) naming(true); if (!travel(future, past, 'after')) say(t('没有可以重做的', 'Nothing to redo')); }

var savedOnce = false, hadHistory = false;
export function save() {
  if (cur) commit();
  if (naming) naming(true);
  if (sending) return;
  var list = dirty().filter(function (r) { return !r.clash; });
  if (!list.length && !ops.length) { if (dirty().length) showClash(dirty()[0]); else emit(); return; }
  sending = true;
  renumbered = false;
  closeBox();
  emit();
  var wrote = 0, files = {}, failed = null, images = [], last = null;
  ops.slice().reduce(function (chain, o) {
    return chain.then(function () {
      if (failed) return;
      var body = without(o, ['file']);
      body.file = o.file;
      body.rev = revs[o.of || o.file];
      if (isList(o)) body.pages = disk;
      body.by = who();
      if (last) body.join = last;
      if (isRename(o)) body.revs = revs;
      return post('api/edit', body).then(function (res) {
        if (!isList(o)) files[o.file] = 1;
        if (res.code !== 200) { failed = res.body.error || t('没存上', 'Not saved'); return; }
        if (isList(o)) { settle(res.body); rekey(files, function (f) { return (res.body.moves || {})[f] || f; }); } else revs[o.file] = res.body.rev;
        Object.assign(revs, res.body.revs || {});
        (res.body.files || []).forEach(function (f) { files[f] = 1; });
        if (res.body.change && res.body.change.id !== last) wrote++;
        if (res.body.change) last = res.body.change.id;
        if (res.body.token) applied[res.body.token] = 1;
        ops = ops.filter(function (x) { return x !== o; });
        if (o.op === 'image' && stored.indexOf(o.src) >= 0 && images.indexOf(o.src) < 0) images.push(o.src);
      });
    });
  }, Promise.resolve()).then(function () { return failed ? null : list.reduce(function (chain, r) {
    return chain.then(function () {
      if (failed) return;
      var body = Object.assign(addr(r), { rev: revs[r.file], lang: r.lang, id: r.id, op: 'text', value: r.value, by: who() });
      if (r.cell) body.cell = r.cell;
      return post('api/edit', body).then(function (res) {
        if (res.code === 200) {
          revs[r.file] = res.body.rev;
          if (res.body.token) applied[res.body.token] = 1;
          setSource(r, r.value);
          r.src = r.value;
          files[r.file] = 1;
          wrote++;
        } else if (res.code === 409) {
          r.clash = res.body.error || t('没存上', 'Not saved');
          files[r.file] = 1;
        } else failed = res.body.error || t('没存上', 'Not saved');
      });
    });
  }, Promise.resolve()); }).then(function () {
    sending = false;
    savedOnce = savedOnce || wrote > 0;
    Object.keys(pend).forEach(function (k) { if (!dirtyOf(pend[k])) delete pend[k]; });
    past = past.filter(function (x) { if (!x.ops) return pend[x.key]; x.ops = x.ops.filter(function (o) { return ops.indexOf(o) >= 0; }); return x.ops.length; });
    future = future.filter(function (x) { return !x.ops && pend[x.key]; });
    return Promise.all(Object.keys(files).filter(known).map(reload)).then(layPages);
  }, function () {
    sending = false;
    failed = t('没存上：本地服务停了。改的字还在页面上，服务起来以后再按保存', 'Not saved: the local server stopped. Your changes are still on the page');
  }).then(function () {
    emit();
    if (failed && renumbered) { renumbered = false; save(); return; }
    if (failed) { warn(failed, [t('再存一次', 'Save again'), save]); return; }
    if (wrote) host.toast(t('已保存 ' + wrote + ' 处', 'Saved ' + wrote + (wrote > 1 ? ' changes' : ' change')) + images.map(function (src) { return t('。新图存成了 ' + src + '，记得在 assets/来源.md 补上它的来源', '. The new image is ' + src + '; add its source to assets/来源.md'); }).join(''), images.length ? 6000 : 1500);
    redrawSide();
    var bad = dirty().filter(function (r) { return r.clash; })[0];
    if (bad) showClash(bad);
  });
}
export function discard() {
  if (cur) { cur.el.innerHTML = cur.orig; finish(); }
  if (naming) naming(false);
  var files = {};
  Object.keys(pend).forEach(function (k) { files[pend[k].file] = 1; });
  ops.forEach(function (o) { files[o.file] = 1; });
  pend = {};
  ops = [];
  work = {};
  clearGhost();
  past = [];
  future = [];
  showing = null;
  aim = null;
  landing = null;
  closeBox();
  layPages();
  return Promise.all(Object.keys(files).filter(known).map(reload)).then(emit);
}

function apply(page, at) {
  revs[page.file] = page.rev;
  raws[page.file] = page.raw;
  work[page.file] = null;
  paintPage(page, at || ++paints);
}
function fitLayers(fresh) {
  var changed = false;
  host.deck.langs.forEach(function (lang) {
    var want = fresh.filter(function (n) { return n.hasAttribute('data-layer') && n.getAttribute('lang') === lang; }), have = [].slice.call(layersIn(lang));
    if (!want.length || want.length === have.length) return;
    changed = true;
    have.splice(want.length).forEach(function (n) { n.remove(); });
    while (have.length < want.length) {
      var n = want[have.length].cloneNode(false);
      have[have.length - 1].after(n);
      have.push(n);
    }
  });
  return changed;
}
function paintPage(page, at) {
  if (cur || pressing) { queued.push([page, at]); return; }
  var fresh = page.secs.map(function (html) {
    var tpl = document.createElement('template');
    tpl.innerHTML = html;
    return tpl.content.firstElementChild;
  });
  if (page.notes) host.putNotes(page.notes);
  var made = fresh.filter(function (n) { return !n.hasAttribute('data-layer') && known(n.getAttribute('data-file')) && !slide(whereOf(n), n.getAttribute('lang')); });
  made.forEach(function (n) { var file = n.getAttribute('data-file'); (stash[file] = stash[file] || {})[n.getAttribute('lang')] = n.cloneNode(false); });
  if (made.length) layPages();
  var painted = [], names = {}, layers = {}, stale = (paintedAt[DECK_FILE] || 0) > at, was = host.current(), here = whereOf(was.el), refit = !stale && fitLayers(fresh);
  if (refit && naming) naming(true);
  dropGhost(page.file);
  fresh.forEach(function (fresh) {
    var lang = fresh.getAttribute('lang'), from = fresh.getAttribute('data-file'), sec;
    if (fresh.hasAttribute('data-layer')) {
      layers[lang] = (layers[lang] || 0) + 1;
      sec = layersIn(lang)[layers[lang] - 1];
    } else sec = slide(whereOf(fresh), lang);
    if (!sec || (paintedAt[from] || 0) > at) return;
    paintedAt[from] = at;
    var on = sec.classList.contains('on');
    [].slice.call(sec.attributes).forEach(function (a) { sec.removeAttribute(a.name); });
    [].forEach.call(fresh.attributes, function (a) { sec.setAttribute(a.name, a.value); });
    sec.classList.toggle('on', on);
    sec.textContent = '';
    while (fresh.firstChild) sec.appendChild(fresh.firstChild);
    rebreak(sec);
    painted.push(sec);
    if (sec.hasAttribute('data-page')) names[sec.getAttribute('data-page')] = 1;
  });
  if (refit && inMaster()) host.layers(true, layerIndex(here, was.lang, was.index));
  Object.keys(pend).forEach(function (k) {
    var r = pend[k], sec = slide(r, r.lang);
    if (painted.indexOf(sec) < 0) return;
    r.src = sourceOf(r);
    put(r, { html: r.html, value: r.value });
  });
  host.renumber();
  rows().forEach(function (r) {
    if (painted.indexOf(r._s) < 0) return;
    var name = r.querySelector('.fe-ln');
    if (name && !name.firstElementChild) name.textContent = layerName(r._s);
    if (r._done) paint(r);
  });
  emit();
  Object.keys(names).forEach(function (name) { document.dispatchEvent(new CustomEvent('deck:swap', { detail: name })); });
  document.dispatchEvent(new CustomEvent('deck:show', { detail: host.current() }));
  placeBox();
  warnAfter();
  if (ui.side === 'format') redrawSide();
  if (aim && inMaster() && slide({ file: DECK_FILE, layout: aim.layout }, host.current().lang)) {
    var then = aim.then;
    showAt({ file: DECK_FILE, layout: aim.layout }, host.current().lang);
    aim = null;
    if (then) then();
  }
}
export function reload(file) {
  return get('api/page?file=' + encodeURIComponent(file)).then(function (res) {
    if (res.code !== 200) return;
    apply(res.body);
    if (shownOn(file)) return preview(file);
  });
}

function clashes() { return dirty().filter(function (x) { return x.clash; }); }
export function showClash(r) {
  showAt(r, r.lang);
  var node = nodeOf(r), mine = r.value, now = norm(plainOf(r.src));
  showing = r;
  function end(then) { showing = null; closeBox(); if (then) then(); else if (clashes().length) showClash(clashes()[0]); }
  var buttons = [[t('用我的', 'Use mine'), function () { delete r.clash; end(save); }, true],
    [t('用文件里的', 'Use the file’s'), function () { drop(r); end(); }]];
  if (!isLayer(r)) buttons.push([t('写成一条意见给 AI', 'Turn it into a comment'), function () {
    var n = nodeOf(r);
    if (!addMark('element', 'fix', norm(n ? n.textContent : '').slice(0, 40), n ? n.closest('.b[data-id]') : slide(r, r.lang), t('我在页面上想改成：', 'I wanted this to read: ') + norm(plainOf(mine)))) return;
    drop(r);
    end();
  }]);
  openBox((node || stage).getBoundingClientRect(), [[r.clash], [now ? t('文件里现在是：', 'The file now says: ') + now : t('文件里现在是空的', 'The file has nothing here now'), 'ed-now']], buttons);
}
function drop(r) {
  delete pend[r.key];
  past = past.filter(function (x) { return x.key !== r.key; });
  future = future.filter(function (x) { return x.key !== r.key; });
  reload(r.file).then(emit);
}

export var stored = [], asked = {}, paints = 0, paintedAt = {}, queued = [], waiting = 0;
export function busy() { return !!cur || sending; }
export function unsaved() { return dirty().length + ops.length; }
export function isNewPage(name) { return ops.some(function (o) { return makesPage(o) && nameIn(o.file) === name; }); }
export function rawOf(n) { return blockOf(refOf(n)); }

export function opAt(r, op, more) { return Object.assign(addr(r), { lang: r.lang, id: r.id, op: op }, more || {}); }
export function opFor(n, op, more) { return opAt(refOf(n), op, more); }
function touches(r, o) {
  if (o.op === 'layout-add') return false;
  if (isWhole(o)) return r.file === (o.op === 'page-copy' ? o.of : o.op === 'page-del' ? o.file : null);
  if (isRename(o) || o.op === 'layout-copy' || drops(o)) return isLayer(r) && r.layout === o.layout;
  if (!sameWhere(r, o) || r.id !== o.id) return false;
  if (o.op === 'delete' || /^row-/.test(o.op)) return true;
  return /^para-/.test(o.op) && r.lang === o.lang && !r.cell;
}
export function act(list, keepGhost) {
  if (cur) commit();
  if (!list.length) return;
  var x = { ops: [], took: [] };
  list.forEach(function (o) {
    Object.keys(pend).forEach(function (k) {
      var r = pend[k];
      if (!touches(r, o)) return;
      if (dirtyOf(r) && !/^(delete|layout-del|page-del)$/.test(o.op)) x.ops.push(opAt(r, 'text', r.cell ? { value: r.value, cell: r.cell } : { value: r.value }));
      x.took.push(r);
      delete pend[k];
    });
    x.ops.push(o);
  });
  if (!keepGhost) ghostOps(list);
  past.push(x);
  future = [];
  stageOps(x);
}
function filesOf(x) { var f = {}; x.ops.forEach(function (o) { if (!/^page-(order|hide|show)$/.test(o.op)) f[o.file] = 1; }); return Object.keys(f).filter(known); }
function stageOps(x) {
  x.took.forEach(function (r) { delete pend[r.key]; });
  (x.later || []).forEach(function (r) { pend[r.key] = r; });
  ops = ops.concat(x.ops);
  layPages();
  filesOf(x).forEach(preview);
  emit();
}
function unstageOps(x) {
  ops = ops.filter(function (o) { return x.ops.indexOf(o) < 0; });
  x.later = Object.keys(pend).map(function (k) { return pend[k]; }).filter(function (r) { return x.ops.some(function (o) { return touches(r, o); }); });
  x.later.forEach(function (r) { delete pend[r.key]; });
  x.took.forEach(function (r) { pend[r.key] = r; });
  layPages();
  filesOf(x).forEach(preview);
  emit();
}
function shownOn(file) {
  var paged = ops.some(isList), list = ops.filter(function (o) { return paged || file === DECK_FILE || o.file === file || isLayer(o) || o.op === 'layout'; });
  var texts = dirty().filter(isLayer).map(function (r) { return opAt(r, 'text', r.cell ? { value: r.value, cell: r.cell } : { value: r.value }); });
  return list.length || texts.length ? { ops: list, texts: texts } : null;
}
export function preview(file) {
  if (!known(file)) return Promise.resolve();
  var sent = shownOn(file), mine = sent ? sent.ops.filter(function (o) { return o.file === file; }) : [], named = sent ? sent.ops.map(function (o) { return o.value; }) : [], n = asked[file] = (asked[file] || 0) + 1, at = ++paints;
  var ask = sent ? post('api/preview', { file: file, ops: sent.ops, texts: sent.texts }) : get('api/page?file=' + encodeURIComponent(file));
  waiting++;
  return ask.then(function (res) {
    waiting--;
    if (asked[file] !== n) return;
    if (res.code !== 200) { host.toast(res.body.error || t('预览没出来', 'Preview failed'), 5000); return; }
    if (!sent) { apply(res.body, at); return; }
    if (res.body.failed) {
      var bad = sent.ops[res.body.failed.at], deck = res.body.raws[DECK_FILE], names = deck && isObj(deck.layouts) ? Object.keys(deck.layouts) : [];
      if (ops.indexOf(bad) < 0 || bad.value !== named[res.body.failed.at]) return preview(file);
      if (makes(bad) && names.indexOf(bad.value) >= 0) {
        relink(bad, freeName(bad.op, bad.layout, names.concat(ops.map(function (o) { return makes(o) || isRename(o) ? o.value : null; }))));
        renumbered = true;
        return preview(file);
      }
      if (isRename(bad)) relink(bad, bad.layout);
      aim = null;
      ops = ops.filter(function (o) { return o !== bad; });
      past.concat(future).forEach(function (x) { if (x.ops) x.ops = x.ops.filter(function (o) { return o !== bad; }); });
      past = past.filter(function (x) { return !x.ops || x.ops.length; });
      future = future.filter(function (x) { return !x.ops || x.ops.length; });
      say(res.body.failed.error);
      layPages();
      emit();
      if (bad.file !== file) preview(bad.file);
      return preview(file);
    }
    work[file] = mine.length || ops.some(isRename) ? res.body.raw : null;
    if (file === DECK_FILE) once(Object.keys(raws).concat(pagesNow().map(function (p) { return p.file; }))).forEach(function (f) {
      var now = res.body.raws[f];
      if (f !== file) work[f] = now && !same(now, raws[f]) ? now : null;
    });
    paintPage(res.body, at);
  }, function () { waiting--; host.toast(t('预览没出来：本地服务停了', 'Preview failed: the local server stopped'), 4000); });
}
