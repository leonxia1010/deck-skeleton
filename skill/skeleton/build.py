"""把 pages/ 里一页一个的 HTML 拼成一个断网可放的单文件演示稿。

稿子目录的样子：
  deck.json     标题、语言、字体、标签图标
  theme.css     这份稿子自己的版式和配色
  pages/        一页一个文件，文件名开头的数字只管顺序（03-keydom.html 的页面名字是 keydom）
  assets/       图片和字体
  skeleton/     骨架（本文件所在目录），不手改

用法：
  python3 -I skeleton/build.py            拼工作版 index.html（带出血线和批注）
  python3 -I skeleton/build.py --version external   拼发出去的某一种版本（不带出血线、批注、旧版对比，别的版本的内容不进源码）
  python3 -I skeleton/build.py --final      同 --version external：对外版，不带讲稿，文件名取 deck.json 的 output
  python3 -I skeleton/build.py --presenter  同 --version presenter：讲者版，页面和对外版一样，加上讲稿，文件名是 output 后面加 -presenter

规则：
  - deck.json 的 langs 列了几种语言，每页文件里就要有几个 <section lang="…">；没列的语言不进成品。
  - 隐藏某页：页面文件第一行写 <!-- hidden -->。
  - 讲者备注写在每个 <section> 里的 <aside class="notes">…</aside>。拼的时候从页面上摘下来，工作版和讲者版另外存一份给备注框用，交付版一个字都不带。
  - 带 data-chart 的空容器是图表，拼的时候按里面的数字画出来（见 charts.py）。
  - 页面里引用 assets/ 下的文件，拼的时候全部内嵌。deck.json 里列的字体按稿子用到的字截取后内嵌（要 fonttools 和 brotli）。
  - 稿子目录里有 master.html 的话，它里面的东西放进每一页（页面的 <section> 上写 data-master="none" 的除外）。
    deck.json 的 master 是这些东西的位置和大小（在母版视图里拖出来的），以它为准。
  - deck.json 的 grid 是出血线的位置（在浏览器里拖出来的），排在 theme.css 后面，以它为准。
  - deck.json 的 compare 填了稿子 git 里的一个标签或提交，工作版就带上那一版的页面，放映时按 Tab 对比。
  - 版本：一种版本 = 页面内容给谁看（audience）+ 带不带讲稿、讲稿按谁筛（notes）。默认三种，见 DEFAULT_VERSIONS；deck.json 的 versions 可以改。
    只给某一类人看的内容这样标：整页在页面文件开头写 <!-- for: internal -->；一块或几个字在元素上写 data-for="internal"；讲稿里的段落同样写 data-for。
    没标的内容每个版本都有。工作版带着全部内容，在页面上切换着看；发出去的版本里，别的版本的内容和这些标记都不进源码。
"""
import argparse
import base64
import hashlib
import html as html_lib
import io
import json
import mimetypes
import re
import subprocess
import sys
import tempfile
from collections import namedtuple
from html.parser import HTMLParser
from pathlib import Path

SKEL = Path(__file__).resolve().parent
sys.path.insert(0, str(SKEL))  # 用 -I 跑时脚本所在目录不在搜索路径里
sys.dont_write_bytecode = True  # 不在稿子的 skeleton/ 里留 __pycache__
import archive  # noqa: E402
import charts  # noqa: E402
import htmltree  # noqa: E402
ROOT = SKEL.parent
FONT_CACHE = Path(tempfile.gettempdir()) / "deck-skeleton-fonts"
FONT_CACHE_KEEP = 40
DEV_BLOCK = re.compile(r"/\*<dev>\*/.*?/\*</dev>\*/|<!--<dev>-->.*?<!--</dev>-->", re.S)
GRID_KEYS = ("bleed-x", "title-top", "title-bottom", "title2-bottom", "body-top", "body-bottom", "foot-top", "foot-bottom")
CJK = re.compile(r"[　-〿一-鿿＀-￯]+")
EMBEDDED_DATA = re.compile(r"(?<=;base64,)[A-Za-z0-9+/=]{64,}")
NOTES = re.compile(r"""<aside\b[^>]*\bclass=["'][^"']*\bnotes\b[^"']*["'][^>]*>(.*?)</aside>\s*""", re.S)
PAGE_FOR = re.compile(r"<!--\s*for:\s*([\w\- ]+?)\s*-->")
FOR_ATTR = re.compile(r"""\s+data-for\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)""")
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
DEFAULT_VERSIONS = {
    "internal": {"name": {"zh": "对内", "en": "Internal"}, "audience": "internal", "notes": "internal"},
    "external": {"name": {"zh": "对外", "en": "External"}, "audience": "external", "notes": False},
    "presenter": {"name": {"zh": "讲者", "en": "Presenter"}, "audience": "external", "notes": "internal"},
}


