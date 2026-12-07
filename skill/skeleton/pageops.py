import json
import os
import re
import sys
from pathlib import Path

SKEL = Path(__file__).resolve().parent
sys.path.insert(0, str(SKEL))
sys.dont_write_bytecode = True
import archive  # noqa: E402
import build  # noqa: E402

ROOT = build.ROOT
PAGES = ROOT / "pages"
REVIEW = ROOT / "review"
HIDDEN = "<!-- hidden -->"
STEPS = ("建新页", "改隐藏和整页标记", "删页", "改文件名的数字")
WHAT = {"hide": "隐藏", "unhide": "取消隐藏", "delete": "删页", "reorder": "调顺序", "copy": "复制页", "new": "新建页", "page-for": "整页标版本"}
GONE = "后来又改过，和这条对不上了，没撤。要退回去就到存档里找"
AUDIENCE_NAMES = {"internal": "自己人", "external": "客户"}


class Conflict(Exception):
    def __init__(self, message, current=None):
        super().__init__(message)
        self.current = current


def page_name(file_name):
    return build.page_name(file_name)


def files_now():
    return sorted(p.name for p in PAGES.glob("*.html"))


def read(file_name):
    return (PAGES / file_name).read_bytes().decode("utf-8")


def head(text):
    return text.split("<section", 1)[0]


def hidden_of(text):
    return HIDDEN in head(text)


def for_line(text):
    m = build.PAGE_FOR.search(head(text))
    return m.group(0) if m else ""


def for_of(text):
    m = build.PAGE_FOR.search(head(text))
    return m.group(1).split() if m else None


def for_comment(who):
    return f"<!-- for: {' '.join(who)} -->" if who else ""


def with_hidden(text, on):
    if on == hidden_of(text):
        return text
    if on:
        return HIDDEN + "\n" + text
    top = head(text)
    return re.sub(re.escape(HIDDEN) + r"[ \t]*\n?", "", top, count=1) + text[len(top):]


def with_for(text, who):
    top, line = head(text), for_comment(who)
    m = build.PAGE_FOR.search(top)
    if m:
        top = top[:m.start()] + line + top[m.end():] if line else top[:m.start()] + re.sub(r"^[ \t]*\n?", "", top[m.end():])
    elif line:
        at = top.index(HIDDEN) + len(HIDDEN) if top.startswith(HIDDEN) else 0
        top = top[:at] + ("\n" if at else "") + line + ("" if at else "\n") + top[at:]
    return top + text[len(head(text)):]


def who_name(cfg, who):
    if not who:
        return "都给"
    names = []
    for a in who:
        v = next((v for v in build.load_versions(cfg).values() if v["audience"] == a), None)
        names.append(AUDIENCE_NAMES.get(a) or (v["name"].get("zh") if v else a))
    return "只给" + "、".join(names)


def blank_page(langs):
    return "\n".join(f'<section class="slide" lang="{l}">\n</section>\n' for l in langs)


def renumber(order, files):
    width = 2 if len(order) < 100 else 3
    out = {}
    for k, name in enumerate(order, 1):
        m = re.match(r"\d+([-_])", files.get(name) or "")
        out[name] = f"{k:0{width}d}{m.group(1) if m else '-'}{name}.html"
    return out


def write_page(path, text):
    tmp = path.with_name("." + path.name + ".tmp")
    tmp.write_bytes(text.encode("utf-8"))
    os.replace(tmp, path)


def rename_files(moves):
    parked = []
    for old, new in moves:
        tmp = PAGES / f".{old}.moving"
        os.replace(PAGES / old, tmp)
        parked.append((tmp, new))
    for tmp, new in parked:
        os.replace(tmp, PAGES / new)


def put_back(snap):
    for p in [*PAGES.glob("*.html"), *PAGES.glob(".*.moving"), *PAGES.glob(".*.tmp")]:
        if p.name not in snap:
            p.unlink(missing_ok=True)
    for name, data in snap.items():
        p = PAGES / name
        if not p.is_file() or p.read_bytes() != data:
            p.write_bytes(data)


