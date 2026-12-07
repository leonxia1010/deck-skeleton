import contextlib
import io
import json
import pathlib
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

import test_edit as base

ZH = base.ZH


class Archive(base.DeckCase):
    def setUp(self):
        super().setUp()
        self.archive = self.build.archive

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.deck), *args], check=True, capture_output=True, text=True).stdout

    def build_work(self):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.build.main([])
        return out.getvalue()

    def sources(self):
        files = [p for top in self.archive.SOURCES for p in ([self.deck / top] if (self.deck / top).is_file() else sorted((self.deck / top).rglob("*"))) if p.is_file()]
        return {str(p.relative_to(self.deck)): p.read_bytes() for p in files}

    def ids(self):
        return [a["id"] for a in self.archive.timeline()]

    def test_a_work_build_keeps_one_when_sources_changed_and_only_then(self):
        self.assertEqual([a["first"] for a in self.archive.timeline()], [True])
        self.assertNotIn("留了一份", self.build_work())
        self.assertEqual(len(self.ids()), 1)
        self.swap("text", "不用图片或符号字符冒充项目符号", "改过的一条")
        (self.deck / "theme.css").write_text((self.deck / "theme.css").read_text(encoding="utf-8") + "\n/* 动了一下 */\n", encoding="utf-8")
        self.assertIn("留了一份", self.build_work())
        newest = self.archive.timeline()[0]
        self.assertEqual((newest["pages"], newest["other"], newest["kept_at"]), (["text"], ["配色和字号"], "build"))
        with contextlib.redirect_stdout(io.StringIO()):
            self.build.main(["--final"])
        self.assertEqual(len(self.ids()), 2)

    def test_keeping_one_leaves_the_normal_git_alone(self):
        log, status = self.git("log", "--oneline"), self.git("status", "--porcelain")
        self.swap("text", "不用图片或符号字符冒充项目符号", "改过的一条")
        self.archive.keep("build")
        self.assertEqual(self.git("log", "--oneline"), log)
        self.assertEqual(self.git("status", "--porcelain").replace(" M pages/02-text.html\n", ""), status)
        self.assertEqual(self.git("diff", "--cached", "--name-only"), "")
        self.assertEqual(self.git("branch", "--format=%(refname)").split(), self.git("for-each-ref", "--format=%(refname)", "refs/heads").split())

    def test_whole_restore_is_byte_for_byte_and_can_be_undone(self):
        self.archive.keep("build")
        first, then = self.ids()[0], self.sources()
        self.swap("text", "不用图片或符号字符冒充项目符号", "改过的一条")
        (self.deck / "pages" / "07-extra.html").write_text(self.read("text").replace("改过的一条", "新加的一页"), encoding="utf-8")
        (self.deck / "pages" / "03-table.html").unlink()
        (self.deck / "assets" / "new.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'/>", encoding="utf-8")
        changed_state = self.sources()
        self.archive.restore(first)
        self.assertEqual(self.sources(), then)
        before_restore = self.ids()[0]
        self.assertNotEqual(before_restore, first)
        self.archive.restore(before_restore)
        self.assertEqual(self.sources(), changed_state)

    def test_one_page_restore_touches_only_that_page(self):
        self.archive.keep("build")
        first, old_text = self.ids()[0], self.read("text")
        self.swap("text", "不用图片或符号字符冒充项目符号", "改过的一条")
        self.swap("table", "<td>", "<td>改 ", 1)
        table_now = self.read("table")
        (self.deck / "pages" / "02-text.html").rename(self.deck / "pages" / "09-text.html")
        self.assertEqual(self.archive.restore(first, "text"), ["pages/09-text.html"])
        self.assertEqual((self.deck / "pages" / "09-text.html").read_text(encoding="utf-8"), old_text)
        self.assertFalse((self.deck / "pages" / "02-text.html").exists())
        self.assertEqual(self.read("table"), table_now)
        with self.assertRaises(self.archive.ArchiveError):
            self.archive.restore(first, "text")
        with self.assertRaises(self.archive.ArchiveError):
            self.archive.restore(first, "没有的页")

    def test_only_its_own_archives_can_be_restored(self):
        self.archive.keep("build")
        head = self.git("rev-parse", "HEAD").strip()
        for bad in (head, "HEAD", "0" * 40, ""):
            with self.assertRaises(self.archive.ArchiveError):
                self.archive.restore(bad)

    def test_a_deck_inside_another_repo_keeps_nothing_and_says_why(self):
        import shutil
        shutil.rmtree(self.deck / ".git")
        subprocess.run(["git", "init", "-q"], cwd=self.tmp, check=True)
        self.assertIsNone(self.archive.keep_if_available("build"))
        self.assertIn("嵌在别的 git 仓库里", self.archive.why_unavailable())
        self.assertNotIn("留了一份", self.build_work())
        with self.assertRaises(self.archive.ArchiveError):
            self.archive.restore("0" * 40)


    def test_the_offline_check_still_sees_remote_things_next_to_embedded_pictures(self):
        (self.deck / "assets" / "big.png").write_bytes(bytes(range(256)) * 400)
        self.swap("text", "<ul ", '<img src="assets/big.png" alt=""><img src="https://example.com/far.png" alt=""><a href="https://example.com/link">链</a>\n    <ul ')
        (self.deck / "theme.css").write_text((self.deck / "theme.css").read_text(encoding="utf-8") + "\n.x{background:url(https://example.com/bg.png)}\n", encoding="utf-8")
        said = self.build_work()
        self.assertIn("注意，断网时加载不了：https://example.com/far.png", said)
        self.assertIn("注意，断网时加载不了：https://example.com/bg.png", said)
        self.assertNotIn("https://example.com/link", said)
        self.assertEqual(said.count("断网时加载不了"), 2)

    def test_a_page_file_with_a_chinese_name_is_listed_by_its_name(self):
        self.archive.keep("build")
        (self.deck / "pages" / "08-报价 明细.html").write_text(self.read("text"), encoding="utf-8")
        self.archive.keep("build")
        self.assertEqual(self.archive.timeline()[0]["pages"], ["报价 明细"])
        first = self.ids()[-1]
        self.archive.restore(first)
        self.assertFalse((self.deck / "pages" / "08-报价 明细.html").exists())
        self.archive.restore(self.ids()[0])
        self.assertTrue((self.deck / "pages" / "08-报价 明细.html").exists())

    def test_what_differs_from_now_counts_everything_a_restore_would_change(self):
        self.archive.keep("build")
        first = self.ids()[0]
        self.assertEqual(self.archive.differs_from_now(first), {"pages": [], "other": [], "reordered": False})
        (self.deck / "theme.css").write_text((self.deck / "theme.css").read_text(encoding="utf-8") + "\n", encoding="utf-8")
        (self.deck / "assets" / "new.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'/>", encoding="utf-8")
        (self.deck / "pages" / "07-extra.html").write_text(self.read("text"), encoding="utf-8")
        (self.deck / "pages" / "03-table.html").unlink()
        self.assertEqual(self.archive.differs_from_now(first), {"pages": ["table", "extra"], "other": ["图", "配色和字号"], "reordered": False})
        self.assertEqual(self.ids(), [first])

    def test_a_command_line_build_keeps_the_comparison_the_page_asked_for(self):
        self.archive.keep("build")
        first = self.ids()[0]
        self.swap("text", "不用图片或符号字符冒充项目符号", "改过的一条")
        self.archive.compare_with(first)
        self.build_work()
        html = (self.deck / "index.html").read_text(encoding="utf-8")
        self.assertIn('"old": ["text"]', html)
        self.assertRegex(html, r'"compareArchive": \d+')
        self.archive.stop_comparing()
        self.build_work()
        self.assertNotIn('"compareArchive":', (self.deck / "index.html").read_text(encoding="utf-8"))
        self.assertEqual(self.git("for-each-ref", "--format=%(refname)", "refs/deck-archive").split(), ["refs/deck-archive/main"])

    def test_an_archive_can_be_rendered_as_it_was(self):
        self.archive.keep("build")
        first = self.ids()[0]
        theme = self.deck / "theme.css"
        theme.write_text(theme.read_text(encoding="utf-8") + "\n.only-now{color:red}\n", encoding="utf-8")
        self.swap("text", "不用图片或符号字符冒充项目符号", "改过的一条")
        (self.deck / "pages" / "03-table.html").unlink()
        self.archive.keep("build")
        before = self.sources()
        old = self.archive.rendered(first).read_text(encoding="utf-8")
        self.addCleanup(self.archive.rendered(first).unlink)
        self.addCleanup(self.archive.rendered(self.ids()[0]).unlink)
        self.assertIn("不用图片或符号字符冒充项目符号", old)
        self.assertIn('data-page="table"', old)
        self.assertNotIn("only-now", old)
        self.assertNotIn('id="sh-top"', old)
        self.assertNotIn("api/save", old)
        self.assertIn("only-now", self.archive.rendered(self.ids()[0]).read_text(encoding="utf-8"))
        self.assertEqual(self.sources(), before)
        self.assertEqual(self.git("status", "--porcelain", "--", "skeleton"), "")