def skeleton_file(name, final):
    text = (SKEL / name).read_text(encoding="utf-8").rstrip("\n")
    return DEV_BLOCK.sub("", text) if final else text


def load_versions(cfg):
    raw = cfg.get("versions") or DEFAULT_VERSIONS
    out = {}
    for vid, v in raw.items():
        if not re.fullmatch(r"[\w-]+", vid):
            sys.exit(f"deck.json 的 versions 里版本名不对：{vid}（只用字母、数字、横线，它会进文件名）")
        aud, notes = v.get("audience"), v.get("notes", False)
        if not (isinstance(aud, str) and re.fullmatch(r"[\w-]+", aud)):
            sys.exit(f"deck.json 的 versions.{vid}.audience 要写这一版给谁看，如 \"internal\"、\"external\"")
        if not (notes is False or (isinstance(notes, str) and re.fullmatch(r"[\w-]+", notes))):
            sys.exit(f"deck.json 的 versions.{vid}.notes 写 false（不带讲稿），或写讲稿按谁筛，如 \"internal\"")
        name = v.get("name") or vid
        out[vid] = {"name": name if isinstance(name, dict) else {"zh": name, "en": name}, "audience": aud, "notes": notes}
    return out


def output_name(cfg, vid):
    base = cfg.get("output") or ROOT.name + ".html"
    stem = base[:-5] if base.endswith(".html") else base
    return stem + ("" if vid == "external" else "-" + vid) + ".html"


Mark = namedtuple("Mark", "start end tag_end value tag")


class _Marks(HTMLParser):
    def __init__(self, text):
        super().__init__(convert_charrefs=True)
        self.text = text
        self.lines = [0] + [m.end() for m in re.finditer("\n", text)]
        self.stack, self.found, self.unclosed = [], [], []

    def here(self):
        line, col = self.getpos()
        return self.lines[line - 1] + col

    def open(self, tag, attrs):
        start = self.here()
        tag_end = start + len(self.get_starttag_text())
        return Mark(start, tag_end, tag_end, dict(attrs).get("data-for"), tag)

    def handle_starttag(self, tag, attrs):
        el = self.open(tag, attrs)
        if tag in VOID:
            self.single(el)
        else:
            self.stack.append(el)

    def handle_startendtag(self, tag, attrs):
        self.single(self.open(tag, attrs))

    def single(self, el):
        if el.value is not None:
            self.found.append(el)

    def handle_endtag(self, tag):
        if tag in VOID or not any(el.tag == tag for el in self.stack):
            return
        end = self.text.index(">", self.here()) + 1
        while True:
            el = self.stack.pop()
            if el.tag == tag:
                break
            if el.value is not None:
                self.unclosed.append(el.tag)
        if el.value is not None:
            self.found.append(el._replace(end=end))

    def close(self):
        super().close()
        self.unclosed += [el.tag for el in self.stack if el.value is not None]


def marks(text, where):
    p = _Marks(text)
    p.feed(text)
    p.close()
    if p.unclosed:
        sys.exit(f"{where}：标了 data-for 的 <{p.unclosed[0]}> 没写结束标签，不知道哪一段只给这个版本")
    for m in p.found:
        if not m.value.split():
            sys.exit(f"{where}：<{m.tag}> 的 data-for 是空的，写上给谁看，如 data-for=\"internal\"")
    return sorted(p.found)


def only_for(text, audience, where):
    out, pos = [], 0
    for start, end, tag_end, value, _ in marks(text, where):
        if start < pos:
            continue
        out.append(text[pos:start])
        if audience in value.split():
            out.append(FOR_ATTR.sub("", text[start:tag_end]))
            pos = tag_end
        else:
            pos = end
    return "".join(out) + text[pos:]


def audiences_in(text, where):
    return {a for m in marks(text, where) for a in m.value.split()}


def grid_css(cfg):
    """deck.json 的 grid（在浏览器里拖出血线时写进来的位置）变成样式，排在 theme.css 后面，所以它说了算。"""
    grid = cfg.get("grid") or {}
    bad = [k for k in grid if k not in GRID_KEYS]
    if bad:
        sys.exit(f"deck.json 的 grid 里有不认识的键：{'、'.join(bad)}（能用的：{'、'.join(GRID_KEYS)}）")
    return "\n:root{" + "".join(f"--{k}:{grid[k]}px;" for k in grid) + "}" if grid else ""


