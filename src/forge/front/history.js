import { el, get, NAME, norm, once, post, same, t, who } from "./dom.js";
import { isLayer, numberOf } from "./address.js";
import { nameAt, takeAt } from "./variants.ts";
import { redrawSide } from "./comments.ts";
import {
  aimAt,
  drops,
  hold,
  isList,
  isLook,
  known,
  landOn,
  layPages,
  local,
  reload,
  save,
  sending,
  served,
  settle,
  unsaved,
} from "./doc.js";
import { gotRows, keepFocus, keptRows, startOver } from "./kept.ts";
import { languageName } from "./menus.ts";
import { say } from "./notice.ts";
import { takeHeld } from "./outside.ts";
import { labelInEnglish, placeInEnglish, replacedIn, whatInEnglish } from "../recorded.ts";
import { naming } from "./pages.js";
import { pointAt } from "./point.ts";
import { commit } from "./text.js";
import { keepInTab, keptInTab } from "./session.ts";
import { go, inMaster, showAt } from "./ui.ts";
import { saidIn, whyShut } from "./shut.ts";
import { keepWeb } from "./webs.ts";
import * as host from "./host.ts";

var PER_PAGE = 200,
  DRAFT = "deck-forge-name:" + location.pathname;
var list = el("div", "fe-changes"),
  namer = nameField(),
  only = el("button", "fe-only");
var signer = null,
  seat = "",
  last = null,
  archives = null,
  opened = {},
  shown = PER_PAGE,
  picky = false,
  behind = false;
only.type = "button";
only.onmousedown = function (e) {
  e.preventDefault();
};
only.onclick = function () {
  closeRename();
  picky = !picky;
  draw();
};

export function blocked() {
  commit();
  if (!unsaved()) return false;
  say(
    t("有 " + unsaved() + " 处没保存，先保存或放弃", unsaved() + " unsaved, save or discard first"),
    [t("保存", "Save"), save],
  );
  return true;
}
function undoing(what, then) {
  if (sending || blocked()) return;
  hold(true);
  post("api/undo", what).then(
    function (res) {
      hold(false);
      if (res.code !== 200) {
        say(res.body.error || t("没撤掉", "Not undone"));
        redrawSide();
        return;
      }
      if (res.body.reload) {
        startOver(undoneWords(res.body));
        return;
      }
      then(res.body);
      return Promise.all(
        once((res.body.files || [res.body.file]).concat(keepWeb(res.body.web)))
          .filter(known)
          .map(reload),
      ).then(function () {
        layPages();
        say(undoneWords(res.body));
        redrawSide();
      });
    },
    function () {
      hold(false);
      say(t("没撤掉，本地服务停了", "Not undone: the local server stopped"));
    },
  );
}
function undoneWords(done) {
  var n = done.undone == null ? 1 : done.undone,
    gone = done.gone || [],
    left = gone.reduce(function (rest, g) {
      return rest - g.n;
    }, done.left || 0);
  return [
    n ? t("撤掉了 " + n + " 处", "Undid " + n) : "",
    !left
      ? ""
      : n
        ? t(left + " 处后来又改过，没有撤", "left " + left + " that changed again since")
        : t("后来又改过，没有撤", "Changed again since, left as is"),
  ]
    .concat(
      gone.map(function (g) {
        return t(
          g.page +
            (g.variant ? " 的方案 " + g.variant + " " : " 这一页") +
            "不在了，那里的 " +
            g.n +
            " 处没有撤",
          "left " +
            g.n +
            " on " +
            g.page +
            (g.variant ? " variant " + g.variant : "") +
            ", which is gone",
        );
      }),
    )
    .filter(Boolean)
    .join(t("，", ", "));
}
function undoOne(c) {
  undoing({ id: c.id }, function (done) {
    settle(done);
    if (isLook(c)) return;
    if (!isList(c)) showAt(c, c.lang || host.current().lang);
    else if (inMaster()) go({ at: "edit" });
    if (c.op === "page-del") landOn([done.file]);
    if (drops(c)) aimAt({ layout: c.layout });
  });
}

