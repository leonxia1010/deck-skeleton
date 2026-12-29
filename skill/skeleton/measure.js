(function () {
  "use strict";
  var O = { x: 0, y: 0 };
  var opt = {},
    warnings = [],
    rasters = [],
    fonts = {};
  var page = "";
  var REPLACED = {
    img: 1,
    svg: 1,
    canvas: 1,
    video: 1,
    iframe: 1,
    object: 1,
    embed: 1,
    input: 1,
    textarea: 1,
    select: 1,
    button: 1,
    audio: 1,
    picture: 1,
    math: 1,
  };
  var GENERIC =
    /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[\w-]+|-apple-system|blinkmacsystemfont|emoji|math|fangsong)$/i;
  var ctx2d = document.createElement("canvas").getContext("2d");

  function warn(msg, el) {
    warnings.push("第 " + page + " 页" + (el ? "（" + label(el) + "）" : "") + "：" + msg);
  }
  function label(el) {
    var s = el.tagName.toLowerCase();
    if (el.classList && el.classList.length) s += "." + [].slice.call(el.classList).join(".");
    var t = (el.textContent || "").replace(/\s+/g, " ").trim();
    return t ? s + " 「" + (t.length > 16 ? t.slice(0, 16) + "…" : t) + "」" : s;
  }
  function box(r) {
    return { x: r.left - O.x, y: r.top - O.y, w: r.width, h: r.height };
  }
  function rect(el) {
    return box(el.getBoundingClientRect());
  }
  function num(v) {
    var n = parseFloat(v);
    return isFinite(n) ? n : 0;
  }

  function color(str, op) {
    if (!str || str === "transparent") return null;
    var m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(
        str,
      ),
      r,
      g,
      b,
      a;
    if (m) {
      r = +m[1];
      g = +m[2];
      b = +m[3];
      a = m[4] === undefined ? 1 : /%$/.test(m[4]) ? parseFloat(m[4]) / 100 : +m[4];
    } else {
      ctx2d.clearRect(0, 0, 1, 1);
      ctx2d.fillStyle = "#000";
      ctx2d.fillStyle = str;
      ctx2d.fillRect(0, 0, 1, 1);
      var d = ctx2d.getImageData(0, 0, 1, 1).data;
      r = d[0];
      g = d[1];
      b = d[2];
      a = d[3] / 255;
    }
    a *= op === undefined ? 1 : op;
    if (a <= 0.004) return null;
    function h(v) {
      return ("0" + Math.round(v).toString(16)).slice(-2);
    }
    return { hex: (h(r) + h(g) + h(b)).toUpperCase(), a: Math.round(a * 10000) / 10000 };
  }

  function families(list) {
    return (list.match(/"[^"]*"|'[^']*'|[^,]+/g) || [])
      .map(function (p) {
        return p.trim().replace(/^["']|["']$/g, "");
      })
      .filter(function (f) {
        return f && !GENERIC.test(f);
      });
  }
  function family(list) {
    return families(list)[0] || null;
  }
  function lineRatio(cs) {
    var key = cs.fontFamily + "|" + cs.fontWeight + "|" + cs.fontStyle;
    if (fonts[key]) return fonts[key];
    var p = document.createElement("div");
    p.style.cssText =
      "position:absolute;left:0;top:0;visibility:hidden;white-space:nowrap;line-height:normal;font-size:1000px;" +
      "font-family:" +
      cs.fontFamily +
      ";font-weight:" +
      cs.fontWeight +
      ";font-style:" +
      cs.fontStyle;
    p.textContent = "A";
    document.body.appendChild(p);
    var v = p.getBoundingClientRect().height / 1000;
    p.remove();
    return (fonts[key] = v);
  }
  function lineHeight(cs) {
    var lh = cs.lineHeight,
      fs = num(cs.fontSize);
    if (lh === "normal") return lineRatio(cs) * fs;
    if (/px$/.test(lh)) return num(lh);
    return num(lh) * fs;
  }

  function transformed(cs) {
    var t = cs.transform;
    if (!t || t === "none") return false;
    var m = /^matrix\(([^)]+)\)$/.exec(t);
    if (!m) return true;
    var v = m[1].split(",").map(Number);
    return (
      Math.abs(v[0] - 1) > 1e-6 ||
      Math.abs(v[1]) > 1e-6 ||
      Math.abs(v[2]) > 1e-6 ||
      Math.abs(v[3] - 1) > 1e-6
    );
  }
  function hasPseudo(el) {
    return ["::before", "::after"].some(function (p) {
      var s = getComputedStyle(el, p);
      return s.content && s.content !== "none" && s.content !== "normal" && s.display !== "none";
    });
  }
  var CLIP = "有裁切路径（clip-path），切出来的不是 PPT 认得的三角、菱形、五边形箭头、折角箭头";
  function needsRaster(el, cs) {
    if (transformed(cs)) return "有旋转、缩放或斜切";
    if (cs.filter !== "none") return "有滤镜（filter）";
    if (cs.backdropFilter && cs.backdropFilter !== "none") return "有背景滤镜（backdrop-filter）";
    if (cs.clipPath && cs.clipPath !== "none") return CLIP;
    if ((cs.maskImage || cs.webkitMaskImage || "none") !== "none") return "有遮罩（mask）";
    if (cs.mixBlendMode !== "normal") return "有混合模式（mix-blend-mode）";
    return "";
  }

  function skipped(el) {
    var t = el.tagName.toLowerCase();
    return (
      t === "script" ||
      t === "style" ||
      t === "template" ||
      t === "noscript" ||
      t === "link" ||
      t === "meta" ||
      el.getAttribute("data-ppt") === "skip" ||
      (t === "aside" && el.classList.contains("notes"))
    );
  }

  function runStyle(el, op) {
    var cs = getComputedStyle(el),
      a = el.closest("a[href]");
    var deco = cs.textDecorationLine || "";
    var va = cs.verticalAlign;
    return {
      font: family(cs.fontFamily),
      size: num(cs.fontSize),
      bold: num(cs.fontWeight) >= 600,
      italic: cs.fontStyle !== "normal",
      color: color(cs.color, op),
      underline: deco.indexOf("underline") >= 0,
      strike: deco.indexOf("line-through") >= 0,
      spacing: cs.letterSpacing === "normal" ? 0 : num(cs.letterSpacing),
      href: a && /^(https?:|mailto:)/.test(a.getAttribute("href") || "") ? a.href : null,
      baseline: va === "super" ? "super" : va === "sub" ? "sub" : null,
      lh: lineHeight(cs),
      ratio: lineRatio(cs),
    };
  }
  function transformText(t, cs) {
    if (cs.textTransform === "uppercase") return t.toUpperCase();
    if (cs.textTransform === "lowercase") return t.toLowerCase();
    if (cs.textTransform === "capitalize")
      return t.replace(/(^|\s)(\S)/g, function (m, a, b) {
        return a + b.toUpperCase();
      });
    return t;
  }
  function collectRuns(nodes, op, out, images) {
    nodes.forEach(function (n) {
      if (n.nodeType === 3) {
        var p = n.parentElement,
          cs = getComputedStyle(p),
          ws = cs.whiteSpace,
          t = n.data;
        var keep = /^(pre|pre-wrap|break-spaces)$/.test(ws);
        if (!keep)
          t =
            ws === "pre-line"
              ? t.replace(/[ \t\r\f]*\n[ \t\r\f]*/g, "\n").replace(/[ \t\r\f]+/g, " ")
              : t.replace(/[ \t\n\r\f]+/g, " ");
        t = transformText(t, cs);
        var st = runStyle(p, op);
        t.split("\n").forEach(function (piece, i) {
          if (i) out.push({ br: true, style: st });
          if (piece) out.push({ text: piece, style: st, keep: keep });
        });
        return;
      }
      if (n.nodeType !== 1 || skipped(n)) return;
      var ecs = getComputedStyle(n);
      if (ecs.display === "none") return;
      var tag = n.tagName.toLowerCase();
      if (tag === "br") {
        out.push({ br: true, style: runStyle(n.parentElement, op) });
        return;
      }
      if (tag === "wbr") return;
      if (REPLACED[tag]) {
        if (images) images.push(n);
        return;
      }
      collectRuns([].slice.call(n.childNodes), op * num(ecs.opacity), out, images);
    });
    var res = [],
      atStart = true;
    out.forEach(function (r) {
      if (r.br) {
        trimEnd(res);
        res.push(r);
        atStart = true;
        return;
      }
      var t = r.text;
      if (!r.keep && atStart) t = t.replace(/^ +/, "");
      if (!t) return;
      res.push({ text: t, style: r.style, keep: r.keep });
      atStart = !r.keep && / $/.test(t);
    });
    trimEnd(res);
    return res.filter(function (r) {
      return r.br || r.text;
    });
  }
  function trimEnd(res) {
    for (var i = res.length - 1; i >= 0 && !res[i].br; i--) {
      if (res[i].keep) return;
      res[i].text = res[i].text.replace(/ +$/, "");
      if (res[i].text) return;
    }
  }

  function softWraps(container, runs) {
    var range = document.createRange();
    range.selectNodeContents(container);
    var rects = [].slice.call(range.getClientRects()).filter(function (r) {
      return r.width > 0 && r.height > 0;
    });
    rects.sort(function (a, b) {
      return a.top - b.top;
    });
    var lines = 0,
      bottom = -1e9;
    rects.forEach(function (r) {
      if (r.top >= bottom - 1) {
        lines++;
        bottom = r.bottom;
      } else bottom = Math.max(bottom, r.bottom);
    });
    var brs = runs.filter(function (r) {
      return r.br;
    }).length;
    return Math.max(0, lines - 1 - brs);
  }

  function align(cs) {
    var a = cs.textAlign;
    if (a === "center" || a === "-webkit-center") return "center";
    if (
      a === "right" ||
      a === "-webkit-right" ||
      (a === "end" && cs.direction === "ltr") ||
      (a === "start" && cs.direction === "rtl")
    )
      return "right";
    if (a === "justify") return "justify";
    return "left";
  }

  function paragraph(container, cs, runs) {
    var lh = lineHeight(cs),
      size = 0,
      ratio = lineRatio(cs);
    runs.forEach(function (r) {
      if (r.style.lh > lh) lh = r.style.lh;
      if (!r.br && r.style.size > size) {
        size = r.style.size;
        ratio = r.style.ratio;
      }
    });
    if (!size) size = num(cs.fontSize);
    return {
      runs: runs.map(function (r) {
        var o = Object.assign({}, r.style);
        delete o.lh;
        delete o.ratio;
        if (r.br) o.br = true;
        else o.text = r.text;
        return o;
      }),
      align: align(cs),
      lh: lh,
      size: size,
      ratio: ratio,
      wraps: container ? softWraps(container, runs) : 0,
    };
  }

  function measureText(parent, nodes, op, extra) {
    var w = document.createElement("pptx-wrap");
    w.style.display = "block";
    parent.insertBefore(w, nodes[0]);
    nodes.forEach(function (n) {
      w.appendChild(n);
    });
    var images = [];
    var runs = collectRuns(nodes, op, [], images);
    var cs = getComputedStyle(w);
    var res = runs.length
      ? {
          region: rect(w),
          paras: [paragraph(w, cs, runs)],
          nowrap: /^(nowrap|pre)$/.test(cs.whiteSpace),
        }
      : null;
    images.forEach(function (img) {
      extra.push(img);
    });
    nodes.forEach(function (n) {
      parent.insertBefore(n, w);
    });
    w.remove();
    return res;
  }

  var MARKS = {
    disc: "•",
    circle: "◦",
    square: "▪",
    "disclosure-closed": "▸",
    "disclosure-open": "▾",
  };
  function listLike(el) {
    return [].every.call(el.children, function (c) {
      return c.tagName === "LI" || skipped(c) || getComputedStyle(c).display === "none";
    });
  }
  function markerText(type) {
    if (/^["']/.test(type))
      return type
        .slice(1, -1)
        .replace(/\\([0-9a-fA-F]{1,6}) ?/g, function (m, h) {
          return String.fromCodePoint(parseInt(h, 16));
        })
        .replace(/\\(.)/g, "$1");
    return null;
  }
  function textWidth(text, cs) {
    var s = document.createElement("span");
    s.style.cssText =
      "position:absolute;visibility:hidden;white-space:pre;font-family:" +
      cs.fontFamily +
      ";font-size:" +
      cs.fontSize +
      ";font-weight:" +
      cs.fontWeight +
      ";font-style:" +
      cs.fontStyle +
      ";letter-spacing:" +
      cs.letterSpacing;
    s.textContent = text;
    document.body.appendChild(s);
    var w = s.getBoundingClientRect().width;
    s.remove();
    return w;
  }
  function firstCharLeft(li) {
    var tw = document.createTreeWalker(li, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        return n.parentElement.closest("ul,ol") === li.parentElement || n.parentElement === li
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      },
    });
    var n,
      range = document.createRange();
    while ((n = tw.nextNode())) {
      var i = n.data.search(/\S/);
      if (i < 0) continue;
      range.setStart(n, i);
      range.setEnd(n, i + 1);
      var r = range.getClientRects()[0];
      if (r) return r.left - O.x;
    }
    return null;
  }
  function listItems(list, op, level, out, extra) {
    var ordered = list.tagName === "OL";
    [].forEach.call(list.children, function (li) {
      if (li.tagName !== "LI" || skipped(li)) return;
      var cs = getComputedStyle(li);
      if (cs.display === "none") return;
      var inline = [],
        nested = [];
      [].forEach.call(li.childNodes, function (n) {
        (n.nodeType === 1 && /^(UL|OL)$/.test(n.tagName) ? nested : inline).push(n);
      });
      var runs = collectRuns(inline, op * num(cs.opacity), [], extra);
      var r = rect(li);
      var content = {
        x: r.x + num(cs.borderLeftWidth) + num(cs.paddingLeft),
        y: r.y + num(cs.borderTopWidth) + num(cs.paddingTop),
        w:
          r.w -
          num(cs.borderLeftWidth) -
          num(cs.paddingLeft) -
          num(cs.borderRightWidth) -
          num(cs.paddingRight),
      };
      var bottom = r.y + r.h - num(cs.borderBottomWidth) - num(cs.paddingBottom);
      if (nested.length) bottom = rect(nested[0]).y - num(getComputedStyle(nested[0]).marginTop);
      var p = paragraph(null, cs, runs);
      p.wraps = softWrapsOf(li, inline, runs);
      p.top = content.y;
      p.bottom = bottom;
      p.left = content.x;
      p.width = content.w;
      p.level = level;
      p.mb = num(cs.marginBottom);
      var type = cs.listStyleType,
        mark = null;
      if (type !== "none") {
        var ms = getComputedStyle(li, "::marker");
        var text = markerText(type);
        var start = firstCharLeft(li);
        var mtext =
          text !== null ? text : ordered ? (li.value || 1) + ". " : (MARKS[type] || "•") + " ";
        var mw = textWidth(mtext, ms);
        var outside = cs.listStylePosition === "outside";
        var mx = outside ? content.x - mw : content.x;
        if (start === null) start = mx + mw;
        var ch = (text !== null ? text : MARKS[type] || "•").replace(/[\s ]+/g, "");
        if (ordered && text === null) {
          mark = { ordered: true, type: type, x: mx, text: start };
        } else if (ch) {
          mark = {
            char: ch,
            x: mx,
            text: start,
            color: color(ms.color, op),
            font: family(ms.fontFamily),
            size: num(ms.fontSize),
          };
        }
        if (!outside && p.wraps)
          warn(
            "列表项折成了几行。网页里第二行从圆点下面起，PPT 里从字下面起，折行的位置可能不一样",
            li,
          );
      }
      p.bullet = mark;
      if (runs.length || mark) out.push(p);
      nested.forEach(function (sub) {
        listItems(sub, op, level + 1, out, extra);
      });
    });
  }
  function softWrapsOf(li, nodes, runs) {
    if (!nodes.length) return 0;
    var range = document.createRange();
    range.setStartBefore(nodes[0]);
    range.setEndAfter(nodes[nodes.length - 1]);
    var rects = [].slice.call(range.getClientRects()).filter(function (r) {
      return r.width > 0 && r.height > 0;
    });
    rects.sort(function (a, b) {
      return a.top - b.top;
    });
    var lines = 0,
      bottom = -1e9;
    rects.forEach(function (r) {
      if (r.top >= bottom - 1) {
        lines++;
        bottom = r.bottom;
      } else bottom = Math.max(bottom, r.bottom);
    });
    return Math.max(
      0,
      lines -
        1 -
        runs.filter(function (r) {
          return r.br;
        }).length,
    );
  }
  function listBlock(el, cs, op) {
    var paras = [],
      extra = [];
    listItems(el, op, 0, paras, extra);
    if (!paras.length) return null;
    var left = Math.min.apply(
      null,
      paras.map(function (p) {
        return p.bullet ? p.bullet.x : p.left;
      }),
    );
    var right = Math.max.apply(
      null,
      paras.map(function (p) {
        return p.left + p.width;
      }),
    );
    var top = paras[0].top,
      bottom = paras[paras.length - 1].bottom;
    paras.forEach(function (p, i) {
      p.after = i < paras.length - 1 ? Math.max(0, paras[i + 1].top - p.bottom) : p.mb;
      if (p.bullet) {
        p.bullet.indent = p.bullet.x - p.bullet.text;
        p.bullet.marL = p.bullet.text - left;
        delete p.bullet.x;
        delete p.bullet.text;
      } else p.marL = p.left - left;
      delete p.top;
      delete p.bottom;
      delete p.left;
      delete p.width;
      delete p.mb;
    });
    return {
      region: { x: left, y: top, w: right - left, h: bottom - top },
      paras: paras,
      nowrap: /^(nowrap|pre)$/.test(cs.whiteSpace),
      images: extra,
    };
  }

  function radius(cs, r) {
    function one(v, size) {
      return /%$/.test(v) ? (num(v) / 100) * size : num(v);
    }
    var rs = [
      cs.borderTopLeftRadius,
      cs.borderTopRightRadius,
      cs.borderBottomRightRadius,
      cs.borderBottomLeftRadius,
    ].map(function (v) {
      return Math.min(one(v.split(" ")[0], r.w), r.w / 2, r.h / 2);
    });
    return rs;
  }
  function shadow(cs, op) {
    var s = cs.boxShadow;
    if (!s || s === "none" || /inset/.test(s)) return null;
    var c = /(rgba?\([^)]*\)|#[0-9a-f]+)/i.exec(s);
    var nums = s.replace(/rgba?\([^)]*\)/, "").match(/-?[\d.]+px/g) || [];
    if (!c || nums.length < 2) return null;
    var x = num(nums[0]),
      y = num(nums[1]),
      blur = num(nums[2] || 0);
    var col = color(c[1], op);
    if (!col) return null;
    return { x: x, y: y, blur: blur, color: col };
  }
  var SIDES = ["Top", "Right", "Bottom", "Left"];
  function borders(el, cs, op) {
    var ws = borderWidths(el, cs);
    return SIDES.map(function (side, i) {
      var st = cs["border" + side + "Style"],
        w = ws[i];
      var c = color(cs["border" + side + "Color"], op);
      return st === "none" || st === "hidden" || !w || !c
        ? null
        : { w: w, color: c, dash: st === "dashed" ? "dashed" : st === "dotted" ? "dotted" : null };
    });
  }
  function borderWidths(el, cs) {
    var ws = SIDES.map(function (s) {
      return num(cs["border" + s + "Width"]);
    });
    if (!ws.some(Boolean)) return ws;
    var st = el.style,
      old = st.getPropertyValue("zoom"),
      pri = st.getPropertyPriority("zoom");
    st.setProperty("zoom", "64", "important");
    var z = getComputedStyle(el);
    ws = SIDES.map(function (s) {
      return num(z["border" + s + "Width"]);
    });
    if (old) st.setProperty("zoom", old, pri);
    else st.removeProperty("zoom");
    return ws;
  }

  var PRESETS = [
    {
      name: "triangle",
      pts: function () {
        return [
          [0.5, 0],
          [1, 1],
          [0, 1],
        ];
      },
    },
    {
      name: "diamond",
      pts: function () {
        return [
          [0.5, 0],
          [1, 0.5],
          [0.5, 1],
          [0, 0.5],
        ];
      },
    },
    {
      name: "home_plate",
      depth: true,
      pts: function (d) {
        return [
          [0, 0],
          [1 - d, 0],
          [1, 0.5],
          [1 - d, 1],
          [0, 1],
        ];
      },
    },
    {
      name: "chevron",
      depth: true,
      pts: function (d) {
        return [
          [0, 0],
          [1 - d, 0],
          [1, 0.5],
          [1 - d, 1],
          [0, 1],
          [d, 0.5],
        ];
      },
    },
  ];
  function matchPreset(pts) {
    var xs = pts.map(function (p) {
        return p[0];
      }),
      ys = pts.map(function (p) {
        return p[1];
      });
    var B = { x: Math.min.apply(null, xs), y: Math.min.apply(null, ys) };
    B.w = Math.max.apply(null, xs) - B.x;
    B.h = Math.max.apply(null, ys) - B.y;
    if (B.w < 1 || B.h < 1) return null;
    var tol = 1.5;
    function toPage(u, v, rot, flip) {
      if (flip) u = 1 - u;
      var s =
        rot === 0 ? [u, v] : rot === 90 ? [1 - v, u] : rot === 180 ? [1 - u, 1 - v] : [v, 1 - u];
      return [B.x + s[0] * B.w, B.y + s[1] * B.h];
    }
    function toLocal(p, rot, flip) {
      var s = (p[0] - B.x) / B.w,
        t = (p[1] - B.y) / B.h;
      var l =
        rot === 0 ? [s, t] : rot === 90 ? [t, 1 - s] : rot === 180 ? [1 - s, 1 - t] : [1 - t, s];
      if (flip) l[0] = 1 - l[0];
      return l;
    }
    function same(a, b) {
      if (a.length !== b.length) return false;
      var n = a.length;
      for (var k = 0; k < n; k++)
        for (var dir = -1; dir <= 1; dir += 2) {
          var ok = true;
          for (var i = 0; i < n && ok; i++) {
            var p = a[(((k + dir * i) % n) + n) % n];
            ok = Math.abs(p[0] - b[i][0]) <= tol && Math.abs(p[1] - b[i][1]) <= tol;
          }
          if (ok) return true;
        }
      return false;
    }
    for (var i = 0; i < PRESETS.length; i++) {
      var pre = PRESETS[i];
      if (pre.pts(0.25).length !== pts.length) continue;
      for (var rot = 0; rot < 360; rot += 90)
        for (var f = 0; f < 2; f++) {
          var d = 0;
          if (pre.depth) {
            var W = rot % 180 ? B.h : B.w;
            var top = pts
              .map(function (p) {
                return toLocal(p, rot, f);
              })
              .filter(function (l) {
                return Math.abs(l[1]) * (rot % 180 ? B.w : B.h) <= tol;
              });
            if (!top.length) continue;
            d =
              1 -
              Math.max.apply(
                null,
                top.map(function (l) {
                  return l[0];
                }),
              );
            if (d <= 0.01 || d >= 0.99) continue;
            d = Math.round(d * W * 1000) / 1000 / W;
          }
          var want = pre.pts(d).map(function (l) {
            return toPage(l[0], l[1], rot, f);
          });
          if (!same(pts, want)) continue;
          var w = rot % 180 ? B.h : B.w,
            h = rot % 180 ? B.w : B.h;
          return {
            preset: pre.name,
            rot: rot,
            flip: !!f,
            depth: pre.depth ? d : null,
            points: want,
            box: { x: B.x + B.w / 2 - w / 2, y: B.y + B.h / 2 - h / 2, w: w, h: h },
          };
        }
    }
    return null;
  }
  function clipShape(el, cs, op, r) {
    var m = /^polygon\((.*)\)$/.exec(cs.clipPath);
    if (
      !m ||
      el.firstElementChild ||
      /\S/.test(el.textContent) ||
      hasPseudo(el) ||
      cs.backgroundImage !== "none" ||
      cs.boxShadow !== "none" ||
      borders(el, cs, op).some(Boolean)
    )
      return null;
    var fill = color(cs.backgroundColor, op);
    if (!fill) return null;
    function len(v, size) {
      if (/^-?[\d.]+%$/.test(v)) return (parseFloat(v) / 100) * size;
      if (/^-?[\d.]+(px)?$/.test(v)) return parseFloat(v);
      return null;
    }
    var pts = [];
    var ok = m[1]
      .replace(/^(nonzero|evenodd)\s*,\s*/, "")
      .split(",")
      .every(function (pair) {
        var v = pair.trim().split(/\s+/),
          x = len(v[0], r.w),
          y = len(v[1] || "", r.h);
        if (v.length !== 2 || x === null || y === null) return false;
        pts.push([r.x + x, r.y + y]);
        return true;
      });
    var g = ok && matchPreset(pts);
    return g ? { type: "rect", box: g.box, geom: g, fill: fill, name: label(el) } : null;
  }
  function svgShape(el, op) {
    var drawn = el.querySelectorAll(
      "polygon,polyline,path,rect,circle,ellipse,line,text,image,use,foreignObject",
    );
    if (drawn.length !== 1 || drawn[0].tagName !== "polygon") return null;
    var poly = drawn[0],
      pcs = getComputedStyle(poly),
      ctm = poly.getScreenCTM();
    if (
      !ctm ||
      Math.abs(ctm.b) > 1e-6 ||
      Math.abs(ctm.c) > 1e-6 ||
      Math.abs(ctm.a - ctm.d) > 1e-6 * Math.abs(ctm.a)
    )
      return null;
    if (
      /url\(/.test(pcs.fill + pcs.stroke) ||
      (pcs.strokeDasharray && pcs.strokeDasharray !== "none")
    )
      return null;
    var pts = [].map.call(poly.points, function (p) {
      var q = new DOMPoint(p.x, p.y).matrixTransform(ctm);
      return [q.x - O.x, q.y - O.y];
    });
    var g = pts.length >= 3 && matchPreset(pts);
    if (!g) return null;
    var po = op * opa(pcs, "opacity");
    function opa(c, k) {
      var v = c.getPropertyValue(k);
      return v === "" ? 1 : num(v);
    }
    var fill = pcs.fill === "none" ? null : color(pcs.fill, po * opa(pcs, "fill-opacity"));
    var sw = num(pcs.strokeWidth) * Math.abs(ctm.a),
      sc = pcs.stroke === "none" ? null : color(pcs.stroke, po * opa(pcs, "stroke-opacity"));
    var stroke = sc && sw > 0 ? { w: sw, color: sc, dash: null } : null;
    if (!fill && !stroke) return null;
    return { type: "rect", box: g.box, geom: g, fill: fill, stroke: stroke, name: label(el) };
  }
  function sameBorder(a, b) {
    return (
      a &&
      b &&
      a.w === b.w &&
      a.color.hex === b.color.hex &&
      a.color.a === b.color.a &&
      a.dash === b.dash
    );
  }

  function bgImages(el, cs) {
    var img = cs.backgroundImage;
    if (!img || img === "none") return null;
    if (/gradient\(/.test(img) || (img.match(/url\(/g) || []).length > 1) return "raster";
    var m = /url\(["']?([^"')]+)["']?\)/.exec(img);
    if (!m) return "raster";
    var url = m[1];
    if (
      cs.backgroundRepeat !== "no-repeat" &&
      !/^(cover|contain|100% 100%)$/.test(cs.backgroundSize)
    )
      return "raster";
    return {
      src: url,
      size: cs.backgroundSize,
      pos: cs.backgroundPosition,
      clip: cs.backgroundClip,
    };
  }

  function imagePlacement(win, nw, nh, fit, pos) {
    if (!nw || !nh || fit === "fill" || fit === "100% 100%") return win;
    var s;
    if (fit === "cover") s = Math.max(win.w / nw, win.h / nh);
    else if (fit === "contain") s = Math.min(win.w / nw, win.h / nh);
    else if (fit === "scale-down") s = Math.min(1, win.w / nw, win.h / nh);
    else s = 1;
    var w = nw * s,
      h = nh * s,
      p = (pos || "50% 50%").split(" ");
    function at(v, free) {
      return /%$/.test(v)
        ? (num(v) / 100) * free
        : v === "left" || v === "top"
          ? 0
          : v === "right" || v === "bottom"
            ? free
            : v === "center"
              ? free / 2
              : num(v);
    }
    return { x: win.x + at(p[0], win.w - w), y: win.y + at(p[1] || "50%", win.h - h), w: w, h: h };
  }

  function rasterItem(el, why, mode) {
    var id = rasters.length + 1;
    el.setAttribute("data-pptx-raster", id);
    var r = rect(el);
    if (mode !== "bg") {
      [].forEach.call(el.querySelectorAll("*"), function (c) {
        var b = rect(c);
        if (b.w && b.h) {
          var x2 = Math.max(r.x + r.w, b.x + b.w),
            y2 = Math.max(r.y + r.h, b.y + b.h);
          r.x = Math.min(r.x, b.x);
          r.y = Math.min(r.y, b.y);
          r.w = x2 - r.x;
          r.h = y2 - r.y;
        }
      });
    }
    var x2 = Math.min(1920, r.x + r.w),
      y2 = Math.min(1080, r.y + r.h);
    r.x = Math.max(0, r.x);
    r.y = Math.max(0, r.y);
    r.w = x2 - r.x;
    r.h = y2 - r.y;
    var item = {
      type: "raster",
      id: id,
      page: page,
      box: r,
      mode: mode || "all",
      alt: el.getAttribute("aria-label") || el.getAttribute("alt") || "",
    };
    rasters.push(item);
    if (why)
      warn(
        why +
          "，PPT 里是一张图片" +
          (mode === "bg" ? "（只是底，上面的字还能改）" : "，字不能改") +
          '。要能改就换写法；本来就要图片，在元素上标 data-ppt="raster"',
        el,
      );
    return r.w > 0 && r.h > 0 ? item : null;
  }

  function paintLayer(el) {
    var cs = getComputedStyle(el),
      z = cs.zIndex === "auto" ? 0 : parseInt(cs.zIndex, 10);
    if (cs.position === "static") return z < 0 ? z : 0;
    return z < 0 ? z : z === 0 ? 1 : 1 + z;
  }
  function parts(el, isFlex) {
    var out = [],
      cur = null;
    function flush() {
      if (cur) {
        out.push({ text: cur, layer: 0 });
        cur = null;
      }
    }
    [].forEach.call(el.childNodes, function (n) {
      if (n.nodeType === 3) {
        if (isFlex) {
          if (n.data.trim()) {
            flush();
            out.push({ text: [n], layer: 0 });
          }
          return;
        }
        (cur = cur || []).push(n);
        return;
      }
      if (n.nodeType !== 1 || skipped(n)) return;
      var ncs = getComputedStyle(n);
      if (ncs.display === "none") return;
      if (!isFlex && ncs.display === "inline" && !REPLACED[n.tagName.toLowerCase()]) {
        (cur = cur || []).push(n);
        return;
      }
      flush();
      out.push({ el: n, layer: paintLayer(n) });
    });
    flush();
    out = out.filter(function (p) {
      return p.el || hasText(p.text);
    });
    out.forEach(function (p, i) {
      p.i = i;
    });
    out.sort(function (a, b) {
      return a.layer - b.layer || a.i - b.i;
    });
    return out;
  }
  function hasText(nodes) {
    return nodes.some(function (n) {
      if (n.nodeType === 3) return /\S/.test(n.data);
      if (n.nodeType !== 1 || skipped(n) || getComputedStyle(n).display === "none") return false;
      return (
        n.tagName === "BR" ||
        REPLACED[n.tagName.toLowerCase()] ||
        hasText([].slice.call(n.childNodes))
      );
    });
  }

  function walk(el, op, out) {
    if (skipped(el)) return;
    var tag = el.tagName.toLowerCase(),
      ppt = el.getAttribute("data-ppt");
    if (ppt === "master" && opt.template) return;
    var cs = getComputedStyle(el);
    if (cs.display === "none") return;
    if (cs.display === "contents") {
      emitParts(el, op, parts(el, false), out, false);
      return;
    }
    op *= num(cs.opacity);
    if (op <= 0.004) return;
    var hidden = cs.visibility !== "visible";
    var r = rect(el),
      it,
      extra;
    if (!hidden) {
      if (ppt === "raster") {
        if ((it = rasterItem(el, "", "all"))) out.push(it);
        return;
      }
      var why = needsRaster(el, cs);
      if (why === CLIP && (it = clipShape(el, cs, op, r))) {
        out.push(it);
        return;
      }
      if (why) {
        if ((it = rasterItem(el, why, "all"))) out.push(it);
        return;
      }
      if (el.hasAttribute("data-chart")) {
        if ((it = chartItem(el, cs, r))) out.push(it);
        return;
      }
      if (tag === "img") {
        pushImage(el, cs, op, r, out);
        return;
      }
      if (tag === "table") {
        out.push(tableItem(el, cs, op, r));
        return;
      }
      if (tag === "svg" && (it = svgShape(el, op))) {
        out.push(it);
        return;
      }
      if (REPLACED[tag]) {
        if ((it = rasterItem(el, tag + " 转不成 PPT 里能改的东西", "all"))) out.push(it);
        return;
      }
    } else if (REPLACED[tag] || tag === "table" || el.hasAttribute("data-chart")) return;

    var target = out,
      group = null;
    if (ppt === "group" || ppt === "arrow") {
      group = { type: "group", items: [], name: label(el) };
      target = group.items;
    }
    var isList = (tag === "ul" || tag === "ol") && listLike(el);
    var ps = isList ? [] : parts(el, /flex|grid/.test(cs.display));
    var onlyText = !isList && ps.length === 1 && !!ps[0].text;
    var block = !isList && !hidden && ps.length === 1 && ps[0].el ? textBlock(ps[0].el, op) : null;
    var shape =
      hidden || r.w <= 0 || r.h <= 0 ? null : ownBox(el, cs, op, r, target, onlyText || !!block);
    if (isList) {
      var lb = hidden ? null : listBlock(el, cs, op);
      if (lb) {
        target.push(textItem(lb));
        lb.images.forEach(function (img) {
          walk(img, op, target);
        });
      }
    } else if ((onlyText || block) && shape && !hidden) {
      var t = onlyText ? measureText(el, ps[0].text, op, (extra = [])) : block();
      if (t && onlyText) t.images = extra;
      if (t) shape.text = textInShape(t, contentBox(cs, r), shape.box);
      ((t && t.images) || []).forEach(function (img) {
        walk(img, op, target);
      });
    } else if (!shape && !hidden && plated(el, cs, op, r, ps, target)) {
    } else emitParts(el, op, ps, target, hidden);
    if (group && group.items.length) out.push(ppt === "arrow" ? arrowOf(group, el) : group);
  }

  function textBlock(c, op) {
    var tag = c.tagName.toLowerCase(),
      ccs = getComputedStyle(c);
    if (
      REPLACED[tag] ||
      tag === "table" ||
      c.hasAttribute("data-chart") ||
      c.getAttribute("data-ppt") ||
      ccs.visibility !== "visible" ||
      needsRaster(c, ccs) ||
      hasPseudo(c) ||
      ccs.backgroundImage !== "none" ||
      color(ccs.backgroundColor) ||
      ccs.boxShadow !== "none" ||
      borders(c, ccs, op).some(Boolean)
    )
      return null;
    var cop = op * num(ccs.opacity);
    if ((tag === "ul" || tag === "ol") && listLike(c))
      return function () {
        return listBlock(c, ccs, cop);
      };
    var ps = parts(c, /flex|grid/.test(ccs.display));
    if (ps.length !== 1 || !ps[0].text) return null;
    return function () {
      var images = [],
        t = measureText(c, ps[0].text, cop, images);
      if (t) t.images = images;
      return t;
    };
  }
  function contentBox(cs, r) {
    return {
      x: r.x + num(cs.borderLeftWidth) + num(cs.paddingLeft),
      y: r.y + num(cs.borderTopWidth) + num(cs.paddingTop),
      r: r.x + r.w - num(cs.borderRightWidth) - num(cs.paddingRight),
      b: r.y + r.h - num(cs.borderBottomWidth) - num(cs.paddingBottom),
    };
  }
  function plated(el, cs, op, r, ps, out) {
    if (ps.length !== 2 || !ps[0].el || !ps[1].el) return false;
    var base = ps[0].el,
      tb = textBlock(ps[1].el, op);
    if (
      !tb ||
      hasText([].slice.call(base.childNodes)) ||
      (base.firstElementChild && base.tagName.toLowerCase() !== "svg")
    )
      return false;
    var tmp = [];
    walk(base, op, tmp);
    var s = tmp[0],
      g = s && s.geom;
    if (
      tmp.length === 1 &&
      s.type === "rect" &&
      !s.text &&
      !(g && (g.rot || g.flip)) &&
      Math.abs(s.box.x - r.x) <= 1.5 &&
      Math.abs(s.box.y - r.y) <= 1.5 &&
      Math.abs(s.box.w - r.w) <= 3 &&
      Math.abs(s.box.h - r.h) <= 3
    ) {
      var t = tb();
      if (t) s.text = textInShape(t, contentBox(cs, r), s.box);
      out.push(s);
      ((t && t.images) || []).forEach(function (img) {
        walk(img, op, out);
      });
      return true;
    }
    tmp.forEach(function (x) {
      out.push(x);
    });
    walk(ps[1].el, op, out);
    return true;
  }

  function arrowOf(group, el) {
    var items = group.items,
      line = items.filter(function (x) {
        return x.type === "line";
      });
    var heads = items.filter(function (x) {
      return x.type === "rect" && x.geom && x.geom.preset === "triangle" && !x.text;
    });
    if (line.length !== 1 || !heads.length || heads.length + 1 !== items.length) {
      warn(
        '标了 data-ppt="arrow"，里面要是一条线和一两个三角（clip-path 切的），这里不是，按组合放',
        el,
      );
      return group;
    }
    var l = line[0],
      ends = [null, null];
    var ok = heads.every(function (h) {
      var tip = h.geom.points[0],
        b1 = h.geom.points[1],
        b2 = h.geom.points[2];
      var base = [(b1[0] + b2[0]) / 2, (b1[1] + b2[1]) / 2];
      var p = [
        [l.x1, l.y1],
        [l.x2, l.y2],
      ];
      var d = p.map(function (q) {
        return Math.hypot(q[0] - tip[0], q[1] - tip[1]);
      });
      var k = d[0] <= d[1] ? 0 : 1,
        other = p[1 - k];
      if (
        d[k] > 2 + l.w ||
        Math.hypot(base[0] - other[0], base[1] - other[1]) >=
          Math.hypot(tip[0] - other[0], tip[1] - other[1]) ||
        ends[k]
      )
        return false;
      ends[k] = "triangle";
      var len = Math.hypot(tip[0] - base[0], tip[1] - base[1]),
        wid = Math.hypot(b1[0] - b2[0], b1[1] - b2[1]);
      if (Math.abs(len / l.w - 3) > 0.5 || Math.abs(wid / l.w - 3) > 0.5)
        warn(
          "箭头头的长和宽要是线宽的 3 倍（PPT 的中号箭头），这里是 " +
            (len / l.w).toFixed(1) +
            " 倍长、" +
            (wid / l.w).toFixed(1) +
            " 倍宽，PPT 里按 3 倍画",
          el,
        );
      if (h.fill && (h.fill.hex !== l.color.hex || Math.abs(h.fill.a - l.color.a) > 0.01))
        warn("箭头头和线的颜色不一样，PPT 里跟线一个颜色", el);
      return true;
    });
    if (!ok) {
      warn('标了 data-ppt="arrow"，但三角的尖没落在线的一头，按组合放', el);
      return group;
    }
    return Object.assign({}, l, { ends: ends });
  }
  function emitParts(el, op, ps, out, hidden) {
    ps.forEach(function (p) {
      if (p.el) {
        walk(p.el, op, out);
        return;
      }
      if (hidden) return;
      var extra = [];
      var t = measureText(el, p.text, op, extra);
      if (t && ps.length === 1) t.paras[0].after = num(getComputedStyle(el).marginBottom);
      if (t) out.push(textItem(t));
      extra.forEach(function (img) {
        walk(img, op, out);
      });
    });
  }

  function textItem(t) {
    return {
      type: "text",
      box: t.region,
      paras: t.paras,
      wrap:
        !t.nowrap &&
        t.paras.some(function (p) {
          return p.wraps > 0;
        }),
    };
  }
  function textInShape(t, c, r) {
    var g = t.region,
      ins = { l: c.x - r.x, r: r.x + r.w - c.r, t: c.y - r.y, b: r.y + r.h - c.b };
    var dl = g.x - c.x,
      dr = c.r - (g.x + g.w),
      dt = g.y - c.y,
      db = c.b - (g.y + g.h);
    var al = null;
    if (dl > 0.5 || dr > 0.5) {
      if (Math.abs(dl - dr) <= 1) al = "center";
      else if (dr <= 0.5) al = "right";
      else {
        ins.l += dl;
        ins.r += Math.max(0, dr);
      }
    }
    var single =
      t.paras.length === 1 &&
      !t.paras[0].wraps &&
      !t.paras[0].runs.some(function (x) {
        return x.br;
      });
    var anchor = "top";
    if (single) {
      anchor = "center";
      if (Math.abs(dt - db) > 1) {
        ins.t = g.y - r.y;
        ins.b = r.y + r.h - (g.y + g.h);
      }
      t.paras[0].single = true;
    } else if (Math.abs(dt - db) <= 1 && dt > 0.5) anchor = "center";
    else if (db <= 0.5 && dt > 0.5) anchor = "bottom";
    else ins.t += Math.max(0, dt);
    if (al)
      t.paras.forEach(function (p) {
        p.align = al;
      });
    Object.keys(ins).forEach(function (k) {
      ins[k] = Math.max(0, ins[k]);
    });
    return {
      paras: t.paras,
      inset: ins,
      anchor: anchor,
      wrap:
        !t.nowrap &&
        t.paras.some(function (p) {
          return p.wraps > 0;
        }),
    };
  }

  function ownBox(el, cs, op, r, out, onlyText) {
    var fill = color(cs.backgroundColor, op);
    var bs = borders(el, cs, op),
      uniform =
        !!bs[0] &&
        bs.every(function (b) {
          return sameBorder(b, bs[0]);
        });
    var rad = radius(cs, r),
      sh = shadow(cs, op);
    var bg = bgImages(el, cs);
    if (bg === "raster" || hasPseudo(el)) {
      var it = rasterItem(
        el,
        bg === "raster" ? "背景是渐变或平铺的图" : "有 ::before 或 ::after 伪元素",
        "bg",
      );
      if (it) out.push(it);
      return null;
    }
    if (
      fill &&
      !bs.some(Boolean) &&
      !rad.some(Boolean) &&
      !bg &&
      !el.firstElementChild &&
      !/\S/.test(el.textContent) &&
      Math.min(r.w, r.h) <= 3 &&
      Math.max(r.w, r.h) >= 4 * Math.min(r.w, r.h)
    ) {
      var hz = r.w >= r.h;
      out.push({
        type: "line",
        x1: r.x + (hz ? 0 : r.w / 2),
        y1: r.y + (hz ? r.h / 2 : 0),
        x2: r.x + (hz ? r.w : r.w / 2),
        y2: r.y + (hz ? r.h / 2 : r.h),
        w: hz ? r.h : r.w,
        color: fill,
      });
      return null;
    }
    var inset = uniform ? bs[0].w / 2 : 0;
    var b = { x: r.x + inset, y: r.y + inset, w: r.w - 2 * inset, h: r.h - 2 * inset };
    var base = { type: "rect", box: b, radius: rad.some(Boolean) ? rad : null, name: label(el) };
    var shape = null;
    if (bg) {
      if (fill || sh) out.push(Object.assign({}, base, { fill: fill, shadow: sh }));
      var nat = natural[bg.src] || [0, 0];
      var size = bg.size === "100% 100%" ? "fill" : bg.size;
      out.push({
        type: "image",
        src: bg.src,
        box: imagePlacement(r, nat[0], nat[1], size, bg.pos),
        win: r,
        alt: "",
        radius: base.radius,
        opacity: op,
      });
      if (uniform || onlyText) {
        shape = Object.assign({}, base, { stroke: uniform ? bs[0] : null });
        out.push(shape);
      }
    } else if (fill || uniform || sh) {
      shape = Object.assign({}, base, { fill: fill, stroke: uniform ? bs[0] : null, shadow: sh });
      out.push(shape);
    }
    if (!uniform)
      bs.forEach(function (s, i) {
        if (!s) return;
        var l = { type: "line", w: s.w, color: s.color, dash: s.dash };
        if (i === 0 || i === 2) {
          l.x1 = r.x;
          l.x2 = r.x + r.w;
          l.y1 = l.y2 = i === 0 ? r.y + s.w / 2 : r.y + r.h - s.w / 2;
        } else {
          l.y1 = r.y;
          l.y2 = r.y + r.h;
          l.x1 = l.x2 = i === 3 ? r.x + s.w / 2 : r.x + r.w - s.w / 2;
        }
        out.push(l);
      });
    return shape;
  }
  var natural = {};
  function preload(slides) {
    var urls = {};
    slides.forEach(function (s) {
      [s].concat([].slice.call(s.querySelectorAll("*"))).forEach(function (e) {
        var m = /url\(["']?([^"')]+)["']?\)/.exec(getComputedStyle(e).backgroundImage);
        if (m) urls[m[1]] = 1;
      });
    });
    return Promise.all(
      Object.keys(urls).map(function (u) {
        return new Promise(function (ok) {
          var im = new Image();
          im.onload = function () {
            natural[u] = [im.naturalWidth, im.naturalHeight];
            ok();
          };
          im.onerror = function () {
            ok();
          };
          im.src = u;
        });
      }),
    );
  }

  function pushImage(el, cs, op, r, out) {
    var bl = num(cs.borderLeftWidth) + num(cs.paddingLeft),
      bt = num(cs.borderTopWidth) + num(cs.paddingTop);
    var win = {
      x: r.x + bl,
      y: r.y + bt,
      w: r.w - bl - num(cs.borderRightWidth) - num(cs.paddingRight),
      h: r.h - bt - num(cs.borderBottomWidth) - num(cs.paddingBottom),
    };
    if (win.w <= 0 || win.h <= 0) return;
    var shape = ownBox(el, cs, op, r, out, false);
    var src = el.currentSrc || el.src;
    if (!src) return;
    var rad = radius(cs, r);
    out.push({
      type: "image",
      src: src,
      win: win,
      alt: el.getAttribute("alt") || "",
      opacity: op,
      box: imagePlacement(win, el.naturalWidth, el.naturalHeight, cs.objectFit, cs.objectPosition),
      radius: (shape && shape.radius) || (rad.some(Boolean) ? rad : null),
    });
  }

  function tableItem(el, cs, op, r) {
    var rows = [],
      colW = [],
      rowH = [];
    [].forEach.call(el.rows, function (tr, i) {
      var rr = rect(tr);
      rowH.push(rr.h);
      var cells = [];
      [].forEach.call(tr.cells, function (td) {
        var c = getComputedStyle(td),
          cr = rect(td);
        if (td.colSpan > 1 || td.rowSpan > 1) warn("表格里有合并的格子，PPT 里不合并", td);
        if (i === 0) colW.push(cr.w);
        var images = [];
        var nodes = [].slice.call(td.childNodes);
        var runs = collectRuns(nodes, op, [], images);
        var p = paragraph(null, c, runs);
        var fill = color(c.backgroundColor, op) || color(getComputedStyle(tr).backgroundColor, op);
        var bs = borders(td, c, op);
        cells.push({
          para: p,
          fill: fill,
          borders: bs,
          pad: [num(c.paddingLeft), num(c.paddingRight), num(c.paddingTop), num(c.paddingBottom)],
          valign:
            c.verticalAlign === "middle"
              ? "center"
              : c.verticalAlign === "bottom"
                ? "bottom"
                : "top",
        });
        if (images.length) warn("表格的格子里有图片，PPT 里不带", td);
      });
      rows.push(cells);
    });
    return { type: "table", box: r, rows: rows, colW: colW, rowH: rowH };
  }

  function chartItem(el, cs, r) {
    var spec = JSON.parse(el.getAttribute("data-chart"));
    var v = function (n) {
      return cs.getPropertyValue(n).trim();
    };
    var col = function (n) {
      var c = color(v(n));
      return c ? c.hex : null;
    };
    var ch = el.querySelector(".ch") || el;
    var ccs = getComputedStyle(ch);
    var item = {
      type: "chart",
      box: r,
      spec: spec,
      colors: [1, 2, 3, 4, 5, 6].map(function (i) {
        return col("--chart-" + i);
      }),
      mute: col("--chart-mute"),
      axis: col("--chart-axis"),
      font: family(ccs.fontFamily),
      color: (color(ccs.color) || { hex: "1A1A1A" }).hex,
      labelSize: num(v("--chart-label-size")) || num(ccs.fontSize),
      valueSize: num(v("--chart-value-size")) || num(ccs.fontSize),
    };
    if (spec.type === "bar" || spec.stacked) {
      return rasterItem(
        el,
        spec.type === "bar" ? "横条图还转不成原生图表" : "堆叠图还转不成原生图表",
        "all",
      );
    }
    var cat = ch.querySelector(".ch-cat"),
      cols = ch.querySelector(".ch-cols"),
      bar = ch.querySelector(".ch-bar");
    if (spec.type === "column" && cat && cols && bar && bar.getBoundingClientRect().width > 0) {
      var bw = bar.getBoundingClientRect().width;
      item.gap = Math.max(
        0,
        Math.min(
          500,
          Math.round(
            ((cat.getBoundingClientRect().width - cols.getBoundingClientRect().width) / bw) * 100,
          ),
        ),
      );
    }
    return item;
  }

  function covered(items) {
    var flat = [];
    (function f(xs) {
      xs.forEach(function (x) {
        if (x.type === "group") f(x.items);
        else flat.push(x);
      });
    })(items);
    flat.forEach(function (a, i) {
      var paras = a.type === "text" ? a.paras : a.type === "rect" && a.text ? a.text.paras : null,
        b = a.box;
      if (
        !paras ||
        !flat.slice(i + 1).some(function (c) {
          return (
            c.type === "rect" &&
            !c.geom &&
            c.fill &&
            c.fill.a >= 0.999 &&
            c.box.x <= b.x + 1 &&
            c.box.y <= b.y + 1 &&
            c.box.x + c.box.w >= b.x + b.w - 1 &&
            c.box.y + c.box.h >= b.y + b.h - 1
          );
        })
      )
        return;
      var s = paras
        .map(function (p) {
          return p.runs
            .map(function (r) {
              return r.text || "";
            })
            .join("");
        })
        .join(" ");
      warnings.push(
        "第 " +
          page +
          " 页（「" +
          (s.length > 16 ? s.slice(0, 16) + "…" : s) +
          "」）：这段字被后面画的不透明形状整个盖住了，网页上看不到，PPT 里也一样。" +
          "要露出来，让字画在形状上面，比如给字所在的块加 position:relative",
      );
    });
  }

  function slidesOf(lang) {
    return [].slice.call(
      document
        .getElementById("stage")
        .querySelectorAll('.slide:not(.old):not(.master-view)[lang="' + lang + '"]'),
    );
  }
  window.__deckMeasure = async function (o) {
    opt = o || {};
    var faces = [];
    document.fonts.forEach(function (f) {
      faces.push(f.load().catch(function () {}));
    });
    await Promise.all(faces);
    await document.fonts.ready;
    var stage = document.getElementById("stage");
    stage.style.transform = "none";
    stage.style.left = "0px";
    stage.style.top = "0px";
    document.body.classList.add("bare");
    var css = document.createElement("style");
    css.textContent = "*,*::before,*::after{animation:none!important;transition:none!important}";
    document.head.appendChild(css);
    var slides = slidesOf(opt.lang);
    await preload(slides);
    slides.forEach(function (s) {
      s.classList.remove("on");
    });
    var pages = [];
    for (var k = 0; k < slides.length; k++) {
      var s = slides[k];
      page = String(k + 1);
      s.classList.add("on");
      var sr = s.getBoundingClientRect();
      O = { x: sr.left, y: sr.top };
      var scs = getComputedStyle(s),
        items = [],
        it;
      var sbg = bgImages(s, scs),
        all = { x: 0, y: 0, w: 1920, h: 1080 };
      if (sbg === "raster") {
        if ((it = rasterItem(s, "页面底色是渐变或平铺的图", "bg"))) items.push(it);
      } else if (sbg) {
        var nat = natural[sbg.src] || [0, 0];
        items.push({
          type: "image",
          src: sbg.src,
          win: all,
          alt: "",
          box: imagePlacement(
            all,
            nat[0],
            nat[1],
            sbg.size === "100% 100%" ? "fill" : sbg.size,
            sbg.pos,
          ),
        });
      }
      emitParts(s, 1, parts(s, false), items, false);
      covered(items);
      var ttl = s.querySelector(".ttl, h1");
      pages.push({
        name: s.getAttribute("data-page"),
        title: ttl ? ttl.textContent.replace(/\s+/g, " ").trim() : "",
        bg: color(scs.backgroundColor),
        items: items,
      });
      s.classList.remove("on");
    }
    var rcs = getComputedStyle(document.documentElement),
      ask = opt.tokens || { colors: [], fonts: [] },
      tokens = { colors: {}, fonts: {} };
    ask.colors.forEach(function (n) {
      tokens.colors[n] = color(rcs.getPropertyValue(n).trim());
    });
    ask.fonts.forEach(function (n) {
      tokens.fonts[n] = families(rcs.getPropertyValue(n));
    });
    return {
      pages: pages,
      warnings: warnings,
      tokens: tokens,
      rasters: rasters.map(function (x) {
        return { id: x.id, page: +x.page, box: x.box, mode: x.mode };
      }),
    };
  };

  window.__deckIsolate = function (pageNo, id, mode) {
    slidesOf(opt.lang).forEach(function (s, i) {
      s.classList.toggle("on", i === pageNo - 1);
    });
    [].forEach.call(document.querySelectorAll("[data-pptx-iso]"), function (e) {
      e.removeAttribute("data-pptx-iso");
    });
    document.querySelector('[data-pptx-raster="' + id + '"]').setAttribute("data-pptx-iso", mode);
    var css = document.getElementById("pptx-iso");
    if (!css) {
      css = document.createElement("style");
      css.id = "pptx-iso";
      document.head.appendChild(css);
    }
    css.textContent =
      "html,body,#stage{background:transparent!important}" +
      ".slide.on,.slide.on *{visibility:hidden!important}" +
      '.slide.on[data-pptx-iso],.slide.on [data-pptx-iso],.slide.on [data-pptx-iso="all"] *{visibility:visible!important}' +
      '.slide.on[data-pptx-iso="bg"],.slide.on [data-pptx-iso="bg"]{color:transparent!important;text-shadow:none!important}';
    return true;
  };
})();