def git(*args):
    r = subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True)
    if r.returncode:
        sys.exit(f"git {' '.join(args)} 失败：{r.stderr.decode().strip()}")
    return r.stdout


def page_files(ref=None):
    """[(文件名, 内容)]，按文件名排序。给了 ref 就从稿子 git 的那个版本里读。"""
    if ref is None:
        return [(p.name, p.read_text(encoding="utf-8")) for p in sorted((ROOT / "pages").glob("*.html"))]
    names = [n for n in git("ls-tree", "-z", "--name-only", ref, "pages/").decode().split("\0") if n.endswith(".html")]
    return [(Path(n).name, git("show", f"{ref}:{n}").decode()) for n in sorted(names)]


def page_name(file_name):
    return re.sub(r"^\d+[-_]", "", Path(file_name).stem)


def lang_name(lang):
    return "中文" if lang.lower().startswith("zh") else "英文" if lang.lower().startswith("en") else lang


def parse(file_name, text, langs):
    name = page_name(file_name)
    head = text.split("<section", 1)[0]
    page_for = PAGE_FOR.search(head)
    if not page_for and re.search(r"<!--\s*for\b", head):
        sys.exit(f"{file_name}：整页的版本标记写成 <!-- for: internal -->（冒号后面是给谁看，几类人用空格隔开）")
    secs, notes = {}, {}
    for s in re.findall(r"<section\b.*?</section>", text, re.S):
        m = re.search(r'\blang="([^"]+)"', s[: s.index(">")])
        l = m.group(1) if m else langs[0]
        found = [n.strip() for n in NOTES.findall(s)]
        secs[l] = NOTES.sub("", s)
        if any(found):
            notes[l] = "\n".join(n for n in found if n)
    return name, "<!-- hidden -->" in head, page_for.group(1).split() if page_for else None, secs, notes


def dress(section, name, lang, langs, where, old=False, master="", extra=""):
    head, rest = section.split(">", 1)
    if not re.search(r"\blang=", head):
        head += f' lang="{lang}"'
    if old:
        head = re.sub(r'\sid="[^"]*"', "", head)
        head = re.sub(r'\bclass="', 'class="old ', head, count=1)
    elif not re.search(r"\bid=", head):
        head += f' id="{name if lang == langs[0] else name + "-" + lang}"'
    if master and not re.search(r'\bdata-master="none"', head):
        rest = f'\n<div class="master" data-ppt="master">{master}</div>' + rest
    return charts.render(head + extra + f' data-page="{name}">' + rest, where)


def load_master(langs):
    """master.html 里每种语言一个 <section>，里面是每页都要有的东西。返回 {语言: 里面的内容}，没有这个文件就是空的。"""
    path = ROOT / "master.html"
    if not path.exists():
        return {}
    _, _, _, secs, _ = parse("master.html", path.read_text(encoding="utf-8"), langs)
    out = {}
    for l in langs:
        if l not in secs:
            sys.exit(f'master.html 缺 lang="{l}" 的 <section>')
        out[l] = re.sub(r"<!--.*?-->", "", secs[l].split(">", 1)[1].rsplit("</section>", 1)[0], flags=re.S).strip()  # 注释掉的东西不进页面
    return out


def master_css(cfg):
    """deck.json 的 master（在母版视图里拖出来的位置和大小）变成样式，排在 theme.css 后面。和 master.js 的 rule() 写法一样。"""
    out = []
    for name, b in (cfg.get("master") or {}).items():
        if not re.fullmatch(r"[\w-]+", name):
            sys.exit(f"deck.json 的 master 里名字不对：{name}")
        height = f'{b["h"]}px' if "h" in b else "auto"
        out.append(f'.slide [data-m="{name}"]{{left:{b["x"]}px;top:{b["y"]}px;right:auto;bottom:auto;width:{b["w"]}px;height:{height}}}')
    return "\n" + "\n".join(out) if out else ""


def master_views(master):
    """母版视图用的页面（只进工作版）：母版的内容，加上标题和页脚的示意。"""
    return [f'<section class="slide master-view" data-lang="{l}">\n<div class="master" data-ppt="master">{inner}</div>\n'
            f'<h2 class="ttl">标题在这里</h2><p class="foot">页脚在这里</p>\n</section>' for l, inner in master.items()]


def is_hidden(text):
    return "<!-- hidden -->" in text.split("<section", 1)[0]


def blank_section(lang):
    return f'<section class="slide" lang="{lang}"></section>'


