/* deck-skeleton 放映脚本。稿子里不要改这个文件：要改去骨架仓库改，发新版后升级稿子的 skeleton/。 */
(function () {
  'use strict';
  var D = window.DECK, LANGS = D.langs;
  function $(id) { return document.getElementById(id); }
  var stage = $('stage'), ov = $('ov'), kbp = $('kbp'), toastEl = $('toast');

  // 每种语言一组页面，各组页数和顺序相同（拼装脚本保证），所以切语言就是换组不换页号
  var pages = {};
  function collect() {
    LANGS.forEach(function (l) {
      pages[l] = [].slice.call(stage.querySelectorAll('.slide:not(.old)[lang="' + l + '"]'));
    });
  }
  collect();
  var live = {}, keep = null;
  function relist() { LANGS.forEach(function (l) { live[l] = keep ? pages[l].filter(keep) : pages[l]; }); }
  relist();
  var lang = LANGS[0], i = 0;

  var TEXT = {
    zh: {
      ov: '点哪页跳哪页｜Esc 关闭', bare: '辅助按钮已隐藏，按 H 显示', unbare: '辅助按钮已显示',
      touch: '左右滑，或点屏幕左右两侧翻页',
      nofs: '这个浏览器不支持网页全屏。手机横过来看，或在分享菜单里「添加到主屏幕」，从桌面打开就没有地址栏',
      jump: '跳到第 {n} 页，回车确认', kb: '快捷键',
      keys: [['← →', '翻页'], ['数字 + 回车', '跳到那一页'], ['Esc', '总览，点哪页跳哪页'], ['F', '全屏'], ['L', '切换语言'],
        ['H', '隐藏或显示辅助按钮'], /*<dev>*/['G', '显示或隐藏出血线'], /*</dev>*/['?', '打开或关闭这张说明']]
    },
    en: {
      ov: 'Click a slide to open it | Esc to close', bare: 'Controls hidden. Press H to show', unbare: 'Controls shown',
      touch: 'Swipe, or tap the left or right side to turn slides',
      nofs: 'This browser can’t go full screen. Turn the phone sideways, or use Share, Add to Home Screen and open it from there',
      jump: 'Go to slide {n}, press Enter', kb: 'Keyboard shortcuts',
      keys: [['← →', 'Previous / next slide'], ['Number + Enter', 'Go to that slide'], ['Esc', 'Overview of all slides'], ['F', 'Full screen'], ['L', 'Switch language'],
        ['H', 'Hide or show controls'], /*<dev>*/['G', 'Show or hide bleed guides'], /*</dev>*/['?', 'Open or close this list']]
    }
  };
  function ui() { return /^zh/.test(lang) ? TEXT.zh : TEXT.en; }
  function label(l) { return /^zh/.test(l) ? '中' : l.toUpperCase(); }
  // 工具条按钮上写的是字，不是符号，字跟着当前语言走；鼠标停上去显示名字和快捷键。
  // 带 data-icon 的（‹ › ? 和语言切换）保留原来的显示，只补提示
  function labels() {
    var zh = /^zh/.test(lang);
    [].forEach.call(document.querySelectorAll('#bar [data-zh]'), function (b) {
      var name = b.getAttribute(zh ? 'data-zh' : 'data-en'), key = b.getAttribute('data-key');
      if (!b.hasAttribute('data-icon')) b.textContent = name;
      b.title = key ? name + (zh ? '（' + key + '）' : ' (' + key + ')') : name;
      b.setAttribute('aria-label', name);
    });
  }

  // 画布 1920×1080，按窗口等比缩放居中。开着侧栏（如审稿栏）时，把它们占的地方让出来（右边或下边），页面不被盖住。
  // 每个侧栏往 D.insets 里放一个函数，返回 [右边宽, 下边高]，几个同时开时每边取最大的。按 H 隐藏辅助按钮时不让位。
  // 窗口大小量 html 的 clientWidth/clientHeight：手机上双指放大时它不变，页面不会跟着重排
  D.insets = [];
  function fit() {
    var de = document.documentElement, side = [0, 0];
    if (!document.body.classList.contains('bare')) D.insets.forEach(function (f) { var s = f(); side = [Math.max(side[0], s[0]), Math.max(side[1], s[1])]; });
    var box = D.viewport && D.viewport();
    if (!box) box = { x: 0, y: 0, w: de.clientWidth - side[0], h: de.clientHeight - side[1] };
    var k = Math.min(box.w / 1920, box.h / 1080);
    stage.style.transform = 'scale(' + k + ')';
    stage.style.left = (box.x + (box.w - 1920 * k) / 2) + 'px';
    stage.style.top = (box.y + (box.h - 1080 * k) / 2) + 'px';
    if (ov.classList.contains('open')) sizeOv();
  }

  function show(j, l) {
    if (l) lang = l;
    var list = live[lang];
    i = Math.max(0, Math.min(list.length - 1, j));
    [].forEach.call(stage.querySelectorAll('.slide.on'), function (s) { s.classList.remove('on'); });
    list[i].classList.add('on');
    $('n').textContent = (i + 1) + ' / ' + list.length;
    if (LANGS.length > 1) { var nl = document.createElement('span'); nl.className = 'nl'; nl.textContent = ' ' + label(lang); $('n').appendChild(nl); }
    document.documentElement.lang = lang;
    document.title = D.titles[lang];
    // 地址记下页号，刷新不丢页。第一种语言只写 #页号，其他语言写 #页号/语言
    try { history.replaceState(null, '', '#' + (i + 1) + (lang === LANGS[0] ? '' : '/' + lang)); } catch (e) {}
    labels();
    document.dispatchEvent(new CustomEvent('deck:show', { detail: current() }));
  }
  function current() { var el = live[lang][i]; return { index: i, lang: lang, el: el, name: el.getAttribute('data-page') }; }
  function fromHash() {
    var m = /^#(\d+)(?:\/(.+))?$/.exec(location.hash || '');
    if (!m) { show(0); return; }
    show(parseInt(m[1], 10) - 1, LANGS.indexOf(m[2]) >= 0 ? m[2] : LANGS[0]);
  }
  function switchLang() {
    if (LANGS.length < 2) return;
    show(i, LANGS[(LANGS.indexOf(lang) + 1) % LANGS.length]);
    if (ov.classList.contains('open')) openOv();
  }

  // 总览：当前语言的全部页，点哪页跳哪页
  function openOv() {
    ov.innerHTML = '';
    var hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = ui().ov;
    ov.appendChild(hint);
    live[lang].forEach(function (s, k) {
      var w = document.createElement('div'), c = s.cloneNode(true), b = document.createElement('b');
      w.className = 'thumb' + (k === i ? ' cur' : '');
      c.removeAttribute('id');
      c.classList.add('on');
      b.textContent = k + 1;
      w.appendChild(c);
      w.appendChild(b);
      w.onclick = function () { closeOv(); show(k); };
      ov.appendChild(w);
    });
    ov.classList.add('open');
    sizeOv();
    var cur = ov.querySelector('.cur');
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'center' });
  }
  // 缩略图宽度按屏宽算：宽屏照旧 384，窄屏一行至少放两张
  function sizeOv() {
    var cs = getComputedStyle(ov), gap = parseFloat(cs.columnGap) || 18;
    var w = ov.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    var cols = Math.max(2, Math.floor((w + gap) / (384 + gap))), tw = Math.min(384, Math.floor((w - (cols - 1) * gap) / cols));
    ov.style.setProperty('--tw', tw + 'px');
    ov.style.setProperty('--ts', tw / 1920);
  }
  function closeOv() { ov.classList.remove('open'); ov.innerHTML = ''; }
  function toggleOv() { if (ov.classList.contains('open')) closeOv(); else openOv(); }

  // iPhone 的浏览器不支持网页全屏（没有这个接口），点了给提示，不是没反应
  function toggleFullscreen() {
    var de = document.documentElement, req = de.requestFullscreen || de.webkitRequestFullscreen;
    var exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (!req) { toast(ui().nofs, 5000); return; }
    try {
      var r = (document.fullscreenElement || document.webkitFullscreenElement) ? exit.call(document) : req.call(de);
      if (r && r.catch) r.catch(function () { toast(ui().nofs, 5000); });
    } catch (e) { toast(ui().nofs, 5000); }
  }

  // 提示条
  var toastTimer;
  function toast(msg, ms) {
    clearTimeout(toastTimer);
    toastEl.textContent = msg;
    toastEl.classList.add('open');
    if (ms) toastTimer = setTimeout(hideToast, ms);
  }
  function hideToast() { clearTimeout(toastTimer); toastEl.classList.remove('open'); }

  // 输入页号再回车，直接跳到那一页；三秒不按回车就作废
  var buf = '', bufTimer;
  function typeDigit(d) {
    buf += d;
    toast(ui().jump.replace('{n}', buf));
    clearTimeout(bufTimer);
    bufTimer = setTimeout(clearBuf, 3000);
  }
  function clearBuf() { buf = ''; clearTimeout(bufTimer); hideToast(); }

  // 按 H 隐藏所有辅助按钮（投屏用），提示两秒
  function toggleBare() {
    var bare = document.body.classList.toggle('bare');
    fit();
    toast(bare ? ui().bare : ui().unbare, 2000);
  }

  // 快捷键说明，跟着当前语言显示
  function toggleKb() {
    if (kbp.classList.contains('open')) { kbp.classList.remove('open'); return; }
    kbp.innerHTML = '';
    var h = document.createElement('b');
    h.textContent = ui().kb;
    kbp.appendChild(h);
    ui().keys.concat((D.extraKeys || []).map(function (r) { return [r[0], /^zh/.test(lang) ? r[1] : r[2]]; })).forEach(function (r) {
      if (r[0] === 'L' && LANGS.length < 2) return;
      var p = document.createElement('p'), k = document.createElement('kbd'), s = document.createElement('span');
      k.textContent = r[0];
      s.textContent = r[1];
      p.appendChild(k);
      p.appendChild(s);
      kbp.appendChild(p);
    });
    kbp.classList.add('open');
  }

  addEventListener('resize', fit);
  addEventListener('hashchange', fromHash);
  addEventListener('keydown', function (e) {
    // 带 Cmd、Ctrl、Alt 的组合键留给浏览器；在输入框里打字时不翻页
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest('input,textarea,select,[contenteditable]')) return;
    var k = e.key;
    if (k === 'Escape') {
      e.preventDefault();
      if (buf) clearBuf();
      else if (kbp.classList.contains('open')) kbp.classList.remove('open');
      else toggleOv();
      return;
    }
    if (k === '?' || k === '？') { e.preventDefault(); toggleKb(); return; }
    if (k === 'l' || k === 'L') { switchLang(); return; }
    if (k === 'f' || k === 'F') { toggleFullscreen(); return; }
    if (k === 'o' || k === 'O') { toggleOv(); return; }
    if (ov.classList.contains('open')) return;
    if (/^[0-9]$/.test(k)) { typeDigit(k); return; }
    if (k === 'Enter' && buf) { e.preventDefault(); var n = parseInt(buf, 10); clearBuf(); show(n - 1); return; }
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || k === 'Enter' || (k === ' ' && !e.shiftKey)) { e.preventDefault(); show(i + 1); }
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || k === 'Backspace' || (k === ' ' && e.shiftKey)) { e.preventDefault(); show(i - 1); }
    else if (k === 'Home') show(0);
    else if (k === 'End') show(live[lang].length - 1);
    else if (k === 'h' || k === 'H') toggleBare();
    /*<dev>*/else if (k === 'g' || k === 'G') document.body.classList.toggle('guides');/*</dev>*/
  });

  // 触屏：左右滑动翻页；点页面左边三分之一回上一页，右边三分之一到下一页，点中间不翻。
  // 这些时候不翻：在工具条、审稿栏、总览上操作，双指放大着，选着字，审稿栏在点选元素，点的是链接或输入框
  var tx = null, ty = 0, tt = 0;
  function selecting() { var s = getSelection(); return !!(s && String(s).trim()); }
  addEventListener('touchstart', function (e) {
    var vv = window.visualViewport;
    if (e.touches.length !== 1 || ov.classList.contains('open') || (vv && vv.scale > 1.05) || selecting() ||
      (e.target.closest && e.target.closest('#bar,#kbp,#rv,#rv-pop,#toast'))) { tx = null; return; }
    tx = e.touches[0].clientX;
    ty = e.touches[0].clientY;
    tt = Date.now();
  }, { passive: true });
  addEventListener('touchend', function (e) {
    if (tx === null) return;
    var t = e.changedTouches[0], dx = t.clientX - tx, dy = t.clientY - ty, dt = Date.now() - tt;
    tx = null;
    if (selecting() || document.body.classList.contains('rv-pick')) return;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && dt < 800) { show(i + (dx < 0 ? 1 : -1)); return; }
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10 || dt > 500 || (e.target.closest && e.target.closest('a,button,input,textarea,select,[contenteditable]'))) return;
    var r = stage.getBoundingClientRect();
    if (t.clientX < r.left + r.width / 3) show(i - 1);
    else if (t.clientX > r.right - r.width / 3) show(i + 1);
  }, { passive: true });

  $('prev').onclick = function () { show(i - 1); };
  $('next').onclick = function () { show(i + 1); };
  $('ovb').onclick = toggleOv;
  $('fs').onclick = toggleFullscreen;
  $('kb').onclick = function (e) { e.stopPropagation(); toggleKb(); };
  document.addEventListener('click', function (e) { if (!kbp.contains(e.target)) kbp.classList.remove('open'); });
  if (LANGS.length > 1) { $('lang').textContent = LANGS.map(label).join(' / '); $('lang').onclick = switchLang; }
  else $('lang').style.display = 'none';

  D.setFilter = function (fn) {
    var at = pages[lang].indexOf(live[lang][i]);
    keep = fn;
    relist();
    var j = 0;
    live[lang].forEach(function (s, k) { if (pages[lang].indexOf(s) <= at) j = k; });
    show(j);
    if (ov.classList.contains('open')) openOv();
  };
  D.list = function (l) { return live[l || lang]; };
  D.all = function (l) { return pages[l || lang]; };
  D.reread = function (name) {
    var was = live[lang][i], want = name || (was && was.getAttribute('data-page'));
    collect();
    relist();
    var j = -1;
    live[lang].forEach(function (s, k) { if (s.getAttribute('data-page') === want) j = k; });
    show(j < 0 ? Math.min(i, live[lang].length - 1) : j);
    if (ov.classList.contains('open')) openOv();
  };
  D.fromHash = fromHash;
  // 给审稿栏用的接口
  D.current = current;
  D.show = show;
  D.toast = toast;
  D.fit = fit;
  D.labels = labels;

  fit();
  fromHash();
  // 触屏第一次打开，提示怎么翻页（手机上没有翻页按钮）
  try {
    if (matchMedia('(hover:none)').matches && !sessionStorage.getItem('deck-touch-hint')) {
      sessionStorage.setItem('deck-touch-hint', '1');
      toast(ui().touch, 3000);
    }
  } catch (e) {}
})();
