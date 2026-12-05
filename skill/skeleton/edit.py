"""页面上改的东西写回 pages/ 里的源文件。由 serve.py 调用，稿子里不要改这个文件。

做四件事：
  1. 找位置：页面交来一组位置信息（编号、标签、原来的字、前面和后面各一小段字），在源文件里找到这个元素。
     编号对得上就用它；文件在页面打开以后变过，就按标签、原来的字、前后文再找，只认得准一处才写。
     认不准就不写，回「对不上」和文件里现在的内容，由人选。
  2. 换内容：只换这个元素里面的内容，开始标签、结束标签和文件的其余部分一个字不动。
     交来的内容先清一遍：新加的行内标签只许约定里的几种，原来就有的元素原样留着。
  3. 记一条：每处改动记进 review/changes.json（给程序读）和 review/changes.md（给人和 AI 读）。
     一条里有「旧的一段源码」和「新的一段源码」。撤掉只有一条路：在源文件里找到新的一段，换回旧的一段。
     同一处接着改的并成一条，中间每一步的样子留在这一条的 steps 里：Cmd+Z 退一步，历史里点「撤掉」整条退回最初。
  4. 全部替换：只换文字，不碰标签和属性；一批记同一个批次号。

讲稿整块换：<aside class="notes"> 里面的内容，没有就新建，清空了就去掉。
"""
import datetime
import html as html_lib
import itertools
import json
import os
import re
import sys
from pathlib import Path

SKEL = Path(__file__).resolve().parent
sys.path.insert(0, str(SKEL))
sys.dont_write_bytecode = True
import build  # noqa: E402
import htmltree  # noqa: E402
from htmltree import Node, Section, VOID, norm, tree  # noqa: E402

ROOT = build.ROOT
REVIEW = ROOT / "review"
_seq = itertools.count()


class Conflict(Exception):
    """页面上看到的和文件里的对不上，或交来的内容不能写。带一句给人看的话；current 是文件里现在的那一段（认得出时）。"""

    def __init__(self, message, current=None):
        super().__init__(message)
        self.current = current


def esc(text):
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def esc_attr(value):
    return value.replace("&", "&amp;").replace('"', "&quot;")


def plain(source):
    """一段源码里的字：去掉标签，实体还原，折空白。"""
    return norm(html_lib.unescape(re.sub(r"<[^>]+>", "", source)))


# ---------- 清理交来的内容 ----------

def _known(old_inner):
    """原来这一段里已有的元素：{(标签, 属性): 原来的开始标签}。这些原样留着，哪怕不是约定里的写法。"""
    return {n.sig(): n.raw for n in tree(old_inner).walk()}


def _href_ok(v):
    return bool(re.match(r"(https?://|mailto:|#)", v or ""))


def _open(node, known, blocks, colors):
    """这个元素留不留。留就返回要写出来的开始标签，不留返回 None（去掉标签，里面的内容留着）。"""
    if node.sig() in known:
        return known[node.sig()]
    a = dict(node.attrs)
    tag = "b" if node.tag == "strong" else node.tag
    if tag in ("b", "sup", "br") or tag in blocks:
        return f"<{tag}>"
    if tag == "a" and _href_ok(a.get("href")):
        return f'<a href="{esc_attr(a["href"])}">'
    if tag == "span":
        m = re.fullmatch(r"color:var\(--([\w-]+)\);?", re.sub(r"\s", "", a.get("style") or ""))
        if m and m.group(1) in colors:  # 上色只能用这份稿子 theme.css 里定义的颜色
            return f'<span style="color:var(--{m.group(1)})">'
    return None