class ServedArchive(base.Served):
    def archives(self):
        return self.call("/api/archives")[1]

    def test_compare_then_restore_one_page_through_the_server(self):
        subprocess.run([sys.executable, "-I", "skeleton/build.py"], cwd=self.deck, check=True, capture_output=True)
        first = self.archives()["timeline"][0]["id"]
        old = self.read("text")
        self.swap("text", "不用图片或符号字符冒充项目符号", "改过的一条")
        (self.deck / "master.html").write_text((self.deck / "master.html").read_text(encoding="utf-8") + "\n", encoding="utf-8")
        self.assertEqual(self.call("/api/archive/compare", {"id": first})[0], 200)
        html = (self.deck / "index.html").read_text(encoding="utf-8")
        self.assertIn('"old": ["text"]', html)
        held = self.archives()["comparing"]
        self.assertEqual((held["id"], held["differs"]), (first, {"pages": ["text"], "other": ["母版"], "reordered": False}))
        self.assertNotIn("compare", json.loads((self.deck / "deck.json").read_text(encoding="utf-8")))
        code, out = self.call("/api/archive/restore", {"id": first, "page": "text"})
        self.assertEqual((code, out["changed"]), (200, ["pages/02-text.html"]))
        self.assertEqual(self.read("text"), old)
        now = self.archives()
        self.assertIsNone(now["comparing"])
        self.assertEqual([a["kept_at"] for a in now["timeline"]], ["after-restore", "build", "build"])
        self.assertNotIn('"compareArchive":', (self.deck / "index.html").read_text(encoding="utf-8"))
        code, out = self.call("/api/archive/restore", {"id": first, "page": "text"})
        self.assertEqual(code, 409)
        self.assertIn("一样", out["error"])
        self.assertEqual(self.call("/api/archive/compare", {"id": first})[0], 200)
        self.assertEqual(self.call("/api/archive/compare", {"id": None})[0], 200)
        self.assertIsNone(self.archives()["comparing"])

    def test_the_old_look_is_served_as_a_page_of_its_own(self):
        subprocess.run([sys.executable, "-I", "skeleton/build.py"], cwd=self.deck, check=True, capture_output=True)
        first = self.archives()["timeline"][0]["id"]
        self.swap("text", "不用图片或符号字符冒充项目符号", "改过的一条")
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/archive/view?id={first}", timeout=60) as r:
            old = r.read().decode()
        self.addCleanup((pathlib.Path(tempfile.gettempdir()) / "deck-skeleton-archive" / f"{first}.html").unlink)
        self.assertIn("不用图片或符号字符冒充项目符号", old)
        with self.assertRaises(urllib.error.HTTPError) as bad:
            urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/archive/view?id={'0' * 40}", timeout=30)
        self.assertEqual(bad.exception.code, 409)

    def test_saving_on_the_page_keeps_one(self):
        subprocess.run([sys.executable, "-I", "skeleton/build.py"], cwd=self.deck, check=True, capture_output=True)
        before = len(self.archives()["timeline"])
        self.assertEqual(self.call("/api/save", self.payload("页面上改的"))[0], 200)
        for _ in range(100):
            now = self.archives()["timeline"]
            if len(now) > before:
                break
            time.sleep(0.1)
        self.assertEqual((len(now), now[0]["pages"], now[0]["kept_at"]), (before + 1, ["text"], "page-save"))


for _name in [n for n in dir(base.Served) if n.startswith("test_")]:
    setattr(ServedArchive, _name, None)
