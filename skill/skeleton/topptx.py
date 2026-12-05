"""把拼好的网页稿转成可编辑的 pptx，一种语言一个文件。

做法：拼一份交付版（图片不内嵌），用本机的 Chrome（无界面）打开，measure.js 一页一页量出每个元素的位置、字和样式，
写成 .forge（JSON，位置用磅），交给 pptx-forge 出 pptx，最后用 officecli 校验。1 像素 = 0.5 磅。

用法（在稿子目录里跑）：
  python3 -I skeleton/topptx.py                 每种语言出一个 pptx，放在稿子目录
  python3 -I skeleton/topptx.py --lang en       只出一种语言
  python3 -I skeleton/topptx.py -o 某处/x.pptx   换输出位置（只出一种语言时）
  python3 -I skeleton/topptx.py --keep          留下中间文件（.forge 和截的图），打印在哪
  python3 -I skeleton/topptx.py --presenter     讲者版：讲稿放进每页的备注，文件名加 -presenter。只给自己人，发客户用不加它转的
  python3 -I skeleton/topptx.py --version internal  转某一种版本（deck.json 的 versions 里的，或默认的 internal、external、presenter）。
                                                不加就是 external：对外版。一种版本一个文件，别的版本的内容不进这个文件

要的东西：
  - Google Chrome（或 Chromium、Edge）。不在默认位置时用环境变量 CHROME 指过去。
  - pptx-forge：--forge 指它的目录，或环境变量 PPTX_FORGE，或装在 PATH 上；都没有就找 ~/Documents/DevSpace/Projects/pptx-forge。
  - 有 officecli 就顺手校验一遍。

deck.json 的 pptx（都可以不写）：
  template   底版 .pptx 的路径（相对稿子目录）。从它起稿，用它的母版、版式和主题。写了底版，master.html 里的东西不画到页上，由版式管
  layout     页面默认用的版式名字（写了 template 才有用）
  layouts    {页面名字: 版式名字}，个别页用别的版式
  guides     {"x": [竖线的位置], "y": [横线的位置]}，单位像素。不写就按出血线：左右两条、标题带上沿、内容区上下沿、页脚带上沿
"""
import argparse
import base64
import html as htmllib
import json
import math
import os
import re
import select
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
from pathlib import Path

SKEL = Path(__file__).resolve().parent
sys.path.insert(0, str(SKEL))  # 用 -I 跑时脚本所在目录不在搜索路径里
sys.dont_write_bytecode = True
import build  # noqa: E402

ROOT = SKEL.parent
PT = 0.5  # 1 像素 = 0.5 磅：1920 像素宽的页面是 960 磅（13.333 英寸）
FONT = "lt+ea+cs:"  # 字体写在拉丁、东亚、复杂文种三处
LANG = {"zh-Hans": "zh-CN", "zh": "zh-CN", "zh-Hant": "zh-TW", "en": "en-US", "ja": "ja-JP", "ko": "ko-KR",
        "fr": "fr-FR", "de": "de-DE", "es": "es-ES"}
CHROMES = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "~/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
]
FORGE_DIR = Path("~/Documents/DevSpace/Projects/pptx-forge").expanduser()


# ---------- 浏览器：Chrome 的调试协议，走管道，不开端口 ----------

