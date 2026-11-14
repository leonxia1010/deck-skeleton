/* deck-skeleton 母版视图。只在工作版里有，交付版（--final）不带。稿子里不要改这个文件。
   母版是稿子目录里的 master.html：里面带 data-m 的东西（logo、每页都有的一行字）拼装时放进每一页。
   按 M（或工具条上的「母版」）进母版视图：拖元素改位置，拖右下角的圆点改大小，方向键微调（加 Shift 一次 10），双击恢复原值。
   拖的时候会贴到出血线和页面中线上。用 skeleton/serve.py 打开时改动存进 deck.json 的 master 并重拼；直接双击打开只是预览。 */
(function () {
  'use strict';
  var D = window.DECK, stage = document.getElementById('stage'), root = document.documentElement;
  var views = {};
  [].forEach.call(stage.querySelectorAll('.slide.master-view'), function (v) { views[v.getAttribute('data-lang')] = v; });
  var has = Object.keys(views).length > 0;
  var on = false, view = null, sel = null, hadGuides = false, live = {}, saveTimer;
  var box = document.createElement('div'), label = document.createElement('span'), grip = document.createElement('i');
  var badge = document.createElement('div'), css = document.createElement('style');
  box.id = 'm-sel';
  box.appendChild(label);
  box.appendChild(grip);
  badge.id = 'm-badge';
  badge.textContent = '母版｜拖元素改位置，拖圆点改大小，方向键微调，双击恢复原值｜M 退出';
  document.body.appendChild(badge);
  document.head.appendChild(css);

  function nameOf(el) { return el.getAttribute('data-m'); }
  function rect(el) { return { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }; }
  // 和 build.py 的 master_css 写出来的规则一样
  function rule(n, b) {
    return '.slide [data-m="' + n + '"]{left:' + b.x + 'px;top:' + b.y + 'px;right:auto;bottom:auto;width:' + b.w + 'px;height:' + (b.h == null ? 'auto' : b.h + 'px') + '}';
  }
  function frame() {
    if (!sel) { box.classList.remove('open'); return; }
    var b = rect(sel);
    box.style.left = b.x + 'px';
    box.style.top = b.y + 'px';
    box.style.width = b.w + 'px';
    box.style.height = b.h + 'px';
    label.textContent = nameOf(sel) + '　左 ' + b.x + '　上 ' + b.y + '　宽 ' + b.w + '　高 ' + b.h;
    box.classList.toggle('m-right', b.x + b.w / 2 > 960);
    box.classList.toggle('m-low', b.y < 70);
    box.classList.add('open');
  }
  // 当场生效：一条样式规则管住每一页上的这个元素。图片只存宽，高跟着比例走
  function apply(el, b) {
    var out = { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w) };
    if (el.tagName !== 'IMG') out.h = Math.round(b.h);
    live[nameOf(el)] = out;
    css.textContent = Object.keys(live).map(function (n) { return rule(n, live[n]); }).join('\n');
    frame();
  }
  function select(el) {
    sel = el;
    if (el && box.parentNode !== view) view.appendChild(box);
    frame();
  }

  function put(n, b) {
    fetch('api/master', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: n, box: b }) })
      .then(function (r) { return r.text().then(function (t) { if (!r.ok) throw new Error(t); return t; }); })
      .then(function (t) {
        if (b === null) { location.reload(); return; }
        D.knownMtime = t;
        D.toast(n + ' 的位置已存进稿子', 1500);
      })
      .catch(function (e) {
        D.toast(e instanceof TypeError ? '只是预览，存不下来：用 skeleton/serve.py 打开才能存' : '没存上：' + e.message, 4000);
      });
  }

  // 贴线：元素的边或中线离某条线 6 像素以内就贴上去
  function cssVar(n) { return parseFloat(getComputedStyle(root).getPropertyValue('--' + n)); }
  function xLines() { var b = cssVar('bleed-x'); return [b, 960, 1920 - b]; }
  function yLines() { return [cssVar('title-top'), cssVar('body-top'), cssVar('body-bottom'), cssVar('foot-top'), cssVar('foot-bottom'), 540]; }
  function snap(start, size, lines) {
    var best = null;
    lines.forEach(function (line) {
      (size ? [0, size / 2, size] : [0]).forEach(function (off) {
        var d = line - (start + off);
        if (Math.abs(d) <= 6 && (best === null || Math.abs(d) < Math.abs(best))) best = d;
      });
    });
    return best === null ? start : start + best;
  }

  function drag(e, mode) {
    e.preventDefault();
    var el = sel, s = rect(el), sx = e.clientX, sy = e.clientY, k = stage.getBoundingClientRect().width / 1920, moved = false;
    function move(ev) {
      var dx = (ev.clientX - sx) / k, dy = (ev.clientY - sy) / k;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 2) return;
      moved = true;
      var b = { x: s.x, y: s.y, w: s.w, h: s.h };
      if (mode === 'move') {
        b.x = snap(s.x + dx, s.w, xLines());
        b.y = snap(s.y + dy, s.h, yLines());
      } else {
        b.w = Math.max(10, snap(s.x + s.w + dx, 0, xLines()) - s.x);
        b.h = el.tagName === 'IMG' ? b.w * s.h / s.w : Math.max(10, snap(s.y + s.h + dy, 0, yLines()) - s.y);
      }
      apply(el, b);
    }
    function up() {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      if (moved) put(nameOf(el), live[nameOf(el)]);
    }
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }

  stage.addEventListener('pointerdown', function (e) {
    if (!on) return;
    if (e.target === grip) { drag(e, 'size'); return; }
    var el = e.target.closest && e.target.closest('[data-m]');
    if (el && view.contains(el)) { select(el); drag(e, 'move'); }
    else if (view.contains(e.target)) select(null);
  });
  stage.addEventListener('dragstart', function (e) { if (on) e.preventDefault(); });  // 不让浏览器把图片当文件拖走
  stage.addEventListener('dblclick', function (e) {
    var el = on && e.target.closest && e.target.closest('[data-m]');
    if (el && view.contains(el)) put(nameOf(el), null);
  });

  function enter() {
    var c = D.current();
    view = views[c.lang];
    hadGuides = document.body.classList.contains('guides');
    [].forEach.call(stage.querySelectorAll('.slide.on'), function (s) { s.classList.remove('on'); });
    view.classList.add('on');
    on = true;
    document.body.classList.add('m-mode');
    document.body.classList.add('guides');
    try { sessionStorage.setItem('deck-master', '1'); } catch (e) {}
  }
  function leave() {
    on = false;
    select(null);
    document.body.classList.remove('m-mode');
    if (!hadGuides) document.body.classList.remove('guides');
    try { sessionStorage.setItem('deck-master', ''); } catch (e) {}
  }
  function exit() { view.classList.remove('on'); leave(); D.show(D.current().index); }
  function toggle() {
    if (!has) { D.toast('这份稿子还没有母版：让 AI 在稿子目录里建一个 master.html', 3500); return; }
    if (on) exit(); else enter();
  }
  // 在母版视图里翻了页，就算退出
  document.addEventListener('deck:show', function () { if (on) { view.classList.remove('on'); leave(); } });

  addEventListener('keydown', function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest('input,textarea,select,[contenteditable]')) return;
    function stop() { e.preventDefault(); e.stopImmediatePropagation(); }
    if (e.key === 'm' || e.key === 'M') { toggle(); stop(); return; }
    if (!on) return;
    if (e.key === 'Escape') { if (sel) select(null); else exit(); stop(); return; }
    var d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (d && sel) {
      var step = e.shiftKey ? 10 : 1, b = rect(sel), el = sel;
      b.x += d[0] * step;
      b.y += d[1] * step;
      apply(el, b);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(function () { put(nameOf(el), live[nameOf(el)]); }, 500);
      stop();
    }
  }, true);

  var btn = document.createElement('button');
  btn.id = 'mb';
  btn.setAttribute('data-zh', '母版');
  btn.setAttribute('data-en', 'Master');
  btn.setAttribute('data-key', 'M');
  btn.onclick = toggle;
  document.getElementById('bar').appendChild(btn);
  D.labels();
  (D.extraKeys = D.extraKeys || []).push(['M', '母版：拖每页都有的东西的位置和大小', 'Master: move and resize shared elements']);

  try { if (has && sessionStorage.getItem('deck-master')) enter(); } catch (e) {}
})();
