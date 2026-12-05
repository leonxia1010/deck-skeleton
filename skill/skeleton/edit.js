(function () {
  'use strict';
  var D = window.DECK, stage = document.getElementById('stage');
  var presenter = window.name === 'deck-pv:' + D.id;
  var NAME = 'deck-editor-name';
  var served = false, local = false, mode = false, sending = false;
  var cur = null;
  D.applied = {};

  function zh() { return /^zh/.test(document.documentElement.lang); }
  function t(a, b) { return zh() ? a : b; }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function norm(s) { return s.replace(/[ \t\n\r\f]+/g, ' ').replace(/^ | $/g, ''); }
  function textOf(html) { var d = document.createElement('div'); d.innerHTML = html; return d.textContent; }
  function who() { try { return localStorage.getItem(NAME) || ''; } catch (e) { return ''; } }
  function post(path, body) {
    return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { code: r.status, body: j }; }); });
  }

  function at(node) {
    var sec = node.closest('.slide'), before = '', after = '', w = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT), n, p;
    while ((n = w.nextNode())) {
      if (node.contains(n)) continue;
      p = n.parentElement;
      if (p !== sec && (!p.hasAttribute('data-e') || p.hasAttribute('data-chart'))) continue;
      if (node.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) after += n.data; else before += n.data;
    }
    return { e: +node.getAttribute('data-e'), tag: node.tagName.toLowerCase(), text: node.textContent, before: norm(before).slice(-30), after: norm(after).slice(0, 30) };
  }
  D.at = at;
  D.busy = function () { return !!cur || sending; };

  var tools = el('div'), box = el('div'), warn = el('div');
  tools.id = 'ed-bar';
  box.id = 'ed-box';
  warn.id = 'ed-warn';
  [tools, box, warn].forEach(function (n) { document.body.appendChild(n); });
  function near(node, rect, below) {
    node.style.left = Math.max(8, Math.min(rect.left, innerWidth - node.offsetWidth - 8)) + 'px';
    var top = below ? rect.bottom + 8 : rect.top - node.offsetHeight - 8;
    if (top < 8) top = rect.bottom + 8;
    node.style.top = Math.max(8, Math.min(top, innerHeight - node.offsetHeight - 8)) + 'px';
  }
  function closeBox() { box.classList.remove('open'); box.innerHTML = ''; }
  function openBox(rect, lines, buttons) {
    box.innerHTML = '';
    lines.forEach(function (l) { box.appendChild(el('p', l[1] || '', l[0])); });
    var row = el('div', 'ed-row');
    buttons.forEach(function (b) {
      var btn = el('button', b[2] ? 'ed-main' : '', b[0]);
      btn.onclick = b[1];
      row.appendChild(btn);
    });
    box.appendChild(row);
    box.classList.add('open');
    near(box, rect, true);
  }
  document.addEventListener('mousedown', function (e) {
    if (box.classList.contains('open') && !box.contains(e.target) && !showing) closeBox();
    if (!warn.contains(e.target)) warn.classList.remove('open');
  });

  var linkInput = el('input'), savedRange = null;
  tools.appendChild(linkInput);
  function selRange() {
    var s = getSelection();
    return s.rangeCount && cur && cur.el.contains(s.getRangeAt(0).commonAncestorContainer) ? s.getRangeAt(0) : null;
  }
  function restoreSel() {
    cur.el.focus();
    if (savedRange) { var s = getSelection(); s.removeAllRanges(); s.addRange(savedRange); }
  }
  function askLink() {
    savedRange = selRange();
    if (!savedRange || savedRange.collapsed) { D.toast(t('先选中要加链接的字', 'Select the text to link first'), 2000); return; }
    var a = (savedRange.startContainer.parentElement || cur.el).closest('a');
    linkInput.placeholder = t('链接地址，回车确认；留空是去掉链接', 'Link address, Enter to confirm; empty removes the link');
    linkInput.value = a && cur.el.contains(a) ? a.getAttribute('href') : 'https://';
    tools.classList.add('open');
    near(tools, cur.el.getBoundingClientRect(), false);
    linkInput.focus();
  }
  linkInput.onkeydown = function (e) {
    e.stopPropagation();
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    var url = linkInput.value.trim();
    tools.classList.remove('open');
    restoreSel();
    if (e.key === 'Escape') return;
    if (!url || url === 'https://') document.execCommand('unlink');
    else if (/^(https?:\/\/|mailto:|#)/.test(url)) document.execCommand('createLink', false, url);
    else D.toast(t('链接要以 https://、http://、mailto: 或 # 开头', 'A link must start with https://, http://, mailto: or #'), 3000);
  };
  linkInput.onblur = function () { if (cur && tools.classList.contains('open')) { tools.classList.remove('open'); restoreSel(); } };
  function colour(name) {
    var r = selRange();
    if (!r || r.collapsed) { D.toast(t('先选中要上色的字', 'Select the text to colour first'), 2000); return; }
    var span = document.createElement('span');
    span.setAttribute('style', 'color:var(--' + name + ')');
    span.appendChild(r.extractContents());
    [].forEach.call(span.querySelectorAll('span[style]'), function (s) { if (isColour(s)) unwrap(s); });
    r.insertNode(span);
    getSelection().selectAllChildren(span);
  }
  function isColour(s) { return /^color:var\(--[\w-]+\);?$/.test((s.getAttribute('style') || '').replace(/\s/g, '')); }
  function unwrap(s) { while (s.firstChild) s.parentNode.insertBefore(s.firstChild, s); s.remove(); }
  function uncolour() {
    var r = selRange();
    if (!r) return;
    var n = r.commonAncestorContainer, hit = [];
    for (n = n.nodeType === 1 ? n : n.parentElement; n && n !== cur.el; n = n.parentElement) if (n.tagName === 'SPAN' && isColour(n)) hit.push(n);
    [].forEach.call(cur.el.querySelectorAll('span[style]'), function (s) { if (isColour(s) && r.intersectsNode(s)) hit.push(s); });
    hit.forEach(function (s) { if (s.parentNode) unwrap(s); });
  }

  function why() {
    if (!served) return t('要在页面上改，先在稿子目录里启动本地服务：python3 -I skeleton/serve.py', 'To edit here, start the local server in the deck folder first: python3 -I skeleton/serve.py');
    if (!local) return t('只能在开着本地服务的那台电脑上改。这里能看、能提意见', 'Editing only works on the computer that runs the local server. Here you can view and comment');
    if (!mode) return t('在编辑视图里才能改', 'Editing works in the edit view');
    if (document.body.classList.contains('m-mode')) return t('母版视图里不改字', 'No text editing in the master view');
    return '';
  }
  function unitsOf(sec) { return [].slice.call(sec.querySelectorAll('[data-t]')); }
  function unitOf(node) {
    var u = node && node.closest && node.closest('[data-t]');
    return u && D.current().el.contains(u) ? u : null;
  }
  function begin(kind, node, more) {
    var c = D.current();
    cur = { kind: kind, el: node, orig: node.innerHTML, page: c.name, lang: c.lang };
    for (var k in more) cur[k] = more[k];
    closeBox();
    warn.classList.remove('open');
    node.contentEditable = 'true';
    node.spellcheck = false;
    node.classList.add('ed-cur');
    document.body.classList.add('ed-on');
    node.addEventListener('keydown', onKey);
    node.addEventListener('paste', onPaste);
    node.addEventListener('drop', noDrop);
    node.addEventListener('blur', onBlur);
    node.focus();
  }
  function start(node, x, y) {
    if (why()) return;
    if (cur) commit();
    var c = D.current(), unit = unitsOf(c.el).indexOf(node), key = c.name + '|' + c.lang + '|' + unit;
    if (pend[key] && pend[key].clash) { showClash(pend[key]); return; }
    begin('text', node, { key: key, unit: unit });
    var r = x == null ? null : document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y)
      : document.caretPositionFromPoint ? (function (p) { if (!p) return null; var g = document.createRange(); g.setStart(p.offsetNode, p.offset); return g; })(document.caretPositionFromPoint(x, y)) : null;
    if (r && node.contains(r.startContainer)) { r.collapse(true); var s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  }
  function finish() {
    var s = cur;
    if (!s) return;
    cur = null;
    ['keydown', 'paste', 'drop', 'blur'].forEach(function (name, k) { s.el.removeEventListener(name, [onKey, onPaste, noDrop, onBlur][k]); });
    s.el.removeAttribute('contenteditable');
    s.el.removeAttribute('spellcheck');
    s.el.classList.remove('ed-cur');
    if (!s.el.getAttribute('class')) s.el.removeAttribute('class');
    document.body.classList.remove('ed-on');
    tools.classList.remove('open');
    closeBox();
  }
  function onKey(e) {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;  // 输入法正在选字
    if (e.key === 'Escape') { e.preventDefault(); commit(); return; }
    if (e.key === 'Tab') { e.preventDefault(); return; }
    if ((e.metaKey || e.ctrlKey) && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); document.execCommand('bold'); return; }
    if (e.key === 'Enter' && cur.kind === 'text') {
      e.preventDefault();
      document.execCommand('insertLineBreak');
    }
  }
  function onPaste(e) {
    e.preventDefault();
    var text = (e.clipboardData || window.clipboardData).getData('text/plain').replace(/\r\n?/g, '\n');
    if (cur.kind === 'notes') { document.execCommand('insertText', false, text); return; }
    text.split('\n').forEach(function (line, k) {
      if (k) document.execCommand('insertLineBreak');
      if (line) document.execCommand('insertText', false, line);
    });
  }
  function noDrop(e) { e.preventDefault(); }
  function onBlur() {
    setTimeout(function () {
      if (!cur || tools.contains(document.activeElement) || document.activeElement === cur.el) return;
      commit();
    }, 0);
  }

  var pend = {}, past = [], future = [], showing = null;
  function dirty() { return Object.keys(pend).map(function (k) { return pend[k]; }).filter(function (r) { return r.html !== r.base; }); }
  var BOX = ['left', 'top', 'width', 'height'];
  function isWhole(r) { return r.kind === 'box' || r.kind === 'image'; }
  function nodeOf(r) {
    var sec = slide(r.page, r.lang);
    return (sec && (isWhole(r) ? sec.querySelector('[data-e="' + r.e + '"]') : unitsOf(sec)[r.unit])) || null;
  }
  function boxOf(node) { return JSON.stringify(BOX.map(function (p) { return node.style[p]; })); }
  function showWhole(r, value) {
    var node = nodeOf(r);
    if (!node) return;
    if (r.kind === 'image') { node.setAttribute('src', value); return; }
    JSON.parse(value).forEach(function (v, k) { node.style[BOX[k]] = v; });
    if (!node.getAttribute('style')) node.removeAttribute('style');
  }
  function setWhole(kind, node, value, before, more) {
    var c = D.current(), key = c.name + '|' + c.lang + '|' + kind + '|' + node.getAttribute('data-e'), last = past[past.length - 1];
    var r = pend[key] || (pend[key] = { key: key, kind: kind, page: c.name, lang: c.lang, e: +node.getAttribute('data-e'), base: before, html: before, files: {} });
    if (more && more.file) r.files[value] = more.file;
    if (more && more.joinLast && last && last.key === key && last.joins) last.after = value;
    else past.push({ key: key, before: r.html, after: value, joins: !!(more && more.joinLast) });
    future = [];
    put(r, value);
  }
  function wholeEdit(r, node) {
    if (r.kind === 'image') return { page: r.page, lang: r.lang, at: at(node), image: { name: r.files[r.html] || 'image.png', data: r.html } };
    var was = JSON.parse(r.base), now = JSON.parse(r.html), box = {};
    BOX.forEach(function (p, k) { if (now[k] && now[k] !== was[k]) box[p] = now[k]; });
    return { page: r.page, lang: r.lang, at: at(node), box: box };
  }
  function alive(x) { return !!pend[x.key]; }
  function forget(page, all) {
    Object.keys(pend).forEach(function (k) { if (pend[k].page === page && (all || pend[k].html === pend[k].base)) delete pend[k]; });
    past = past.filter(function (x) { return alive(x) && pend[x.key].page !== page; });
    future = future.filter(function (x) { return alive(x) && pend[x.key].page !== page; });
  }
  function emit(page) {
    var d = dirty(), pages = {}, c = D.current(), body = document.querySelector('#nt .nt-body'), n = pend[c.name + '|' + c.lang + '|n'];
    d.forEach(function (r) { pages[r.page] = 1; });
    if (body) body.classList.toggle('ed-dirty', !!n && n.html !== n.base);
    document.dispatchEvent(new CustomEvent('deck:dirty', { detail: { unsaved: d.length, failed: d.filter(function (r) { return r.clash; }).length, saving: sending, pages: pages, page: page } }));
  }
  function put(r, html) {
    r.html = html;
    if (html === r.base) delete r.clash;
    if (isWhole(r)) showWhole(r, html);
    else if (r.kind === 'notes') {
      if (D.notes) { var n = D.notes[r.page] = D.notes[r.page] || {}; if (html) n[r.lang] = html; else delete n[r.lang]; }
      if (D.current().name === r.page) document.dispatchEvent(new CustomEvent('deck:show', { detail: D.current() }));
    } else {
      var node = nodeOf(r);
      if (node) {
        if (node.innerHTML !== html) node.innerHTML = html;
        node.classList.toggle('ed-dirty', html !== r.base && !r.clash);
        node.classList.toggle('ed-clash', !!r.clash);
        if (!node.getAttribute('class')) node.removeAttribute('class');
      }
    }
    emit(r.page);
  }
  function goTo(r) {
    var list = D.list(r.lang), c = D.current();
    for (var k = 0; k < list.length; k++) if (list[k].getAttribute('data-page') === r.page && (k !== c.index || r.lang !== c.lang)) D.show(k, r.lang);
  }
  function commit() {
    var s = cur;
    if (!s) return;
    var html = s.el.innerHTML, before = s.kind === 'notes' ? s.src : s.orig;
    finish();
    if (s.kind === 'notes') html = html === s.orig ? before : norm(textOf(html)) ? html : '';
    else if (!norm(s.el.textContent)) {
      s.el.innerHTML = html = s.orig;
      D.toast(t('一段字不能留空，放回原来的字了', 'A block can’t be left empty. The text was put back'), 3000);
    }
    if (html === before) {
      if (s.kind === 'notes') document.dispatchEvent(new CustomEvent('deck:show', { detail: D.current() }));
      return;
    }
    var r = pend[s.key] || (pend[s.key] = { key: s.key, kind: s.kind, page: s.page, lang: s.lang, unit: s.unit, base: before, html: before });
    past.push({ key: s.key, before: before, after: html });
    future = [];
    put(r, html);
    if (s.kind === 'text') measure(s.el);
  }
  function go(from, to, which) {
    if (cur) { document.execCommand(which === 'before' ? 'undo' : 'redo'); return true; }
    var x = from.pop();
    while (x && !alive(x)) x = from.pop();
    if (!x) return false;
    to.push(x);
    goTo(pend[x.key]);
    put(pend[x.key], x[which]);
    return true;
  }
  function discard() {
    if (cur) { cur.el.innerHTML = cur.orig; finish(); }
    var pages = {};
    dirty().forEach(function (r) { pages[r.page] = 1; });
    pend = {}; past = []; future = []; showing = null;
    closeBox();
    return Promise.all(Object.keys(pages).map(reload)).then(function () { emit(); });
  }

  function save() {
    if (cur) commit();
    if (sending) return;
    var list = dirty().filter(function (r) { return !r.clash; }), clean = {};
    if (!list.length) { if (dirty().length) showClash(dirty()[0]); else emit(); return; }
    var edits = list.map(function (r) {
      if (r.kind === 'notes') return { page: r.page, lang: r.lang, notes: true, text: textOf(r.base), html: r.html };
      var k = r.page + '|' + r.lang;
      if (!clean[k]) {
        var root = slide(r.page, r.lang).cloneNode(true), copy = unitsOf(root);
        clean[k] = { root: root, units: copy };
        Object.keys(pend).forEach(function (x) { x = pend[x]; if (x.kind === 'text' && x.page === r.page && x.lang === r.lang && copy[x.unit]) copy[x.unit].innerHTML = x.base; });
      }
      if (isWhole(r)) return wholeEdit(r, clean[k].root.querySelector('[data-e="' + r.e + '"]'));
      return { page: r.page, lang: r.lang, at: r.at || at(clean[k].units[r.unit]), html: r.html };
    });
    sending = true;
    emit();
    post('api/save', { by: who(), edits: edits }).then(function (res) {
      sending = false;
      if (res.code === 200) saved(list, res.body);
      else { D.toast(res.body.error || t('没存上', 'Not saved'), 5000); emit(); }
    }, function () {
      sending = false;
      emit();
      D.toast(t('没存上：本地服务停了。改的字还在页面上，服务起来以后再按保存', 'Not saved: the local server stopped. Your changes are still on the page'), 6000);
    });
  }
  function counts(name) { return D.langs.map(function (l) { var s = slide(name, l); return s ? unitsOf(s).length : 0; }).join(); }
  function saved(list, b) {
    var failed = {}, lost = [];
    if (b.token) D.applied[b.token] = 1;
    b.failed.forEach(function (f) { failed[f.i] = f; });
    list.forEach(function (r, i) {
      if (isWhole(r)) { delete pend[r.key]; if (failed[i]) D.toast(failed[i].error, 5000); }
      else if (failed[i] && !b.pages[r.page]) { lost.push([r, failed[i].error]); delete pend[r.key]; }
    });
    Object.keys(b.pages).forEach(function (name) {
      var page = b.pages[name], had = counts(name);
      apply(name, page);
      var moved = had !== counts(name);
      list.forEach(function (r, i) {
        if (r.page !== name || isWhole(r)) return;
        var f = failed[i], node = r.kind === 'text' ? nodeOf(r) : null;
        if (!f) {
          r.base = r.html = r.kind === 'notes' ? (page.notes && page.notes[r.lang]) || '' : node ? node.innerHTML : r.html;
          delete r.at;
        } else if (r.kind === 'notes') {
          r.base = (page.notes && page.notes[r.lang]) || '';
          r.clash = f.error;
        } else {
          var sec = slide(name, r.lang), now = f.current && f.current.at && sec && sec.querySelector('[data-e="' + f.current.at.e + '"]'), unit = now ? unitsOf(sec).indexOf(now) : -1;
          delete pend[r.key];
          if (unit < 0) { lost.push([r, f.error]); return; }
          r.unit = unit; r.key = name + '|' + r.lang + '|' + unit; r.base = now.innerHTML; r.at = f.current.at; r.clash = f.error;
          pend[r.key] = r;
          moved = true;
        }
      });
      if (moved) forget(name, false);
      Object.keys(pend).forEach(function (k) { if (pend[k].page === name && pend[k].html !== pend[k].base) put(pend[k], pend[k].html); });
    });
    past = past.filter(alive);
    future = future.filter(alive);
    var n = list.length - b.failed.length, msg = n ? t('已保存 ' + n + ' 处', 'Saved ' + n + (n > 1 ? ' changes' : ' change')) : '';
    if (b.warn && b.warn.length) msg += (msg ? t('。', '. ') : '') + t('注意：', 'Note: ') + b.warn.join(t('；', '; '));
    if (msg) D.toast(msg, b.warn && b.warn.length ? 6000 : 1500);
    emit();
    if (lost.length) tellLost(lost); else if (dirty().length) showClash(dirty()[0]);
  }

  function slide(name, lang) {
    var list = stage.querySelectorAll('.slide:not(.old)[lang="' + lang + '"]');
    for (var k = 0; k < list.length; k++) if (list[k].getAttribute('data-page') === name) return list[k];
    return null;
  }
  function apply(name, page) {
    if (!page) return;
    D.langs.forEach(function (l) {
      var sec = slide(name, l), tpl = document.createElement('template');
      if (!sec || !page.secs[l]) return;
      tpl.innerHTML = page.secs[l];
      var fresh = tpl.content.firstElementChild, on = sec.classList.contains('on'), pg = sec.querySelector(':scope > .pgno'), num = pg && pg.textContent;
      [].slice.call(sec.attributes).forEach(function (a) { sec.removeAttribute(a.name); });
      [].forEach.call(fresh.attributes, function (a) { sec.setAttribute(a.name, a.value); });
      sec.classList.toggle('on', on);
      sec.textContent = '';
      while (fresh.firstChild) sec.appendChild(fresh.firstChild);
      pg = sec.querySelector(':scope > .pgno');
      if (pg && num) pg.textContent = num;
    });
    var src = {};
    [].forEach.call(document.querySelectorAll('[data-k]'), function (n) { src[n.getAttribute('data-k')] = n.src; });
    [].forEach.call(document.querySelectorAll('[data-dup]'), function (n) { if (!n.getAttribute('src')) n.src = src[n.getAttribute('data-dup')]; });
    if (D.notes) { if (Object.keys(page.notes || {}).length) D.notes[name] = page.notes; else delete D.notes[name]; }
    document.dispatchEvent(new CustomEvent('deck:swap', { detail: name }));
    document.dispatchEvent(new CustomEvent('deck:show', { detail: D.current() }));
  }
  function reload(name) {
    return fetch('api/page?name=' + encodeURIComponent(name)).then(function (r) { return r.json(); }).then(function (page) { if (page.secs) apply(name, page); });
  }

  function comment(r, mine) {
    var sec = slide(r.page, r.lang), node = r.kind === 'text' ? nodeOf(r) : null;
    if (D.addMark && sec) D.addMark('element', 'fix', norm(node ? node.textContent : t('讲稿', 'Notes')).slice(0, 40), node || sec, t('我在页面上想改成：', 'I wanted this to read: ') + norm(textOf(mine)));
  }
  function clashes() { return dirty().filter(function (x) { return x.clash; }); }
  function showClash(r) {
    goTo(r);
    var node = r.kind === 'text' ? nodeOf(r) : document.querySelector('#nt .nt-body'), mine = r.html, now = norm(textOf(r.base));
    showing = r;
    function end(then) { showing = null; closeBox(); if (then) then(); else if (clashes().length) showClash(clashes()[0]); }
    var buttons = [[t('用我的', 'Use mine'), function () { delete r.clash; put(r, mine); end(save); }, true],
      [t('用文件里的', 'Use the file’s'), function () { put(r, r.base); end(); }]];
    if (D.addMark) buttons.push([t('写成一条意见给 AI', 'Turn it into a comment'), function () { put(r, r.base); comment(r, mine); end(); }]);
    openBox((node || stage).getBoundingClientRect(), [[r.clash], [now ? t('文件里现在是：', 'The file now says: ') + now : t('文件里现在是空的', 'The file has nothing here now'), 'ed-now']], buttons);
  }
  function tellLost(lost) {
    var lines = [];
    lost.forEach(function (x) { lines.push([x[1]], [t('你改成的是：', 'Your text: ') + norm(textOf(x[0].html)), 'ed-now']); });
    showing = lost;
    function end() { showing = null; closeBox(); if (clashes().length) showClash(clashes()[0]); }
    openBox(stage.getBoundingClientRect(), lines, (D.addMark ? [[t('写成意见给 AI', 'Turn into comments'), function () { lost.forEach(function (x) { comment(x[0], x[0].html); }); end(); }, true]] : [])
      .concat([[t('不要了', 'Drop them'), end]]));
  }

  function measure(node) {
    var sec = node.closest('.slide');
    if (!sec || !sec.classList.contains('on')) return;
    var s = stage.getBoundingClientRect(), r = document.createRange(), found = [];
    r.selectNodeContents(node);
    var text = r.getBoundingClientRect(), own = node.getBoundingClientRect(), cs = getComputedStyle(node);
    function out(a, b) { return a.left < b.left - 1 || a.right > b.right + 1 || a.top < b.top - 1 || a.bottom > b.bottom + 1; }
    if (out(own, s) || out(text, s)) found.push(t('超出了画布', 'runs off the slide'));
    var cut = cs.overflowX !== 'visible' || cs.overflowY !== 'visible';
    if (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1) found.push(cut ? t('被截断了', 'is cut off') : t('超出了自己的框', 'overflows its box'));
    else for (var p = node.parentElement; p && p !== sec; p = p.parentElement) {
      var pc = getComputedStyle(p);
      if ((pc.overflowX !== 'visible' || pc.overflowY !== 'visible') && out(own, p.getBoundingClientRect())) { found.push(t('被截断了', 'is cut off')); break; }
    }
    if (!found.length) return;
    warn.textContent = t('这一段的字', 'This text ') + found.join(t('，', ', '));
    warn.classList.add('open');
    near(warn, own, false);
  }

  function blocked() {
    if (cur) commit();
    if (!dirty().length) return false;
    D.toast(t('先保存（⌘S）或放弃没保存的改动，再用这个', 'Save (⌘S) or discard your unsaved changes first'), 4000);
    return true;
  }
  function undo(id) {
    if (sending || blocked()) return;
    sending = true;
    post('api/undo', { id: id }).then(function (r) {
      sending = false;
      if (r.code !== 200) { D.toast(r.body.error || t('没撤掉', 'Not undone'), 5000); return; }
      var b = r.body, list = D.list();
      for (var j = 0; j < list.length; j++) if (list[j].getAttribute('data-page') === b.name && j !== D.current().index) D.show(j);
      if (b.token) D.applied[b.token] = 1;
      forget(b.name, true);
      apply(b.name, b.page);
      D.toast(t('已撤掉', 'Undone'), 1200);
    }, function () { sending = false; D.toast(t('没撤掉：本地服务停了', 'Not undone: the local server stopped'), 4000); });
  }

  function when(ts) { return ts.slice(5, 16).replace('T', ' '); }
  function plain(src, n) { var s = norm(textOf(src.replace(/<[^>]+>/g, ' '))); return s.length > n ? s.slice(0, n) + '…' : s; }
  function history(into) {
    into.innerHTML = '';
    if (!served || !local) { into.appendChild(el('p', 'rv-hint', why())); return; }
    into.appendChild(replaceForm(into));
    var list = el('div', 'rv-marks');
    into.appendChild(list);
    Promise.all([fetch('api/changes').then(function (r) { return r.json(); }), D.archiveEntries ? D.archiveEntries() : { entries: [] }]).then(function (got) {
      var j = got[0], entries = got[1].entries.slice(), batches = {};
      j.changes.slice().reverse().forEach(function (c) {
        var ts = Date.parse(c.ts) / 1000, home = c.batch && batches[c.batch];
        if (c.batch && !home) {
          home = batches[c.batch] = el('div', 'rv-marks');
          entries.push({ ts: ts, node: home });
          var n = j.changes.filter(function (x) { return x.batch === c.batch; }).length, head = el('div', 'ed-batch');
          head.appendChild(el('span', '', c.what + t('，' + n + ' 处', ', ' + n + ' places')));
          var all = el('button', 'rv-btn', t('整批撤掉', 'Undo all'));
          all.onclick = function () {
            if (blocked()) return;
            post('api/undo', { batch: c.batch }).then(function (r) {
              if (r.code !== 200) { D.toast(r.body.error, 5000); return; }
              if (r.body.left.length) D.toast(t(r.body.left.length + ' 处后来又改过，没撤', r.body.left.length + ' places changed since and were left'), 5000);
              location.reload();
            });
          };
          head.appendChild(all);
          home.appendChild(head);
        }
        var lost = j.gone.indexOf(c.id) >= 0;
        var row = el('div', 'rv-mark' + (j.done.indexOf(c.id) >= 0 || lost ? ' done' : '')), top = el('div', 'rv-mark-top');
        top.appendChild(el('span', 'rv-quote', c.label ? c.what + '　' + c.label : '「' + (plain(c.old, 40) || t('（空）', '(empty)')) + '」→「' + (plain(c.new, 40) || t('（空）', '(empty)')) + '」'));
        var back = el('button', 'rv-btn', t('撤掉', 'Undo'));
        back.onclick = function (e) { e.stopPropagation(); undo(c.id); };
        if (!lost) top.appendChild(back);
        row.appendChild(top);
        row.appendChild(el('p', 'rv-hint', (D.pages.indexOf(c.page) + 1 || '?') + '  ' + c.page + (D.langs.length > 1 ? '　' + c.lang : '') + '　' + (c.batch || c.label ? '' : c.what + '　') +
          (c.by ? c.by + '　' : '') + when(c.ts) + (lost ? t('　后来又改过', '　changed again since')
            : c.sync.length && j.done.indexOf(c.id) < 0 ? t('　待同步 ', '　to sync: ') + c.sync.join(t('、', ', ')) : '')));
        row.onclick = function () {
          var list2 = D.list(c.lang);
          for (var k = 0; k < list2.length; k++) if (list2[k].getAttribute('data-page') === c.page) D.show(k, c.lang);
        };
        if (home) home.appendChild(row); else entries.push({ ts: ts, node: row });
      });
      entries.sort(function (x, y) { return y.ts - x.ts; });
      if (got[1].top) list.appendChild(got[1].top);
      var older = el('button', 'rv-btn');
      function more() {
        entries.splice(0, 200).forEach(function (e) { list.insertBefore(e.node, older); });
        older.textContent = t('更早的 ' + entries.length + ' 条', entries.length + ' earlier');
        if (!entries.length) older.remove();
      }
      older.onclick = more;
      list.appendChild(older);
      if (!entries.length && !got[1].top) list.appendChild(el('p', 'rv-hint', t('还没有存档，也还没有在页面上改过东西', 'No archives and nothing edited on the page yet')));
      more();
    }).catch(function () {});
  }
  function replaceForm(into) {
    var form = el('div', 'ed-replace'), find = el('input'), to = el('input'), all = el('input'), go = el('button', 'rv-btn', t('查一下会改到哪', 'Find what would change')), out = el('div', 'rv-marks');
    find.placeholder = t('全部替换：查找', 'Replace all: find');
    to.placeholder = t('替换为', 'Replace with');
    form.appendChild(find);
    form.appendChild(to);
    if (D.langs.length > 1) {
      var lab = el('label', 'rv-hint');
      all.type = 'checkbox';
      lab.appendChild(all);
      lab.appendChild(document.createTextNode(t(' 所有语言（不勾只换当前语言）', ' All languages (otherwise the current one only)')));
      form.appendChild(lab);
    }
    form.appendChild(go);
    form.appendChild(out);
    function body(write) { return { find: find.value, to: to.value, langs: all.checked ? null : [D.current().lang], by: who(), write: write }; }
    go.onclick = function () {
      if (!find.value) return;
      post('api/replace', body(false)).then(function (r) {
        out.innerHTML = '';
        if (r.code !== 200) { out.appendChild(el('p', 'rv-hint', r.body.error)); return; }
        r.body.hits.forEach(function (h) {
          var row = el('div', 'rv-mark');
          row.appendChild(el('span', 'rv-quote', (D.pages.indexOf(h.page) + 1) + '  ' + h.page + (D.langs.length > 1 ? '　' + h.lang : '') + (h.kind === 'notes' ? t('　讲稿', '　notes') : '')));
          row.appendChild(el('p', 'rv-hint', '「' + h.old + '」'));
          out.appendChild(row);
        });
        if (r.body.skipped.length) out.appendChild(el('p', 'rv-hint', t('这几处在页面上换不了（字散在别的块中间），要让 AI 改：', 'These can’t be replaced here (loose text between blocks). Ask the AI: ') +
          r.body.skipped.map(function (s) { return s.page + '「' + s.text + '」'; }).join(t('；', '; '))));
        if (!r.body.hits.length) { out.appendChild(el('p', 'rv-hint', t('没找到', 'Nothing found'))); return; }
        var ok = el('button', 'rv-btn rv-main', t('换掉这 ' + r.body.hits.length + ' 处', 'Replace these ' + r.body.hits.length));
        ok.onclick = function () {
          if (blocked()) return;
          post('api/replace', body(true)).then(function (w) { if (w.code === 200) location.reload(); else D.toast(w.body.error, 5000); });
        };
        out.appendChild(ok);
      });
    };
    [find, to].forEach(function (i) { i.onkeydown = function (e) { if (e.key === 'Enter') go.onclick(); }; });
    return form;
  }
  D.history = history;
  D.unsaved = function () { return dirty().length; };
  D.ed = { start: start, commit: commit, mode: setMode, cur: function () { return cur; }, save: save, discard: discard, box: boxOf, set: setWhole,
    undo: function () { return go(past, future, 'before'); }, redo: function () { return go(future, past, 'after'); },
    bold: function () { document.execCommand('bold'); }, sup: function () { document.execCommand('superscript'); }, link: askLink, colour: colour, uncolour: uncolour };

  if (presenter) return;

  stage.addEventListener('click', function (e) {
    if (!mode || cur && cur.el.contains(e.target) || document.body.classList.contains('rv-pick') || !D.current().el.contains(e.target)) return;
    var u = unitOf(e.target);
    if (!u) return;
    e.preventDefault();
    if (why()) { D.toast(why(), 4000); return; }
    start(u, e.clientX, e.clientY);
  });
  document.addEventListener('click', function (e) {
    var body = e.target.closest && e.target.closest('#nt .nt-body');
    if (!body || cur || sending || why() || document.body.classList.contains('v-nonotes')) return;
    var c = D.current(), key = c.name + '|' + c.lang + '|n', html = (D.notes && D.notes[c.name] && D.notes[c.name][c.lang]) || '';
    if (pend[key] && pend[key].clash) { showClash(pend[key]); return; }
    body.innerHTML = html || '<p><br></p>';
    begin('notes', body, { key: key, src: html });
  });
  function setMode(on) {
    if (!on && cur) commit();
    mode = on;
    document.body.classList.toggle('ed-mode', on);
  }
  document.addEventListener('deck:show', function () { emit(); });
  addEventListener('beforeunload', function (e) { if (dirty().length) { e.preventDefault(); e.returnValue = ''; } });

  fetch('api/changes').then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) {
    served = true;
    local = !!j.local;
    document.body.classList.toggle('ed-can', local);
  }).catch(function () {});
})();
