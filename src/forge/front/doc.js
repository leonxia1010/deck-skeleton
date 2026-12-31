import {
  copy,
  get,
  isObj,
  norm,
  once,
  post,
  same,
  sectionOf,
  stage,
  t,
  who,
  without,
} from "./dom.js";
import {
  addr,
  bench,
  cellsOf,
  DECK_FILE,
  findBlock,
  homeKey,
  inUse,
  isLayer,
  layersIn,
  listOf,
  MASTER,
  nodeAt,
  nodeOf,
  numberOf,
  pageFile,
  pageFileOf,
  pageSecs,
  refKey,
  refOf,
  sameWhere,
  setGroups,
  slide,
  textKey,
  variants,
  whereOf,
} from "./address.js";
import {
  clearGhost,
  dropGhost,
  ghostOps,
  outOfReach,
  placeBox,
  pressing,
  rename,
  warnAfter,
} from "./canvas.js";
import { openClash } from "./clash.ts";
import { clearWarning, say, warn } from "./notice.ts";
import { addMark, redrawSide } from "./comments.js";
import { land, layerName, layerTitle, movePicks, naming, newPage, paint, rows } from "./pages.js";
import { wear } from "./worn.ts";
import { commit, cur, finish, plainOf, rebreak, redraw, step, saveHere } from "./text.js";
import { noteTyped, settleNote } from "./page-notes.ts";
import { draftWebs, keepWeb, settleWeb, webTyped } from "./webs.ts";
import { go, inMaster, layerIndex, revealSide, showAt, ui } from "./ui.ts";
import { drawnAside, putBack, seatFile, takeAway } from "./variants.ts";
import { hear, listing, tellLost } from "./outside.ts";
import { TOO_FAR } from "../offpage.ts";
import { remarked, sectionName } from "../sections.ts";
import * as host from "./host.ts";

export var served = false,
  local = false,
  sending = false,
  revs = {},
  raws = {};
export var pend = {},
  past = [],
  future = [],
  ops = [],
  work = {},
  aim = null,
  renumbered = false,
  arriving = [];
export var unseen = {},
  reading = 0,
  disk = [],
  taken = [],
  lost = {},
  stash = {},
  laid = "",
  landing = null,
  mustKeep = "",
  copied = false;

export function open(body) {
  served = true;
  local = !!body.local;
  mustKeep = body.mustKeep || "";
  copied = !!body.copy;
  revs = body.revs;
  raws = body.raws;
  var painted = host.drawn().revs;
  Object.keys(revs).forEach(function (f) {
    if (painted[f] !== revs[f]) unseen[f] = painted[f] || "";
  });
  disk = body.pages;
  taken = body.taken;
  setGroups(body.variants);
  laid = JSON.stringify(pagesNow().map(laidAs));
  hadHistory = !!body.undo;
}
function laidAs(p) {
  return [p.file, p.hidden, p.for, p.section];
}
export function savedAside() {
  savedOnce = true;
}
export function hold(on) {
  sending = on;
  if (!on) resume(false);
}
export function landOn(files) {
  landing = files;
}
export function aimAt(layer) {
  aim = layer;
}
export function keepStored(src) {
  stored.push(src);
}
var copied = "";
export function keepCopied(text) {
  copied = text;
}
export function track(r) {
  ground(r);
  return (pend[r.key] = r);
}
export function record(x) {
  past.push(x);
  future = [];
}

function blockIn(raw, r) {
  return raw ? findBlock(listOf(raw, r, r.lang), r.id) : null;
}
export function blockOf(r) {
  return blockIn(work[r.file] || raws[r.file], r);
}
export function deckNow() {
  return work[DECK_FILE] || raws[DECK_FILE] || {};
}
export function sourceOf(r) {
  return textIn(blockOf(r), r);
}
function homeOf(e) {
  return e.of || e.file;
}
function spotOf(e) {
  if (isNotes(e)) return JSON.stringify([e.op, e.file, e.lang]);
  if (/^(page-(del|hide|show|for|section)|layout|transition)$/.test(e.op))
    return JSON.stringify([e.op.replace("show", "hide"), e.file]);
  return e.id == null || /^(add|paste)$/.test(e.op)
    ? null
    : JSON.stringify(["block", e.file, e.layout == null ? null : e.layout, e.id]);
}
function partIn(raw, e) {
  if (spotOf(e) === null) return null;
  if (isNotes(e)) return notesIn(raw, e.lang);
  if (e.op === "page-del") return raw;
  if (e.op === "page-for") return raw.for;
  if (e.op === "page-section") return raw.section;
  if (e.op === "layout" || e.op === "transition") return raw[e.op];
  if (isWhole(e)) return raw.hidden;
  return host.deck.langs.map(function (lang) {
    return findBlock(listOf(raw, e, lang), e.id);
  });
}
function seat(e) {
  based.set(e, { rev: revs[homeOf(e)], raw: raws[homeOf(e)] });
}
function kin(e) {
  var spot = spotOf(e);
  return spot === null
    ? [e]
    : ops.concat(dirty()).filter(function (x) {
        return spotOf(x) === spot;
      });
}
function ground(e) {
  var earlier = kin(e).filter(function (x) {
    return x !== e;
  })[0];
  if (earlier) based.set(e, based.get(earlier));
  else seat(e);
}
function stale(e) {
  var was = based.get(e),
    now = raws[homeOf(e)];
  return (
    !!was && !!was.raw && was.raw !== now && (!now || !same(partIn(was.raw, e), partIn(now, e)))
  );
}
function everyEdit() {
  return once(
    past.concat(future).reduce(
      function (all, x) {
        return all.concat(x.ops || [], x.took || [], x.later || [], x.r || []);
      },
      ops.concat(
        Object.keys(pend).map(function (k) {
          return pend[k];
        }),
      ),
    ),
  );
}
function reseat(file, rev, raw, ours, at) {
  if (at < (movedAt[file] || 0)) return false;
  movedAt[file] = at;
  var mine = everyEdit().filter(function (e) {
      return homeOf(e) === file;
    }),
    riding = mine.filter(function (e) {
      return !stale(e);
    });
  revs[file] = rev;
  raws[file] = raw;
  delete unseen[file];
  (ours
    ? riding
    : mine.filter(function (e) {
        return !stale(e);
      })
  ).forEach(seat);
  return true;
}
function textIn(b, r) {
  if (!b) return undefined;
  if (!r.cell) return textKey(b) ? b[textKey(b)] : undefined;
  var cells = Array.isArray(b.table) ? cellsOf(b.table[r.cell[0]]) : null;
  return cells ? cells[r.cell[1]] : undefined;
}
function fill(b, r, value) {
  if (!b) return;
  if (!r.cell) {
    b[textKey(b)] = copy(value);
    return;
  }
  cellsOf(b.table[r.cell[0]])[r.cell[1]] = copy(value);
}
export function listNow(w, lang) {
  return listOf(work[w.file] || raws[w.file], w, lang);
}
export function shownBlock(r) {
  var b = copy(blockOf(r));
  dirty().forEach(function (p) {
    if (p.lang === r.lang && sameWhere(p, r)) fill(findBlock([b], p.id), p, p.value);
  });
  return b;
}
export function originOf(r, langs, at) {
  var made = ops.filter(function (o) {
    return o.op === "paste" && sameWhere(o, r) && madeBy(o).indexOf(r.id) >= 0;
  })[0];
  if (made) return (made.value.of && made.value.of[madeBy(made).indexOf(r.id)]) || null;
  var file = ops.reduceRight(function (f, o) {
      return o.op === "page-copy" && o.file === f ? o.of : f;
    }, r.file),
    here = Object.assign({}, addr(r), { file: file }),
    was = {};
  langs.forEach(function (lang) {
    was[lang] = copy(findBlock(listOf(raws[file], here, lang), r.id)) || null;
  });
  if (
    !langs.some(function (lang) {
      return was[lang];
    })
  )
    return null;
  var use = variants[file] ? variants[file].use : 1;
  return Object.assign({ at: at }, here, use === 1 ? {} : { n: use }, { id: r.id, was: was });
}