def _render(node, known, blocks, colors, plain_spaces):
    out = []
    for c in node.children:
        if isinstance(c, str):
            out.append(esc(c.replace("\xa0", " ") if plain_spaces else c).replace("\xa0", "&nbsp;"))
            continue
        if c.tag in ("script", "style"):
            continue
        inner = _render(c, known, blocks, colors, plain_spaces)
        head = _open(c, known, blocks, colors)
        if head is None:
            out.append(inner)
        elif c.tag in VOID:
            out.append(head)
        elif inner or c.sig() in known:  # 新加的标签里面空了就不留
            out.append(head + inner + "</" + re.match(r"<([\w-]+)", head).group(1) + ">")
    return "".join(out)


def _check(new_html):
    if re.search(r"""=\s*["']?data:""", new_html):
        raise Conflict("这一段里有内嵌的文件（指向 assets/ 的链接或图片），在页面上改不了，写成一条意见让 AI 改")


def _canon(source, loose=False):
    """两段源码是不是一回事：标签、属性、字都一样就算（&quot; 和 " 这类写法不同不算改动）。loose：换行缩进不同也不算。"""
    def go(node):
        out = [c if isinstance(c, str) else (c.sig(), go(c)) for c in node.children]
        return [norm(c) if isinstance(c, str) else c for c in out if not isinstance(c, str) or norm(c)] if loose else out

    return go(tree(source))


def clean_inline(new_html, old_inner, colors):
    """一段字的新内容。新加的标签只留 b、sup、br、带地址的 a、上色的 span；原来就有的元素原样留着。"""
    _check(new_html)
    spaces = "\xa0" not in html_lib.unescape(old_inner)  # 浏览器在可编辑的地方会自己塞不换行空格，原来没有就还原成普通空格
    out = _render(tree(new_html), _known(old_inner), set(), colors, spaces)
    if not re.search(r"<br\s*/?>\s*$", old_inner):
        out = re.sub(r"<br>\s*$", "", out)  # 浏览器在末尾垫的换行
    return out


def clean_notes(new_html, old_inner, indent, colors):
    """讲稿的新内容：一段一个 p，列表用 ul、ol、li。散在外面的字包进 p。每个块一行，缩进 indent。"""
    _check(new_html)
    known = _known(old_inner)
    spaces = "\xa0" not in html_lib.unescape(old_inner)
    blocks, loose = [], []

    def flush():
        text = "".join(loose).strip()
        if plain(text):
            blocks.append("<p>" + re.sub(r"(<br>)+$", "", text) + "</p>")
        loose.clear()

    for c in tree(new_html).children:
        one = Node("", [], 0, 0, "", None)
        one.children = [c]
        if isinstance(c, Node) and c.tag in ("p", "div", "ul", "ol"):
            flush()
            if not norm(c.text()):
                continue
            if c.tag == "div":  # 浏览器回车时可能给的是 div，当成一段
                c.tag = "p"
            blocks.append(_render(one, known, {"p", "ul", "ol", "li"}, colors, spaces).strip())
        else:
            loose.append(_render(one, known, {"li"}, colors, spaces))
    flush()
    return "\n".join(indent + b for b in blocks)


# ---------- 找位置 ----------

def page_name(file_name):
    return re.sub(r"^\d+[-_]", "", Path(file_name).stem)


def page_file(page):
    for name, _ in build.page_files():
        if page_name(name) == page:
            return ROOT / "pages" / name
    raise Conflict(f"稿子里没有叫 {page} 的页面了，刷新页面再看")


def section_span(text, lang, langs, where):
    """这种语言的 <section> 在文件里的起止位置。和 build.parse 的认法一样。"""
    for m in re.finditer(r"<section\b.*?</section>", text, re.S):
        got = re.search(r'\blang="([^"]+)"', m.group(0)[: m.group(0).index(">")])
        if (got.group(1) if got else langs[0]) == lang:
            return m.start(), m.end()
    raise Conflict(f'{where} 里没有 lang="{lang}" 的页面了，刷新页面再看')


def _fits(sec, k, at):
    """第 k 个元素的前后文和交来的对上几样（0、1、2）。"""
    before, after = sec.around(sec.els[k])
    want_before, want_after = norm(at.get("before") or ""), norm(at.get("after") or "")
    return (before.endswith(want_before) if want_before else not before) + (after.startswith(want_after) if want_after else not after)