def read_page(file_name, text, langs):
    name, hidden, page_for, secs, notes = parse(file_name, text, langs)
    used, broken = set(page_for or []), ""
    for l in langs:
        if l not in secs:
            if not hidden:
                sys.exit(f'{file_name} 缺 lang="{l}" 的 <section>')
            broken = broken or f"这一页没有{lang_name(l)}"
            secs[l] = blank_section(l)
            continue
        if re.search(r"\bdata-for\s*=", secs[l].split(">", 1)[0]):
            sys.exit(f"{file_name}：整页只给某个版本时，不在 <section> 上写 data-for，在文件开头写一行 <!-- for: internal -->")
        used |= audiences_in(secs[l], file_name)
    notes = {l: n for l, n in notes.items() if l in langs}
    for n in notes.values():
        used |= audiences_in(n, file_name + " 的讲者备注")
    return {"name": name, "file": file_name, "for": page_for, "hidden": hidden, "broken": broken,
            "secs": {l: secs[l] for l in langs}, "notes": notes, "used": used}


def read_pages(langs):
    pages, warns, used = [], [], set()
    for file_name, text in page_files():
        try:
            p = read_page(file_name, text, langs)
        except SystemExit as e:
            if not is_hidden(text):
                raise
            head = PAGE_FOR.search(text.split("<section", 1)[0])
            p = {"name": page_name(file_name), "file": file_name, "for": head.group(1).split() if head else None, "hidden": True, "broken": str(e),
                 "secs": {l: blank_section(l) for l in langs}, "notes": {}, "used": set()}
        twin = next((k for k, q in enumerate(pages) if q["name"] == p["name"]), None)
        if twin is not None:
            if not (p["hidden"] or pages[twin]["hidden"]):
                sys.exit(f"页面名字重复：{p['name']}（文件名去掉开头的数字后要各不相同）")
            warns.append(f"第 {twin + 1} 页和第 {len(pages) + 1} 页都叫 {p['name']}（{pages[twin]['file']}、{file_name}）。"
                         "批注、改动记录、存档都靠名字认页，先改掉一个名字，页面上才能做页面操作")
        if not p["hidden"]:
            used |= p["used"]
        pages.append(p)
    if not pages:
        sys.exit("pages/ 里没有页面")
    return pages, warns, used


def select(pages, view):
    if view is None:
        return pages
    out = []
    for p in pages:
        if p["hidden"] or p["for"] and view["audience"] not in p["for"]:
            continue
        secs = {l: re.sub(r"<!--.*?-->", "", only_for(sec, view["audience"], p["file"]), flags=re.S) for l, sec in p["secs"].items()}
        notes = {}
        if view["notes"] is not False:
            notes = {l: only_for(n, view["notes"], p["file"] + " 的讲者备注").strip() for l, n in p["notes"].items()}
            notes = {l: n for l, n in notes.items() if re.sub(r"<[^>]+>|\s", "", n)}
        out.append(dict(p, secs=secs, notes=notes))
    return out


def work_marks(p):
    return ((f' data-page-for="{" ".join(p["for"])}"' if p["for"] else "") + (" data-hidden" if p["hidden"] else "")
            + (f' data-broken="{html_lib.escape(p["broken"])}"' if p["broken"] else ""))


def dress_pages(pages, langs, page_number, master, work):
    by_lang = {l: [] for l in langs}
    for k, p in enumerate(pages, 1):
        for l in langs:
            try:
                sec = dress(htmltree.stamp(p["secs"][l]) if work else p["secs"][l], p["name"], l, langs, p["file"],
                            master=master.get(l, ""), extra=work_marks(p) if work else "")
            except SystemExit as e:
                if not (work and p["hidden"]):
                    raise
                p.update(broken=p["broken"] or str(e), secs={x: blank_section(x) for x in langs})
                sec = dress(p["secs"][l], p["name"], l, langs, p["file"], master=master.get(l, ""), extra=work_marks(p))
            if page_number and not re.search(r'\bdata-master="none"', p["secs"][l].split(">", 1)[0]):
                sec = sec[: sec.rindex("</section>")] + f'<p class="pgno">{k}</p>\n</section>'
            by_lang[l].append(sec)
    return by_lang


def compare_versions(versions, pages, master, langs):
    def sha(x):
        return hashlib.sha1(json.dumps(x, ensure_ascii=False, sort_keys=True).encode()).hexdigest()

    out, seen_body, seen_all = [], {}, {}
    for vid, v in versions.items():
        sel = select(pages, v)
        if not sel:
            sys.exit(f"版本 {vid} 里一页都没有：所有页面都隐藏了，或标成了只给别的版本看")
        body = sha([[p["name"], p["secs"]] for p in sel] + [only_for(master.get(l, ""), v["audience"], "master.html") for l in langs])
        whole = sha([body, [[p["name"], p["notes"]] for p in sel if p["notes"]]])
        out.append({"id": vid, "name": v["name"], "audience": v["audience"], "notes": v["notes"], "count": len(sel),
                    "body": seen_body.setdefault(body, vid), "same": seen_all.setdefault(whole, vid)})
    return out


