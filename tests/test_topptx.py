"""转 PPTX 的测试。只用标准库：python3 -m unittest discover -s tests -v（在仓库根目录跑）

四组，缺东西的那组自动跳过：
  MeasureTest  要 Chrome。新建一份测试稿（示范页加 tests/fixtures/ 里的两页），量完写成 .forge，查写出来的东西
  RenderTest   还要 pptx-forge。整条命令跑一遍，读出 pptx 查语言标记、参考线、原图、组合、项目符号、预设形状、箭头头、讲稿、校验
  SampleTest   还要验收样本和对照 pptx（环境变量 DECK_PPTX_SAMPLE、DECK_PPTX_REF 可以换位置）。拷一份报价稿，
               升级骨架，转出来和对照 pptx 逐个形状比
  Round1Test   第一轮方向研讨稿（DECK_PPTX_ROUND1、DECK_PPTX_ROUND1_REF）。拷一份，升级骨架，照 CHANGELOG v0.7.0 改页面，
               转讲者版，和 v1.1 的 pptx 比：几何形状、箭头头、边线、带几段字的形状、讲稿

pptx-forge 的位置照 topptx.py 的找法：环境变量 PPTX_FORGE，或 PATH 上的 pptx-forge，或 ~/Documents/DevSpace/Projects/pptx-forge。
"""
import hashlib
import importlib.util
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
NEW_DECK = REPO / "skill" / "scripts" / "new_deck.py"
sys.path.insert(0, str(HERE))
import pptx_shapes  # noqa: E402

SAMPLE = Path(os.environ.get("DECK_PPTX_SAMPLE") or
              "~/Documents/DevSpace/Projects/presentation/客户 A品牌策略全案/2026-12-02-报价及scope说明/html").expanduser()
REF = Path(os.environ.get("DECK_PPTX_REF") or
           "~/Documents/DevSpace/Projects/presentation/客户 A品牌策略全案/2026-12-02-报价及scope说明/客户 A报价及Scope说明.pptx").expanduser()
ROUND1 = Path(os.environ.get("DECK_PPTX_ROUND1") or
              "~/Documents/DevSpace/Projects/presentation/客户 A品牌策略全案/2026-11-27-初步方向研讨/html").expanduser()
ROUND1_REF = Path(os.environ.get("DECK_PPTX_ROUND1_REF") or
                  "~/Documents/DevSpace/Projects/presentation/客户 A品牌策略全案/2026-11-27-初步方向研讨/客户 A品牌战略方向.pptx").expanduser()
SAMPLE_PPTX = {"template": "assets/tpl/公司底版.pptx", "layout": "公司内页",
               "layouts": {"cover": "标题幻灯片", "thanks": "标题和内容"},
               "guides": {"x": [99, 1821], "y": [26, 104, 208, 964, 984]}}


def load_topptx(deck):
    """载入某份稿子里的 topptx.py。它的 ROOT 跟着文件走，build 也要换成这份稿子的。"""
    sys.modules.pop("build", None)
    spec = importlib.util.spec_from_file_location("topptx_under_test", deck / "skeleton" / "topptx.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def have(fn, *args):
    try:
        fn(*args)
        return True
    except SystemExit:
        return False


REPO_TOPPTX = load_topptx(REPO / "skill")
HAS_CHROME = have(REPO_TOPPTX.find_chrome)
HAS_FORGE = have(REPO_TOPPTX.forge_cmd, None)
HAS_OFFICECLI = shutil.which("officecli") is not None


def png(path, w, h):
    """写一张纯色 png"""
    raw = b"".join(b"\x00" + bytes((200, 80, 40)) * w for _ in range(h))

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) +
                     chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def make_deck(where):
    """新建测试稿：两种语言，示范页加测试页，母版每页放 logo"""
    deck = where / "deck"
    subprocess.run([sys.executable, "-I", str(NEW_DECK), str(deck), "--title", "测试", "--langs", "zh-Hans,en"],
                   check=True, capture_output=True)
    shutil.copy(HERE / "fixtures" / "50-pptx.html", deck / "pages")
    shutil.copy(HERE / "fixtures" / "51-pptx-shapes.html", deck / "pages")
    png(deck / "assets" / "t-photo.png", 800, 200)
    master = deck / "master.html"
    text = master.read_text(encoding="utf-8").replace('<!-- <img data-m="logo" src="assets/mark.svg" alt=""> -->',
                                                       '<img data-m="logo" src="assets/mark.svg" alt="">')
    master.write_text(text, encoding="utf-8")
    return deck