def write_list(items):
    snap = {p.name: p.read_bytes() for p in PAGES.glob("*.html")}
    keep = {i["file"] for i in items if i.get("file")}
    target = renumber([i["name"] for i in items], {i["name"]: i.get("file") or i.get("like") for i in items})
    step = STEPS[0]
    try:
        for i in items:
            if not i.get("file"):
                write_page(PAGES / target[i["name"]], i["text"])
        step = STEPS[1]
        for i in items:
            if i.get("file") and i.get("text") is not None:
                write_page(PAGES / i["file"], i["text"])
        step = STEPS[2]
        for f in snap:
            if f not in keep:
                (PAGES / f).unlink()
        step = STEPS[3]
        rename_files([(i["file"], target[i["name"]]) for i in items if i.get("file") and i["file"] != target[i["name"]]])
    except OSError as e:
        put_back(snap)
        raise Conflict(f"页面操作没存：「{step}」这一步没做成（{e.strerror or e}），已经全部退回保存之前的样子")
    return target


def duplicates(files):
    seen = {}
    for k, f in enumerate(files, 1):
        n = page_name(f)
        if n in seen:
            return f"第 {seen[n]} 页和第 {k} 页都叫 {n}，先改掉一个名字"
        seen[n] = k
    return ""


def current():
    files = files_now()
    clash = duplicates(files)
    if clash:
        raise Conflict(clash)
    return [{"name": page_name(f), "file": f} for f in files]


def state_of(item):
    text = item["text"] if item.get("text") is not None else read(item["file"])
    return hidden_of(text), for_of(text)


def empty_versions(cfg, items):
    shown = [state_of(i) for i in items]
    return [v for v in build.load_versions(cfg).values() if not any(not hidden and (not who or v["audience"] in who) for hidden, who in shown)]


def check_versions(cfg, items):
    if not items:
        raise Conflict("至少要留一页，最后一页不能删")
    empty = empty_versions(cfg, items)
    if empty:
        raise Conflict("这样" + "".join(f"「{v['name'].get('zh') or v['name']}」" for v in empty) + "就一页都不剩了，没做")


def check_inside(cfg, file_name, text, who):
    if not who:
        return
    secs = build.parse(file_name, text, cfg["langs"])[3]
    if any(a not in who for sec in secs.values() for a in build.audiences_in(sec, file_name)):
        raise Conflict(f"{page_name(file_name)} 这一页里面已经有只给别的类人看的内容，整页不能再{who_name(cfg, who)}，标了那段内容哪个版本都看不到")


def check_showable(cfg, item):
    text = item["text"] if item.get("text") is not None else read(item["file"])
    file_name = item.get("file") or item["name"] + ".html"
    try:
        secs = build.parse(file_name, text, cfg["langs"])[3]
        missing = [l for l in cfg["langs"] if l not in secs]
        if not missing:
            build.read_page(file_name, text, cfg["langs"])
    except SystemExit as e:
        raise Conflict(f"这一页取消隐藏以后整份稿子拼不出来（{e}），先让 AI 改好")
    if missing:
        raise Conflict(f"这一页没有{build.lang_name(missing[0])}，取消隐藏以后整份稿子拼不出来，先让 AI 补上")


def comment_names():
    f = REVIEW / "comments.json"
    try:
        state = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    except ValueError:
        return set()
    return set((state.get("pages") or {}) if isinstance(state, dict) else ())


def names_taken(changes):
    return {page_name(f) for f in files_now()} | archive.names_ever() | comment_names() | {c["page"] for c in changes if c.get("page")}


def entry(raw):
    if not isinstance(raw, dict) or not isinstance(raw.get("name"), str) or not re.fullmatch(r"[^/\\.<>:\"|?*\s][^/\\<>:\"|?*]*", raw["name"]):
        raise ValueError("页面清单里的一项不对")
    who = raw.get("for")
    if who is not None and not (isinstance(who, list) and who and all(isinstance(a, str) and re.fullmatch(r"[\w-]+", a) for a in who)):
        raise ValueError("页面清单里「给谁看」不对")
    src = raw.get("from")
    if src is not None and not (isinstance(src, dict) and (isinstance(src.get("copy"), str) or src.get("blank") is True)):
        raise ValueError("页面清单里新页的来源不对")
    return {"name": raw["name"], "hidden": bool(raw.get("hidden")), "for": who, "from": src}


def survivors_moved(before, after):
    both = [n for n in before if n in after]
    now = [n for n in after if n in before]
    if both == now:
        return [], both, now
    keep = lcs(both, now)
    return [n for n in now if n not in keep], both, now


