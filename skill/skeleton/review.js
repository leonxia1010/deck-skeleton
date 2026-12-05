/* deck-skeleton 审稿栏。只在工作版里有，交付版（--final）不带。稿子里不要改这个文件。
   意见按页面名字存，不按页号存：调顺序、插页、删页都不会错位。
   标记记的是它指的那个元素的位置信息（编号、标签、里面的字、前后文，和页面上改字用的是同一组，见 edit.js 的 at()）。
   用 serve.py 打开时由服务按源文件认它现在指着谁（edit.py 的 resolve_marks）；指不上的不猜，列在「对不上」里。
   以前的版本记的是「第几个同类标签」的路径（selector），这样的旧标记照样能读：找得到、引的字也对得上，就换成新的记法。
   用 skeleton/serve.py 打开时，意见存进稿子的 review/ 目录，稿子重拼后页面自动刷新；
   直接双击 index.html 打开时，意见存在这台电脑的浏览器里，用「复制全部」带走。 */
(function () {
  'use strict';
  var D = window.DECK, stage = document.getElementById('stage'), bar = document.getElementById('bar');
  // 直接双击打开的本地网页共用同一个浏览器存储，键里带上文件路径，两份稿子不会撞
  var KEY = 'deck-review:' + location.pathname;
  var TAGS = [['fix', '要改', 'Change'], ['keep', '保留', 'Keep'], ['ask', '有疑问', 'Question'], ['risk', '有风险', 'Risk']];
  var STATUS = [['ok', '过', 'OK'], ['revise', '要改', 'Revise'], ['drop', '删', 'Drop']];
  var state = { deck: '', pages: {}, choices: {} }, doneIds = [], dirty = false;
  var served = false, isOpen = false, picking = false, hover = null, showingOld = false, pending = null, mtime = null;
  var where = {}, lostOld = {}, tab = 'rv', needReload = false, fonts = null;  // where：服务认出来的 {标记编号: 元素编号}；lostOld：对不上的旧记法标记

  function zh() { return /^zh/.test(document.documentElement.lang); }
  function t(a, b) { return zh() ? a : b; }
  function nameOf(list, key, forceZh) {
    for (var k = 0; k < list.length; k++) if (list[k][0] === key) return forceZh || zh() ? list[k][1] : list[k][2];
    return key;
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  // 哪些标记已经处理完，记在 review/done.json 里，由改稿的人（或 AI）写；这个页面只读它，不会把它盖掉
  function isDone(m) { return doneIds.indexOf(m.id) >= 0; }
  function page(name, create) {
    var p = state.pages[name];
    if (!p && create) p = state.pages[name] = { status: '', note: '', marks: [] };
    return p || { status: '', note: '', marks: [] };
  }

  /* ---------- 存和取 ---------- */
  var saveTimer;
  function save() { dirty = true; clearTimeout(saveTimer); saveTimer = setTimeout(flush, 300); }
  function flush() {
    clearTimeout(saveTimer);
    dirty = false;
    if (served) {
      return fetch('api/review', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: state, md: toMd() }) })
        .then(function (r) { if (!r.ok) throw 0; })
        .catch(function () { D.toast(t('没存上：本地服务停了', 'Not saved: the local server stopped'), 4000); });
    }
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
    return Promise.resolve();
  }
  function adopt(s) {
    s = s || {};
    state = { deck: s.deck || '', pages: s.pages || {}, choices: s.choices || {} };
  }
  function load(done) {
    fetch('api/review').then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (s) { served = true; adopt(s.state); doneIds = s.done || []; where = s.where || {}; done(); })
      .catch(function () {
        try { adopt(JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
        done();
      });
  }

  /* ---------- 意见整理成一段文字（给 AI 和人读，固定用中文） ---------- */
  function pageMd(name, title) {
    var p = page(name), pick = state.choices[name];
    var open = p.marks.filter(function (m) { return !isDone(m); });
    if (!p.status && !p.note.trim() && !open.length && !pick) return [];
    var out = [title + (p.status ? '｜' + nameOf(STATUS, p.status, true) : ''), ''];
    if (p.note.trim()) out.push('本页意见：' + p.note.trim(), '');
    if (pick) out.push('这一页用：' + (pick === 'old' ? '旧版（' + D.compare + '）' : '新版'), '');
    open.forEach(function (m) {
      var spot = m.at ? '<' + m.at.tag + '>' + (m.at.text.trim() ? '「' + short(m.at.text) + '」' : '') + (lost(m) ? '（现在的稿子里找不到这个位置了）' : '') : m.selector || '整页';
      out.push('- [' + nameOf(TAGS, m.tag, true) + '] ' + (m.kind === 'text' ? '文字' : '元素') + '「' + m.quote + '」' + (m.note.trim() ? ' → ' + m.note.trim() : '') +
        '（' + (D.langs.length > 1 ? m.lang + '，' : '') + '位置：' + spot + '，编号 ' + m.id + '）');
    });
    if (open.length) out.push('');
    return out;
  }
  function toMd() {
    var out = [];
    if (state.deck.trim()) out.push('## 整体', '', state.deck.trim(), '');
    D.pages.forEach(function (name, k) { out = out.concat(pageMd(name, '## 第 ' + (k + 1) + ' 页 ' + name)); });
    Object.keys(state.pages).forEach(function (name) {
      if (D.pages.indexOf(name) < 0) out = out.concat(pageMd(name, '## 现在稿子里没有的页面 ' + name));
    });
    return '# 审稿意见：' + D.titles[D.langs[0]] + '\n\n' + (out.length ? out.join('\n') : '（还没有意见）\n');
  }
  function copyAll() {
    var md = toMd();
    function ok() { D.toast(t('已复制全部意见', 'All comments copied'), 2000); }
    function fallback() {
      var ta = el('textarea');
      ta.value = md;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); ok(); } catch (e) {}
      ta.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(md).then(ok, fallback);
    else fallback();
  }

  /* ---------- 元素定位：从这一页往下的路径 ---------- */
  function pathOf(node, root) {
    var parts = [];
    while (node && node !== root) {
      var n = 1, s = node;
      while ((s = s.previousElementSibling)) if (s.tagName === node.tagName) n++;
      parts.unshift(node.tagName.toLowerCase() + ':nth-of-type(' + n + ')');
      node = node.parentElement;
    }
    return parts.join(' > ');
  }
  function bySelector(mark, root) {
    if (!mark.selector) return root;
    try { return root.querySelector(':scope > ' + mark.selector); } catch (e) { return null; }
  }
  function squash(s) { return s.replace(/[ \t\n\r\f]+/g, ' ').trim(); }
  function short(s) { s = squash(s); return s.length > 40 ? s.slice(0, 40) + '…' : s; }
  // 没开本地服务时自己认：编号上的元素标签和字都对得上就是它；不然看整页里是不是只有一个这样的元素
  function byAt(a, root) {
    function same(n) { return n.tagName.toLowerCase() === a.tag && squash(n.textContent) === squash(a.text); }
    var n = root.querySelector('[data-e="' + a.e + '"]');
    if (n && same(n)) return n;
    var hits = [].filter.call(root.querySelectorAll('[data-e]'), same);
    return hits.length === 1 ? hits[0] : null;
  }
  // 这条标记现在指着页面上的哪个元素。指不上就是 null
  function find(mark, root) {
    if (!mark.at) return lostOld[mark.id] ? null : bySelector(mark, root);  // 路径上有东西但引的字不在里面：不算指着它
    if (!served || !(mark.id in where)) return byAt(mark.at, root);  // 刚打的标记服务还没见过，先自己认
    return where[mark.id] == null ? null : root.querySelector('[data-e="' + where[mark.id] + '"]');
  }
  // 服务说指不上的标记。旧记法的标记要翻到那一页才知道，见 upgrade()
  function lost(m) { return !!m.at && served && m.id in where && where[m.id] == null; }
  // 旧记法的标记：按路径找得到元素，引的字也在它里面，就换成新的记法；不然留着原样，算对不上
  function upgrade(m, root) {
    if (m.at || !m.selector || !D.at) return;
    var n = bySelector(m, root), quote = squash(m.quote.replace(/…$/, ''));
    if (!n || !n.hasAttribute('data-e') || (m.kind === 'text' ? squash(n.textContent).indexOf(quote) < 0 : snippet(n) !== m.quote)) { lostOld[m.id] = true; return; }
    m.at = D.at(n);
    delete m.selector;
    if (served) where[m.id] = m.at.e;
    save();
  }
  function refreshWhere() {
    if (!served) return;
    (dirty ? flush() : Promise.resolve()).then(function () { return fetch('api/review'); }).then(function (r) { return r.json(); })
      .then(function (s) { where = s.where || {}; doneIds = s.done || []; if (isOpen) render(); else decorate(); }).catch(function () {});
  }
  document.addEventListener('deck:swap', refreshWhere);
  function snippet(node) {
    var s = node.textContent.trim().replace(/\s+/g, ' ');
    if (s) return s.length > 40 ? s.slice(0, 40) + '…' : s;
    return '<' + node.tagName.toLowerCase() + (node.className && typeof node.className === 'string' ? '.' + node.className.trim().split(/\s+/).join('.') : '') + '>';
  }

  /* ---------- 审稿栏 ---------- */
  var panel = el('div'), pop = el('div'), badge = el('div');
  panel.id = 'rv';
  pop.id = 'rv-pop';
  badge.id = 'rv-badge';
  document.body.appendChild(panel);
  document.body.appendChild(pop);
  document.body.appendChild(badge);
  TAGS.forEach(function (tag) {
    var b = el('button', 'rv-tag');
    b.setAttribute('data-tag', tag[0]);
    b.onmousedown = function (e) { e.preventDefault(); };  // 不让选中的文字丢掉
    b.onclick = function () {
      if (pending) addMark(pending.kind, tag[0], pending.quote, pending.node);
      closePop();
    };
    pop.appendChild(b);
  });
  // 审稿栏开着时不靠双击改字（双击会选中一个词，和提意见的手势抢）：弹出的这一条里多一个「直接改」
  var direct = el('button', 'rv-edit');
  direct.onmousedown = function (e) { e.preventDefault(); };
  direct.onclick = function () {
    var node = pending && pending.node;
    closePop();
    if (node) D.edit(node);
  };
  pop.appendChild(direct);
  function closePop() {
    pending = null;
    pop.classList.remove('open');
    getSelection().removeAllRanges();
  }
  function openPop(box) {
    direct.style.display = D.editable && D.editable(pending.node) ? '' : 'none';
    pop.classList.add('open');
    pop.style.left = Math.max(8, Math.min(box.left, innerWidth - pop.offsetWidth - 8)) + 'px';
    pop.style.top = Math.min(box.bottom + 8, innerHeight - 48) + 'px';
  }

  // node 是标记指的元素。它带着编号就记位置信息；母版、页码这些不在源文件这一页里的东西没有编号，还按路径记
  function addMark(kind, tag, quote, node, note) {
    var c = D.current(), id = 'm' + Date.now().toString(36), m = { id: id, lang: c.lang, kind: kind, tag: tag, quote: quote, note: note || '', ts: new Date().toISOString() };
    var numbered = node !== c.el && D.at && node.closest('[data-e]');
    if (numbered && c.el.contains(numbered)) { m.at = D.at(numbered); if (served) where[id] = m.at.e; }
    else m.selector = pathOf(node, c.el);
    page(c.name, true).marks.push(m);
    save();
    tab = 'rv';
    if (!isOpen) toggle(); else render();
    var input = panel.querySelector('[data-mark="' + id + '"] input');
    if (input && !note) input.focus();
  }
  D.addMark = addMark;

  function chips(list, value, onPick) {
    var row = el('div', 'rv-chips');
    list.forEach(function (item) {
      var b = el('button', item[0] === value ? 'on' : '', zh() ? item[1] : item[2]);
      b.onclick = function () { onPick(item[0] === value ? '' : item[0]); };
      row.appendChild(b);
    });
    return row;
  }

  function render() {
    var c = D.current(), p = page(c.name);
    panel.innerHTML = '';
    [].forEach.call(pop.children, function (b) { b.textContent = nameOf(TAGS, b.getAttribute('data-tag')); });

    direct.textContent = t('直接改', 'Edit it');
    var head = el('div', 'rv-head');
    head.appendChild(el('b', '', (c.index + 1) + '  ' + c.name));
    var close = el('button', 'rv-x', '×');
    close.title = t('收起审稿栏（C）', 'Close the review panel (C)');
    close.onclick = toggle;
    head.appendChild(close);
    panel.appendChild(head);
    if (D.history) {
      var tabs = el('div', 'rv-tabs');
      [['rv', '审稿', 'Review'], ['hi', '历史', 'History']].forEach(function (x) {
        var b = el('button', tab === x[0] ? 'on' : '', zh() ? x[1] : x[2]);
        b.onclick = function () { tab = x[0]; render(); };
        tabs.appendChild(b);
      });
      panel.appendChild(tabs);
      if (tab === 'hi') { var hist = el('div', 'rv-marks'); panel.appendChild(hist); D.history(hist); decorate(); return; }
    }
    p.marks.forEach(function (m) { if (m.lang === c.lang) upgrade(m, c.el); });

    panel.appendChild(chips(STATUS, p.status, function (v) { page(c.name, true).status = v; save(); render(); }));

    var note = el('textarea');
    note.placeholder = t('这一页的意见', 'Comments on this slide');
    note.value = p.note;
    note.oninput = function () { page(c.name, true).note = note.value; save(); };
    panel.appendChild(note);

    var list = el('div', 'rv-marks');
    p.marks.forEach(function (m) {
      var gone = !isDone(m) && (lost(m) || (m.lang === c.lang && !find(m, c.el)));
      var row = el('div', 'rv-mark' + (isDone(m) ? ' done' : '') + (m.lang !== c.lang ? ' other' : '') + (gone ? ' lost' : ''));
      row.setAttribute('data-mark', m.id);
      var top = el('div', 'rv-mark-top');
      var tag = el('button', 'rv-tag', (isDone(m) ? '✓ ' : '') + nameOf(TAGS, m.tag));
      tag.setAttribute('data-tag', m.tag);
      tag.title = t('点一下换一种', 'Click to change');
      tag.onclick = function () {
        var k = 0;
        TAGS.forEach(function (x, n) { if (x[0] === m.tag) k = n; });
        m.tag = TAGS[(k + 1) % TAGS.length][0];
        save();
        render();
      };
      top.appendChild(tag);
      top.appendChild(el('span', 'rv-quote', (gone ? t('〔对不上〕', '[lost] ') : '') + (D.langs.length > 1 && m.lang !== c.lang ? '[' + m.lang + '] ' : '') + m.quote));
      var del = el('button', 'rv-x', '×');
      del.title = t('删掉这条标记', 'Delete this tag');
      del.onclick = function () { p.marks.splice(p.marks.indexOf(m), 1); save(); render(); };
      top.appendChild(del);
      row.appendChild(top);
      var input = el('input');
      input.placeholder = t('怎么改', 'What to change');
      input.value = m.note;
      input.oninput = function () { m.note = input.value; save(); };
      row.appendChild(input);
      row.onmouseenter = function () { var n = m.lang === c.lang && find(m, c.el); if (n) n.classList.add('rv-hot'); };
      row.onmouseleave = function () { [].forEach.call(stage.querySelectorAll('.rv-hot'), function (n) { n.classList.remove('rv-hot'); }); };
      list.appendChild(row);
    });
    panel.appendChild(list);

    var pick = el('button', 'rv-btn', t('点选一个元素', 'Pick an element'));
    pick.onclick = function () { setPick(!picking); };
    panel.appendChild(pick);
    panel.appendChild(el('p', 'rv-hint', t('划选页面上的文字也能加标记', 'Or select text on the slide to tag it')));

    // 对不上：标的那句话在现在的稿子里找不到了。不猜它指哪，列出来由人看
    var off = [];
    D.pages.forEach(function (name) { page(name).marks.forEach(function (m) { if (!isDone(m) && (lost(m) || lostOld[m.id])) off.push([name, m]); }); });
    if (off.length) {
      panel.appendChild(el('p', 'rv-sub', t('对不上：标的地方现在找不到了（' + off.length + ' 条）', 'Lost: the tagged place can’t be found now (' + off.length + ')')));
      var offList = el('div', 'rv-marks');
      off.forEach(function (x) {
        var row = el('div', 'rv-mark lost'), top = el('div', 'rv-mark-top');
        top.appendChild(el('span', 'rv-quote', (D.pages.indexOf(x[0]) + 1) + '  ' + x[0] + '：' + x[1].quote + (x[1].note.trim() ? ' → ' + x[1].note.trim() : '')));
        row.appendChild(top);
        row.style.cursor = 'pointer';
        row.onclick = function () {
          var list2 = D.list(x[1].lang);
          for (var k = 0; k < list2.length; k++) if (list2[k].getAttribute('data-page') === x[0]) D.show(k, x[1].lang);
        };
        offList.appendChild(row);
      });
      panel.appendChild(offList);
    }

    if (D.compare && D.old.indexOf(c.name) >= 0) {
      panel.appendChild(el('p', 'rv-sub', t('这一页用哪版（Tab 对比）', 'Which version to use (Tab to compare)')));
      panel.appendChild(chips([['new', '新版', 'New'], ['old', '旧版 ' + D.compare, 'Old ' + D.compare]], state.choices[c.name] || '', function (v) {
        if (v) state.choices[c.name] = v; else delete state.choices[c.name];
        save();
        render();
      }));
    }

    panel.appendChild(el('p', 'rv-sub', t('整体意见', 'Overall comments')));
    var deck = el('textarea');
    deck.value = state.deck;
    deck.oninput = function () { state.deck = deck.value; save(); };
    panel.appendChild(deck);

    var copy = el('button', 'rv-btn rv-main', t('复制全部意见', 'Copy all comments'));
    copy.onclick = copyAll;
    panel.appendChild(copy);
    panel.appendChild(el('p', 'rv-hint', served ? t('意见存在稿子的 review/ 目录里', 'Comments are saved in the deck’s review/ folder')
      : t('意见只存在这台电脑的浏览器里，要带走请复制', 'Comments stay in this browser only. Copy them to share')));
    decorate();
  }

  /* 审稿栏开着时，把这一页上被标记的元素圈出来 */
  function decorate() {
    [].forEach.call(stage.querySelectorAll('.rv-marked'), function (n) { n.classList.remove('rv-marked'); n.removeAttribute('data-rv-tag'); });
    if (!isOpen) return;
    var c = D.current();
    page(c.name).marks.forEach(function (m) {
      var n = !isDone(m) && m.lang === c.lang && find(m, c.el);
      if (n && n !== c.el) { n.classList.add('rv-marked'); n.setAttribute('data-rv-tag', m.tag); }
    });
  }

  function toggle() {
    isOpen = !isOpen;
    panel.classList.toggle('open', isOpen);
    document.body.classList.toggle('rv-open', isOpen);
    D.fit();  // 页面缩到审稿栏旁边，不被盖住
    try { sessionStorage.setItem('rv-open', isOpen ? '1' : ''); } catch (e) {}
    if (isOpen) { render(); document.dispatchEvent(new CustomEvent('deck:panel', { detail: 'rv' })); }
    else { setPick(false); pop.classList.remove('open'); decorate(); }
  }

  // 审稿栏占了哪边、占多少，放映脚本按这个让位：[右边宽, 下边高]。
  // 宽屏在右边；手机竖屏在下半屏，连工具条一起让开（工具条在审稿栏上沿）
  D.insets.push(function () {
    if (!isOpen) return [0, 0];
    var r = panel.getBoundingClientRect();
    if (!r.width) return [0, 0];  // 审稿栏被藏起来了（讲者视图里）
    if (r.left > 1) return [r.width, 0];
    var b = bar.getBoundingClientRect(), H = document.documentElement.clientHeight;
    return [0, H - Math.min(r.top, b.height ? b.top - 8 : r.top)];
  });
  // 手机上审稿栏和备注框占同一块地方，开一个就关另一个
  document.addEventListener('deck:panel', function (e) {
    if (e.detail !== 'rv' && isOpen && matchMedia('(max-width:640px),(max-height:500px)').matches) toggle();
  });

  /* ---------- 点选元素 ---------- */
  function setPick(on) {
    picking = on;
    document.body.classList.toggle('rv-pick', on);
    if (hover) { hover.classList.remove('rv-hover'); hover = null; }
    if (on) D.toast(t('点页面上的一个元素｜Esc 取消', 'Click an element on the slide | Esc to cancel'), 3000);
  }
  stage.addEventListener('mouseover', function (e) {
    if (!picking || !D.current().el.contains(e.target)) return;
    if (hover) hover.classList.remove('rv-hover');
    hover = e.target;
    hover.classList.add('rv-hover');
  });
  stage.addEventListener('click', function (e) {
    if (!picking) return;
    e.preventDefault();
    e.stopPropagation();
    var node = e.target;
    if (!D.current().el.contains(node)) return;
    setPick(false);
    pending = { kind: 'element', quote: snippet(node), node: node };  // 弹出四种标记和「直接改」，点哪个算哪个
    openPop(node.getBoundingClientRect());
  }, true);

  /* ---------- 划选文字 ---------- */
  // keep：选区空了也不收起按钮。触屏上点按钮时选区可能先没了，按钮要留着让它点到
  function checkSel(keep) {
    var sel = getSelection(), text = sel.toString().trim(), c = D.current();
    if (!text || !sel.rangeCount || !c.el.contains(sel.anchorNode)) { if (!keep && !(pending && pending.kind === 'element')) { pop.classList.remove('open'); pending = null; } return; }
    var range = sel.getRangeAt(0), box = range.getBoundingClientRect(), node = range.commonAncestorContainer;
    pending = { kind: 'text', quote: text.length > 200 ? text.slice(0, 200) + '…' : text, node: node.nodeType === 1 ? node : node.parentElement };
    openPop(box);
  }
  document.addEventListener('mousedown', function (e) { if (pending && pending.kind === 'element' && !pop.contains(e.target)) closePop(); });
  document.addEventListener('mouseup', function (e) {
    if (!isOpen || picking || pop.contains(e.target) || panel.contains(e.target)) return;
    if (D.busy && D.busy()) return;  // 正在页面上改字：选字是在改，不是在提意见
    setTimeout(function () { checkSel(false); }, 0);
  });
  // 触屏上长按选字不触发 mouseup，改听选区变化，选完停一下再弹按钮
  var selTimer;
  if (matchMedia('(hover:none)').matches) document.addEventListener('selectionchange', function () {
    if (!isOpen || picking) return;
    clearTimeout(selTimer);
    selTimer = setTimeout(function () { checkSel(true); }, 300);
  });

  /* ---------- 新旧版对比 ---------- */
  function oldOf(c) {
    var olds = stage.querySelectorAll('.slide.old[lang="' + c.lang + '"]');
    for (var k = 0; k < olds.length; k++) if (olds[k].getAttribute('data-page') === c.name) return olds[k];
    return null;
  }
  function compare() {
    var c = D.current(), o = oldOf(c);
    if (!o) { D.toast(t('这一页和 ' + D.compare + ' 一样', 'This slide is the same as ' + D.compare), 1500); return; }
    showingOld = !showingOld;
    c.el.classList.toggle('on', !showingOld);
    o.classList.toggle('on', showingOld);
    badge.textContent = t('旧版 ', 'Old ') + D.compare + t('｜Tab 回新版', ' | Tab for new');
    badge.classList.toggle('open', showingOld);
  }

  D.compareOld = compare;  // 编辑视图里 Tab 是选下一段，对比从「审阅」页签点（shell.js）

  /* ---------- 按键：C 开关审稿栏，Tab 对比旧版。比放映脚本先拿到按键 ---------- */
  addEventListener('keydown', function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var field = e.target.closest && e.target.closest('input,textarea,select,[contenteditable]');
    function stop() { e.preventDefault(); e.stopImmediatePropagation(); }
    if (e.key === 'Escape') {
      if (picking) { setPick(false); stop(); }
      else if (field && panel.contains(field)) { field.blur(); stop(); }
      return;
    }
    if (field) return;
    if (e.key === 'c' || e.key === 'C') { toggle(); stop(); }
    else if (e.key === 'Tab' && D.compare) { compare(); stop(); }
  }, true);

  document.addEventListener('deck:show', function () {
    showingOld = false;
    badge.classList.remove('open');
    pop.classList.remove('open');
    if (isOpen) render();
  });

  var btn = el('button');
  btn.id = 'rvb';
  btn.setAttribute('data-zh', '审稿');
  btn.setAttribute('data-en', 'Review');
  btn.setAttribute('data-key', 'C');
  btn.onclick = toggle;
  bar.appendChild(btn);
  D.labels();
  D.extraKeys = [['C', '审稿栏：写意见、打标记', 'Review panel: comments and tags']];
  if (D.compare) D.extraKeys.push(['Tab', '和旧版 ' + D.compare + ' 对比', 'Compare with old ' + D.compare]);

  load(function () {
    var was = '';
    try { was = sessionStorage.getItem('rv-open'); } catch (e) {}
    if (was) toggle();
    if (!served) return;
    flush();  // review/done.json 里新标了已处理的，review.md 跟着更新
    // 稿子重拼后自动刷新。意见已经存在 review/ 里，页号在地址里，刷新后都还在。
    // 这几种重拼不用刷新，页面已经是新的：拖出血线、拖母版触发的；只拼进了这个窗口自己在页面上改的那几处的（见 edit.js）。
    // 正在页面上改字、或有改了还没保存的，不打断：等保存或放弃以后再刷新。字体重截过（打了稿子里原来没有的字），只把新字体换上
    setInterval(function () {
      fetch('api/mtime').then(function (r) { return r.json(); }).then(function (j) {
        if (mtime === null) { mtime = j.mtime; fonts = j.fonts; return; }
        if (j.mtime !== mtime) {
          mtime = j.mtime;
          var ours = j.mtime === D.knownMtime || (j.tokens && j.tokens.every(function (x) { return D.applied && D.applied[x]; }));
          if (!ours) needReload = true;
        }
        if (j.error && j.error !== D.buildError) D.toast(t('写进去了，但重拼失败：', 'Saved, but the rebuild failed: ') + j.error, 8000);
        D.buildError = j.error;
        if (needReload) { if (!(D.busy && D.busy()) && !(D.unsaved && D.unsaved())) (dirty ? flush() : Promise.resolve()).then(function () { location.reload(); }); return; }
        if (j.fonts !== fonts) {
          fonts = j.fonts;
          fetch('api/fonts').then(function (r) { return r.text(); }).then(function (css) {
            var s = document.getElementById('live-fonts') || document.head.appendChild(document.createElement('style'));
            s.id = 'live-fonts';
            s.textContent = css;
          });
        }
      }).catch(function () {});
    }, 1000);
  });
})();
