"""分版本的测试：一份稿子按 deck.json 的 versions 拼出几种版本，别的版本的内容不进发出去的文件。

跑法（在仓库根目录）：python3 -m unittest discover -s tests -p "test_versions.py"
不用 Chrome。每个测试用 new_deck.py 新建一份稿子，改几页，再调这份稿子自己的 skeleton/build.py。
"""
import contextlib
import importlib.util
import io
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
NEW_DECK = REPO / "skill" / "scripts" / "new_deck.py"


def load_build(deck):
    """载入某份稿子里的 build.py。它的 ROOT 跟着文件走。"""
    sys.modules.pop("build", None)
    sys.modules.pop("charts", None)
    spec = importlib.util.spec_from_file_location("build_under_test", deck / "skeleton" / "build.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def edit(path, old, new):
    text = path.read_text(encoding="utf-8")
    assert old in text, old
    path.write_text(text.replace(old, new, 1), encoding="utf-8")


class DeckCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="deck-versions-test-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.deck = self.tmp / "稿子"
        subprocess.run([sys.executable, "-I", str(NEW_DECK), str(self.deck), "--title", "测试", "--langs", "zh-Hans,en"],
                       check=True, capture_output=True)
        self.build = load_build(self.deck)

    def cfg(self, **more):
        cfg = json.loads((self.deck / "deck.json").read_text(encoding="utf-8"))
        cfg.update(more)
        return cfg

    def mark(self):
        """给示范页加上各种版本标记：整页、一块、同一位置两版、几个字、讲稿里的一段、注释。"""
        pages = self.deck / "pages"
        table = pages / "03-table.html"
        table.write_text("<!-- for: internal -->\n" + table.read_text(encoding="utf-8"), encoding="utf-8")
        text = pages / "02-text.html"
        edit(text, "<p>要在固定位置断行", '<p data-for="internal">成本价 30 万</p>\n    <p data-for="external">报价 50 万</p>\n'
             "    <!-- 内部备忘 -->\n    <p>要在固定位置断行")
        edit(text, "冒充项目符号</li>", '冒充项目符号<span data-for="internal">（内部口径）</span></li>')
        edit(text, "<p>讲者备注写在这里", '<p data-for="internal">底价是 40 万</p>\n    <p>讲者备注写在这里')


class NoMarks(DeckCase):
    def test_internal_and_presenter_are_the_same(self):
        _, info = self.build.assemble(self.cfg())
        same = {v["id"]: v["same"] for v in info["versions"]}
        body = {v["id"]: v["body"] for v in info["versions"]}
        self.assertEqual(same, {"internal": "internal", "external": "external", "presenter": "internal"})
        self.assertEqual(set(body.values()), {"internal"})  # 页面内容三种都一样，只差讲稿

    def test_final_is_external_without_notes(self):
        out, info = self.build.assemble(self.cfg(), "external")
        self.assertFalse(info["with_notes"])
        self.assertNotIn("讲者备注写在这里", out)
        self.assertNotIn('"versions"', out)
        self.assertNotIn('id="verb"', out)

    def test_work_build_has_the_switcher(self):
        out, _ = self.build.assemble(self.cfg())
        self.assertIn('"versions"', out)
        self.assertIn("deck-version:", out)
        self.assertIn('body[data-aud="external"] [data-for]:not([data-for~="external"])', out)


class WithMarks(DeckCase):
    def setUp(self):
        super().setUp()
        self.mark()

    def test_external_has_nothing_internal(self):
        out, info = self.build.assemble(self.cfg(pageNumber=True), "external")
        for secret in ("成本价 30 万", "内部口径", "底价是 40 万", "内部备忘", "讲者备注写在这里", "data-for", "只画横线"):
            self.assertNotIn(secret, out)
        self.assertIn("报价 50 万", out)
        self.assertEqual(info["shown"], ["cover", "text", "chart", "group"])
        self.assertEqual(info["left_out"], ["table"])
        self.assertIn('"pages": ["cover", "text", "chart", "group"]', out)
        self.assertIn('<p class="pgno">4</p>', out)   # 页码按这一版重排，表格页不占号
        self.assertNotIn('<p class="pgno">5</p>', out)

    def test_presenter_is_external_pages_with_all_notes(self):
        out, info = self.build.assemble(self.cfg(), "presenter")
        self.assertIn("报价 50 万", out)
        self.assertNotIn("成本价 30 万", out)
        self.assertIn("底价是 40 万", out)
        self.assertIn("讲者备注写在这里", out)
        self.assertNotIn("data-for", out)
        self.assertEqual(info["shown"], ["cover", "text", "chart", "group"])

    def test_internal_has_internal_wording_only(self):
        out, info = self.build.assemble(self.cfg(), "internal")
        self.assertIn("成本价 30 万", out)
        self.assertIn("内部口径", out)
        self.assertNotIn("报价 50 万", out)
        self.assertNotIn("data-for", out)
        self.assertEqual(len(info["shown"]), 5)

    def test_work_build_keeps_everything_and_the_marks(self):
        out, info = self.build.assemble(self.cfg())
        for word in ("成本价 30 万", "报价 50 万", "内部口径", "底价是 40 万"):
            self.assertIn(word, out)
        self.assertRegex(out, r'<section[^>]*data-for="internal"[^>]*data-page="table"')
        self.assertEqual({v["id"]: v["same"] for v in info["versions"]}, {"internal": "internal", "external": "external", "presenter": "presenter"})
        self.assertEqual({v["id"]: v["count"] for v in info["versions"]}, {"internal": 5, "external": 4, "presenter": 4})

    def test_custom_version_filters_notes_for_the_client(self):
        versions = dict(self.build.DEFAULT_VERSIONS, handout={"name": "客户讲者", "audience": "external", "notes": "external"})
        out, info = self.build.assemble(self.cfg(versions=versions), "handout")
        self.assertIn("讲者备注写在这里", out)
        self.assertNotIn("底价是 40 万", out)
        self.assertEqual(self.build.output_name(self.cfg(output="a.html"), "handout"), "a-handout.html")
        self.assertEqual(self.build.output_name(self.cfg(output="a.html"), "external"), "a.html")

    def test_unknown_audience_is_reported(self):
        edit(self.deck / "pages" / "02-text.html", '<p data-for="external">报价 50 万</p>', '<p data-for="partner">给合作方</p>')
        cfg = self.cfg()
        out, info = self.build.assemble(cfg)
        said = io.StringIO()
        with contextlib.redirect_stdout(said):
            self.build.report("index.html", out, cfg, info)
        self.assertIn('data-for="partner"', said.getvalue())

    def test_command_line(self):
        def run(*args):
            return subprocess.run([sys.executable, "-I", "skeleton/build.py", *args], cwd=self.deck, capture_output=True, text=True)

        for args, name in ((["--final"], "稿子.html"), (["--presenter"], "稿子-presenter.html"), (["--version", "internal"], "稿子-internal.html")):
            r = run(*args)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertTrue((self.deck / name).is_file(), name)
        self.assertNotIn("成本价 30 万", (self.deck / "稿子.html").read_text(encoding="utf-8"))
        r = run("--version", "nope")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("没有叫 nope 的版本", r.stderr)


class BadMarks(DeckCase):
    def fails(self, vid=None, **cfg):
        with self.assertRaises(SystemExit) as e:
            self.build.assemble(self.cfg(**cfg), vid)
        return str(e.exception)

    def test_unclosed_marked_element(self):
        edit(self.deck / "pages" / "02-text.html", "<li>列表用 ul 和 li 写，转出来是带项目符号的段落</li>", '<li data-for="internal">没写结束标签')
        self.assertIn("没写结束标签", self.fails())

    def test_empty_mark(self):
        edit(self.deck / "pages" / "02-text.html", "<p>要在固定位置断行", '<p data-for="">要在固定位置断行')
        self.assertIn("data-for 是空的", self.fails())

    def test_mark_on_section(self):
        edit(self.deck / "pages" / "02-text.html", '<section class="slide" lang="zh-Hans">', '<section class="slide" lang="zh-Hans" data-for="internal">')
        self.assertIn("<!-- for: internal -->", self.fails())

    def test_misspelt_page_mark(self):
        table = self.deck / "pages" / "03-table.html"
        table.write_text("<!-- for internal -->\n" + table.read_text(encoding="utf-8"), encoding="utf-8")
        self.assertIn("<!-- for: internal -->", self.fails())

    def test_version_with_no_pages(self):
        for f in (self.deck / "pages").glob("*.html"):
            f.write_text("<!-- for: internal -->\n" + f.read_text(encoding="utf-8"), encoding="utf-8")
        self.assertIn("一页都没有", self.fails())

    def test_bad_versions_in_deck_json(self):
        self.assertIn("audience", self.fails(versions={"a": {"notes": False}}))
        self.assertIn("版本名不对", self.fails(versions={"对 外": {"audience": "external"}}))


class OnlyFor(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.build = load_build(REPO / "skill")

    def only(self, html, who):
        return self.build.only_for(html, who, "测试")

    def test_nested_marks(self):
        html = '<div data-for="internal"><p data-for="external">甲</p><p>乙</p></div><p>丙</p>'
        self.assertEqual(self.only(html, "external"), "<p>丙</p>")
        self.assertEqual(self.only(html, "internal"), "<div><p>乙</p></div><p>丙</p>")

    def test_several_audiences_in_one_mark(self):
        html = "<p data-for='internal partner'>甲</p>"
        self.assertEqual(self.only(html, "partner"), "<p>甲</p>")
        self.assertEqual(self.only(html, "external"), "")

    def test_elements_without_end_tags(self):
        html = '<p>甲<img data-for="internal" src="a.png"><br>乙</p><svg><polygon data-for="external" points="0,0 1,1"/><path d="M0 0"/></svg>'
        self.assertEqual(self.only(html, "external"), '<p>甲<br>乙</p><svg><polygon points="0,0 1,1"/><path d="M0 0"/></svg>')
        self.assertEqual(self.only(html, "internal"), '<p>甲<img src="a.png"><br>乙</p><svg><path d="M0 0"/></svg>')

    def test_same_tag_nested_inside_a_marked_one(self):
        html = '<div data-for="internal"><div>里</div></div><div>外</div>'
        self.assertEqual(self.only(html, "external"), "<div>外</div>")

    def test_nothing_marked_is_untouched(self):
        html = "<p>甲 &amp; 乙\n  <b>丙</b></p>"
        self.assertEqual(self.only(html, "external"), html)


if __name__ == "__main__":
    unittest.main()