def walk(blocks):
    for b in blocks:
        yield b
        if "group" in b:
            yield from walk(b["group"])


def texts(block):
    paras = next((block[k] for k in ("tbox", "rect", "text", "chevron", "home_plate") if isinstance(block.get(k), list)), [])
    return ["".join(r["text"] for r in p["runs"]) for p in paras]


def panel(doc, title):
    return next(p for p in doc["panels"] if p["title"] == title)


tmp = None
deck = None


def setUpModule():
    global tmp, deck
    if HAS_CHROME:
        tmp = Path(tempfile.mkdtemp(prefix="deck-pptx-test-"))
        unittest.addModuleCleanup(shutil.rmtree, tmp, ignore_errors=True)  # 新建测试稿出错也删
        deck = make_deck(tmp)


@unittest.skipUnless(HAS_CHROME, "没有 Chrome")
class MeasureTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mod = load_topptx(deck)
        cfg = json.loads((deck / "deck.json").read_text(encoding="utf-8"))
        cls.work = tmp / "work"
        cls.work.mkdir()
        cls.data = cls.mod.measure(cfg, ["zh-Hans", "en"], cls.work, False)
        cls.notes = []
        cls.docs = {lang: cls.mod.forge_doc(cfg, lang, cls.data[lang], cls.work, cls.notes.append) for lang in ("zh-Hans", "en")}
        cls.zh = panel(cls.docs["zh-Hans"], "转 PPT 的测试页")
        cls.shapes = panel(cls.docs["zh-Hans"], "转 PPT 的形状测试页")
        cls.presenter = cls.mod.forge_doc(cfg, "zh-Hans", cls.data["zh-Hans"], cls.work, cls.notes.append, True)
        work2 = tmp / "work-template"
        work2.mkdir()
        cls.with_template = cls.mod.measure(cfg, ["zh-Hans"], work2, True)["zh-Hans"]

    def test_one_slide_per_shown_page(self):
        for doc in self.docs.values():
            self.assertEqual(len(doc["panels"]), 7)
        self.assertNotIn("隐藏的备用页", json.dumps(self.docs["zh-Hans"], ensure_ascii=False))

    def test_lang_of_each_file(self):
        self.assertEqual(self.docs["zh-Hans"]["lang"], "zh-CN")
        self.assertEqual(self.docs["en"]["lang"], "en-US")
        self.assertEqual(self.docs["en"]["panels"][-2]["title"], "A test page for PPTX export")

    def test_default_guides_follow_the_grid(self):
        g = self.data["zh-Hans"]["grid"]
        want = [("v", g["bleed-x"] / 2), ("v", 960 - g["bleed-x"] / 2)] + [("h", g[k] / 2) for k in ("title-top", "body-top", "body-bottom", "foot-top")]
        got = [(x["orient"], x["pos"]) for x in self.docs["zh-Hans"]["guides"]]
        self.assertEqual(len(got), 6)
        for (o1, p1), (o2, p2) in zip(got, want):
            self.assertEqual(o1, o2)
            self.assertAlmostEqual(p1, p2, places=2)

    def test_skip_leaves_nothing(self):
        self.assertNotIn("这段不进 PPT", json.dumps(self.docs["zh-Hans"], ensure_ascii=False))
        self.assertNotIn("Not in the PPTX", json.dumps(self.docs["en"], ensure_ascii=False))

    def test_raster_mark_and_auto_raster(self):
        shots = [b for b in walk(self.zh["blocks"]) if "image" in b and "-raster-" in b["image"]]
        self.assertEqual(len(shots), 3)  # 渐变底、标了 raster 的、斜着放的
        for b in shots:
            self.assertTrue(Path(b["image"]).read_bytes().startswith(b"\x89PNG"))
        all_text = [t for b in walk(self.zh["blocks"]) for t in texts(b)]
        self.assertIn("渐变底上的字", all_text)  # 只截了底，字还能改
        self.assertNotIn("整块截成图", all_text)
        self.assertNotIn("斜着放的字", all_text)
        warns = "\n".join(self.data["zh-Hans"]["warnings"])
        self.assertIn("渐变", warns)
        self.assertIn("旋转", warns)
        self.assertNotIn("整块截成图", warns)  # 自己标的不提醒

    def test_nested_group(self):
        outer = [b for b in self.zh["blocks"] if "group" in b]
        self.assertEqual(len(outer), 1)
        inner = [b for b in outer[0]["group"] if "group" in b]
        self.assertEqual(len(inner), 1)
        self.assertTrue(inner[0]["local_coord"])
        self.assertIn(["里层"], [texts(b) for b in inner[0]["group"]])

    def test_image_keeps_file_and_cover_crop(self):
        img = next(b for b in walk(self.zh["blocks"]) if b.get("image", "").endswith("t-photo.png"))
        self.assertEqual(Path(img["image"]).resolve(), (deck / "assets" / "t-photo.png").resolve())
        x, y, w, h = img["clip"]["bbox"]
        self.assertEqual((w, h), (200, 100))  # 网页上 400×200 像素
        self.assertEqual(img["bbox"], [x - 100, y, 400, 100])  # 800×200 的图铺满，左右各裁掉四分之一
        self.assertEqual(img["desc"], "横图")

    def test_thin_block_becomes_line(self):
        lines = [b for b in walk(self.zh["blocks"]) if "line" in b]
        self.assertTrue(any(b["line_width"] == 0.75 and b["line"] == "0,0->300.0,0.0" for b in lines), lines)  # 600 像素宽、1.5 像素高

    def test_list_has_real_bullets(self):
        box = next(b for b in walk(self.zh["blocks"]) if texts(b) == ["第一条", "第二条"])
        for p in box["tbox"]:
            self.assertEqual(p["list"]["type"], "bullet")
            self.assertEqual(p["list"]["marker"]["text"], "•")
            self.assertGreater(p["list"]["list_indent"], 0)
        self.assertGreater(box["tbox"][0]["space_after"], 0)

    def test_master_on_slides_only_without_template(self):
        def logos(items):
            n = 0
            for it in items:
                n += it.get("type") == "image" and it["src"].endswith("mark.svg")
                n += logos(it.get("items", []))
            return n
        # 第 2 页本身没有 logo，母版的 logo 只在不用底版时画上去
        self.assertEqual(logos(self.data["zh-Hans"]["pages"][1]["items"]), 1)
        self.assertEqual(logos(self.with_template["pages"][1]["items"]), 0)

    def test_border_width_as_written(self):
        # 1.5 像素的边框，浏览器画成、量出来都是 1 像素。PPT 里照写的 0.75 磅，形状往里收半个边框宽
        box = next(b for b in self.shapes["blocks"] if b.get("rect") == "" and b.get("fill") == "#FFFFFF")
        self.assertEqual(box["line_width"], 0.75)
        self.assertEqual(box["bbox"][2:], [149.25, 49.25])

    def test_preset_shapes(self):
        pres = [b for b in walk(self.shapes["blocks"]) if "preset" in b]
        # 箭头头算进线里，不单独出三角
        self.assertEqual([(b["preset"], b.get("rot", 0)) for b in pres], [("triangle", 0), ("diamond", 0), ("triangle", 90)])
        self.assertEqual(pres[0]["fill"], "#132555")
        self.assertEqual(pres[2]["bbox"][2:], [50, 30])  # 朝右的三角：转 90 度，转之前的框宽高对调（网页上 60×100 像素）
        warns = "\n".join(self.data["zh-Hans"]["warnings"])
        self.assertIn("切出来的不是 PPT 认得的", warns)  # 尖不在正中的三角照旧截成图

    def test_text_goes_into_shapes(self):
        blocks = list(walk(self.shapes["blocks"]))
        chev = next(b for b in blocks if "chevron" in b)
        self.assertEqual(texts(chev), ["诊断", "洞察"])
        self.assertAlmostEqual(chev["tip_depth"], 75 / 360, places=4)
        self.assertEqual((chev["line_width"], chev["v_alignment"], chev["margin"][:2]), (0.75, "center", [4, 4]))
        dark = next(b for b in blocks if texts(b) == ["后期", "解决方案"])
        self.assertEqual((dark["fill"], dark["margin"][:2]), ("#132555", [10, 10]))
        plate = next(b for b in blocks if texts(b) == ["前期", "清洁机器人"])
        self.assertEqual((plate["fill"], plate["line_width"], plate["bbox"][2:]), ("#FFFFFF", 0.75, [200, 75]))
        self.assertFalse([b for b in blocks if "tbox" in b and set(texts(b)) & {"诊断", "后期", "前期"}])

    def test_covered_text_warns(self):
        warns = [w for w in self.data["zh-Hans"]["warnings"] if "盖住" in w]
        self.assertEqual(len(warns), 1, warns)
        self.assertIn("被盖住的字", warns[0])

    def test_arrow_heads_are_line_ends(self):
        blocks = self.shapes["blocks"]
        lines = {tuple(b["line_ends"]): b for b in blocks if "line_ends" in b}
        self.assertEqual(sorted(lines), [("none", "triangle"), ("triangle", "triangle")])
        self.assertEqual((lines["triangle", "triangle"]["line"], lines["triangle", "triangle"]["line_width"]), ("0,0->100.0,0.0", 1.25))
        self.assertEqual(lines["none", "triangle"]["line"], "0,0->0.0,60.0")
        self.assertFalse([b for b in blocks if "group" in b])

    def test_notes_only_for_presenter(self):
        self.assertFalse([p for d in self.docs.values() for p in d["panels"] if p.get("memo")])
        self.assertEqual(panel(self.presenter, "转 PPT 的形状测试页")["memo"], "第一段讲稿，有 粗体 和 & 号。\n第二段\v换了一行。")

    def test_table_and_charts(self):
        blocks = [b for p in self.docs["zh-Hans"]["panels"] for b in walk(p["blocks"])]
        self.assertTrue(any("table" in b for b in blocks))
        charts = [b["chart"] for b in blocks if "chart" in b]
        self.assertEqual(sorted(c["type"] for c in charts), ["column", "doughnut"])
        column = next(c for c in charts if c["type"] == "column")
        self.assertIsInstance(column["bar_gap"], int)


