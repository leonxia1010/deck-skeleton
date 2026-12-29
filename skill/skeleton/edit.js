(function () {
  "use strict";
  var D = window.DECK,
    stage = document.getElementById("stage");
  var NAME = "deck-editor-name";
  var served = false,
    local = false,
    mode = false,
    sending = false;
  var cur = null;
  D.applied = {};

  function zh() {
    return /^zh/.test(document.documentElement.lang);
  }
  function t(a, b) {
    return zh() ? a : b;
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function norm(s) {
    return s.replace(/[ \t\n\r\f]+/g, " ").replace(/^ | $/g, "");
  }
  function textOf(html) {
    var d = document.createElement("div");
    d.innerHTML = html;
    return d.textContent;
  }
  function who() {
    try {
      return localStorage.getItem(NAME) || "";
    } catch (e) {
      return "";
    }
  }
  function post(path, body) {
    return fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(answered);
  }
  function answered(r) {
    if (!/json/.test(r.headers.get("Content-Type")))
      return r.text().then(function (said) {
        return { code: r.status, body: { error: said } };
      });
    return r.json().then(function (j) {
      return { code: r.status, body: j };
    });
  }

  function at(node) {
    var sec = node.closest(".slide"),
      text = "",
      before = "",
      after = "",
      w = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT),
      n,
      p;
    while ((n = w.nextNode())) {
      p = n.parentElement;
      if (p.closest("[data-chart]") || (p !== sec && !p.closest("[data-e]"))) continue;
      if (node.contains(n)) text += n.data;
      else if (node.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) after += n.data;
      else before += n.data;
    }
    return {
      e: +node.getAttribute("data-e"),
      tag: node.tagName.toLowerCase(),
      text: text,
      before: norm(before).slice(-30),
      after: norm(after).slice(0, 30),
    };
  }
  D.at = at;
  D.busy = function () {
    return !!cur || sending;
  };

  var tools = el("div"),
    box = el("div"),
    warn = el("div");
  tools.id = "ed-bar";
  box.id = "ed-box";
  warn.id = "ed-warn";
  [tools, box, warn].forEach(function (n) {
    document.body.appendChild(n);
  });
  function near(node, rect, below) {
    node.style.left = Math.max(8, Math.min(rect.left, innerWidth - node.offsetWidth - 8)) + "px";
    var top = below ? rect.bottom + 8 : rect.top - node.offsetHeight - 8;
    if (top < 8) top = rect.bottom + 8;
    node.style.top = Math.max(8, Math.min(top, innerHeight - node.offsetHeight - 8)) + "px";
  }
  function closeBox() {
    box.classList.remove("open");
    box.innerHTML = "";
  }
  function openBox(rect, lines, buttons) {
    box.innerHTML = "";
    lines.forEach(function (l) {
      box.appendChild(el("p", l[1] || "", l[0]));
    });
    var row = el("div", "ed-row");
    buttons.forEach(function (b) {
      var btn = el("button", b[2] ? "ed-main" : "", b[0]);
      btn.onclick = b[1];
      row.appendChild(btn);
    });
    box.appendChild(row);
    box.classList.add("open");
    near(box, rect, true);
  }
  document.addEventListener("mousedown", function (e) {
    if (box.classList.contains("open") && !box.contains(e.target) && !showing) closeBox();
    if (!warn.contains(e.target)) warn.classList.remove("open");
  });

  var linkInput = el("input"),
    savedRange = null;
  tools.appendChild(linkInput);
  function selRange() {
    var s = getSelection();
    return s.rangeCount && cur && cur.el.contains(s.getRangeAt(0).commonAncestorContainer)
      ? s.getRangeAt(0)
      : null;
  }
  function restoreSel() {
    cur.el.focus();
    if (savedRange) {
      var s = getSelection();
      s.removeAllRanges();
      s.addRange(savedRange);
    }
  }
  function askLink() {
    savedRange = selRange();
    if (!savedRange || savedRange.collapsed) {
      D.toast(t("先选中要加链接的字", "Select the text to link first"), 2000);
      return;
    }
    var a = (savedRange.startContainer.parentElement || cur.el).closest("a");
    linkInput.placeholder = t(
      "链接地址，回车确认；留空是去掉链接",
      "Link address, Enter to confirm; empty removes the link",
    );
    linkInput.value = a && cur.el.contains(a) ? a.getAttribute("href") : "https://";
    tools.classList.add("open");
    near(tools, cur.el.getBoundingClientRect(), false);
    linkInput.focus();
  }
  linkInput.onkeydown = function (e) {
    e.stopPropagation();
    if (e.key !== "Enter" && e.key !== "Escape") return;
    e.preventDefault();
    var url = linkInput.value.trim();
    tools.classList.remove("open");
    restoreSel();
    if (e.key === "Escape") return;
    if (!url || url === "https://") document.execCommand("unlink");
    else if (/^(https?:\/\/|mailto:|#)/.test(url)) document.execCommand("createLink", false, url);
    else
      D.toast(
        t(
          "链接要以 https://、http://、mailto: 或 # 开头",
          "A link must start with https://, http://, mailto: or #",
        ),
        3000,
      );
  };
  linkInput.onblur = function () {
    if (cur && tools.classList.contains("open")) {
      tools.classList.remove("open");
      restoreSel();
    }
  };
  function colour(name) {
    var r = selRange();
    if (!r || r.collapsed) {
      D.toast(t("先选中要上色的字", "Select the text to colour first"), 2000);
      return;
    }
    var span = document.createElement("span");
    span.setAttribute("style", "color:var(--" + name + ")");
    span.appendChild(r.extractContents());
    [].forEach.call(span.querySelectorAll("span[style]"), function (s) {
      if (isColour(s)) unwrap(s);
    });
    r.insertNode(span);
    getSelection().selectAllChildren(span);
  }
  function isColour(s) {
    return /^color:var\(--[\w-]+\);?$/.test((s.getAttribute("style") || "").replace(/\s/g, ""));
  }
  function unwrap(s) {
    while (s.firstChild) s.parentNode.insertBefore(s.firstChild, s);
    s.remove();
  }
  function uncolour() {
    var r = selRange();
    if (!r) return;
    var n = r.commonAncestorContainer,
      hit = [];
    for (n = n.nodeType === 1 ? n : n.parentElement; n && n !== cur.el; n = n.parentElement)
      if (n.tagName === "SPAN" && isColour(n)) hit.push(n);
    [].forEach.call(cur.el.querySelectorAll("span[style]"), function (s) {
      if (isColour(s) && r.intersectsNode(s)) hit.push(s);
    });
    hit.forEach(function (s) {
      if (s.parentNode) unwrap(s);
    });
  }

  function why() {
    if (!served)
      return t(
        "要在页面上改，先在稿子目录里启动本地服务：bun skeleton/cli.js serve",
        "To edit here, start the local server in the deck folder first: bun skeleton/cli.js serve",
      );
    if (!local)
      return t(
        "要改，在开着本地服务的那台电脑上用 127.0.0.1 或 localhost 打开。这里能看、能提意见",
        "To edit, open this page as 127.0.0.1 or localhost on the computer that runs the local server. Here you can view and comment",
      );
    if (!mode) return t("在编辑视图里才能改", "Editing works in the edit view");
    if (document.body.classList.contains("m-mode"))
      return t("母版视图里不改字", "No text editing in the master view");
    return "";
  }
  function unitsOf(sec) {
    return [].filter
      .call(sec.querySelectorAll("[data-t][data-e]"), function (n) {
        return !n.closest("[data-split]");
      })
      .sort(function (x, y) {
        return x.getAttribute("data-e") - y.getAttribute("data-e");
      });
  }
  function begin(kind, node, more) {
    var c = D.current();
    cur = { kind: kind, el: node, orig: node.innerHTML, page: c.name, lang: c.lang };
    for (var k in more) cur[k] = more[k];
    closeBox();
    warn.classList.remove("open");
    node.contentEditable = "true";
    node.spellcheck = false;
    node.classList.add("ed-cur");
    document.body.classList.add("ed-on");
    node.addEventListener("keydown", onKey);
    node.addEventListener("paste", onPaste);
    node.addEventListener("drop", noDrop);
    node.addEventListener("blur", onBlur);
    node.focus();
  }
  function start(node, x, y) {
    if (why()) return;
    if (node.closest("[data-split]")) {
      D.toast(t("分出来的那一份保存以后才能改", "Save first, then edit the split copy"), 3000);
      return;
    }
    if (cur) commit();
    var c = D.current(),
      unit = unitsOf(c.el).indexOf(node),
      key = c.name + "|" + c.lang + "|" + unit,
      added = node.closest("[data-add]");
    if (pend[key] && pend[key].clash) {
      showClash(pend[key]);
      return;
    }
    if (added)
      begin("text", node, {
        key: kidsRecord(ownerOf(added)).key,
        add: added.getAttribute("data-add"),
        cell: node === added ? null : +node.getAttribute("data-cell"),
      });
    else begin("text", node, { key: key, unit: unit });
    var r =
      x == null
        ? null
        : document.caretRangeFromPoint
          ? document.caretRangeFromPoint(x, y)
          : document.caretPositionFromPoint
            ? (function (p) {
                if (!p) return null;
                var g = document.createRange();
                g.setStart(p.offsetNode, p.offset);
                return g;
              })(document.caretPositionFromPoint(x, y))
            : null;
    if (r && node.contains(r.startContainer)) {
      r.collapse(true);
      var s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    }
  }
  function finish() {
    var s = cur;
    if (!s) return;
    cur = null;
    ["keydown", "paste", "drop", "blur"].forEach(function (name, k) {
      s.el.removeEventListener(name, [onKey, onPaste, noDrop, onBlur][k]);
    });
    s.el.removeAttribute("contenteditable");
    s.el.removeAttribute("spellcheck");
    s.el.classList.remove("ed-cur");
    if (!s.el.getAttribute("class")) s.el.removeAttribute("class");
    document.body.classList.remove("ed-on");
    tools.classList.remove("open");
    closeBox();
  }
  function onKey(e) {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      commit();
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && (e.key === "b" || e.key === "B")) {
      e.preventDefault();
      document.execCommand("bold");
      return;
    }
    if (e.key === "Enter" && cur.kind === "text") {
      e.preventDefault();
      if (!e.shiftKey && BLOCK.test(cur.el.tagName) && !kidWhy(cur.el)) breakHere();
      else document.execCommand("insertLineBreak");
      return;
    }
    if (
      e.key === "Backspace" &&
      cur.kind === "text" &&
      BLOCK.test(cur.el.tagName) &&
      !norm(cur.el.textContent) &&
      (cur.add || !kidWhy(cur.el, true))
    ) {
      e.preventDefault();
      var up = cur.el.previousElementSibling;
      commit();
      if (up && up.hasAttribute("data-t") && !up.hasAttribute("data-gone")) {
        start(up);
        getSelection().selectAllChildren(up);
        getSelection().collapseToEnd();
      }
    }
  }
  function htmlOf(fragment) {
    var d = el("div");
    d.appendChild(fragment);
    return norm(d.textContent) ? unmarked(d.innerHTML) : "";
  }
  function breakHere() {
    var node = cur.el,
      s = getSelection(),
      r =
        s.rangeCount && node.contains(s.getRangeAt(0).commonAncestorContainer)
          ? s.getRangeAt(0)
          : null,
      tail = "",
      above = false;
    if (r) r.deleteContents();
    if (!norm(node.textContent)) {
      commit();
      return;
    }
    if (r) {
      var rest = document.createRange(),
        front = document.createRange();
      rest.selectNodeContents(node);
      rest.setStart(r.endContainer, r.endOffset);
      front.selectNodeContents(node);
      front.setEnd(r.startContainer, r.startOffset);
      if (norm(rest.toString())) {
        if (norm(front.toString())) tail = htmlOf(rest.extractContents());
        else above = true;
      }
    }
    var mark = past.length;
    commit();
    var fresh = addKid(node, above, tail, !tail);
    if (!fresh) return;
    if (tail && past.length - mark === 2) {
      var b = past.pop(),
        a = past.pop();
      past.push(
        a.key === b.key
          ? { key: b.key, before: a.before, after: b.after }
          : { key: b.key, before: b.before, after: b.after, more: [a] },
      );
    }
    start(fresh);
  }
  function onPaste(e) {
    e.preventDefault();
    var text = (e.clipboardData || window.clipboardData)
      .getData("text/plain")
      .replace(/\r\n?/g, "\n");
    if (cur.kind === "notes") {
      document.execCommand("insertText", false, text);
      return;
    }
    text.split("\n").forEach(function (line, k) {
      if (k) document.execCommand("insertLineBreak");
      if (line) document.execCommand("insertText", false, line);
    });
  }
  function noDrop(e) {
    e.preventDefault();
  }
  function onBlur() {
    setTimeout(function () {
      if (!cur || tools.contains(document.activeElement) || document.activeElement === cur.el)
        return;
      commit();
    }, 0);
  }

  var pend = {},
    past = [],
    future = [],
    showing = null,
    beyond = false,
    dropped = 0;
  function listed(r) {
    return r.kind === "pages" || D.pages.indexOf(r.page) >= 0;
  }
  function dirty() {
    return Object.keys(pend)
      .map(function (k) {
        return pend[k];
      })
      .filter(function (r) {
        return r.html !== r.base && listed(r);
      });
  }
  var BOX = ["position", "left", "top", "width", "height", "background"],
    BLOCK = /^(LI|P)$/,
    WRAPPER = /^T(BODY|HEAD|FOOT)$/,
    NOUN = { LI: ["条", "item"], P: ["段", "paragraph"], TR: ["行", "row"] },
    made = 0;
  function isWhole(r) {
    return (
      r.kind === "box" ||
      r.kind === "image" ||
      r.kind === "kids" ||
      r.kind === "mark" ||
      r.kind === "split"
    );
  }
  function nodeOf(r) {
    var sec = slide(r.page, r.lang);
    return (
      (sec && (isWhole(r) ? sec.querySelector('[data-e="' + r.e + '"]') : unitsOf(sec)[r.unit])) ||
      null
    );
  }
  function boxOf(node) {
    return JSON.stringify(
      BOX.map(function (p) {
        return node.style[p];
      }),
    );
  }
  function pageOf(node) {
    return node.closest(".slide").getAttribute("data-page");
  }
  function langOf(node) {
    return node.closest(".slide").getAttribute("lang");
  }
  function classes(n) {
    return [].filter
      .call(n.classList, function (c) {
        return !/^(sh|ed)-/.test(c);
      })
      .join(" ");
  }
  function twins(node) {
    var sec = node.closest(".slide"),
      path = [],
      n;
    for (n = node; n !== sec; n = n.parentElement)
      path.unshift([].indexOf.call(n.parentElement.children, n));
    return D.langs
      .map(function (l) {
        var mine = sec,
          twin = l !== langOf(node) && slide(pageOf(node), l);
        path.forEach(function (k) {
          twin = twin && twin.children.length === mine.children.length && twin.children[k];
          mine = mine.children[k];
          if (twin && twin.tagName !== mine.tagName) twin = null;
        });
        return twin &&
          twin.hasAttribute("data-e") &&
          classes(twin) === classes(node) &&
          together(node, twin)
          ? twin
          : null;
      })
      .filter(Boolean);
  }
  function together(a, b) {
    function fixed(n) {
      return n.classList.contains("slide") || getComputedStyle(n).position === "absolute";
    }
    while (!(fixed(a) && fixed(b))) {
      a = a.parentElement;
      b = b.parentElement;
    }
    return overlaps(spot(a), spot(b));
  }
  function spot(n) {
    var sec = n.closest(".slide"),
      shown = getComputedStyle(sec).display !== "none",
      had = sec.getAttribute("style");
    if (!shown) {
      sec.style.display = "block";
      sec.style.visibility = "hidden";
    }
    var o = sec.getBoundingClientRect(),
      a = n.getBoundingClientRect(),
      k = o.width / sec.offsetWidth;
    if (!shown) {
      if (had === null) sec.removeAttribute("style");
      else sec.setAttribute("style", had);
    }
    return { x: (a.left - o.left) / k, y: (a.top - o.top) / k, w: a.width / k, h: a.height / k };
  }
  function overlaps(a, b) {
    function holds(r, x, y) {
      return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    }
    return holds(a, b.x + b.w / 2, b.y + b.h / 2) && holds(b, a.x + a.w / 2, a.y + a.h / 2);
  }
  function showWhole(r, value) {
    var node = nodeOf(r);
    if (!node) return;
    if (r.kind === "kids") {
      layKids(node, JSON.parse(value));
      return;
    }
    if (r.kind === "image") {
      node.setAttribute("src", value);
      return;
    }
    if (r.kind === "mark") {
      if (value) node.setAttribute("data-for", value);
      else node.removeAttribute("data-for");
      return;
    }
    if (r.kind === "split") {
      splitShown(node, value);
      return;
    }
    JSON.parse(value).forEach(function (v, k) {
      node.style[BOX[k]] = v;
    });
    if (!node.getAttribute("style")) node.removeAttribute("style");
  }
  function setWhole(kind, node, value, before, more) {
    var page = pageOf(node),
      lang = langOf(node),
      key = page + "|" + lang + "|" + kind + "|" + node.getAttribute("data-e"),
      last = past[past.length - 1];
    var r =
      pend[key] ||
      (pend[key] = {
        key: key,
        kind: kind,
        page: page,
        lang: lang,
        e: +node.getAttribute("data-e"),
        base: before,
        html: before,
        files: {},
      });
    if (more && more.file) r.files[value] = more.file;
    if (more && more.joinLast && last && last.key === key && last.joins) last.after = value;
    else
      past.push({
        key: key,
        before: r.html,
        after: value,
        joins: !!(more && more.joinLast),
        tied: !!(more && more.tied),
      });
    future = [];
    put(r, value);
  }
  function wholeEdit(r, node) {
    if (r.kind === "kids") {
      var root = node.closest(".slide"),
        where = function (e) {
          return at(root.querySelector('[data-e="' + e + '"]'));
        };
      return {
        page: r.page,
        lang: r.lang,
        at: at(node),
        kids: JSON.parse(r.html).map(function (i) {
          return !i.add
            ? { at: where(i.e) }
            : i.cells
              ? { like: where(i.like), cells: i.cells }
              : { like: where(i.like), html: i.html };
        }),
        synced: twins(nodeOf(r))
          .filter(function (n) {
            var x = pend[r.page + "|" + langOf(n) + "|kids|" + n.getAttribute("data-e")];
            return x && kept(x) === kept(r);
          })
          .map(langOf),
      };
    }
    if (r.kind === "image")
      return {
        page: r.page,
        lang: r.lang,
        at: at(node),
        image: { name: r.files[r.html] || "image.png", data: r.html },
      };
    if (r.kind === "mark" || r.kind === "split") {
      var pair = twins(nodeOf(r)).filter(function (n) {
        var x = pend[r.page + "|" + langOf(n) + "|" + r.kind + "|" + n.getAttribute("data-e")];
        return x && x.html === r.html;
      });
      var same = pair.map(langOf),
        lead =
          [nodeOf(r)].concat(pair).filter(function (n) {
            return langOf(n) === D.langs[0];
          })[0] || nodeOf(r);
      var tie = r.page + "|" + r.kind + "|" + lead.getAttribute("data-e");
      if (r.kind === "mark")
        return {
          page: r.page,
          lang: r.lang,
          at: at(node),
          for: r.html ? r.html.split(" ") : null,
          synced: same,
          tie: tie,
        };
      var copies = [].slice
        .call(node.closest(".slide").querySelectorAll("[data-split]"))
        .map(function (c) {
          return [c, c.parentNode, c.nextSibling];
        });
      copies.forEach(function (c) {
        c[0].remove();
      });
      var where = at(node);
      copies.reverse().forEach(function (c) {
        c[1].insertBefore(c[0], c[2]);
      });
      return { page: r.page, lang: r.lang, at: where, split: r.html, synced: same, tie: tie };
    }
    var was = JSON.parse(r.base),
      now = JSON.parse(r.html),
      box = {};
    BOX.forEach(function (p, k) {
      if (now[k] !== was[k]) box[p] = now[k] || null;
    });
    return {
      page: r.page,
      lang: r.lang,
      at: at(node),
      box: box,
      synced: twins(nodeOf(r))
        .filter(function (n) {
          return n.style.background === nodeOf(r).style.background;
        })
        .map(langOf),
    };
  }
  function own(n) {
    return n.hasAttribute("data-e") || n.hasAttribute("data-add");
  }
  function ownerOf(node) {
    var home = node.parentElement;
    if (!home || home.hasAttribute("data-e")) return home;
    return WRAPPER.test(home.tagName) && home.parentElement.hasAttribute("data-e")
      ? home.parentElement
      : null;
  }
  function kidsIn(owner) {
    var out = [];
    [].forEach.call(owner.children, function (c) {
      if (own(c)) out.push(c);
      else if (WRAPPER.test(c.tagName))
        [].forEach.call(c.children, function (x) {
          if (own(x)) out.push(x);
        });
    });
    return out;
  }
  function kept(r) {
    var base = JSON.parse(r.base).map(function (i) {
      return i.e;
    });
    return JSON.stringify(
      JSON.parse(r.html).map(function (i) {
        return i.add ? i.add : base.indexOf(i.e);
      }),
    );
  }
  function itemOf(n) {
    return n.hasAttribute("data-add")
      ? { add: n.getAttribute("data-add") }
      : { e: +n.getAttribute("data-e") };
  }
  function indexIn(items, n) {
    var mine = itemOf(n);
    for (var k = 0; k < items.length; k++)
      if (mine.add ? items[k].add === mine.add : !items[k].add && items[k].e === mine.e) return k;
    return -1;
  }
  function kidsRecord(owner) {
    var sec = owner.closest(".slide"),
      page = sec.getAttribute("data-page"),
      lang = sec.getAttribute("lang"),
      key = page + "|" + lang + "|kids|" + owner.getAttribute("data-e");
    if (!pend[key]) {
      var base = JSON.stringify(kidsIn(owner).map(itemOf));
      pend[key] = {
        key: key,
        kind: "kids",
        page: page,
        lang: lang,
        e: +owner.getAttribute("data-e"),
        base: base,
        html: base,
      };
    }
    return pend[key];
  }
  var MARKS = [
    "data-e",
    "data-t",
    "data-add",
    "data-cell",
    "data-gone",
    "contenteditable",
    "spellcheck",
  ];
  function unmark(root) {
    [].forEach.call(root.querySelectorAll("[data-gone]"), function (n) {
      n.remove();
    });
    [].forEach.call(root.querySelectorAll("*"), function (n) {
      MARKS.forEach(function (a) {
        n.removeAttribute(a);
      });
      n.classList.remove("sh-sel", "ed-cur", "ed-dirty", "ed-clash");
      if (!n.getAttribute("class")) n.removeAttribute("class");
    });
    return root;
  }
  function unmarked(html) {
    var d = el("div");
    d.innerHTML = html;
    return unmark(d).innerHTML;
  }
  function copyOf(node, deep) {
    var d = el("div");
    d.appendChild(node.cloneNode(deep));
    unmark(d).firstChild.removeAttribute("id");
    return d.firstChild;
  }
  function makeKid(owner, item) {
    var like = owner.querySelector('[data-e="' + item.like + '"]'),
      node = copyOf(like, item.html === null);
    if (item.cells)
      [].forEach.call(like.children, function (cell, k) {
        node.appendChild(copyOf(cell, item.cells[k] === null));
      });
    node.setAttribute("data-add", item.add);
    return node;
  }
  function fillKid(node, item) {
    function set(n, html) {
      if (n.innerHTML !== html) n.innerHTML = html;
      n.setAttribute("data-t", "");
    }
    if (item.cells)
      item.cells.forEach(function (html, k) {
        if (html !== null && node.children[k]) {
          set(node.children[k], html);
          node.children[k].setAttribute("data-cell", k);
        }
      });
    else if (item.html !== null) set(node, item.html);
  }
  function gapBefore(n) {
    var p = n.previousSibling;
    return p && p.nodeType === 3 && !norm(p.data) ? p : null;
  }
  function layKids(owner, items) {
    var homes = [],
      placed = [],
      gaps = kidsIn(owner).map(function (n) {
        return [n, gapBefore(n)];
      });
    function gap(n) {
      for (var k = 0; k < gaps.length; k++) if (gaps[k][0] === n) return gaps[k][1];
      return null;
    }
    function home(at) {
      for (var k = 0; k < homes.length; k++) if (homes[k].el === at) return homes[k].nodes;
      homes.push({ el: at, nodes: [] });
      return homes[homes.length - 1].nodes;
    }
    items.forEach(function (item) {
      var like = item.add && owner.querySelector('[data-e="' + item.like + '"]'),
        node = item.add
          ? owner.querySelector('[data-add="' + item.add + '"]')
          : owner.querySelector('[data-e="' + item.e + '"]');
      var fresh = !node && like;
      if (fresh) {
        node = makeKid(owner, item);
        gaps.push([node, gap(like) && gap(like).cloneNode()]);
      }
      if (!node) return;
      if (item.add) fillKid(node, item);
      node.removeAttribute("data-gone");
      home(fresh ? like.parentNode : node.parentNode).push(node);
      placed.push(node);
    });
    kidsIn(owner).forEach(function (n) {
      if (placed.indexOf(n) >= 0) return;
      if (!n.hasAttribute("data-add")) {
        n.setAttribute("data-gone", "");
        home(n.parentNode).push(n);
        return;
      }
      if (gap(n)) gap(n).remove();
      n.remove();
    });
    homes.forEach(function (h) {
      var first = kidsIn(owner).filter(function (n) {
          return n.parentNode === h.el;
        })[0],
        mark = document.createComment("");
      h.el.insertBefore(mark, gap(first) || first);
      h.nodes.forEach(function (n) {
        if (gap(n)) h.el.insertBefore(gap(n), mark);
        h.el.insertBefore(n, mark);
      });
      mark.remove();
    });
  }
  function rearrange(owner, change, more) {
    if (sending) {
      D.toast(t("正在保存，等一下再动", "Saving. Try again in a moment"), 2000);
      return null;
    }
    var r = kidsRecord(owner),
      items = JSON.parse(r.html);
    if (change(items) === false) return null;
    var after = JSON.stringify(items);
    if (after === r.html) return null;
    var step = { key: r.key, before: r.html, after: after, more: more || [] };
    past.push(step);
    future = [];
    step.more.forEach(function (m) {
      put(pend[m.key], m.after);
    });
    put(r, after);
    return step;
  }
  function kidFrom(node) {
    var n = node && node.closest && node.closest("li,p,tr");
    return n && D.current().el.contains(n) && own(n) ? n : null;
  }
  function kidWhy(n, removing) {
    if (!n)
      return t(
        "这里不是列表里的一条、一段字或表格的一行",
        "This is not a list item, a paragraph or a table row",
      );
    var owner = ownerOf(n),
      noun = NOUN[n.tagName];
    if (!owner)
      return t(
        "这一块直接放在页面上，在页面上加删不了。写一条批注让 AI 改",
        "This block sits directly on the slide and can’t be added to or removed here. Leave a comment for the AI",
      );
    if (
      n.tagName === "TR" &&
      (n.parentElement.tagName === "THEAD" ||
        (n.children.length &&
          ![].some.call(n.children, function (c) {
            return c.tagName !== "TH";
          })))
    )
      return t(
        "表头这一行不能加、删、挪。要在最上面加一行，先在下面加，再点上移",
        "The header row can’t be added to, removed or moved. To add a row at the top, add one below and move it up",
      );
    if (n.tagName !== "TR" && /absolute|fixed/.test(getComputedStyle(n).position))
      return t(
        "这一段是单独摆位置的，不在一串里。要换行按 Shift 加回车",
        "This block is placed on its own, not in a run. Press Shift+Enter for a line break",
      );
    if (
      removing &&
      !kidsIn(owner).some(function (x) {
        return (
          x !== n &&
          x.tagName === n.tagName &&
          x.parentNode === n.parentNode &&
          !x.hasAttribute("data-gone")
        );
      })
    )
      return t(
        "只剩这一" + noun[0] + "了，不能删光。要整个去掉，写一条批注让 AI 改",
        "This is the last " + noun[1] + ". To remove the whole thing, leave a comment for the AI",
      );
    return "";
  }
  function addKid(n, above, content, blank) {
    var id = "a" + ++made,
      step = rearrange(ownerOf(n), function (items) {
        var k = indexIn(items, n),
          item = { add: id, like: items[k].add ? items[k].like : items[k].e };
        if (n.tagName === "TR")
          item.cells =
            content ||
            [].map.call(n.children, function () {
              return "";
            });
        else item.html = content;
        items.splice(k + (above ? 0 : 1), 0, item);
      });
    if (!step) return null;
    if (blank && n.tagName !== "TR") step.blank = id;
    return ownerOf(n).querySelector('[data-add="' + id + '"]');
  }
  function dropKid(n) {
    var more = [],
      ys = alike(n);
    Object.keys(pend).forEach(function (k) {
      var x = pend[k];
      if (x.kind === "text" && x.html !== x.base && !x.clash && n.contains(nodeOf(x)))
        more.push({ key: k, before: x.html, after: x.base });
    });
    if (
      !rearrange(
        ownerOf(n),
        function (items) {
          items.splice(indexIn(items, n), 1);
        },
        more,
      )
    )
      return null;
    return mirror(ys) ? "" : alone();
  }
  function alone() {
    return t(
      "另一种语言那页对不上，那边没删，记进了「待同步」",
      "The other language’s slide doesn’t match, so it was left as is and marked to sync",
    );
  }
  function alike(x) {
    return x.hasAttribute("data-e") ? twins(x) : null;
  }
  function mirror(ys) {
    if (!ys) return true;
    return (
      ys.filter(function (y) {
        if (climb(y) !== y || cutWhy(y)) return false;
        var step = rearrange(
          ownerOf(y),
          function (items) {
            items.splice(indexIn(items, y), 1);
          },
          inside(y),
        );
        if (step) step.tied = true;
        return !!step;
      }).length ===
      D.langs.length - 1
    );
  }
  function live(owner) {
    return kidsIn(owner).filter(function (x) {
      return !x.hasAttribute("data-gone");
    });
  }
  function climb(n) {
    for (
      var up = n.parentElement;
      up &&
      own(up) &&
      ownerOf(up) &&
      !/absolute|fixed/.test(getComputedStyle(up).position) &&
      !live(up).some(function (x) {
        return x !== n;
      });
      up = n.parentElement
    )
      n = up;
    return n;
  }
  function inside(n) {
    var more = [];
    Object.keys(pend).forEach(function (k) {
      var x = pend[k],
        node = x.kind !== "notes" && x.html !== x.base && !x.clash && nodeOf(x);
      if (node && n.contains(node)) more.push({ key: k, before: x.html, after: x.base });
    });
    return more;
  }
  function cutWhy(n) {
    var owner = ownerOf(n);
    if (!owner)
      return t(
        "这一样直接放在页面上，不在内容区里，在页面上删不了。写一条批注让 AI 删",
        "This sits directly on the slide, outside the content area, and can’t be removed here. Leave a comment for the AI",
      );
    if (n.tagName === "TR") return kidWhy(n, true);
    if (
      !owner.matches(".slide > .body") &&
      !live(owner).some(function (x) {
        return x !== n;
      })
    )
      return t(
        "这是这里剩下的最后一样，删不了。要删整个框，选中整个框再删",
        "This is the last thing left here. To remove the whole box, select the box and delete it",
      );
    return "";
  }
  function cut(nodes) {
    if (cur) commit();
    var first = past.length,
      later = future,
      why = [],
      gone = 0,
      short = false;
    nodes.forEach(function (n) {
      if (n.closest("[data-gone]") || !n.isConnected) return;
      var x = climb(n),
        w = cutWhy(x);
      if (w) {
        why.push(w);
        return;
      }
      var ys = alike(x),
        step = rearrange(
          ownerOf(x),
          function (items) {
            items.splice(indexIn(items, x), 1);
          },
          inside(x),
        );
      if (!step) return;
      step.tied = past.indexOf(step) > first;
      if (!mirror(ys)) short = true;
      gone++;
    });
    if (why.length && gone) {
      past
        .splice(first)
        .reverse()
        .forEach(function (x) {
          put(pend[x.key], x.before);
          (x.more || []).forEach(function (m) {
            put(pend[m.key], m.before);
          });
        });
      future = later;
      gone = 0;
    }
    return { gone: gone, why: why, alone: gone > 0 && short ? alone() : "" };
  }
  function moveKid(n, by) {
    var owner = ownerOf(n);
    return !!rearrange(owner, function (items) {
      var k = indexIn(items, n),
        other =
          items[k + by] &&
          (items[k + by].add
            ? owner.querySelector('[data-add="' + items[k + by].add + '"]')
            : owner.querySelector('[data-e="' + items[k + by].e + '"]'));
      if (!other || other.tagName !== n.tagName || other.parentNode !== n.parentNode) return false;
      items.splice(k + by, 0, items.splice(k, 1)[0]);
    });
  }
  function copyKid(n) {
    var items = JSON.parse(kidsRecord(ownerOf(n)).html),
      mine = items[indexIn(items, n)];
    if (mine.add) return addKid(n, false, mine.cells ? mine.cells.slice() : mine.html);
    if (n.tagName === "TR")
      return addKid(
        n,
        false,
        [].map.call(n.children, function (c) {
          return c.hasAttribute("data-t") ? unmarked(c.innerHTML) : c.firstChild ? null : "";
        }),
      );
    return addKid(n, false, n.hasAttribute("data-t") ? unmarked(n.innerHTML) : null);
  }
  function addBlank(n, above) {
    if (cur) commit();
    var fresh = addKid(n, above, n.tagName === "TR" ? null : "", true);
    if (fresh) start(fresh.tagName === "TR" ? fresh.querySelector("[data-t]") || fresh : fresh);
    return fresh;
  }
  function alive(x) {
    return !!pend[x.key];
  }
  function forget(page, all) {
    Object.keys(pend).forEach(function (k) {
      if (pend[k].page === page && (all || pend[k].html === pend[k].base)) delete pend[k];
    });
    past = past.filter(function (x) {
      return alive(x) && pend[x.key].page !== page;
    });
    future = future.filter(function (x) {
      return alive(x) && pend[x.key].page !== page;
    });
  }
  function emit(page) {
    var d = dirty(),
      pages = {},
      c = D.current(),
      body = document.querySelector("#nt .nt-body"),
      n = pend[c.name + "|" + c.lang + "|n"];
    d.forEach(function (r) {
      if (r.kind === "pages")
        touchedPages(JSON.parse(r.base), JSON.parse(r.html)).forEach(function (name) {
          pages[name] = 1;
        });
      else pages[r.page] = 1;
    });
    if (body) body.classList.toggle("ed-dirty", !!n && n.html !== n.base);
    document.dispatchEvent(
      new CustomEvent("deck:dirty", {
        detail: {
          unsaved: d.length,
          failed: d.filter(function (r) {
            return r.clash;
          }).length,
          dropped: dropped,
          saving: sending,
          pages: pages,
          page: page,
        },
      }),
    );
  }
  function put(r, html) {
    r.html = html;
    if (html === r.base) delete r.clash;
    if (r.kind === "pages") layPages(JSON.parse(html));
    else if (isWhole(r)) showWhole(r, html);
    else if (r.kind === "notes") {
      if (D.notes) {
        var n = (D.notes[r.page] = D.notes[r.page] || {});
        if (html) n[r.lang] = html;
        else delete n[r.lang];
      }
      if (D.current().name === r.page)
        document.dispatchEvent(new CustomEvent("deck:show", { detail: D.current() }));
    } else {
      var node = nodeOf(r);
      if (node) {
        if (node.innerHTML !== html) node.innerHTML = html;
        node.classList.toggle("ed-dirty", html !== r.base && !r.clash);
        node.classList.toggle("ed-clash", !!r.clash);
        if (!node.getAttribute("class")) node.removeAttribute("class");
      }
    }
    emit(r.page);
  }
  function goTo(r) {
    if (r.kind === "pages") return;
    var list = D.list(r.lang),
      c = D.current();
    for (var k = 0; k < list.length; k++)
      if (list[k].getAttribute("data-page") === r.page && (k !== c.index || r.lang !== c.lang))
        D.show(k, r.lang);
  }
  function commitAdded(s, html) {
    var r = pend[s.key],
      items = JSON.parse(r.html),
      item = items.filter(function (i) {
        return i.add === s.add;
      })[0],
      last = past[past.length - 1];
    if (!item) return;
    if (s.cell == null && !html) {
      if (last && last.blank === s.add) {
        past.pop();
        put(r, last.before);
        return;
      }
      items.splice(items.indexOf(item), 1);
    } else if (s.cell == null) item.html = html;
    else item.cells[s.cell] = html;
    var after = JSON.stringify(items);
    if (after === r.html) return;
    past.push({ key: r.key, before: r.html, after: after });
    future = [];
    put(r, after);
    var node = html && nodeOf(r) && nodeOf(r).querySelector('[data-add="' + s.add + '"]');
    if (node) measure(s.cell == null ? node : node.children[s.cell], true);
  }
  function commit() {
    var s = cur;
    if (!s) return;
    var html = s.el.innerHTML,
      before = s.kind === "notes" ? s.src : s.orig,
      empty = s.kind === "text" && !norm(s.el.textContent);
    finish();
    if (s.add) {
      commitAdded(s, empty ? "" : unmarked(html));
      return;
    }
    if (s.kind === "notes") html = html === s.orig ? before : norm(textOf(html)) ? html : "";
    else if (empty && /^T[DH]$/.test(s.el.tagName)) s.el.innerHTML = html = "";
    else if (empty && !kidWhy(kidFrom(s.el) === s.el ? s.el : null, true)) {
      s.el.innerHTML = s.orig;
      var said = dropKid(s.el);
      if (said !== null)
        D.toast(
          t(
            "这一" + NOUN[s.el.tagName][0] + "删掉了，⌘Z 能撤销",
            "Removed this " + NOUN[s.el.tagName][1] + ". ⌘Z brings it back",
          ) + (said && t("。", ". ") + said),
          said ? 4000 : 3000,
        );
      return;
    } else if (empty) {
      s.el.innerHTML = html = s.orig;
      D.toast(
        t("一段字不能留空，放回原来的字了", "A block can’t be left empty. The text was put back"),
        3000,
      );
    }
    if (html === before) {
      if (s.kind === "notes")
        document.dispatchEvent(new CustomEvent("deck:show", { detail: D.current() }));
      return;
    }
    var r =
      pend[s.key] ||
      (pend[s.key] = {
        key: s.key,
        kind: s.kind,
        page: s.page,
        lang: s.lang,
        unit: s.unit,
        base: before,
        html: before,
      });
    past.push({ key: s.key, before: before, after: html });
    future = [];
    put(r, html);
    if (s.kind === "text") measure(s.el);
  }
  function go(from, to, which) {
    if (cur) {
      document.execCommand(which === "before" ? "undo" : "redo");
      return true;
    }
    var run = [],
      x;
    do {
      x = from.pop();
      while (x && !alive(x)) x = from.pop();
      if (x) run.push(x);
    } while (x && (which === "before" ? x.tied : from.length && from[from.length - 1].tied));
    run.forEach(function (x) {
      to.push(x);
      if (!x.tied) goTo(pend[x.key]);
      (x.more || []).forEach(function (m) {
        if (pend[m.key]) put(pend[m.key], m[which]);
      });
      put(pend[x.key], x[which]);
    });
    return run.length > 0 && run;
  }
  function discard() {
    if (cur) {
      cur.el.innerHTML = cur.orig;
      finish();
    }
    var pages = {},
      all = dirty().some(function (r) {
        return r.kind === "pages";
      });
    dirty().forEach(function (r) {
      pages[r.page] = 1;
    });
    pend = {};
    past = [];
    future = [];
    showing = null;
    dropped = 0;
    closeBox();
    if (all) {
      location.reload();
      return Promise.resolve();
    }
    return Promise.all(Object.keys(pages).map(reload)).then(function () {
      emit();
    });
  }

  function save() {
    if (cur) commit();
    if (sending) return;
    var pr = pend[PK],
      ops =
        pr && pr.html !== pr.base
          ? { base: D.files, was: JSON.parse(pr.base), want: JSON.parse(pr.html) }
          : null;
    var list = dirty().filter(function (r) {
        return !r.clash && r.kind !== "pages";
      }),
      clean = {};
    if (!list.length && !ops) {
      if (dirty().length) showClash(dirty()[0]);
      else emit();
      return;
    }
    var edits = list.map(function (r) {
      if (r.kind === "notes")
        return { page: r.page, lang: r.lang, notes: true, text: textOf(r.base), html: r.html };
      var k = r.page + "|" + r.lang;
      if (!clean[k]) {
        var root = slide(r.page, r.lang).cloneNode(true);
        [].forEach.call(root.querySelectorAll("[data-add]"), function (n) {
          n.remove();
        });
        Object.keys(pend).forEach(function (x) {
          x = pend[x];
          var owner =
            x.kind === "kids" &&
            x.page === r.page &&
            x.lang === r.lang &&
            root.querySelector('[data-e="' + x.e + '"]');
          if (owner) layKids(owner, JSON.parse(x.base));
        });
        var copy = unitsOf(root);
        clean[k] = { root: root, units: copy };
        Object.keys(pend).forEach(function (x) {
          x = pend[x];
          if (x.kind === "text" && x.page === r.page && x.lang === r.lang && copy[x.unit])
            copy[x.unit].innerHTML = x.base;
        });
      }
      if (isWhole(r)) return wholeEdit(r, clean[k].root.querySelector('[data-e="' + r.e + '"]'));
      return { page: r.page, lang: r.lang, at: r.at || at(clean[k].units[r.unit]), html: r.html };
    });
    sending = true;
    dropped = 0;
    emit();
    post("api/save", { by: who(), edits: edits, pages: ops }).then(
      function (res) {
        sending = false;
        if (res.code === 200) saved(list, res.body, ops);
        else {
          D.toast(res.body.error || t("没存上", "Not saved"), 5000);
          emit();
        }
      },
      function () {
        sending = false;
        emit();
        D.toast(
          t(
            "没存上：本地服务停了。改的字还在页面上，服务起来以后再按保存",
            "Not saved: the local server stopped. Your changes are still on the page",
          ),
          6000,
        );
      },
    );
  }
  function counts(name) {
    return D.langs
      .map(function (l) {
        var s = slide(name, l);
        return s ? unitsOf(s).length : 0;
      })
      .join();
  }
  function saved(list, b, ops) {
    var failed = {},
      lost = [],
      refused = [],
      boxes = [],
      wrote = {},
      fresh = {},
      gone = [];
    if (b.token) D.applied[b.token] = 1;
    b.failed.forEach(function (f) {
      failed[f.i] = f;
    });
    if (ops && b.pagesError)
      ops.want.forEach(function (p) {
        if (p.from) fresh[p.name] = 1;
      });
    else if (ops) {
      gone = JSON.parse(pend[PK].base)
        .map(function (p) {
          return p.name;
        })
        .filter(function (n) {
          return D.pages.indexOf(n) < 0;
        });
      D.files = b.files || D.files;
      delete pend[PK];
      wrote[PK] = 1;
      gone.forEach(function (n) {
        forget(n, true);
        delete stash[n];
      });
      loadTaken();
    }
    list = list.filter(function (r, i) {
      if (fresh[r.page]) {
        delete failed[i];
        return false;
      }
      r.i = i;
      return true;
    });
    list.forEach(function (r) {
      if (!failed[r.i]) wrote[r.key] = 1;
    });
    list.forEach(function (r) {
      var i = r.i;
      if (isWhole(r)) {
        if (failed[i]) {
          refused.push(failed[i].error);
          put(r, r.base);
        }
        if (r.kind === "box" && !failed[i]) boxes.push(r);
        else delete pend[r.key];
      } else if (failed[i] && !b.pages[r.page]) {
        lost.push([r, failed[i].error]);
        delete pend[r.key];
      }
    });
    Object.keys(b.pages).forEach(function (name) {
      var page = b.pages[name],
        had = counts(name);
      apply(name, page);
      var moved = had !== counts(name);
      list.forEach(function (r) {
        if (r.page !== name || isWhole(r)) return;
        var f = failed[r.i],
          node = r.kind === "text" ? nodeOf(r) : null;
        if (!f) {
          r.base = r.html =
            r.kind === "notes"
              ? (page.notes && page.notes[r.lang]) || ""
              : node
                ? node.innerHTML
                : r.html;
          delete r.at;
        } else if (r.kind === "notes" && f.current) {
          r.base = (page.notes && page.notes[r.lang]) || "";
          r.clash = f.error;
        } else {
          var sec = slide(name, r.lang),
            now =
              f.current &&
              f.current.at &&
              sec &&
              sec.querySelector('[data-e="' + f.current.at.e + '"]'),
            unit = now ? unitsOf(sec).indexOf(now) : -1;
          delete pend[r.key];
          if (unit < 0) {
            lost.push([r, f.error]);
            return;
          }
          r.unit = unit;
          r.key = name + "|" + r.lang + "|" + unit;
          r.base = now.innerHTML;
          r.at = f.current.at;
          r.clash = f.error;
          pend[r.key] = r;
          moved = true;
        }
      });
      if (moved) forget(name, false);
      Object.keys(pend).forEach(function (k) {
        if (pend[k].page === name && pend[k].html !== pend[k].base) put(pend[k], pend[k].html);
      });
    });
    boxes.forEach(function (r) {
      var renumbered = list.some(function (o) {
          return o.page === r.page && o.kind === "kids";
        }),
        node = !renumbered && nodeOf(r);
      if (node && boxOf(node) === r.html) r.base = r.html;
      else delete pend[r.key];
    });
    if (
      past.some(function (x) {
        return !alive(x) && wrote[x.key];
      })
    )
      beyond = wrote[PK] ? "pages" : true;
    dropped = refused.length + lost.length;
    past = past.filter(alive);
    future = future.filter(alive);
    var n =
        list.filter(function (r) {
          return !failed[r.i];
        }).length + (wrote[PK] ? 1 : 0),
      msg = n ? t("已保存 " + n + " 处", "Saved " + n + (n > 1 ? " changes" : " change")) : "";
    if (ops && b.pagesError)
      msg = b.pagesError + (msg ? t("。别的页上", ". Elsewhere: ") + msg : "");
    if (b.warn && b.warn.length)
      msg += (msg ? t("。", ". ") : "") + t("注意：", "Note: ") + b.warn.join(t("；", "; "));
    if (refused.length)
      msg +=
        (msg ? t("。", ". ") : "") +
        t("有 " + refused.length + " 处没写进去：", refused.length + " not written: ") +
        refused.join(t("；", "; "));
    if (msg)
      D.toast(
        msg,
        refused.length || (ops && b.pagesError) ? 8000 : b.warn && b.warn.length ? 6000 : 1500,
      );
    emit();
    if (wrote[PK]) document.dispatchEvent(new CustomEvent("deck:pages"));
    if (lost.length) tellLost(lost);
    else if (dirty().length) showClash(dirty()[0]);
  }

  function slide(name, lang) {
    var list = stage.querySelectorAll('.slide:not(.old)[lang="' + lang + '"]');
    for (var k = 0; k < list.length; k++)
      if (list[k].getAttribute("data-page") === name) return list[k];
    return null;
  }
  function apply(name, page) {
    if (!page) return;
    D.langs.forEach(function (l) {
      var sec = slide(name, l),
        tpl = document.createElement("template");
      if (!sec || !page.secs[l]) return;
      tpl.innerHTML = page.secs[l];
      var fresh = tpl.content.firstElementChild,
        on = sec.classList.contains("on"),
        pg = sec.querySelector(":scope > .pgno"),
        num = pg && pg.textContent;
      [].slice.call(sec.attributes).forEach(function (a) {
        sec.removeAttribute(a.name);
      });
      [].forEach.call(fresh.attributes, function (a) {
        sec.setAttribute(a.name, a.value);
      });
      sec.classList.toggle("on", on);
      sec.textContent = "";
      while (fresh.firstChild) sec.appendChild(fresh.firstChild);
      pg = sec.querySelector(":scope > .pgno");
      if (pg && num) pg.textContent = num;
    });
    var src = {};
    [].forEach.call(document.querySelectorAll("[data-k]"), function (n) {
      src[n.getAttribute("data-k")] = n.src;
    });
    [].forEach.call(document.querySelectorAll("[data-dup]"), function (n) {
      if (!n.getAttribute("src")) n.src = src[n.getAttribute("data-dup")];
    });
    if (D.notes) {
      if (Object.keys(page.notes || {}).length) D.notes[name] = page.notes;
      else delete D.notes[name];
    }
    document.dispatchEvent(new CustomEvent("deck:swap", { detail: name }));
    document.dispatchEvent(new CustomEvent("deck:show", { detail: D.current() }));
  }
  function reload(name) {
    return fetch("api/page?name=" + encodeURIComponent(name))
      .then(function (r) {
        return r.json();
      })
      .then(function (page) {
        if (page.secs) apply(name, page);
      });
  }

  var PK = "pages",
    stash = {},
    ends = null,
    taken = [],
    noArchive = null;
  function loadTaken() {
    fetch("api/pages")
      .then(function (r) {
        return r.json();
      })
      .then(function (j) {
        taken = j.taken;
        noArchive = j.noArchive;
      })
      .catch(function () {});
  }
  function pageState() {
    return D.pages.map(function (name) {
      var s = slide(name, D.langs[0]),
        f = s && s.getAttribute("data-page-for");
      return {
        name: name,
        hidden: !!s && s.hasAttribute("data-hidden"),
        for: f ? f.split(" ") : null,
        from: null,
      };
    });
  }
  function pagesNow() {
    return pend[PK] ? JSON.parse(pend[PK].html) : pageState();
  }
  function setPages(list) {
    if (cur) commit();
    var now = JSON.stringify(pagesNow()),
      after = JSON.stringify(list);
    if (after === now) return false;
    var r =
      pend[PK] || (pend[PK] = { key: PK, kind: "pages", page: "", lang: "", base: now, html: now });
    past.push({ key: PK, before: r.html, after: after });
    future = [];
    put(r, after);
    return true;
  }
  function newPage(p, l) {
    var s;
    if (p.from.copy) {
      s = (slide(p.from.copy, l) || stash[p.from.copy][l]).cloneNode(true);
      [].forEach.call(
        s.querySelectorAll("[contenteditable],.sh-sel,.ed-cur,.ed-dirty"),
        function (n) {
          n.removeAttribute("contenteditable");
          n.classList.remove("sh-sel", "ed-cur", "ed-dirty");
          if (!n.getAttribute("class")) n.removeAttribute("class");
        },
      );
      if (l === D.langs[0] && D.notes && D.notes[p.from.copy])
        D.notes[p.name] = JSON.parse(JSON.stringify(D.notes[p.from.copy]));
    } else {
      s = el("section", "slide");
      s.setAttribute("lang", l);
      var m = stage.querySelector('.master-view[data-lang="' + l + '"] > .master');
      if (m) s.appendChild(m.cloneNode(true));
      if (stage.querySelector(".slide > .pgno")) s.appendChild(el("p", "pgno"));
    }
    s.classList.remove("on");
    s.id = l === D.langs[0] ? p.name : p.name + "-" + l;
    s.setAttribute("data-page", p.name);
    (stash[p.name] = stash[p.name] || {})[l] = s;
    return s;
  }
  function layPages(list) {
    var names = list.map(function (p) {
        return p.name;
      }),
      was = D.current().name;
    if (!ends) {
      ends = {};
      D.langs.forEach(function (l) {
        var all = D.all(l),
          last = all[all.length - 1];
        ends[l] = document.createComment("");
        last.parentNode.insertBefore(ends[l], last.nextSibling);
      });
    }
    D.pages.forEach(function (name) {
      if (names.indexOf(name) >= 0) return;
      stash[name] = {};
      D.langs.forEach(function (l) {
        var s = slide(name, l);
        if (s) {
          s.classList.remove("on");
          stash[name][l] = s;
          s.remove();
        }
      });
    });
    list.forEach(function (p) {
      D.langs.forEach(function (l) {
        var s = slide(p.name, l) || (stash[p.name] && stash[p.name][l]) || newPage(p, l);
        if (p.hidden) s.setAttribute("data-hidden", "");
        else s.removeAttribute("data-hidden");
        if (p.for) s.setAttribute("data-page-for", p.for.join(" "));
        else s.removeAttribute("data-page-for");
        ends[l].parentNode.insertBefore(s, ends[l]);
      });
    });
    D.pages = names;
    D.reread(names.indexOf(was) >= 0 ? was : null);
    if (D.renumber) D.renumber();
    document.dispatchEvent(new CustomEvent("deck:pages"));
  }
  function touchedPages(a, b) {
    var was = {},
      out = [];
    a.forEach(function (p) {
      was[p.name] = JSON.stringify(p);
    });
    b.forEach(function (p) {
      if (was[p.name] !== JSON.stringify(p)) out.push(p.name);
    });
    var now = b
        .map(function (p) {
          return p.name;
        })
        .filter(function (n) {
          return was[n];
        }),
      before = a
        .map(function (p) {
          return p.name;
        })
        .filter(function (n) {
          return now.indexOf(n) >= 0;
        });
    now.forEach(function (n, k) {
      if (before[k] !== n && out.indexOf(n) < 0) out.push(n);
    });
    return out;
  }
  function newName(base, also) {
    var used = taken.concat(D.pages, Object.keys(stash), also || []),
      name = base,
      k = 1;
    while (used.indexOf(name) >= 0) name = base + "-" + ++k;
    return name;
  }
  function fresh(name) {
    return pagesNow().some(function (p) {
      return p.name === name && !!p.from;
    });
  }
  function unsavedOn(name) {
    return (
      fresh(name) ||
      dirty().some(function (r) {
        return r.page === name;
      })
    );
  }
  function within(node) {
    return (
      dirty().some(function (r) {
        if (r.kind === "pages" || r.kind === "notes") return false;
        var n = nodeOf(r);
        return n && (node.contains(n) || (r.kind === "kids" && n.contains(node)));
      }) || !!node.querySelector("[data-add]")
    );
  }
  function audiences() {
    var out = [];
    (D.versions || []).forEach(function (v) {
      if (out.indexOf(v.audience) < 0) out.push(v.audience);
    });
    return out;
  }
  function langName(l) {
    return /^zh/.test(l) ? "中文" : /^en/.test(l) ? "英文" : l.toUpperCase();
  }
  function pairs(node, what) {
    var all = [node].concat(twins(node));
    if (all.length === D.langs.length) return all;
    var miss = D.langs.filter(function (l) {
      return all.every(function (n) {
        return langOf(n) !== l;
      });
    })[0];
    return t(
      langName(miss) + "页对不上这一块，两种语言要一起" + what + "，写一条批注让 AI " + what,
      "The " +
        miss +
        " slide doesn’t match this block. Both languages change together, so leave a comment for the AI",
    );
  }
  function outerFor(node) {
    var up = node.parentElement && node.parentElement.closest("[data-for]"),
      sec = node.closest(".slide");
    if (up && sec.contains(up) && up !== sec) return up.getAttribute("data-for").split(" ");
    var f = sec.getAttribute("data-page-for");
    return f ? f.split(" ") : null;
  }
  function placeWhy(node, what) {
    if (node.closest(".master"))
      return t("母版里的东西不分版本，每一版都一样", "Master items are the same in every version");
    if (node.parentElement.closest("[data-chart]"))
      return t(
        "图表里面的东西不能单独" + what + "，选中整个图表",
        "Parts of a chart can’t be marked on their own. Select the whole chart",
      );
    if (!node.hasAttribute("data-e"))
      return t("刚加的、还没保存的东西，先保存（⌘S）再" + what, "Save (⌘S) the new item first");
    if (node.closest("[data-split]"))
      return t("分出来的那一份保存以后才能改", "Save first, then edit the split copy");
    return "";
  }
  function markWhy(node, who, whoName) {
    var why = placeWhy(node, "标");
    if (why) return why;
    var r = pend[pageOf(node) + "|" + langOf(node) + "|split|" + node.getAttribute("data-e")];
    if (r && r.html !== r.base)
      return t("这一块刚分成两版，保存以后再标", "This block was just split. Save first");
    var outer = outerFor(node);
    if (
      who &&
      outer &&
      who.some(function (a) {
        return outer.indexOf(a) < 0;
      })
    )
      return t(
        "外面一层已经" + whoName(outer) + "看，里面不能再标给另一类人，标了哪个版本都看不到",
        "The block around it is already for another audience",
      );
    if (
      who &&
      [].some.call(node.querySelectorAll("[data-for]"), function (n) {
        return n
          .getAttribute("data-for")
          .split(" ")
          .some(function (a) {
            return who.indexOf(a) < 0;
          });
      })
    )
      return t(
        "里面已经有只给别的类人看的内容，外面不能再" +
          whoName(who) +
          "，标了那段内容哪个版本都看不到",
        "Something inside is already for another audience",
      );
    return "";
  }
  function mark(nodes, who, whoName) {
    if (cur) commit();
    var value = who ? who.join(" ") : "",
      todo = [],
      why = "";
    nodes.forEach(function (node) {
      if (why) return;
      why = markWhy(node, who, whoName);
      var all = why ? null : pairs(node, "标");
      if (typeof all === "string") why = all;
      else if (all)
        all.forEach(function (n) {
          if ((n.getAttribute("data-for") || "") !== value) todo.push(n);
        });
    });
    if (why) return why;
    todo.forEach(function (n, k) {
      setWhole("mark", n, value, n.getAttribute("data-for") || "", { tied: k > 0 });
    });
    return "";
  }
  function otherThan(a) {
    return audiences().filter(function (x) {
      return x !== a;
    })[0];
  }
  function splitShown(node, keepFor) {
    var next = node.nextElementSibling,
      copy = next && next.hasAttribute("data-split") ? next : null;
    if (!keepFor) {
      if (copy) copy.remove();
      node.removeAttribute("data-for");
      return;
    }
    node.setAttribute("data-for", keepFor);
    if (copy) return;
    copy = node.cloneNode(true);
    copy.removeAttribute("id");
    [copy].concat([].slice.call(copy.querySelectorAll("*"))).forEach(function (n) {
      n.classList.remove("sh-sel", "ed-cur", "ed-dirty", "ed-clash");
      if (!n.getAttribute("class")) n.removeAttribute("class");
    });
    copy.setAttribute("data-split", "");
    copy.setAttribute("data-for", otherThan(keepFor));
    node.parentNode.insertBefore(copy, node.nextSibling);
  }
  function styledById(id) {
    var hit = new RegExp("#" + id.replace(/[^\w-]/g, "\\$&") + "(?![\\w-])");
    return [].some.call(document.querySelectorAll("style"), function (s) {
      return hit.test(s.textContent);
    });
  }
  function split(node, keep) {
    if (cur) commit();
    if (audiences().length !== 2)
      return t(
        "两版分开写只在 deck.json 里正好两类人时能用",
        "Only works with exactly two audiences in deck.json",
      );
    var why = placeWhy(node, "分");
    if (why) return why;
    if (node.hasAttribute("data-for") || outerFor(node))
      return t(
        "这一块或外面一层已经标过版本了，不能再分",
        "This block or the one around it is already marked",
      );
    if (node.querySelector("[data-for]"))
      return t("这一块里面有标过版本的内容，不能再分", "Something inside is already marked");
    if (node.id && styledById(node.id))
      return t(
        "这一块的样子写在 #" + node.id + " 上，分开会丢样子，写一条批注让 AI 分",
        "Its look is tied to #" + node.id + ". Leave a comment for the AI",
      );
    var all = pairs(node, "分");
    if (typeof all === "string") return all;
    if (all.some(within))
      return t("这一块有没保存的改动，先保存（⌘S）再分", "Save (⌘S) this block first");
    all.forEach(function (n, k) {
      setWhole("split", n, keep, "", { tied: k > 0 });
    });
    return "";
  }

  function comment(r, mine) {
    var sec = slide(r.page, r.lang),
      node = r.kind === "text" ? nodeOf(r) : null;
    if (D.addMark && sec)
      D.addMark(
        "element",
        "fix",
        norm(node ? node.textContent : t("讲稿", "Notes")).slice(0, 40),
        node || sec,
        t("我在页面上想改成：", "I wanted this to read: ") + norm(textOf(mine)),
      );
  }
  function clashes() {
    return dirty().filter(function (x) {
      return x.clash;
    });
  }
  function showClash(r) {
    goTo(r);
    var node = r.kind === "text" ? nodeOf(r) : document.querySelector("#nt .nt-body"),
      mine = r.html,
      now = norm(textOf(r.base));
    showing = r;
    function end(then) {
      showing = null;
      closeBox();
      if (then) then();
      else if (clashes().length) showClash(clashes()[0]);
    }
    var buttons = [
      [
        t("用我的", "Use mine"),
        function () {
          delete r.clash;
          put(r, mine);
          end(save);
        },
        true,
      ],
      [
        t("用文件里的", "Use the file’s"),
        function () {
          put(r, r.base);
          end();
        },
      ],
    ];
    if (D.addMark)
      buttons.push([
        t("写成一条意见给 AI", "Turn it into a comment"),
        function () {
          put(r, r.base);
          comment(r, mine);
          end();
        },
      ]);
    openBox(
      (node || stage).getBoundingClientRect(),
      [
        [r.clash],
        [
          now
            ? t("文件里现在是：", "The file now says: ") + now
            : t("文件里现在是空的", "The file has nothing here now"),
          "ed-now",
        ],
      ],
      buttons,
    );
  }
  function tellLost(lost) {
    var lines = [];
    lost.forEach(function (x) {
      lines.push([x[1]], [t("你改成的是：", "Your text: ") + norm(textOf(x[0].html)), "ed-now"]);
    });
    showing = lost;
    function end() {
      showing = null;
      closeBox();
      if (clashes().length) showClash(clashes()[0]);
    }
    openBox(
      stage.getBoundingClientRect(),
      lines,
      (D.addMark
        ? [
            [
              t("写成意见给 AI", "Turn into comments"),
              function () {
                lost.forEach(function (x) {
                  comment(x[0], x[0].html);
                });
                end();
              },
              true,
            ],
          ]
        : []
      ).concat([[t("不要了", "Drop them"), end]]),
    );
  }

  function measure(node, strict) {
    var sec = node.closest(".slide");
    if (!sec || !sec.classList.contains("on")) return;
    var s = stage.getBoundingClientRect(),
      r = document.createRange(),
      found = [];
    r.selectNodeContents(node);
    var text = r.getBoundingClientRect(),
      own = node.getBoundingClientRect(),
      cs = getComputedStyle(node);
    function out(a, b) {
      return (
        a.left < b.left - 1 || a.right > b.right + 1 || a.top < b.top - 1 || a.bottom > b.bottom + 1
      );
    }
    if (out(own, s) || out(text, s)) found.push(t("超出了画布", "runs off the slide"));
    var cut = cs.overflowX !== "visible" || cs.overflowY !== "visible";
    if (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1)
      found.push(cut ? t("被截断了", "is cut off") : t("超出了自己的框", "overflows its box"));
    else
      for (var p = node.parentElement; p && p !== sec; p = p.parentElement) {
        var pc = getComputedStyle(p);
        if (
          (pc.overflowX !== "visible" || pc.overflowY !== "visible") &&
          out(own, p.getBoundingClientRect())
        ) {
          found.push(t("被截断了", "is cut off"));
          break;
        }
        if (strict && pc.position === "absolute" && out(own, p.getBoundingClientRect())) {
          found.push(t("挤出了外面的框", "pushes out of its box"));
          break;
        }
      }
    if (!found.length) return;
    warn.textContent = t("这一段的字", "This text ") + found.join(t("，", ", "));
    warn.classList.add("open");
    near(warn, own, false);
  }

  function blocked() {
    if (cur) commit();
    if (!dirty().length) return false;
    D.toast(
      t(
        "先保存（⌘S）或放弃没保存的改动，再用这个",
        "Save (⌘S) or discard your unsaved changes first",
      ),
      4000,
    );
    return true;
  }
  function undo(id) {
    if (sending || blocked()) return;
    sending = true;
    post("api/undo", { id: id }).then(
      function (r) {
        sending = false;
        if (r.code !== 200) {
          D.toast(r.body.error || t("没撤掉", "Not undone"), 5000);
          return;
        }
        if (r.body.reload) {
          location.reload();
          return;
        }
        var b = r.body,
          list = D.list();
        for (var j = 0; j < list.length; j++)
          if (list[j].getAttribute("data-page") === b.name && j !== D.current().index) D.show(j);
        if (b.token) D.applied[b.token] = 1;
        forget(b.name, true);
        apply(b.name, b.page);
        D.toast(t("已撤掉", "Undone"), 1200);
      },
      function () {
        sending = false;
        D.toast(t("没撤掉：本地服务停了", "Not undone: the local server stopped"), 4000);
      },
    );
  }

  function when(ts) {
    return ts.slice(5, 16).replace("T", " ");
  }
  function plain(src, n) {
    var s = norm(textOf(src.replace(/<[^>]+>/g, " ")));
    return s.length > n ? s.slice(0, n) + "…" : s;
  }
  function history(into) {
    into.innerHTML = "";
    if (!served || !local) {
      into.appendChild(el("p", "rv-hint", why()));
      return;
    }
    into.appendChild(replaceForm());
    var list = el("div", "rv-marks");
    into.appendChild(list);
    Promise.all([
      fetch("api/changes").then(
        function (r) {
          return answered(r).then(function (got) {
            return got.code === 200 ? got.body : Promise.reject(got.body.error);
          });
        },
        function () {
          return Promise.reject(t("本地服务停了", "the local server stopped"));
        },
      ),
      D.archiveEntries ? D.archiveEntries() : { entries: [] },
    ])
      .then(function (got) {
        var j = got[0],
          entries = got[1].entries.slice(),
          batches = {};
        j.changes
          .slice()
          .reverse()
          .forEach(function (c) {
            var ts = Date.parse(c.ts) / 1000,
              home = c.batch && batches[c.batch];
            if (c.batch && !home) {
              home = batches[c.batch] = el("div", "rv-marks");
              entries.push({ ts: ts, node: home });
              var n = j.changes.filter(function (x) {
                  return x.batch === c.batch;
                }).length,
                head = el("div", "ed-batch");
              head.appendChild(el("span", "", c.what + t("，" + n + " 处", ", " + n + " places")));
              var all = el("button", "rv-btn", t("整批撤掉", "Undo all"));
              all.onclick = function () {
                if (blocked()) return;
                post("api/undo", { batch: c.batch }).then(
                  function (r) {
                    if (r.code !== 200) {
                      D.toast(r.body.error, 5000);
                      return;
                    }
                    if (r.body.left.length)
                      D.toast(
                        t(
                          r.body.left.length + " 处后来又改过，没撤",
                          r.body.left.length + " places changed since and were left",
                        ),
                        5000,
                      );
                    location.reload();
                  },
                  function () {
                    D.toast(
                      t("没撤掉：本地服务停了", "Not undone: the local server stopped"),
                      4000,
                    );
                  },
                );
              };
              head.appendChild(all);
              home.appendChild(head);
            }
            var lost = j.gone.indexOf(c.id) >= 0;
            var row = el("div", "rv-mark" + (j.done.indexOf(c.id) >= 0 || lost ? " done" : "")),
              top = el("div", "rv-mark-top");
            top.appendChild(
              el(
                "span",
                "rv-quote",
                c.label
                  ? c.what + "　" + c.label
                  : "「" +
                      (plain(c.old, 40) || t("（空）", "(empty)")) +
                      "」→「" +
                      (plain(c.new, 40) || t("（空）", "(empty)")) +
                      "」",
              ),
            );
            var back = el("button", "rv-btn", t("撤掉", "Undo"));
            back.onclick = function (e) {
              e.stopPropagation();
              undo(c.id);
            };
            if (!lost) top.appendChild(back);
            row.appendChild(top);
            row.appendChild(
              el(
                "p",
                "rv-hint",
                (D.pages.indexOf(c.page) + 1 || "?") +
                  "  " +
                  c.page +
                  (D.langs.length > 1 ? "　" + c.lang : "") +
                  "　" +
                  (c.batch || c.label ? "" : c.what + "　") +
                  (c.by ? c.by + "　" : "") +
                  when(c.ts) +
                  (lost
                    ? t("　后来又改过", "　changed again since")
                    : c.sync.length && j.done.indexOf(c.id) < 0
                      ? t("　待同步 ", "　to sync: ") + c.sync.join(t("、", ", "))
                      : ""),
              ),
            );
            row.onclick = function () {
              var list2 = D.list(c.lang);
              for (var k = 0; k < list2.length; k++)
                if (list2[k].getAttribute("data-page") === c.page) D.show(k, c.lang);
            };
            if (home) home.appendChild(row);
            else entries.push({ ts: ts, node: row });
          });
        entries.sort(function (x, y) {
          return y.ts - x.ts;
        });
        if (got[1].top) list.appendChild(got[1].top);
        var older = el("button", "rv-btn");
        function more() {
          entries.splice(0, 200).forEach(function (e) {
            list.insertBefore(e.node, older);
          });
          older.textContent = t("更早的 " + entries.length + " 条", entries.length + " earlier");
          if (!entries.length) older.remove();
        }
        older.onclick = more;
        list.appendChild(older);
        if (!entries.length && !got[1].top)
          list.appendChild(
            el(
              "p",
              "rv-hint",
              t(
                "还没有存档，也还没有在页面上改过东西",
                "No archives and nothing edited on the page yet",
              ),
            ),
          );
        more();
      })
      .catch(function (why) {
        list.innerHTML = "";
        list.appendChild(
          el("p", "rv-hint", t("没读到改动历史：", "Change history not read: ") + why),
        );
      });
  }
  function replaceForm() {
    var form = el("div", "ed-replace"),
      find = el("input"),
      to = el("input"),
      all = el("input"),
      go = el("button", "rv-btn", t("查一下会改到哪", "Find what would change")),
      out = el("div", "rv-marks");
    find.placeholder = t("全部替换：查找", "Replace all: find");
    to.placeholder = t("替换为", "Replace with");
    form.appendChild(find);
    form.appendChild(to);
    if (D.langs.length > 1) {
      var lab = el("label", "rv-hint");
      all.type = "checkbox";
      lab.appendChild(all);
      lab.appendChild(
        document.createTextNode(
          t(" 所有语言（不勾只换当前语言）", " All languages (otherwise the current one only)"),
        ),
      );
      form.appendChild(lab);
    }
    form.appendChild(go);
    form.appendChild(out);
    function body(write) {
      return {
        find: find.value,
        to: to.value,
        langs: all.checked ? null : [D.current().lang],
        by: who(),
        write: write,
      };
    }
    go.onclick = function () {
      if (!find.value) return;
      post("api/replace", body(false)).then(
        function (r) {
          out.innerHTML = "";
          if (r.code !== 200) {
            out.appendChild(el("p", "rv-hint", r.body.error));
            return;
          }
          r.body.hits.forEach(function (h) {
            var row = el("div", "rv-mark");
            row.appendChild(
              el(
                "span",
                "rv-quote",
                D.pages.indexOf(h.page) +
                  1 +
                  "  " +
                  h.page +
                  (D.langs.length > 1 ? "　" + h.lang : "") +
                  (h.kind === "notes" ? t("　讲稿", "　notes") : ""),
              ),
            );
            row.appendChild(el("p", "rv-hint", "「" + h.old + "」"));
            out.appendChild(row);
          });
          if (r.body.skipped.length)
            out.appendChild(
              el(
                "p",
                "rv-hint",
                t(
                  "这几处在页面上换不了（字散在别的块中间），要让 AI 改：",
                  "These can’t be replaced here (loose text between blocks). Ask the AI: ",
                ) +
                  r.body.skipped
                    .map(function (s) {
                      return s.page + "「" + s.text + "」";
                    })
                    .join(t("；", "; ")),
              ),
            );
          if (!r.body.hits.length) {
            out.appendChild(el("p", "rv-hint", t("没找到", "Nothing found")));
            return;
          }
          var ok = el(
            "button",
            "rv-btn rv-main",
            t("换掉这 " + r.body.hits.length + " 处", "Replace these " + r.body.hits.length),
          );
          ok.onclick = function () {
            if (blocked()) return;
            post("api/replace", body(true)).then(
              function (w) {
                if (w.code === 200) location.reload();
                else D.toast(w.body.error, 5000);
              },
              function () {
                D.toast(t("没换掉：本地服务停了", "Not replaced: the local server stopped"), 4000);
              },
            );
          };
          out.appendChild(ok);
        },
        function () {
          out.innerHTML = "";
          out.appendChild(
            el("p", "rv-hint", t("没查到：本地服务停了", "Not searched: the local server stopped")),
          );
        },
      );
    };
    [find, to].forEach(function (i) {
      i.onkeydown = function (e) {
        if (e.key === "Enter") go.onclick();
      };
    });
    return form;
  }
  D.history = history;
  D.unsaved = function () {
    return dirty().length;
  };
  function hollow(n, x, y) {
    var c = getComputedStyle(n);
    if (
      c.position !== "absolute" ||
      n.firstElementChild ||
      n.textContent.trim() ||
      n.closest("[data-t],svg") ||
      /^(IMG|VIDEO|CANVAS|IFRAME)$/.test(n.tagName)
    )
      return false;
    if (c.backgroundImage !== "none" || !/^(transparent|rgba\(.*, 0\))$/.test(c.backgroundColor))
      return false;
    var r = n.getBoundingClientRect(),
      edge = Math.max(5, (parseFloat(c.borderTopWidth) * r.width) / (n.offsetWidth || r.width) + 3);
    return x > r.left + edge && x < r.right - edge && y > r.top + edge && y < r.bottom - edge;
  }
  D.pointed = function (e) {
    var page = D.current().el,
      pile = document.elementsFromPoint(e.clientX, e.clientY),
      i = pile.indexOf(e.target);
    if (i < 0 || !page.contains(e.target)) return e.target;
    for (; i < pile.length && pile[i] !== page && page.contains(pile[i]); i++)
      if (!hollow(pile[i], e.clientX, e.clientY)) return pile[i];
    return e.target;
  };

  D.ed = {
    start: start,
    commit: commit,
    mode: setMode,
    cur: function () {
      return cur;
    },
    why: why,
    served: function () {
      return served;
    },
    save: save,
    discard: discard,
    box: boxOf,
    set: setWhole,
    twins: twins,
    depth: function () {
      return past.length;
    },
    tag: function (mark, picks) {
      if (past.length > mark) past[mark].picks = picks;
    },
    kids: {
      of: kidFrom,
      why: kidWhy,
      add: addBlank,
      drop: function (n) {
        if (cur) commit();
        return dropKid(n);
      },
      move: moveKid,
      copy: copyKid,
      cut: cut,
    },
    undo: function () {
      return go(past, future, "before");
    },
    beyond: function () {
      return beyond;
    },
    redo: function () {
      return go(future, past, "after");
    },
    bold: function () {
      document.execCommand("bold");
    },
    sup: function () {
      document.execCommand("superscript");
    },
    link: askLink,
    colour: colour,
    uncolour: uncolour,
    pages: {
      now: pagesNow,
      set: setPages,
      fresh: fresh,
      unsaved: unsavedOn,
      name: newName,
      noArchive: function () {
        return noArchive;
      },
    },
    audiences: audiences,
    mark: mark,
    split: split,
  };

  if (D.presenter) return;

  document.addEventListener("click", function (e) {
    var body = e.target.closest && e.target.closest("#nt .nt-body");
    if (!body || cur || sending || why() || document.body.classList.contains("v-nonotes")) return;
    var c = D.current(),
      key = c.name + "|" + c.lang + "|n",
      html = (D.notes && D.notes[c.name] && D.notes[c.name][c.lang]) || "";
    if (pend[key] && pend[key].clash) {
      showClash(pend[key]);
      return;
    }
    body.innerHTML = html || "<p><br></p>";
    begin("notes", body, { key: key, src: html });
  });
  function setMode(on) {
    if (!on && cur) commit();
    mode = on;
    document.body.classList.toggle("ed-mode", on);
  }
  document.addEventListener("deck:show", function () {
    emit();
  });
  addEventListener("beforeunload", function (e) {
    if (dirty().length) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  fetch("api/changes")
    .then(function (r) {
      if (!r.ok) throw 0;
      return r.json();
    })
    .then(function (j) {
      served = true;
      local = !!j.local;
      document.body.classList.toggle("ed-can", local);
      if (local) loadTaken();
    })
    .catch(function () {});
})();
