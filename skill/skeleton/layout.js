(function () {
  "use strict";
  var HOLDS = "img,svg,canvas,video,table,[data-chart]",
    MIN_PX = 16;
  var PGNO = /^(?:p\.?\s*|第\s*)?0*(\d{1,3})(?:\s*页)?(?:\s*[\/／]\s*0*(\d{1,3}))?$/i;
  var ANCHOR = window.DECK && window.DECK.anchor;
  function named(el) {
    var block = ANCHOR && el.closest("[" + ANCHOR + "]");
    if (block) el = block;
    var s =
        el.tagName.toLowerCase() +
        (el.classList.length ? "." + [].join.call(el.classList, ".") : ""),
      t = (el.textContent || "").replace(/\s+/g, " ").trim();
    return (
      (block ? "块 " + block.getAttribute(ANCHOR) : "<" + s + ">") +
      (t ? "「" + (t.length > 16 ? t.slice(0, 16) + "…" : t) + "」" : "")
    );
  }
  function fixed(el) {
    return getComputedStyle(el).position === "absolute";
  }
  function seen(el) {
    var r = el.getBoundingClientRect(),
      c = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && c.visibility !== "hidden";
  }
  function worded(el) {
    return (
      !!el.textContent.trim() ||
      el.matches("table,[data-chart]") ||
      !!el.querySelector("table,[data-chart]")
    );
  }
  function filled(el) {
    return worded(el) || el.matches(HOLDS) || !!el.querySelector(HOLDS);
  }
  function tallest(el) {
    return [el].concat([].slice.call(el.querySelectorAll("*"))).reduce(function (m, n) {
      return Math.max(m, parseFloat(getComputedStyle(n).fontSize) || 0);
    }, 0);
  }
  function spill(el) {
    var slack = Math.max(2, tallest(el) / 2),
      down = el.scrollHeight - el.clientHeight,
      across = el.scrollWidth - el.clientWidth;
    return { down: down > slack ? down : 0, across: across > slack ? across : 0 };
  }
  function reach(el) {
    var a = el.getBoundingClientRect(),
      more = spill(el);
    return { left: a.left, top: a.top, right: a.right + more.across, bottom: a.bottom + more.down };
  }
  function cross(a, b) {
    return (
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2
    );
  }
  function kids(el) {
    return [].filter.call(el.children, function (c) {
      return seen(c) && !c.matches("[data-m],.pgno,.notes,script,style");
    });
  }

  function owner(node) {
    for (var el = node.parentElement; el; el = el.parentElement)
      if (
        el instanceof SVGElement
          ? el.tagName === "text"
          : getComputedStyle(el).display.indexOf("inline") !== 0 &&
            getComputedStyle(el).display !== "contents"
      )
        return el;
    return node.parentElement;
  }
  function px(el) {
    var size = parseFloat(getComputedStyle(el).fontSize) || 0,
      ctm = el instanceof SVGGraphicsElement && el.getScreenCTM();
    return ctm ? size * Math.hypot(ctm.a, ctm.b) : size;
  }
  function words(slide) {
    var out = [],
      walker = document.createTreeWalker(slide, NodeFilter.SHOW_TEXT),
      range = document.createRange(),
      node;
    while ((node = walker.nextNode())) {
      var host = node.parentElement;
      if (
        !node.data.trim() ||
        !host ||
        host.closest(".notes,script,style") ||
        !host.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      )
        continue;
      range.selectNodeContents(node);
      var em = px(host),
        rects = [].filter
          .call(range.getClientRects(), function (r) {
            return r.width > 0.5 && r.height > 0.5;
          })
          .map(function (r) {
            var cut = Math.max(0, (r.height - em) / 2);
            return {
              left: r.left,
              right: r.right,
              top: r.top + cut,
              bottom: r.bottom - cut,
              height: r.height - cut * 2,
            };
          });
      if (rects.length) out.push({ el: host, owner: owner(node), rects: rects });
    }
    return out;
  }
  function pressed(a, b) {
    var w = Math.min(a.right, b.right) - Math.max(a.left, b.left),
      h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return w > 2 && h > Math.min(a.height, b.height) / 4;
  }
  function collisions(ws) {
    var by = new Map();
    ws.forEach(function (w) {
      if (!by.has(w.owner)) by.set(w.owner, []);
      [].push.apply(by.get(w.owner), w.rects);
    });
    var owners = Array.from(by.keys()),
      pairs = [];
    owners.forEach(function (a, i) {
      owners.slice(i + 1).forEach(function (b) {
        if (
          by.get(a).some(function (ra) {
            return by.get(b).some(function (rb) {
              return pressed(ra, rb);
            });
          })
        )
          pairs.push({ a: a, b: b, told: false });
      });
    });
    return pairs;
  }

  function spills(c, out) {
    var more = spill(c);
    if (more.down || more.across)
      out.push({ kind: "cut", text: named(c) + " 里面的东西比框大，露到框外面了" });
  }
  function overlaps(boxes, out, pairs) {
    var texts = boxes.filter(worded).map(function (c) {
      return [c, reach(c)];
    });
    texts.forEach(function (a, i) {
      texts.slice(i + 1).forEach(function (b) {
        if (!cross(a[1], b[1])) return;
        var mine = pairs.filter(function (p) {
          return (
            (a[0].contains(p.a) && b[0].contains(p.b)) || (a[0].contains(p.b) && b[0].contains(p.a))
          );
        });
        mine.forEach(function (p) {
          p.told = true;
        });
        out.push({
          kind: mine.length ? "overlap" : "layout",
          text: named(a[0]) + " 和 " + named(b[0]) + " 叠在一起了",
        });
      });
    });
  }
  function inside(box, out, pairs) {
    if (box.matches(HOLDS)) return;
    var mine = kids(box).filter(fixed);
    mine.forEach(function (c) {
      spills(c, out);
      inside(c, out, pairs);
    });
    overlaps(mine, out, pairs);
  }
  function look(slide, number, total) {
    var out = [],
      body = slide.querySelector(":scope > .body"),
      page = slide.getBoundingClientRect(),
      boxes = [],
      ws = words(slide),
      pairs = collisions(ws);
    kids(slide).forEach(function (c) {
      if (c !== body && fixed(c)) boxes.push(c);
    });
    if (body) {
      var room = body.getBoundingClientRect();
      kids(body).forEach(function (c) {
        if (!fixed(c)) {
          if (filled(c))
            out.push({
              kind: "layout",
              text: named(c) + " 没写位置，跟着内容区排。在页面上拖它，动的是整个内容区",
            });
          return;
        }
        boxes.push(c);
        var r = reach(c);
        if (r.bottom > room.bottom + 2)
          out.push({
            kind: "layout",
            text: named(c) + " 超出内容区下沿 " + Math.round(r.bottom - room.bottom) + " 像素",
          });
        if (r.right > room.right + 2 || r.left < room.left - 2)
          out.push({ kind: "layout", text: named(c) + " 超出左右出血线" });
      });
    }
    var gone = [];
    boxes.forEach(function (c) {
      var r = reach(c);
      if (
        r.left >= page.right ||
        r.right <= page.left ||
        r.top >= page.bottom ||
        r.bottom <= page.top
      ) {
        gone.push(c);
        out.push({ kind: "canvas", text: named(c) + " 整个在页面外面" });
      }
      spills(c, out);
    });
    overlaps(boxes, out, pairs);
    boxes.forEach(function (c) {
      inside(c, out, pairs);
    });
    pairs.forEach(function (p) {
      if (!p.told)
        out.push({ kind: "overlap", text: named(p.a) + " 的字压着 " + named(p.b) + " 的字" });
    });
    var outside = [],
      small = [],
      numbers = [],
      foot = parseFloat(getComputedStyle(slide).getPropertyValue("--foot-top")) || page.height;
    ws.forEach(function (w) {
      if (
        gone.some(function (g) {
          return g.contains(w.el);
        })
      )
        return;
      var beyond = w.rects.some(function (r) {
        return (
          r.left < page.left - 2 ||
          r.top < page.top - 2 ||
          r.right > page.right + 2 ||
          r.bottom > page.bottom + 2
        );
      });
      if (beyond && outside.indexOf(w.owner) < 0) outside.push(w.owner);
      if (px(w.el) < MIN_PX - 0.01 && small.indexOf(w.el) < 0) small.push(w.el);
      if (
        numbers.indexOf(w.owner) < 0 &&
        w.owner.getBoundingClientRect().top - page.top >= foot - 2 &&
        PGNO.test(w.owner.textContent.replace(/\s+/g, ""))
      )
        numbers.push(w.owner);
    });
    outside.forEach(function (el) {
      out.push({ kind: "canvas", text: named(el) + " 的字有一部分在画布外面" });
    });
    small.forEach(function (el) {
      var p = Math.round(px(el) * 10) / 10;
      out.push({
        kind: "small",
        text:
          named(el) +
          " 字号 " +
          p +
          "px（" +
          p / 2 +
          " 磅），小于 " +
          MIN_PX +
          "px（" +
          MIN_PX / 2 +
          " 磅）",
      });
    });
    numbers.forEach(function (el) {
      var m = PGNO.exec(el.textContent.replace(/\s+/g, ""));
      if (+m[1] !== number)
        out.push({
          kind: "number",
          text: named(el) + " 页码印的是 " + m[1] + "，这是第 " + number + " 页",
        });
      if (m[2] && +m[2] !== total)
        out.push({
          kind: "number",
          text: named(el) + " 印的总页数是 " + m[2] + "，这一版有 " + total + " 页",
        });
    });
    return out;
  }
  window.__deckLayout = async function (lang) {
    var faces = [];
    document.fonts.forEach(function (f) {
      faces.push(f.load().catch(function () {}));
    });
    await Promise.all(faces);
    await document.fonts.ready;
    await Promise.all(
      [].map.call(document.images, function (im) {
        return im.complete
          ? null
          : new Promise(function (ok) {
              im.onload = im.onerror = ok;
            });
      }),
    );
    var stage = document.getElementById("stage"),
      css = document.createElement("style");
    stage.style.transform = "none";
    stage.style.left = "0px";
    stage.style.top = "0px";
    css.textContent = "*,*::before,*::after{animation:none!important;transition:none!important}";
    document.head.appendChild(css);
    var slides = [].slice.call(
      stage.querySelectorAll('.slide:not(.old):not(.master-view)[lang="' + lang + '"]'),
    );
    slides.forEach(function (s) {
      s.classList.remove("on");
    });
    return slides.map(function (s, k) {
      s.classList.add("on");
      var found = look(s, k + 1, slides.length);
      s.classList.remove("on");
      return { page: s.getAttribute("data-page") || String(k + 1), n: k + 1, found: found };
    });
  };
})();