def _current(sec, k):
    """文件里现在的那一段：它的位置信息（选「用我的」时拿它当原文再交一次）和里面的内容。"""
    return {"at": sec.at(k), "html": sec.inner(sec.els[k])}


def locate(sec, at):
    """交来的位置信息指的是这个 <section> 里的第几个元素。认不准就抛 Conflict。"""
    tag, want, e = at.get("tag"), norm(at.get("text") or ""), at.get("e")
    in_range = isinstance(e, int) and not isinstance(e, bool) and 0 <= e < len(sec.els)

    def same(k):
        return sec.els[k].tag == tag and norm(sec.els[k].text()) == want

    if in_range and same(e) and _fits(sec, e, at) == 2:
        return e
    # 编号对不上：文件在页面打开以后变过。按标签、原来的字、前后文再找
    twins = [k for k in range(len(sec.els)) if same(k)]
    if len(twins) > 1:
        score = {k: _fits(sec, k, at) for k in twins}
        best = max(score.values())
        twins = [k for k in twins if score[k] == best] if best else []
    if len(twins) == 1:
        return twins[0]
    # 那段字已经不是原来的字了。猜它现在是哪一个：标签一样、前后文都对得上的那一个；不然看编号上的那个
    near = [k for k in range(len(sec.els)) if sec.els[k].tag == tag and _fits(sec, k, at) == 2]
    guess = near[0] if len(near) == 1 else e if in_range and sec.els[e].tag == tag and _fits(sec, e, at) else None
    raise Conflict("这一段在文件里已经变了（可能 AI 刚改过），没写", _current(sec, guess) if guess is not None else None)


def _write(path, text):
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


# ---------- 改动记录 ----------

def _load():
    f = REVIEW / "changes.json"
    return json.loads(f.read_text(encoding="utf-8")) if f.exists() else []


def _done():
    f = REVIEW / "done.json"
    return json.loads(f.read_text(encoding="utf-8")) if f.exists() else []


def _short(source, n=60):
    text = plain(re.sub(r"<[^>]+>", " ", source))
    return text if len(text) <= n else text[:n] + "…"


def gone(changes, cfg):
    """这些改动的「新的一段」在文件里已经找不到了（那一段后来又被改过，或那一页没了）：返回它们的编号。"""
    files = {page_name(n): (n, src) for n, src in build.page_files()}
    out = set()
    for c in changes:
        try:
            name, src = files[c["page"]]
            a, b = section_span(src, c["lang"], cfg["langs"], name)
            if _where(src, a, b, c) is None:
                out.add(c["id"])
        except (KeyError, Conflict):
            out.add(c["id"])
    return out