export function when(ts) {
  var d = new Date(ts),
    now = new Date(),
    two = function (n) {
      return ("0" + n).slice(-2);
    };
  if (isNaN(d)) return ts.slice(0, 16).replace("T", " ");
  if (now - d < 60000 && now >= d) return t("刚刚", "just now");
  var time = " " + two(d.getHours()) + ":" + two(d.getMinutes()),
    days = Math.round(
      (new Date(now.getFullYear(), now.getMonth(), now.getDate()) -
        new Date(d.getFullYear(), d.getMonth(), d.getDate())) /
        864e5,
    );
  if (days === 0) return t("今天", "today") + time;
  if (days === 1) return t("昨天", "yesterday") + time;
  if (days > 1 && days < 7)
    return (
      t(
        "周" + "日一二三四五六".charAt(d.getDay()),
        ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()],
      ) + time
    );
  return (
    (d.getFullYear() === now.getFullYear() ? "" : d.getFullYear() + "-") +
    two(d.getMonth() + 1) +
    "-" +
    two(d.getDate()) +
    time
  );
}
function why() {
  var shut = whyShut();
  if (shut) return shut;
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
  return "";
}
function swapped(what) {
  var m = replacedIn(what);
  return !m
    ? whatOf(what)
    : t(
        m.to ? "把「" + m.name + "」换成「" + m.to + "」" : "把「" + m.name + "」删掉",
        whatOf(what),
      );
}
function whatOf(what) {
  var readers = {};
  host.versions().forEach(function (v) {
    var zh = v.name.zh || v.id;
    readers[zh] = v.name.en || zh;
  });
  return t(what, whatInEnglish(what, readers));
}
function tongueOf(lang) {
  var own = languageName(lang);
  return t(own, /^zh/.test(lang) ? "Chinese" : own);
}
function here(c) {
  return !isLook(c) && (isLayer(c) || !!numberOf(c));
}
function placeOf(c) {
  var take = takeAt(c.file),
    page = isLayer(c)
      ? t(c.page, placeInEnglish(c.page))
      : numberOf(c)
        ? t(
            "第 " + numberOf(c) + " 页" + nameAt(c.file, "的"),
            "Slide " + numberOf(c) + (take ? ", variant " + take : ""),
          )
        : t("删掉的页", "Deleted slide");
  return [
    page,
    host.deck.langs.length > 1 && c.lang ? tongueOf(c.lang) : "",
    c.op === "notes" && c.batch
      ? t("讲稿", "Notes")
      : c.label || c.batch || c.op === "text"
        ? ""
        : whatOf(c.what),
  ]
    .filter(Boolean)
    .join(t("，", ", "));
}
function stateOf(c, j) {
  if (j.done.indexOf(c.id) >= 0) return [t("AI 同步好了", "Synced by AI")];
  if (j.gone.indexOf(c.id) >= 0) return [t("后来又改过", "Changed again since")];
  return c.sync.length
    ? [
        t(
          "只改了" + languageName(c.lang) + "，等着同步",
          "Only " + tongueOf(c.lang) + " changed, to sync",
        ),
        "fe-waiting",
      ]
    : null;
}
function record(c, body, place, state, undo) {
  var row = el("div", "fe-change"),
    top = el("div", "fe-by"),
    foot = el("div", "fe-at");
  top.appendChild(el("b", "", c.by || t("没署名", "No name")));
  top.appendChild(el("span", "", when(c.ts)));
  if (undo) {
    var back = el("button", "fe-back", undo[0]);
    back.onclick = function (e) {
      e.stopPropagation();
      undo[1]();
    };
    top.appendChild(back);
  }
  foot.appendChild(el("span", "", place));
  if (state) foot.appendChild(el("span", state[1] || "", state[0]));
  [top, body, foot].forEach(function (n) {
    row.appendChild(n);
  });
  return row;
}
function words(lines) {
  var box = el("div", "fe-words");
  lines.forEach(function (x) {
    box.appendChild(el(x[0], "", x[1]));
  });
  return box;
}
function spotOf(c) {
  var cell = /^(.*) 第 (\d+) 行第 (\d+) 格$/.exec(c.block),
    spot = { file: c.file, lang: c.lang || host.current().lang, id: cell ? cell[1] : c.block };
  if (c.layout != null) spot.layout = c.layout;
  if (cell) spot.cell = [cell[2] - 1, cell[3] - 1];
  return spot;
}
function oneRow(c, j) {
  var there = here(c) && c.op !== "restore" && c.op !== "take",
    empty = t("（空）", "(empty)"),
    body = c.label
      ? words([
          [
            "ins",
            t(c.what + "　" + c.label, whatOf(c.what) + ": " + labelInEnglish(c.op, c.label)),
          ],
        ])
      : words([
          ["del", norm(c.old) || empty],
          ["ins", norm(c.new) || empty],
        ]);
  var row = record(
    c,
    body,
    placeOf(c),
    stateOf(c, j),
    j.gone.indexOf(c.id) < 0 && [
      t("撤掉", "Undo"),
      function () {
        undoOne(c);
      },
    ],
  );
  row.classList.toggle("fe-far", !there);
  row.onclick = function (e) {
    e.stopPropagation();
    if (there) pointAt(spotOf(c), false);
  };
  return row;
}
function batchRow(group, j) {
  var c = group[0],
    lost = group.every(function (x) {
      return j.gone.indexOf(x.id) >= 0;
    });
  var row = record(
    c,
    words([["ins", swapped(c.what)]]),
    t(group.length + " 处", group.length + (group.length > 1 ? " places" : " place")),
    lost ? [t("后来又改过", "Changed again since")] : null,
    !lost && [
      t("整批撤掉", "Undo all"),
      function () {
        undoing({ batch: c.batch }, function () {});
      },
    ],
  );
  row.classList.add("fe-batch");
  if (opened[c.batch]) {
    var kids = el("div", "fe-kids");
    group.forEach(function (x) {
      kids.appendChild(oneRow(x, j));
    });
    row.appendChild(kids);
  }
  row.onclick = function () {
    opened[c.batch] = !opened[c.batch];
    redrawSide();
  };
  return row;
}
function entriesOf(j) {
  var batches = {},
    entries = [];
  j.changes
    .slice()
    .reverse()
    .forEach(function (c) {
      if (c.batch && batches[c.batch]) {
        batches[c.batch].push(c);
        return;
      }
      var entry = [c];
      if (c.batch) batches[c.batch] = entry;
      entries.push(entry);
    });
  return entries;
}
export function closeRename() {
  return naming && list.querySelector("input") ? naming(true) : undefined;
}
function draw() {
  behind = !!list.querySelector("input");
  if (behind) return;
  var timeline = (archives && archives.timeline) || [],
    some = timeline.some(function (k) {
      return k.name !== undefined;
    }),
    refocus = keepFocus(list);
  if (!some) picky = false;
  signer.firstChild.data = t("你的名字", "Your name");
  signer.lastChild.setAttribute("aria-label", signer.firstChild.data);
  signer.lastChild.placeholder = t("写在改动和批注里", "Shown on changes and comments");
  signer.lastChild.title = t("记在这台电脑的浏览器里", "Kept in this browser");
  namer.hidden = !archives || !archives.timeline || !!archives.unavailable;
  namer.placeholder = t("给现在的样子起个名字", "Name the deck as it is now");
  namer.setAttribute("aria-label", namer.placeholder);
  only.hidden = !some;
  only.textContent = t("只看起了名的", "Named only");
  only.classList.toggle("on", picky);
  only.setAttribute("aria-pressed", picky);
  list.innerHTML = "";
  [last && saidIn(last), archives && (saidIn(archives) || archives.unavailable)]
    .filter(Boolean)
    .forEach(function (said) {
      list.appendChild(el("p", "rv-hint", said));
    });
  var j = last && !last.error ? last : { changes: [] };
  var entries = (picky ? [] : entriesOf(j)).map(function (group) {
    return {
      ts: group[0].ts,
      node: function () {
        return group[0].batch ? batchRow(group, j) : oneRow(group[0], j);
      },
    };
  });
  if (timeline.length)
    entries = keptRows(archives, draw, picky)
      .map(function (x) {
        return {
          ts: x.ts,
          open: x.open,
          node: function () {
            return x.node;
          },
        };
      })
      .concat(entries);
  entries.sort(function (a, b) {
    return Date.parse(b.ts) - Date.parse(a.ts);
  });
  var got = archives && archives.timeline ? gotRows(archives) : [];
  got.forEach(function (row) {
    list.appendChild(row);
  });
  var lastOpen = entries.findLastIndex(function (x) {
    return x.open;
  });
  shown = Math.max(shown, Math.ceil((lastOpen + 1) / PER_PAGE) * PER_PAGE);
  if (!entries.length && !got.length && last && !last.error)
    list.appendChild(el("p", "fe-nothing", t("还没有存过改动", "No saved changes yet")));
  entries.slice(0, shown).forEach(function (x) {
    list.appendChild(x.node());
  });
  refocus();
  if (entries.length <= shown) return;
  var older = el(
    "button",
    "fe-older",
    t("更早的 " + (entries.length - shown) + " 条", entries.length - shown + " earlier"),
  );
  older.onclick = function () {
    shown += PER_PAGE;
    draw();
  };
  list.appendChild(older);
}
export function history(into) {
  if (!served || !local) {
    into.innerHTML = "";
    into.appendChild(el("p", "rv-hint", why()));
    return;
  }
  into.classList.add("fe-history");
  var now = host.current(),
    place = now.name + " " + now.lang;
  if (list.parentNode !== into || place !== seat) closeRename();
  seat = place;
  if (list.parentNode !== into) {
    signer = signature();
    into.innerHTML = "";
    [signer, namer, only, list].forEach(function (n) {
      into.appendChild(n);
    });
  }
  draw();
  void refetch();
}
export function refetch() {
  return get("api/archives")
    .then(function (kept) {
      return get("api/changes").then(function (changes) {
        return [changes.body, kept.body];
      });
    })
    .then(function (got) {
      if (!list.isConnected || same([last, archives], got)) return;
      last = got[0];
      archives = got[1];
      draw();
    })
    .catch(function () {});
}
export function hearListed(listed) {
  if (!list.isConnected || !archives) return;
  if (archives.listed !== listed) void refetch();
  else if (behind) draw();
}
function signature() {
  var row = el("label", "fe-who"),
    input = el("input");
  input.value = who();
  input.maxLength = 40;
  input.onchange = function () {
    try {
      localStorage.setItem(NAME, input.value.trim());
    } catch (e) {}
  };
  input.onkeydown = function (e) {
    e.stopPropagation();
    if (e.key === "Enter" || e.key === "Escape") input.blur();
  };
  row.append("", input);
  return row;
}
function nameField() {
  var input = el("input", "fe-name-now");
  input.value = keptInTab(DRAFT) || "";
  input.oninput = function () {
    keepInTab(DRAFT, input.value || null);
  };
  input.onkeydown = function (e) {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") nameNow(input);
  };
  return input;
}
function nameNow(input) {
  if (blocked() || sending) return;
  takeHeld()
    .then(function (outside) {
      if (outside === "taken")
        return say(
          t(
            "外面刚改过这份稿，先看一眼，再按一次回车",
            "The deck just changed outside. Take a look, then press Enter again",
          ),
        );
      if (outside === "stuck")
        return say(
          t(
            "外面改过这份稿，页面还没换上：先把写到一半的批注发出去或删掉，再按一次回车",
            "The deck changed outside and the page is waiting: send or clear your unfinished comment, then press Enter again",
          ),
        );
      return giveName(input);
    })
    .catch(function () {
      hold(false);
      say(t("没记下，本地服务停了", "Not named: the local server stopped"));
    });
}
function giveName(input) {
  var typed = input.value;
  hold(true);
  return post("api/archive/name", { name: typed }).then(function (res) {
    hold(false);
    if (res.code !== 200) {
      say(res.body.error);
      return;
    }
    if (input.value === typed) {
      input.value = "";
      keepInTab(DRAFT, null);
    }
    say(t("记下了：「" + res.body.name + "」", "Named “" + res.body.name + "”"));
    redrawSide();
  });
}
