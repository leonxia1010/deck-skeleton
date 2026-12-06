(function () {
  'use strict';
  var HOLDS = 'img,svg,canvas,video,table,[data-chart]';
  function named(el) {
    var s = el.tagName.toLowerCase() + (el.classList.length ? '.' + [].join.call(el.classList, '.') : ''), t = (el.textContent || '').replace(/\s+/g, ' ').trim();
    return '<' + s + '>' + (t ? '「' + (t.length > 16 ? t.slice(0, 16) + '…' : t) + '」' : '');
  }
  function fixed(el) { return getComputedStyle(el).position === 'absolute'; }
  function seen(el) {
    var r = el.getBoundingClientRect(), c = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && c.visibility !== 'hidden';
  }
  function worded(el) { return !!el.textContent.trim() || el.matches('table,[data-chart]') || !!el.querySelector('table,[data-chart]'); }
  function filled(el) { return worded(el) || el.matches(HOLDS) || !!el.querySelector(HOLDS); }
  function tallest(el) {
    return [el].concat([].slice.call(el.querySelectorAll('*'))).reduce(function (m, n) { return Math.max(m, parseFloat(getComputedStyle(n).fontSize) || 0); }, 0);
  }
  function spill(el) {
    var slack = Math.max(2, tallest(el) / 2), down = el.scrollHeight - el.clientHeight, across = el.scrollWidth - el.clientWidth;
    return { down: down > slack ? down : 0, across: across > slack ? across : 0 };
  }
  function reach(el) {
    var a = el.getBoundingClientRect(), more = spill(el);
    return { left: a.left, top: a.top, right: a.right + more.across, bottom: a.bottom + more.down };
  }
  function cross(a, b) { return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2; }
  function kids(el) { return [].filter.call(el.children, function (c) { return seen(c) && !c.matches('[data-m],.pgno,.notes,script,style'); }); }
  function spills(c, out) { var more = spill(c); if (more.down || more.across) out.push(named(c) + ' 里面的东西比框大，露到框外面了'); }
  function overlaps(boxes, out) {
    var texts = boxes.filter(worded).map(function (c) { return [c, reach(c)]; });
    texts.forEach(function (a, i) {
      texts.slice(i + 1).forEach(function (b) { if (cross(a[1], b[1])) out.push(named(a[0]) + ' 和 ' + named(b[0]) + ' 叠在一起了'); });
    });
  }
  function inside(box, out) {
    if (box.matches(HOLDS)) return;
    var mine = kids(box).filter(fixed);
    mine.forEach(function (c) { spills(c, out); inside(c, out); });
    overlaps(mine, out);
  }
  function look(slide) {
    var out = [], body = slide.querySelector(':scope > .body'), page = slide.getBoundingClientRect(), boxes = [];
    kids(slide).forEach(function (c) { if (c !== body && fixed(c)) boxes.push(c); });
    if (body) {
      var room = body.getBoundingClientRect();
      kids(body).forEach(function (c) {
        if (!fixed(c)) { if (filled(c)) out.push(named(c) + ' 没写位置，跟着内容区排。在页面上拖它，动的是整个内容区'); return; }
        boxes.push(c);
        var r = reach(c);
        if (r.bottom > room.bottom + 2) out.push(named(c) + ' 超出内容区下沿 ' + Math.round(r.bottom - room.bottom) + ' 像素');
        if (r.right > room.right + 2 || r.left < room.left - 2) out.push(named(c) + ' 超出左右出血线');
      });
    }
    boxes.forEach(function (c) {
      var r = reach(c);
      if (r.left >= page.right || r.right <= page.left || r.top >= page.bottom || r.bottom <= page.top) out.push(named(c) + ' 整个在页面外面');
      spills(c, out);
    });
    overlaps(boxes, out);
    boxes.forEach(function (c) { inside(c, out); });
    return out;
  }
  window.__deckLayout = async function (lang) {
    var faces = [];
    document.fonts.forEach(function (f) { faces.push(f.load().catch(function () {})); });
    await Promise.all(faces);
    await document.fonts.ready;
    await Promise.all([].map.call(document.images, function (im) { return im.complete ? null : new Promise(function (ok) { im.onload = im.onerror = ok; }); }));
    var stage = document.getElementById('stage'), css = document.createElement('style');
    stage.style.transform = 'none'; stage.style.left = '0px'; stage.style.top = '0px';
    css.textContent = '*,*::before,*::after{animation:none!important;transition:none!important}';
    document.head.appendChild(css);
    var slides = [].slice.call(stage.querySelectorAll('.slide:not(.old):not(.master-view)[lang="' + lang + '"]'));
    slides.forEach(function (s) { s.classList.remove('on'); });
    return slides.map(function (s, k) {
      s.classList.add('on');
      var found = look(s);
      s.classList.remove('on');
      return { page: s.getAttribute('data-page') || String(k + 1), found: found };
    });
  };
})();