def changes_md(changes, cfg):
    """给人和 AI 读的那一份，固定用中文。待同步的列到处理完为止；别的只列最近 20 条，不用回执。
    那一段后来又被改过的不算待同步：文件里已经不是页面上改成的样子了，照着同步反而错。"""
    done, langs, lost = set(_done()), cfg["langs"], gone(changes, cfg)
    title = cfg["title"] if isinstance(cfg["title"], str) else cfg["title"][langs[0]]
    order = [page_name(n) for n, _ in build.page_files()]
    todo = [c for c in changes if c["id"] not in done]
    sync = [c for c in todo if c.get("sync") and c["id"] not in lost]
    rest = [c for c in todo if c not in sync][-20:]

    def lines(items):
        out = []
        for page in sorted(dict.fromkeys(c["page"] for c in items), key=lambda p: order.index(p) if p in order else len(order)):
            out += [f"### 第 {order.index(page) + 1} 页 {page}" if page in order else f"### 现在稿子里没有的页面 {page}", ""]
            for c in items:
                if c["page"] != page:
                    continue
                who = f"，{c['by']} 改" if c.get("by") else ""
                wait = "这一段后来又改过，以文件里现在的为准，" if c["id"] in lost else f"待同步：{'、'.join(c['sync'])}，" if c.get("sync") else ""
                out.append(f"- [{c['what']}] {c['lang']}「{_short(c['old']) or '（空）'}」→「{_short(c['new']) or '（空）'}」"
                           f"（{wait}编号 {c['id']}{who}，{c['ts'][:16].replace('T', ' ')}）")
            out.append("")
        return out

    out = [f"# 页面上的改动：{title}", "", "在页面上直接改的地方，已经写进 pages/ 了，不用再改一遍。", ""]
    if sync:
        out += ["## 待同步", "", "这些地方只改了一种语言。把别的语言跟着改好，再把编号写进 review/done.json（如 [\"e1a2b3\"]）。", ""] + lines(sync)
    if rest:
        out += ["## 别的改动", "", "只是告诉你改过什么，不用处理。最多列最近 20 条。", ""] + lines(rest)
    if not todo:
        out.append("（没有要看的改动）")
    return "\n".join(out).rstrip("\n") + "\n"


def _save(changes, cfg):
    REVIEW.mkdir(exist_ok=True)
    _write(REVIEW / "changes.json", json.dumps(changes, ensure_ascii=False, indent=2) + "\n")
    _write(REVIEW / "changes.md", changes_md(changes, cfg))


def listing(cfg):
    """页面上的历史要的东西。顺手把 changes.md 按 done.json 的最新情况重写一遍。"""
    changes = _load()
    if changes:
        _save(changes, cfg)
    return {"changes": changes, "done": _done(), "gone": sorted(gone(changes, cfg))}


def _where(src, a, b, c):
    """这条改动「新的一段」现在在文件 a..b 这个 <section> 里的位置。找不到，或有几处一样又认不准是哪一处，就是 None。"""
    hits = [m.start() for m in re.finditer(re.escape(c["new"]), src[a:b])]
    if len(hits) > 1 and c.get("at"):
        sec = Section(src[a:b])
        try:
            start = sec.els[locate(sec, c["at"])].start
        except Conflict:
            return None
        hits = [h for h in hits if h == start]
    return a + hits[0] if len(hits) == 1 else None


def _entry(kind, what, page, path, lang, old, new, at, by, batch, cfg):
    now = datetime.datetime.now()
    return {"id": "e" + format(int(now.timestamp() * 1000), "x") + format(next(_seq) % 1296, "x"), "ts": now.isoformat(timespec="seconds"),
            "by": by or "", "kind": kind, "what": what, "page": page, "file": path.name, "lang": lang, "at": at,
            "old": old, "new": new, "batch": batch, "sync": [l for l in cfg["langs"] if l != lang]}


def _record(changes, entry, src, a, b, pos):
    """记一条。同一处接着改的并进上一条；改回原样了，这一条就不要了。src 是改之前的文件，pos 是旧的一段在里面的位置。
    返回留下来的那一条（并没了就是 None）。"""
    if not entry["batch"]:
        done = set(_done())
        for c in reversed(changes):
            if (c["id"] in done or c.get("batch") or (c["page"], c["lang"], c["kind"]) != (entry["page"], entry["lang"], entry["kind"])
                    or c["new"] != entry["old"] or _where(src, a, b, c) != pos):
                continue
            c.setdefault("steps", []).append({"new": c["new"], "at": c["at"]})  # 中间这一步留着，Cmd+Z 能退回来
            c.update(new=entry["new"], at=entry["at"], ts=entry["ts"], by=entry["by"])
            if c["new"] == c["old"]:
                changes.remove(c)
                return None
            return c
    changes.append(entry)
    return entry


# ---------- 改一段字 ----------

