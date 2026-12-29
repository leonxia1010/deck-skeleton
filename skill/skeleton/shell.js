(function () {
  "use strict";
  var D = window.DECK,
    stage = document.getElementById("stage");
  D.presenter = window.name === "deck-pv:" + D.id;
  if (D.presenter) return;
  var Q = new URLSearchParams(location.search),
    PT_PER_PX = 0.5,
    startAt = location.hash;
  var view = "show",
    cameFromEdit = false,
    sels = [],
    picked = [],
    pickedOn = null,
    anchor = null,
    tab = 0,
    lastList = null,
    tipTimer,
    state = { unsaved: 0, failed: 0, pages: {} };
  function $(id) {
    return document.getElementById(id);
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function full() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }
  function has(c) {
    return document.body.classList.contains(c);
  }
  function ed() {
    return D.ed && D.ed.cur();
  }
  function typing() {
    var c = ed();
    return !!c && c.kind === "text";
  }
  function stop(e, keepDefault) {
    e.stopImmediatePropagation();
    if (!keepDefault) e.preventDefault();
  }
  function keep(b) {
    b.onmousedown = function (e) {
      e.preventDefault();
    };
    return b;
  }

  var top = el("div"),
    left = el("div"),
    status = el("div"),
    menu = el("div");
  top.id = "sh-top";
  left.id = "sh-left";
  status.id = "sh-status";
  menu.id = "sh-menu";
  left.tabIndex = 0;
  [top, left, status, menu].forEach(function (n) {
    document.body.appendChild(n);
  });

  D.viewport = function () {
    if (view !== "edit") return null;
    var pad = 22,
      nt = $("nt"),
      l = left.offsetWidth,
      t = top.offsetHeight,
      r = has("rv-open") ? $("rv").offsetWidth : 0;
    var b = status.offsetHeight + (nt && has("nt-open") ? nt.offsetHeight : 0);
    return {
      x: l + pad,
      y: t + pad,
      w: innerWidth - l - r - pad * 2,
      h: innerHeight - t - b - pad * 2,
    };
  };

  function openMenu(x, y, items) {
    menu.innerHTML = "";
    items.forEach(function (it) {
      var b = keep(el("button"));
      if (it[2] !== undefined) {
        var dot = el("i", "sh-dot");
        if (it[2]) dot.style.background = it[2];
        b.appendChild(dot);
      }
      b.appendChild(document.createTextNode(it[0]));
      if (typeof it[1] === "string") {
        b.setAttribute("disabled", "");
        if (it[1]) b.appendChild(el("span", "", "切片 " + it[1]));
      } else
        b.onclick = function () {
          if (it[1](b) !== true) closeMenu();
        };
      menu.appendChild(b);
    });
    menu.classList.add("open");
    menu.style.left = Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 8)) + "px";
  }
  function closeMenu() {
    menu.classList.remove("open");
  }
  function twice(label, again, run) {
    return [
      label,
      function (b) {
        if (b.armed) {
          run();
          return;
        }
        b.armed = true;
        b.lastChild.data = again;
        return true;
      },
    ];
  }
  function under(btn, items) {
    var r = btn.getBoundingClientRect();
    openMenu(r.left, r.bottom + 4, items);
  }
  document.addEventListener("mousedown", function (e) {
    if (!menu.contains(e.target)) closeMenu();
  });

  function todo(label, slice) {
    return { label: label, todo: slice };
  }
  var AUD_NAMES = { internal: "自己人", external: "客户" },
    AUDS = [];
  (D.versions || []).forEach(function (v) {
    if (AUDS.indexOf(v.audience) < 0) AUDS.push(v.audience);
  });
  function audName(a) {
    var v = (D.versions || []).filter(function (x) {
      return x.audience === a;
    })[0];
    return AUD_NAMES[a] || (v && (v.name.zh || v.id)) || a;
  }
  function whoName(who) {
    return who && who.length ? "只给" + who.map(audName).join("、") : "都给";
  }
  var WHO = [null].concat(
    AUDS.map(function (a) {
      return [a];
    }),
  );
  var ITEM = /^(LI|P)$/,
    ROW = /^TR$/;
  function heldKid(tags) {
    var c = ed(),
      n = D.ed.kids.of(c && c.kind === "text" ? c.el : one());
    return n && tags.test(n.tagName) ? n : null;
  }
  function addBelow(n) {
    var why = D.ed.kids.why(n);
    if (why) {
      tip(why);
      return;
    }
    select(null);
    D.ed.kids.add(n);
  }
  function drop(n) {
    var why = D.ed.kids.why(n, true);
    if (why) {
      tip(why);
      return;
    }
    if (
      sels.some(function (x) {
        return n.contains(x);
      })
    )
      select(null);
    var said = D.ed.kids.drop(n);
    if (said) say(said);
  }
  function kidCommands(tags, add, remove) {
    function held() {
      return !!heldKid(tags);
    }
    return [
      {
        label: add[0],
        title: add[1],
        run: function () {
          addBelow(heldKid(tags));
        },
        when: held,
      },
      {
        label: remove[0],
        title: remove[1],
        run: function () {
          drop(heldKid(tags));
        },
        when: held,
      },
    ];
  }
  function fmt(label, cls, run, title) {
    return { label: label, cls: cls, run: run, when: typing, title: title };
  }
  function press(id) {
    return function () {
      var b = $(id);
      if (b) b.click();
    };
  }
  function openRight(k, focus) {
    if (!D.right) return;
    fmKey = "";
    D.right.open(k);
    setTimeout(function () {
      D.fit();
      refresh();
      var i = focus && document.querySelector("#rv .ed-replace input");
      if (i) i.focus();
    }, 60);
  }
  function right(k) {
    return function () {
      openRight(k);
    };
  }
  function relayout() {
    setTimeout(function () {
      D.fit();
      refresh();
    }, 60);
  }
  function toggleRight(k) {
    if (has("rv-open")) {
      $("rvb").click();
      relayout();
    } else openRight(k);
  }
  function toggleNotes() {
    if (D.setNotes) D.setNotes(!has("nt-open"));
    relayout();
  }
  function toggleGuides() {
    document.body.classList.toggle("guides");
  }
  function back(run) {
    var p =
      Array.isArray(run) &&
      run.filter(function (x) {
        return x.picks;
      })[0];
    if (p) reselect(p.picks);
  }
  function undo() {
    var run = D.ed.undo(),
      b = D.ed.beyond();
    if (!run)
      say(
        b === "pages"
          ? "再往前的页面操作已经保存了，到改动历史里撤（⌘F）"
          : b
            ? "再往前的换图和加删已经保存了，到「改动历史」里撤（⌘F）"
            : "没有可以撤销的",
      );
    else back(run);
  }
  function redo() {
    var run = D.ed.redo();
    if (!run) tip("没有可以重做的");
    else back(run);
  }
  var colours = Object.keys(D.colors || {});
  function pickColour(btn) {
    under(
      btn,
      colours
        .map(function (name) {
          return [
            name,
            function () {
              D.ed.colour(name);
            },
            D.colors[name],
          ];
        })
        .concat([
          [
            "去掉颜色",
            function () {
              D.ed.uncolour();
            },
            "",
          ],
        ]),
    );
  }
  var FILLS = colours
    .map(function (name) {
      return [name, D.colors[name], "var(--" + name + ")"];
    })
    .concat([
      ["白", "#ffffff", "#ffffff"],
      ["浅灰", "#f2f2f2", "#f2f2f2"],
      ["无填充", "", "transparent"],
    ]);
  function fills() {
    var c = ed();
    return (c && c.kind === "text" ? [c.el] : sels).filter(function (node) {
      return (
        D.current().el.contains(node) &&
        node.hasAttribute("data-e") &&
        node.tagName !== "IMG" &&
        !node.closest("svg,[data-chart]") &&
        !(node.tagName !== "TABLE" && node.closest("table"))
      );
    });
  }
  function fillWith(nodes, v) {
    var mark = D.ed.depth(),
      changed = 0,
      short = false;
    nodes.forEach(function (node) {
      var twins = D.ed.twins(node);
      [node].concat(twins).forEach(function (n) {
        var before = D.ed.box(n);
        n.style.background = v;
        if (D.ed.box(n) !== before)
          D.ed.set("box", n, D.ed.box(n), before, { tied: changed++ > 0 });
      });
      if (twins.length < D.langs.length - 1) short = true;
    });
    if (changed && sels.length) D.ed.tag(mark, refs());
    if (changed && short) say("另一种语言那页对不上这一个，只换了这一页，记进了「待同步」");
  }
  function pickFill(btn) {
    var nodes = fills();
    under(
      btn,
      FILLS.map(function (f) {
        return [
          f[0],
          function () {
            fillWith(nodes, f[2]);
          },
          f[1],
        ];
      }).concat([["更多颜色…", right("fm")]]),
    );
  }
  function pickAlign(btn) {
    under(
      btn,
      [
        ["左对齐", "l"],
        ["水平居中", "cx"],
        ["右对齐", "r"],
        ["顶对齐", "t"],
        ["垂直居中", "cy"],
        ["底对齐", "b"],
        ["横向等距", "dx"],
        ["纵向等距", "dy"],
      ].map(function (a) {
        return [
          a[0],
          /^d/.test(a[1]) && sels.length < 3
            ? ""
            : function () {
                align(a[1]);
              },
        ];
      }),
    );
  }
  var TABS = [
    [
      "开始",
      [
        [
          "撤销",
          [
            { label: "↶ 撤销", title: "撤销（⌘Z）", run: undo },
            { label: "↷ 重做", title: "重做（⇧⌘Z）", run: redo },
          ],
        ],
        [
          "页",
          [
            { label: "新建页", title: "在这一页后面新建一页（缩略图栏里按回车）", run: newPageDlg },
            {
              label: "复制页",
              title: "复制选中的页，放在后面（缩略图栏里 ⌘D）",
              run: function () {
                copyPages();
              },
            },
            {
              label: "隐藏页",
              title: "放映和导出时跳过选中的页，再点一次取消隐藏",
              run: function () {
                hidePages();
              },
              on: function () {
                return chosen().every(hiddenPage);
              },
            },
            { label: "版式", run: right("fm") },
          ],
        ],
        [
          "字",
          [
            fmt(
              "B",
              "sh-b",
              function () {
                D.ed.bold();
              },
              "加粗（⌘B）",
            ),
            fmt(
              "x²",
              "",
              function () {
                D.ed.sup();
              },
              "上标",
            ),
            fmt(
              "链接",
              "",
              function () {
                D.ed.link();
              },
              "给选中的字加链接",
            ),
          ].concat(colours.length ? [fmt("A 颜色 ▾", "", pickColour, "给选中的字上色")] : []),
        ],
        [
          "填充",
          [
            {
              label: "填充 ▾",
              title: "给选中的框、卡片或一段字换底色",
              run: pickFill,
              when: function () {
                return fills().length > 0;
              },
            },
          ],
        ],
        [
          "对齐",
          [
            {
              label: "对齐 ▾",
              title: "选中两样以上：靠左、靠右、居中；三样以上能等距",
              run: pickAlign,
              when: function () {
                return sels.length >= 2;
              },
            },
          ],
        ],
        [
          "段落",
          kidCommands(
            ITEM,
            ["加一条", "在这一条下面加一条。打字时按回车也行"],
            ["删这一条", "删掉这一条。选中它按 Delete 也行"],
          ),
        ],
        [
          "给谁看",
          WHO.map(function (who) {
            return {
              label: whoName(who),
              title: "选中的页或块" + (who ? whoName(who) + "看" : "每个版本都有"),
              run: function () {
                markOn(forTarget(), who);
              },
              when: function () {
                return !!forTarget();
              },
              off: "先选中一块，或在左边选中一页",
              on: function () {
                return sameFor(forNow(forTarget()), who);
              },
            };
          }).concat([
            {
              label: "两版分开写",
              title: "选中的这一块分成两份，两个版本各写各的",
              run: splitIt,
              when: canSplit,
              off:
                AUDS.length === 2
                  ? "先在页面上选中一块"
                  : "两版分开写只在 deck.json 里正好两类人时能用",
            },
          ]),
        ],
        [
          "查找",
          [
            {
              label: "查找替换",
              title: "查找替换（⌘F）",
              run: function () {
                openRight("hi", true);
              },
            },
          ],
        ],
      ],
    ],
    [
      "插入",
      [
        ["页", [{ label: "新建页", run: newPageDlg }]],
        [
          "图片",
          [
            {
              label: "换图",
              title: "选中一张图再点；双击图片也行",
              run: function () {
                var n = one();
                if (!n || n.tagName !== "IMG") tip("先点一下要换的那张图");
                else if (ownImage(n)) pickImage(n);
              },
            },
          ],
        ],
        [
          "表格",
          kidCommands(ROW, ["加一行", "在点着的这一行下面加一行"], ["删一行", "删掉点着的这一行"]),
        ],
        ["图表", [{ label: "改数", run: right("fm") }]],
      ],
    ],
    [
      "设计",
      [
        [
          "风格",
          [
            { label: "换一套风格", run: right("st") },
            { label: "配色字号", run: right("st") },
          ],
        ],
        [
          "版面",
          [
            {
              label: "出血线",
              run: toggleGuides,
              on: function () {
                return has("guides");
              },
            },
            {
              label: "母版",
              run: press("mb"),
              on: function () {
                return has("m-mode");
              },
            },
          ],
        ],
      ],
    ],
    [
      "切换",
      [
        ["转场", [{ label: "这一页的转场", run: right("fm") }, todo("整份的默认转场", "13")]],
        ["逐项出现", [{ label: "标出现的顺序", run: right("fm") }]],
      ],
    ],
    [
      "放映",
      [
        [
          "开始放映",
          [
            {
              label: "从头放",
              title: "从头放映（⇧⌘↩）",
              run: function () {
                play(true);
              },
            },
            {
              label: "从这一页放",
              title: "从这一页放映（⌘↩）",
              run: function () {
                play(false);
              },
            },
          ],
        ],
        [
          "讲的人",
          [
            {
              label: "讲者视图",
              run: function () {
                var b = document.querySelector("#nt .nt-btn");
                if (b) b.click();
              },
              when: function () {
                return !!$("nt");
              },
            },
          ],
        ],
      ],
    ],
    [
      "审阅",
      [
        [
          "对比",
          [
            {
              label: "新旧版对比",
              title: "这一页换成旧版看一眼，再点换回来",
              run: function () {
                D.compareOld();
              },
              when: function () {
                return !!D.compare;
              },
            },
          ],
        ],
        [
          "批注",
          [
            {
              label: "新建批注",
              title: "新建批注（⇧⌘M）。选中了东西就挂在它上面；没选就点页面上一处或拖一个框（C）",
              run: function () {
                D.newComment();
              },
              on: function () {
                return has("rv-pick");
              },
            },
            {
              label: "批注栏",
              title: "显示或收起右栏",
              run: function () {
                toggleRight("rv");
              },
              on: function () {
                return has("rv-open");
              },
            },
          ],
        ],
        ["历史", [{ label: "改动历史和存档", run: right("hi") }]],
        [
          "合稿",
          [
            { label: "收稿", run: right("in") },
            { label: "交给同事", run: handDlg },
          ],
        ],
      ],
    ],
    [
      "视图",
      [
        [
          "视图",
          [
            {
              label: "编辑",
              on: function () {
                return true;
              },
              run: function () {},
            },
            { label: "总览", title: "总览（O）", run: press("ovb") },
            {
              label: "放映",
              title: "从这一页放映（⌘↩）",
              run: function () {
                play(false);
              },
            },
          ],
        ],
        [
          "显示",
          [
            {
              label: "讲稿栏",
              title: "讲稿栏（N）",
              run: toggleNotes,
              on: function () {
                return has("nt-open");
              },
              when: function () {
                return !!$("ntb");
              },
            },
            {
              label: "右栏",
              title: "显示或收起右栏",
              run: function () {
                toggleRight("rv");
              },
              on: function () {
                return has("rv-open");
              },
            },
            {
              label: "出血线",
              title: "出血线（G）",
              run: toggleGuides,
              on: function () {
                return has("guides");
              },
            },
          ],
        ],
        ["帮助", [{ label: "快捷键", title: "快捷键说明（?）", run: help }]],
      ],
    ],
  ];
  function button(c) {
    var b = keep(
      el(
        "button",
        "sh-cmd" + (c.cls ? " " + c.cls : "") + (c.todo != null ? " sh-todo" : ""),
        c.label,
      ),
    );
    b.title =
      c.todo != null ? "还没做" + (c.todo ? "（切片 " + c.todo + "）" : "") : c.title || c.label;
    b.onclick = function () {
      if (c.todo != null) {
        tip("「" + c.label + "」还没做" + (c.todo ? "，在切片 " + c.todo : ""));
        return;
      }
      if (b.hasAttribute("disabled")) return;
      c.run(b);
      setTimeout(refresh, 0);
    };
    b._c = c;
    return b;
  }

  var title = el("div", "sh-title"),
    tabs = el("div", "sh-tabs"),
    ribbon = el("div", "sh-ribbon");
  var nameEl = el("span", "sh-name"),
    saveB = keep(el("button", "sh-pill", "保存")),
    saveEl = keep(el("button", "sh-save", "已保存"));
  var who = el("input"),
    verP = el("button", "sh-pill"),
    langP = el("button", "sh-pill");
  var undoB = keep(el("button", "sh-icon", "↶")),
    redoB = keep(el("button", "sh-icon", "↷")),
    goB = el("button", "sh-pill sh-go", "▶ 放映");
  who.placeholder = "你的名字";
  who.title = "改动记录里写是谁改的。记在这台电脑的浏览器里";
  try {
    who.value = localStorage.getItem("deck-editor-name") || "";
  } catch (e) {}
  who.onchange = function () {
    try {
      localStorage.setItem("deck-editor-name", who.value.trim().slice(0, 40));
    } catch (e) {}
  };
  who.onkeydown = function (e) {
    if (e.key === "Enter" || e.key === "Escape") who.blur();
  };
  saveB.title = "保存（⌘S）：没保存的改动写进文件";
  saveB.onclick = function () {
    D.ed.save();
  };
  saveEl.onclick = function () {
    under(saveEl, [
      [
        "保存　⌘S",
        state.unsaved
          ? function () {
              D.ed.save();
            }
          : "",
      ],
      state.unsaved
        ? twice(
            "放弃 " + state.unsaved + " 处没保存的改动",
            "再点一次：这 " + state.unsaved + " 处改动就没了",
            function () {
              D.ed.discard();
              select(null);
            },
          )
        : ["放弃没保存的改动", ""],
    ]);
  };
  verP.title = "换给谁看（V）";
  verP.onclick = function () {
    if ($("verb")) $("verb").click();
    refresh();
  };
  langP.onclick = function () {
    if ($("lang")) $("lang").click();
  };
  undoB.title = "撤销（⌘Z）";
  undoB.onclick = undo;
  redoB.title = "重做（⇧⌘Z）";
  redoB.onclick = redo;
  goB.title = "从这一页放映（⌘↩）";
  goB.onclick = function () {
    play(false);
  };
  var handB = el("button", "sh-pill", "交给同事"),
    exportB = el("button", "sh-pill", "导出");
  handB.onclick = handDlg;
  exportB.onclick = exportDlg;
  exportB.style.display = "none";
  [
    nameEl,
    saveB,
    saveEl,
    undoB,
    redoB,
    el("span", "sh-gap"),
    who,
    verP,
    langP,
    handB,
    exportB,
    goB,
  ].forEach(function (n) {
    title.appendChild(n);
  });
  TABS.forEach(function (tb, k) {
    var b = el("button", "", tb[0]);
    b.onclick = function () {
      tab = k;
      drawRibbon();
    };
    tabs.appendChild(b);
  });
  [title, tabs, ribbon].forEach(function (n) {
    top.appendChild(n);
  });
  function drawRibbon() {
    [].forEach.call(tabs.children, function (b, k) {
      b.classList.toggle("on", k === tab);
    });
    ribbon.innerHTML = "";
    TABS[tab][1].forEach(function (g) {
      var box = el("div", "sh-group"),
        row = el("div", "sh-cmds");
      g[1].forEach(function (c) {
        row.appendChild(button(c));
      });
      box.appendChild(row);
      box.appendChild(el("div", "sh-gname", g[0]));
      ribbon.appendChild(box);
    });
    refresh();
  }

  var pageEl = el("span"),
    pickEl = el("span"),
    tipEl = el("span", "sh-tip"),
    notesB = el("button", "sh-chk", "讲稿栏"),
    rightB = el("button", "sh-chk", "批注"),
    seg = el("span", "sh-seg"),
    zoomEl = el("span", "sh-zoom");
  var vEdit = el("button", "on", "编辑"),
    vOv = el("button", "", "总览"),
    vShow = el("button", "", "放映"),
    helpB = el("button", "sh-help", "? 快捷键");
  notesB.title = "显示或收起页面下面的讲稿栏（N）";
  notesB.onclick = toggleNotes;
  rightB.title = "显示或收起右栏";
  rightB.onclick = function () {
    toggleRight("rv");
  };
  vEdit.title = "现在在编辑视图";
  vOv.title = "总览：所有页排在一起（O）";
  vOv.onclick = press("ovb");
  vShow.title = "从这一页放映（⌘↩），Esc 回来";
  vShow.onclick = function () {
    play(false);
  };
  zoomEl.title = "缩放：适应窗口，跟着窗口大小变。100% 是转成 PPT 后的实际大小";
  helpB.title = "快捷键说明（?）";
  helpB.onclick = function (e) {
    e.stopPropagation();
    help();
  };
  [vEdit, vOv, vShow].forEach(function (b) {
    seg.appendChild(b);
  });
  [
    pageEl,
    pickEl,
    tipEl,
    el("span", "sh-gap"),
    notesB,
    rightB,
    el("i", "sh-sep"),
    seg,
    el("i", "sh-sep"),
    zoomEl,
    helpB,
  ].forEach(function (n) {
    status.appendChild(n);
  });
  function say(msg) {
    tip(msg);
    D.toast(msg, 3500);
  }
  function tip(msg) {
    clearTimeout(tipTimer);
    tipEl.textContent = msg;
    tipTimer = setTimeout(function () {
      tipEl.textContent = "";
    }, 4000);
  }

  function ph(label, slice, name, cls) {
    var b = keep(el("button", "sh-ph" + (cls ? " " + cls : ""), label));
    b.title = "还没做（切片 " + slice + "）";
    b.onclick = function () {
      tip("「" + (name || label) + "」还没做，在切片 " + slice);
    };
    return b;
  }
  function sec(into, name, slice) {
    var g = el("div", "sh-sec"),
      h = el("div", "sh-sec-h", name);
    if (slice) h.appendChild(el("i", "", "切片 " + slice));
    g.appendChild(h);
    into.appendChild(g);
    return g;
  }
  function row(into, label, nodes) {
    var r = el("div", "sh-row");
    if (label) r.appendChild(el("span", "sh-lab", label));
    [].concat(nodes).forEach(function (n) {
      r.appendChild(n);
    });
    into.appendChild(r);
    return r;
  }
  function choice(labels, slice, name) {
    var box = el("span", "sh-choice");
    labels.forEach(function (l, k) {
      var b = ph(l, slice, name + "：" + l);
      if (!k) b.classList.add("on");
      box.appendChild(b);
    });
    return box;
  }
  function hint(into, text) {
    into.appendChild(el("p", "sh-hint", text));
  }
  function brief(n, len) {
    var s = (n.textContent || "").replace(/\s+/g, " ").trim();
    return s ? (s.length > len ? s.slice(0, len) + "…" : s) : "（空）";
  }
  function forWhom(target) {
    var box = el("span", "sh-choice"),
      now = forNow(target);
    WHO.forEach(function (who) {
      var b = keep(el("button", "sh-opt" + (sameFor(now, who) ? " on" : ""), whoName(who)));
      b.onclick = function () {
        markOn(target, who);
        if (D.right) D.right.redraw();
      };
      box.appendChild(b);
    });
    return box;
  }

  function cssPx(name) {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--" + name));
  }
  D.snapLines = {
    x: function () {
      var b = cssPx("bleed-x");
      return [b, 960, 1920 - b];
    },
    y: function () {
      return [
        cssPx("title-top"),
        cssPx("body-top"),
        cssPx("body-bottom"),
        cssPx("foot-top"),
        cssPx("foot-bottom"),
        540,
      ];
    },
  };
  D.snap = function (start, size, lines) {
    var best = null;
    lines.forEach(function (line) {
      (size ? [0, size / 2, size] : [0]).forEach(function (off) {
        var d = line - (start + off);
        if (Math.abs(d) <= 6 && (best === null || Math.abs(d) < Math.abs(best))) best = d;
      });
    });
    return best === null ? start : start + best;
  };
  function zoom() {
    var page = D.current().el;
    return page.getBoundingClientRect().width / page.offsetWidth;
  }
  function toSlide(a) {
    var o = D.current().el.getBoundingClientRect(),
      k = zoom();
    return { x: (a.left - o.left) / k, y: (a.top - o.top) / k, w: a.width / k, h: a.height / k };
  }
  function onSlide(node) {
    return toSlide(node.getBoundingClientRect());
  }
  function boxed(n) {
    var page = D.current().el;
    return (
      !!n &&
      n !== page &&
      page.contains(n) &&
      n.hasAttribute("data-e") &&
      getComputedStyle(n).position === "absolute"
    );
  }
  function movable(node) {
    var page = D.current().el;
    for (var n = node; n && n !== page && page.contains(n); n = n.parentElement)
      if (boxed(n)) {
        while (boxed(n.parentElement) && wraps(n.parentElement, n)) n = n.parentElement;
        return n;
      }
    return null;
  }
  function wraps(outer, inner) {
    var a = outer.getBoundingClientRect(),
      b = inner.getBoundingClientRect();
    return (
      Math.abs(a.left - b.left) < 2 &&
      Math.abs(a.top - b.top) < 2 &&
      Math.abs(a.width - b.width) < 2 &&
      Math.abs(a.height - b.height) < 2
    );
  }
  var CANNOT_MOVE = "这个东西是跟着版式排的，位置和大小拖不了。要动就写一条批注让 AI 改";
  var LIFTED = "这个框里的几样东西原地定住了，以后各动各的，不再自动往下排";
  function stuck(n) {
    if (n.tagName === "LI") return "列表里的一条不单独动，动的是整个列表";
    if (/^(TR|TD|TH|THEAD|TBODY|TFOOT|CAPTION)$/.test(n.tagName))
      return "表格里的一行一格不单独动，动的是整张表";
    if (n.parentElement.closest("[data-t]")) return "一段字里的一部分不单独动，动的是这一整段";
    if (
      (getComputedStyle(n).display === "inline" && !/^(img|svg|video|canvas)$/i.test(n.tagName)) ||
      [].some.call(n.parentNode.childNodes, function (c) {
        return c.nodeType === 3 && c.data.trim();
      })
    )
      return "夹在一行字中间的不单独动，动的是外面这一块";
    return n.hasAttribute("data-e") ? "" : "动的是它所在的框";
  }
  function mover(node) {
    var page = D.current().el,
      m = node,
      why = "";
    for (var n = node; n && n !== page && page.contains(n); n = n.parentElement) {
      if (boxed(n))
        return m !== n && wraps(n, m) ? { node: movable(n), why: "" } : { node: m, why: why };
      var r = stuck(n);
      if (r) {
        m = n.parentElement;
        why = r;
      }
    }
    return null;
  }
  function isLine(n) {
    return n.hasAttribute("data-t");
  }
  function media(n) {
    return /^(img|svg|video|canvas|table)$/i.test(n.tagName) || n.hasAttribute("data-chart");
  }
  function level(n) {
    return !n.matches(".slide > .body") && (boxed(n) || (n.hasAttribute("data-e") && media(n)));
  }
  function outer(n) {
    for (
      var x = n.parentElement, page = D.current().el;
      x && x !== page && page.contains(x);
      x = x.parentElement
    )
      if (level(x)) return x;
    return null;
  }
  function solid(n) {
    var c = getComputedStyle(n);
    return (
      c.backgroundImage !== "none" ||
      !/^(transparent|rgba\(.*, 0\))$/.test(c.backgroundColor) ||
      ["Top", "Right", "Bottom", "Left"].some(function (s) {
        return parseFloat(c["border" + s + "Width"]) > 0 && c["border" + s + "Style"] !== "none";
      })
    );
  }
  function ink(n) {
    var g = document.createRange();
    g.selectNodeContents(n);
    var r = g.getBoundingClientRect();
    return r.width || r.height ? r : n.getBoundingClientRect();
  }
  function hull(rs) {
    rs = rs.filter(function (r) {
      return r.width || r.height;
    });
    if (!rs.length) return null;
    var l = Math.min.apply(
        null,
        rs.map(function (r) {
          return r.left;
        }),
      ),
      t = Math.min.apply(
        null,
        rs.map(function (r) {
          return r.top;
        }),
      );
    var r = Math.max.apply(
        null,
        rs.map(function (q) {
          return q.right;
        }),
      ),
      b = Math.max.apply(
        null,
        rs.map(function (q) {
          return q.bottom;
        }),
      );
    return { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t };
  }
  function frame(n) {
    if (isLine(n)) return solid(n) ? n.getBoundingClientRect() : ink(n);
    return (
      hull(
        [n].concat([].slice.call(n.querySelectorAll("[data-e],[data-add]"))).map(function (x) {
          return x.getBoundingClientRect();
        }),
      ) || n.getBoundingClientRect()
    );
  }
  function seen(n) {
    if (isLine(n) || media(n) || solid(n)) return frame(n);
    var rs = [];
    [].forEach.call(n.querySelectorAll("*"), function (x) {
      var up = x.parentElement.closest("[data-t],svg,[data-chart]");
      if (up && n.contains(up)) return;
      if (isLine(x)) rs.push(frame(x));
      else if (media(x) || solid(x)) rs.push(x.getBoundingClientRect());
    });
    return hull(rs) || frame(n);
  }
  function near(r, e) {
    return (
      e.clientX >= r.left - 4 &&
      e.clientX <= r.right + 4 &&
      e.clientY >= r.top - 4 &&
      e.clientY <= r.bottom + 4
    );
  }
  function chain(on, e) {
    var page = D.current().el,
      list = [],
      n,
      u = on.closest("[data-t]");
    for (n = on; n && n !== page && page.contains(n); n = n.parentElement)
      if (level(n) && !(isLine(n) && !near(frame(n), e))) list.unshift(n);
    if (u && page.contains(u) && list.indexOf(u) < 0 && near(frame(u), e)) list.push(u);
    else if (
      !u &&
      on !== page &&
      on !== list[list.length - 1] &&
      on.hasAttribute("data-e") &&
      solid(on) &&
      !on.querySelector("[data-t]")
    )
      list.push(on);
    return list.filter(function (x) {
      return !x.closest("[data-gone]") && shown(x);
    });
  }
  function inSel(e) {
    return (
      sels.filter(function (n) {
        return document.body.contains(n) && near(frame(n), e);
      })[0] || null
    );
  }
  function target(e) {
    var page = D.current().el;
    if (!page.contains(e.target)) return null;
    var held = sels.length > 1 && !e.shiftKey && inSel(e);
    if (held)
      return {
        tap: "pick",
        it: held,
        move: sels.map(function (n) {
          return { node: n, alone: true };
        }),
      };
    var list = e.target === page ? [] : chain(D.pointed(e), e);
    if (!list.length) return null;
    var top = list[0],
      deep = list[list.length - 1],
      u = isLine(deep) ? deep : null,
      i = one() ? list.indexOf(one()) : -1;
    if (e.shiftKey)
      return {
        tap: "toggle",
        list: list,
        u: u,
        move: [],
        lasso: !u && !media(deep) && !solid(deep),
      };
    if (list.length === 1 && u)
      return { tap: "type", u: u, move: [{ node: u, alone: one() === u }] };
    var mine = typing() ? [ed().el] : sels,
      blk = u && outer(u);
    if (
      blk &&
      list.indexOf(blk) >= 0 &&
      mine.length &&
      mine.indexOf(u) < 0 &&
      mine.every(function (n) {
        return isLine(n) && outer(n) === blk;
      })
    )
      return { tap: typing() ? "type" : "pick", it: u, u: u, move: [{ node: u, alone: true }] };
    if (i >= 0)
      return {
        tap: i < list.length - 1 ? "pick" : u ? "type" : "keep",
        it: list[i + 1],
        u: u,
        move: [{ node: one(), alone: true }],
      };
    if (!u && !media(deep) && !solid(deep))
      return { tap: "pick", it: top, anchor: null, lasso: true, move: [] };
    return { tap: "pick", it: top, anchor: u, move: [{ node: top }] };
  }
  function snap(n) {
    return [n, D.ed.box(n), n.getAttribute("style")];
  }
  function flows(c) {
    return !/absolute|fixed/.test(getComputedStyle(c).position) && c.getClientRects().length > 0;
  }
  function lift(x) {
    var levels = [],
      pins = [],
      n;
    if (getComputedStyle(x).position !== "absolute")
      for (n = x.parentElement; n; n = boxed(n) ? null : n.parentElement) levels.unshift(n);
    levels.forEach(function (lv) {
      var stretched = /flex|grid/.test(getComputedStyle(lv).display);
      [].filter.call(lv.children, flows).forEach(function (c) {
        var mark = (levels.indexOf(c) < 0 && [].filter.call(c.children, flows)[0]) || c,
          w = parseFloat(getComputedStyle(c).width);
        pins.push({
          el: c,
          mark: mark,
          at: onSlide(mark),
          h: stretched ? onSlide(c).h : null,
          w: Math.ceil(Math.round((isNaN(w) ? onSlide(c).w : w) * 100) / 100),
        });
      });
    });
    if (
      pins.some(function (p) {
        return !p.el.hasAttribute("data-e");
      })
    )
      return "这个框里有刚加的、还没保存的东西，先保存（⌘S）再单独挪";
    var tall = levels.map(function (lv) {
      return onSlide(lv).h;
    });
    var list = levels
      .concat(
        pins.map(function (p) {
          return p.el;
        }),
      )
      .filter(function (m) {
        return m !== x;
      })
      .concat([x])
      .map(snap);
    pins.forEach(function (p) {
      var s = p.el.style;
      s.position = "absolute";
      s.left = s.top = "0px";
      s.width = p.w + "px";
    });
    pins.forEach(function (p) {
      var now = onSlide(p.mark);
      nudge(p.el, "left", p.at.x - now.x);
      nudge(p.el, "top", p.at.y - now.y);
      if (p.h !== null) nudge(p.el, "height", p.h - onSlide(p.el).h);
    });
    levels.forEach(function (lv, i) {
      nudge(lv, "height", tall[i] - onSlide(lv).h);
    });
    if (pins.length) say(LIFTED);
    return list;
  }
  function take(node) {
    var m = mover(node);
    if (!m) {
      say(CANNOT_MOVE);
      return null;
    }
    if (m.why) tip(m.why);
    var list = lift(m.node);
    if (typeof list === "string") {
      say(list);
      return null;
    }
    return { list: list, show: m.node === node || wraps(m.node, node) ? node : m.node };
  }
  function grab(node) {
    var target = movable(node);
    if (!target) {
      say(CANNOT_MOVE);
      return null;
    }
    var same = target === node || wraps(target, node);
    if (!same && target.matches(".slide > .body"))
      say("这一块没有自己的位置，动的是整个内容区。要单独挪，写一条批注让 AI 给它定位置");
    else if (!same) tip("动的是它所在的框");
    return { list: [snap(target)], show: same ? node : target };
  }
  function gather(items) {
    var got = [],
      all = [],
      targets = [];
    for (var i = 0; i < items.length; i++) {
      var g = items[i].alone ? take(items[i].node) : grab(items[i].node);
      if (!g) {
        got.reverse().forEach(function (x) {
          restore(x.list);
        });
        return null;
      }
      got.push(g);
    }
    got.forEach(function (g) {
      g.list.forEach(function (s) {
        if (
          !all.some(function (a) {
            return a[0] === s[0];
          })
        )
          all.push(s);
      });
    });
    var each = got.map(function (g) {
      return g.list[g.list.length - 1][0];
    });
    each.forEach(function (x) {
      if (targets.indexOf(x) < 0) targets.push(x);
    });
    return {
      all: all,
      each: each,
      lists: got.map(function (g) {
        return g.list.map(function (s) {
          return s[0];
        });
      }),
      shown: got.map(function (g) {
        return g.show;
      }),
      targets: targets.filter(function (x) {
        return !targets.some(function (y) {
          return y !== x && y.contains(x);
        });
      }),
    };
  }
  function settle(list, joinLast, targets) {
    var last = list[list.length - 1],
      first = true,
      moved = [];
    list.forEach(function (t) {
      var now = D.ed.box(t[0]);
      if (now === t[1]) return;
      D.ed.set("box", t[0], now, t[1], { joinLast: joinLast && t === last, tied: !first });
      first = false;
      moved.push(t[0]);
    });
    (targets || [last[0]])
      .filter(function (n) {
        return moved.indexOf(n) >= 0;
      })
      .some(warn);
  }
  function restore(list) {
    list.forEach(function (t) {
      if (t[2] === null) t[0].removeAttribute("style");
      else t[0].setAttribute("style", t[2]);
    });
  }
  function nudge(node, prop, by) {
    if (Math.abs(by) < 0.5) return;
    var now = parseFloat(getComputedStyle(node)[prop]);
    node.style[prop] =
      Math.round(
        (isNaN(now)
          ? prop === "left"
            ? node.offsetLeft
            : prop === "top"
              ? node.offsetTop
              : prop === "width"
                ? node.offsetWidth
                : node.offsetHeight
          : now) + by,
      ) + "px";
  }
  function reshape(node, to) {
    var now = onSlide(node);
    nudge(node, "left", to.x - now.x);
    nudge(node, "top", to.y - now.y);
    nudge(node, "width", to.w - now.w);
    nudge(node, "height", to.h - now.h);
    now = onSlide(node);
    if (Math.abs(to.w - now.w) > 1) nudge(node, "width", to.w - now.w);
    if (Math.abs(to.h - now.h) > 1) nudge(node, "height", to.h - now.h);
  }
  function reshaped(node, change, joinLast) {
    var g = take(node);
    if (!g) return;
    change(g.list[g.list.length - 1][0]);
    settle(g.list, joinLast);
    if (g.show !== node) select(g.show);
    placeBox();
  }
  function moveAll(change) {
    var mark = D.ed.depth(),
      picks = refs(),
      g = gather(
        sels.map(function (n) {
          return { node: n, alone: true };
        }),
      );
    if (!g) return;
    var was = g.each.map(onSlide);
    change(g);
    var moved = g.each.filter(function (x, j) {
      var a = was[j],
        b = onSlide(x);
      return (
        Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) >= 0.5
      );
    });
    var held = [].concat.apply(
      [],
      g.lists.filter(function (list) {
        return list.some(function (n) {
          return moved.indexOf(n) >= 0;
        });
      }),
    );
    restore(
      g.all.filter(function (t) {
        return held.indexOf(t[0]) < 0;
      }),
    );
    settle(
      g.all.filter(function (t) {
        return held.indexOf(t[0]) >= 0;
      }),
      false,
      g.targets,
    );
    D.ed.tag(mark, picks);
    placeBox();
  }
  function nudgeAll(dx, dy) {
    moveAll(function (g) {
      g.targets.forEach(function (x) {
        var to = onSlide(x);
        to.x += dx;
        to.y += dy;
        reshape(x, to);
        fit(x);
      });
    });
  }
  function align(a) {
    var X = /^(l|cx|r|dx)$/.test(a),
      key = X ? "x" : "y",
      len = X ? "w" : "h",
      spread = a === "dx" || a === "dy";
    if (sels.length < (spread ? 3 : 2)) return;
    moveAll(function (g) {
      var rs = sels.map(function (n, j) {
          return { to: g.each[j], r: toSlide(seen(n)) };
        }),
        done = [];
      var lo = Math.min.apply(
          null,
          rs.map(function (p) {
            return p.r[key];
          }),
        ),
        hi = Math.max.apply(
          null,
          rs.map(function (p) {
            return p.r[key] + p.r[len];
          }),
        );
      function shove(p, d) {
        if (done.indexOf(p.to) >= 0 || Math.abs(d) < 0.5) return;
        done.push(p.to);
        var to = onSlide(p.to);
        to[key] += d;
        reshape(p.to, to);
        fit(p.to);
      }
      if (spread) {
        rs.sort(function (p, q) {
          return p.r[key] - q.r[key];
        });
        var gap =
            (hi -
              lo -
              rs.reduce(function (sum, p) {
                return sum + p.r[len];
              }, 0)) /
            (rs.length - 1),
          at = lo;
        rs.forEach(function (p) {
          shove(p, at - p.r[key]);
          at += p.r[len] + gap;
        });
      } else
        rs.forEach(function (p) {
          shove(
            p,
            /^(l|t)$/.test(a)
              ? lo - p.r[key]
              : /^(r|b)$/.test(a)
                ? hi - p.r[key] - p.r[len]
                : (lo + hi - p.r[len]) / 2 - p.r[key],
          );
        });
    });
  }
  function room(x) {
    var box = outer(x) || x.closest(".slide > .body"),
      b = D.snapLines.x();
    return box ? onSlide(box) : { x: b[0], w: b[2] - b[0] };
  }
  function fit(x) {
    var lim = room(x),
      r = onSlide(x),
      s = toSlide(seen(x)),
      c = getComputedStyle(x),
      had = x.getAttribute("style");
    if (r.x >= lim.x - 0.5 && r.x + r.w <= lim.x + lim.w + 0.5) return;
    var inked = !media(x) && !solid(x),
      padL = inked ? parseFloat(c.paddingLeft) + parseFloat(c.borderLeftWidth) : 0,
      padR = inked ? parseFloat(c.paddingRight) + parseFloat(c.borderRightWidth) + 1 : 0;
    var l = Math.max(r.x, Math.min(lim.x, s.x - padL)),
      rr = Math.min(r.x + r.w, Math.max(lim.x + lim.w, s.x + s.w + padR));
    if (c.textAlign === "center") {
      var mid = s.x + s.w / 2,
        half = Math.max(Math.min(mid - l, rr - mid), (s.w + padL + padR) / 2);
      l = mid - half;
      rr = mid + half;
    }
    reshape(x, { x: l, y: r.y, w: rr - l, h: r.h });
    var now = toSlide(seen(x));
    nudge(x, "left", s.x - now.x);
    now = toSlide(seen(x));
    if (Math.abs(now.x - s.x) > 1 || Math.abs(now.w - s.w) > 1 || Math.abs(now.h - s.h) > 1) {
      if (had === null) x.removeAttribute("style");
      else x.setAttribute("style", had);
    }
  }
  function warn(node) {
    var a = onSlide(node),
      page = D.current().el,
      slack = Math.max(1, parseFloat(getComputedStyle(node).fontSize) / 2);
    if (a.x + a.w <= 0 || a.y + a.h <= 0 || a.x >= page.offsetWidth || a.y >= page.offsetHeight) {
      say("挪到页面外面了，放映和导出都看不见。⌘Z 撤回");
      return true;
    }
    if (
      node.tagName !== "IMG" &&
      (node.scrollHeight > node.clientHeight + slack || node.scrollWidth > node.clientWidth + slack)
    ) {
      say("框比里面的东西小，里面的东西露到框外面了");
      return true;
    }
    return false;
  }
  var guides = el("div"),
    guideX = el("i"),
    guideY = el("i"),
    lassoEl = el("div");
  guides.id = "sh-guides";
  lassoEl.id = "sh-lasso";
  guides.appendChild(guideX);
  guides.appendChild(guideY);
  document.body.appendChild(guides);
  document.body.appendChild(lassoEl);
  function guide(gx, gy) {
    var o = D.current().el.getBoundingClientRect(),
      k = zoom();
    guideX.style.cssText =
      gx == null
        ? ""
        : "display:block;left:" +
          (o.left + gx * k) +
          "px;top:" +
          o.top +
          "px;width:1px;height:" +
          o.height +
          "px";
    guideY.style.cssText =
      gy == null
        ? ""
        : "display:block;top:" +
          (o.top + gy * k) +
          "px;left:" +
          o.left +
          "px;height:1px;width:" +
          o.width +
          "px";
  }
  function nearest(start, size, lines, k) {
    var best = null;
    lines.forEach(function (line) {
      [0, size / 2, size].forEach(function (off) {
        var d = line - (start + off);
        if (Math.abs(d) <= 8 / k && (!best || Math.abs(d) < Math.abs(best.d)))
          best = { d: d, at: line };
      });
    });
    return best;
  }
  function others(moving) {
    var page = D.current().el,
      x = D.snapLines.x(),
      y = D.snapLines.y();
    [].forEach.call(page.querySelectorAll("[data-e]"), function (n) {
      if (
        n.closest("[data-gone]") ||
        !level(n) ||
        outer(n) ||
        moving.some(function (m) {
          return m.contains(n) || n.contains(m);
        })
      )
        return;
      var r = seen(n);
      if (!r.width && !r.height) return;
      r = toSlide(r);
      x.push(r.x, r.x + r.w / 2, r.x + r.w);
      y.push(r.y, r.y + r.h / 2, r.y + r.h);
    });
    return { x: x, y: y };
  }
  var cancelDrag = null;
  var justDragged = false;
  addEventListener(
    "click",
    function (e) {
      if (!justDragged) return;
      justDragged = false;
      e.stopImmediatePropagation();
      e.preventDefault();
    },
    true,
  );
  function carry(e, items, handle) {
    stopTyping();
    var k = zoom(),
      sx = e.clientX,
      sy = e.clientY,
      mark = D.ed.depth(),
      g = gather(items),
      dropped = false;
    if (!g) return null;
    select(g.shown);
    var picks = refs(),
      starts = g.targets.map(onSlide),
      all = toSlide(hull(g.targets.map(seen)) || g.targets[0].getBoundingClientRect());
    var lines = handle ? null : others(g.targets),
      xl = D.snapLines.x(),
      yl = D.snapLines.y(),
      node = items[0].node;
    getSelection().removeAllRanges();
    document.body.classList.add("sh-dragging");
    function stop() {
      document.body.classList.remove("sh-dragging");
      guide();
      cancelDrag = null;
      placeBox();
    }
    cancelDrag = function () {
      if (dropped) return;
      dropped = true;
      restore(g.all);
      stop();
    };
    return {
      move: function (ev) {
        if (dropped) return;
        var dx = (ev.clientX - sx) / k,
          dy = (ev.clientY - sy) / k,
          gx = null,
          gy = null;
        if (handle) {
          var s = starts[0],
            b = { x: s.x, y: s.y, w: s.w, h: s.h };
          if (handle.indexOf("e") >= 0) b.w = Math.max(10, D.snap(s.x + s.w + dx, 0, xl) - s.x);
          if (handle.indexOf("w") >= 0) {
            b.x = Math.min(D.snap(s.x + dx, 0, xl), s.x + s.w - 10);
            b.w = s.x + s.w - b.x;
          }
          if (handle.indexOf("s") >= 0) b.h = Math.max(10, D.snap(s.y + s.h + dy, 0, yl) - s.y);
          if (handle.indexOf("n") >= 0) {
            b.y = Math.min(D.snap(s.y + dy, 0, yl), s.y + s.h - 10);
            b.h = s.y + s.h - b.y;
          }
          if ((g.targets[0].tagName === "IMG" || node.tagName === "IMG") && handle.length === 2) {
            b.h = (b.w * s.h) / s.w;
            if (handle.indexOf("n") >= 0) b.y = s.y + s.h - b.h;
          }
          reshape(g.targets[0], b);
        } else {
          gx = nearest(all.x + dx, all.w, lines.x, k);
          gy = nearest(all.y + dy, all.h, lines.y, k);
          if (gx) dx += gx.d;
          if (gy) dy += gy.d;
          g.targets.forEach(function (x, j) {
            reshape(x, {
              x: starts[j].x + dx,
              y: starts[j].y + dy,
              w: starts[j].w,
              h: starts[j].h,
            });
          });
        }
        guide(gx ? gx.at : null, gy ? gy.at : null);
        placeBox();
      },
      end: function () {
        if (dropped) return;
        stop();
        justDragged = true;
        setTimeout(function () {
          justDragged = false;
        }, 0);
        settle(g.all, false, g.targets);
        D.ed.tag(mark, picks);
        placeBox();
      },
    };
  }
  function lasso(e) {
    var sx = e.clientX,
      sy = e.clientY,
      keep = e.shiftKey ? sels.slice() : [],
      page = D.current().el,
      dropped = false;
    stopTyping();
    var before = sels.slice();
    function stop() {
      lassoEl.style.cssText = "";
      cancelDrag = null;
    }
    cancelDrag = function () {
      dropped = true;
      stop();
      select(before);
    };
    var blocks = [].filter.call(page.querySelectorAll("[data-e]"), function (n) {
      return !n.closest("[data-gone]") && shown(n) && level(n);
    });
    var whole = blocks.map(function (n) {
        return [n, seen(n)];
      }),
      lines = units()
        .filter(function (u) {
          return blocks.indexOf(u) < 0 && !u.closest("td,th");
        })
        .map(function (u) {
          return [u, frame(u)];
        });
    return {
      move: function (ev) {
        if (dropped) return;
        var r = {
          left: Math.min(sx, ev.clientX),
          top: Math.min(sy, ev.clientY),
          right: Math.max(sx, ev.clientX),
          bottom: Math.max(sy, ev.clientY),
        };
        lassoEl.style.cssText =
          "display:block;left:" +
          r.left +
          "px;top:" +
          r.top +
          "px;width:" +
          (r.right - r.left) +
          "px;height:" +
          (r.bottom - r.top) +
          "px";
        function within(p) {
          var q = p[1];
          return (
            (q.width || q.height) &&
            q.left >= r.left - 1 &&
            q.top >= r.top - 1 &&
            q.right <= r.right + 1 &&
            q.bottom <= r.bottom + 1
          );
        }
        var got = whole
          .filter(within)
          .map(function (p) {
            return p[0];
          })
          .filter(function (n, k, all) {
            return !all.some(function (b) {
              return b !== n && b.contains(n);
            });
          });
        var more = lines
          .filter(function (p) {
            return (
              within(p) &&
              !got.some(function (b) {
                return b.contains(p[0]);
              })
            );
          })
          .map(function (p) {
            return p[0];
          });
        select(
          keep.concat(
            got.concat(more).filter(function (n) {
              return keep.indexOf(n) < 0;
            }),
          ),
        );
      },
      end: stop,
    };
  }
  function follow(e, begin, onTap) {
    var sx = e.clientX,
      sy = e.clientY,
      run = null,
      done = false;
    function move(ev) {
      if (done) return;
      if (run) {
        run.move(ev);
        return;
      }
      if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 5) return;
      run = begin();
      if (!run) {
        off();
        return;
      }
      run.move(ev);
    }
    function up() {
      off();
      if (run) run.end();
      else if (onTap) onTap();
    }
    function off() {
      done = true;
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
    }
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  }
  function geometry(into, node) {
    var m = mover(node),
      now = onSlide(m ? m.node : node);
    function field(prop, title) {
      var i = el("input", "sh-num");
      i.type = "number";
      i.title = title;
      i.value = Math.round(now[prop]);
      if (!m) i.disabled = true;
      i.onchange = function () {
        reshaped(node, function (target) {
          var to = onSlide(target);
          to[prop] = +i.value;
          reshape(target, to);
        });
      };
      return i;
    }
    var g = sec(into, "位置和大小");
    row(g, "位置", [
      el("span", "sh-unit", "横"),
      field("x", "横向位置"),
      el("span", "sh-unit", "竖"),
      field("y", "竖向位置"),
    ]);
    row(g, "大小", [
      el("span", "sh-unit", "宽"),
      field("w", "宽"),
      el("span", "sh-unit", "高"),
      field("h", "高"),
    ]);
    if (!m) hint(g, CANNOT_MOVE);
    else if (m.why) hint(g, m.why);
  }
  var picker = el("input"),
    pickFor = null;
  picker.type = "file";
  picker.accept = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml";
  picker.style.display = "none";
  document.body.appendChild(picker);
  function useImage(img, file) {
    if (!file) return;
    if (!/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(file.type)) {
      tip("图片只能是 png、jpg、gif、webp、svg");
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      D.ed.set("image", img, reader.result, img.getAttribute("src"), { file: file.name });
      select(img);
    };
    reader.readAsDataURL(file);
  }
  picker.onchange = function () {
    useImage(pickFor, picker.files[0]);
    picker.value = "";
  };
  function pickImage(img) {
    pickFor = img;
    picker.click();
  }
  function ownImage(img) {
    if (img.hasAttribute("data-e")) return true;
    tip("这张图是母版里的，到母版视图里换");
    return false;
  }
  function itemRows(into, name, list, add) {
    var K = D.ed.kids,
      noun = add === "加一行" ? "行" : "条";
    list = list.filter(function (n) {
      return !n.hasAttribute("data-gone");
    });
    var g = sec(into, name + "，" + list.length + " " + noun);
    function act(label, title, run) {
      var b = keep(el("button", "sh-cmd sh-mini", label));
      b.title = title;
      b.onclick = function () {
        run();
        D.right.redraw();
        placeBox();
      };
      return b;
    }
    function shift(n, by) {
      return function () {
        var why = K.why(n);
        if (why) tip(why);
        else if (!K.move(n, by)) tip(by < 0 ? "已经在最上面了" : "已经在最下面了");
      };
    }
    list.forEach(function (n, k) {
      row(g, "", [
        el("span", "sh-item", k + 1 + "　" + brief(n, 12)),
        act("↑", "上移", shift(n, -1)),
        act("↓", "下移", shift(n, 1)),
        act("复制", "在下面复制一" + noun, function () {
          var why = K.why(n);
          if (why) tip(why);
          else K.copy(n);
        }),
        act("删", "删掉这一" + noun, function () {
          drop(n);
        }),
      ]);
    });
    row(
      g,
      "",
      act("＋ " + add, "在最后" + add, function () {
        addBelow(list[list.length - 1]);
      }),
    );
  }
  var KINDS = { column: "竖柱", bar: "横条", line: "折线", pie: "饼", doughnut: "环" };
  function chartPanel(into, node) {
    var spec = null,
      g = sec(into, "图表", "12");
    try {
      spec = JSON.parse(node.getAttribute("data-chart"));
    } catch (e) {}
    if (!spec || !spec.series) {
      hint(g, "读不到这张图的数字");
      return;
    }
    row(
      g,
      "类型",
      choice(
        Object.keys(KINDS)
          .sort(function (a, b) {
            return (b === spec.type) - (a === spec.type);
          })
          .map(function (k) {
            return KINDS[k];
          }),
        "12",
        "类型",
      ),
    );
    row(g, "单位", [
      el("span", "sh-unit", "前"),
      ph(spec.prefix || "　", "12", "数字前的单位", "sh-num"),
      el("span", "sh-unit", "后"),
      ph(spec.suffix || "　", "12", "数字后的单位", "sh-num"),
    ]);
    row(g, "画法", [
      ph((spec.stacked ? "☑" : "☐") + " 叠成一根", "12", "堆叠"),
      ph((spec.labels === false ? "☐" : "☑") + " 标数字", "12", "标数字"),
    ]);
    var wrap = el("div", "sh-grid"),
      table = el("table"),
      head = el("tr");
    head.appendChild(el("th"));
    spec.categories.forEach(function (c) {
      var th = el("th");
      th.appendChild(ph(c, "12", "类别名"));
      head.appendChild(th);
    });
    table.appendChild(head);
    spec.series.forEach(function (s) {
      var tr = el("tr"),
        th = el("th");
      th.appendChild(ph(s.name, "12", "这组数的名字"));
      tr.appendChild(th);
      s.values.forEach(function (v) {
        var td = el("td");
        td.appendChild(ph(String(v), "12", "数值", "sh-num"));
        tr.appendChild(td);
      });
      table.appendChild(tr);
    });
    wrap.appendChild(table);
    g.appendChild(wrap);
    row(g, "", [ph("加一列", "12"), ph("删一列", "12"), ph("加一组", "12"), ph("删一组", "12")]);
    var hi = el("span", "sh-choice");
    spec.categories.forEach(function (c) {
      var b = ph(c, "12", "强调 " + c);
      if ((spec.highlight || []).indexOf(c) >= 0) b.classList.add("on");
      hi.appendChild(b);
    });
    row(g, "强调", hi);
  }
  function drawFormat(into) {
    var c = ed(),
      node = c && c.kind === "text" ? c.el : one(),
      here = D.current(),
      g;
    if (!c && sels.length > 1) {
      sec(into, "选中 " + sels.length + " 样");
      if (fills().length) fill(into, fills());
      return;
    }
    if (!node || !here.el.contains(node)) {
      g = sec(into, "这一页");
      row(g, "名字", el("span", "sh-val", here.name));
      row(g, "给谁看", forWhom({ pages: [here.name] }));
      var hid = keep(
        el(
          "button",
          "sh-opt sh-box" + (hiddenPage(here.name) ? " on" : ""),
          "放映和导出时跳过这一页",
        ),
      );
      hid.onclick = function () {
        hidePages([here.name]);
        if (D.right) D.right.redraw();
      };
      row(g, "隐藏", hid);
      row(g, "版式", ph("选一种版式 ▾", "11", "版式"));
      row(g, "转场", choice(["跟整份的", "无", "淡入", "推入"], "13", "这一页的转场"));
      hint(into, "点页面上的字、图片、表格或图表，这里换成它能改的东西");
      return;
    }
    if (node.hasAttribute("data-t")) {
      g = sec(into, "这一段字");
      row(g, "", el("span", "sh-val", "「" + brief(node, 18) + "」"));
      var bs = [
        fmt(
          "B",
          "sh-b",
          function () {
            D.ed.bold();
          },
          "加粗（⌘B）",
        ),
        fmt(
          "x²",
          "",
          function () {
            D.ed.sup();
          },
          "上标",
        ),
        fmt(
          "链接",
          "",
          function () {
            D.ed.link();
          },
          "给选中的字加链接",
        ),
      ]
        .concat(colours.length ? [fmt("A 颜色 ▾", "", pickColour, "给选中的字上色")] : [])
        .map(button);
      bs.forEach(function (b) {
        if (!typing()) b.setAttribute("disabled", "");
      });
      row(g, "格式", bs);
      if (!typing()) hint(g, "按回车进去，选中几个字，再点格式");
      row(g, "给谁看", forWhom(blockTarget([node])));
      row(g, "逐项出现", choice(["一起出", "第 1 下", "第 2 下", "第 3 下"], "13", "逐项出现"));
      var list = node.closest("ul,ol"),
        cell = node.closest("table");
      if (list && here.el.contains(list))
        itemRows(into, "这个列表", [].slice.call(list.children), "加一条");
      if (cell && here.el.contains(cell))
        itemRows(into, "这张表", [].slice.call(cell.rows), "加一行");
    } else if (node.hasAttribute("data-chart")) chartPanel(into, node);
    else if (node.tagName === "TABLE") itemRows(into, "这张表", [].slice.call(node.rows), "加一行");
    else if (node.tagName === "IMG") {
      g = sec(into, "图片");
      var change = keep(el("button", "sh-cmd", "换一张图…"));
      change.onclick = function () {
        if (ownImage(node)) pickImage(node);
      };
      row(g, "", change);
      row(g, "给谁看", forWhom(blockTarget([node])));
    }
    if (!node.hasAttribute("data-t") && node.tagName !== "IMG")
      row(sec(into, "给谁看"), "", forWhom(blockTarget([node])));
    if (fills()[0] === node) fill(into, [node]);
    geometry(into, node);
  }
  function drawInbox(into) {
    var g = sec(into, "收同事发回的稿", "04"),
      drop = el("div", "sh-drop", "把同事发回的包拖到这里");
    drop.ondragover = function (e) {
      e.preventDefault();
    };
    drop.ondrop = function (e) {
      e.preventDefault();
      tip("「收稿」还没做，在切片 04");
    };
    drop.onclick = function () {
      tip("「收稿」还没做，在切片 04");
    };
    g.appendChild(drop);
    [
      "只有同事动过的页",
      "两边都动过的页",
      "同事新加的页",
      "同事隐藏或调了顺序的页",
      "母版、配色、设置变了的",
    ].forEach(function (name) {
      var r = row(g, "", [el("span", "sh-item", name), el("span", "sh-unit", "0")]);
      r.classList.add("sh-empty");
    });
    row(g, "", [ph("一次收完", "04"), ph("都不收", "04")]);
  }
  function hex(c) {
    var m = /rgba?\((\d+), (\d+), (\d+)(, ([\d.]+))?\)/.exec(c);
    return m && m[5] !== "0"
      ? "#" +
          m
            .slice(1, 4)
            .map(function (x) {
              return ("0" + (+x).toString(16)).slice(-2);
            })
            .join("")
      : "#ffffff";
  }
  function fill(into, nodes) {
    var g = sec(into, "填充"),
      grid = el("div", "sh-sw"),
      custom = el("input");
    FILLS.forEach(function (f) {
      var b = keep(el("button")),
        dot = el("i");
      if (f[1]) dot.style.background = f[1];
      b.appendChild(dot);
      b.appendChild(document.createTextNode(f[0]));
      b.onclick = function () {
        fillWith(nodes, f[2]);
      };
      grid.appendChild(b);
    });
    custom.type = "color";
    custom.value = hex(getComputedStyle(nodes[0]).backgroundColor);
    custom.onchange = function () {
      fillWith(nodes, custom.value);
    };
    grid.appendChild(custom);
    g.appendChild(grid);
  }
  function swatches(into, slice) {
    var box = el("div", "sh-sw");
    colours.forEach(function (name) {
      var b = ph("", slice, "颜色 " + name),
        dot = el("i");
      dot.style.background = D.colors[name];
      b.appendChild(dot);
      b.appendChild(document.createTextNode(name.replace(/^--/, "")));
      box.appendChild(b);
    });
    into.appendChild(box);
  }
  function drawStyle(into) {
    var g = sec(into, "换一套风格", "11"),
      page = getComputedStyle(D.current().el),
      head = D.current().el.querySelector("h1,h2");
    ["现在这一套", "样张 A", "样张 B", "样张 C"].forEach(function (name, k) {
      var card = ph("", "11", "换成" + name, "sh-card" + (k ? "" : " on")),
        dots = el("span", "sh-dots");
      (k
        ? ["#e4e4e4", "#cfcfcf", "#bababa", "#a5a5a5"]
        : colours.slice(0, 6).map(function (n) {
            return D.colors[n];
          })
      ).forEach(function (v) {
        var d = el("i");
        d.style.background = v;
        dots.appendChild(d);
      });
      card.appendChild(dots);
      card.appendChild(el("span", "", name));
      if (!k) {
        card.onclick = null;
        card.title = "现在用的这一套";
      }
      g.appendChild(card);
    });
    g = sec(into, "配色", "10");
    if (colours.length) swatches(g, "10");
    else hint(g, "这份稿子的 theme.css 里没有定义颜色变量");
    g = sec(into, "字体和字号", "10");
    function first(f) {
      return (f || "").split(",")[0].replace(/["']/g, "").trim() || "未定";
    }
    row(g, "标题字体", ph(first(head && getComputedStyle(head).fontFamily), "10", "标题字体"));
    row(g, "正文字体", ph(first(page.fontFamily), "10", "正文字体"));
    row(
      g,
      "标题字号",
      ph(
        head ? Math.round(parseFloat(getComputedStyle(head).fontSize)) + "" : "未定",
        "10",
        "标题字号",
        "sh-num",
      ),
    );
    row(g, "圆角", ph("未定", "10", "圆角", "sh-num"));
    row(g, "线宽", ph("未定", "10", "线宽", "sh-num"));
  }
  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }
  D.clock = function (ts) {
    var d = new Date(ts * 1000),
      day =
        d.toDateString() === new Date().toDateString()
          ? "今天"
          : d.getMonth() + 1 + " 月 " + d.getDate() + " 日";
    return day + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  };
  function pageNos(names) {
    var nos = names
        .map(function (n) {
          return D.pages.indexOf(n) + 1;
        })
        .filter(Boolean)
        .sort(function (x, y) {
          return x - y;
        }),
      gone = names.length - nos.length;
    return (
      (nos.length ? "第 " + nos.join("、") + " 页" : "") +
      (gone ? (nos.length ? "、" : "") + gone + " 个现在没有的页" : "")
    );
  }
  function touched(t) {
    return [pageNos(t.pages)].concat(t.other).filter(Boolean).join("、");
  }
  function told(a) {
    return (
      [touched(a) && "改了" + touched(a), a.reordered && "调了顺序"].filter(Boolean).join("，") ||
      "和上一份一样"
    );
  }
  var KEPT_AT = {
    "build": "拼装时留的",
    "page-save": "页面上保存时留的",
    "before-restore": "退回之前留的",
    "after-restore": "退回后留的",
    "before-page-ops": "页面操作之前留的",
  };
  function archiveCall(failed, path, body) {
    fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
      .then(function (r) {
        if (r.ok) {
          location.reload();
          return;
        }
        if (!/json/.test(r.headers.get("Content-Type"))) return r.text().then(tip);
        return r.json().then(function (j) {
          tip(j.error || failed);
        });
      })
      .catch(function () {
        tip(failed + "：本地服务停了");
      });
  }
  function archiveButton(label, title, run) {
    var b = keep(el("button", "rv-btn", label));
    b.title = title;
    b.onclick = function (e) {
      e.stopPropagation();
      run(b);
    };
    return b;
  }
  function lookButton(id) {
    return archiveButton("看", "看那时的样子（新标签页）", function () {
      window.open("api/archive/view?id=" + id, "_blank");
    });
  }
  function restoreMenu(a, btn) {
    if (D.unsaved && D.unsaved()) {
      tip("有没保存的改动，先保存或放弃再退回");
      return;
    }
    var c = D.current(),
      whole = "整份退回到这一份",
      one = "只退第 " + (c.index + 1) + " 页";
    under(btn, [
      twice(whole, "再点一次：" + whole + "（现在的会先留一份）", function () {
        archiveCall("没退回", "api/archive/restore", { id: a.id });
      }),
      twice(one, "再点一次：" + one + "（现在的会先留一份）", function () {
        archiveCall("没退回", "api/archive/restore", { id: a.id, page: c.name });
      }),
      [
        "删掉的页 ▸",
        function () {
          deletedMenu(a, btn);
          return true;
        },
      ],
    ]);
  }
  function deletedMenu(a, btn) {
    fetch("api/archive/pages?id=" + a.id)
      .then(function (r) {
        return r.json();
      })
      .then(
        function (j) {
          var gone = j.pages || [];
          if (!gone.length) {
            closeMenu();
            tip(j.error || "那一份里的页现在都在");
            return;
          }
          under(
            btn,
            gone.map(function (n) {
              return twice(
                "退回 " + n,
                "再点一次：把 " + n + " 放回原来的位置（现在的会先留一份）",
                function () {
                  archiveCall("没退回", "api/archive/restore", {
                    id: a.id,
                    page: n,
                    deleted: true,
                  });
                },
              );
            }),
          );
        },
        function () {
          tip("没拿到那一份的页");
        },
      );
  }
  function archiveRow(a, comparingId) {
    var node = el("div", "rv-mark sh-arch" + (a.id === comparingId ? " on" : "")),
      top = el("div", "rv-mark-top");
    top.appendChild(el("span", "rv-quote", "存档　" + D.clock(a.ts)));
    top.appendChild(lookButton(a.id));
    top.appendChild(
      archiveButton("对比", "这一份和现在差在哪，换着看", function () {
        archiveCall("没开始对比", "api/archive/compare", { id: a.id });
      }),
    );
    top.appendChild(
      archiveButton("退回 ▾", "整份退回，或只退当前这一页", function (b) {
        restoreMenu(a, b);
      }),
    );
    node.appendChild(top);
    node.appendChild(
      el("p", "rv-hint", (a.first ? "第一份" : told(a)) + "　" + (KEPT_AT[a.kept_at] || a.kept_at)),
    );
    return node;
  }
  function archiveGroup(group, comparingId) {
    var newest = archiveRow(group[0], comparingId);
    if (group.length === 1) return newest;
    var node = el("div", "rv-marks"),
      rest = el("div", "rv-marks sh-arch-rest"),
      fold = keep(el("button", "sh-fold", "这十分钟里还有 " + (group.length - 1) + " 份"));
    group.slice(1).forEach(function (a) {
      rest.appendChild(archiveRow(a, comparingId));
    });
    fold.onclick = function () {
      rest.classList.toggle("open");
    };
    [newest, fold, rest].forEach(function (n) {
      node.appendChild(n);
    });
    return node;
  }
  function comparingBar(held) {
    var bar = el("div", "rv-mark sh-arch on"),
      top = el("div", "rv-mark-top"),
      differs = [touched(held.differs)]
        .concat(held.differs.reordered ? ["页的顺序"] : [])
        .filter(Boolean)
        .join("、");
    var bodyOnly =
      !held.differs.other.length &&
      held.differs.pages.every(function (p) {
        return D.old.indexOf(p) >= 0;
      });
    top.appendChild(el("span", "rv-quote", "正在和 " + D.clock(held.ts) + " 的存档对比"));
    top.appendChild(
      archiveButton("结束", "结束对比", function () {
        archiveCall("没结束对比", "api/archive/compare", { id: null });
      }),
    );
    bar.appendChild(top);
    bar.appendChild(el("p", "rv-hint", differs ? "和现在不一样的：" + differs : "和现在一样"));
    if (!bodyOnly)
      bar.appendChild(
        el(
          "p",
          "rv-hint",
          "换着看只换页面上的内容。母版、配色、图、讲稿，加了或删了的页，点「看」",
        ),
      );
    var act = el("div", "rv-mark-top");
    act.appendChild(
      archiveButton("这一页换着看", "这一页在那一份和现在之间切", function () {
        D.compareOld();
      }),
    );
    act.appendChild(lookButton(held.id));
    bar.appendChild(act);
    return bar;
  }
  D.archiveEntries = function () {
    if (view !== "edit") return Promise.resolve({ entries: [] });
    return fetch("api/archives")
      .then(function (r) {
        return r.json();
      })
      .then(
        function (j) {
          var groups = [],
            comparingId = j.comparing && j.comparing.id;
          j.timeline.forEach(function (a) {
            var open = groups[groups.length - 1];
            if (open && open[0].ts - a.ts < 600) open.push(a);
            else groups.push([a]);
          });
          return {
            top: j.unavailable
              ? el("p", "rv-hint", j.unavailable)
              : j.comparing
                ? comparingBar(j.comparing)
                : null,
            entries: groups.map(function (g) {
              return { ts: g[0].ts, node: archiveGroup(g, comparingId) };
            }),
          };
        },
        function () {
          return { entries: [] };
        },
      );
  };
  function inEdit() {
    return view === "edit";
  }
  D.rightTabs = [
    { key: "fm", zh: "格式", en: "Format", at: 1, when: inEdit, draw: drawFormat },
    { key: "in", zh: "收稿", en: "Merge", at: 9, when: inEdit, draw: drawInbox },
    { key: "st", zh: "风格", en: "Style", at: 9, when: inEdit, draw: drawStyle },
  ];

  var dlg = el("div");
  dlg.id = "sh-dlg";
  document.body.appendChild(dlg);
  function closeDlg() {
    dlg.classList.remove("open");
    dlg.innerHTML = "";
  }
  dlg.onmousedown = function (e) {
    if (e.target === dlg) closeDlg();
  };
  function dialog(name, build) {
    var card = el("div", "sh-dcard"),
      head = el("div", "sh-dhead"),
      body = el("div", "sh-dbody"),
      foot = el("div", "sh-dfoot"),
      x = el("button", "sh-x", "×"),
      cancel = el("button", "sh-pill", "取消");
    head.appendChild(el("b", "", name));
    x.onclick = cancel.onclick = closeDlg;
    head.appendChild(x);
    build(body, foot);
    foot.appendChild(cancel);
    [head, body, foot].forEach(function (n) {
      card.appendChild(n);
    });
    dlg.innerHTML = "";
    dlg.appendChild(card);
    dlg.classList.add("open");
  }
  function pick(labels, on) {
    var box = el("span", "sh-choice");
    labels.forEach(function (l, k) {
      var b = el("button", k === (on || 0) ? "on" : "", l);
      b.onclick = function () {
        [].forEach.call(box.children, function (o) {
          o.classList.toggle("on", o === b);
        });
      };
      box.appendChild(b);
    });
    return box;
  }
  var CHECKS = [
    ["cut", "字被截断"],
    ["canvas", "字超出画布"],
    ["overlap", "字压着字"],
    ["small", "字号太小"],
    ["number", "页码对不上"],
    ["layout", "其他版面问题"],
  ];
  var FORMATS = [
    ["html", "网页 HTML"],
    ["pptx", "PPTX"],
    ["pdf", "PDF"],
  ];
  function exportChoices() {
    var V = D.versions || [],
      groups = [];
    V.forEach(function (v) {
      var g = groups.filter(function (x) {
        return x[0].id === v.same;
      })[0];
      if (g) g.push(v);
      else groups.push([v]);
    });
    var plain =
      groups.length === 2 &&
      V.every(function (v) {
        return v.body === V[0].body;
      }) &&
      !groups[0][0].notes !== !groups[1][0].notes;
    if (!plain)
      return V.map(function (v) {
        return { label: v.name.zh || v.id, id: v.id };
      });
    function prefer(g, id) {
      return g.some(function (v) {
        return v.id === id;
      })
        ? id
        : g[0].id;
    }
    var talk = groups[0][0].notes ? groups[0] : groups[1],
      bare = talk === groups[0] ? groups[1] : groups[0];
    return [
      { label: "带讲稿", id: prefer(talk, "presenter") },
      { label: "不带讲稿", id: prefer(bare, "external") },
    ];
  }
  function chooser(items, on, changed) {
    var box = el("span", "sh-choice"),
      now = items[on];
    items.forEach(function (it) {
      var b = el("button", it === now ? "on" : "", it.label);
      b.onclick = function () {
        now = it;
        [].forEach.call(box.children, function (o) {
          o.classList.toggle("on", o === b);
        });
        if (changed) changed(it);
      };
      box.appendChild(b);
    });
    return {
      node: box,
      get: function () {
        return now;
      },
    };
  }
  function exportDlg() {
    dialog("导出", function (body, foot) {
      var lang = D.current().lang,
        asked = 0,
        polling = null;
      var who = exportChoices(),
        start = Math.max(
          0,
          who
            .map(function (w) {
              return w.id;
            })
            .indexOf("external"),
        );
      var whom = chooser(who, start, check),
        format = chooser(
          FORMATS.map(function (f) {
            return { label: f[1], id: f[0] };
          }),
          0,
        );
      row(body, "给谁", whom.node);
      row(body, "格式", format.node);
      row(
        body,
        "语言",
        el("span", "sh-val", (/^zh/.test(lang) ? "中文" : lang.toUpperCase()) + "（跟现在看的走）"),
      );
      row(body, "批注", ph("☐ 带上批注栏，收客户意见时才勾", "09", "带上批注栏"));
      var g = sec(body, "导出前检查"),
        state = el("div", "sh-export"),
        go = el("button", "sh-pill sh-go", "导出"),
        reveal = el("button", "sh-pill", "在访达里显示");
      var counts = CHECKS.map(function (c) {
        var r = row(g, "", [el("span", "sh-item", c[1]), el("span", "sh-unit", "没查")]),
          list = el("div", "sh-found");
        r.classList.add("sh-check");
        r.onclick = function () {
          if (list.firstChild) list.classList.toggle("open");
        };
        g.appendChild(list);
        if (c[0] === "layout") r.style.display = "none";
        return { kind: c[0], row: r, unit: r.lastChild, list: list };
      });
      body.appendChild(state);
      function check() {
        var mine = ++asked;
        counts.forEach(function (c) {
          c.unit.textContent = "在查";
          c.list.innerHTML = "";
          c.list.classList.remove("open");
          c.row.classList.remove("sh-has");
        });
        fetch(
          "api/check?version=" +
            encodeURIComponent(whom.get().id) +
            "&lang=" +
            encodeURIComponent(lang),
        )
          .then(function (r) {
            return r.json();
          })
          .then(
            function (j) {
              if (mine !== asked) return;
              counts.forEach(function (c) {
                var found = (j.found || []).filter(function (f) {
                  return f.kind === c.kind;
                });
                c.unit.textContent = j.error
                  ? "没查成"
                  : found.length
                    ? found.length + " 处"
                    : "没有";
                c.row.classList.toggle("sh-has", found.length > 0);
                if (c.kind === "layout") c.row.style.display = found.length ? "" : "none";
                found.forEach(function (f) {
                  c.list.appendChild(el("p", "", "第 " + f.n + " 页 " + f.page + "：" + f.text));
                });
              });
              if (j.error) state.textContent = "检查没跑成：" + j.error;
            },
            function () {
              if (mine === asked)
                counts.forEach(function (c) {
                  c.unit.textContent = "没查成";
                });
            },
          );
      }
      function show(j) {
        state.innerHTML = "";
        if (j.state === "running")
          state.appendChild(el("p", "", "正在出 " + j.name + "，" + j.seconds + " 秒"));
        if (j.state === "failed") state.appendChild(el("p", "sh-bad", "没出来：" + j.error));
        if (j.state === "done") {
          state.appendChild(el("p", "", "出好了：" + j.name));
          if (j.onlyOurs) state.appendChild(el("p", "sh-bad", "这一份只给自己人"));
        }
        go.disabled = j.state === "running";
        reveal.style.display = j.state === "done" ? "" : "none";
      }
      function follow() {
        fetch("api/export")
          .then(function (r) {
            return r.json();
          })
          .then(function (j) {
            if (!dlg.contains(state)) return;
            show(j);
            if (j.state === "running") polling = setTimeout(follow, 500);
          })
          .catch(function () {
            show({ state: "failed", error: "本地服务停了。重新开着，再导出一次" });
          });
      }
      function refused(why) {
        show({ state: "idle" });
        state.appendChild(el("p", "sh-bad", why));
      }
      go.onclick = function () {
        if (go.disabled) return;
        clearTimeout(polling);
        show({ state: "running", name: format.get().label, seconds: 0 });
        fetch("api/export", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: whom.get().id, format: format.get().id, lang: lang }),
        })
          .then(function (r) {
            return r.json();
          })
          .then(
            function (j) {
              if (j.error) {
                refused(j.error);
                return;
              }
              show(j);
              follow();
            },
            function () {
              refused("导出没发出去，本地服务还开着吗");
            },
          );
      };
      var missed = el("p", "sh-bad");
      reveal.onclick = function () {
        missed.remove();
        fetch("api/export/reveal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        })
          .then(function (r) {
            return r.json();
          })
          .then(
            function (j) {
              if (j.error) {
                missed.textContent = j.error;
                state.appendChild(missed);
              }
            },
            function () {
              missed.textContent = "本地服务没有回应";
              state.appendChild(missed);
            },
          );
      };
      reveal.style.display = "none";
      foot.appendChild(go);
      foot.appendChild(reveal);
      check();
      void fetch("api/export")
        .then(function (r) {
          return r.json();
        })
        .then(function (j) {
          if (j.state === "running") follow();
        });
    });
  }
  function handDlg() {
    dialog("交给同事", function (body) {
      var out = el("div"),
        back = el("div"),
        seg = pick(["交出去", "同事发回"]);
      seg.onclick = function () {
        var k = seg.firstChild.classList.contains("on");
        out.style.display = k ? "" : "none";
        back.style.display = k ? "none" : "";
      };
      body.appendChild(seg);
      hint(
        out,
        "打一个包交给同事：稿子的源文件、图、字体，和一张交接单（这一刻的存档编号和时间）。不带 git 记录和拼出来的文件。",
      );
      row(out, "", ph("打包", "04", "打包交给同事", "sh-pill sh-go"));
      hint(
        back,
        "同事改完点这里：把交接以后变过的源文件、新加的图、改动记录、批注和回复打成一个小包。",
      );
      row(back, "", ph("打包发回", "04", "打包发回", "sh-pill sh-go"));
      back.style.display = "none";
      body.appendChild(out);
      body.appendChild(back);
    });
  }
  var LAYOUTS = [
    ["空白", []],
    [
      "标题",
      [
        [15, 38, 70, 14],
        [30, 58, 40, 5],
      ],
    ],
    [
      "章节",
      [
        [8, 60, 55, 12],
        [8, 76, 30, 4],
      ],
    ],
    [
      "标题加正文",
      [
        [8, 10, 60, 9],
        [8, 28, 84, 5],
        [8, 38, 84, 5],
        [8, 48, 70, 5],
      ],
    ],
    [
      "要点",
      [
        [8, 10, 60, 9],
        [10, 30, 3, 5],
        [16, 30, 60, 5],
        [10, 44, 3, 5],
        [16, 44, 60, 5],
        [10, 58, 3, 5],
        [16, 58, 60, 5],
      ],
    ],
    [
      "两栏",
      [
        [8, 10, 60, 9],
        [8, 28, 40, 56],
        [52, 28, 40, 56],
      ],
    ],
    [
      "表格",
      [
        [8, 10, 60, 9],
        [8, 28, 84, 8],
        [8, 40, 84, 5],
        [8, 49, 84, 5],
        [8, 58, 84, 5],
        [8, 67, 84, 5],
      ],
    ],
    [
      "引用",
      [
        [14, 30, 72, 8],
        [14, 44, 60, 8],
        [14, 66, 24, 4],
      ],
    ],
    [
      "图加说明",
      [
        [8, 10, 60, 9],
        [8, 28, 50, 56],
        [62, 28, 30, 5],
        [62, 38, 30, 5],
        [62, 48, 24, 5],
      ],
    ],
    [
      "结束",
      [
        [30, 40, 40, 14],
        [38, 62, 24, 4],
      ],
    ],
  ];
  function newPageDlg() {
    dialog("新建页", function (body, foot) {
      var grid = el("div", "sh-lay");
      [["复制这一页", null]].concat(LAYOUTS).forEach(function (l, k) {
        var b = el("button", k === 1 ? "on" : ""),
          pic = el("span", "sh-pic");
        (l[1] || [[6, 8, 88, 84]]).forEach(function (r) {
          var i = el("i");
          i.style.cssText =
            "left:" + r[0] + "%;top:" + r[1] + "%;width:" + r[2] + "%;height:" + r[3] + "%";
          pic.appendChild(i);
        });
        if (!l[1]) pic.classList.add("sh-copy");
        b.appendChild(pic);
        b.appendChild(el("span", "", l[0]));
        if (k > 1) {
          b.disabled = true;
          b.title = "还没做（切片 11）";
        }
        b.onclick = function () {
          [].forEach.call(grid.children, function (o) {
            o.classList.toggle("on", o === b);
          });
        };
        grid.appendChild(b);
      });
      body.appendChild(grid);
      var go = el("button", "sh-pill sh-go", "新建");
      go.onclick = function () {
        var copy = grid.firstChild.classList.contains("on");
        closeDlg();
        if (copy) copyPages([D.current().name]);
        else blankPage();
      };
      foot.appendChild(go);
    });
  }

  var box = el("div"),
    marks = el("div"),
    fmKey = "";
  function syncRight() {
    placeBox();
    if (!D.right || !has("rv-open") || D.right.tab() !== "fm") return;
    var c = ed(),
      n = c && c.kind === "text" ? c.el : one(),
      key =
        D.current().name +
        "|" +
        D.current().lang +
        "|" +
        (n ? n.getAttribute("data-e") || n.tagName : refs().join()) +
        "|" +
        typing();
    if (key !== fmKey) {
      fmKey = key;
      D.right.redraw();
    }
  }
  box.id = "sh-box";
  marks.id = "sh-marks";
  document.body.appendChild(box);
  document.body.appendChild(marks);
  function placeBox() {
    var c = ed(),
      words = typing() && D.current().el.contains(c.el) ? c.el : null,
      n = words || (!c && one());
    var show = view === "edit" && !!n && document.body.contains(n) && !has("m-mode");
    marks.innerHTML = "";
    if (view === "edit" && !has("m-mode"))
      [].forEach.call(D.current().el.querySelectorAll("[data-for]"), function (x) {
        if (!shown(x) || !x.getClientRects().length) return;
        var r = x.getBoundingClientRect(),
          tag = el("b", "sh-for", whoName(x.getAttribute("data-for").split(" ")));
        tag.style.cssText = "left:" + r.left + "px;top:" + r.top + "px";
        marks.appendChild(tag);
      });
    if (view === "edit" && !has("m-mode") && sels.length > 1)
      sels.forEach(function (x) {
        if (!document.body.contains(x)) return;
        var r = frame(x),
          i = el("i");
        i.style.cssText =
          "left:" +
          (r.left - 4) +
          "px;top:" +
          (r.top - 4) +
          "px;width:" +
          (r.width + 8) +
          "px;height:" +
          (r.height + 8) +
          "px";
        marks.appendChild(i);
      });
    box.style.display = show ? "block" : "none";
    if (!show) return;
    var a = words ? n.getBoundingClientRect() : frame(n);
    box.style.cssText =
      "display:block;left:" +
      (a.left - 4) +
      "px;top:" +
      (a.top - 4) +
      "px;width:" +
      (a.width + 8) +
      "px;height:" +
      (a.height + 8) +
      "px";
    box.className = words ? "sh-typing" : "";
    box.innerHTML = "";
    if (words) {
      ["n", "e", "s", "w"].forEach(function (d) {
        var h = el("b", "sh-edge-" + d);
        h.onmousedown = function (e) {
          if (e.button) return;
          e.preventDefault();
          e.stopPropagation();
          leave();
          follow(e, function () {
            return carry(e, [{ node: words, alone: true }], "");
          });
        };
        box.appendChild(h);
      });
      return;
    }
    ["nw", "n", "ne", "e", "se", "s", "sw", "w"].forEach(function (d) {
      var h = el("i", "sh-h-" + d);
      h.onmousedown = function (e) {
        if (e.button) return;
        e.preventDefault();
        e.stopPropagation();
        follow(e, function () {
          return carry(e, [{ node: n, alone: true }], d);
        });
      };
      box.appendChild(h);
    });
    if (n.tagName === "TABLE")
      [].forEach.call(n.rows, function (tr) {
        var r = tr.getBoundingClientRect(),
          g = el("span", "sh-rowbtn");
        g.style.top = r.top - a.top + 4 + r.height / 2 - 9 + "px";
        if (tr.hasAttribute("data-gone")) return;
        [
          ["＋", "在下面加一行", addBelow],
          ["−", "删掉这一行", drop],
        ].forEach(function (c) {
          var b = keep(el("button", "", c[0]));
          b.title = c[1];
          b.onclick = function (e) {
            e.stopPropagation();
            c[2](tr);
            placeBox();
          };
          g.appendChild(b);
        });
        box.appendChild(g);
      });
  }

  function refresh() {
    if (view !== "edit") return;
    var c = D.current(),
      list = D.list();
    nameEl.textContent = D.titles[c.lang];
    pageEl.textContent = "第 " + (c.index + 1) + " 页，共 " + list.length + " 页";
    verP.style.display = $("verb") ? "" : "none";
    if ($("verb")) verP.textContent = "给谁看：" + $("verb").textContent;
    langP.style.display = D.langs.length > 1 ? "" : "none";
    langP.textContent =
      "语言：" +
      D.langs
        .map(function (l) {
          return /^zh/.test(l) ? "中文" : l.toUpperCase();
        })
        .join(" / ");
    langP.title =
      "现在是" + (/^zh/.test(c.lang) ? "中文" : c.lang.toUpperCase()) + "，点一下换（L）";
    notesB.classList.toggle("on", has("nt-open") && !has("v-nonotes"));
    notesB.style.display = $("ntb") ? "" : "none";
    rightB.classList.toggle("on", has("rv-open"));
    rightB.style.display = $("rvb") ? "" : "none";
    var m = /scale\(([\d.]+)\)/.exec(stage.style.transform || "");
    zoomEl.textContent = m ? Math.round((m[1] / PT_PER_PX) * 100) + "%" : "";
    pickEl.textContent = sels.length > 1 ? "选中 " + sels.length + " 样" : "";
    [].forEach.call(ribbon.querySelectorAll(".sh-cmd"), function (b) {
      var k = b._c;
      if (k.todo != null) return;
      var off = k.when && !k.when();
      if (off) b.setAttribute("disabled", "");
      else b.removeAttribute("disabled");
      if (k.off) b.title = off ? k.off : k.title || k.label;
      b.classList.toggle("on", !!(k.on && k.on()));
    });
    syncRight();
  }
  document.addEventListener("deck:dirty", function (e) {
    fmKey = null;
    setTimeout(refresh, 0);
    var d = (state = e.detail),
      rest = d.unsaved - d.failed,
      bad = d.failed + d.dropped;
    saveEl.textContent = d.saving
      ? "正在保存…"
      : bad
        ? bad + " 处没存上" + (rest ? "，" + rest + " 处没保存" : "")
        : d.unsaved
          ? "有 " + d.unsaved + " 处没保存"
          : "已保存";
    saveEl.setAttribute(
      "data-s",
      d.saving ? "saving" : bad ? "failed" : d.unsaved ? "dirty" : "ok",
    );
    saveB.classList.toggle("sh-need", d.unsaved > 0);
    rows().forEach(function (r) {
      var name = r._s.getAttribute("data-page");
      r.classList.toggle("dirty", !!d.pages[name]);
      if (name === d.page && r._done) paint(r);
    });
  });

  var io = window.IntersectionObserver
    ? new IntersectionObserver(
        function (items) {
          items.forEach(function (it) {
            if (it.isIntersecting && !it.target._done) paint(it.target);
          });
        },
        { root: left, rootMargin: "400px" },
      )
    : null;
  function paint(row) {
    var box = row.lastChild,
      c = D.apart(row._s.cloneNode(true));
    c.removeAttribute("id");
    c.classList.remove("on");
    [].forEach.call(c.querySelectorAll("[contenteditable],.sh-sel,.ed-cur"), function (n) {
      n.removeAttribute("contenteditable");
      n.classList.remove("sh-sel", "ed-cur");
    });
    box.innerHTML = "";
    box.appendChild(c);
    row._done = true;
  }
  function buildThumbs() {
    var list = D.list();
    lastList = list;
    if (io) io.disconnect();
    left.innerHTML = "";
    list.forEach(function (s, k) {
      var name = s.getAttribute("data-page"),
        f = s.getAttribute("data-page-for");
      var row = el(
        "div",
        "sh-th" +
          (state.pages[name] ? " dirty" : "") +
          (D.inVersion && !D.inVersion(s) ? " off" : ""),
      );
      row.appendChild(el("i", "", k + 1));
      if (f) row.appendChild(el("b", "sh-tag", whoName(f.split(" "))));
      row.appendChild(el("div"));
      row._s = s;
      row.onmousedown = function (e) {
        thumbDown(e, row);
      };
      row.oncontextmenu = function (e) {
        e.preventDefault();
        if (picks.indexOf(name) < 0) {
          picks = [name];
          D.show(D.list().indexOf(s));
        }
        left.focus();
        var names = chosen(),
          many = names.length > 1 ? "这 " + names.length + " 页" : "这一页",
          hid = names.every(hiddenPage);
        openMenu(
          e.clientX,
          e.clientY,
          [
            [
              "从这一页放映",
              function () {
                play(false);
              },
            ],
            [
              "新建页",
              function () {
                blankPage();
              },
            ],
            [
              "复制" + many,
              function () {
                copyPages();
              },
            ],
            [
              (hid ? "取消隐藏" : "隐藏") + many,
              function () {
                hidePages();
              },
            ],
            [
              "删除" + many,
              function () {
                deletePages();
              },
            ],
          ]
            .concat(
              WHO.map(function (who) {
                return [
                  "整页" + whoName(who),
                  function () {
                    pagesFor(chosen(), who);
                  },
                ];
              }),
            )
            .concat([
              [
                "这一页退回存档…",
                function () {
                  openRight("hi");
                },
              ],
            ]),
        );
      };
      left.appendChild(row);
      if (io) io.observe(row);
      else paint(row);
    });
    left.appendChild(dropLine);
    markCur();
    counts();
  }
  function counts() {
    [].forEach.call(left.children, function (r) {
      if (!r._s) return;
      var n = D.commentCount ? D.commentCount(r._s.getAttribute("data-page")) : 0;
      if (n) r.setAttribute("data-c", n);
      else r.removeAttribute("data-c");
    });
  }
  document.addEventListener("deck:comments", counts);
  function markCur() {
    var i = D.current().index,
      name = D.current().name;
    if (picks.indexOf(name) < 0) picks = [name];
    [].forEach.call(left.children, function (r, k) {
      if (!r._s) return;
      r.classList.toggle("cur", k === i);
      r.classList.toggle(
        "pick",
        picks.length > 1 && picks.indexOf(r._s.getAttribute("data-page")) >= 0,
      );
    });
    var cur = left.children[i];
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "nearest" });
  }

  var picks = [],
    pickFrom = null,
    dropLine = el("div", "sh-dropline");
  function rows() {
    return [].filter.call(left.children, function (r) {
      return r._s;
    });
  }
  function chosen() {
    var c = D.current().name;
    return D.pages.filter(function (n) {
      return n === c || picks.indexOf(n) >= 0;
    });
  }
  function sectionOf(name) {
    return D.all(D.current().lang).filter(function (s) {
      return s.getAttribute("data-page") === name;
    })[0];
  }
  function hiddenPage(name) {
    var s = sectionOf(name);
    return !!s && s.hasAttribute("data-hidden");
  }
  function no(name) {
    return D.pages.indexOf(name) + 1;
  }
  function entryOf(list, name) {
    return list.filter(function (p) {
      return p.name === name;
    })[0];
  }
  function thumbDown(e, row) {
    if (e.button) return;
    e.preventDefault();
    var name = row._s.getAttribute("data-page"),
      at = function () {
        return D.list().indexOf(row._s);
      };
    stopTyping();
    select(null);
    left.focus();
    if (e.metaKey || e.ctrlKey) {
      if (picks.indexOf(name) < 0) {
        picks.push(name);
        pickFrom = name;
        D.show(at());
      } else if (picks.length > 1) {
        picks = picks.filter(function (n) {
          return n !== name;
        });
        if (D.current().name === name) D.show(D.list().indexOf(sectionOf(picks[picks.length - 1])));
      }
      markCur();
      return;
    }
    if (e.shiftKey && pickFrom && D.pages.indexOf(pickFrom) >= 0) {
      var a = D.pages.indexOf(pickFrom),
        b = D.pages.indexOf(name);
      picks = D.pages.slice(Math.min(a, b), Math.max(a, b) + 1);
      D.show(at());
      markCur();
      return;
    }
    follow(
      e,
      function () {
        return dragPages(name);
      },
      function () {
        picks = [name];
        pickFrom = name;
        D.show(at());
        markCur();
      },
    );
  }
  function dragPages(name) {
    if (picks.indexOf(name) < 0) {
      picks = [name];
      pickFrom = name;
      D.show(D.list().indexOf(sectionOf(name)));
    }
    var moving = chosen(),
      at = -1,
      done = false;
    document.body.classList.add("sh-paging");
    function stop() {
      done = true;
      dropLine.style.display = "none";
      document.body.classList.remove("sh-paging");
      cancelDrag = null;
    }
    cancelDrag = stop;
    return {
      move: function (ev) {
        if (done) return;
        var list = rows(),
          box = left.getBoundingClientRect(),
          y = ev.clientY;
        if (y < box.top + 30) left.scrollTop -= 12;
        else if (y > box.bottom - 30) left.scrollTop += 12;
        at = list.length;
        for (var j = 0; j < list.length; j++) {
          var r = list[j].getBoundingClientRect();
          if (y < r.top + r.height / 2) {
            at = j;
            break;
          }
        }
        var edge =
          at < list.length
            ? list[at].getBoundingClientRect().top
            : list[list.length - 1].getBoundingClientRect().bottom;
        dropLine.style.cssText =
          "display:block;top:" + (edge - box.top + left.scrollTop - 1) + "px";
      },
      end: function () {
        if (done) return;
        stop();
        justDragged = true;
        setTimeout(function () {
          justDragged = false;
        }, 0);
        if (at >= 0) dropPages(moving, at);
      },
    };
  }
  function dupNames() {
    var seen = {},
      out = "";
    D.pages.forEach(function (n, k) {
      if (!out && seen[n] != null)
        out = "第 " + (seen[n] + 1) + " 页和第 " + (k + 1) + " 页都叫 " + n + "，先改掉一个名字";
      else if (seen[n] == null) seen[n] = k;
    });
    return out;
  }
  function emptyIn(list) {
    var gone = (D.versions || []).filter(function (v) {
      return !list.some(function (p) {
        return !p.hidden && (!p.for || p.for.indexOf(v.audience) >= 0);
      });
    });
    return gone.length
      ? "这样" +
          gone
            .map(function (v) {
              return "「" + (v.name.zh || v.id) + "」";
            })
            .join("") +
          "就一页都不剩了，没做"
      : "";
  }
  function layOut(list, msg) {
    var why = dupNames() || (!list.length ? "至少要留一页，最后一页不能删" : "") || emptyIn(list);
    if (why) {
      say(why);
      return false;
    }
    if (!D.ed.pages.set(list)) return false;
    if (msg) tip(msg);
    return true;
  }
  function versionsFor(who) {
    return (D.versions || [])
      .filter(function (v) {
        return who.indexOf(v.audience) >= 0;
      })
      .map(function (v) {
        return v.name.zh || v.id;
      })
      .join("、");
  }
  function unseen(who) {
    var a = document.body.getAttribute("data-aud");
    return !!who && !!a && who.indexOf(a) < 0;
  }
  function hidePages(names) {
    names = names || chosen();
    var list = D.ed.pages.now(),
      on = !names.every(hiddenPage);
    if (!on) {
      var bad = names.map(sectionOf).filter(function (s) {
          return s && s.getAttribute("data-broken");
        })[0],
        b = bad && bad.getAttribute("data-broken");
      if (b) {
        say(
          b +
            (/^这一页没有/.test(b)
              ? "，取消隐藏以后整份稿子拼不出来，先让 AI 补上"
              : "。取消隐藏以后整份稿子拼不出来，先让 AI 改好"),
        );
        return;
      }
    }
    names.forEach(function (n) {
      entryOf(list, n).hidden = on;
    });
    layOut(
      list,
      (on ? "隐藏了" : "取消隐藏了") + "第 " + names.map(no).join("、") + " 页，⌘Z 能撤销",
    );
  }
  function deletePages() {
    var names = chosen();
    if (
      D.ed.pages.noArchive() &&
      names.some(function (n) {
        return !D.ed.pages.fresh(n);
      })
    ) {
      say("这份稿子留不了存档，删了就找不回来。先用隐藏；要能删，在稿子目录里跑一次 git init");
      return;
    }
    var nos = names.map(no);
    if (
      layOut(
        D.ed.pages.now().filter(function (p) {
          return names.indexOf(p.name) < 0;
        }),
        "删掉了第 " + nos.join("、") + " 页，保存以后才真删；⌘Z 能撤销",
      )
    ) {
      picks = [];
      markCur();
    }
  }
  function movePages(by) {
    var list = D.ed.pages.now(),
      names = chosen(),
      idx = names.map(function (n) {
        return list.indexOf(entryOf(list, n));
      });
    if (by < 0 ? idx[0] === 0 : idx[idx.length - 1] === list.length - 1) {
      tip(by < 0 ? "已经在最前面了" : "已经在最后面了");
      return;
    }
    (by < 0 ? idx : idx.slice().reverse()).forEach(function (i) {
      var j = i + by;
      if (j < 0 || j >= list.length || names.indexOf(list[j].name) >= 0) return;
      var x = list[i];
      list[i] = list[j];
      list[j] = x;
    });
    layOut(
      list,
      "挪到了第 " +
        names
          .map(function (n) {
            return list.indexOf(entryOf(list, n)) + 1;
          })
          .join("、") +
        " 页，⌘Z 能撤销",
    );
  }
  function dropPages(names, at) {
    var list = D.ed.pages.now(),
      moving = list.filter(function (p) {
        return names.indexOf(p.name) >= 0;
      }),
      rest = function (part) {
        return part.filter(function (p) {
          return names.indexOf(p.name) < 0;
        });
      };
    var next = rest(list.slice(0, at)).concat(moving, rest(list.slice(at)));
    layOut(
      next,
      "挪到了第 " +
        names
          .map(function (n) {
            return next.indexOf(entryOf(next, n)) + 1;
          })
          .join("、") +
        " 页，⌘Z 能撤销",
    );
  }
  function copyPages(names) {
    names = names || chosen();
    var list = D.ed.pages.now(),
      busy = names.filter(D.ed.pages.unsaved);
    if (busy.length) {
      say(
        (names.length > 1 ? "第 " + busy.map(no).join("、") + " 页" : "这一页") +
          "有没保存的改动，先保存再复制",
      );
      return;
    }
    var made = [];
    names.forEach(function (n) {
      var p = entryOf(list, n);
      made.push({
        name: D.ed.pages.name(
          n,
          made.map(function (m) {
            return m.name;
          }),
        ),
        hidden: p.hidden,
        for: p.for,
        from: { copy: n },
      });
    });
    var last = list.indexOf(entryOf(list, names[names.length - 1]));
    list.splice.apply(list, [last + 1, 0].concat(made));
    if (!layOut(list, "复制了 " + made.length + " 页，⌘Z 能撤销")) return;
    picks = made.map(function (m) {
      return m.name;
    });
    D.show(D.pages.indexOf(made[0].name));
  }
  function blankPage() {
    var list = D.ed.pages.now(),
      here = list.indexOf(entryOf(list, D.current().name)),
      p = { name: D.ed.pages.name("page", []), hidden: false, for: null, from: { blank: true } };
    list.splice(here + 1, 0, p);
    if (!layOut(list, "新建了一页空白页，⌘Z 能撤销")) return;
    picks = [p.name];
    D.show(D.pages.indexOf(p.name));
  }
  function pagesFor(names, who) {
    var list = D.ed.pages.now(),
      inside = "";
    names.forEach(function (n) {
      var s = sectionOf(n),
        bad =
          who &&
          s &&
          [].some.call(
            document.querySelectorAll(
              '.slide:not(.old)[data-page="' + n.replace(/["\\]/g, "\\$&") + '"] [data-for]',
            ),
            function (x) {
              return x
                .getAttribute("data-for")
                .split(" ")
                .some(function (a) {
                  return who.indexOf(a) < 0;
                });
            },
          );
      if (bad && !inside)
        inside =
          "第 " +
          no(n) +
          " 页里面已经有只给别的类人看的内容，整页不能再" +
          whoName(who) +
          "，标了那段内容哪个版本都看不到";
      entryOf(list, n).for = who ? who.slice() : null;
    });
    if (inside) {
      say(inside);
      return;
    }
    if (!layOut(list)) return;
    if (unseen(who))
      say("已标成" + whoName(who) + "，在这一版里变灰，按 V 切到" + versionsFor(who) + "能看到");
    else tip("已标成整页" + whoName(who) + "，⌘Z 能撤销");
  }
  function blockTarget(nodes) {
    var page = D.current().el,
      out = [];
    nodes.forEach(function (n) {
      if (!n || !page.contains(n)) return;
      var cell = n.closest("td,th"),
        x = cell && page.contains(cell) ? cell.parentElement : n;
      if (out.indexOf(x) < 0) out.push(x);
    });
    return out.length ? { nodes: out } : null;
  }
  function forTarget() {
    if (view !== "edit") return null;
    if (document.activeElement === left) return { pages: chosen() };
    var c = ed();
    return blockTarget(c && c.kind === "text" ? [c.el] : sels);
  }
  function forNow(target) {
    if (!target) return undefined;
    var all = target.pages
      ? target.pages.map(function (n) {
          var s = sectionOf(n);
          return s && s.getAttribute("data-page-for");
        })
      : target.nodes.map(function (n) {
          return n.getAttribute("data-for");
        });
    return all.every(function (f) {
      return f === all[0];
    })
      ? all[0]
        ? all[0].split(" ")
        : null
      : undefined;
  }
  function sameFor(a, b) {
    return a !== undefined && (a || []).join(" ") === (b || []).join(" ");
  }
  function markOn(target, who) {
    if (!target) {
      tip("先选中一块，或在左边选中一页");
      return;
    }
    if (target.pages) {
      pagesFor(target.pages, who);
      return;
    }
    var why = D.ed.mark(target.nodes, who, whoName);
    if (why) {
      say(why);
      return;
    }
    if (unseen(who)) {
      select(null);
      say("已标成" + whoName(who) + "，按 V 切到" + versionsFor(who) + "能看到");
    } else tip("已标成" + whoName(who) + "，⌘Z 能撤销");
  }
  function canSplit() {
    var t = forTarget();
    return AUDS.length === 2 && !!t && !!t.nodes && t.nodes.length === 1;
  }
  function splitIt() {
    var t = forTarget(),
      aud = document.body.getAttribute("data-aud");
    if (!t || !t.nodes || t.nodes.length !== 1) {
      tip("先在页面上选中一块");
      return;
    }
    var why = D.ed.split(t.nodes[0], aud),
      other = AUDS.filter(function (a) {
        return a !== aud;
      });
    if (why) {
      say(why);
      return;
    }
    select(t.nodes[0]);
    say(
      "分成了两份，这一份" +
        whoName([aud]) +
        "。" +
        whoName(other) +
        "的那一份按 " +
        (isLine(t.nodes[0]) ? "Esc 再按 V" : "V") +
        " 切到" +
        versionsFor(other) +
        "看，保存以后能改",
    );
  }
  function shown(n) {
    var a = document.body.getAttribute("data-aud");
    return (
      !n.closest("[data-split]") && (!a || !n.closest('[data-for]:not([data-for~="' + a + '"])'))
    );
  }

  function units() {
    return [].filter.call(D.current().el.querySelectorAll("[data-t]"), function (n) {
      return !n.closest("[data-gone]") && shown(n);
    });
  }
  function one() {
    return sels.length === 1 ? sels[0] : null;
  }
  function ref(n) {
    return n.hasAttribute("data-add")
      ? '[data-add="' + n.getAttribute("data-add") + '"]'
      : '[data-e="' + n.getAttribute("data-e") + '"]';
  }
  function refs() {
    return sels.map(ref);
  }
  function select(x) {
    sels.forEach(function (n) {
      n.classList.remove("sh-sel");
      if (!n.getAttribute("class")) n.removeAttribute("class");
    });
    sels = []
      .concat(x || [])
      .filter(Boolean)
      .reduceRight(function (out, n) {
        if (
          !out.some(function (m) {
            return m.contains(n) || n.contains(m);
          })
        )
          out.unshift(n);
        return out;
      }, []);
    picked = refs();
    pickedOn = D.current().name;
    sels.forEach(function (n) {
      n.classList.add("sh-sel");
    });
    if (sels.length && document.activeElement === left) left.blur();
    if (sels.length && !ed()) getSelection().removeAllRanges();
    refresh();
  }
  function reselect(list) {
    var page = D.current().el;
    select(
      (list || picked)
        .map(function (q) {
          return page.querySelector(q);
        })
        .filter(function (n) {
          return n && !n.closest("[data-gone]");
        }),
    );
  }
  function editAll(node, atEnd) {
    select(null);
    D.ed.start(node);
    if (!ed() || ed().el !== node) return;
    var s = getSelection();
    s.selectAllChildren(node);
    if (atEnd) s.collapseToEnd();
  }
  function leave() {
    var node = ed().el;
    D.ed.commit();
    select(node);
  }
  function stopTyping() {
    if (ed()) D.ed.commit();
  }
  function typeAt(u, e) {
    select(null);
    D.ed.start(u, e.clientX, e.clientY);
    if (!ed() && D.ed.why()) D.toast(D.ed.why(), 4000);
  }
  function toggle(t) {
    var c = ed(),
      base = c && c.kind === "text" ? [c.el] : sels.slice(),
      u = t.u,
      s = u && t.list.length > 1 ? t.list[t.list.length - 2] : null,
      next;
    var it =
      t.list.filter(function (x) {
        return !base.some(function (n) {
          return n !== x && x.contains(n);
        });
      })[0] || t.list[t.list.length - 1];
    stopTyping();
    if (u && base.length === 1 && base[0] !== u && t.list.indexOf(base[0]) >= 0)
      next = anchor && anchor !== u && base[0].contains(anchor) ? [anchor, u] : [u];
    else if (
      s &&
      base.length &&
      base.every(function (n) {
        return isLine(n) && n !== s && s.contains(n);
      })
    )
      next =
        base.indexOf(u) >= 0
          ? base.filter(function (n) {
              return n !== u;
            })
          : base.concat([u]);
    else {
      next =
        base.indexOf(it) >= 0
          ? base.filter(function (n) {
              return n !== it;
            })
          : base.concat([it]);
      anchor = u;
    }
    select(next);
  }
  function tap(t, e) {
    if (t.tap === "type") {
      typeAt(t.u, e);
      return;
    }
    if (t.tap === "toggle") {
      toggle(t);
      return;
    }
    if (t.tap === "keep") return;
    stopTyping();
    if (t.anchor !== undefined) anchor = t.anchor;
    select(t.it);
  }
  function press(e) {
    if (view !== "edit" || e.button || has("m-mode") || has("rv-pick")) return;
    var c = ed(),
      a = document.activeElement;
    if (c && c.el.contains(e.target)) return;
    if (e.target.closest && e.target.closest("[data-split]")) {
      e.preventDefault();
      say("分出来的那一份保存以后才能改");
      return;
    }
    if (a && a !== document.body && !(c && a === c.el) && a.blur) a.blur();
    var t = target(e);
    e.preventDefault();
    if (!t) {
      follow(
        e,
        function () {
          return lasso(e);
        },
        function () {
          stopTyping();
          if (!e.shiftKey) select(null);
        },
      );
      return;
    }
    follow(
      e,
      function () {
        return t.lasso ? lasso(e) : t.move.length ? carry(e, t.move, "") : null;
      },
      function () {
        tap(t, e);
      },
    );
  }
  stage.addEventListener("mousedown", press);
  document.addEventListener("mousedown", function (e) {
    if (e.target === document.body) press(e);
  });
  document.addEventListener("mousemove", function (e) {
    if (e.buttons || view !== "edit") return;
    var inside = stage.contains(e.target) && !ed() && !has("m-mode") && !has("rv-pick"),
      over = inside && sels.length > 1 && !!inSel(e),
      t = inside && !over && target(e);
    document.body.classList.toggle("sh-oversel", over);
    document.body.classList.toggle("sh-movable", !!(t && t.move.length && t.tap !== "type"));
  });
  stage.addEventListener("dragstart", function (e) {
    if (view === "edit") e.preventDefault();
  });
  stage.addEventListener("dblclick", function (e) {
    var on = D.current().el.contains(e.target) && D.pointed(e);
    if (view !== "edit" || has("m-mode") || has("rv-pick") || e.shiftKey || !on) return;
    if (on.tagName === "IMG") {
      select(on);
      if (ownImage(on)) pickImage(on);
      return;
    }
    var u = on.closest("[data-t]"),
      c = ed();
    if (u && !u.closest("[data-gone]") && near(frame(u), e) && !(c && c.el === u)) typeAt(u, e);
  });
  stage.addEventListener("dragover", function (e) {
    if (view === "edit" && e.dataTransfer && [].indexOf.call(e.dataTransfer.types, "Files") >= 0)
      e.preventDefault();
  });
  stage.addEventListener("drop", function (e) {
    if (view !== "edit" || !e.dataTransfer || !e.dataTransfer.files.length) return;
    e.preventDefault();
    var on = D.current().el.contains(e.target) && D.pointed(e),
      img = on && on.tagName === "IMG" ? on : null;
    if (!img) tip("把图片拖到要换的那张图上");
    else if (ownImage(img)) useImage(img, e.dataTransfer.files[0]);
  });
  function remove() {
    if (!sels.length) return;
    var no = [],
      go = sels.filter(function (n) {
        var b = isLine(n) && outer(n);
        if (n.matches(".slide > .ttl, .slide > h1, .slide > h2"))
          no.push("页面标题不删。要删整页，写一条批注让 AI 删");
        else if (n.matches("td,th")) no.push("要删这一行，点「插入」里的「删一行」");
        else if (
          b &&
          units()
            .filter(function (x) {
              return b.contains(x);
            })
            .every(function (x) {
              return sels.indexOf(x) >= 0;
            })
        )
          no.push("一个框里至少留一行，要删整个框就选中整个框");
        else return true;
        return false;
      });
    var none = sels.length > 1 ? "这 " + sels.length + " 样都没删：" : "";
    if (no.length) {
      say(none + no[0]);
      return;
    }
    var mark = D.ed.depth(),
      picks = refs(),
      r = D.ed.kids.cut(go);
    if (r.why.length) {
      say(none + r.why[0]);
      return;
    }
    select(null);
    if (r.gone) {
      D.ed.tag(mark, picks);
      say("删掉了 " + r.gone + " 样，⌘Z 能撤销" + (r.alone ? "。" + r.alone : ""));
    }
  }

  var PASS = { v: "换给谁看", l: "换语言", c: "新建批注", n: "讲稿栏", g: "出血线", o: "总览" };
  function help() {
    var kbp = $("kbp"),
      rows = [
        [
          "点一下",
          "选中整块：卡片、框、图。再点里面的一行，选中这一行；再点一下进去打字。选着一行或打字时点同一块的另一行，直接选中那一行或在那一行打字。不在框里的字点一下就打字",
        ],
        ["双击字", "进去打字"],
        ["⇧ 点", "多选：同一块里的几行，或别的整块"],
        ["从空白处拉框", "框住的整块和几行都选上，按住 ⇧ 是加选"],
        ["Esc", "往外退一层：打字、这一行、整块、什么都不选"],
        ["回车", "选中一段时进去打字并全选，再打字就换掉原来的字"],
        ["打字", "选中一段时：接在这一段后面打"],
        ["Tab　⇧Tab", "选下一段、上一段；打字时跳到下一段"],
        ["⌘S", "保存"],
        ["⌘Z　⇧⌘Z", "撤销、重做"],
        ["⌘B", "加粗"],
        ["⌘F", "查找替换和改动历史"],
        ["⇧⌘M", "新建批注：挂在选中的东西或选中的字上"],
        [
          "回车（打字时）",
          "列表里的一条、一段字：从光标处拆出新的一条。标题、表格格子和单独摆位置的字里是换行",
        ],
        ["⇧回车", "打字时换行"],
        ["退格　Delete", "空的一条上按退格：删掉这一条。选中了东西按 Delete：一起删掉，⌘Z 能撤销"],
        [
          "拖",
          "按住没选中的东西拖，动的是它所在的整块；按住选中的拖，只动选中的，选中几样就一起动；打字时拖虚线框的边，只动这一段。靠近别的块的边、中线和出血线会吸过去，出红线。拖到一半按 Esc 不挪了。选中后拖八个圆点改大小",
        ],
        ["对齐", "选中两样以上，点「开始」里的「对齐 ▾」：左右上下、居中；三样以上能等距"],
        ["方向键", "选中时：挪一像素，按住 Shift 挪十像素"],
        ["双击图片", "换一张图；把图片文件拖到图上也行"],
        ["↑　↓", "没选中时：上一页、下一页"],
        ["F6", "在页面、缩略图、讲稿之间转"],
        ["⌘↩　⇧⌘↩", "从这一页放映、从头放映；Esc 回来"],
      ];
    Object.keys(PASS).forEach(function (k) {
      if (k !== "l" || D.langs.length > 1) rows.push([k.toUpperCase(), "没选中时：" + PASS[k]]);
    });
    if (kbp.classList.contains("open")) {
      kbp.classList.remove("open");
      return;
    }
    kbp.innerHTML = "";
    kbp.appendChild(el("b", "", "编辑视图的快捷键"));
    rows.forEach(function (r) {
      var p = el("p");
      p.appendChild(el("kbd", "", r[0]));
      p.appendChild(el("span", "", r[1]));
      kbp.appendChild(p);
    });
    kbp.classList.add("open");
  }

  addEventListener(
    "keydown",
    function (e) {
      var k = e.key,
        mod = e.metaKey || e.ctrlKey,
        low = k.length === 1 ? k.toLowerCase() : k;
      if (k === "Escape" && cancelDrag) {
        stop(e);
        cancelDrag();
        return;
      }
      if (view !== "edit") {
        if (k === "Escape" && cameFromEdit && !full() && !$("ov").classList.contains("open")) {
          stop(e);
          setView("edit");
        }
        return;
      }
      if ($("ov").classList.contains("open") || has("m-mode") || has("rv-pick")) return;
      var c = ed(),
        field =
          e.target.closest &&
          e.target.closest("input,textarea,select,#rv button,#rv-card button,#sh-dlg button");
      if (mod && low === "s") {
        stop(e);
        D.ed.save();
        return;
      }
      if (mod && k === "Enter") {
        stop(e);
        if (c && c.kind === "text" && !e.shiftKey) leave();
        else play(e.shiftKey);
        return;
      }
      if ((mod && !e.shiftKey && low === "f") || (mod && e.shiftKey && low === "h")) {
        stop(e);
        openRight("hi", true);
        return;
      }
      if (field) return;
      if (mod && (low === "z" || low === "y")) {
        if (c) return;
        stop(e);
        if (low === "y" || e.shiftKey) redo();
        else undo();
        return;
      }
      if (k === "F6") {
        stop(e);
        var notes = has("nt-open") && document.querySelector("#nt .nt-body"),
          inThumbs = document.activeElement === left,
          inNotes = c && c.kind === "notes";
        if (c) D.ed.commit();
        left.blur();
        if (!inThumbs && !inNotes && left.offsetWidth) left.focus();
        else if (!inNotes && notes) notes.click();
        return;
      }
      if (!c && document.activeElement === left && !e.altKey) {
        if (mod && low === "a") {
          stop(e);
          picks = D.pages.slice();
          markCur();
          return;
        }
        if (mod && low === "d") {
          stop(e);
          copyPages();
          return;
        }
        if (mod && (k === "ArrowUp" || k === "ArrowDown")) {
          stop(e);
          movePages(k === "ArrowUp" ? -1 : 1);
          return;
        }
        if (!mod && k === "Enter") {
          stop(e);
          blankPage();
          return;
        }
        if (!mod && (k === "Delete" || k === "Backspace")) {
          stop(e);
          deletePages();
          return;
        }
      }
      if (c) {
        if (e.isComposing || e.keyCode === 229 || c.kind !== "text") return;
        if (k === "Escape") {
          stop(e);
          leave();
        } else if (k === "Tab") {
          stop(e);
          var list = units(),
            nx = list[(list.indexOf(c.el) + (e.shiftKey ? -1 : 1) + list.length) % list.length];
          if (nx && nx !== c.el) editAll(nx);
        }
        return;
      }
      if (mod || e.altKey) return;
      if (k === "Escape") {
        stop(e);
        if (dlg.classList.contains("open")) closeDlg();
        else if (D.rvEsc && D.rvEsc()) return;
        else if (menu.classList.contains("open")) closeMenu();
        else if ($("kbp").classList.contains("open")) $("kbp").classList.remove("open");
        else select(one() && outer(one()));
        return;
      }
      if (k === "Tab") {
        stop(e);
        var us = units(),
          i = us.indexOf(one());
        select(
          us[
            i < 0
              ? e.shiftKey
                ? us.length - 1
                : 0
              : (i + (e.shiftKey ? -1 : 1) + us.length) % us.length
          ],
        );
        if (one() && one().scrollIntoView) one().scrollIntoView({ block: "nearest" });
        return;
      }
      if (k === "Enter") {
        stop(e);
        if (one() && isLine(one())) editAll(one());
        return;
      }
      if (k === "Delete" || k === "Backspace") {
        stop(e);
        remove();
        return;
      }
      if (/^Arrow/.test(k)) {
        stop(e);
        if (sels.length && document.activeElement !== left) {
          var step = e.shiftKey ? 10 : 1,
            dx = k === "ArrowLeft" ? -step : k === "ArrowRight" ? step : 0,
            dy = k === "ArrowUp" ? -step : k === "ArrowDown" ? step : 0;
          if (one())
            reshaped(
              one(),
              function (held) {
                var to = onSlide(held);
                to.x += dx;
                to.y += dy;
                reshape(held, to);
                fit(held);
              },
              true,
            );
          else nudgeAll(dx, dy);
          return;
        }
        D.show(D.current().index + (k === "ArrowDown" || k === "ArrowRight" ? 1 : -1));
        return;
      }
      if (k === "PageUp" || k === "PageDown" || k === "Home" || k === "End") return;
      if (k.length === 1) {
        if (one() && isLine(one())) {
          stop(e, true);
          editAll(one(), true);
        } else if (!sels.length && (k === "?" || k === "？")) {
          stop(e);
          help();
        } else if (!sels.length && low === "n") {
          stop(e);
          if (has("v-nonotes")) $("ntb").click();
          else toggleNotes();
        } else if (PASS[low] && (!sels.length || low === "c" || low === "v"))
          setTimeout(function () {
            D.fit();
            refresh();
          }, 80);
        else stop(e);
      }
    },
    true,
  );
  document.addEventListener("selectionchange", refresh);

  var editPanes = { nt: true, rv: false };
  function setView(v) {
    if (v === "show" && view === "edit") {
      editPanes = { nt: has("nt-open"), rv: has("rv-open") };
      if (D.setNotes) D.setNotes(false);
      if (editPanes.rv) $("rvb").click();
    }
    view = v;
    document.body.classList.toggle("sh", v === "edit");
    if (D.refilter) D.refilter();
    if (v === "edit") {
      cameFromEdit = false;
      D.ed.mode(true);
      if (D.setNotes && !has("v-nonotes")) D.setNotes(editPanes.nt);
      if (editPanes.rv && !has("rv-open") && $("rvb")) $("rvb").click();
      buildThumbs();
      drawRibbon();
    } else {
      D.ed.mode(false);
      select(null);
      closeDlg();
    }
    D.fit();
    if (D.right) D.right.redraw();
    setTimeout(function () {
      D.fit();
      refresh();
    }, 80);
  }
  function play(fromStart) {
    cameFromEdit = true;
    setView("show");
    if (fromStart) D.show(0);
    var de = document.documentElement,
      req = de.requestFullscreen || de.webkitRequestFullscreen;
    if (req && !Q.has("nofs"))
      try {
        var r = req.call(de);
        if (r && r.catch) r.catch(function () {});
      } catch (e) {}
  }
  document.addEventListener("fullscreenchange", function () {
    if (!full() && view === "show" && cameFromEdit) setView("edit");
  });
  document.addEventListener("deck:show", function () {
    if (view !== "edit") return;
    if (D.list() !== lastList) buildThumbs();
    else markCur();
    if (pickedOn !== D.current().name) select(null);
    else if (
      sels.some(function (n) {
        return !D.current().el.contains(n);
      })
    )
      reselect();
    refresh();
  });
  document.addEventListener("deck:pages", function () {
    if (view === "edit") {
      buildThumbs();
      refresh();
    }
  });
  document.addEventListener("deck:version", function () {
    if (view !== "edit") return;
    buildThumbs();
    if (
      sels.some(function (n) {
        return !shown(n);
      })
    )
      select(sels.filter(shown));
    refresh();
  });
  document.addEventListener("deck:swap", function (e) {
    rows().forEach(function (r) {
      if (r._s.getAttribute("data-page") === e.detail && r._done) paint(r);
    });
    reselect();
  });
  addEventListener("resize", function () {
    setTimeout(refresh, 0);
  });

  document.addEventListener("DOMContentLoaded", function () {
    var b = el("button", "", "回到编辑"),
      bar = $("bar");
    b.id = "shb";
    b.style.display = "none";
    b.onclick = function () {
      if (full()) void document.exitFullscreen();
      else setView("edit");
    };
    bar.appendChild(b);
    fetch("api/changes")
      .then(function (r) {
        if (!r.ok) throw 0;
        return r.json();
      })
      .then(function (j) {
        if (!j.local) return;
        b.style.display = "";
        exportB.style.display = "";
        if (!Q.has("show"))
          setTimeout(function () {
            setView("edit");
            if (!startAt) return;
            try {
              history.replaceState(null, "", startAt);
            } catch (e) {}
            D.fromHash();
          }, 0);
      })
      .catch(function () {});
  });
  D.shell = {
    view: function () {
      return view;
    },
    set: setView,
    select: select,
    sel: one,
  };
})();