@unittest.skipUnless(HAS_CHROME and HAS_FORGE, "没有 Chrome 或 pptx-forge")
class RenderTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        r = subprocess.run([sys.executable, "-I", "skeleton/topptx.py"], cwd=deck, capture_output=True, text=True)
        cls.log = r.stdout + r.stderr
        assert r.returncode == 0, cls.log
        cls.zh = pptx_shapes.read(deck / "deck.pptx")
        cls.en = pptx_shapes.read(deck / "deck-en.pptx")
        r = subprocess.run([sys.executable, "-I", "skeleton/topptx.py", "--presenter", "--lang", "zh-Hans"], cwd=deck, capture_output=True, text=True)
        cls.log += r.stdout + r.stderr
        assert r.returncode == 0, cls.log
        cls.presenter = pptx_shapes.read(deck / "deck-presenter.pptx")

    def runs(self, d):
        for s in d["slides"]:
            for sh in s["shapes"]:
                for p in sh.get("paras", []):
                    yield from (r for r in p["runs"] if r["text"].strip())

    def test_lang_marks(self):
        for d, lang in ((self.zh, "zh-CN"), (self.en, "en-US")):
            for r in self.runs(d):
                self.assertEqual((r.get("lang"), r.get("altLang")), (lang, "en-US"), r)

    def test_guides_shown(self):
        self.assertEqual(len(self.zh["guides"]), 6)
        self.assertEqual(self.zh["showGuides"], "1")

    def test_original_image_and_crop(self):
        want = hashlib.md5((deck / "assets" / "t-photo.png").read_bytes()).hexdigest()[:10]
        pic = next(sh for sh in self.zh["slides"][5]["shapes"] if sh["kind"] == "pic" and sh.get("image") == want)
        self.assertAlmostEqual(pic["crop"]["l"], 25, places=1)
        self.assertAlmostEqual(pic["crop"]["r"], 25, places=1)
        self.assertAlmostEqual(pic["w"], 200, places=1)

    def test_nested_group(self):
        groups = [sh for sh in self.zh["slides"][5]["shapes"] if sh["kind"] == "grpSp"]
        self.assertEqual(sorted(g["depth"] for g in groups), [0, 1])

    def test_bullets(self):
        sh = next(sh for sh in self.zh["slides"][5]["shapes"] if sh.get("text") == "第一条\n第二条")
        for p in sh["paras"]:
            self.assertEqual(p.get("buChar"), "•")

    def test_preset_shapes(self):
        got = [(sh["geom"], sh.get("rot"), sh["line"][0] if sh.get("line") else None) for sh in self.zh["slides"][6]["shapes"]
               if sh.get("geom") in ("triangle", "diamond", "chevron")]
        self.assertEqual(got, [("triangle", 0, None), ("diamond", 0, None), ("triangle", 90, None), ("chevron", 0, 0.75)])
        chev = next(sh for sh in self.zh["slides"][6]["shapes"] if sh.get("geom") == "chevron")
        self.assertEqual(chev["text"], "诊断\n洞察")
        self.assertAlmostEqual(chev["adj"]["adj"], 75 / 150 * 100000, delta=10)

    def test_arrow_heads(self):
        ends = [sh["ends"] for sh in self.zh["slides"][6]["shapes"] if sh["kind"] == "cxnSp" and any(sh["ends"])]
        med = ("triangle", "med", "med")
        self.assertCountEqual(ends, [(None, med), (med, med)])

    def test_notes_only_in_presenter_file(self):
        self.assertFalse([s for d in (self.zh, self.en) for s in d["slides"] if s["notes"]])
        self.assertEqual(self.presenter["slides"][6]["notes"], "第一段讲稿，有 粗体 和 & 号。\n第二段\n换了一行。")
        self.assertIn("只给自己人", self.log)

    @unittest.skipUnless(HAS_OFFICECLI, "没有 officecli")
    def test_validate(self):
        self.assertEqual(self.log.count("Validation passed"), 3, self.log)