def _text_plan(cfg, src, path, lang, at, new_html):
    """对着 src 认出要改的那一段，算出换成什么。不写文件。内容没变就是 None。"""
    a, b = section_span(src, lang, cfg["langs"], path.name)
    sec = Section(src[a:b])
    k = locate(sec, at)
    node = sec.els[k]
    if k not in sec.units:
        raise Conflict("这里不是单独的一段字（里面还有别的块，或没写结束标签），在页面上改不了，写成一条意见让 AI 改")
    old_inner = sec.inner(node)
    new_inner = clean_inline(new_html, old_inner, build.theme_colors())
    if not plain(new_inner):
        raise Conflict("这一段不能留空")
    if _canon(new_inner) == _canon(old_inner):
        return None
    pos = a + node.start
    return {"lang": lang, "a": a, "b": b, "pos": pos, "end": a + node.end, "old": src[pos: a + node.end],
            "new": src[pos: a + node.open_end] + new_inner + src[a + node.close_start: a + node.end]}


def _write_texts(cfg, page, path, src, plans, by, changes):
    """把几处改字一起换进 src（位置都是对着 src 认的），各记一条。返回 (新的全文, 留下来的改动，和 plans 一一对应)。"""
    out = src
    for p in sorted(plans, key=lambda p: -p["pos"]):
        out = out[:p["pos"]] + p["new"] + out[p["end"]:]
    secs, shift, entries = {}, 0, {}
    for p in sorted(plans, key=lambda p: p["pos"]):
        start = p["pos"] + shift  # 这一段在新全文里的位置：前面几处改长改短了多少，就挪多少
        shift += len(p["new"]) - (p["end"] - p["pos"])
        if p["lang"] not in secs:
            a2, b2 = section_span(out, p["lang"], cfg["langs"], path.name)
            secs[p["lang"]] = a2, Section(out[a2:b2])
        a2, after = secs[p["lang"]]
        at2 = after.at(next(n for n, x in enumerate(after.els) if x.start == start - a2))
        entries[id(p)] = _record(changes, _entry("text", "改字", page, path, p["lang"], p["old"], p["new"], at2, by, None, cfg), src, p["a"], p["b"], p["pos"])
    return out, [entries[id(p)] for p in plans]


def edit_text(cfg, page, lang, at, new_html, by=""):
    """改一段字。返回 (文件变没变, 这一条改动)。内容没变时什么都不写；改回了原样，文件变了但那条改动没了。"""
    path = page_file(page)
    src = path.read_text(encoding="utf-8")
    plan = _text_plan(cfg, src, path, lang, at, new_html)
    if not plan:
        return False, None
    changes = _load()
    out, entries = _write_texts(cfg, page, path, src, [plan], by, changes)
    _write(path, out)
    _save(changes, cfg)
    return True, entries[0]


def new_warnings(file_name, before, after):
    """这次改动新带出来的写法毛病（原来就有的不重复说）。"""
    had = {msg for _, msg in build.lint_page(file_name, before)}
    return [msg for _, msg in build.lint_page(file_name, after) if msg not in had]


# ---------- 讲稿 ----------

def _notes(src, a, b):
    """这个 <section> 里的讲稿块：(这一行的开头, aside 开头, 里面内容开头, 里面内容结尾, aside 结尾)，没有就是 None。"""
    asides = Section(src[a:b]).notes()
    if len(asides) > 1:
        raise Conflict("这一页写了不止一个讲稿块，在页面上改不了，写成一条意见让 AI 并成一个")
    if not asides:
        return None
    n = asides[0]
    line = src.rfind("\n", 0, a + n.start) + 1
    return (line if not src[line: a + n.start].strip() else a + n.start), a + n.start, a + n.open_end, a + n.close_start, a + n.end