def lcs(a, b):
    best = [[0] * (len(b) + 1) for _ in range(len(a) + 1)]
    for i in range(len(a) - 1, -1, -1):
        for j in range(len(b) - 1, -1, -1):
            best[i][j] = best[i + 1][j + 1] + 1 if a[i] == b[j] else max(best[i + 1][j], best[i][j + 1])
    out, i, j = set(), 0, 0
    while i < len(a) and j < len(b):
        if a[i] == b[j]:
            out.add(a[i])
            i, j = i + 1, j + 1
        elif best[i + 1][j] >= best[i][j + 1]:
            i += 1
        else:
            j += 1
    return out


def moved_on(base, was):
    now = files_now()
    if now != list(base):
        had, have = [page_name(f) for f in base], [page_name(f) for f in now]
        more, less = [n for n in have if n not in had], [n for n in had if n not in have]
        return "，".join(x for x in ("多了 " + "、".join(more) if more else "", "少了 " + "、".join(less) if less else "") if x) or "顺序变了"
    on_disk = {i["name"]: i["file"] for i in current()}
    said = []
    for w in map(entry, was):
        if w["name"] not in on_disk:
            continue
        text = read(on_disk[w["name"]])
        if hidden_of(text) != w["hidden"]:
            said.append(w["name"] + (" 隐藏了" if hidden_of(text) else " 取消隐藏了"))
        if for_of(text) != w["for"]:
            said.append(w["name"] + " 改了给谁看")
    return "、".join(said)


def plan(cfg, base, was, want, taken):
    said = moved_on(base, was)
    if said:
        raise Conflict(f"稿子的页在这期间变了（{said}），页面操作没存。新页上的字先复制出来或写成意见，再重新载入")
    on_disk = {i["name"]: i["file"] for i in current()}
    want = [entry(w) for w in want]
    names = [w["name"] for w in want]
    if len(set(names)) != len(names):
        raise ValueError("页面清单里有重名的页")
    items, events = [], []
    for w in want:
        if w["from"] is None:
            if w["name"] not in on_disk:
                raise Conflict(f"稿子里没有叫 {w['name']} 的页面了，重新载入再做")
            f = on_disk[w["name"]]
            text = read(f)
            new = with_for(with_hidden(text, w["hidden"]), w["for"])
            if hidden_of(text) != w["hidden"]:
                events.append({"kind": "unhide" if hidden_of(text) else "hide", "page": w["name"], "old": HIDDEN if hidden_of(text) else "",
                               "new": "" if hidden_of(text) else HIDDEN, "label": "取消隐藏" if hidden_of(text) else "隐藏这一页"})
            if for_of(text) != w["for"]:
                check_inside(cfg, f, text, w["for"])
                events.append({"kind": "page-for", "page": w["name"], "old": for_line(text), "new": for_comment(w["for"]),
                               "label": "整页" + who_name(cfg, w["for"])})
            items.append({"name": w["name"], "file": f, "text": new if new != text else None, "was_hidden": hidden_of(text)})
            continue
        if w["name"] in on_disk or w["name"] in taken:
            raise Conflict(f"新页的名字 {w['name']} 已经用过了，重新载入再做")
        if w["from"].get("copy") is not None:
            if w["from"]["copy"] not in on_disk:
                raise Conflict(f"要复制的那一页 {w['from']['copy']} 不在了，重新载入再做")
            text = read(on_disk[w["from"]["copy"]])
            kind, label = "copy", f"照 {w['from']['copy']} 复制"
        else:
            text, kind, label = blank_page(cfg["langs"]), "new", "新建空白页"
        text = with_for(with_hidden(text, w["hidden"]), w["for"])
        items.append({"name": w["name"], "file": None, "text": text, "like": on_disk.get((w["from"] or {}).get("copy")), "was_hidden": True})
        events.append({"kind": kind, "page": w["name"], "old": "", "new": text, "label": label})
    gone = [n for n in on_disk if n not in names]
    if gone and archive.why_unavailable():
        raise Conflict("这份稿子留不了存档，删了就找不回来。先用隐藏；要能删，在稿子目录里跑一次 git init")
    order = list(on_disk)
    for n in gone:
        k = order.index(n)
        prev = next((p for p in reversed(order[:k]) if p in names), None)
        events.append({"kind": "delete", "page": n, "file": on_disk[n], "old": read(on_disk[n]), "new": "", "prev": prev, "label": "删掉这一页"})
    moved, both, now_order = survivors_moved(order, names)
    if moved:
        events.append({"kind": "reorder", "page": moved[0], "old": both, "new": now_order, "moved": moved, "label": "调了顺序：挪了 " + "、".join(moved)})
    check_versions(cfg, items)
    for i in items:
        if i["was_hidden"] and not state_of(i)[0]:
            check_showable(cfg, i)
    return items, events