def old_pages(ref, langs, raw, master):
    """从稿子 git 的 ref 版本里取出和现在不一样的页面，按页面名字对上。返回 ([section…], 有旧版的页面名字)。"""
    out, names = [], []
    for file_name, text in page_files(ref):
        name, _, _, secs, _ = parse(file_name, text, langs)
        for l in langs:
            if l in secs and (name, l) in raw and secs[l].strip() != raw[(name, l)].strip():
                out.append(dress(secs[l], name, l, langs, f"{ref} 版的 {file_name}", old=True, master=master.get(l, "")))
                if name not in names:
                    names.append(name)
    return out, names


def subset_font(path, chars):
    st = path.stat()
    key = hashlib.sha1(json.dumps([str(path), st.st_mtime_ns, st.st_size, sorted(chars)]).encode()).hexdigest()
    cached = FONT_CACHE / key
    if cached.is_file():
        return cached.read_text(encoding="ascii")
    from fontTools import subset

    opts = subset.Options()
    opts.flavor, opts.layout_features, opts.name_IDs = "woff2", ["*"], ["*"]
    font = subset.load_font(str(path), opts)
    try:
        sub = subset.Subsetter(opts)
        sub.populate(unicodes=chars & set(font.getBestCmap()))
        sub.subset(font)
        buf = io.BytesIO()
        subset.save_font(font, buf, opts)
    finally:
        font.close()
    data = base64.b64encode(buf.getvalue()).decode()
    try:
        FONT_CACHE.mkdir(exist_ok=True)
        tmp = FONT_CACHE / (key + ".tmp")
        tmp.write_text(data, encoding="ascii")
        tmp.replace(cached)
        for old in sorted(FONT_CACHE.iterdir(), key=lambda p: p.stat().st_mtime)[:-FONT_CACHE_KEEP]:
            old.unlink()
    except OSError:
        pass
    return data


def font_faces(text, fonts):
    chars = {ord(c) for c in text} | set(range(0x20, 0x7F)) | set(range(0xA0, 0x100)) | {ord(c) for c in "‘’“”–…×→←"}
    out = []
    for f in fonts:
        data = subset_font(ROOT / f["file"], chars)
        out.append(f"@font-face{{font-family:'{f['family']}';src:url(data:font/woff2;base64,{data}) format('woff2');"
                   f"font-weight:{f.get('weight', '400')};font-style:{f.get('style', 'normal')};font-display:block}}")
    return "\n".join(out) + "\n"


def theme_colors():
    text = re.sub(r"/\*.*?\*/", "", (ROOT / "theme.css").read_text(encoding="utf-8"), flags=re.S)
    out = {}
    for block in re.findall(r":root\s*\{(.*?)\}", text, re.S):
        for name, value in re.findall(r"--([\w-]+)\s*:\s*([^;}]+)", block):
            if re.fullmatch(r"#[0-9a-fA-F]{3,8}|(?:rgb|hsl)a?\([^()]*\)", value.strip()):
                out[name] = value.strip()
    return out


def work_page(cfg, name):
    langs = cfg["langs"]
    pages, _, _ = read_pages(langs)
    k = next((k for k, p in enumerate(pages) if p["name"] == name), None)
    if k is None:
        return None
    by_lang = dress_pages(pages, langs, cfg.get("pageNumber", False), load_master(langs), True)
    return {"secs": {l: inline_assets(by_lang[l][k]) for l in langs}, "notes": pages[k]["notes"]}