def _notes_change(cfg, page, path, src, lang, text, new_html, by, changes):
    """对着 src 改一种语言的讲稿，记一条。不写文件。返回 (新的全文, 这一条改动)；内容没变时全文原样、改动是 None。"""
    a, b = section_span(src, lang, cfg["langs"], path.name)
    span = _notes(src, a, b)
    old_inner = src[span[2]: span[3]] if span else ""
    if plain(old_inner) != norm(text or ""):
        raise Conflict("这一页的讲稿在文件里已经变了（可能 AI 刚改过），没写", {"html": old_inner.strip()})
    indent = src[span[0]: span[1]] if span and not src[span[0]: span[1]].strip() else "  "
    body = clean_notes(new_html, old_inner, indent + "  ", build.theme_colors())
    if _canon(body, True) == _canon(old_inner, True):
        return src, None
    new_inner = "\n" + body + "\n" + indent
    close = src.rindex("</section>", a, b)
    if span and body:  # 改：换 aside 里面的内容
        pos, end = span[1], span[4]
        new = src[span[1]: span[2]] + new_inner + src[span[3]: span[4]]
    elif span:  # 清空：连块一起去掉。旧的一段从讲稿块那一行到 </section>，这样撤掉时找得到地方
        pos, end = span[0], b
        new = src[span[4] + (src[span[4]: span[4] + 1] == "\n"): b]
    else:  # 新建：放在 </section> 前面
        pos, end = close, b
        new = ("" if src[:close].endswith("\n") else "\n") + '  <aside class="notes">' + new_inner + "</aside>\n" + src[close:b]
    entry = _record(changes, _entry("notes", "改讲稿", page, path, lang, src[pos:end], new, None, by, None, cfg), src, a, b, pos)
    return src[:pos] + new + src[end:], entry


def edit_notes(cfg, page, lang, text, new_html, by=""):
    """改一页一种语言的讲稿。text 是页面上原来讲稿的字，用来查文件有没有变过。返回 (文件变没变, 这一条改动)。"""
    path = page_file(page)
    src = path.read_text(encoding="utf-8")
    changes = _load()
    out, entry = _notes_change(cfg, page, path, src, lang, text, new_html, by, changes)
    if out == src:
        return False, None
    _write(path, out)
    _save(changes, cfg)
    return True, entry


# ---------- 保存：页面上攒的几处改动一次写进去 ----------

def save_many(cfg, edits, by=""):
    """edits 的每一项是 {page, lang, at, html}（一段字）或 {page, lang, notes: True, text, html}（讲稿）。
    一页的文件只读一次、写一次；认位置都对着保存前的文件。认不上的那几处不写，别的照写。
    返回 {files: 写了的文件, saved: 写进去或本来就一样的是第几项, failed: [{i, error, current}]}。"""
    by_page, files, saved, failed = {}, [], [], []
    for i, e in enumerate(edits):
        by_page.setdefault(e["page"], []).append((i, e))
    changes = _load()

    def miss(i, x):
        failed.append({"i": i, "error": str(x), "current": x.current})

    for page, items in by_page.items():
        try:
            path = page_file(page)
        except Conflict as x:
            for i, _ in items:
                miss(i, x)
            continue
        src = path.read_text(encoding="utf-8")
        plans = []
        for i, e in items:
            if e.get("notes"):
                continue
            try:
                plan = _text_plan(cfg, src, path, e["lang"], e["at"], e.get("html") or "")
                if plan and any(plan["pos"] < p["end"] and p["pos"] < plan["end"] for p in plans):
                    raise Conflict("同一段字交了两次，只写了前一次")
            except Conflict as x:
                miss(i, x)
                continue
            saved.append(i)
            if plan:
                plans.append(plan)
        out, _ = _write_texts(cfg, page, path, src, plans, by, changes)
        for i, e in items:  # 讲稿在字都换完以后再改：清空讲稿时动到的那一段一直到 </section>，会和后面的字叠上
            if not e.get("notes"):
                continue
            try:
                out, _ = _notes_change(cfg, page, path, out, e["lang"], e.get("text"), e.get("html") or "", by, changes)
            except Conflict as x:
                miss(i, x)
                continue
            saved.append(i)
        if out != src:
            _write(path, out)
            files.append(path)
    if files:
        _save(changes, cfg)
    return {"files": files, "saved": sorted(saved), "failed": failed}