function calmly(run) {
  if (pressing) queued.push(run);
  else run();
}
export function flush() {
  if (cur || pressing) return;
  var list = queued;
  queued = [];
  list.forEach(function (run) {
    run();
  });
  settleComing();
}
function dirtyOf(r) {
  return !same(r.value, r.src);
}
export function dirty() {
  return Object.keys(pend)
    .map(function (k) {
      return pend[k];
    })
    .filter(dirtyOf);
}
export function put(r, state) {
  r.html = state.html;
  r.value = state.value;
  if (!dirtyOf(r)) delete r.clash;
  var n = nodeOf(r);
  if (n && !(cur && cur.el === n)) {
    if (n.innerHTML !== r.html) n.innerHTML = r.html;
    rebreak(n);
    n.classList.toggle("ed-dirty", dirtyOf(r) && !r.clash);
    n.classList.toggle("ed-clash", !!r.clash);
    if (!n.getAttribute("class")) n.removeAttribute("class");
  }
  emit();
}
export function isLook(o) {
  return o.op === "look";
}
function isRename(o) {
  return o.op === "rename";
}
function makes(o) {
  return o.op === "layout-add" || o.op === "layout-copy";
}
export function drops(o) {
  return o.op === "layout-del";
}
export function layoutNames() {
  var deck = raws[DECK_FILE],
    names = isObj(deck) && isObj(deck.layouts) ? Object.keys(deck.layouts) : [];
  ops.forEach(function (o) {
    var k = names.indexOf(o.layout);
    if (makes(o)) names.splice(k < 0 ? names.length : k + 1, 0, o.value);
    else if (k >= 0 && isRename(o)) names[k] = o.value;
    else if (k >= 0 && drops(o)) names.splice(k, 1);
  });
  return names;
}
function isWhole(o) {
  return /^page-/.test(o.op);
}
export function isList(o) {
  return isWhole(o) && !/^page-(hide|show|for|section)$/.test(o.op);
}
export function makesPage(o) {
  return o.op === "page-add" || o.op === "page-copy";
}
export function nameIn(file) {
  return file
    .replace(/^pages\//, "")
    .replace(/\.forge$/, "")
    .replace(/^\p{Nd}+[-_]/u, "");
}
export function indexIn(list, file) {
  return list
    .map(function (p) {
      return p.file;
    })
    .indexOf(file);
}
function edited(file) {
  return ops.concat(dirty()).some(function (e) {
    return e.file === file;
  });
}
export function pagesNow(until) {
  var files = disk.slice();
  Object.keys(lost)
    .filter(edited)
    .forEach(function (f) {
      files.splice(files.indexOf(lost[f]) + 1, 0, f);
    });
  var list = files.map(function (f) {
    var raw = raws[f] || {};
    return {
      file: f,
      name: nameIn(f),
      layout: typeof raw.layout === "string" ? raw.layout : null,
      hidden: raw.hidden === true,
      for: Array.isArray(raw.for) && raw.for.length ? raw.for : null,
      transition: raw.transition == null ? null : raw.transition,
      section: sectionName(raw.section),
    };
  });
  function turn(next, how) {
    remarked(
      list,
      next.map(function (p) {
        return p.file;
      }),
      how,
    ).forEach(function (section, file) {
      next[indexIn(next, file)].section = section;
    });
    list = next;
  }
  (until || ops).forEach(function (o) {
    var k = indexIn(list, o.file);
    if (makesPage(o)) {
      var from =
        o.op === "page-add"
          ? { layout: o.value, hidden: false, for: null, transition: null }
          : list[indexIn(list, o.of)];
      if (from)
        list.splice(
          indexIn(list, o.after) + 1,
          0,
          Object.assign({}, from, { file: o.file, name: nameIn(o.file), section: null }),
        );
    } else if (o.op === "page-order")
      turn(
        list.slice().sort(function (a, b) {
          return o.value.indexOf(a.file) - o.value.indexOf(b.file);
        }),
        o,
      );
    else if (isRename(o))
      list.forEach(function (p) {
        if (p.layout === o.layout) p.layout = o.value;
      });
    else if (k < 0) return;
    else if (o.op === "page-del")
      turn(
        list.filter(function (p, n) {
          return n !== k;
        }),
      );
    else if (o.op === "page-section") list[k].section = o.value;
    else if (o.op === "page-hide" || o.op === "page-show") list[k].hidden = o.op === "page-hide";
    else if (o.op === "page-for") list[k].for = o.value;
    else if (o.op === "layout") list[k].layout = o.value;
    else if (o.op === "transition") list[k].transition = o.value;
  });
  return list;
}
function isNotes(o) {
  return o.op === "notes";
}
export function notesNow(file, lang) {
  var mine = ops
    .filter(function (o) {
      return isNotes(o) && o.file === file && o.lang === lang;
    })
    .pop();
  return mine ? mine.value : notesIn(raws[file] || work[file], lang);
}
function notesIn(raw, lang) {
  return (raw && isObj(raw[lang]) && raw[lang].notes) || [];
}
export function known(file) {
  return file === DECK_FILE || indexIn(pagesNow(), pageFile(file)) >= 0;
}
export function pagesOn(name) {
  return pagesNow()
    .map(function (p, k) {
      return p.layout === name ? k + 1 : 0;
    })
    .filter(Boolean);
}
export function layPages() {
  if (!disk.length) return;
  var list = pagesNow(),
    there = list.filter(function (p) {
      return slide({ file: p.file }, host.deck.langs[0]) || stash[p.file];
    }),
    now = JSON.stringify(there.map(laidAs));
  if (now === laid) return;
  laid = now;
  putBack(
    list.map(function (p) {
      return p.file;
    }),
  );
  var here = host.current().name;
  host.deck.langs.forEach(function (lang) {
    var end = layersIn(lang)[0];
    pageSecs(lang).forEach(function (s) {
      var file = s.getAttribute("data-file");
      if (indexIn(list, pageFile(file)) >= 0) return;
      (stash[file] = stash[file] || {})[lang] = s;
      s.classList.remove("on");
      s.remove();
    });
    there.forEach(function (p, k) {
      var s =
        pageSecs(lang).filter(function (n) {
          return pageFileOf(n) === p.file;
        })[0] || stash[p.file][lang];
      if (pageSecs(lang)[k] !== s) end.parentNode.insertBefore(s, pageSecs(lang)[k] || end);
      [s]
        .concat(
          [].filter.call(bench.children, function (n) {
            return n.lang === lang && pageFileOf(n) === p.file;
          }),
        )
        .forEach(function (n) {
          n.toggleAttribute("data-hidden", p.hidden);
          if (p.for) n.setAttribute("data-page-for", p.for.join(" "));
          else n.removeAttribute("data-page-for");
        });
    });
  });
  host.setPages(
    there.map(function (p) {
      return p.name;
    }),
  );
  if (!inMaster()) host.reread(here);
  host.renumber();
  redrawSide();
  land();
  Object.keys(unpainted)
    .filter(known)
    .forEach(function (f) {
      delete unpainted[f];
      preview(f);
    });
}
function rekey(map, to) {
  var was = Object.assign({}, map);
  Object.keys(map).forEach(function (k) {
    delete map[k];
  });
  Object.keys(was).forEach(function (k) {
    map[to(k)] = was[k];
  });
  return map;
}
function refile(moves, inside) {
  var to = function (f) {
      return Object.prototype.hasOwnProperty.call(moves, f) ? moves[f] : f;
    },
    steps = past.concat(future),
    keys = {};
  [revs, raws, unseen, work, stash, paintedAt, movedAt, asked, held, unpainted].forEach(
    function (map) {
      rekey(map, to);
    },
  );
  once(
    steps.reduce(function (all, x) {
      return all.concat(x.ops || []);
    }, ops),
  ).forEach(function (o) {
    if (inside && (isWhole(o) || o.op === "transition")) return;
    ["file", "of", "after", "under"].forEach(function (k) {
      if (o[k] != null) o[k] = to(o[k]);
    });
    if (o.op === "page-order") {
      o.value = o.value.map(to);
      o.moved = o.moved.map(to);
    }
  });
  once(
    steps.reduce(
      function (all, x) {
        return all.concat(x.took || [], x.later || [], x.r || []);
      },
      Object.keys(pend).map(function (k) {
        return pend[k];
      }),
    ),
  ).forEach(function (r) {
    var was = r.key;
    r.file = to(r.file);
    r.key = keys[was] = refKey(r) + was.slice(was.lastIndexOf("|"));
  });
  rekey(pend, function (k) {
    return keys[k];
  });
  steps.forEach(function (x) {
    if (x.key) x.key = keys[x.key] || x.key;
    if (x.coming) x.at.file = to(x.at.file);
  });
  rename(function (r) {
    r.file = to(r.file);
  });
  if (!inside) {
    movePicks(to);
    setGroups(
      Object.fromEntries(
        Object.keys(variants).map(function (page) {
          return [
            to(page),
            {
              use: variants[page].use,
              all: variants[page].all.map(function (v) {
                return { n: v.n, file: to(v.file) };
              }),
            },
          ];
        }),
      ),
    );
  }
  var drawn = function (f) {
    return !inside || inside.indexOf(f) < 0 ? to(f) : f;
  };
  host.deck.langs.forEach(function (lang) {
    pageSecs(lang)
      .concat(
        Object.keys(stash)
          .map(function (f) {
            return stash[f][lang];
          })
          .filter(Boolean),
      )
      .forEach(function (s) {
        s.setAttribute("data-file", drawn(s.getAttribute("data-file")));
      });
  });
  [].forEach.call(bench.children, function (s) {
    s.setAttribute("data-file", drawn(s.getAttribute("data-file")));
  });
}
function alone(page) {
  var n = +(/~(\d+)$/.exec(revs[page]) || [0, 1])[1];
  return { use: n, all: [{ n: n, file: page }] };
}
export function takeGroups(next) {
  var was = Object.assign({}, variants),
    moves = {},
    gone = [],
    still = [],
    back = [],
    known = {};
  Object.keys(next)
    .filter(function (page) {
      return !was[page] && revs[page];
    })
    .forEach(function (page) {
      was[page] = alone(page);
    });
  Object.keys(was).forEach(function (page) {
    var all = was[page].all,
      now = next[page] || { all: [] },
      fileOf = function (n) {
        return (
          now.all.filter(function (v) {
            return v.n === n;
          })[0] || {}
        ).file;
      },
      whole = fileOf(was[page].use) !== undefined;
    all.forEach(function (v) {
      known[page + "~" + v.n] = 1;
      var to = whole ? fileOf(v.n) : undefined;
      if (to === undefined) {
        if (v.file !== page) gone.push(v.file);
      } else if (to !== v.file) moves[v.file] = to;
    });
    if (!whole || now.use === was[page].use) return;
    var coming = all.filter(function (v) {
      return v.n === now.use;
    })[0];
    if (!coming || !slide({ file: coming.file }, host.deck.langs[0])) still.push(page);
    if (
      !(cur && cur.r.file === page) &&
      pageSecs(host.deck.langs[0]).some(function (s) {
        return s.getAttribute("data-file") === page;
      })
    )
      back.push(page);
  });
  if (gone.indexOf(host.current().el.getAttribute("data-file")) >= 0) commit();
  var lostEdits = gone.filter(function (f) {
    return mine(f).length;
  });
  gone.forEach(function (f) {
    giveUp(f);
    takeAway(f);
    [raws, revs, unseen, work].forEach(function (map) {
      delete map[f];
    });
  });
  if (Object.keys(moves).length) refile(moves, still);
  still.forEach(function (page) {
    unseen[page] = "";
  });
  var changed = !same(variants, next);
  setGroups(next);
  back.forEach(seatFile);
  if (gone.length) emit();
  if (changed) document.dispatchEvent(new CustomEvent("deck:takes"));
  return {
    made: Object.keys(next).filter(function (page) {
      return next[page].all.some(function (v) {
        return v.file !== page && !known[page + "~" + v.n];
      });
    }),
    used: Object.keys(next).filter(function (page) {
      return was[page] && was[page].use !== next[page].use;
    }),
    gone: Object.keys(was).filter(function (page) {
      return next[page] ? next[page].all.length < was[page].all.length : disk.indexOf(page) >= 0;
    }),
    lost: lostEdits.length > 0,
    still: still,
    to:
      gone.length || Object.keys(moves).length
        ? function (f) {
            return moves[f] || f;
          }
        : null,
  };
}
function regroup(body) {
  var takes = takeGroups(body.variants);
  hear(takes);
  takes.still
    .filter(function (f) {
      return !raws[f];
    })
    .forEach(function (f) {
      revs[f] = body.revs[f];
      raws[f] = body.raws[f];
    });
  return takes;
}
function mourn(takes) {
  if (!takes.lost) return;
  if (sending) onceSaved(tellLost);
  else tellLost();
}
export function follow() {
  return get("api/edit").then(function (res) {
    if (res.code !== 200) return null;
    if (same(res.body.pages, disk)) {
      var turned = regroup(res.body);
      mourn(turned);
      return Promise.all(turned.still.map(reload)).then(function () {
        return turned.to;
      });
    }
    var at = {},
      moves = {},
      was = disk,
      home = function (f) {
        return moves[f] || f;
      };
    res.body.pages.forEach(function (f) {
      at[nameIn(f)] = f;
    });
    was.concat(Object.keys(lost)).forEach(function (f) {
      var to = at[nameIn(f)];
      if (to && to !== f) moves[f] = to;
    });
    refile(moves);
    var takes = regroup(res.body);
    was = was.map(home);
    rekey(lost, home);
    disk = res.body.pages;
    taken = res.body.taken;
    var before = function (f) {
        return (
          was
            .slice(0, Math.max(was.indexOf(f), 0))
            .filter(function (x) {
              return disk.indexOf(x) >= 0;
            })
            .pop() || null
        );
      },
      gone = was.filter(function (f) {
        return disk.indexOf(f) < 0;
      });
    Object.keys(lost).forEach(function (f) {
      if (disk.indexOf(f) >= 0) delete lost[f];
      else lost[f] = home(lost[f]);
    });
    gone.forEach(function (f) {
      lost[f] = before(f);
      delete raws[f];
      delete revs[f];
    });
    ops = ops.filter(function (o) {
      return o.op !== "page-del" || gone.indexOf(o.file) < 0;
    });
    ops.forEach(function (o) {
      if (gone.indexOf(o.after) >= 0) o.after = before(o.after) || disk[0];
    });
    ops.filter(makesPage).forEach(function (o) {
      if (taken.indexOf(nameIn(o.file)) < 0) return;
      var fresh = {};
      fresh[o.file] = newPage(o.op === "page-add" ? "page" : nameIn(o.of), []);
      refile(fresh);
    });
    ops = ops.filter(function (o, k) {
      if (o.op !== "page-order") return true;
      var want = o.value,
        there = pagesNow(ops.slice(0, k)).map(function (p) {
          return p.file;
        });
      o.moved = o.moved.filter(function (f) {
        return there.indexOf(f) >= 0;
      });
      o.value = there.filter(function (f) {
        return o.moved.indexOf(f) < 0;
      });
      want
        .filter(function (f) {
          return o.moved.indexOf(f) >= 0;
        })
        .forEach(function (f) {
          var ahead = want
            .slice(0, want.indexOf(f))
            .filter(function (x) {
              return o.value.indexOf(x) >= 0;
            })
            .pop();
          o.value.splice(o.value.indexOf(ahead) + 1, 0, f);
        });
      if (there.indexOf(o.under) < 0) delete o.under;
      return o.moved.length > 0;
    });
    var fresh = disk.filter(function (f) {
      return !raws[f];
    });
    fresh.forEach(function (f) {
      revs[f] = res.body.revs[f];
      raws[f] = res.body.raws[f];
    });
    layPages();
    listing(was.map(nameIn), disk.map(nameIn));
    document.dispatchEvent(new CustomEvent("deck:pages"));
    mourn(takes);
    return Promise.all(once(fresh.concat(takes.still)).map(reload)).then(function () {
      return function (f) {
        return takes.to ? takes.to(home(f)) : home(f);
      };
    });
  });
}
function sent(e, build) {
  return post("api/edit", build()).then(function (res) {
    return res.code !== 409
      ? res
      : follow()
          .then(function (moved) {
            return moved || freshIds(e);
          })
          .then(function (again) {
            return forgotten(e) ? null : again ? post("api/edit", build()) : res;
          });
  });
}
function forgotten(e) {
  return e.op ? ops.indexOf(e) < 0 : pend[e.key] !== e;
}
function freshIds(o) {
  if (o.op !== "paste" || !o.ids) return Promise.resolve(false);
  return post("api/preview", {
    file: o.file,
    ops: ops.slice(0, ops.indexOf(o)).concat(without(o, ["ids"])),
    texts: [],
  }).then(function (res) {
    var made = res.code === 200 && !res.body.failed && res.body.added.pop(),
      to = {},
      keys = {};
    if (!made || same(made.ids, o.ids)) return false;
    o.ids.forEach(function (id, k) {
      to[id] = made.ids[k];
    });
    var since = past
      .slice(
        past.findIndex(function (x) {
          return x.ops && x.ops.indexOf(o) >= 0;
        }) + 1,
      )
      .concat(future);
    once(
      since.reduce(function (all, x) {
        return all.concat(x.ops || [], x.took || [], x.later || [], x.r || []);
      }, dirty()),
    ).forEach(function (e) {
      if (!sameWhere(e, o) || !to[e.id]) return;
      e.id = to[e.id];
      if (e.key && !e.op) {
        var was = e.key;
        e.key = keys[was] = refKey(e) + was.slice(was.lastIndexOf("|"));
      }
    });
    rekey(pend, function (k) {
      return keys[k] || k;
    });
    since.forEach(function (x) {
      if (x.key) x.key = keys[x.key] || x.key;
    });
    rename(function (r) {
      if (sameWhere(r, o) && to[r.id]) r.id = to[r.id];
    });
    host.deck.langs.forEach(function (lang) {
      var r = Object.assign(addr(o), { lang: lang }),
        drawn = o.ids.map(function (id) {
          return [
            nodeAt(Object.assign({}, r, { id: id })),
            findBlock(listNow(o, lang), id),
            to[id],
          ];
        });
      drawn.forEach(function (x) {
        if (x[0]) x[0].setAttribute("data-id", x[2]);
        if (x[1] && work[o.file]) x[1].id = x[2];
      });
    });
    o.ids = made.ids;
    return true;
  });
}
export function settle(b) {
  if (b.moves) refile(b.moves);
  if (b.variants) takeGroups(b.variants);
  if (!b.pages) return;
  disk = b.pages;
  document.dispatchEvent(new CustomEvent("deck:pages"));
  if (b.rev) {
    revs[b.file] = b.rev;
    raws[b.file] = (b.raws || {})[b.file] || raws[b.file] || copy(work[b.file]) || {};
  }
  Object.keys(raws).forEach(function (f) {
    if (f !== DECK_FILE && disk.indexOf(pageFile(f)) < 0) {
      delete raws[f];
      delete revs[f];
    }
  });
}
export function freeName(op, source, taken) {
  var base = op === "layout-add" ? "版式" : source + " 副本",
    n = op === "layout-add" ? 1 : 2,
    name = op === "layout-add" ? base + " " + n++ : base;
  while (taken.indexOf(name) >= 0) name = base + " " + n++;
  return name;
}
function relink(o, to) {
  var was = o.value,
    later = ops.slice(ops.indexOf(o) + 1),
    kept = true;
  later.forEach(function (x) {
    if (!kept) return;
    if (x.op === "layout" || x.op === "page-add") {
      if (x.value === was) x.value = to;
      return;
    }
    if (x.layout !== was) return;
    x.layout = to;
    kept = !isRename(x) && !drops(x);
  });
  if (kept)
    Object.keys(pend).forEach(function (k) {
      var r = pend[k];
      if (!isLayer(r) || r.layout !== was) return;
      delete pend[k];
      r.layout = to;
      r.key = refKey(r) + k.slice(k.lastIndexOf("|"));
      pend[r.key] = r;
      past.concat(future).forEach(function (x) {
        if (x.key === k) x.key = r.key;
      });
    });
  o.value = to;
}
function wherever(o) {
  var name = isRename(o) || makes(o) ? o.value : o.layout;
  ops.slice(ops.indexOf(o) + 1).forEach(function (x) {
    if (isRename(x) && x.layout === name) name = x.value;
  });
  return name == null ? addr(o) : { file: o.file, layout: name };
}
function emit() {
  var d = dirty(),
    pages = {},
    yet = coming(),
    left = d.length + ops.length + yet.length;
  if (!left) stuck = false;
  yet.forEach(function (x) {
    pages[homeKey(x.at)] = 1;
  });
  d.forEach(function (r) {
    pages[homeKey(r)] = 1;
  });
  ops.forEach(function (o) {
    (o.moved || [wherever(o)]).forEach(function (w) {
      pages[homeKey(o.moved ? { file: w } : w)] = 1;
    });
  });
  document.dispatchEvent(
    new CustomEvent("deck:dirty", {
      detail: {
        unsaved: left,
        failed: stuck ? left : clashes().length,
        saving: sending || next.indexOf(saveHere) >= 0,
        pages: pages,
      },
    }),
  );
}

function travel(from, to, which) {
  if (cur) {
    step(which === "before");
    return true;
  }
  var x = from.pop();
  while (x && !x.ops && !pend[x.key] && !x.r) x = from.pop();
  if (!x) return false;
  to.push(x);
  if (x.coming) {
    showAt(x.at, x.lang);
    emit();
    settleComing();
    return true;
  }
  if (x.ops && x.ops.some(isWhole)) {
    if (inMaster()) go({ at: "edit" });
    var undoing = which === "before",
      back = x.ops
        .filter(function (y) {
          return undoing ? y.op === "page-del" : makesPage(y);
        })
        .map(function (y) {
          return y.file;
        });
    landing = back.length ? back : null;
    if (undoing) unstageOps(x);
    else stageOps(x);
    return true;
  }
  if (x.ops) {
    var o =
        x.ops.filter(function (y) {
          return makes(y) || drops(y);
        })[0] || x.ops[0],
      back = which === "before";
    if (makes(o) || drops(o)) {
      if (makes(o) === back) showAt({ file: DECK_FILE, layout: o.layout }, host.current().lang);
      else {
        if (!inMaster()) go({ at: "master", layer: { file: DECK_FILE } });
        aim = { layout: makes(o) ? o.value : o.layout };
      }
    } else if (!isLook(o))
      showAt(
        isRename(o) && back ? { file: o.file, layout: o.value } : o,
        o.lang || host.current().lang,
      );
    if (back) unstageOps(x);
    else stageOps(x);
    return true;
  }
  var r = (pend[x.key] = pend[x.key] || x.r);
  showAt(r, r.lang);
  put(r, x[which]);
  if (isLayer(r) || (!dirtyOf(r) && !same(sourceOf(r), r.value))) preview(r.file);
  return true;
}
export function canUndo() {
  return past.length > 0;
}
export function canRedo() {
  return future.length > 0;
}
export function undo() {
  settleNote();
  if (naming) naming(true);
  var x = past[past.length - 1];
  if (sending && !cur && going.indexOf(x) >= 0) {
    onceSaved(function () {
      if (past.indexOf(x) < 0) allUndone();
      else if (past[past.length - 1] === x) undo();
    });
    return;
  }
  if (!travel(past, future, "before")) allUndone();
}
function allUndone() {
  if (savedOnce || hadHistory)
    say(
      t(
        "没保存的都撤完了，存过的在改动历史里撤",
        "Unsaved changes are all undone. Undo saved ones in History",
      ),
      [
        t("改动历史", "History"),
        function () {
          revealSide("history");
        },
      ],
    );
  else say(t("没有可以撤销的了", "Nothing to undo"));
}
export function redo() {
  settleNote();
  if (naming) naming(true);
  if (!travel(future, past, "after")) say(t("没有可以重做的了", "Nothing to redo"));
}

var savedOnce = false,
  hadHistory = false,
  stuck = false,
  refused = new Map(),
  going = [],
  next = [],
  held = {},
  unpainted = {};
function onceSaved(run) {
  if (run !== saveHere || next.indexOf(run) < 0) next.push(run);
}
function resume(again) {
  var files = Object.keys(held);
  held = {};
  if (!again)
    next = next.filter(function (run) {
      return run !== saveHere;
    });
  files.forEach(function (f) {
    preview(f);
  });
  settleComing();
  carryOn();
}
function carryOn() {
  while (next.length && !sending && !coming().length) next.shift()();
}
function clashOf(r) {
  return r.clash || refused.get(r);
}
function textAt(raw, r) {
  return raw && (isNotes(r) ? notesIn(raw, r.lang) : textIn(blockIn(raw, r), r));
}
function inFile(r) {
  return textAt(raws[r.file], r);
}
function clashes() {
  return dirty().concat(ops).filter(clashOf);
}
function heldBack(e) {
  var k = ops.indexOf(e);
  return kin(e).some(function (x) {
    return x !== e && refused.has(x) && (k < 0 || ops.indexOf(x) < k);
  });
}
function isTyped(e) {
  return !e.op || e.op === "text" || isNotes(e);
}
function overtaken(o) {
  var rest = ops.slice(ops.indexOf(o) + 1),
    next = rest.findIndex(function (x) {
      return isNotes(x) && x.file === o.file && x.lang === o.lang;
    });
  return (
    isNotes(o) && next >= 0 && rest[next].batch === o.batch && !rest.slice(0, next).some(isList)
  );
}
function pictured(o) {
  if (o.op === "paste") return repictured(o);
  var last =
    o.op === "image" || (o.op === "add" && o.value.kind === "image")
      ? kinAfter(o)
          .filter(function (x) {
            return x.op === "image" && x.lang === o.lang;
          })
          .pop()
      : null;
  if (!last) return {};
  return o.op === "image"
    ? { src: last.src, value: last.value }
    : last.src
      ? { value: Object.assign({}, o.value, { src: last.src }) }
      : {};
}
function repictured(o) {
  var ids = madeBy(o),
    blocks = Object.assign({}, o.value.blocks),
    swaps = ops.slice(ops.indexOf(o) + 1).filter(function (x) {
      return x.op === "image" && x.src && ids.indexOf(x.id) >= 0 && sameWhere(x, o);
    });
  swaps.forEach(function (x) {
    var k = ids.indexOf(x.id),
      was = blocks[x.lang][k].image;
    Object.keys(blocks).forEach(function (lang) {
      blocks[lang] = blocks[lang].map(function (b, n) {
        return n === k && b.image === was ? Object.assign({}, b, { image: x.src }) : b;
      });
    });
  });
  return swaps.length ? { value: Object.assign({}, o.value, { blocks: blocks }) } : {};
}
function kinAfter(o) {
  return ops.slice(ops.indexOf(o) + 1).filter(function (x) {
    return x.id != null && x.id === o.id && sameWhere(x, o);
  });
}
function handBack() {
  if (
    past.concat(future).some(function (x) {
      return x.coming;
    })
  )
    return;
  var inUse = JSON.stringify([raws, everyEdit()]) + copied,
    idle = stored.filter(function (src) {
      return inUse.indexOf(src) < 0;
    });
  if (!idle.length) return;
  stored = stored.filter(function (src) {
    return idle.indexOf(src) < 0;
  });
  post("api/asset", { drop: idle }).catch(function () {});
}
function revFor(e) {
  return stale(e) ? based.get(e).rev : revs[homeOf(e)];
}
export function save() {
  if (sending) {
    onceSaved(saveHere);
    return;
  }
  var typed = !!cur;
  commit();
  if (naming) naming(true);
  if (coming().length) {
    onceSaved(saveHere);
    if (!typed) {
      emit();
      return;
    }
  }
  clearWarning();
  stuck = false;
  var list = dirty().filter(function (r) {
      return !r.clash && !heldBack(r);
    }),
    staged = ops.filter(function (o) {
      return !refused.has(o) && !heldBack(o);
    });
  if (!list.length && !staged.length) {
    emit();
    if (clashes().length) showClash(clashes()[0]);
    return;
  }
  ops = ops.filter(function (o) {
    return !overtaken(o);
  });
  staged = staged.filter(function (o) {
    return ops.indexOf(o) >= 0;
  });
  sending = true;
  going = past.concat(future);
  renumbered = false;
  emit();
  var wrote = 0,
    counted = {},
    files = {},
    failed = null,
    missed = null,
    culprit = null,
    images = [],
    last = null;
  function drawAgain(f) {
    files[nameIn(f)] = 1;
  }
  function saved(res) {
    Object.keys(res.body.raws).forEach(function (f) {
      reseat(f, (res.body.revs || {})[f] || res.body.rev, res.body.raws[f], true, ++paints);
    });
    keepWeb(res.body.web).forEach(drawAgain);
  }
  staged
    .reduce(function (chain, o) {
      return chain.then(function () {
        if (failed || heldBack(o)) return;
        return sent(o, function () {
          return Object.assign(
            without(o, ["file"]),
            { file: o.file, rev: revFor(o), by: who() },
            pictured(o),
            isList(o) ? { pages: disk, revs: revs } : {},
            last ? { join: last } : {},
            isRename(o) ? { revs: revs } : {},
          );
        }).then(function (res) {
          if (!res) return;
          if (!isList(o) || res.code !== 200) drawAgain(homeOf(o));
          if (res.code === 409 && isTyped(o)) {
            refused.set(o, why(res));
            return;
          }
          if (res.code === 409 && homeOf(o) in lost) {
            missed = why(res);
            return;
          }
          if (res.code !== 200) {
            failed = why(res);
            culprit = o;
            return;
          }
          if (isList(o)) settle(res.body);
          if (makesPage(o))
            everyEdit().forEach(function (x) {
              if (x.op === "page-del" && x.file === o.file) x.added = res.body.change.id;
            });
          var kept = Object.assign({}, o, pictured(o));
          ops = ops.filter(function (x) {
            return x !== o;
          });
          saved(res);
          (res.body.files || []).forEach(drawAgain);
          if (res.body.change)
            wrote += tally(
              counted,
              res.body.change,
              isList(o) || told(res.body.change, res.body.change.id === last),
            );
          if (res.body.change) last = res.body.change.id;
          if (o.op === "add" && res.body.change) o.id = res.body.change.block;
          if (o.op === "paste" && res.body.change)
            o.ids =
              o.ids ||
              once(
                res.body.change.steps.map(function (s) {
                  return s.new.id;
                }),
              );
          var srcs =
            o.op === "image"
              ? [kept.src]
              : o.op === "add"
                ? [kept.value.src]
                : o.op === "paste"
                  ? stored.filter(function (src) {
                      return JSON.stringify(o.value).indexOf(JSON.stringify(src)) >= 0;
                    })
                  : [];
          srcs.forEach(function (src) {
            if (stored.indexOf(src) >= 0 && images.indexOf(src) < 0) images.push(src);
          });
        });
      });
    }, Promise.resolve())
    .then(function () {
      return failed
        ? null
        : list.reduce(function (chain, r) {
            return chain.then(function () {
              if (failed || heldBack(r) || !dirtyOf(r)) return;
              var value = r.value;
              return sent(r, function () {
                return Object.assign(
                  addr(r),
                  { rev: revFor(r), lang: r.lang, id: r.id, op: "text", value: value, by: who() },
                  r.cell ? { cell: r.cell } : {},
                );
              }).then(function (res) {
                if (!res) return;
                drawAgain(r.file);
                if (res.code === 200) {
                  saved(res);
                  r.src = value;
                  wrote++;
                } else if (res.code === 409) r.clash = why(res);
                else failed = why(res);
              });
            });
          }, Promise.resolve());
    })
    .then(
      function () {
        failed = failed || missed;
        savedOnce = savedOnce || wrote > 0;
        Object.keys(pend).forEach(function (k) {
          if (!dirtyOf(pend[k]) && !(cur && cur.key === k)) delete pend[k];
        });
        past = past.filter(function (x) {
          if (!x.ops) return pend[x.key];
          if (x.coming) return true;
          x.ops = x.ops.filter(function (o) {
            return ops.indexOf(o) >= 0;
          });
          return x.ops.length;
        });
        future = future.filter(function (x) {
          return going.indexOf(x) < 0 || (!x.ops && pend[x.key]);
        });
        going = [];
        stuck = !!failed && !renumbered;
        sending = false;
        if (!failed && wrote && (!clashes().length || images.length))
          host.toast(
            t("保存了 " + wrote + " 处", "Saved " + wrote + (wrote > 1 ? " changes" : " change")) +
              images
                .map(function (src) {
                  return t(
                    "。新图存成了 " + src + "，记得在 assets/来源.md 补上它的来源",
                    ". The new image is " + src + "; add its source to assets/来源.md",
                  );
                })
                .join(""),
            images.length ? 6000 : 4000,
          );
        emit();
        layPages();
        resume(!failed);
        handBack();
        return Promise.all(
          disk
            .concat(DECK_FILE, asideFiles())
            .filter(function (f) {
              return files[nameIn(f)];
            })
            .map(reload),
        ).then(layPages);
      },
      function () {
        failed = t(
          "没存上，本地服务停了。改的还在页面上",
          "Not saved: the local server stopped. Your changes are still on the page",
        );
        stuck = true;
        sending = false;
        resume(false);
      },
    )
    .then(function () {
      if (culprit)
        kin(culprit)
          .filter(function (e) {
            return !isTyped(e);
          })
          .forEach(seat);
      emit();
      if (failed && renumbered) {
        renumbered = false;
        save();
        return;
      }
      var bad = clashes()[0];
      redrawSide();
      if (failed) warn(failed + (wrote ? kept(wrote) : ""), [t("再存一次", "Save again"), save]);
      else if (bad)
        calmly(function () {
          showClash(bad, wrote);
        });
    });
}
function asideFiles() {
  return Object.keys(raws).filter(function (f) {
    return pageFile(f) !== f;
  });
}
function tally(counted, change, on) {
  var was = !!counted[change.id];
  counted[change.id] = on;
  return on - was;
}
function told(change, joined) {
  return change.steps.length
    ? change.steps.some(function (s) {
        return !same(s.old, s.new);
      })
    : !joined;
}
function why(res) {
  return (
    (res.code === 409 && res.body.error) ||
    t("没存上，改的还在页面上。", "Not saved, your changes are still on the page. ") +
      (res.body.error || res.code)
  );
}
function kept(n) {
  return t("。另外 " + n + " 处已经存好了", ". " + n + " other changes are saved");
}
function filesTouched() {
  return Object.keys(pend)
    .map(function (k) {
      return pend[k].file;
    })
    .concat(
      ops.map(function (o) {
        return o.file;
      }),
    );
}
var dropping = null;
export function discard() {
  if (dropping) return dropping;
  function over() {
    dropping = null;
  }
  dropping = readFirst(filesTouched).then(function (got) {
    if (got.error) return { error: got.error };
    var count = unsaved();
    letGo();
    got.pages.forEach(function (page) {
      apply(page, ++paints);
    });
    emit();
    return { count: count };
  });
  dropping.then(over, over);
  return dropping;
}
function letGo() {
  settleNote(false);
  settleWeb(false);
  if (cur) {
    cur.el.innerHTML = cur.orig;
    finish();
  }
  if (naming) naming(false);
  Object.keys(asked).forEach(function (file) {
    asked[file]++;
  });
  pend = {};
  ops = [];
  work = {};
  clearGhost();
  past = [];
  future = [];
  stuck = false;
  refused.clear();
  aim = null;
  arriving = [];
  next = [];
  landing = null;
  layPages();
}

function apply(page, at) {
  if (cur || pressing) {
    queued.push(function () {
      apply(page, at);
    });
    return;
  }
  if (!reseat(page.file, page.rev, page.raw, false, at)) return;
  if (shownOn(page.file)) return preview(page.file);
  work[page.file] = null;
  paintPage(page, at);
}
function fitLayers(fresh) {
  var changed = false;
  host.deck.langs.forEach(function (lang) {
    var want = fresh.filter(function (n) {
        return n.hasAttribute("data-layer") && n.getAttribute("lang") === lang;
      }),
      have = [].slice.call(layersIn(lang));
    if (!want.length || want.length === have.length) return;
    changed = true;
    have.splice(want.length).forEach(function (n) {
      n.remove();
    });
    while (have.length < want.length) {
      var n = want[have.length].cloneNode(false);
      have[have.length - 1].after(n);
      have.push(n);
    }
  });
  return changed;
}
function paintPage(page, at) {
  if (cur || pressing) {
    var turn = asked[page.file];
    queued.push(function () {
      if (asked[page.file] === turn && !held[page.file]) paintPage(page, at);
    });
    return;
  }
  if (page.effects) host.lendEffects(page.effects);
  var fresh = page.secs.map(sectionOf);
  if (page.notes && pageFile(page.file) === page.file)
    host.putNotes(
      fresh
        .map(function (n) {
          return n.getAttribute("data-page");
        })
        .filter(Boolean),
      page.notes,
    );
  var made = fresh.filter(function (n) {
    return (
      !n.hasAttribute("data-layer") &&
      pageFileOf(n) === n.getAttribute("data-file") &&
      known(n.getAttribute("data-file")) &&
      !slide(whereOf(n), n.getAttribute("lang"))
    );
  });
  made.forEach(function (n) {
    var file = n.getAttribute("data-file");
    (stash[file] = stash[file] || {})[n.getAttribute("lang")] = n.cloneNode(false);
  });
  if (made.length) layPages();
  var painted = [],
    names = {},
    layers = {},
    stale = (paintedAt[DECK_FILE] || 0) > at,
    was = host.current(),
    here = whereOf(was.el),
    refit = !stale && fitLayers(fresh);
  if (page.look && !stale) wear(page.look);
  if (refit && naming) naming(true);
  dropGhost(page.file);
  fresh.forEach(function (fresh) {
    var lang = fresh.getAttribute("lang"),
      from = fresh.getAttribute("data-file"),
      sec;
    if (fresh.hasAttribute("data-layer")) {
      layers[lang] = (layers[lang] || 0) + 1;
      sec = layersIn(lang)[layers[lang] - 1];
    } else sec = slide(whereOf(fresh), lang);
    if (!sec || (paintedAt[from] || 0) > at) return;
    paintedAt[from] = at;
    fresh.classList.toggle("on", sec.classList.contains("on"));
    var home = sec.parentNode === bench ? bench : null;
    if (home) stage.appendChild(sec);
    redraw(sec, fresh);
    if (home) home.appendChild(sec);
    painted.push(sec);
    if (sec.hasAttribute("data-page")) names[sec.getAttribute("data-page")] = 1;
  });
  if (refit && inMaster()) host.layers(true, layerIndex(here, was.lang, was.index));
  Object.keys(pend).forEach(function (k) {
    var r = pend[k],
      sec = slide(r, r.lang);
    if (painted.indexOf(sec) < 0) return;
    var there = sourceOf(r);
    if (dirtyOf(r) && same(there, r.value)) {
      r.src = there;
      seat(r);
    }
    if (dirtyOf(r) || same(there, r.src)) {
      put(r, { html: r.html, value: r.value });
      return;
    }
    delete pend[k];
    past = past.filter(function (x) {
      return x.key !== k;
    });
    future.forEach(function (x) {
      if (x.key === k) x.r = r;
    });
  });
  host.renumber();
  rows().forEach(function (r) {
    if (painted.indexOf(inUse(r._s)) < 0) return;
    var name = r.querySelector(".fe-ln");
    if (name && !name.firstElementChild) name.textContent = layerName(r._s);
    if (r._done) paint(r);
  });
  emit();
  Object.keys(names).forEach(function (name) {
    document.dispatchEvent(new CustomEvent("deck:swap", { detail: name }));
  });
  document.dispatchEvent(new CustomEvent("deck:show", { detail: host.current() }));
  placeBox();
  warnAfter();
  if (page.file === DECK_FILE)
    drawnAside().forEach(function (f) {
      preview(f);
    });
  if (ui.side === "format") redrawSide();
  if (aim && inMaster() && slide({ file: DECK_FILE, layout: aim.layout }, host.current().lang)) {
    var then = aim.then;
    showAt({ file: DECK_FILE, layout: aim.layout }, host.current().lang);
    aim = null;
    if (then) then();
  }
  arrive();
}
function arrive() {
  var here = [];
  arriving = arriving.filter(function (x) {
    var nodes = madeBy(x.op)
      .map(function (id) {
        return nodeAt(Object.assign({}, x.op, { id: id }));
      })
      .filter(Boolean);
    if (nodes.length)
      here.push(function () {
        x.then(nodes, host.current().el.contains(nodes[0]));
      });
    return !nodes.length && ops.indexOf(x.op) >= 0;
  });
  here.forEach(function (run) {
    run();
  });
}
function coming() {
  return past.filter(function (x) {
    return x.coming;
  });
}
export function reserve(then) {
  commit();
  var page = host.current(),
    x = {
      ops: [],
      took: [],
      at: addr(whereOf(page.el)),
      lang: page.lang,
      then: then,
      coming: true,
    };
  record(x);
  emit();
  return function (make) {
    if (make) x.make = make;
    else
      [past, future].forEach(function (list) {
        if (list.indexOf(x) >= 0) list.splice(list.indexOf(x), 1);
      });
    settleComing();
    emit();
  };
}
function settleComing() {
  if (waiting || sending || cur || pressing) return;
  var x = coming()[0],
    page = x && slide(x.at, x.lang);
  if (!x) {
    carryOn();
    return;
  }
  if (!x.make) return;
  if (!page) {
    past.splice(past.indexOf(x), 1);
    say(
      t(
        x.at.layout == null
          ? "粘贴、插入的东西还没到，那一页就删了，没放上去"
          : "粘贴、插入的东西还没到，那个版式就没了，没放上去",
        "The page was removed before the content arrived, so it was not added",
      ),
    );
    emit();
    settleComing();
    return;
  }
  x.ops = [].concat(x.make(page, x.lang)).map(function (o) {
    return Object.assign(addr(x.at), { lang: x.lang }, o);
  });
  if (!x.ops.length) {
    past.splice(past.indexOf(x), 1);
    emit();
    settleComing();
    return;
  }
  delete x.coming;
  x.ops.forEach(ground);
  arriving.push({ op: x.ops[0], then: x.then });
  stageOps(x);
}
function madeBy(o) {
  return o.ids ? o.ids.slice(0, Object.values(o.value.blocks)[0].length) : o.id ? [o.id] : [];
}
export function seen() {
  return Object.assign({}, revs, unseen);
}
export function mine(file) {
  return ops.concat(dirty()).filter(function (e) {
    return e.file === file && e.op !== "page-order";
  });
}
export function giveUp(file) {
  mine(file).forEach(forget);
}
export function insist(file) {
  mine(file)
    .filter(function (e) {
      return e.op === "page-del";
    })
    .forEach(seat);
}
export function nextPaint() {
  return ++paints;
}
export function swapIn(pages, at) {
  var news = pages.filter(function (p) {
      return reseat(p.file, p.rev, p.raw, false, at);
    }),
    taken = news.filter(function (p) {
      return pageFile(p.file) === p.file || slide({ file: p.file }, host.deck.langs[0]);
    }),
    mixed = taken.filter(function (p) {
      return shownOn(p.file);
    });
  var plain = taken.filter(function (p) {
      return mixed.indexOf(p) < 0 && pageFile(p.file) === p.file;
    }),
    aside = taken.filter(function (p) {
      return mixed.indexOf(p) < 0 && pageFile(p.file) !== p.file;
    }),
    whole = plain.filter(function (p) {
      return p.file === DECK_FILE;
    });
  plain.forEach(function (p) {
    work[p.file] = null;
  });
  if (plain.length)
    paintPage(
      Object.assign({}, whole[0] || plain[0], {
        secs: [].concat.apply(
          [],
          (whole.length ? whole : plain).map(function (p) {
            return p.secs;
          }),
        ),
        notes: Object.assign.apply(
          null,
          [{}].concat(
            plain.map(function (p) {
              return p.notes;
            }),
          ),
        ),
      }),
      at,
    );
  aside.forEach(function (p) {
    work[p.file] = null;
    paintPage(p, at);
  });
  mixed.forEach(function (p) {
    preview(p.file);
  });
  layPages();
  return news;
}
function read(file) {
  reading++;
  return get("api/page?file=" + encodeURIComponent(file)).finally(function () {
    reading--;
  });
}
export function reload(file) {
  var at = ++paints;
  return read(file).then(function (res) {
    if (res.code !== 200) return res.body.error;
    if (sending) {
      held[file] = 1;
      return;
    }
    return Promise.resolve(apply(res.body, at)).then(function () {});
  });
}
function readFirst(wanted) {
  if (sending)
    return new Promise(function (done) {
      onceSaved(done);
    }).then(function () {
      return readFirst(wanted);
    });
  function files() {
    return once(wanted()).filter(function (f) {
      return f === DECK_FILE || disk.indexOf(pageFile(f)) >= 0;
    });
  }
  var asking = files(),
    at = ++paints;
  return Promise.all(asking.map(read)).then(
    function (got) {
      var bad = got.filter(function (res) {
        return res.code !== 200;
      })[0];
      if (bad) return { error: bad.body.error };
      return sending ||
        files().some(function (f) {
          return asking.indexOf(f) < 0 || movedAt[f] > at;
        })
        ? readFirst(wanted)
        : {
            pages: got.map(function (res) {
              return res.body;
            }),
          };
    },
    function () {
      return { error: stopped() };
    },
  );
}
function stopped() {
  return t("本地服务停了", "the local server stopped");
}

export function showClash(r, wrote) {
  commit();
  showAt(r, r.lang);
  var there = inFile(r),
    said = isNotes(r) ? t("这一页的讲稿", "the notes of this slide") : t("同一块字", "this text"),
    gone = there === undefined,
    other = !gone && same(there, textAt(based.get(r).raw, r)),
    pages = isLayer(r),
    n = pages ? 0 : numberOf(r);
  function end() {
    if (clashes().length) showClash(clashes()[0]);
  }
  function yielding(failed, first) {
    return function () {
      void drop(r, first).then(function (error) {
        if (!error) {
          end();
          return;
        }
        calmly(function () {
          showClash(r, wrote);
          say(failed + t("：", ": ") + error);
        });
      });
    };
  }
  var ways = [
    gone
      ? [
          t("放弃这一处", "Discard mine"),
          yielding(t("没放弃这一处", "Your change was not discarded")),
        ]
      : [
          t("用文件里的", "Use the file’s"),
          yielding(t("没换成文件里的", "Not switched to the file’s")),
        ],
  ];
  if (!pages)
    ways.unshift([
      t("写成批注给 AI", "Turn it into a comment"),
      yielding(t("没写成批注", "No comment was written"), function () {
        var n = nodeOf(r);
        return addMark(
          "element",
          "fix",
          norm(gone ? "" : plainOf(there)).slice(0, 40),
          n ? n.closest(".b[data-id]") : slide(r, r.lang),
          (isNotes(r)
            ? t("我想把这一页的讲稿改成：", "I wanted the notes to read: ")
            : t("我在页面上想改成：", "I wanted this to read: ")) + norm(plainOf(r.value)),
        );
      }),
    ]);
  if (!gone)
    ways.push([
      t("用我的", "Use mine"),
      function () {
        delete r.clash;
        refused.delete(r);
        kin(r).forEach(seat);
        if (!isNotes(r) && ops.indexOf(r) < 0) r.src = there;
        save();
      },
    ]);
  openClash({
    title: gone
      ? t("这一块字在别处删掉了", "This block was deleted elsewhere")
      : other
        ? t("这一处没存上", "This change was not saved")
        : t("别处也改了" + said, "Someone else also changed " + said),
    place: pages ? layerTitle(slide(r, r.lang)) : n ? t("第 " + n + " 页", "Slide " + n) : "",
    texts: [
      [t("文件里的", "In the file"), gone ? null : norm(plainOf(there))],
      [t("你改的", "Yours"), norm(plainOf(r.value))],
    ].filter(function (x) {
      return x[1] !== null;
    }),
    notes: [
      other ? clashOf(r) : "",
      wrote ? t("另外 " + wrote + " 处已经存好了", wrote + " other changes are saved") : "",
    ].filter(Boolean),
    ways: ways,
  });
}
function goneWith(r) {
  var k = ops.indexOf(r);
  if (isNotes(r) || k < 0) return [r];
  return [r].concat(
    kin(r).filter(function (x) {
      return (
        x !== r &&
        x.lang === r.lang &&
        !(ops.indexOf(x) < k && ops.indexOf(x) >= 0) &&
        ((/^para-/.test(x.op) && !r.cell) ||
          ((!x.op || x.op === "text") && same(x.cell || null, r.cell || null)))
      );
    }),
  );
}
function drop(r, first) {
  return readFirst(function () {
    return [r.file];
  }).then(function (got) {
    if (got.error) return got.error;
    if (forgotten(r)) return;
    var page = got.pages[0],
      left = page && shownOn(r.file, goneWith(r)),
      at = ++paints;
    function leave() {
      if (first && !first()) return false;
      kin(r)
        .filter(function (x) {
          return x !== r && !isTyped(x);
        })
        .forEach(seat);
      goneWith(r).forEach(forget);
      if (page) asked[r.file] = (asked[r.file] || 0) + 1;
      return true;
    }
    function rest() {
      layPages();
      emit();
    }
    if (!left) {
      if (!leave()) return;
      if (page) apply(page, at);
      rest();
      return;
    }
    return drawing(r.file, left).then(function (res) {
      if (res.code !== 200) return res.body.error;
      if (sending || movedAt[r.file] > at || !same(left, shownOn(r.file, goneWith(r))))
        return drop(r, first);
      if (!leave()) return;
      reseat(page.file, page.rev, page.raw, false, at);
      if (res.body.failed) void preview(r.file);
      else drawn(r.file, left, res.body, ++paints);
      rest();
    }, stopped);
  });
}
function forget(r) {
  if (ops.indexOf(r) >= 0) {
    ops = ops.filter(function (o) {
      return o !== r;
    });
    refused.delete(r);
    [past, future].forEach(function (list) {
      list.forEach(function (x) {
        if (x.ops)
          x.ops = x.ops.filter(function (o) {
            return o !== r;
          });
      });
    });
    past = past.filter(function (x) {
      return !x.ops || x.ops.length;
    });
    future = future.filter(function (x) {
      return !x.ops || x.ops.length;
    });
  } else {
    delete pend[r.key];
    past = past.filter(function (x) {
      return x.key !== r.key;
    });
    future = future.filter(function (x) {
      return x.key !== r.key;
    });
  }
}

var based = new WeakMap();
export var stored = [],
  asked = {},
  paints = 0,
  paintedAt = {},
  movedAt = {},
  queued = [],
  waiting = 0;
var calm = [];
function answered() {
  if (!--waiting)
    void Promise.resolve().then(function () {
      while (calm.length && !waiting) calm.shift()();
      settleComing();
    });
}
export function flushSoon() {
  waiting++;
  setTimeout(function () {
    flush();
    answered();
  }, 0);
}
export function whenDrawn(run) {
  if (waiting) calm.push(run);
  else run();
}
export function busy() {
  return !!cur || sending;
}
export function typing() {
  return noteTyped() ||
    webTyped() ||
    (cur && cur.el.innerHTML !== cur.orig && !(pend[cur.key] && dirtyOf(pend[cur.key])))
    ? 1
    : 0;
}
export function unsaved() {
  return dirty().length + ops.length + coming().length + typing();
}
export function askAgain() {
  return get("api/edit").then(
    function (res) {
      if (res.code === 200) mustKeep = res.body.mustKeep;
      return true;
    },
    function () {
      return false;
    },
  );
}
export function isNewPage(name) {
  return ops.some(function (o) {
    return makesPage(o) && nameIn(o.file) === name;
  });
}
export function rawOf(n) {
  return blockOf(refOf(n));
}

export function opAt(r, op, more) {
  return Object.assign(addr(r), { lang: r.lang, id: r.id, op: op }, more || {});
}
export function typedOp(r) {
  return opAt(r, "text", r.cell ? { value: r.value, cell: r.cell } : { value: r.value });
}
export function opFor(n, op, more) {
  return opAt(refOf(n), op, more);
}
function touches(r, o) {
  if (o.op === "layout-add" || isNotes(o)) return false;
  if (isWhole(o))
    return r.file === (o.op === "page-copy" ? o.of : o.op === "page-del" ? o.file : null);
  if (isRename(o) || o.op === "layout-copy" || drops(o)) return isLayer(r) && r.layout === o.layout;
  if (!sameWhere(r, o) || r.id !== o.id) return false;
  if (
    o.op === "delete" ||
    /^row-/.test(o.op) ||
    (o.op === "set" && /^(font_size|alignment|line_spacing)$/.test(o.key))
  )
    return true;
  if (o.op === "text") return r.lang === o.lang && same(r.cell || null, o.cell || null);
  return /^para-/.test(o.op) && r.lang === o.lang && !r.cell;
}
export function act(list, keepGhost) {
  commit();
  if (!list.length) return true;
  if (list.some(outOfReach)) {
    say(TOO_FAR);
    return false;
  }
  var x = { ops: [], took: [] },
    before = ops;
  list.forEach(function (o) {
    ops = before.concat(x.ops);
    ground(o);
    Object.keys(pend).forEach(function (k) {
      var r = pend[k];
      if (!touches(r, o)) return;
      if (dirtyOf(r) && !/^(delete|layout-del|page-del)$/.test(o.op)) {
        var typed = typedOp(r);
        based.set(typed, based.get(r));
        x.ops.push(typed);
      }
      x.took.push(r);
      delete pend[k];
    });
    x.ops.push(o);
  });
  ops = before;
  if (!keepGhost) ghostOps(list);
  past.push(x);
  future = [];
  stageOps(x);
  return true;
}
function filesOf(x) {
  var f = {};
  x.ops.forEach(function (o) {
    if (!/^page-(order|hide|show|for|section)$/.test(o.op)) f[o.file] = 1;
  });
  return Object.keys(f).filter(known);
}
function stageOps(x) {
  x.took.forEach(function (r) {
    delete pend[r.key];
  });
  (x.later || []).forEach(function (r) {
    pend[r.key] = r;
  });
  ops = ops.concat(x.ops);
  layPages();
  filesOf(x).forEach(function (f) {
    preview(f);
  });
  emit();
}
function unstageOps(x) {
  ops = ops.filter(function (o) {
    return x.ops.indexOf(o) < 0;
  });
  x.later = Object.keys(pend)
    .map(function (k) {
      return pend[k];
    })
    .filter(function (r) {
      return x.ops.some(function (o) {
        return touches(r, o);
      });
    });
  x.later.forEach(function (r) {
    delete pend[r.key];
  });
  x.took.forEach(function (r) {
    pend[r.key] = r;
  });
  layPages();
  filesOf(x).forEach(function (f) {
    preview(f);
  });
  emit();
}
function shownOn(file, going) {
  function stays(e) {
    return !going || going.indexOf(e) < 0;
  }
  var paged = ops.some(isList),
    drawnFrom = [file].concat(
      ops
        .filter(function (o) {
          return o.op === "web-text";
        })
        .map(function (o) {
          return o.file;
        }),
    ),
    list = ops.filter(stays).filter(function (o) {
      return (
        paged ||
        file === DECK_FILE ||
        drawnFrom.indexOf(o.file) >= 0 ||
        isLayer(o) ||
        o.op === "layout"
      );
    });
  var texts = dirty().filter(stays).filter(isLayer).map(typedOp);
  return list.length || texts.length ? { ops: list, texts: texts } : null;
}
function drawing(file, sent) {
  return post("api/preview", { file: file, ops: sent.ops, texts: sent.texts });
}
function drawn(file, sent, body, at) {
  body.added.forEach(function (x) {
    var o = sent.ops[x.at];
    if (x.ids) o.ids = o.ids || x.ids;
    else o.id = o.id || x.id;
  });
  draftWebs(body.web);
  work[file] =
    sent.ops.some(function (o) {
      return o.file === file;
    }) || ops.some(isRename)
      ? body.raw
      : null;
  if (file === DECK_FILE)
    once(
      Object.keys(raws).concat(
        pagesNow().map(function (p) {
          return p.file;
        }),
      ),
    ).forEach(function (f) {
      var now = body.raws[f];
      if (f !== file) work[f] = now && !same(now, raws[f]) ? now : null;
    });
  paintPage(body, at);
}
export function preview(file, again) {
  if (sending) {
    held[file] = 1;
    return Promise.resolve();
  }
  if (!known(file)) {
    unpainted[file] = 1;
    return Promise.resolve();
  }
  var sent = shownOn(file),
    named = sent
      ? sent.ops.map(function (o) {
          return o.value;
        })
      : [],
    n = (asked[file] = (asked[file] || 0) + 1),
    at = ++paints;
  var ask = sent ? drawing(file, sent) : get("api/page?file=" + encodeURIComponent(file));
  function turnedDown(res) {
    var bad = sent.ops[res.body.failed.at],
      deck = res.body.raws[DECK_FILE],
      names = deck && isObj(deck.layouts) ? Object.keys(deck.layouts) : [];
    if (ops.indexOf(bad) < 0 || bad.value !== named[res.body.failed.at]) return preview(file);
    if (makes(bad) && names.indexOf(bad.value) >= 0) {
      relink(
        bad,
        freeName(
          bad.op,
          bad.layout,
          names.concat(
            ops.map(function (o) {
              return makes(o) || isRename(o) ? o.value : null;
            }),
          ),
        ),
      );
      renumbered = true;
      return preview(file);
    }
    if (isNotes(bad)) {
      refused.set(bad, res.body.failed.error);
      say(res.body.failed.error);
      emit();
      return;
    }
    if (!again && bad.op === "paste")
      return freshIds(bad).then(function (fresh) {
        return preview(file, !fresh);
      });
    if (isRename(bad)) relink(bad, bad.layout);
    aim = null;
    ops = ops.filter(function (o) {
      return o !== bad;
    });
    past.concat(future).forEach(function (x) {
      if (x.ops)
        x.ops = x.ops.filter(function (o) {
          return o !== bad;
        });
    });
    past = past.filter(function (x) {
      return !x.ops || x.ops.length;
    });
    future = future.filter(function (x) {
      return !x.ops || x.ops.length;
    });
    say(res.body.failed.error);
    layPages();
    emit();
    if (bad.file !== file) preview(bad.file);
    return preview(file);
  }
  waiting++;
  return ask.then(
    function (res) {
      var bad = res.code !== 200 || res.body.failed;
      if (!bad || asked[file] !== n || sending) answered();
      if (asked[file] !== n) return;
      if (sending) {
        held[file] = 1;
        return;
      }
      if (bad)
        return follow()
          .then(function (moved) {
            var now = moved ? moved(file) : file;
            if (now !== file || (moved && res.code === 200)) return preview(now);
            if (res.code === 200) return turnedDown(res);
            host.toast(res.body.error || t("预览没出来", "Preview failed"), 5000);
          })
          .finally(answered);
      if (!sent) {
        apply(res.body, at);
        return;
      }
      drawn(file, sent, res.body, at);
    },
    function () {
      answered();
      host.toast(t("预览没出来：本地服务停了", "Preview failed: the local server stopped"), 4000);
    },
  );
}
export function tryOut(o, lang) {
  if (sending)
    return new Promise(function (done) {
      onceSaved(done);
    }).then(function () {
      return tryOut(o, lang);
    });
  var sent = shownOn(o.file) || { ops: [], texts: [] };
  return post("api/preview", { file: o.file, ops: sent.ops.concat(o), texts: sent.texts }).then(
    function (res) {
      return (
        (res.body.secs || []).map(sectionOf).filter(function (sec) {
          return sec.getAttribute("lang") === lang;
        })[0] || null
      );
    },
  );
}
var PROBE = "字";
function probed(value) {
  if (Array.isArray(value)) return [probed(value[0])];
  return isObj(value) ? Object.assign(without(value, ["runs"]), { text: PROBE }) : PROBE;
}
export function seatWords(node) {
  var r = refOf(node);
  if (sending)
    return new Promise(function (done) {
      onceSaved(done);
    }).then(function () {
      var n = nodeAt(r);
      return n && seatWords(n);
    });
  var sent = shownOn(r.file) || { ops: [], texts: [] },
    probe = opAt(r, "text", { value: probed(sourceOf(r)) });
  waiting++;
  return post("api/preview", { file: r.file, ops: sent.ops.concat(probe), texts: sent.texts }).then(
    function (res) {
      answered();
      var home = nodeAt(r),
        box = res.code === 200 && home && drawnBox(res.body.secs, r);
      if (!box || nodeOf(r)) return nodeOf(r);
      [].forEach.call(box.querySelectorAll("[data-r]"), function (n) {
        n.textContent = "\u200b";
      });
      box.setAttribute("data-seat", "");
      home.appendChild(box);
      return box;
    },
    function () {
      answered();
      host.toast(
        t("没连上本地服务，现在打不了字", "The local server stopped; typing is off"),
        4000,
      );
      return null;
    },
  );
}
function drawnBox(secs, r) {
  var found = null;
  secs.forEach(function (html) {
    var sec = sectionOf(html);
    if (sec.getAttribute("lang") !== r.lang || !sameWhere(whereOf(sec), r)) return;
    found =
      [].filter.call(sec.querySelectorAll(".b[data-id]"), function (n) {
        return n.getAttribute("data-id") === r.id && !n.closest(MASTER);
      })[0] || found;
  });
  return found && found.querySelector(":scope > .tb");
}