def lint_page(file_name, text):
    out = []
    for m in re.finditer(r"<section\b.*?</section>", text, re.S):
        sec = htmltree.Section(m.group(0))
        if not sec.top:
            continue

        def say(node, msg):
            out.append((text.count("\n", 0, m.start() + node.start) + 1, msg))

        def short(node):
            s = htmltree.norm(node.text())
            return f"<{node.tag}>「{s[:16]}{'…' if len(s) > 16 else ''}」"

        def walk(node, inside_unit):
            for c in node.children:
                if isinstance(c, str) or c.is_notes() or c.tag in htmltree.OPAQUE:
                    continue
                unit = inside_unit or sec.index.get(id(c)) in sec.units
                loose = [x for x in c.children if isinstance(x, str) and htmltree.norm(x)]
                for x in loose:
                    bad = re.search(r"\b(undefined|NaN)\b", x)
                    if bad:
                        say(c, f"{short(c)} 里有 {bad.group(1)}，多半是生成页面时漏了数")
                if loose and not unit:
                    kids = [x for x in c.walk()]
                    odd = next((x.tag for x in kids if x.tag not in htmltree.INLINE and x.tag not in htmltree.BLOCKS
                                and x.tag not in ("li", "img", "td", "th", "tr", "dt", "dd") and x.tag not in htmltree.OPAQUE), None)
                    if c.tag not in VOID and c.close_start == c.end:
                        say(c, f"{short(c)} 没写结束标签，这一段在页面上改不了")
                    elif any(x.tag in htmltree.BLOCKS or x.tag in ("li", "td", "th", "tr", "dt", "dd") for x in kids):
                        say(c, f"{short(c)} 里字和别的块混在一起。散着的字各包进一个 p，不然在页面上改不了，转 PPT 也容易散")
                    elif odd:
                        say(c, f"{short(c)} 里的 <{odd}> 不是约定里的行内标签，这一段在页面上改不了")
                a = dict(c.attrs)
                if c.tag in ("td", "th") and any((a.get(k) or "1").strip() not in ("", "1") for k in ("colspan", "rowspan")):
                    say(c, f"{short(c)} 合并了格子，转成 PPT 以后不合并")
                if re.search(r"line-height\s*:\s*normal", a.get("style") or ""):
                    say(c, f"{short(c)} 的行高写成了 normal，要写数值（如 1.5），不然转 PPT 的行距算不准")
                walk(c, unit)

        walk(sec.top, False)
    return out


def inline_assets(text, ref=None):
    """把 src、href、url() 里的 assets/… 换成内嵌数据。同一个 src 只内嵌一次，
    之后再出现的只留 data-dup，打开网页时由一小段脚本把数据复制过去（双语稿两种语言用同一批图，不然文件大一倍）。
    现在的目录里没有、但对比用的旧版页面引用了的文件，从 git 的 ref 版本里取。"""
    seen = set()

    def repl(m):
        prefix, rel = m.group(1), m.group(2)
        path = ROOT / rel
        if prefix == 'src="' and rel in seen:
            return f'data-dup="{rel}" src="'
        if path.is_file():
            data = path.read_bytes()
        elif ref:
            data = git("show", f"{ref}:{rel}")
        else:
            sys.exit(f"找不到文件 {rel}")
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        uri = f"data:{mime};base64,{base64.b64encode(data).decode()}"
        if prefix == 'src="':
            seen.add(rel)
            return f'data-k="{rel}" src="{uri}'
        return prefix + uri

    text = re.sub(r"""((?:src="|href="|url\(['"]?))(assets/[^"')\s]+)""", repl, text)
    if 'data-dup="' in text:
        text = text.replace("<script>\n", "<script>\n(function(){var m={};document.querySelectorAll('[data-k]').forEach(function(e){m[e.dataset.k]=e.src});"
                            "document.querySelectorAll('[data-dup]').forEach(function(e){e.src=m[e.dataset.dup]})})();\n", 1)
    return text


def main(argv=None, kept_at=archive.KEPT_AT_BUILD):
    ap = argparse.ArgumentParser(description="把 pages/ 拼成一个断网可放的单文件。不加参数拼工作版 index.html")
    ap.add_argument("--version", help="拼发出去的某一种版本，如 external、presenter、internal，或 deck.json 的 versions 里自己加的")
    ap.add_argument("--final", action="store_true", help="同 --version external：对外版")
    ap.add_argument("--presenter", action="store_true", help="同 --version presenter：讲者版")
    a = ap.parse_args(sys.argv[1:] if argv is None else argv)
    vid = a.version or ("presenter" if a.presenter else "external" if a.final else None)
    cfg = json.loads((ROOT / "deck.json").read_text(encoding="utf-8"))
    name = output_name(cfg, vid) if vid else "index.html"
    out, info = assemble(cfg, vid)
    if not info["with_notes"] and re.search(r"<aside\b[^>]*\bnotes\b|deck-notes|id=\"nt\"", out):
        sys.exit(f"这一版不带讲稿，但拼出来的网页里还留着讲者备注的东西，没写 {name}。备注块要写成 <aside class=\"notes\">…</aside>，放在 <section> 里面")
    (ROOT / name).write_text(out, encoding="utf-8")
    report(name, out, cfg, info)
    if vid is None:
        try:
            if archive.keep_if_available(kept_at):
                print("存档：源文件和上一份不一样，留了一份")
        except (archive.ArchiveError, OSError) as e:
            print(f"注意，存档没留上：{e}")
    return info


