/* deck-skeleton 工作版的壳：编辑视图。只在工作版里有，发出去的版本不带。稿子里不要改这个文件。
   开着本地服务、在这台电脑上打开时进编辑视图：上面是标题栏、页签和命令区，左边缩略图，中间这一页，下面讲稿，右边审稿栏，底下状态栏。
   别的情况（直接打开文件、手机、别的设备）没有壳，就是放映视图，和原来一样。
   这里只管界面和手势、按键的规则；改字、保存、撤销在 edit.js（通过 D.ed），审稿、讲稿、版本、出血线、母版用各自原来的。
   每条命令是一条记录（见 TABS）。还没做的写成 todo('名字', '哪一片')，画成虚线框；那一片做完，把它换成能点的。 */
(function () {
  'use strict';
  var D = window.DECK, stage = document.getElementById('stage');
  if (window.name === 'deck-pv:' + D.id) return;  // 讲者视图的窗口没有壳
  var Q = new URLSearchParams(location.search);
  var view = 'show', cameFromEdit = false, sel = null, selE = null, tab = 0, lastList = null, tipTimer, state = { unsaved: 0, failed: 0, pages: {} };
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function full() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
  function has(c) { return document.body.classList.contains(c); }
  function ed() { return D.ed && D.ed.cur(); }
  function typing() { var c = ed(); return !!c && c.kind === 'text'; }
  function stop(e, keepDefault) { e.stopImmediatePropagation(); if (!keepDefault) e.preventDefault(); }
  function keep(b) { b.onmousedown = function (e) { e.preventDefault(); }; return b; }  // 点了不抢走页面上的光标

  var top = el('div'), left = el('div'), status = el('div'), menu = el('div');
  top.id = 'sh-top'; left.id = 'sh-left'; status.id = 'sh-status'; menu.id = 'sh-menu';
  left.tabIndex = 0;
  [top, left, status, menu].forEach(function (n) { document.body.appendChild(n); });

  /* ---------- 页面该放在哪个框里（deck.js 的 fit 来问） ---------- */
  D.viewport = function () {
    if (view !== 'edit') return null;
    var pad = 22, nt = $('nt'), l = left.offsetWidth, t = top.offsetHeight, r = has('rv-open') ? $('rv').offsetWidth : 0;
    var b = status.offsetHeight + (nt && has('nt-open') ? nt.offsetHeight : 0);
    return { x: l + pad, y: t + pad, w: innerWidth - l - r - pad * 2, h: innerHeight - t - b - pad * 2 };
  };

  /* ---------- 小菜单：右键菜单、颜色、保存状态都用它。items 是 [字, 点了做什么 或 '哪一片'（灰的）, 色点] ---------- */
  function openMenu(x, y, items) {
    menu.innerHTML = '';
    items.forEach(function (it) {
      var b = keep(el('button'));
      if (it[2] !== undefined) { var dot = el('i', 'sh-dot'); if (it[2]) dot.style.background = it[2]; b.appendChild(dot); }
      b.appendChild(document.createTextNode(it[0]));
      if (typeof it[1] === 'string') { b.setAttribute('disabled', ''); if (it[1]) b.appendChild(el('span', '', '切片 ' + it[1])); }
      else b.onclick = function () { if (it[1]() !== true) closeMenu(); };  // 回 true 是还要再点一次，菜单先不收
      menu.appendChild(b);
    });
    menu.classList.add('open');
    menu.style.left = Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px';
  }
  function closeMenu() { menu.classList.remove('open'); }
  function under(btn, items) { var r = btn.getBoundingClientRect(); openMenu(r.left, r.bottom + 4, items); }
  document.addEventListener('mousedown', function (e) { if (!menu.contains(e.target)) closeMenu(); });

  /* ---------- 命令 ---------- */
  function todo(label, slice) { return { label: label, todo: slice }; }
  function fmt(label, cls, run, title) { return { label: label, cls: cls, run: run, when: typing, title: title }; }
  function press(id) { return function () { var b = $(id); if (b) b.click(); }; }
  function openRight(k) {
    if (!has('rv-open') && $('rvb')) $('rvb').click();
    var b = document.querySelectorAll('#rv .rv-tabs button')[k];
    if (b) b.click();
    setTimeout(function () { D.fit(); refresh(); if (k === 1) { var i = document.querySelector('#rv .ed-replace input'); if (i) i.focus(); } }, 60);
  }
  function relayout() { setTimeout(function () { D.fit(); refresh(); }, 60); }  // 栏开了关了：页面重新摆，按钮上的勾跟着变
  function toggleRight(k) { if (has('rv-open')) { $('rvb').click(); relayout(); } else openRight(k); }
  function toggleNotes() { if (D.setNotes) D.setNotes(!has('nt-open')); relayout(); }
  function toggleGuides() { document.body.classList.toggle('guides'); }
  function mark(tag) {
    return function () {
      var s = getSelection(), txt = String(s).trim(), n = s.rangeCount ? s.anchorNode : null;
      var u = n && (n.nodeType === 1 ? n : n.parentElement).closest('.slide.on [data-t]');
      if (!D.addMark) return;
      if (txt && u) D.addMark('text', tag, txt.slice(0, 80), u, '');
      else if (sel) D.addMark('element', tag, (sel.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40) || '<' + sel.tagName.toLowerCase() + '>', sel, '');
      else { tip('先选中几个字，或点一下要标的东西'); return; }
      openRight(0);
    };
  }
  function undo() { if (!D.ed.undo()) tip('没有可以撤销的'); }
  function redo() { if (!D.ed.redo()) tip('没有可以重做的'); }
  var colours = Object.keys(D.colors || {});
  function pickColour(btn) {  // 稿子定义的颜色可能有十几种，收在一个按钮里
    under(btn, colours.map(function (name) { return [name, function () { D.ed.colour(name); }, D.colors[name]]; }).concat([['去掉颜色', function () { D.ed.uncolour(); }, '']]));
  }
  var TABS = [
    ['开始', [
      ['撤销', [{ label: '↶ 撤销', title: '撤销（⌘Z）', run: undo }, { label: '↷ 重做', title: '重做（⇧⌘Z）', run: redo }]],
      ['页', [todo('新建页', '06'), todo('复制页', '06'), todo('隐藏页', '06'), todo('版式', '11')]],
      ['字', [fmt('B', 'sh-b', function () { D.ed.bold(); }, '加粗（⌘B）'), fmt('x²', '', function () { D.ed.sup(); }, '上标'), fmt('链接', '', function () { D.ed.link(); }, '给选中的字加链接')]
        .concat(colours.length ? [fmt('A 颜色 ▾', '', pickColour, '给选中的字上色')] : [])],
      ['段落', [todo('加一条', '05'), todo('删这一条', '05')]],
      ['给谁看', [todo('都给', '06'), todo('只给自己人', '06'), todo('只给客户', '06'), todo('两版分开写', '06')]],
      ['查找', [{ label: '查找替换', title: '查找替换（⌘F）', run: function () { openRight(1); } }]]
    ]],
    ['插入', [
      ['页', [todo('新建页', '06')]], ['图片', [todo('换图', '05')]], ['表格', [todo('加一行', '05'), todo('删一行', '05')]], ['图表', [todo('改数', '12')]]
    ]],
    ['设计', [
      ['风格', [todo('换一套风格', '11'), todo('配色字号', '10')]],
      ['版面', [{ label: '出血线', run: toggleGuides, on: function () { return has('guides'); } }, { label: '母版', run: press('mb'), on: function () { return has('m-mode'); } }]]
    ]],
    ['切换', [
      ['转场', [todo('这一页的转场', '13'), todo('整份的默认转场', '13')]], ['逐项出现', [todo('标出现的顺序', '13')]]
    ]],
    ['放映', [
      ['开始放映', [{ label: '从头放', title: '从头放映（⇧⌘↩）', run: function () { play(true); } }, { label: '从这一页放', title: '从这一页放映（⌘↩）', run: function () { play(false); } }]],
      ['讲的人', [{ label: '讲者视图', run: function () { var b = document.querySelector('#nt .nt-btn'); if (b) b.click(); }, when: function () { return !!$('nt'); } }]]
    ]],
    ['审阅', [
      ['对比', [{ label: '新旧版对比', title: '这一页换成旧版看一眼，再点换回来', run: function () { D.compareOld(); }, when: function () { return !!D.compare; } }]],
      ['打标记', [{ label: '要改', run: mark('fix') }, { label: '保留', run: mark('keep') }, { label: '有疑问', run: mark('ask') }, { label: '有风险', run: mark('risk') }, todo('框一块', '08')]],
      ['意见', [{ label: '审稿栏', title: '审稿栏（C）', run: function () { toggleRight(0); }, on: function () { return has('rv-open'); } }, todo('回复和解决', '08')]],
      ['历史', [{ label: '改动历史', run: function () { openRight(1); } }, todo('存档', '03')]],
      ['合稿', [todo('收稿', '04')]]
    ]],
    ['视图', [
      ['视图', [{ label: '编辑', on: function () { return true; }, run: function () {} }, { label: '总览', title: '总览（O）', run: press('ovb') }, { label: '放映', title: '从这一页放映（⌘↩）', run: function () { play(false); } }]],
      ['显示', [{ label: '讲稿栏', title: '讲稿栏（N）', run: toggleNotes, on: function () { return has('nt-open'); }, when: function () { return !!$('ntb'); } },
        { label: '右栏', title: '右栏（C）', run: function () { toggleRight(0); }, on: function () { return has('rv-open'); } },
        { label: '出血线', title: '出血线（G）', run: toggleGuides, on: function () { return has('guides'); } }]],
      ['帮助', [{ label: '快捷键', title: '快捷键说明（?）', run: help }]]
    ]]
  ];
  function button(c) {
    var b = keep(el('button', 'sh-cmd' + (c.cls ? ' ' + c.cls : '') + (c.todo != null ? ' sh-todo' : ''), c.label));
    b.title = c.todo != null ? '还没做' + (c.todo ? '（切片 ' + c.todo + '）' : '') : (c.title || c.label);
    b.onclick = function () {
      if (c.todo != null) { tip('「' + c.label + '」还没做' + (c.todo ? '，在切片 ' + c.todo : '')); return; }
      if (b.hasAttribute('disabled')) return;
      c.run(b);
      setTimeout(refresh, 0);
    };
    b._c = c;
    return b;
  }

  /* ---------- 标题栏、页签、命令区 ---------- */
  var title = el('div', 'sh-title'), tabs = el('div', 'sh-tabs'), ribbon = el('div', 'sh-ribbon');
  var nameEl = el('span', 'sh-name'), saveB = keep(el('button', 'sh-pill', '保存')), saveEl = keep(el('button', 'sh-save', '已保存'));
  var who = el('input'), verP = el('button', 'sh-pill'), langP = el('button', 'sh-pill');
  var undoB = keep(el('button', 'sh-icon', '↶')), redoB = keep(el('button', 'sh-icon', '↷')), goB = el('button', 'sh-pill sh-go', '▶ 放映');
  who.placeholder = '你的名字';
  who.title = '改动记录里写是谁改的。记在这台电脑的浏览器里';
  try { who.value = localStorage.getItem('deck-editor-name') || ''; } catch (e) {}
  who.onchange = function () { try { localStorage.setItem('deck-editor-name', who.value.trim().slice(0, 40)); } catch (e) {} };
  who.onkeydown = function (e) { if (e.key === 'Enter' || e.key === 'Escape') who.blur(); };
  saveB.title = '保存（⌘S）：没保存的改动写进文件';
  saveB.onclick = function () { D.ed.save(); };
  saveEl.onclick = function () {
    var sure = false;
    under(saveEl, [['保存　⌘S', state.unsaved ? function () { D.ed.save(); } : ''],
      [state.unsaved ? '放弃 ' + state.unsaved + ' 处没保存的改动' : '放弃没保存的改动', state.unsaved ? function () {
        if (sure) { D.ed.discard(); select(null); return; }
        sure = true;
        menu.lastChild.firstChild.data = '再点一次：这 ' + state.unsaved + ' 处改动就没了';
        return true;
      } : '']]);
  };
  verP.title = '换给谁看（V）';
  verP.onclick = function () { if ($('verb')) $('verb').click(); refresh(); };
  langP.onclick = function () { if ($('lang')) $('lang').click(); };
  undoB.title = '撤销（⌘Z）'; undoB.onclick = undo;
  redoB.title = '重做（⇧⌘Z）'; redoB.onclick = redo;
  goB.title = '从这一页放映（⌘↩）'; goB.onclick = function () { play(false); };
  [nameEl, saveB, saveEl, undoB, redoB, el('span', 'sh-gap'), who, verP, langP, button(todo('交给同事', '04')), button(todo('导出', '07')), goB].forEach(function (n) { title.appendChild(n); });
  TABS.forEach(function (tb, k) {
    var b = el('button', '', tb[0]);
    b.onclick = function () { tab = k; drawRibbon(); };
    tabs.appendChild(b);
  });
  [title, tabs, ribbon].forEach(function (n) { top.appendChild(n); });
  function drawRibbon() {
    [].forEach.call(tabs.children, function (b, k) { b.classList.toggle('on', k === tab); });
    ribbon.innerHTML = '';
    TABS[tab][1].forEach(function (g) {
      var box = el('div', 'sh-group'), row = el('div', 'sh-cmds');
      g[1].forEach(function (c) { row.appendChild(button(c)); });
      box.appendChild(row);
      box.appendChild(el('div', 'sh-gname', g[0]));
      ribbon.appendChild(box);
    });
    refresh();
  }

  /* ---------- 状态栏 ---------- */
  // 右边三样东西画法各不一样：两个开关（带勾的小方框）、三选一的视图（连成一条、当前的一格填深色）、快捷键说明
  var pageEl = el('span'), tipEl = el('span', 'sh-tip'), notesB = el('button', 'sh-chk', '讲稿栏'), rightB = el('button', 'sh-chk', '审稿栏'), seg = el('span', 'sh-seg'), zoomEl = el('span', 'sh-zoom');
  var vEdit = el('button', 'on', '编辑'), vOv = el('button', '', '总览'), vShow = el('button', '', '放映'), helpB = el('button', 'sh-help', '? 快捷键');
  notesB.title = '显示或收起页面下面的讲稿栏（N）'; notesB.onclick = toggleNotes;
  rightB.title = '显示或收起右边的审稿栏（C）'; rightB.onclick = function () { toggleRight(0); };
  vEdit.title = '现在在编辑视图';
  vOv.title = '总览：所有页排在一起（O）'; vOv.onclick = press('ovb');
  vShow.title = '从这一页放映（⌘↩），Esc 回来'; vShow.onclick = function () { play(false); };
  zoomEl.title = '缩放：适应窗口，跟着窗口大小变。100% 是转成 PPT 后的实际大小';
  helpB.title = '快捷键说明（?）'; helpB.onclick = function () { help(); };
  [vEdit, vOv, vShow].forEach(function (b) { seg.appendChild(b); });
  [pageEl, tipEl, el('span', 'sh-gap'), notesB, rightB, el('i', 'sh-sep'), seg, el('i', 'sh-sep'), zoomEl, helpB].forEach(function (n) { status.appendChild(n); });
  function tip(msg) { clearTimeout(tipTimer); tipEl.textContent = msg; tipTimer = setTimeout(function () { tipEl.textContent = ''; }, 4000); }

  function refresh() {
    if (view !== 'edit') return;
    var c = D.current(), list = D.list();
    nameEl.textContent = D.titles[c.lang];
    pageEl.textContent = '第 ' + (c.index + 1) + ' 页，共 ' + list.length + ' 页';
    verP.style.display = $('verb') ? '' : 'none';
    if ($('verb')) verP.textContent = '给谁看：' + $('verb').textContent;
    langP.style.display = D.langs.length > 1 ? '' : 'none';
    langP.textContent = '语言：' + D.langs.map(function (l) { return /^zh/.test(l) ? '中文' : l.toUpperCase(); }).join(' / ');
    langP.title = '现在是' + (/^zh/.test(c.lang) ? '中文' : c.lang.toUpperCase()) + '，点一下换（L）';
    notesB.classList.toggle('on', has('nt-open') && !has('v-nonotes'));
    notesB.style.display = $('ntb') ? '' : 'none';
    rightB.classList.toggle('on', has('rv-open'));
    rightB.style.display = $('rvb') ? '' : 'none';
    var m = /scale\(([\d.]+)\)/.exec(stage.style.transform || '');
    zoomEl.textContent = m ? Math.round(m[1] * 200) + '%' : '';  // 照 PowerPoint 的算法：100% 是转成 PPT 后的实际大小（1 像素 = 0.5 磅，1920 宽的页面就是 960 宽）
    [].forEach.call(ribbon.querySelectorAll('.sh-cmd'), function (b) {
      var k = b._c;
      if (k.todo != null) return;
      if (k.when && !k.when()) b.setAttribute('disabled', ''); else b.removeAttribute('disabled');
      b.classList.toggle('on', !!(k.on && k.on()));
    });
  }
  // 存没存上：edit.js 每次有变化都说一声
  document.addEventListener('deck:dirty', function (e) {
    var d = state = e.detail, rest = d.unsaved - d.failed;
    saveEl.textContent = d.saving ? '正在保存…' : d.failed ? d.failed + ' 处没存上' + (rest ? '，' + rest + ' 处没保存' : '') : d.unsaved ? '有 ' + d.unsaved + ' 处没保存' : '已保存';
    saveEl.setAttribute('data-s', d.saving ? 'saving' : d.failed ? 'failed' : d.unsaved ? 'dirty' : 'ok');
    saveB.classList.toggle('sh-need', d.unsaved > 0);
    [].forEach.call(left.children, function (r) {
      var name = r._s.getAttribute('data-page');
      r.classList.toggle('dirty', !!d.pages[name]);
      if (name === d.page && r._done) paint(r);
    });
  });

  /* ---------- 缩略图栏：每页拷一份缩小，滚到跟前才画 ---------- */
  var io = window.IntersectionObserver ? new IntersectionObserver(function (items) {
    items.forEach(function (it) { if (it.isIntersecting && !it.target._done) paint(it.target); });
  }, { root: left, rootMargin: '400px' }) : null;
  function paint(row) {
    var box = row.lastChild, c = row._s.cloneNode(true);
    c.removeAttribute('id');
    c.classList.remove('on');
    [].forEach.call(c.querySelectorAll('[contenteditable],.sh-sel,.ed-cur'), function (n) { n.removeAttribute('contenteditable'); n.classList.remove('sh-sel', 'ed-cur'); });
    box.innerHTML = '';
    box.appendChild(c);
    row._done = true;
  }
  function buildThumbs() {
    var list = D.list();
    lastList = list;
    if (io) io.disconnect();
    left.innerHTML = '';
    list.forEach(function (s, k) {
      var row = el('div', 'sh-th' + (state.pages[s.getAttribute('data-page')] ? ' dirty' : ''));
      row.appendChild(el('i', '', k + 1));
      row.appendChild(el('div'));
      row._s = s;
      row.onclick = function () { D.show(k); left.focus(); };
      row.oncontextmenu = function (e) {
        e.preventDefault();
        D.show(k);
        openMenu(e.clientX, e.clientY, [['从这一页放映', function () { play(false); }], ['新建页', '06'], ['复制这一页', '06'], ['隐藏这一页', '06'], ['只给自己人', '06'], ['只给客户', '06'], ['这一页退回存档', '03']]);
      };
      left.appendChild(row);
      if (io) io.observe(row); else paint(row);
    });
    markCur();
  }
  function markCur() {
    var i = D.current().index;
    [].forEach.call(left.children, function (r, k) { r.classList.toggle('cur', k === i); });
    var cur = left.children[i];
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  }

  /* ---------- 选中：没选、选中一段（实线框）、正在打字（虚线框，edit.js 管） ---------- */
  function units() { return [].slice.call(D.current().el.querySelectorAll('[data-t]')); }
  function select(node) {
    if (sel) { sel.classList.remove('sh-sel'); if (!sel.getAttribute('class')) sel.removeAttribute('class'); }
    sel = node || null;
    selE = sel ? sel.getAttribute('data-e') : null;
    if (sel) { sel.classList.add('sh-sel'); if (!ed()) getSelection().removeAllRanges(); }  // 选中的是整段，不留着刚才划的字
    refresh();
  }
  function reselect() {  // 这一页被换成新的了：按编号把选中的那个找回来
    var e = selE, n = e == null ? null : D.current().el.querySelector('[data-e="' + e + '"]');
    sel = null;
    select(n);
  }
  function editAll(node) {  // 进去打字，里面的字全选
    select(null);
    D.ed.start(node);
    if (ed() && ed().el === node) getSelection().selectAllChildren(node);
  }
  function leave() {  // 退出打字，选中刚才那一段
    var node = ed().el;
    D.ed.commit();
    select(node);
  }
  stage.addEventListener('click', function (e) {
    if (view !== 'edit' || has('m-mode') || has('rv-pick')) return;
    var here = D.current().el;
    if (!here.contains(e.target)) { select(null); return; }
    if (e.target.closest('[data-t]')) { select(null); return; }  // 点的是一段字：edit.js 进去打字
    var thing = e.target.closest('img,svg,[data-chart],table');
    select(thing && here.contains(thing) ? thing : null);
    if (thing) tip(thing.tagName === 'IMG' ? '图片：换图要等切片 05' : thing.hasAttribute('data-chart') ? '图表：改数要等切片 12' : '');
  });
  document.addEventListener('mousedown', function (e) {  // 点在页面外面的灰地方：什么都不选
    if (view === 'edit' && e.target === document.body) select(null);
  });

  /* ---------- 快捷键说明：编辑视图有自己的一张（借放映脚本的那个面板） ---------- */
  // 没选中任何东西时，这几个单字母键和放映视图里一样；选中一段字时，打字就是改字
  var PASS = { v: '换给谁看', l: '换语言', c: '审稿栏', n: '讲稿栏', g: '出血线', o: '总览' };
  function help() {
    var kbp = $('kbp'), rows = [['单击一段字', '进去打字'], ['Esc', '退出打字，选中这一段；再按一次什么都不选'], ['回车', '选中一段时进去打字，直接打字就换掉原来的字'],
      ['Tab　⇧Tab', '选下一段、上一段；打字时跳到下一段'], ['⌘S', '保存'], ['⌘Z　⇧⌘Z', '撤销、重做'], ['⌘B', '加粗'], ['⌘F', '查找替换和改动历史'],
      ['↑　↓', '没选中时：上一页、下一页'], ['F6', '在页面、缩略图、讲稿之间转'], ['⌘↩　⇧⌘↩', '从这一页放映、从头放映；Esc 回来']];
    Object.keys(PASS).forEach(function (k) { if (k !== 'l' || D.langs.length > 1) rows.push([k.toUpperCase(), '没选中时：' + PASS[k]]); });
    if (kbp.classList.contains('open')) { kbp.classList.remove('open'); return; }
    kbp.innerHTML = '';
    kbp.appendChild(el('b', '', '编辑视图的快捷键'));
    rows.forEach(function (r) { var p = el('p'); p.appendChild(el('kbd', '', r[0])); p.appendChild(el('span', '', r[1])); kbp.appendChild(p); });
    setTimeout(function () { kbp.classList.add('open'); }, 0);  // 等这一下点击过去：放映脚本点到面板外面会把它关上
  }

  /* ---------- 按键：编辑视图里先过这里。规则表见 spec；和 PowerPoint 不一样的地方那里写了原因 ---------- */
  addEventListener('keydown', function (e) {
    var k = e.key, mod = e.metaKey || e.ctrlKey, low = k.length === 1 ? k.toLowerCase() : k;
    if (view !== 'edit') {
      if (k === 'Escape' && cameFromEdit && !full() && !$('ov').classList.contains('open')) { stop(e); setView('edit'); }
      return;
    }
    if ($('ov').classList.contains('open') || has('m-mode') || has('rv-pick')) return;  // 总览、母版视图、审稿栏在点选元素：照它们自己的
    var c = ed(), field = e.target.closest && e.target.closest('input,textarea,select');
    if (mod && low === 's') { stop(e); D.ed.save(); return; }
    if (mod && k === 'Enter') {
      stop(e);
      if (c && c.kind === 'text' && !e.shiftKey) leave();  // Keynote 的做法：退出打字，选中这一段
      else play(e.shiftKey);
      return;
    }
    if (mod && !e.shiftKey && low === 'f' || mod && e.shiftKey && low === 'h') { stop(e); openRight(1); return; }
    if (field) return;
    if (mod && (low === 'z' || low === 'y')) {  // 正在打字时退的是刚打的字，浏览器自己管
      if (c) return;
      stop(e);
      if (low === 'y' || e.shiftKey) redo(); else undo();
      return;
    }
    if (k === 'F6') {  // 在页面、缩略图栏、讲稿栏之间转。缩略图栏收着、讲稿栏关着时跳过它
      stop(e);
      var notes = has('nt-open') && document.querySelector('#nt .nt-body'), inThumbs = document.activeElement === left, inNotes = c && c.kind === 'notes';
      if (c) D.ed.commit();
      left.blur();
      if (!inThumbs && !inNotes && left.offsetWidth) left.focus();
      else if (!inNotes && notes) notes.click();
      return;
    }
    if (c) {  // 正在打字
      if (e.isComposing || e.keyCode === 229 || c.kind !== 'text') return;
      if (k === 'Escape') { stop(e); leave(); }
      else if (k === 'Tab') {  // PowerPoint 里是缩进；我们的字没有级别，一页几十段，要有个快办法跳到下一段
        stop(e);
        var list = units(), nx = list[(list.indexOf(c.el) + (e.shiftKey ? -1 : 1) + list.length) % list.length];
        if (nx && nx !== c.el) editAll(nx);
      }
      return;
    }
    if (mod || e.altKey) return;
    if (k === 'Escape') { stop(e); if (menu.classList.contains('open')) closeMenu(); else if ($('kbp').classList.contains('open')) $('kbp').classList.remove('open'); else select(null); return; }
    if (k === 'Tab') {
      stop(e);
      var us = units(), i = us.indexOf(sel);
      select(us[i < 0 ? (e.shiftKey ? us.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + us.length) % us.length]);
      if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (k === 'Enter') { stop(e); if (sel && sel.hasAttribute('data-t')) editAll(sel); return; }
    if (k === 'Delete' || k === 'Backspace') { stop(e); if (sel) tip('删掉这一条要等切片 05'); return; }
    if (/^Arrow/.test(k)) {
      stop(e);
      if (sel && document.activeElement !== left) { tip('用方向键挪位置要等切片 05'); return; }
      D.show(D.current().index + (k === 'ArrowDown' || k === 'ArrowRight' ? 1 : -1));
      return;
    }
    if (k === 'PageUp' || k === 'PageDown' || k === 'Home' || k === 'End') return;  // 翻页照旧
    if (k.length === 1) {
      if (sel && sel.hasAttribute('data-t')) { stop(e, true); editAll(sel); }  // 选中一段字时打字：进去改，换掉原来的字
      else if (!sel && (k === '?' || k === '？')) { stop(e); help(); }
      else if (!sel && low === 'n') { stop(e); if (has('v-nonotes')) $('ntb').click(); else toggleNotes(); }  // 讲稿栏：不记进浏览器；不带讲稿的版本照旧给一句提示
      else if (!sel && PASS[low]) setTimeout(function () { D.fit(); refresh(); }, 80);  // 没选中时这几个键照旧，交给原来管它的脚本
      else stop(e);  // 别的单字母键（全屏、母版、讲者视图、数字跳页）在编辑视图里不用：误按的代价大，命令在页签上
    }
  }, true);
  document.addEventListener('selectionchange', refresh);

  /* ---------- 两个视图 ---------- */
  // 编辑视图的讲稿栏、右栏借的是放映视图的备注框和审稿栏。进放映时收起来（照 PowerPoint：放映只有页面，讲稿不投到大屏），回来时照原样打开
  var editPanes = { nt: true, rv: false };
  function setView(v) {
    if (v === 'show' && view === 'edit') {
      editPanes = { nt: has('nt-open'), rv: has('rv-open') };
      if (D.setNotes) D.setNotes(false);
      if (editPanes.rv) $('rvb').click();
    }
    view = v;
    document.body.classList.toggle('sh', v === 'edit');
    if (v === 'edit') {
      cameFromEdit = false;
      D.ed.mode(true);
      if (D.setNotes && !has('v-nonotes')) D.setNotes(editPanes.nt);
      if (editPanes.rv && !has('rv-open') && $('rvb')) $('rvb').click();
      buildThumbs();
      drawRibbon();
    } else {
      D.ed.mode(false);
      select(null);
    }
    D.fit();
    setTimeout(function () { D.fit(); refresh(); }, 80);
  }
  function play(fromStart) {
    cameFromEdit = true;
    setView('show');
    if (fromStart) D.show(0);
    var de = document.documentElement, req = de.requestFullscreen || de.webkitRequestFullscreen;
    if (req && !Q.has('nofs')) try { var r = req.call(de); if (r && r.catch) r.catch(function () {}); } catch (e) {}
  }
  document.addEventListener('fullscreenchange', function () { if (!full() && view === 'show' && cameFromEdit) setView('edit'); });
  document.addEventListener('deck:show', function () {
    if (view !== 'edit') return;
    if (D.list() !== lastList) buildThumbs(); else markCur();
    if (sel && !D.current().el.contains(sel)) reselect();
    refresh();
  });
  document.addEventListener('deck:swap', function (e) {
    [].forEach.call(left.children, function (r) { if (r._s.getAttribute('data-page') === e.detail && r._done) paint(r); });
    reselect();
  });
  addEventListener('resize', function () { setTimeout(refresh, 0); });

  document.addEventListener('DOMContentLoaded', function () {
    var b = el('button', '', '回到编辑'), bar = $('bar');
    b.id = 'shb';
    b.style.display = 'none';
    b.onclick = function () { if (full()) document.exitFullscreen(); else setView('edit'); };
    bar.appendChild(b);  // 放映视图的工具条上：回编辑视图
    // 开着本地服务、在这台电脑上打开：进编辑视图。别的情况留在放映视图
    fetch('api/changes').then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) {
      if (!j.local) return;
      b.style.display = '';
      if (!Q.has('show')) setTimeout(function () { setView('edit'); }, 0);
    }).catch(function () {});
  });
  D.shell = { view: function () { return view; }, set: setView, select: select, sel: function () { return sel; } };
})();