# ---------- 撤掉 ----------

GONE = "这一段后来又改过，和这条对不上了，没撤。要退回去就到存档里找"


def _undo(cfg, c, back=None):
    """把这条改动「新的一段」换回 back（不给就是最初那一段）。"""
    path = page_file(c["page"])
    src = path.read_text(encoding="utf-8")
    a, b = section_span(src, c["lang"], cfg["langs"], path.name)
    pos = _where(src, a, b, c)
    if pos is None:
        raise Conflict(GONE)
    _write(path, src[:pos] + (c["old"] if back is None else back) + src[pos + len(c["new"]):])


def undo(cfg, change_id, step=False):
    """撤掉一条：在源文件里找到它「新的一段」，换回「旧的一段」。那一段后来又变过就不撤。
    step=True 只退一步：这一处连着改过几次的，退回上一次的样子，这条记录还在。返回 (这一页的名字, 还留着的这一条或 None)。"""
    changes = _load()
    c = next((x for x in changes if x["id"] == change_id), None)
    if not c:
        raise Conflict("这条改动已经不在记录里了，刷新页面再看")
    if step and c.get("steps"):
        _undo(cfg, c, c["steps"][-1]["new"])
        c.update(c["steps"].pop())
    else:
        _undo(cfg, c)
        changes.remove(c)
    _save(changes, cfg)
    return c["page"], c if c in changes else None


def undo_batch(cfg, batch):
    """撤掉一批（一次全部替换）。撤得掉的都撤，撤不掉的留在记录里。返回 (撤掉的, 没撤掉的)。"""
    changes = _load()
    undone, left = [], []
    for c in [x for x in reversed(changes) if x.get("batch") == batch]:
        try:
            _undo(cfg, c)
        except Conflict:
            left.append(c)
            continue
        changes.remove(c)
        undone.append(c)
    if not undone and not left:
        raise Conflict("这一批改动已经不在记录里了，刷新页面再看")
    _save(changes, cfg)
    return undone, left


# ---------- 全部替换 ----------

COMMENT = re.compile(r"<!--.*?-->", re.S)


def _swap(text, ranges, find, to):
    """把 text 里这些区间（都是字，不是标签）中的 find 换成 to，注释里的不换。区间按先后排好、互不重叠。"""
    out, pos = [], 0
    for x, y in ranges:
        parts = COMMENT.split(text[x:y])
        notes = COMMENT.findall(text[x:y])
        piece = "".join(p.replace(find, to) + (notes[k] if k < len(notes) else "") for k, p in enumerate(parts))
        out += [text[pos:x], piece]
        pos = y
    return "".join(out) + text[pos:]