class Chrome:
    def __init__(self, exe, profile):
        r1, w1 = os.pipe()  # 我们写命令，Chrome 从 3 号读
        r2, w2 = os.pipe()  # Chrome 往 4 号写回复，我们读

        def pipes():
            a, b = os.dup(r1), os.dup(w2)
            os.dup2(a, 3)
            os.dup2(b, 4)

        self.proc = subprocess.Popen(
            [exe, "--headless", "--remote-debugging-pipe", f"--user-data-dir={profile}", "--no-first-run",
             "--no-default-browser-check", "--disable-extensions", "--hide-scrollbars", "--mute-audio",
             "--force-color-profile=srgb", "--disable-background-networking", "about:blank"],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            close_fds=False, preexec_fn=pipes)
        os.close(r1)
        os.close(w2)
        self.w, self.r, self.buf, self.n, self.events = w1, r2, b"", 0, []

    def call(self, method, params=None, session=None, timeout=120):
        self.n += 1
        msg = {"id": self.n, "method": method, "params": params or {}}
        if session:
            msg["sessionId"] = session
        os.write(self.w, json.dumps(msg).encode() + b"\0")
        while True:
            m = self.read(timeout)
            if m.get("id") == self.n:
                if "error" in m:
                    raise RuntimeError(f"Chrome 报错（{method}）：{m['error'].get('message')}")
                return m.get("result", {})
            self.events.append(m)

    def read(self, timeout):
        while b"\0" not in self.buf:
            ready, _, _ = select.select([self.r], [], [], timeout)
            if not ready:
                raise RuntimeError("Chrome 没有回应")
            chunk = os.read(self.r, 1 << 20)
            if not chunk:
                raise RuntimeError("Chrome 意外退出了")
            self.buf += chunk
        msg, _, self.buf = self.buf.partition(b"\0")
        return json.loads(msg)

    def wait(self, method, session, timeout=120):
        for i, m in enumerate(self.events):
            if m.get("method") == method and m.get("sessionId") == session:
                del self.events[i]
                return m
        while True:
            m = self.read(timeout)
            if m.get("method") == method and m.get("sessionId") == session:
                return m
            self.events.append(m)

    def close(self):
        try:
            self.call("Browser.close", timeout=10)
        except (RuntimeError, OSError):
            pass
        try:
            self.proc.wait(10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        for fd in (self.w, self.r):
            try:
                os.close(fd)
            except OSError:
                pass


def find_chrome():
    for p in [os.environ.get("CHROME")] + CHROMES + [shutil.which(n) for n in ("google-chrome", "chromium", "chromium-browser", "microsoft-edge")]:
        if p and Path(p).expanduser().is_file():
            return str(Path(p).expanduser())
    sys.exit("找不到 Chrome。装 Google Chrome，或用环境变量 CHROME 指向浏览器程序")


# ---------- 量页面 ----------

def measure(cfg, langs, work, template, audience="external", notes="internal"):
    """拼一份给 audience 看的版本（图片不内嵌，网页里不放讲稿），在 Chrome 里量每种语言的每一页。截好要变成图片的元素。
    notes 是讲稿按谁筛，False 是不要讲稿。返回 {语言: 量出来的}。"""
    html, info = build.assemble(cfg, view={"audience": audience, "notes": notes}, inline=False, notes_ui=False)
    base = ROOT.as_uri() + "/"
    html = html.replace("<head>", f'<head><base href="{base}">', 1)
    page = work / "measure.html"
    page.write_text(html, encoding="utf-8")
    script = (SKEL / "measure.js").read_text(encoding="utf-8")
    chrome = Chrome(find_chrome(), work / "chrome")
    out = {}
    try:
        target = chrome.call("Target.createTarget", {"url": "about:blank"})["targetId"]
        s = chrome.call("Target.attachToTarget", {"targetId": target, "flatten": True})["sessionId"]
        chrome.call("Emulation.setDeviceMetricsOverride", {"width": 1920, "height": 1080, "deviceScaleFactor": 1, "mobile": False}, s)
        chrome.call("Page.enable", {}, s)
        for lang in langs:
            # 每种语言整页重新打开（只换 # 后面的不会重新加载），量的时候改过的页面不带到下一种语言
            chrome.call("Page.navigate", {"url": page.as_uri() + "?" + urllib.parse.quote(lang)}, s)
            chrome.wait("Page.loadEventFired", s)
            evaluate(chrome, s, script)
            data = evaluate(chrome, s, f"window.__deckMeasure({json.dumps({'lang': lang, 'template': template})})")
            data["grid"] = evaluate(chrome, s, "(function(){var c=getComputedStyle(document.documentElement),o={};"
                                    "['bleed-x','title-top','body-top','body-bottom','foot-top'].forEach(function(k){o[k]=parseFloat(c.getPropertyValue('--'+k))});return o})()")
            shots = {}
            if data["rasters"]:
                chrome.call("Emulation.setDefaultBackgroundColorOverride", {"color": {"r": 0, "g": 0, "b": 0, "a": 0}}, s)
                for r in data["rasters"]:
                    evaluate(chrome, s, f"window.__deckIsolate({r['page']}, {r['id']}, {json.dumps(r['mode'])})")
                    b = r["box"]
                    shot = chrome.call("Page.captureScreenshot", {"format": "png", "clip": {
                        "x": b["x"], "y": b["y"], "width": b["w"], "height": b["h"], "scale": 2}}, s)
                    f = work / f"{lang}-raster-{r['id']}.png"
                    f.write_bytes(base64.b64decode(shot["data"]))
                    shots[r["id"]] = str(f)
                chrome.call("Emulation.setDefaultBackgroundColorOverride", {}, s)
            data["shots"] = shots
            data["notes"] = {name: n[lang] for name, n in info["notes"].items() if n.get(lang)}  # 讲稿：量的那份网页里没有，从页面文件里拿
            out[lang] = data
    finally:
        chrome.close()
    return out


def evaluate(chrome, s, expr):
    r = chrome.call("Runtime.evaluate", {"expression": expr, "awaitPromise": True, "returnByValue": True}, s)
    if "exceptionDetails" in r:
        d = r["exceptionDetails"]
        raise RuntimeError(f"量页面的脚本出错：{d.get('exception', {}).get('description') or d.get('text')}")
    return r.get("result", {}).get("value")


# ---------- 写 .forge ----------

def pt(v):
    return round(v * PT, 3)


def paint(c, keep_alpha=True):
    """{'hex','a'} → '#RRGGBB'，带透明度时 '#AARRGGBB'（pptx-forge 的写法，透明度在前）"""
    if not c:
        return None
    if keep_alpha and c["a"] < 0.9999:
        return "#%02X%s" % (round(c["a"] * 255), c["hex"])
    return "#" + c["hex"]


def st(run):
    parts = []
    if run.get("font"):
        parts.append(FONT + run["font"])
    parts.append(f"{pt(run['size']):g}pt")
    if run.get("color"):
        parts.append(paint(run["color"]))
    parts.append("bold" if run.get("bold") else "-bold")
    if run.get("italic"):
        parts.append("italic")
    if run.get("underline"):
        parts.append("underline")
    if run.get("strike"):
        parts.append("strike")
    return ", ".join(parts)


class Writer:
    def __init__(self, work, lang, warn):
        self.work, self.lang, self.warn, self.n = work, lang, warn, 0

    def image_path(self, src):
        """图片地址 → 本机文件。网页里的 data: 图存成文件。"""
        u = urllib.parse.urlparse(src)
        if u.scheme == "file":
            return urllib.parse.unquote(u.path)
        if u.scheme == "data":
            head, _, data = src.partition(",")
            ext = {"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/svg+xml": ".svg", "image/webp": ".webp"}.get(
                head[5:].split(";")[0], ".png")
            self.n += 1
            f = self.work / f"{self.lang}-inline-{self.n}{ext}"
            f.write_bytes(base64.b64decode(data) if ";base64" in head else urllib.parse.unquote(data).encode())
            return str(f)
        self.warn(f"图片不在本机：{src}，没放进 pptx")
        return None

    def para(self, p):
        runs = []
        for r in p["runs"]:
            run = {"text": "\u000b" if r.get("br") else r["text"], "st": st(r)}
            if r.get("spacing"):
                run["char_spacing"] = pt(r["spacing"])
            if r.get("href"):
                run["href"] = r["href"]
            if r.get("baseline") and not r.get("br"):
                self.warn(f"「{r['text']}」是上标或下标，pptx 里先按普通字放")
            runs.append(run)
        # PPT 的行距倍数乘的是这一行里最大的字「一行的高」（字体的上下沿），网页的行高除以它就是倍数
        spacing = 1.0 if p.get("single") else round(p["lh"] / (p["ratio"] * p["size"]), 3)
        out = {"runs": runs, "alignment": p["align"], "line_spacing": spacing, "space_after": pt(p.get("after", 0))}
        b = p.get("bullet")
        if b and b.get("ordered"):
            out["list"] = {"type": "number", "level": p.get("level", 0), "list_indent": pt(-b["indent"])}
        elif b:
            first = next((r for r in p["runs"] if not r.get("br")), {})
            marker = []
            if b.get("font") and b["font"] != first.get("font"):
                marker.append(FONT + b["font"])
            if b.get("color"):
                marker.append(paint(b["color"]))
            if b.get("size") and abs(b["size"] - first.get("size", b["size"])) > 0.01:
                marker.append(f"{pt(b['size']):g}pt")
            out["list"] = {"type": "bullet", "level": p.get("level", 0), "list_indent": pt(-b["indent"]),
                           "marker": {"text": b["char"], "st": ", ".join(marker)}}
            if p.get("level") and abs(b["marL"] - (-b["indent"]) * (p["level"] + 1)) > 1:
                self.warn("多层列表的缩进和网页不完全一样")
        return out

    def bbox(self, b, o):
        return [pt(b["x"] - o[0]), pt(b["y"] - o[1]), pt(b["w"]), pt(b["h"])]

    def extent(self, it):
        """一个东西在页面上占的框（像素）。"""
        t = it["type"]
        if t == "line":
            x, y = min(it["x1"], it["x2"]), min(it["y1"], it["y2"])
            return x, y, max(it["x1"], it["x2"]) - x, max(it["y1"], it["y2"]) - y
        if t == "group":
            boxes = [self.extent(c) for c in it["items"]]
            x, y = min(b[0] for b in boxes), min(b[1] for b in boxes)
            return x, y, max(b[0] + b[2] for b in boxes) - x, max(b[1] + b[3] for b in boxes) - y
        b = it.get("win") or it["box"]
        return b["x"], b["y"], b["w"], b["h"]

    def blocks(self, items, o=(0, 0), shots=None, in_group=False, hoisted=None):
        out = []
        for it in items:
            t = it["type"]
            if t in ("table", "chart") and in_group:
                # pptx 的组合里放不了原生表格和图表：挪到组合外面，叠放顺序在组合后面
                self.warn(("表格" if t == "table" else "图表") + "在 data-ppt=\"group\" 里面，pptx 里放不进组合，放在组合外面")
                hoisted.append(it)
                continue
            b = getattr(self, "b_" + t)(it, o, shots, hoisted)
            if b:
                out.append(b)
        return out

    def b_group(self, it, o, shots, hoisted):
        x, y, w, h = self.extent(it)
        lifted = []
        kids = self.blocks(it["items"], (x, y), shots, True, lifted)
        hoisted.extend(lifted)
        return {"group": kids, "local_coord": True, "bbox": [pt(x - o[0]), pt(y - o[1]), pt(w), pt(h)]}

    def b_rect(self, it, o, shots, hoisted):
        text = [self.para(p) for p in it["text"]["paras"]] if it.get("text") else ""
        g = it.get("geom")
        if not g:
            out = {"rect": text}
        elif g["preset"] in ("chevron", "home_plate"):
            out = {g["preset"]: text, "tip_depth": round(g["depth"], 5)}
        else:
            out = {"preset": g["preset"], "text": text}
        if g and g["rot"]:
            out["rot"] = g["rot"]
        if g and g["flip"]:
            out["flip"] = "h"
        out["bbox"] = self.bbox(it["box"], o)
        f, s = it.get("fill"), it.get("stroke")
        if f and f["a"] < 0.9999 and (not s or s["color"]["a"] == f["a"]):
            # 透明度用 opacity 写，pptx 里是准确的百分数（#AARRGGBB 只有 256 级）
            out["opacity"] = f["a"]
            f = dict(f, a=1)
            s = s and dict(s, color=dict(s["color"], a=1))
        out["fill"] = paint(f) or "none"
        if s:
            out["stroke"], out["line_width"] = paint(s["color"]), pt(s["w"])
            if s.get("dash"):
                out["dash"] = s["dash"]
        rad = it.get("radius")
        if rad:
            out["corner_radius"] = pt(max(rad))
            corners = [c for c, v in zip(("lt", "rt", "rb", "lb"), rad) if v > 0]
            if len(corners) < 4:
                out["rcorners"] = corners
            if len({round(v, 1) for v in rad if v > 0}) > 1:
                self.warn("四个角的圆角不一样大，pptx 里取最大的那个")
        sh = it.get("shadow")
        if sh:
            out["shadow"] = {"blur": pt(sh["blur"]), "dist": pt(math.hypot(sh["x"], sh["y"])),
                             "angle": round(math.degrees(math.atan2(sh["y"], sh["x"])) % 360, 1), "color": paint(sh["color"])}
        tx = it.get("text")
        if tx:
            ins = tx["inset"]
            out.update({"margin": [pt(ins["l"]), pt(ins["r"]), pt(ins["t"]), pt(ins["b"])], "v_alignment": tx["anchor"],
                        "word_wrap": tx["wrap"]})
        return out

    def b_text(self, it, o, shots, hoisted):
        return {"tbox": [self.para(p) for p in it["paras"]], "bbox": self.bbox(it["box"], o), "margin": [0, 0, 0, 0],
                "v_alignment": "top", "word_wrap": it["wrap"], "autofit": "shape"}

    def b_line(self, it, o, shots, hoisted):
        out = {"line": f"0,0->{pt(it['x2'] - it['x1'])},{pt(it['y2'] - it['y1'])}",
               "bbox": [pt(it["x1"] - o[0]), pt(it["y1"] - o[1]), 0, 0], "line_width": pt(it["w"])}
        c = it["color"]
        out["stroke"] = "#" + c["hex"]
        if c["a"] < 0.9999:
            out["opacity"] = c["a"]
        if it.get("dash"):
            out["dash"] = it["dash"]
        if it.get("ends"):
            out["line_ends"] = [e or "none" for e in it["ends"]]  # 起点、终点的箭头头
        return out

    def b_image(self, it, o, shots, hoisted):
        path = self.image_path(it["src"])
        if not path:
            return None
        out = {"image": path, "bbox": self.bbox(it["box"], o)}
        win = it.get("win")
        clip = {}
        if win and any(abs(win[k] - it["box"][k]) > 0.01 for k in "xywh"):
            clip["bbox"] = self.bbox(win, o)
        if it.get("radius"):
            clip.update({"rect": True, "corner_radius": pt(max(it["radius"])), "bbox": self.bbox(win or it["box"], o)})
        if clip:
            out["clip"] = clip
        if it.get("alt"):
            out["desc"] = it["alt"]
        if it.get("opacity", 1) < 0.9999:
            out["opacity"] = round(it["opacity"], 4)
        return out

    def b_raster(self, it, o, shots, hoisted):
        f = shots.get(it["id"])
        if not f:
            return None
        out = {"image": f, "bbox": self.bbox(it["box"], o)}
        if it.get("alt"):
            out["desc"] = it["alt"]
        return out

    def b_table(self, it, o, shots, hoisted):
        rows = []
        for cells in it["rows"]:
            tr = []
            for c in cells:
                cell = {"text": [self.para(c["para"])], "margin": [pt(v) for v in c["pad"]], "v_alignment": c["valign"]}
                if c.get("fill"):
                    cell["fill"] = paint(c["fill"])
                sides = dict(zip(("top", "right", "bottom", "left"), c["borders"]))
                widest = max((b for b in sides.values() if b), key=lambda b: b["w"], default=None)
                for side, b in sides.items():
                    cell["bw_" + side] = pt(b["w"]) if b else 0
                if widest:
                    cell["stroke"] = paint(widest["color"])
                tr.append(cell)
            rows.append({"tr": tr})
        return {"table": rows, "bbox": self.bbox(it["box"], o), "col_widths": [pt(w) for w in it["colW"]],
                "row_heights": [pt(h) for h in it["rowH"]]}

    def b_chart(self, it, o, shots, hoisted):
        spec = it["spec"]
        kind = spec["type"]
        cats, series = spec["categories"], spec["series"]
        pre, suf = spec.get("prefix", ""), spec.get("suffix", "")
        fmt = (f'"{pre}"' if pre else "") + "General" + (f'"{suf}"' if suf else "")
        high = spec.get("highlight") or []
        font = f"{FONT}{it['font']}, " if it.get("font") else ""
        value_st = f"{font}{pt(it['valueSize']):g}pt, bold, #{it['color']}"
        label_st = f"{font}{pt(it['labelSize']):g}pt, #{it['color']}"
        colors = ["#" + (c or "888888") for c in it["colors"]]
        mute = "#" + (it.get("mute") or "C9CED6")
        out_series = []
        for k, s in enumerate(series):
            one = {"value": s["name"], "fill": colors[k % 6]}
            if spec.get("labels", True):
                one["labels"] = {"format": fmt, "st": value_st}
                if kind == "column":
                    one["labels"]["position"] = "outside"
            if kind in ("pie", "doughnut"):
                one["points"] = [{"index": i, "fill": mute if high and c not in high else colors[i % 6]} for i, c in enumerate(cats)]
            elif high and kind != "line":
                one["points"] = [{"index": i, "fill": mute} for i, c in enumerate(cats) if c not in high]
            out_series.append(one)
        chart = {
            "type": kind, "series": out_series,
            "legend": {"show": kind in ("pie", "doughnut") or len(series) > 1, "position": "right" if kind in ("pie", "doughnut") else "bottom",
                       "st": label_st},
            "data": {"table": [{"tr": [""] + [s["name"] for s in series]}] + [{"tr": [c] + [s["values"][i] for s in series]} for i, c in enumerate(cats)],
                     "col_types": ["text"] + ["number"] * len(series), "col_formats": [""] + [fmt] * len(series)},
        }
        if it.get("gap") is not None:
            chart["bar_gap"] = it["gap"]
        if kind not in ("pie", "doughnut"):
            chart["axes"] = {"x": {"show": True, "stroke": "#" + (it.get("axis") or "1A1A1A"), "labels": {"st": label_st}}, "y": {"show": False}}
        return {"chart": chart, "chart_engine": "mso", "bbox": self.bbox(it["box"], o)}

    def panel(self, page, shots, layout, template, memo):
        hoisted = []
        blocks = self.blocks(page["items"], (0, 0), shots, False, hoisted)
        blocks += self.blocks(hoisted, (0, 0), shots, False, None)
        out = {"title": page["title"], "blocks": blocks}
        if memo:
            out["memo"] = memo
        if layout:
            out["layout"] = layout
        if not template and page.get("bg") and page["bg"]["hex"] != "FFFFFF":
            out["bg_color"] = paint(page["bg"])
        return out


def note_text(html):
    """讲稿的网页写法 → 备注栏的字：p、li 这些块一块一段，<br> 是段内换行，标签去掉"""
    s = re.sub(r"<br\s*/?>", "\x01", html, flags=re.I)
    s = re.sub(r"</(p|li|h[1-6]|div|blockquote)\s*>", "\x00", s, flags=re.I)
    s = htmllib.unescape(re.sub(r"<[^>]+>", "", s))
    s = re.sub(r"\s+", " ", s)
    paras = [" \x01 ".join(x.strip() for x in p.split("\x01")).strip() for p in s.split("\x00")]
    return "\n".join(re.sub(r" ?\x01 ?", "\v", p) for p in paras if p.strip("\x01 "))


def forge_doc(cfg, lang, data, work, warn, presenter=False):
    px = cfg.get("pptx") or {}
    template = px.get("template")
    doc = {"schema_version": "forge.v1", "unit": "pt", "width": 960, "height": 540, "margin": [0, 0, 0, 0],
           "title": (cfg["title"].get(lang) if isinstance(cfg["title"], dict) else cfg["title"]) or "",
           "lang": LANG.get(lang, lang)}
    if template:
        path = (ROOT / template).resolve()
        if not path.is_file():
            sys.exit(f"deck.json 的 pptx.template 指的文件不存在：{template}")
        doc["template"] = str(path)
    g = px.get("guides")
    if g is None:
        grid = data["grid"]
        g = {"x": [grid["bleed-x"], 1920 - grid["bleed-x"]], "y": [grid["title-top"], grid["body-top"], grid["body-bottom"], grid["foot-top"]]}
    doc["guides"] = [{"orient": "v", "pos": pt(v)} for v in g.get("x", [])] + [{"orient": "h", "pos": pt(v)} for v in g.get("y", [])]
    w = Writer(work, lang, warn)
    layouts = px.get("layouts") or {}
    names = [p["name"] for p in data["pages"]]
    for name in layouts:
        if name not in names:
            warn(f"deck.json 的 pptx.layouts 里的页面「{name}」不在稿子里")
    notes = data.get("notes", {}) if presenter else {}
    doc["panels"] = [w.panel(p, data["shots"], (layouts.get(p["name"]) or px.get("layout")) if template else None, template,
                             note_text(notes[p["name"]]) if p["name"] in notes else None) for p in data["pages"]]
    return doc


# ---------- pptx-forge 和校验 ----------

def forge_cmd(arg):
    for c in [arg, os.environ.get("PPTX_FORGE"), shutil.which("pptx-forge"), str(FORGE_DIR)]:
        if not c:
            continue
        p = Path(c).expanduser()
        if p.is_dir() and (p / "pyproject.toml").is_file():
            if not shutil.which("uv"):
                sys.exit("跑 pptx-forge 要 uv，本机没有")
            return ["uv", "run", "--quiet", "--project", str(p), "pptx-forge"]
        if p.is_file():
            return [str(p)]
    sys.exit("找不到 pptx-forge。用 --forge 指它的目录，或设环境变量 PPTX_FORGE")


def render(cmd, forge_file, out):
    r = subprocess.run(cmd + [str(forge_file), "-o", str(out), "--json"], capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"pptx-forge 出错：\n{r.stderr or r.stdout}")
    try:
        return json.loads(r.stdout)
    except json.JSONDecodeError:
        return {"warnings": [], "raw": r.stdout}


def validate(out):
    if not shutil.which("officecli"):
        return "没装 officecli，没校验"
    r = subprocess.run(["officecli", "validate", str(out)], capture_output=True, text=True)
    return (r.stdout + r.stderr).strip()


def main():
    ap = argparse.ArgumentParser(description="把稿子转成可编辑的 pptx，一种语言一个文件")
    ap.add_argument("--lang", help="只出这一种语言")
    ap.add_argument("-o", "--out", type=Path, help="输出文件（只出一种语言时）")
    ap.add_argument("--forge", help="pptx-forge 的目录或程序")
    ap.add_argument("--keep", action="store_true", help="留下中间文件（.forge 和截的图）")
    ap.add_argument("--presenter", action="store_true", help="讲者版：每页的讲稿放进 PPT 的备注，文件名加 -presenter。只给自己人")
    ap.add_argument("--version", help="转哪一种版本，不加就是 external。--presenter 同 --version presenter")
    a = ap.parse_args()
    cfg = json.loads((ROOT / "deck.json").read_text(encoding="utf-8"))
    versions = build.load_versions(cfg)
    vid = a.version or ("presenter" if a.presenter else "external")
    if vid not in versions:
        sys.exit(f"这份稿子没有叫 {vid} 的版本。有的是：{'、'.join(versions)}")
    view = versions[vid]
    with_notes = view["notes"] is not False
    langs = [a.lang] if a.lang else cfg["langs"]
    if a.lang and a.lang not in cfg["langs"]:
        sys.exit(f"deck.json 的 langs 里没有 {a.lang}")
    if a.out and len(langs) > 1:
        sys.exit("-o 只能和 --lang 一起用：一种语言一个文件")
    cmd = forge_cmd(a.forge)
    template = bool((cfg.get("pptx") or {}).get("template"))
    work = Path(tempfile.mkdtemp(prefix="deck-pptx-"))
    try:
        # 不带讲稿的版本也把讲稿读出来，只用来提示「这份稿子有讲稿，没放进这个文件」
        measured = measure(cfg, langs, work, template, view["audience"], view["notes"] or "internal")
        base = cfg.get("output") or ROOT.name
        base = base[:-5] if base.endswith(".html") else base
        for lang in langs:
            notes = []
            doc = forge_doc(cfg, lang, measured[lang], work, notes.append, with_notes)
            forge_file = work / f"{lang}.forge"
            forge_file.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
            out = a.out or ROOT / (base + ("" if lang == cfg["langs"][0] else "-" + lang) + ("" if vid == "external" else "-" + vid) + ".pptx")
            res = render(cmd, forge_file, out)
            print(f"已转好 {out}：{len(doc['panels'])} 页（{lang}）")
            print(f"版本：{view['name'].get('zh') or vid}")
            if with_notes:
                print(f"讲稿：{sum(1 for p in doc['panels'] if p.get('memo'))} 页放进了备注。注意，这个文件带着讲稿，只给自己人；发客户用不加 --presenter 转的那份")
            elif measured[lang]["notes"]:
                print("讲稿没放进这份（发客户用的）。要带讲稿的加 --presenter，出 …-presenter.pptx，只给自己人")
            for m in measured[lang]["warnings"] + notes:
                print("注意，" + m)
            for m in res.get("warnings", []):
                print("pptx-forge：" + m)
            print("校验：" + validate(out))
        if a.keep:
            print(f"中间文件在 {work}")
    finally:
        if not a.keep:
            shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
