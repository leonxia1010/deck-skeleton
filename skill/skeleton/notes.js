/* deck-skeleton 讲者备注。工作版和讲者版（--presenter）里有，交付版（--final）不带。稿子里不要改这个文件。
   备注写在页面每个 <section> 里的 <aside class="notes">，拼装时从页面上摘下来，放进 DECK.notes：{页面名字: {语言: html}}。
   N：开关备注框，跟着翻页和语言换。P：开讲者视图，第二个窗口里是这页的备注、下一页和计时，两个窗口一起翻页。
   两个窗口用 postMessage 对话：双击打开的本地网页（file://）也能用，不靠同源。 */
(function () {
  'use strict';
  var D = window.DECK, NOTES = D.notes || {};
  var bar = document.getElementById('bar');
  // 直接双击打开的本地网页共用同一个浏览器存储，键里带上文件路径，两份稿子互不影响
  var KEY = 'deck-notes:' + location.pathname;
  // 讲者视图窗口的名字。窗口名字刷新后还在，所以讲者视图刷新后还是讲者视图
  var PV = 'deck-pv:' + D.id;
  var presenter = window.name === PV;

  function zh() { return /^zh/.test(document.documentElement.lang); }
  function t(a, b) { return zh() ? a : b; }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function noteOf(name, lang) { var n = NOTES[name]; return (n && n[lang]) || ''; }
  // 放备注的地方：有备注就放备注，没有就写一句没写
  function fill(box, c) {
    var n = noteOf(c.name, c.lang);
    if (D.noteFilter) n = D.noteFilter(n);  // 工作版里切换版本时，只留这一版的讲稿
    box.innerHTML = n;
    if (!n) box.appendChild(el('p', 'nt-empty', t('这一页没写讲稿', 'No notes for this slide')));
    box.scrollTop = 0;
  }
  // 手机这么小的屏上，备注框和审稿栏占同一块地方，开一个就关另一个
  function small() { return matchMedia('(max-width:640px),(max-height:500px)').matches; }

  /* ---------- 两个窗口一起翻页 ---------- */
  // peer 是另一个窗口：主窗口这边是讲者视图，讲者视图这边是打开它的主窗口
  var peer = presenter ? window.opener : null, remote = '';
  function here() { var c = D.current(); return c.index + '/' + c.lang; }
  function send(type) {
    if (!peer || peer.closed) return;
    var c = D.current();
    try { peer.postMessage({ kind: 'deck-pv', deck: D.id, type: type, index: c.index, lang: c.lang, ver: D.version ? D.version() : null }, '*'); } catch (e) {}
  }
  addEventListener('message', function (e) {
    var m = e.data;
    if (!m || m.kind !== 'deck-pv' || m.deck !== D.id) return;
    var fresh = peer !== e.source;
    peer = e.source;
    if (m.type === 'hello' || (m.type === 'ping' && fresh)) { send('go'); return; }  // 讲者视图刚打开，或主窗口刷新过：把自己这页告诉对方
    if (m.type !== 'go') return;
    if (m.ver && D.setVersion) D.setVersion(m.ver);  // 两个窗口看同一种版本
    remote = m.index + '/' + m.lang;
    if (here() !== remote) D.show(m.index, m.lang);
  });
  // 自己翻了页（不是对方叫翻的），告诉对方
  document.addEventListener('deck:show', function () {
    if (here() !== remote) { remote = here(); send('go'); }
  });
  document.addEventListener('deck:version', function () { remote = here(); send('go'); });

  if (presenter) { presenterView(); return; }

  /* ---------- 备注框 ---------- */
  var panel = el('div'), head = el('div', 'nt-head'), title = el('b'), pvb = el('button', 'nt-btn'), close = el('button', 'nt-x', '×'), body = el('div', 'nt-body');
  panel.id = 'nt';
  head.appendChild(title);
  head.appendChild(pvb);
  head.appendChild(close);
  panel.appendChild(head);
  panel.appendChild(body);
  document.body.appendChild(panel);
  // 在备注框里点、滑（滚动讲稿）不翻页：触摸不往上传，放映脚本收不到
  panel.addEventListener('touchstart', function (e) { e.stopPropagation(); }, { passive: true });
  var isOpen = false;

  function render() {
    var c = D.current();
    title.textContent = t('讲稿', 'Notes') + '　' + (c.index + 1) + ' / ' + D.list().length;
    pvb.textContent = t('讲者视图', 'Presenter view');
    pvb.title = t('开第二个窗口：这页的讲稿、下一页、计时（P）', 'Open a second window with notes, next slide and timer (P)');
    close.title = t('收起讲稿（N）', 'Close notes (N)');
    fill(body, c);
  }
  function setOpen(on, keep) {  // keep：不记进浏览器。编辑视图的讲稿栏用，不改放映视图下次打开时备注框开不开
    isOpen = on;
    panel.classList.toggle('open', on);
    document.body.classList.toggle('nt-open', on);
    if (!keep) try { localStorage.setItem(KEY, on ? '1' : ''); } catch (e) {}
    if (on) { render(); document.dispatchEvent(new CustomEvent('deck:panel', { detail: 'nt' })); }
    D.fit();  // 页面缩到备注框上面（或旁边），不被盖住
  }
  // 工作版里切到不带讲稿的版本时，备注框和按钮都收起来（versions.css），按键给一句提示
  function off() {
    if (!document.body.classList.contains('v-nonotes')) return false;
    D.toast(t('这个版本不带讲稿', 'This version has no speaker notes'), 2000);
    return true;
  }
  function toggle() { if (!off()) setOpen(!isOpen); }
  D.setNotes = function (on) { if (on && off()) return; if (on !== isOpen) setOpen(on, true); };  // 给壳用
  document.addEventListener('deck:panel', function (e) { if (e.detail !== 'nt' && isOpen && small()) setOpen(false); });
  document.addEventListener('deck:show', function () { if (isOpen) render(); });
  close.onclick = toggle;
  pvb.onclick = openPresenter;

  // 备注框占了哪边、占多少，放映脚本按这个让位：[右边宽, 下边高]。
  // 宽屏在下边，手机竖屏在下半屏，手机横屏在右边；在下边时连工具条一起让开（工具条在备注框上沿）
  D.insets.push(function () {
    if (!isOpen) return [0, 0];
    var r = panel.getBoundingClientRect();
    if (!r.width) return [0, 0];
    if (r.left > 1) return [r.width, 0];
    var b = bar.getBoundingClientRect(), H = document.documentElement.clientHeight;
    return [0, H - Math.min(r.top, b.height ? b.top - 8 : r.top)];
  });

  /* ---------- 开讲者视图 ---------- */
  // 要在按键或点按钮的那一下里开，不然浏览器当成弹窗拦掉
  function openPresenter() {
    if (off()) return;
    var w = window.open(location.href, PV, 'popup,width=1280,height=800');
    if (!w) { D.toast(t('浏览器拦下了新窗口。允许这个网页弹出窗口，再按 P', 'The browser blocked the new window. Allow pop-ups for this page, then press P again'), 5000); return; }
    peer = w;
    try { w.focus(); } catch (e) {}
  }

  addEventListener('keydown', function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest('input,textarea,select,[contenteditable]')) return;
    if (e.key === 'n' || e.key === 'N') { e.preventDefault(); toggle(); }
    else if (e.key === 'p' || e.key === 'P') { e.preventDefault(); openPresenter(); }
  });

  var btn = el('button');
  btn.id = 'ntb';
  btn.setAttribute('data-zh', '讲稿');
  btn.setAttribute('data-en', 'Notes');
  btn.setAttribute('data-key', 'N');
  btn.onclick = toggle;
  bar.insertBefore(btn, document.getElementById('kb'));
  D.labels();
  (D.extraKeys = D.extraKeys || []).push(['N', '讲稿：这一页怎么讲', 'Speaker notes for this slide'], ['P', '讲者视图：第二个窗口看讲稿、下一页、计时', 'Presenter view: notes, next slide and timer in a second window']);

  // 默认关着，上次开着就还开着
  try { if (localStorage.getItem(KEY) === '1') setOpen(true); } catch (e) {}

  /* ---------- 讲者视图（第二个窗口） ---------- */
  // 这个窗口也是一整份稿子，自己能翻页。左边是当前页，右边是下一页和讲稿，下边是页码和计时
  function presenterView() {
    document.body.classList.add('pv');
    var root = el('div'), side = el('div', 'pv-side'), foot = el('div', 'pv-foot');
    var nextLabel = el('p', 'pv-label'), next = el('div', 'pv-next'), notesLabel = el('p', 'pv-label'), notes = el('div', 'pv-notes');
    var prev = el('button', '', '‹'), num = el('span', 'pv-n'), fwd = el('button', '', '›');
    var time = el('span', 'pv-time'), pause = el('button'), reset = el('button'), clock = el('span', 'pv-clock');
    root.id = 'pv';
    [nextLabel, next, notesLabel, notes].forEach(function (n) { side.appendChild(n); });
    [prev, num, fwd, time, pause, reset, clock].forEach(function (n) { foot.appendChild(n); });
    root.appendChild(side);
    root.appendChild(foot);
    document.body.appendChild(root);

    // 计时存在这个窗口的 sessionStorage 里，讲者视图刷新后接着计
    var TK = 'deck-pv-timer:' + D.id, clockState;
    try { clockState = JSON.parse(sessionStorage.getItem(TK)); } catch (e) {}
    if (!clockState) clockState = { acc: 0, start: Date.now(), running: true };
    function saveClock() { try { sessionStorage.setItem(TK, JSON.stringify(clockState)); } catch (e) {} }
    saveClock();
    function elapsed() { return clockState.acc + (clockState.running ? Date.now() - clockState.start : 0); }
    function two(n) { return (n < 10 ? '0' : '') + n; }
    function tick() {
      var s = Math.floor(elapsed() / 1000), h = Math.floor(s / 3600), d = new Date();
      time.textContent = (h ? h + ':' : '') + two(Math.floor(s / 60) % 60) + ':' + two(s % 60);
      clock.textContent = two(d.getHours()) + ':' + two(d.getMinutes());
      root.classList.toggle('pv-paused', !clockState.running);
    }
    pause.onclick = function () {
      if (clockState.running) clockState.acc = elapsed();
      else clockState.start = Date.now();
      clockState.running = !clockState.running;
      saveClock();
      render();
    };
    reset.onclick = function () { clockState.acc = 0; clockState.start = Date.now(); saveClock(); tick(); };
    prev.onclick = function () { D.show(D.current().index - 1); };
    fwd.onclick = next.onclick = function () { D.show(D.current().index + 1); };

    function render() {
      var c = D.current(), list = D.list(c.lang), n = list[c.index + 1];
      document.title = t('讲者视图', 'Presenter view') + '｜' + D.titles[c.lang];
      nextLabel.textContent = t('下一页', 'Next slide');
      notesLabel.textContent = t('讲稿', 'Notes');
      num.textContent = (c.index + 1) + ' / ' + list.length;
      prev.title = t('上一页', 'Previous slide');
      fwd.title = t('下一页', 'Next slide');
      pause.textContent = clockState.running ? t('暂停', 'Pause') : t('继续', 'Resume');
      reset.textContent = t('重新计时', 'Reset timer');
      fill(notes, c);
      // 下一页的缩略图：把那一页复制一份，按右栏宽度缩小
      var w = next.clientWidth || side.clientWidth;
      next.style.height = Math.round(w * 9 / 16) + 'px';
      next.innerHTML = '';
      if (n) {
        var copy = n.cloneNode(true);
        copy.removeAttribute('id');
        copy.classList.add('on');
        copy.style.transform = 'scale(' + w / 1920 + ')';
        next.appendChild(copy);
      } else next.appendChild(el('p', 'pv-end', t('这是最后一页', 'This is the last slide')));
      tick();
    }

    // 右栏和下栏占的地方让给它们，当前页缩在左上那块
    D.insets.push(function () { return [side.getBoundingClientRect().width, foot.getBoundingClientRect().height]; });
    // 这个窗口里不开备注框、讲者视图，也不进 H 的隐藏模式（隐藏模式不让位，会把当前页盖到右栏上）
    addEventListener('keydown', function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[nNpPhH]$/.test(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    document.addEventListener('deck:show', render);
    addEventListener('resize', render);
    setInterval(tick, 500);
    D.fit();
    render();
    // 告诉主窗口讲者视图开好了，要它当前那页。之后每两秒打一声招呼：主窗口刷新过的话，靠这个重新连上
    send('hello');
    setInterval(function () { send('ping'); }, 2000);
  }
})();
