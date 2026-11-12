"""把 pages/ 里一页一个的 HTML 拼成一个断网可放的单文件演示稿。

稿子目录的样子：
  deck.json     标题、语言、字体、标签图标
  theme.css     这份稿子自己的版式和配色
  pages/        一页一个文件，文件名开头的数字只管顺序（03-keydom.html 的页面名字是 keydom）
  assets/       图片和字体
  skeleton/     骨架（本文件所在目录），不手改

用法：
  python3 -I skeleton/build.py            拼工作版 index.html（带出血线和审稿栏）
  python3 -I skeleton/build.py --final    拼交付版（不带出血线、审稿栏、旧版对比），文件名取 deck.json 的 output

规则：
  - deck.json 的 langs 列了几种语言，每页文件里就要有几个 <section lang="…">；没列的语言不进成品。
  - 隐藏某页：页面文件第一行写 <!-- hidden -->。
  - 带 data-chart 的空容器是图表，拼的时候按里面的数字画出来（见 charts.py）。
  - 页面里引用 assets/ 下的文件，拼的时候全部内嵌。deck.json 里列的字体按稿子用到的字截取后内嵌（要 fonttools 和 brotli）。
  - deck.json 的 grid 是出血线的位置（在浏览器里拖出来的），排在 theme.css 后面，以它为准。
  - deck.json 的 compare 填了稿子 git 里的一个标签或提交，工作版就带上那一版的页面，放映时按 Tab 对比。
"""
import base64
import html as html_lib
import io
import json
import mimetypes
import re
import subprocess
import sys
from pathlib import Path

SKEL = Path(__file__).resolve().parent
sys.path.insert(0, str(SKEL))  # 用 -I 跑时脚本所在目录不在搜索路径里
sys.dont_write_bytecode = True  # 不在稿子的 skeleton/ 里留 __pycache__
import charts  # noqa: E402
ROOT = SKEL.parent
DEV_BLOCK = re.compile(r"/\*<dev>\*/.*?/\*</dev>\*/|<!--<dev>-->.*?<!--</dev>-->", re.S)
GRID_KEYS = ("bleed-x", "title-top", "title-bottom", "title2-bottom", "body-top", "body-bottom", "foot-top", "foot-bottom")
CJK = re.compile(r"[　-〿一-鿿＀-￯]+")


def skeleton_file(name, final):
    text = (SKEL / name).read_text(encoding="utf-8").rstrip("\n")
    return DEV_BLOCK.sub("", text) if final else text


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


def parse(file_name, text, langs):
    """一个页面文件 → (页面名字, 是否隐藏, {语言: <section>…</section>})。没写 lang 的 section 算第一种语言。"""
    name = re.sub(r"^\d+[-_]", "", Path(file_name).stem)
    secs = {}
    for s in re.findall(r"<section\b.*?</section>", text, re.S):
        m = re.search(r'\blang="([^"]+)"', s[: s.index(">")])
        secs[m.group(1) if m else langs[0]] = s
    return name, text.lstrip().startswith("<!-- hidden -->"), secs


def dress(section, name, lang, langs, where, old=False):
    """给 <section> 补上 lang、id、data-page，画好里面的图表。旧版页面加 class old、不带 id。"""
    head, rest = section.split(">", 1)
    if not re.search(r"\blang=", head):
        head += f' lang="{lang}"'
    if old:
        head = re.sub(r'\sid="[^"]*"', "", head)
        head = re.sub(r'\bclass="', 'class="old ', head, count=1)
    elif not re.search(r"\bid=", head):
        head += f' id="{name if lang == langs[0] else name + "-" + lang}"'
    return charts.render(head + f' data-page="{name}">' + rest, where)


def load_pages(langs, page_number):
    """返回 ({语言: [section…]}, 显示的页面名字, 隐藏的页面名字, {(页面名字, 语言): 没加工的 section})。"""
    by_lang = {l: [] for l in langs}
    shown, hidden, raw = [], [], {}
    for file_name, text in page_files():
        name, is_hidden, secs = parse(file_name, text, langs)
        if is_hidden:
            hidden.append(name)
            continue
        if name in shown:
            sys.exit(f"页面名字重复：{name}（文件名去掉开头的数字后要各不相同）")
        shown.append(name)
        for l in langs:
            if l not in secs:
                sys.exit(f'{file_name} 缺 lang="{l}" 的 <section>')
            raw[(name, l)] = secs[l]
            sec = dress(secs[l], name, l, langs, file_name)
            if page_number:
                sec = sec[: sec.rindex("</section>")] + f'<p class="pgno">{len(shown)}</p>\n</section>'
            by_lang[l].append(sec)
    if not shown:
        sys.exit("pages/ 里没有可显示的页面")
    return by_lang, shown, hidden, raw


