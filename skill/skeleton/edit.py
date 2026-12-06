import base64
import datetime
import html as html_lib
import itertools
import json
import os
import re
import sys
from collections import namedtuple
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
Job = namedtuple("Job", "start end new kind k")


class Conflict(Exception):
    def __init__(self, message, current=None):
        super().__init__(message)
        self.current = current


def esc(text):
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def esc_attr(value):
    return value.replace("&", "&amp;").replace('"', "&quot;")


def plain(source):
    return norm(html_lib.unescape(re.sub(r"<[^>]+>", "", source)))



def _known(old_inner):
    return {n.sig(): n.raw for n in tree(old_inner).walk()}


def _href_ok(v):
    return bool(re.match(r"(https?://|mailto:|#)", v or ""))


def _open(node, known, blocks, colors):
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
        if m and m.group(1) in colors:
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
        elif inner or c.sig() in known:
            out.append(head + inner + "</" + re.match(r"<([\w-]+)", head).group(1) + ">")
    return "".join(out)


def _check(new_html):
    if re.search(r"""=\s*["']?data:""", new_html):
        raise Conflict("这一段里有内嵌的文件（指向 assets/ 的链接或图片），在页面上改不了，写成一条意见让 AI 改")


def _canon(source, loose=False):
    def go(node):
        out = [c if isinstance(c, str) else (c.sig(), go(c)) for c in node.children]
        return [norm(c) if isinstance(c, str) else c for c in out if not isinstance(c, str) or norm(c)] if loose else out

    return go(tree(source))


def clean_inline(new_html, old_inner, colors):
    _check(new_html)
    spaces = "\xa0" not in html_lib.unescape(old_inner)  # 浏览器在可编辑的地方会自己塞不换行空格，原来没有就还原成普通空格
    out = _render(tree(new_html), _known(old_inner), set(), colors, spaces)
    if not re.search(r"<br\s*/?>\s*$", old_inner):
        out = re.sub(r"<br>\s*$", "", out)  # 浏览器在末尾垫的换行
    return out


def clean_notes(new_html, old_inner, indent, colors):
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



def page_name(file_name):
    return re.sub(r"^\d+[-_]", "", Path(file_name).stem)


def page_file(page):
    for name, _ in build.page_files():
        if page_name(name) == page:
            return ROOT / "pages" / name
    raise Conflict(f"稿子里没有叫 {page} 的页面了，刷新页面再看")


def section_span(text, lang, langs, where):
    for m in re.finditer(r"<section\b.*?</section>", text, re.S):
        got = re.search(r'\blang="([^"]+)"', m.group(0)[: m.group(0).index(">")])
        if (got.group(1) if got else langs[0]) == lang:
            return m.start(), m.end()
    raise Conflict(f'{where} 里没有 lang="{lang}" 的页面了，刷新页面再看')


def _fits(sec, k, at):
    before, after = sec.around(sec.els[k])
    want_before, want_after = norm(at.get("before") or ""), norm(at.get("after") or "")
    return (before.endswith(want_before) if want_before else not before) + (after.startswith(want_after) if want_after else not after)


def _current(sec, k):
    return {"at": sec.at(k), "html": sec.inner(sec.els[k])}


def locate(sec, at):
    tag, want, e = at.get("tag"), norm(at.get("text") or ""), at.get("e")
    in_range = isinstance(e, int) and not isinstance(e, bool) and 0 <= e < len(sec.els)

    def same(k):
        return sec.els[k].tag == tag and norm(sec.els[k].text()) == want

    if in_range and same(e) and _fits(sec, e, at) == 2:
        return e
    twins = [k for k in range(len(sec.els)) if same(k)]
    if len(twins) > 1:
        score = {k: _fits(sec, k, at) for k in twins}
        best = max(score.values())
        twins = [k for k in twins if score[k] == best] if best else []
    if len(twins) == 1:
        return twins[0]
    near = [k for k in range(len(sec.els)) if sec.els[k].tag == tag and _fits(sec, k, at) == 2]
    guess = near[0] if len(near) == 1 else e if in_range and sec.els[e].tag == tag and _fits(sec, e, at) else None
    raise Conflict("这一段在文件里已经变了（可能 AI 刚改过），没写", _current(sec, guess) if guess is not None else None)