def assemble(cfg, vid=None, inline=True, view=None, notes_ui=True):
    versions = load_versions(cfg)
    if vid is not None:
        if vid not in versions:
            sys.exit(f"这份稿子没有叫 {vid} 的版本。有的是：{'、'.join(versions)}")
        view = versions[vid]
    work = view is None
    final = not work
    langs = cfg["langs"]
    title = cfg["title"]
    titles = title if isinstance(title, dict) else {l: title for l in langs}
    all_pages, warns, used = read_pages(langs)
    hidden = [p["name"] for p in all_pages if p["hidden"]]
    master = load_master(langs)
    for l, inner in master.items():
        used |= audiences_in(inner, "master.html")
    listing = compare_versions(versions, all_pages, master, langs)
    if final:
        master = {l: only_for(inner, view["audience"], "master.html") for l, inner in master.items()}
    pages = select(all_pages, view)
    if not pages:
        sys.exit("这一版里一页都没有：所有页面都标成了只给别的版本看")
    by_lang = dress_pages(pages, langs, cfg.get("pageNumber", False), master, work)
    warns += [f"隐藏页 {p['file']}：{p['broken']}。拼装照常，取消隐藏前先改好" for p in pages if p["broken"]]
    shown = [p["name"] for p in pages]
    notes = {p["name"]: p["notes"] for p in pages if p["notes"]}
    archived = None if final else archive.comparing()
    ref = None if final else (archived["id"] if archived else cfg.get("compare") or None)
    raw = {(p["name"], l): sec for p in all_pages if not p["broken"] for l, sec in p["secs"].items()}
    old, old_names = old_pages(ref, langs, raw, master) if ref else ([], [])
    views = [] if final else master_views(master)
    with_notes = notes_ui and (work or view["notes"] is not False)

    favicon = f'<link rel="icon" href="{cfg["favicon"]}">\n' if cfg.get("favicon") else ""
    config = {"id": ROOT.name, "langs": langs, "titles": titles, "pages": shown, "compare": ref, "old": old_names}
    if archived:
        config["compareArchive"] = archived["ts"]
    if with_notes:
        config["notes"] = notes
    if work:
        config["files"] = [p["file"] for p in pages]
        config["versions"] = listing
        config["colors"] = theme_colors()
    config_json = json.dumps(config, ensure_ascii=False).replace("</", "<\\/")
    pages_html = "\n".join([s for l in langs for s in by_lang[l]] + old + views)
    if final and re.search(r"\bdata-for\s*=", pages_html + config_json):
        sys.exit("这一版拼出来的网页里还留着版本标记（data-for），没出文件。常见原因：标记写在了注释掉的内容里，或写在骨架认不出的地方")
    dev_style = ["review.css", "edit.css", "grid.css", "master.css", "versions.css", "shell.css"]
    dev_script = ["shell.js", "edit.js", "review.js", "grid.js", "master.js", "versions.js"]
    out = skeleton_file("shell.html", final)
    for key, value in [
        ("{{LANG}}", langs[0]),
        ("{{FAVICON}}", favicon),
        ("{{TITLE}}", html_lib.escape(titles[langs[0]])),
        ("{{STYLE}}", skeleton_file("deck.css", final)),
        ("{{REVIEW_STYLE}}", "" if final else "\n".join(skeleton_file(f, final) for f in dev_style) + audience_css(versions)),
        ("{{NOTES_STYLE}}", skeleton_file("notes.css", final) if with_notes else ""),
        ("{{THEME}}", (ROOT / "theme.css").read_text(encoding="utf-8").rstrip("\n") + grid_css(cfg) + master_css(cfg)),
        ("{{CONFIG}}", config_json),
        ("{{SCRIPT}}", skeleton_file("deck.js", final)),
        ("{{REVIEW_SCRIPT}}", "" if final else "\n".join(skeleton_file(f, final) for f in dev_script)),
        ("{{NOTES_SCRIPT}}", skeleton_file("notes.js", final) if with_notes else ""),
        ("{{PAGES}}", pages_html),
    ]:
        out = out.replace(key, value)
    fonts = font_faces(out, cfg["fonts"]) if cfg.get("fonts") else ""
    out = out.replace("{{FONTS}}", fonts)
    if inline:
        out = inline_assets(out, ref)
    return out, {"shown": shown, "hidden": hidden, "notes": notes, "with_notes": with_notes, "fonts": fonts,
                 "by_lang": by_lang, "ref": ref, "old_names": old_names, "warns": warns,
                 "vid": vid, "view": view, "versions": listing, "used": used,
                 "left_out": [p["name"] for p in all_pages if p["name"] not in shown and not p["hidden"]]}


