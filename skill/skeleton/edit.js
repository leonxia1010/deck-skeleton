/* deck-skeleton 页面上直接改。只在工作版里有，发出去的版本不带。稿子里不要改这个文件。
   能改的是「一段字」（拼装时标了 data-t 的元素）和讲稿。改完直接写进 pages/ 里的源文件，由 skeleton/serve.py 写（见 edit.py），
   所以要用它打开才能改，并且只能在开着它的那台电脑上改；直接双击 index.html 打开时只能看。
   怎么进去改：双击一段字；或者按 E（工具条上的「编辑」）以后单击；审稿栏开着时，选中字后弹出的那一条里点「直接改」。
   点别处或按 Esc 就写进去，和 PowerPoint 一样不丢字。回车是换行。Cmd+Z：还在这段字里时撤销刚打的字，写进去以后撤掉刚才那一处。
   页面只把「哪一页、哪种语言、这个元素的位置信息、改成了什么」交给服务。位置信息见 at()；认是不是原来那一个、清理内容都在服务里做。 */
(function () {
  'use strict';
  var D = window.DECK, stage = document.getElementById('stage'), bar = document.getElementById('bar');
  var presenter = window.name === 'deck-pv:' + D.id;  // 讲者视图里不改
  var NAME = 'deck-editor-name';  // 改的人的名字，记在这台电脑的浏览器里，各份稿子共用
  var served = false, local = false, mode = false, sending = false, asking = false;
  var cur = null;    // 正在改的那一处：{kind: 'text' | 'notes', el, orig, at 或 text, page, lang}
  var queued = null; // 上一处还在写的时候又点了一段字：写完接着改它（记的是它的编号）
  var undoStack = [], COLORS = D.colors || {};
  D.applied = {};    // 这个窗口已经换上的改动。后台重拼出来的 index.html 里只有这些改动时，页面不用刷新（见 review.js）

  function zh() { return /^zh/.test(document.documentElement.lang); }
  function t(a, b) { return zh() ? a : b; }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  // 和 htmltree.py 的 norm() 一样：只折 HTML 的空白，全角空格、不换行空格照留
  function norm(s) { return s.replace(/[ \t\n\r\f]+/g, ' ').replace(/^ | $/g, ''); }
  function textOf(html) { var d = document.createElement('div'); d.innerHTML = html; return d.textContent; }
  function who() { try { return localStorage.getItem(NAME) || ''; } catch (e) { return ''; } }
  function full() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
  function post(path, body) {
    return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { code: r.status, body: j }; }); });
  }

  /* ---------- 位置信息：编号、标签、里面的字，前面和后面各一小段字 ----------
     前后的字只数带编号的元素里的（母版、页码、画出来的图表不在源文件里，不数），这样和服务从源文件里数出来的一样 */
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
  D.busy = function () { return !!cur || sending; };  // 正在改或正在写：这时候稿子被别人重拼了，页面等这一处写完再刷新

  /* ---------- 小浮层：格式条、对不上时的选择、改不了的提示、问名字、版面提示 ---------- */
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
    if (box.classList.contains('open') && !box.contains(e.target) && !(cur && cur.clash)) closeBox();
    if (!warn.contains(e.target)) warn.classList.remove('open');
  });

  /* ---------- 格式条：加粗、上标、链接、上色 ---------- */
  var linkInput = el('input'), savedRange = null;
  function keepFocus(b) { b.onmousedown = function (e) { e.preventDefault(); }; return b; }
  function buildTools() {
    tools.innerHTML = '';
    var b = keepFocus(el('button', 'ed-b', 'B')), sup = keepFocus(el('button', '', 'x²')), link = keepFocus(el('button', '', t('链接', 'Link')));
    b.title = t('加粗（Cmd+B）', 'Bold (Cmd+B)');
    sup.title = t('上标', 'Superscript');
    b.onclick = function () { document.execCommand('bold'); };
    sup.onclick = function () { document.execCommand('superscript'); };
    link.onclick = askLink;
    [b, sup, link].forEach(function (n) { tools.appendChild(n); });
    Object.keys(COLORS).forEach(function (name) {
      var sw = keepFocus(el('button', 'ed-sw'));
      sw.style.background = COLORS[name];
      sw.title = t('上色：', 'Colour: ') + name;
      sw.onclick = function () { colour(name); };
      tools.appendChild(sw);
    });
    if (Object.keys(COLORS).length) {
      var none = keepFocus(el('button', 'ed-sw ed-none'));
      none.title = t('去掉颜色', 'Remove colour');
      none.onclick = uncolour;
      tools.appendChild(none);
    }
    linkInput.placeholder = t('链接地址，回车确认；留空是去掉链接', 'Link address, Enter to confirm; empty removes the link');
    tools.appendChild(linkInput);
  }
  function showTools() {
    buildTools();
    tools.classList.remove('linking');
    tools.classList.add('open');
    near(tools, cur.el.getBoundingClientRect(), false);
  }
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
    linkInput.value = a && cur.el.contains(a) ? a.getAttribute('href') : 'https://';
    tools.classList.add('linking');
    linkInput.focus();
  }
  linkInput.onkeydown = function (e) {
    e.stopPropagation();
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    var url = linkInput.value.trim();
    tools.classList.remove('linking');
    restoreSel();
    if (e.key === 'Escape') return;
    if (!url || url === 'https://') document.execCommand('unlink');
    else if (/^(https?:\/\/|mailto:|#)/.test(url)) document.execCommand('createLink', false, url);
    else D.toast(t('链接要以 https://、http://、mailto: 或 # 开头', 'A link must start with https://, http://, mailto: or #'), 3000);
  };
  linkInput.onblur = function () { if (cur && tools.classList.contains('linking')) { tools.classList.remove('linking'); restoreSel(); } };
  // 上色：把选中的字包进 <span style="color:var(--名字)">。名字只能是这份稿子 theme.css 里定义的颜色，服务写之前还会再查一遍
  function colour(name) {
    var r = selRange();
    if (!r || r.collapsed) { D.toast(t('先选中要上色的字', 'Select the text to colour first'), 2000); return; }
    var span = document.createElement('span');
    span.setAttribute('style', 'color:var(--' + name + ')');
    span.appendChild(r.extractContents());
    [].forEach.call(span.querySelectorAll('span[style]'), function (s) { if (isColour(s)) unwrap(s); });  // 里面原来上过的色不叠着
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

  /* ---------- 进去改 ---------- */
  function why() {
    if (!served) return t('要在页面上改，先在稿子目录里启动本地服务：python3 -I skeleton/serve.py', 'To edit here, start the local server in the deck folder first: python3 -I skeleton/serve.py');
    if (!local) return t('只能在开着本地服务的那台电脑上改。这里能看、能提意见', 'Editing only works on the computer that runs the local server. Here you can view and comment');
    if (full()) return t('全屏放映时不能改，先退出全屏', 'No editing in full screen. Leave full screen first');
    if (document.body.classList.contains('m-mode')) return t('母版视图里不改字', 'No text editing in the master view');
    return '';
  }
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
    showTools();
  }
  function start(node, x, y) {
    if (why()) return;
    if (cur || sending) { queued = node.getAttribute('data-e'); return; }
    begin('text', node, { at: at(node) });
    // 光标放在点的地方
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
    s.el.classList.remove('ed-cur', 'ed-clash');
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
    if (e.key === 'Enter' && cur.kind === 'text') {  // 回车是换行，不新开一段
      e.preventDefault();
      document.execCommand('insertLineBreak');
    }
  }
  // 粘贴只留字。别处拷来的格式、图片都不带进来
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
      if (!cur || asking || cur.clash || tools.contains(document.activeElement) || document.activeElement === cur.el) return;
      commit();
    }, 0);
  }

  /* ---------- 写进源文件 ---------- */
  function payload(s, html) {
    var p = { page: s.page, lang: s.lang, html: html, by: who() };
    if (s.kind === 'notes') { p.notes = true; p.text = s.text; } else p.at = s.at;
    return p;
  }
  function commit() {
    var s = cur;
    if (!s || sending || s.clash) return;
    var html = s.el.innerHTML;
    if (html === s.orig) { done(s); return; }
    if (!who()) { askName(commit); return; }  // 第一次改，问一次名字
    send(s, payload(s, html));
  }
  function send(s, body) {
    sending = true;
    s.el.contentEditable = 'false';
    post('api/edit', body).then(function (r) {
      sending = false;
      if (r.code === 200) { finish(); wrote(r.body, t('已存', 'Saved')); }
      else if (r.code === 409) clash(s, body, r.body);
      else reopen(s, r.body.error || t('没存上', 'Not saved'));
    }).catch(function () { sending = false; reopen(s, t('没存上：本地服务停了。字还在，服务起来以后再点别处', 'Not saved: the local server stopped. Your text is still here')); });
  }
  function reopen(s, msg) {
    D.toast(msg, 5000);
    s.el.contentEditable = 'true';
    s.el.focus();
  }
  // 没改：原样放回去（讲稿框要回到按版本筛过的样子）
  function done(s) {
    finish();
    if (s.kind === 'notes') document.dispatchEvent(new CustomEvent('deck:show', { detail: D.current() }));
    next();
  }
  function next() {
    var e = queued, node = e == null ? null : D.current().el.querySelector('[data-t][data-e="' + e + '"]');
    queued = null;
    if (node) start(node);
  }
  // 服务写完带回这一页按源文件现拼的样子，换上。这样页面上看到的一定是源文件里的
  function wrote(body, msg) {
    if (body.token) D.applied[body.token] = 1;
    var c = body.change;
    if (c) { undoStack = undoStack.filter(function (id) { return id !== c.id; }); undoStack.push(c.id); }
    apply(body.name, body.page);
    if (body.warn && body.warn.length) D.toast(msg + t('。注意：', '. Note: ') + body.warn.join(t('；', '; ')), 6000); else D.toast(msg, 1200);
    if (c && c.kind === 'text') measure(slide(c.page, c.lang), c.at.e);
    next();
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
      if (pg && num) pg.textContent = num;  // 页码是当前版本里的第几页，留着原来的
    });
    // 同一张图在一页里用了几次，数据只带一份
    var src = {};
    [].forEach.call(document.querySelectorAll('[data-k]'), function (n) { src[n.getAttribute('data-k')] = n.src; });
    [].forEach.call(document.querySelectorAll('[data-dup]'), function (n) { if (!n.getAttribute('src')) n.src = src[n.getAttribute('data-dup')]; });
    if (D.notes) { if (Object.keys(page.notes || {}).length) D.notes[name] = page.notes; else delete D.notes[name]; }
    document.dispatchEvent(new CustomEvent('deck:swap', { detail: name }));
    document.dispatchEvent(new CustomEvent('deck:show', { detail: D.current() }));  // 审稿栏、备注框照新的重画
  }
  function reload(name) {
    return fetch('api/page?name=' + encodeURIComponent(name)).then(function (r) { return r.json(); }).then(function (page) { if (page.secs) apply(name, page); });
  }

  /* ---------- 对不上的时候：打的字留在原处，旁边显示文件里现在的内容，由人选 ---------- */
  function clash(s, body, r) {
    var mine = body.html, now = r.current;
    s.clash = true;
    s.el.classList.add('ed-clash');
    tools.classList.remove('open');
    function end() { closeBox(); finish(); }
    var buttons = [];
    if (now) buttons.push([t('用我的', 'Use mine'), function () {
      s.clash = false;
      closeBox();
      if (s.kind === 'notes') s.text = textOf(now.html); else s.at = now.at;
      send(s, payload(s, mine));
    }, true]);
    buttons.push([t('用文件里的', 'Use the file’s'), function () { end(); reload(s.page).then(next); }]);
    if (D.addMark) buttons.push([t('写成一条意见给 AI', 'Turn it into a comment'), function () {
      end();
      reload(s.page).then(function () {
        var sec = slide(s.page, s.lang), node = now && now.at ? sec.querySelector('[data-e="' + now.at.e + '"]') : null;
        D.addMark('element', 'fix', norm(node ? node.textContent : s.kind === 'notes' ? t('讲稿', 'Notes') : s.at.text).slice(0, 40), node || sec,
          t('我在页面上想改成：', 'I wanted this to read: ') + norm(textOf(mine)));
      });
    }]);
    openBox(s.el.getBoundingClientRect(), [[r.error], [now ? t('文件里现在是：', 'The file now says: ') + norm(textOf(now.html)) : t('这一段在文件里找不到了', 'This block is no longer in the file'), 'ed-now']], buttons);
  }

  /* ---------- 第一次改，问一次名字 ---------- */
  function askName(then) {
    asking = true;
    var input = el('input');
    input.placeholder = t('你的名字', 'Your name');
    openBox(cur.el.getBoundingClientRect(), [[t('第一次在页面上改。改动记录里要写是谁改的，只问这一次', 'First edit on this computer. The change log records who made each change. Asked once')]], []);
    box.insertBefore(input, box.lastChild);
    input.onkeydown = function (e) {
      e.stopPropagation();
      if (e.key !== 'Enter' || !input.value.trim()) return;
      try { localStorage.setItem(NAME, input.value.trim().slice(0, 40)); } catch (x) {}
      asking = false;
      closeBox();
      if (who()) then(); else D.toast(t('这个浏览器存不了名字，没存上', 'This browser can’t store your name. Not saved'), 4000);
    };
    input.focus();
  }

  /* ---------- 改完当场量这一段：字超出框、被截断、超出画布 ---------- */
  function measure(sec, e) {
    var node = sec && sec.classList.contains('on') && sec.querySelector('[data-e="' + e + '"]');
    if (!node) return;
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

  /* ---------- 撤掉 ---------- */
  // step：只退一步（Cmd+Z）。这一处连着改过几次的，退回上一次的样子；不带 step 是整条退回最初（历史里的「撤掉」）
  function undo(id, step) {
    if (sending) return;
    sending = true;
    post('api/undo', { id: id, step: !!step }).then(function (r) {
      sending = false;
      undoStack = undoStack.filter(function (x) { return x !== id; });
      if (r.code !== 200) { D.toast(r.body.error || t('没撤掉', 'Not undone'), 5000); return; }
      var list = D.list();
      for (var j = 0; j < list.length; j++) if (list[j].getAttribute('data-page') === r.body.name && j !== D.current().index) D.show(j);
      wrote(r.body, t('已撤掉', 'Undone'));
    }).catch(function () { sending = false; D.toast(t('没撤掉：本地服务停了', 'Not undone: the local server stopped'), 4000); });
  }

  /* ---------- 历史：页面上改过的地方，能单独撤掉；全部替换也在这里 ---------- */
  function when(ts) { return ts.slice(5, 16).replace('T', ' '); }
  function plain(src, n) { var s = norm(textOf(src.replace(/<[^>]+>/g, ' '))); return s.length > n ? s.slice(0, n) + '…' : s; }
  function history(into) {
    into.innerHTML = '';
    if (!served || !local) { into.appendChild(el('p', 'rv-hint', why())); return; }
    into.appendChild(replaceForm(into));
    var list = el('div', 'rv-marks');
    into.appendChild(list);
    fetch('api/changes').then(function (r) { return r.json(); }).then(function (j) {
      var seen = {};
      j.changes.slice().reverse().forEach(function (c) {
        if (c.batch && !seen[c.batch]) {
          seen[c.batch] = 1;
          var n = j.changes.filter(function (x) { return x.batch === c.batch; }).length, head = el('div', 'ed-batch');
          head.appendChild(el('span', '', c.what + t('，' + n + ' 处', ', ' + n + ' places')));
          var all = el('button', 'rv-btn', t('整批撤掉', 'Undo all'));
          all.onclick = function () {
            post('api/undo', { batch: c.batch }).then(function (r) {
              if (r.code !== 200) { D.toast(r.body.error, 5000); return; }
              if (r.body.left.length) D.toast(t(r.body.left.length + ' 处后来又改过，没撤', r.body.left.length + ' places changed since and were left'), 5000);
              location.reload();
            });
          };
          head.appendChild(all);
          list.appendChild(head);
        }
        var lost = j.gone.indexOf(c.id) >= 0;  // 这一段后来又被改过，撤不回去了
        var row = el('div', 'rv-mark' + (j.done.indexOf(c.id) >= 0 || lost ? ' done' : '')), top = el('div', 'rv-mark-top');
        top.appendChild(el('span', 'rv-quote', '「' + (plain(c.old, 40) || t('（空）', '(empty)')) + '」→「' + (plain(c.new, 40) || t('（空）', '(empty)')) + '」'));
        var back = el('button', 'rv-btn', t('撤掉', 'Undo'));
        back.onclick = function (e) { e.stopPropagation(); undo(c.id); };
        if (!lost) top.appendChild(back);
        row.appendChild(top);
        row.appendChild(el('p', 'rv-hint', (D.pages.indexOf(c.page) + 1 || '?') + '  ' + c.page + (D.langs.length > 1 ? '　' + c.lang : '') + '　' + (c.batch ? '' : c.what + '　') +
          (c.by ? c.by + '　' : '') + when(c.ts) + (lost ? t('　后来又改过', '　changed again since')
            : c.sync.length && j.done.indexOf(c.id) < 0 ? t('　待同步 ', '　to sync: ') + c.sync.join(t('、', ', ')) : '')));
        row.onclick = function () {
          var list2 = D.list(c.lang);
          for (var k = 0; k < list2.length; k++) if (list2[k].getAttribute('data-page') === c.page) D.show(k, c.lang);
        };
        list.appendChild(row);
      });
      if (!j.changes.length) list.appendChild(el('p', 'rv-hint', t('还没有在页面上改过东西', 'Nothing has been edited on the page yet')));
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
          if (!who()) { D.toast(t('先在页面上改一处字，留下名字，再用全部替换', 'Edit one block first so your name is recorded, then replace all'), 4000); return; }
          post('api/replace', body(true)).then(function (w) { if (w.code === 200) location.reload(); else D.toast(w.body.error, 5000); });
        };
        out.appendChild(ok);
      });
    };
    [find, to].forEach(function (i) { i.onkeydown = function (e) { if (e.key === 'Enter') go.onclick(); }; });
    return form;
  }
  D.history = history;
  D.edit = function (node) { var u = unitOf(node); if (u && !why()) { start(u); return true; } return false; };
  D.editable = function (node) { return !why() && !!unitOf(node); };

  if (presenter) return;

  /* ---------- 手势：双击改；编辑开着时单击改；讲稿在备注框里点进去改 ---------- */
  stage.addEventListener('dblclick', function (e) {
    if (cur || mode || document.body.classList.contains('rv-open') || document.body.classList.contains('m-mode')) return;
    if (!served || !local || full() || !D.current().el.contains(e.target)) return;  // 没开本地服务时双击没有反应，只看的人不会点出提示
    var u = unitOf(e.target);
    if (u) { getSelection().removeAllRanges(); start(u, e.clientX, e.clientY); return; }
    cant(e.target);
  });
  // 双击了改不了的东西（母版、页码、图表、图片，或字和别的块混在一起的地方）：给一个出口
  function cant(node) {
    var looks = node.closest('.master,.pgno,[data-chart],img,svg,video') || [].some.call(node.childNodes, function (n) { return n.nodeType === 3 && norm(n.data); });
    if (!looks) return;
    var rect = node.getBoundingClientRect(), fixed = node.closest('.master,.pgno');
    openBox(rect, [[fixed ? t('这是每页都有的东西，不在这一页里改', 'This appears on every slide and isn’t edited here') : t('这里在页面上改不了', 'This can’t be edited on the page')]],
      D.addMark && !fixed ? [[t('写成一条意见给 AI', 'Turn it into a comment'), function () { closeBox(); D.addMark('element', 'fix', norm(node.textContent).slice(0, 40) || '<' + node.tagName.toLowerCase() + '>', node); }]] : []);
  }
  stage.addEventListener('click', function (e) {
    if (!mode || cur && cur.el.contains(e.target) || document.body.classList.contains('rv-pick') || !D.current().el.contains(e.target)) return;
    var u = unitOf(e.target);
    if (!u) return;
    e.preventDefault();  // 点的是链接也不跳走
    if (why()) { D.toast(why(), 4000); return; }
    start(u, e.clientX, e.clientY);
  });
  document.addEventListener('click', function (e) {
    var body = e.target.closest && e.target.closest('#nt .nt-body');
    if (!body || cur || sending || why() || document.body.classList.contains('v-nonotes')) return;
    var c = D.current(), html = (D.notes && D.notes[c.name] && D.notes[c.name][c.lang]) || '';
    body.innerHTML = html || '<p><br></p>';  // 改的时候显示这一页全部的讲稿，带版本标记的段落有记号
    begin('notes', body, { text: textOf(html) });
  });

  function setMode(on) {
    if (on && why()) { D.toast(why(), 5000); return; }
    mode = on;
    document.body.classList.toggle('ed-mode', on);
  }
  document.addEventListener('fullscreenchange', function () { if (full()) { if (cur) commit(); setMode(false); } });
  addEventListener('keydown', function (e) {
    if (e.target.closest && e.target.closest('input,textarea,select,[contenteditable]')) return;
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === 'z' || e.key === 'Z')) {  // 撤掉刚才那一处
      if (!undoStack.length) return;
      e.preventDefault();
      undo(undoStack[undoStack.length - 1], true);
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'e' || e.key === 'E') { e.preventDefault(); setMode(!mode); }
  });

  // 「编辑」按钮排在「审稿」后面：等别的脚本把按钮都放好再插
  document.addEventListener('DOMContentLoaded', function () {
    var btn = el('button'), rvb = document.getElementById('rvb');
    btn.id = 'edb';
    btn.setAttribute('data-zh', '编辑');
    btn.setAttribute('data-en', 'Edit');
    btn.setAttribute('data-key', 'E');
    btn.onclick = function () { setMode(!mode); };
    bar.insertBefore(btn, rvb ? rvb.nextSibling : null);
    D.labels();
    (D.extraKeys = D.extraKeys || []).push(['E', '编辑：开着时单击一段字就改；不开也可以双击改', 'Edit: click a text block to change it; double-click works without it'],
      ['Cmd+Z', '撤掉刚才在页面上改的那一处', 'Undo the last change made on the page']);
  });

  fetch('api/changes').then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) {
    served = true;
    local = !!j.local;
    document.body.classList.toggle('ed-can', local);
  }).catch(function () {});
})();