def replace_all(cfg, find, to, langs=None, by="", dry=True):
    """把稿子里的 find 全换成 to：页面上的一段段字和讲稿都换，标签和属性里的不碰。
    dry=True 只列出会改到哪些地方。返回 {hits: 会改（改了）的地方, skipped: 换不了的地方, batch: 批次号, changes: 记下的改动}。
    换不了的：字散在别的块中间、不算单独一段字的地方，列出来让人写成意见给 AI。"""
    if not find:
        raise Conflict("要查找的字是空的")
    find_src, to_src = esc(find), esc(to)
    if to and not norm(to):
        raise Conflict("替换成的字里只有空白")
    langs = [l for l in cfg["langs"] if l in (langs or cfg["langs"])]
    now = datetime.datetime.now()
    batch = "b" + format(int(now.timestamp() * 1000), "x")
    hits, skipped, entries = [], [], []
    changes = _load()
    for file_name, src in build.page_files():
        page, path, out = page_name(file_name), ROOT / "pages" / file_name, src
        for lang in langs:
            try:
                a, b = section_span(out, lang, cfg["langs"], file_name)
            except Conflict:
                continue
            sec = Section(out[a:b])
            if not sec.top:
                continue
            for n in [sec.top] + sec.els:  # 不算一段字的地方：只查直接在它里面的字
                if any(sec.index.get(id(p)) in sec.units or p.tag in htmltree.OPAQUE for p in _chain(n)):
                    continue
                for x, y in sec.text_ranges(n, deep=False):
                    if find_src in COMMENT.sub("", sec.text[x:y]):
                        skipped.append({"page": page, "lang": lang, "text": _short(sec.text[x:y])})
            jobs = []  # (起, 止, 新的一段, 种类, 编号)
            for k in sorted(sec.units):
                n = sec.els[k]
                new = _swap(sec.text[n.start: n.end], [(x - n.start, y - n.start) for x, y in sec.text_ranges(n)], find_src, to_src)
                if new != sec.text[n.start: n.end]:
                    if not plain(new):
                        skipped.append({"page": page, "lang": lang, "text": _short(sec.text[n.start: n.end])})
                        continue
                    jobs.append((n.start, n.end, new, "text", k))
            for n in sec.notes()[:1]:
                new = _swap(sec.text[n.start: n.end], [(x - n.start, y - n.start) for x, y in sec.text_ranges(n)], find_src, to_src)
                if new != sec.text[n.start: n.end]:
                    jobs.append((n.start, n.end, new, "notes", None))
            if not jobs:
                continue
            text = sec.text
            for x, y, new, kind, k in sorted(jobs, reverse=True):
                text = text[:x] + new + text[y:]
            after = Section(text)
            for x, y, new, kind, k in jobs:
                hits.append({"page": page, "lang": lang, "kind": kind, "old": _short(sec.text[x:y], 120), "new": _short(new, 120)})
                entries.append(_entry(kind, f"全部替换：{find} → {to}", page, path, lang, sec.text[x:y], new,
                                      after.at(k) if kind == "text" else None, by, batch, cfg))
            out = out[:a] + text + out[b:]
        if out != src and not dry:
            _write(path, out)
    if dry or not entries:
        return {"hits": hits, "skipped": skipped, "batch": None, "changes": []}
    changes += entries
    _save(changes, cfg)
    return {"hits": hits, "skipped": skipped, "batch": batch, "changes": entries}


def _chain(node):
    """这个元素和它上面的各层。"""
    while node is not None:
        yield node
        node = node.parent


# ---------- 审稿标记指的是哪个元素 ----------

def resolve_marks(cfg, state):
    """审稿标记（review/comments.json 里的）现在各指着哪个元素：{标记编号: 元素编号}，指不上的是 None。
    标记带着和改字同一组位置信息（at）。那段字改过、但标记引的那句话还在同样标签的唯一一个元素里，也算指得上。
    没带位置信息的旧标记这里不管，页面按它原来记的路径找。"""
    out, cache = {}, {}
    for page, p in (state.get("pages") or {}).items():
        for m in p.get("marks") or []:
            at = m.get("at")
            if not isinstance(at, dict):
                continue
            key = (page, m.get("lang"))
            if key not in cache:
                try:
                    path = page_file(page)
                    src = path.read_text(encoding="utf-8")
                    a, b = section_span(src, m.get("lang"), cfg["langs"], path.name)
                    cache[key] = Section(src[a:b])
                except Conflict:
                    cache[key] = None
            sec = cache[key]
            out[m["id"]] = None
            if sec is None:
                continue
            try:
                out[m["id"]] = locate(sec, at)
            except Conflict:
                quote = norm((m.get("quote") or "").rstrip("…"))
                if m.get("kind") == "text" and quote:
                    has = [k for k, n in enumerate(sec.els) if n.tag == at.get("tag") and quote in norm(n.text())]
                    if len(has) == 1:
                        out[m["id"]] = has[0]
    return out