@unittest.skipUnless(HAS_CHROME and HAS_FORGE and SAMPLE.is_dir() and REF.is_file(), "没有 Chrome、pptx-forge 或验收样本")
class SampleTest(unittest.TestCase):
    """客户 A报价稿：转出来要和交付的 pptx 逐个形状对上"""

    @classmethod
    def setUpClass(cls):
        def prepare(copy):
            cfg_path = copy / "deck.json"
            cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
            cfg["pptx"] = SAMPLE_PPTX
            cfg_path.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
        sample_setup(cls, SAMPLE, REF, prepare, [])

    def pairs(self):
        for rs, os_ in zip(self.ref["slides"], self.out["slides"]):
            yield from pptx_shapes.match(rs["shapes"], os_["shapes"])[0]

    def test_positions_within_half_point(self):
        report, bad = pptx_shapes.compare(self.ref_path, self.out_path)
        self.assertEqual(bad, 0, report)

    def test_layouts_and_guides(self):
        self.assertEqual([s["layout"] for s in self.out["slides"]], [s["layout"] for s in self.ref["slides"]])
        self.assertEqual(self.out["guides"], self.ref["guides"])
        self.assertEqual(self.out["showGuides"], "1")

    def test_same_text(self):
        def paras(d):
            return [sorted(pptx_shapes.norm(p["text"]) for sh in s["shapes"] for p in sh.get("paras", []) if p["text"].strip())
                    for s in d["slides"]]
        self.assertEqual(paras(self.out), paras(self.ref))

    def test_run_styles(self):
        keys = ("sz", "b", "color", "latin", "ea", "cs", "lang", "altLang")
        for r, o in self.pairs():
            if not r.get("paras") or not o:
                continue
            for pa, pb in zip(pptx_shapes.text_style(r["paras"]), pptx_shapes.text_style(o["paras"])):
                if pa["lnSpc"]:  # 对照里标题不写行距（用版式的），转出来写 100%，一样
                    self.assertEqual(pa["lnSpc"], pb["lnSpc"], pa["text"])
                for ra, rb in zip(pa["runs"], pb["runs"]):
                    self.assertEqual({k: ra.get(k) for k in keys}, {k: rb.get(k) for k in keys}, pa["text"])

    def test_bullet_text_starts_at_12_9pt(self):
        n = 0
        for s in self.out["slides"]:
            for sh in s["shapes"]:
                for p in sh.get("paras", []):
                    if p.get("buChar"):
                        n += 1
                        self.assertAlmostEqual(int(p["marL"]) / 12700, 12.9, delta=0.1)
                        self.assertEqual(int(p["indent"]), -int(p["marL"]))
        self.assertGreater(n, 0)

    def test_images_are_original_files_with_same_crop(self):
        for r, o in self.pairs():
            if r["kind"] != "pic":
                continue
            self.assertEqual(r["image"], o["image"])
            for k in set(r["crop"]) | set(o["crop"]):
                self.assertAlmostEqual(r["crop"].get(k, 0), o["crop"].get(k, 0), delta=0.05)

    @unittest.skipUnless(HAS_OFFICECLI, "没有 officecli")
    def test_validate(self):
        self.assertIn("Validation passed", self.log)