def save(cfg, base, was, want, changes):
    items, events = plan(cfg, base, was, want, names_taken(changes))
    if not events:
        return [], files_now(), set()
    target = write_list(items)
    for ev in events:
        ev["file"] = target.get(ev["page"], ev.get("file"))
    return events, [target[i["name"]] for i in items], {i["name"] for i in items if not i.get("file")}


def still(c):
    on_disk = {page_name(f): f for f in files_now()}
    kind, page = c["kind"], c["page"]
    if kind in ("hide", "unhide"):
        return page in on_disk and hidden_of(read(on_disk[page])) == (kind == "hide")
    if kind == "page-for":
        return page in on_disk and for_line(read(on_disk[page])) == c["new"]
    if kind == "delete":
        return page not in on_disk
    if kind in ("copy", "new"):
        return page in on_disk and read(on_disk[page]) == c["new"]
    return [n for n in on_disk if n in c["new"]] == c["new"]


def undone(cfg, c, items):
    kind, page = c["kind"], c["page"]
    k = next((k for k, i in enumerate(items) if i["name"] == page), None)
    if kind in ("hide", "unhide", "page-for"):
        i = items[k]
        text = read(i["file"])
        i["was_hidden"] = hidden_of(text)
        i["text"] = with_hidden(text, kind == "unhide") if kind != "page-for" else with_for(text, build.PAGE_FOR.search(c["old"]).group(1).split() if c["old"] else None)
    elif kind == "delete":
        if k is not None:
            raise Conflict(f"现在有一页也叫 {page}，先改掉那一页的名字或删掉它")
        at = next((n + 1 for n, i in enumerate(items) if i["name"] == c.get("prev")), 0)
        items.insert(at, {"name": page, "file": None, "text": c["old"], "like": c.get("file"), "was_hidden": True})
    elif kind in ("copy", "new"):
        del items[k]
    else:
        slots = [n for n, i in enumerate(items) if i["name"] in c["old"]]
        by_name = {i["name"]: i for i in items}
        for slot, name in zip(slots, c["old"]):
            items[slot] = by_name[name]
    return items


def undo(cfg, c):
    items = current()
    if not still(c):
        raise Conflict(GONE)
    items = undone(cfg, c, items)
    check_versions(cfg, items)
    for i in items:
        if i.get("was_hidden") and not state_of(i)[0]:
            check_showable(cfg, i)
    write_list(items)


def deleted_in(sha, changes):
    then = {archive.page_name(p): p for p in archive.page_files_in(sha)}
    now = {page_name(f): f for f in files_now()}
    dropped = {c["page"] for c in changes if c["kind"] == "delete"}
    return [n for n, p in then.items() if n not in now or n in dropped and (PAGES / now[n]).read_bytes() != archive.git_bytes("show", f"{sha}:{p}")]


def bring_back(sha, page):
    then = archive.page_files_in(sha)
    items = current()
    if any(i["name"] == page for i in items):
        raise Conflict(f"现在有一页也叫 {page}，先改掉那一页的名字或删掉它")
    names = [archive.page_name(p) for p in then]
    if page not in names:
        raise Conflict("那一份存档里没有这一页")
    k = names.index(page)
    text = archive.git_bytes("show", f"{sha}:{then[k]}").decode("utf-8")
    here = [i["name"] for i in items]
    prev = next((n for n in reversed(names[:k]) if n in here), None)
    archive.keep(archive.KEPT_BEFORE_RESTORE)
    items.insert(here.index(prev) + 1 if prev else 0, {"name": page, "file": None, "text": text, "like": Path(then[k]).name})
    target = write_list(items)
    return ["pages/" + target[page]]
