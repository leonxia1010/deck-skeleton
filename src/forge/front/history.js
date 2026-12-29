import { el, get, NAME, norm, post, same, t, who } from "./dom.js";
import { isLayer, numberOf } from "./address.js";
import { nameAt } from "./variants.ts";
import { redrawSide } from "./comments.js";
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
import { keptRows, startOver } from "./kept.ts";
import { languageName } from "./menus.ts";
import { say } from "./notice.ts";
import { pointAt } from "./point.ts";
import { commit } from "./text.js";
import { go, inMaster, showAt } from "./ui.ts";
import * as host from "./host.ts";

var PER_PAGE = 200;
var last = null,
  archives = null,
  opened = {},
  shown = PER_PAGE;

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
      return Promise.all((res.body.files || [res.body.file]).filter(known).map(reload)).then(
        function () {
          layPages();
          say(undoneWords(res.body));
          redrawSide();
        },
      );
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
  if (!served)
    return t(
      "要在页面上改，先在稿子目录里启动本地服务：bun skeleton/cli.js serve",
      "To edit here, start the local server in the deck folder first: bun skeleton/cli.js serve",
    );
  if (!local)
    return t(
      "只能在开着本地服务的那台电脑上改。这里能看、能提意见",
      "Editing only works on the computer that runs the local server. Here you can view and comment",
    );
  return "";
}
function swapped(what) {
  var m = /^全部替换：(.+?) → (.*)$/.exec(what);
  if (!m) return what;
  return m[2]
    ? t("把「" + m[1] + "」换成「" + m[2] + "」", "“" + m[1] + "” → “" + m[2] + "”")
    : t("把「" + m[1] + "」删掉", "Removed “" + m[1] + "”");
}
function here(c) {
  return !isLook(c) && (isLayer(c) || !!numberOf(c));
}
function placeOf(c) {
  var page = isLayer(c)
    ? c.page
    : numberOf(c)
      ? t("第 " + numberOf(c) + " 页" + nameAt(c.file, "的"), "Slide " + numberOf(c))
      : t("删掉的页", "Deleted slide");
  return [
    page,
    host.deck.langs.length > 1 && c.lang ? languageName(c.lang) : "",
    c.op === "notes" && c.batch
      ? t("讲稿", "Notes")
      : c.label || c.batch || c.op === "text"
        ? ""
        : c.what,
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
          "Only " + languageName(c.lang) + " changed, to sync",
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
  var there = here(c) && c.op !== "restore",
    empty = t("（空）", "(empty)"),
    body = c.label
      ? words([["ins", c.what + "　" + c.label]])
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
function draw(list) {
  list.innerHTML = "";
  [last && last.error, archives && (archives.error || archives.unavailable)]
    .filter(Boolean)
    .forEach(function (said) {
      list.appendChild(el("p", "rv-hint", said));
    });
  var j = last && !last.error ? last : { changes: [] };
  var entries = entriesOf(j).map(function (group) {
    return {
      ts: group[0].ts,
      node: function () {
        return group[0].batch ? batchRow(group, j) : oneRow(group[0], j);
      },
    };
  });
  if (archives && archives.timeline)
    entries = keptRows(archives, function () {
      draw(list);
    })
      .map(function (x) {
        return {
          ts: x.ts,
          node: function () {
            return x.node;
          },
        };
      })
      .concat(entries);
  entries.sort(function (a, b) {
    return Date.parse(b.ts) - Date.parse(a.ts);
  });
  if (!entries.length && last && !last.error)
    list.appendChild(el("p", "fe-nothing", t("还没有存过改动", "No saved changes yet")));
  entries.slice(0, shown).forEach(function (x) {
    list.appendChild(x.node());
  });
  if (entries.length <= shown) return;
  var older = el(
    "button",
    "fe-older",
    t("更早的 " + (entries.length - shown) + " 条", entries.length - shown + " earlier"),
  );
  older.onclick = function () {
    shown += PER_PAGE;
    draw(list);
  };
  list.appendChild(older);
}
export function history(into) {
  into.innerHTML = "";
  if (!served || !local) {
    into.appendChild(el("p", "rv-hint", why()));
    return;
  }
  into.classList.add("fe-history");
  into.appendChild(signature());
  var list = el("div", "fe-changes");
  into.appendChild(list);
  if (last) draw(list);
  Promise.all(["api/changes", "api/archives"].map(get))
    .then(function (res) {
      var now = res.map(function (x) {
        return x.code === 200 ? x.body : { error: x.body.error };
      });
      if (!list.isConnected || same([last, archives], now)) return;
      last = now[0];
      archives = now[1];
      draw(list);
    })
    .catch(function () {});
}
function signature() {
  var row = el("label", "fe-who", t("你的名字", "Your name")),
    input = el("input");
  input.value = who();
  input.maxLength = 40;
  input.placeholder = t("写在改动和批注里", "Shown on changes and comments");
  input.title = t("记在这台电脑的浏览器里", "Kept in this browser");
  input.onchange = function () {
    try {
      localStorage.setItem(NAME, input.value.trim());
    } catch (e) {}
  };
  input.onkeydown = function (e) {
    e.stopPropagation();
    if (e.key === "Enter" || e.key === "Escape") input.blur();
  };
  row.appendChild(input);
  return row;
}