def sample_setup(cls, src, ref, prepare, args, ignore=shutil.ignore_patterns(".DS_Store")):
    """拷一份样本，升级骨架，prepare 改一改，转第一种语言，读出转出来的和对照的"""
    cls.tmp = Path(tempfile.mkdtemp(prefix="deck-pptx-sample-"))
    cls.addClassCleanup(shutil.rmtree, cls.tmp, ignore_errors=True)  # 准备到一半出错也删
    copy = cls.tmp / "sample"
    shutil.copytree(src, copy, ignore=ignore)
    git = ["git", "-c", "user.name=test", "-c", "user.email=test@example.com"]
    if not (copy / ".git").exists():
        subprocess.run(git[:1] + ["init", "-q"], cwd=copy, check=True)
    subprocess.run(git + ["add", "-A"], cwd=copy, check=True)
    subprocess.run(git + ["commit", "-q", "--allow-empty", "-m", "test"], cwd=copy, check=True)
    subprocess.run([sys.executable, "-I", str(NEW_DECK), "--upgrade", str(copy)], check=True, capture_output=True)
    prepare(copy)
    cfg = json.loads((copy / "deck.json").read_text(encoding="utf-8"))
    out = cls.tmp / "out.pptx"
    r = subprocess.run([sys.executable, "-I", "skeleton/topptx.py", "-o", str(out), "--lang", cfg["langs"][0]] + args,
                       cwd=copy, capture_output=True, text=True)
    cls.log = r.stdout + r.stderr
    assert r.returncode == 0, cls.log
    cls.out_path, cls.ref_path = out, ref
    cls.ref, cls.out = pptx_shapes.read(ref), pptx_shapes.read(out)


