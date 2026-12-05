import contextlib
import io
import json
import subprocess
import sys
import time

import test_edit as base

ZH = base.ZH


class Archive(base.DeckCase):
    def setUp(self):
        super().setUp()
        sys.modules.pop("archive", None)
        self.archive = base.load(self.deck, "archive")

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.deck), *args], check=True, capture_output=True, text=True).stdout

    def build_work(self):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.build.main([])
        return out.getvalue()

    def sources(self):
        files = [p for top in self.archive.PATHS for p in ([self.deck / top] if (self.deck / top).is_file() else sorted((self.deck / top).rglob("*"))) if p.is_file()]
        return {str(p.relative_to(self.deck)): p.read_bytes() for p in files}

    def ids(self):
        return [a["id"] for a in self.archive.listing()["list"]]

    def test_a_work_build_keeps_one_when_sources_changed_and_only_then(self):
        self.assertEqual([a["first"] for a in self.archive.listing()["list"]], [True])
        self.assertNotIn("留了一份", self.build_work())
        self.assertEqual(len(self.ids()), 1)
        self.swap("text", "不用图片或符号字符冒充项目符号", "改过的一条")
        (self.deck / "theme.css").write_text((self.deck / "theme.css").read_text(encoding="utf-8") + "\n/* 动了一下 */\n", encoding="utf-8")
        self.assertIn("留了一份", self.build_work())
        newest = self.archive.listing()["list"][0]
        self.assertEqual((newest["pages"], newest["other"]), (["text"], ["配色和字号"]))
        with contextlib.redirect_stdout(io.StringIO()):
            self.build.main(["--final"])
        self.assertEqual(len(self.ids()), 2)

    def test_keeping_one_leaves_the_normal_git_alone(self):
        log, status = self.git("log", "--oneline"), self.git("status", "--porcelain")
        self.swap("text", "不用图片或符号字符冒充项目符号", "改过的一条")
        self.archive.snapshot()
        self.assertEqual(self.git("log", "--oneline"), log)
        self.assertEqual(self.git("status", "--porcelain").replace(" M pages/02-text.html\n", ""), status)
        self.assertEqual(self.git("diff", "--cached", "--name-only"), "")
        self.assertEqual(self.git("branch", "--format=%(refname)").split(), self.git("for-each-ref", "--format=%(refname)", "refs/heads").split())

    def test_whole_restore_is_byte_for_byte_and_can_be_undone(self):
        self.archive.snapshot()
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
        self.archive.snapshot()
        first, old_text = self.ids()[0], self.read("text")
        self.swap("text", "不用图片或符号字符冒充项目符号", "改过的一条")
        self.swap("table", "<td>", "<td>改 ", 1)
        table_now = self.read("table")
        (self.deck / "pages" / "02-text.html").rename(self.deck / "pages" / "09-text.html")
        self.assertEqual(self.archive.restore(first, "text"), ["pages/09-text.html"])
        self.assertEqual((self.deck / "pages" / "09-text.html").read_text(encoding="utf-8"), old_text)
        self.assertFalse((self.deck / "pages" / "02-text.html").exists())
        self.assertEqual(self.read("table"), table_now)
        with self.assertRaises(self.archive.Off):
            self.archive.restore(first, "text")
        with self.assertRaises(self.archive.Off):
            self.archive.restore(first, "没有的页")

    def test_only_its_own_archives_can_be_restored(self):
        self.archive.snapshot()
        head = self.git("rev-parse", "HEAD").strip()
        for bad in (head, "HEAD", "0" * 40, ""):
            with self.assertRaises(self.archive.Off):
                self.archive.restore(bad)

    def test_a_deck_inside_another_repo_keeps_nothing_and_says_why(self):
        import shutil
        shutil.rmtree(self.deck / ".git")
        subprocess.run(["git", "init", "-q"], cwd=self.tmp, check=True)
        self.assertIsNone(self.archive.snapshot())
        self.assertIn("嵌在别的 git 仓库里", self.archive.listing()["off"])
        self.assertNotIn("留了一份", self.build_work())
        with self.assertRaises(self.archive.Off):
            self.archive.restore("0" * 40)


class ServedArchive(base.Served):
    def post(self, body):
        return self.call("/api/archive", body)

    def test_compare_then_restore_one_page_through_the_server(self):
        subprocess.run([sys.executable, "-I", "skeleton/build.py"], cwd=self.deck, check=True, capture_output=True)
        first = self.call("/api/archives")[1]["list"][0]["id"]
        old = self.read("text")
        self.swap("text", "不用图片或符号字符冒充项目符号", "改过的一条")
        code, out = self.post({"compare": first, "name": " 那时的存档"})
        self.assertEqual(code, 200)
        html = (self.deck / "index.html").read_text(encoding="utf-8")
        self.assertIn('"compareName": " 那时的存档"', html)
        self.assertIn('"old": ["text"]', html)
        self.assertEqual(self.call("/api/archives")[1]["comparing"], first)
        self.assertNotIn("compare", json.loads((self.deck / "deck.json").read_text(encoding="utf-8")))
        code, out = self.post({"restore": first, "page": "text"})
        self.assertEqual((code, out["changed"]), (200, ["pages/02-text.html"]))
        self.assertEqual(self.read("text"), old)
        listing = self.call("/api/archives")[1]
        self.assertIsNone(listing["comparing"])
        self.assertEqual(len(listing["list"]), 3)
        self.assertNotIn('"compareName"', (self.deck / "index.html").read_text(encoding="utf-8"))
        code, out = self.post({"restore": first, "page": "text"})
        self.assertEqual(code, 409)
        self.assertIn("一样", out["error"])

    def test_saving_on_the_page_keeps_one(self):
        subprocess.run([sys.executable, "-I", "skeleton/build.py"], cwd=self.deck, check=True, capture_output=True)
        before = len(self.call("/api/archives")[1]["list"])
        self.assertEqual(self.call("/api/save", self.payload("页面上改的"))[0], 200)
        for _ in range(100):
            now = self.call("/api/archives")[1]["list"]
            if len(now) > before:
                break
            time.sleep(0.1)
        self.assertEqual((len(now), now[0]["pages"]), (before + 1, ["text"]))


for _name in [n for n in dir(base.Served) if n.startswith("test_")]:
    setattr(ServedArchive, _name, None)