def old_pages(ref, langs, raw):
    """从稿子 git 的 ref 版本里取出和现在不一样的页面，按页面名字对上。返回 ([section…], 有旧版的页面名字)。"""
    out, names = [], []
    for file_name, text in page_files(ref):
        name, _, secs = parse(file_name, text, langs)
        for l in langs:
            if l in secs and (name, l) in raw and secs[l].strip() != raw[(name, l)].strip():
                out.append(dress(secs[l], name, l, langs, f"{ref} 版的 {file_name}", old=True))
                if name not in names:
                    names.append(name)
    return out, names


def font_faces(text, fonts):
    """把稿子里出现的字（外加基本拉丁字符和常用标点）从每套字体里截出来，生成内嵌的 @font-face。"""
    from fontTools import subset

    chars = {ord(c) for c in text} | set(range(0x20, 0x7F)) | set(range(0xA0, 0x100)) | {ord(c) for c in "‘’“”–…×→←"}
    out = []
    for f in fonts:
        opts = subset.Options()
        opts.flavor, opts.layout_features, opts.name_IDs = "woff2", ["*"], ["*"]
        font = subset.load_font(str(ROOT / f["file"]), opts)
        sub = subset.Subsetter(opts)
        sub.populate(unicodes=chars & set(font.getBestCmap()))
        sub.subset(font)
        buf = io.BytesIO()
        subset.save_font(font, buf, opts)
        data = base64.b64encode(buf.getvalue()).decode()
        out.append(f"@font-face{{font-family:'{f['family']}';src:url(data:font/woff2;base64,{data}) format('woff2');"
                   f"font-weight:{f.get('weight', '400')};font-style:{f.get('style', 'normal')};font-display:block}}")
    return "\n".join(out) + "\n"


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


def main():
    final = "--final" in sys.argv[1:]
    cfg = json.loads((ROOT / "deck.json").read_text(encoding="utf-8"))
    langs = cfg["langs"]
    title = cfg["title"]
    titles = title if isinstance(title, dict) else {l: title for l in langs}
    by_lang, shown, hidden, raw = load_pages(langs, cfg.get("pageNumber", False))
    ref = None if final else (cfg.get("compare") or None)
    old, old_names = old_pages(ref, langs, raw) if ref else ([], [])

    favicon = f'<link rel="icon" href="{cfg["favicon"]}">\n' if cfg.get("favicon") else ""
    config = {"id": ROOT.name, "langs": langs, "titles": titles, "pages": shown, "compare": ref, "old": old_names}
    out = skeleton_file("shell.html", final)
    for key, value in [
        ("{{LANG}}", langs[0]),
        ("{{FAVICON}}", favicon),
        ("{{TITLE}}", html_lib.escape(titles[langs[0]])),
        ("{{STYLE}}", skeleton_file("deck.css", final)),
        ("{{REVIEW_STYLE}}", "" if final else skeleton_file("review.css", final) + "\n" + skeleton_file("grid.css", final)),
        ("{{THEME}}", (ROOT / "theme.css").read_text(encoding="utf-8").rstrip("\n") + grid_css(cfg)),
        ("{{CONFIG}}", json.dumps(config, ensure_ascii=False).replace("</", "<\\/")),
        ("{{SCRIPT}}", skeleton_file("deck.js", final)),
        ("{{REVIEW_SCRIPT}}", "" if final else skeleton_file("review.js", final) + "\n" + skeleton_file("grid.js", final)),
        ("{{PAGES}}", "\n".join([s for l in langs for s in by_lang[l]] + old)),
    ]:
        out = out.replace(key, value)
    out = out.replace("{{FONTS}}", font_faces(out, cfg["fonts"]) if cfg.get("fonts") else "")
    out = inline_assets(out, ref)

    name = (cfg.get("output") or ROOT.name + ".html") if final else "index.html"
    (ROOT / name).write_text(out, encoding="utf-8")
    print(f"已拼好 {name}：{len(shown)} 页 × {len(langs)} 种语言，{len(out.encode()) // 1024} KB，骨架 {(SKEL / 'VERSION').read_text().strip()}")
    print("页号：" + "  ".join(f"{k}={n}" for k, n in enumerate(shown, 1)))
    if hidden:
        print("隐藏：" + "  ".join(hidden))
    if ref:
        print(f"对比 {ref}：" + ("  ".join(old_names) if old_names else "没有哪一页和它不一样"))
    # 断网检查：除了 <a> 链接，成品里不该再有要联网才能加载的东西
    remote = re.findall(r"""<(?!a\b)[^>]*?\b(?:src|href)="(https?://[^"]+)"|url\(['"]?(https?://[^'")]+)|@import\s+['"](https?://[^'"]+)""", out)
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


if __name__ == "__main__":
    main()