def audience_css(versions):
    return "\n" + "\n".join(f'body[data-aud="{a}"] [data-for]:not([data-for~="{a}"]){{display:none !important}}'
                            for a in dict.fromkeys(v["audience"] for v in versions.values()))


def zh_name(v):
    return v["name"].get("zh") or v["id"]


def report(name, out, cfg, info):
    langs, shown, hidden, notes, with_notes = cfg["langs"], info["shown"], info["hidden"], info["notes"], info["with_notes"]
    by_lang, ref, old_names = info["by_lang"], info["ref"], info["old_names"]
    print(f"已拼好 {name}：{len(shown)} 页 × {len(langs)} 种语言，{len(out.encode()) // 1024} KB，骨架 {(SKEL / 'VERSION').read_text().strip()}")
    listing = info["versions"]
    if info["view"] is None:
        groups = {}
        for v in listing:
            groups.setdefault(v["same"], []).append(v)
        print("版本：" + "；".join("、".join(zh_name(v) for v in g) + f" {g[0]['count']} 页" + ("" if g[0]["notes"] else "，不带讲稿") for g in groups.values())
              + ("。名字写在一起的几种现在拼出来一模一样" if len(groups) < len(listing) else ""))
    else:
        this = next((v for v in listing if v["id"] == info["vid"]), None)
        print(f"版本：{zh_name(this) if this else '（转 pptx 用）'}" + ("，带讲稿" if info["view"]["notes"] else "，不带讲稿")
              + ("。别的版本才有的页没进来：" + "  ".join(info["left_out"]) if info["left_out"] else ""))
    known = {v["audience"] for v in listing} | {v["notes"] for v in listing if v["notes"]}
    for a in sorted(info["used"] - known):
        print(f"注意，稿子里标了 data-for=\"{a}\"（或 <!-- for: {a} -->），但没有哪个版本是给 {a} 看的，这些内容哪个版本都不出现")
    if with_notes:
        print(f"讲者备注：{len(notes)} 页有" + ("，没写的：" + "  ".join(n for n in shown if n not in notes) if len(notes) < len(shown) else ""))
        if notes:
            print(f"注意，{name} 里带着讲稿，按 N 就能看到，只给自己人。发给客户的用 --final 拼的对外版")
    print("页号：" + "  ".join(f"{k}={n}" + ("（隐藏）" if info["view"] is None and n in hidden else "") for k, n in enumerate(shown, 1)))
    for w in info["warns"]:
        print("注意，" + w)
    for file_name, text in page_files():
        for line, msg in lint_page(file_name, text):
            print(f"注意，{file_name} 第 {line} 行：{msg}")
    if re.search(r"line-height\s*:\s*normal", re.sub(r"/\*.*?\*/", "", (ROOT / "theme.css").read_text(encoding="utf-8"), flags=re.S)):
        print("注意，theme.css 里有行高写成了 normal，要写数值（如 1.5），不然转 PPT 的行距算不准")
    if hidden:
        print("隐藏：" + "  ".join(hidden))
    if ref:
        print(f"对比 {ref}：" + ("  ".join(old_names) if old_names else "没有哪一页和它不一样"))
    # 断网检查：除了 <a> 链接，成品里不该再有要联网才能加载的东西
    remote = re.findall(r"""<(?!a\b)[^>]*?\b(?:src|href)="(https?://[^"]+)"|url\(['"]?(https?://[^'")]+)|@import\s+['"](https?://[^'"]+)""", EMBEDDED_DATA.sub("", out))
    for url in sorted({u for group in remote for u in group if u}):
        print(f"注意，断网时加载不了：{url}")
    # 漏翻检查：英文页里不该还有中文。确实要留的（账号名之类）列在 deck.json 的 keepCJK 里
    for l in langs:
        if l.lower().startswith("en"):
            for k, sec in enumerate(by_lang[l], 1):
                body = re.sub(r"<[^>]+>", " ", sec)
                for keep in cfg.get("keepCJK", []):
                    body = body.replace(keep, "")
                left = CJK.findall(body)
                if left:
                    print(f"注意，英文第 {k} 页（{shown[k - 1]}）还有中文：{' '.join(left)}")
            if with_notes:
                for k, name in enumerate(shown, 1):
                    left = CJK.findall(re.sub(r"<[^>]+>", " ", notes.get(name, {}).get(l, "")))
                    if left:
                        print(f"注意，英文第 {k} 页（{name}）的讲者备注里有中文：{' '.join(left)}")


if __name__ == "__main__":
    main()