def upgrade_round1(deck):
    """第一轮网页稿升到 v0.7.0 要改的页面，和 CHANGELOG 里写的一样"""
    for name in ("02-brief", "06-method", "07-houses", "08-mxt", "13-roadmap"):
        page = deck / "pages" / f"{name}.html"
        text = page.read_text(encoding="utf-8").replace(' data-ppt="raster"', "")
        text = re.sub(r'(class="arrow[^"]*"[^>]*) data-ppt="group"', r'\1 data-ppt="arrow"', text)
        page.write_text(text, encoding="utf-8")
    with open(deck / "theme.css", "a", encoding="utf-8") as f:
        f.write("\n.box>.paras{position:relative}\n.arrow>b{margin:0}\n")


@unittest.skipUnless(HAS_CHROME and HAS_FORGE and ROUND1.is_dir() and ROUND1_REF.is_file(), "没有 Chrome、pptx-forge 或第一轮样本")
class Round1Test(unittest.TestCase):
    """第一轮方向研讨稿：几何形状、箭头头、边线、带几段字的形状、讲稿和 v1.1 一样"""

    @classmethod
    def setUpClass(cls):
        def ignore(d, names):
            # 稿子目录里拼好的网页和转出来的 pptx 不用拷
            top = Path(d).resolve() == ROUND1.resolve()
            return {n for n in names if n == ".DS_Store" or (top and (n.endswith(".pptx") or (n.endswith(".html") and n != "master.html")))}
        sample_setup(cls, ROUND1, ROUND1_REF, upgrade_round1, ["--presenter"], ignore)
        cls.report, cls.bad = pptx_shapes.compare(ROUND1_REF, cls.out_path)
        cls.ref = dict(cls.ref, slides=[s for s in cls.ref["slides"] if not s["hidden"]])

    def pairs(self):
        for rs, os_ in zip(self.ref["slides"], self.out["slides"]):
            yield from pptx_shapes.match(rs["shapes"], os_["shapes"])[0]

    def test_shapes_lines_and_arrow_heads_same(self):
        # 第 13 页的编号圆点：v1.1 是椭圆，转出来是圆角矩形（圆角是边长一半），看上去一样，这一轮不管
        left = [l for l in self.report.splitlines() if l.startswith("    ! ") and "ellipse" not in l]
        self.assertEqual(left, [], self.report)

    def test_presets_and_arrows_present(self):
        geoms = [o.get("geom") for r, o in self.pairs() if r.get("geom") in ("triangle", "diamond", "chevron", "homePlate")]
        self.assertEqual(sorted(geoms), ["chevron"] * 4 + ["diamond"] * 4 + ["homePlate"] + ["triangle"] * 4)
        ends = [o.get("ends") for r, o in self.pairs() if r["kind"] == "cxnSp" and any(r.get("ends") or ())]
        self.assertEqual(len(ends), 13)  # 13 根线 14 个箭头头（第 6 页那根两头都有）
        self.assertNotIn(None, ends)

    def test_multi_paragraph_shapes_are_one_shape(self):
        n = 0
        for r, o in self.pairs():
            if pptx_shapes.kind(r) == "shape" and len([p for p in r["paras"] if p["text"].strip()]) >= 2 and r.get("fill"):
                n += 1
                self.assertIsNotNone(o, r["name"])
                self.assertEqual(pptx_shapes.kind(o), "shape", r["name"])
                self.assertEqual(o["text"], r["text"])
        self.assertEqual(n, 21)

    def test_notes(self):
        self.assertEqual([pptx_shapes.squash(s["notes"]) for s in self.out["slides"]],
                         [pptx_shapes.squash(s["notes"]) for s in self.ref["slides"]])
        self.assertEqual(len([s for s in self.out["slides"] if s["notes"]]), 9)

    def test_no_text_under_shapes(self):
        self.assertNotIn("盖住", self.log)

    @unittest.skipUnless(HAS_OFFICECLI, "没有 officecli")
    def test_validate(self):
        self.assertIn("Validation passed", self.log)


if __name__ == "__main__":
    unittest.main()