def _write(path, text):
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)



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
    done, langs, lost = set(_done()), cfg["langs"], gone(changes, cfg)
    title = cfg["title"] if isinstance(cfg["title"], str) else cfg["title"][langs[0]]
    order = [page_name(n) for n, _ in build.page_files()]
    todo = [c for c in changes if c["id"] not in done]
    sync = [c for c in todo if c.get("sync") and (c["id"] not in lost or c["kind"] == "kids")]
    rest = [c for c in todo if c not in sync][-20:]

    def lines(items):
        out = []
        for page in sorted(dict.fromkeys(c["page"] for c in items), key=lambda p: order.index(p) if p in order else len(order)):
            out += [f"### 第 {order.index(page) + 1} 页 {page}" if page in order else f"### 现在稿子里没有的页面 {page}", ""]
            for c in items:
                if c["page"] != page:
                    continue
                who = f"，{c['by']} 改" if c.get("by") else ""
                wait = "这一段后来又改过，以文件里现在的为准，" if c["id"] in lost and c not in sync else f"待同步：{'、'.join(c['sync'])}，" if c.get("sync") else ""
                did = f" {c['label']}，在「{_short(c['at']['text'], 20) or c['at']['tag']}」{c.get('place', '上')}" if c.get("label") else f"「{_short(c['old']) or '（空）'}」→「{_short(c['new']) or '（空）'}」"
                out.append(f"- [{c['what']}] {c['lang']}{did}"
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
    changes = _load()
    if changes:
        _save(changes, cfg)
    return {"changes": changes, "done": _done(), "gone": sorted(gone(changes, cfg))}


def _where(src, a, b, c):
    if c.get("spot"):
        return _spot_at(src, a, b, c)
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
    if not entry["batch"]:
        done = set(_done())
        for c in reversed(changes):
            if (c["id"] in done or c.get("batch") or (c["page"], c["lang"], c["kind"]) != (entry["page"], entry["lang"], entry["kind"])
                    or c["new"] != entry["old"] or _where(src, a, b, c) != pos):
                continue
            c.setdefault("steps", []).append({"new": c["new"], "at": c["at"]})
            c.update(new=entry["new"], at=entry["at"], ts=entry["ts"], by=entry["by"], sync=c.get("sync", []) + [l for l in entry["sync"] if l not in c.get("sync", [])])
            if c["new"] == c["old"]:
                changes.remove(c)
                return None
            return c
    changes.append(entry)
    return entry



def _text_plan(cfg, src, path, lang, at, new_html):
    a, b = section_span(src, lang, cfg["langs"], path.name)
    sec = Section(src[a:b])
    k = locate(sec, at)
    node = sec.els[k]
    if k not in sec.units:
        raise Conflict("这里不是单独的一段字（里面还有别的块，或没写结束标签），在页面上改不了，写成一条意见让 AI 改")
    old_inner = sec.inner(node)
    new_inner = clean_inline(new_html, old_inner, build.theme_colors())
    if not plain(new_inner) and node.tag not in htmltree.CELLS:
        raise Conflict("这一段不能留空")
    if _canon(new_inner) == _canon(old_inner):
        return None
    pos = a + node.start
    return {"lang": lang, "a": a, "b": b, "pos": pos, "end": a + node.end, "old": src[pos: a + node.end],
            "new": src[pos: a + node.open_end] + new_inner + src[a + node.close_start: a + node.end]}


KID_NOUN = {"li": "条", "p": "段", "tr": "行"}
KID_HOME = {"条": "列表", "段": "段落", "行": "表格", "样": "框里的东西"}
LOST = object()
COMMENT = re.compile(r"<!--.*?-->", re.S)


def without_id(open_tag):
    m = attribute(open_tag, "id")
    return open_tag[:m.start()] + open_tag[m.end():] if m else open_tag


def _named(node):
    inside = [node, *node.walk()]
    pictured = any(x.tag == "img" for x in inside)
    charted = any("data-chart" in dict(x.attrs) for x in inside)
    return _short(norm(node.text()), 20) or ("一张图表" if charted else "一张图" if pictured else "空的一" + KID_NOUN.get(node.tag, "样"))


def _new_kid(src, a, like, spec, colors):
    if like.tag not in KID_NOUN:
        raise Conflict("页面上只能加列表里的一条、一段字或表格的一行，别的写成一条意见让 AI 改")
    noun, head = KID_NOUN[like.tag], without_id(like.raw)
    if like.tag == "tr":
        given = spec.get("cells") if isinstance(spec.get("cells"), list) else []
        pieces, pos, said = [head], like.open_end, []
        for k, cell in enumerate(c for c in like.children if isinstance(c, Node) and c.tag in htmltree.CELLS):
            html = given[k] if k < len(given) else ""
            pieces.append(src[a + pos: a + cell.start])
            if html is None:
                pieces.append((a + cell.start, a + cell.end))
                said.append(norm(cell.text()))
            else:
                inner = clean_inline(str(html), src[a + cell.open_end: a + cell.close_start], colors)
                pieces += [without_id(cell.raw), inner, src[a + cell.close_start: a + cell.end]]
                said.append(plain(inner))
            pos = cell.end
        pieces.append(src[a + pos: a + like.end])
        return pieces, noun, " ".join(x for x in said if x)
    if spec.get("html") is None:
        return [head, (a + like.open_end, a + like.end)], noun, norm(like.text())
    inner = clean_inline(str(spec["html"]), src[a + like.open_end: a + like.close_start], colors)
    if not plain(inner):
        raise Conflict(f"新加的这一{noun}是空的，没写")
    return [head, inner, f"</{like.tag}>"], noun, plain(inner)


def _kids_plan(cfg, src, path, lang, at, kids):
    a, b = section_span(src, lang, cfg["langs"], path.name)
    sec = Section(src[a:b])
    parent = sec.els[locate(sec, at)]
    children = [c for c in parent.children if isinstance(c, Node)]
    gaps, prev = {}, parent.open_end
    for c in children:
        gaps[id(c)] = src[a + prev: a + c.start]
        prev = c.end
    if any(norm(COMMENT.sub("", g)) for g in list(gaps.values()) + [src[a + prev: a + parent.close_start]]):
        raise Conflict("这个框里有散着的字（没包在标签里），在页面上加删不了，写成一条意见让 AI 改")

    def child(where):
        n = sec.els[locate(sec, where)] if isinstance(where, dict) else None
        if n is None or n.parent is not parent:
            raise Conflict("这一块在文件里已经不在原来的框里了（可能 AI 刚改过），没写")
        return n

    colors, order, kept, added = build.theme_colors(), [], [], []
    for kid in kids if isinstance(kids, list) else []:
        if "like" in kid:
            like = child(kid["like"])
            pieces, noun, said = _new_kid(src, a, like, kid, colors)
            order.append((like, pieces))
            added.append((noun, said))
        else:
            n = child(kid.get("at"))
            if any(n is k for k in kept):
                raise Conflict("同一块交了两次，没写")
            order.append((n, None))
            kept.append(n)
    removed = [c for c in children if not any(c is k for k in kept)]
    if not order and not (parent.parent is sec.top and "body" in parent.classes()):
        raise Conflict("不能把这个框里的东西删光。要删整个框，选中整个框再删")
    stayed = [c for c in children if any(c is k for k in kept)]
    moved = any(x is not y for x, y in zip(kept, stayed))
    if not (added or removed or moved):
        return None
    if moved and not any(c.tag in KID_NOUN for c in kept):
        raise Conflict("页面上只能调列表里的条、段落和表格行的顺序，别的写成一条意见让 AI 改")
    counted = [n for n, _ in added] + [KID_NOUN.get(c.tag, "样") for c in removed]
    noun = (counted[0] if len(set(counted)) == 1 else "样") if counted else next(KID_NOUN[c.tag] for c in kept if c.tag in KID_NOUN)
    did = [f"加「{_short(t, 20) or '空的一' + n}」" for n, t in added] + [f"删「{_named(c)}」" for c in removed] + ["调了顺序"] * moved
    kinds = bool(added) + bool(removed) + moved
    what = f"改{KID_HOME[noun]}" if kinds > 1 else "调顺序" if moved else ("加" if added else "删") + (f"一{noun}" if len(added + removed) == 1 else f" {len(added + removed)} {noun}")
    return {"kind": "kids", "lang": lang, "a": a, "b": b, "pos": a + parent.start, "end": a + parent.end, "open_end": a + parent.open_end,
            "close_start": a + parent.close_start, "order": order, "gaps": gaps, "tail": src[a + prev: a + parent.close_start],
            "what": what, "label": "；".join(did)}


def _kids_text(src, plan, plans):
    out, marks, size = [src[plan["pos"]: plan["open_end"]]], [], plan["open_end"] - plan["pos"]
    for node, pieces in plan["order"]:
        lead = plan["gaps"][id(node)]
        if pieces is None:
            text, inner = _rendered(src, plan["a"] + node.start, plan["a"] + node.end, plans)
            marks += [(p, size + len(lead) + off) for p, off in inner]
        else:
            text = "".join(x if isinstance(x, str) else _rendered(src, x[0], x[1], plans)[0] for x in pieces)
        out += [lead, text]
        size += len(lead) + len(text)
    return "".join(out + [plan["tail"], src[plan["close_start"]: plan["end"]]]), marks


def _rendered(src, lo, hi, plans):
    out, marks, pos, size = [], [], lo, 0
    for p in sorted((p for p in plans if lo <= p["pos"] and p["end"] <= hi), key=lambda p: (p["pos"], -p["end"])):
        if p["pos"] < pos:
            continue
        text, inner = _kids_text(src, p, plans) if p.get("kind") == "kids" else (p["new"], [])
        size += p["pos"] - pos
        marks += [(p, size)] + [(q, size + off) for q, off in inner]
        out += [src[pos: p["pos"]], text]
        size += len(text)
        pos = p["end"]
    return "".join(out + [src[pos:hi]]), marks


def _kid_nodes(node):
    return [c for c in node.children if isinstance(c, Node)]


def _between(text, parent, kids, lo, hi):
    return text[kids[lo - 1].end if lo else parent.open_end: kids[hi].start if hi < len(kids) else parent.close_start]


def _spot(old, after, node):
    was = next(c for c in tree(old).children if isinstance(c, Node))
    then, now = _kid_nodes(was), _kid_nodes(node)
    olds, news = [old[c.start:c.end] for c in then], [after.text[c.start:c.end] for c in now]
    lo = 0
    while lo < min(len(olds), len(news)) and olds[lo] == news[lo]:
        lo += 1
    same = 0
    while same < min(len(olds), len(news)) - lo and olds[-1 - same] == news[-1 - same]:
        same += 1
    path, n = [], node
    while n is not after.top:
        path.insert(0, next(k for k, c in enumerate(_kid_nodes(n.parent)) if c is n))
        n = n.parent
    spot = {"path": path, "tags": [c.tag for c in now], "from": lo, "to": len(news) - same}
    return _between(old, was, then, lo, len(olds) - same), _between(after.text, node, now, lo, len(news) - same), spot


def _spot_at(src, a, b, c):
    sec, spot = Section(src[a:b]), c["spot"]
    node = sec.top
    for k in spot["path"]:
        kids = _kid_nodes(node) if node else []
        node = kids[k] if k < len(kids) else None
    kids = _kid_nodes(node) if node else []
    if node is None or node.tag != c["at"]["tag"] or [n.tag for n in kids] != spot["tags"]:
        return None
    x = kids[spot["from"] - 1].end if spot["from"] else node.open_end
    return a + x if _between(sec.text, node, kids, spot["from"], spot["to"]) == c["new"] else None


def _write_plans(cfg, page, path, src, plans, by, changes):
    out, marks = _rendered(src, 0, len(src), plans)
    landed, secs, entries = {id(p): off for p, off in marks}, {}, {}
    for p in sorted(plans, key=lambda p: (p.get("kind") == "kids", -p["pos"] if p.get("kind") == "kids" else p["pos"])):
        if id(p) not in landed:
            entries[id(p)] = LOST
            continue
        if p["lang"] not in secs:
            a2, b2 = section_span(out, p["lang"], cfg["langs"], path.name)
            secs[p["lang"]] = a2, Section(out[a2:b2])
        a2, after = secs[p["lang"]]
        k = next(n for n, x in enumerate(after.els) if x.start == landed[id(p)] - a2)
        if p.get("kind") == "kids":
            old = src[p["pos"]: p["open_end"]] + _rendered(src, p["open_end"], p["close_start"], plans)[0] + src[p["close_start"]: p["end"]]
            was, now, spot = _spot(old, after, after.els[k])
            entry = _entry("kids", p["what"], page, path, p["lang"], was, now, after.at(k), by, None, cfg)
            entry.update(label=p["label"], place="里", spot=spot, sync=[l for l in entry["sync"] if l not in p.get("synced", ())])
            changes.append(entry)
            entries[id(p)] = entry
        else:
            entries[id(p)] = _record(changes, _entry("text", "改字", page, path, p["lang"], p["old"], p["new"], after.at(k), by, None, cfg), src, p["a"], p["b"], p["pos"])
    return out, [entries[id(p)] for p in plans]


SIZE = (r"-?\d+(\.\d+)?(px|%)", "位置和大小要写成像素或百分比")
THEMED = re.compile(r"var\(--(?P<theme>[\w-]+)\)")
RGB = re.compile(r"rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(0|1|0?\.\d+)\s*)?\)")
BOX_RULES = {
    "left": SIZE, "top": SIZE, "width": SIZE, "height": SIZE,
    "position": (r"absolute", "定位只能写 absolute"),
    "background": (THEMED.pattern + r"|#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|transparent|" + RGB.pattern, "填充只能是一个颜色：主题色、# 开头的色值、rgb()、rgba() 或 transparent"),
}
BOX_NAMES = {"left": "横", "top": "竖", "width": "宽", "height": "高", "background": "填充"}
IMAGE_TYPES = {"image/png": (".png",), "image/jpeg": (".jpg", ".jpeg"), "image/gif": (".gif",), "image/webp": (".webp",), "image/svg+xml": (".svg",)}
ATTRIBUTE = re.compile(r"""\s+([^\s=>/]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?""")


def attribute(open_tag, name):
    for m in ATTRIBUTE.finditer(open_tag, open_tag.index("<") + 1):
        if m.group(1).lower() == name:
            return m
    return None


def attribute_value(open_tag, name):
    m = attribute(open_tag, name)
    return html_lib.unescape(m.group(2).strip("\"'")) if m and m.group(2) else ""


def with_attribute(open_tag, name, value):
    m, written = attribute(open_tag, name), f'{name}="{esc_attr(value)}"'
    if m:
        return open_tag[:m.start(1)] + written + open_tag[m.end():]
    cut = len(open_tag) - (2 if open_tag.endswith("/>") else 1)
    return open_tag[:cut].rstrip() + " " + written + open_tag[cut:]


def declared(style, prop):
    return re.search(rf"(?:^|;)\s*{prop}\s*:\s*([^;]*)", style)


def with_box(open_tag, box):
    style = attribute_value(open_tag, "style")
    for prop, value in box.items():
        m = declared(style, prop)
        if value is None:
            style = (style[:m.start()] + style[m.end():]).strip().strip(";") if m else style
        else:
            style = style[:m.start(1)] + value + style[m.end(1):] if m else style.rstrip().rstrip(";") + (";" if style.strip() else "") + f"{prop}:{value}"
    written = attribute(open_tag, "style")
    if not style.strip() and written:
        return open_tag[:written.start()] + open_tag[written.end():]
    return with_attribute(open_tag, "style", style)


def box_label(old_tag, new_tag):
    def px(tag, prop):
        m = declared(attribute_value(tag, "style"), prop)
        return THEMED.sub(r"\g<theme>", m.group(1).strip().removesuffix("px").replace("transparent", "无")) if m else ""

    return "，".join(f"{BOX_NAMES[p]} {px(old_tag, p) + '→' if px(old_tag, p) else ''}{px(new_tag, p) or '不写'}" for p in BOX_NAMES if px(old_tag, p) != px(new_tag, p))


def box_value(prop, value):
    if prop not in BOX_RULES or value is not None and not re.fullmatch(BOX_RULES[prop][0], str(value)):
        raise Conflict(BOX_RULES.get(prop, SIZE)[1])
    named = value and THEMED.fullmatch(value)
    if named and named["theme"] not in build.theme_colors():
        raise Conflict(BOX_RULES[prop][1])
    m = value and RGB.fullmatch(value)
    if not m:
        return value
    if any(int(c) > 255 for c in m.groups()[:3]):
        raise Conflict(BOX_RULES[prop][1])
    return value if m[4] not in (None, "1") else "#" + "".join(f"{int(c):02x}" for c in m.groups()[:3])


def _retag(cfg, page, path, src, lang, at, kind, what, rewrite, by, changes, synced=()):
    a, b = section_span(src, lang, cfg["langs"], path.name)
    sec = Section(src[a:b])
    k = locate(sec, at)
    node = sec.els[k]
    pos, end = a + node.start, a + node.open_end
    old = src[pos:end]
    new, label = rewrite(node, old)
    if new == old:
        return src
    out = src[:pos] + new + src[end:]
    a2, b2 = section_span(out, lang, cfg["langs"], path.name)
    entry = _entry(kind, what(old, new), page, path, lang, old, new, Section(out[a2:b2]).at(k), by, None, cfg)
    entry["label"] = label
    entry["sync"] = [l for l in entry["sync"] if l not in synced]
    kept = _record(changes, entry, src, a, b, pos)
    if kept and kept is not entry:
        kept["label"] = box_label(kept["old"], kept["new"]) if kind == "box" else label
    return out


def move_box(cfg, page, path, src, lang, at, box, by, changes, synced=()):
    if not box:
        raise Conflict(SIZE[1])
    box = {p: box_value(p, v) for p, v in box.items()}

    def rewrite(node, old):
        new = with_box(old, box)
        return new, box_label(old, new)

    def what(old, new):
        return "定住位置" if box.get("position") else "改大小" if any(p in box for p in ("width", "height")) else "改填充" if set(box) == {"background"} else "挪位置"

    return _retag(cfg, page, path, src, lang, at, "box", what, rewrite, by, changes, synced if set(box) == {"background"} else ())


def stored_image(old_src, name, kind, data):
    stem, ext = os.path.splitext(Path(name).name)
    stem = re.sub(r"[^\w一-鿿.-]+", "-", stem).strip("-.") or "image"
    if kind not in IMAGE_TYPES:
        raise Conflict("图片只能是 png、jpg、gif、webp、svg")
    ext = ext if ext.lower() in IMAGE_TYPES[kind] else IMAGE_TYPES[kind][0]
    folder = Path(old_src).parent if old_src.startswith("assets/") and ".." not in Path(old_src).parts else Path("assets")
    for n in itertools.count(1):
        rel = folder / f"{stem}{'' if n == 1 else f'-{n}'}{ext.lower()}"
        if not (ROOT / rel).exists():
            (ROOT / rel).parent.mkdir(parents=True, exist_ok=True)
            (ROOT / rel).write_bytes(data)
            return rel
        if (ROOT / rel).read_bytes() == data:
            return rel


def swap_image(cfg, page, path, src, lang, at, image, by, changes):
    try:
        head, payload = image["data"].split(",", 1)
        data = base64.b64decode(payload, validate=True)
    except (KeyError, ValueError, AttributeError):
        raise Conflict("这张图没传上来，再选一次")
    if not head.startswith("data:image/") or not data:
        raise Conflict("选的不是图片")
    stored = []

    def rewrite(node, old):
        if node.tag != "img":
            raise Conflict("这里不是一张图，换不了")
        old_src = attribute_value(old, "src")
        rel = stored_image(old_src, image.get("name") or "image.png", head[5:].split(";")[0], data)
        stored.append(ROOT / rel)
        return with_attribute(old, "src", rel.as_posix()), f"{Path(old_src).name or '（没有图）'} → {rel.name}"

    out = _retag(cfg, page, path, src, lang, at, "image", lambda old, new: "换图", rewrite, by, changes)
    return out, stored


def edit_text(cfg, page, lang, at, new_html, by=""):
    path = page_file(page)
    src = path.read_text(encoding="utf-8")
    plan = _text_plan(cfg, src, path, lang, at, new_html)
    if not plan:
        return False, None
    changes = _load()
    out, entries = _write_plans(cfg, page, path, src, [plan], by, changes)
    _write(path, out)
    _save(changes, cfg)
    return True, entries[0]


def new_warnings(file_name, before, after):
    had = {msg for _, msg in build.lint_page(file_name, before)}
    return [msg for _, msg in build.lint_page(file_name, after) if msg not in had]



def _notes(src, a, b):
    asides = Section(src[a:b]).notes()
    if len(asides) > 1:
        raise Conflict("这一页写了不止一个讲稿块，在页面上改不了，写成一条意见让 AI 并成一个")
    if not asides:
        return None
    n = asides[0]
    line = src.rfind("\n", 0, a + n.start) + 1
    return (line if not src[line: a + n.start].strip() else a + n.start), a + n.start, a + n.open_end, a + n.close_start, a + n.end


def _notes_change(cfg, page, path, src, lang, text, new_html, by, changes):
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
    if span and body:
        pos, end = span[1], span[4]
        new = src[span[1]: span[2]] + new_inner + src[span[3]: span[4]]
    elif span:
        pos, end = span[0], b
        new = src[span[4] + (src[span[4]: span[4] + 1] == "\n"): b]
    else:
        pos, end = close, b
        new = ("" if src[:close].endswith("\n") else "\n") + '  <aside class="notes">' + new_inner + "</aside>\n" + src[close:b]
    entry = _record(changes, _entry("notes", "改讲稿", page, path, lang, src[pos:end], new, None, by, None, cfg), src, a, b, pos)
    return src[:pos] + new + src[end:], entry


def edit_notes(cfg, page, lang, text, new_html, by=""):
    path = page_file(page)
    src = path.read_text(encoding="utf-8")
    changes = _load()
    out, entry = _notes_change(cfg, page, path, src, lang, text, new_html, by, changes)
    if out == src:
        return False, None
    _write(path, out)
    _save(changes, cfg)
    return True, entry



def save_many(cfg, edits, by=""):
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
        before = src = path.read_text(encoding="utf-8")
        for i, e in items:
            try:
                if e.get("box"):
                    src = move_box(cfg, page, path, src, e["lang"], e["at"], e["box"], by, changes, e["synced"] if isinstance(e.get("synced"), list) else ())
                elif e.get("image"):
                    src, stored = swap_image(cfg, page, path, src, e["lang"], e["at"], e["image"], by, changes)
                    files += stored
                else:
                    continue
            except Conflict as x:
                miss(i, x)
                continue
            saved.append(i)
        kids_edits = [(i, e) for i, e in items if "kids" in e]
        text_edits = [(i, e) for i, e in items if not (e.get("notes") or e.get("box") or e.get("image") or "kids" in e)]
        notes_edits = [(i, e) for i, e in items if e.get("notes")]
        plans = []
        for i, e in kids_edits + text_edits:
            try:
                plan = _kids_plan(cfg, src, path, e["lang"], e["at"], e["kids"]) if "kids" in e else _text_plan(cfg, src, path, e["lang"], e["at"], e.get("html") or "")
                if plan and any(plan["pos"] == p["pos"] for p in plans):
                    raise Conflict("同一段字交了两次，只写了前一次")
            except Conflict as x:
                miss(i, x)
                continue
            saved.append(i)
            if plan:
                plan["i"] = i
                plan["synced"] = e["synced"] if isinstance(e.get("synced"), list) else ()
                plans.append(plan)
        out, entries = _write_plans(cfg, page, path, src, plans, by, changes)
        for plan, entry in zip(plans, entries):
            if entry is LOST:
                saved.remove(plan["i"])
                miss(plan["i"], Conflict("这一段所在的那一块在这次保存里删掉了，字没写"))
        for i, e in notes_edits:
            try:
                out, _ = _notes_change(cfg, page, path, out, e["lang"], e.get("text"), e.get("html") or "", by, changes)
            except Conflict as x:
                miss(i, x)
                continue
            saved.append(i)
        if out != before:
            _write(path, out)
            files.append(path)
    if files:
        _save(changes, cfg)
    return {"files": files, "saved": sorted(saved), "failed": failed}



GONE = "这一段后来又改过，和这条对不上了，没撤。要退回去就到存档里找"


def _undo(cfg, c, back=None):
    path = page_file(c["page"])
    src = path.read_text(encoding="utf-8")
    a, b = section_span(src, c["lang"], cfg["langs"], path.name)
    pos = _where(src, a, b, c)
    if pos is None:
        raise Conflict(GONE)
    _write(path, src[:pos] + (c["old"] if back is None else back) + src[pos + len(c["new"]):])


def undo(cfg, change_id, step=False):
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



def _swap(text, ranges, find, to):
    out, pos = [], 0
    for x, y in ranges:
        parts = COMMENT.split(text[x:y])
        notes = COMMENT.findall(text[x:y])
        piece = "".join(p.replace(find, to) + (notes[k] if k < len(notes) else "") for k, p in enumerate(parts))
        out += [text[pos:x], piece]
        pos = y
    return "".join(out) + text[pos:]


def replace_all(cfg, find, to, langs=None, by="", dry=True):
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
            for n in [sec.top] + sec.els:
                if any(sec.index.get(id(p)) in sec.units or p.tag in htmltree.OPAQUE for p in _chain(n)):
                    continue
                for x, y in sec.text_ranges(n, deep=False):
                    if find_src in COMMENT.sub("", sec.text[x:y]):
                        skipped.append({"page": page, "lang": lang, "text": _short(sec.text[x:y])})
            jobs = []
            for k in sorted(sec.units):
                n = sec.els[k]
                new = _swap(sec.text[n.start: n.end], [(x - n.start, y - n.start) for x, y in sec.text_ranges(n)], find_src, to_src)
                if new != sec.text[n.start: n.end]:
                    if not plain(new):
                        skipped.append({"page": page, "lang": lang, "text": _short(sec.text[n.start: n.end])})
                        continue
                    jobs.append(Job(n.start, n.end, new, "text", k))
            for n in sec.notes()[:1]:
                new = _swap(sec.text[n.start: n.end], [(x - n.start, y - n.start) for x, y in sec.text_ranges(n)], find_src, to_src)
                if new != sec.text[n.start: n.end]:
                    jobs.append(Job(n.start, n.end, new, "notes", None))
            if not jobs:
                continue
            text = sec.text
            for j in sorted(jobs, reverse=True):
                text = text[:j.start] + j.new + text[j.end:]
            after = Section(text)
            for j in jobs:
                old = sec.text[j.start:j.end]
                hits.append({"page": page, "lang": lang, "kind": j.kind, "old": _short(old, 120), "new": _short(j.new, 120)})
                entries.append(_entry(j.kind, f"全部替换：{find} → {to}", page, path, lang, old, j.new,
                                      after.at(j.k) if j.kind == "text" else None, by, batch, cfg))
            out = out[:a] + text + out[b:]
        if out != src and not dry:
            _write(path, out)
    if dry or not entries:
        return {"hits": hits, "skipped": skipped, "batch": None, "changes": []}
    changes += entries
    _save(changes, cfg)
    return {"hits": hits, "skipped": skipped, "batch": batch, "changes": entries}


def _chain(node):
    while node is not None:
        yield node
        node = node.parent



def resolve_marks(cfg, state):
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
