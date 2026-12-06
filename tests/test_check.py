import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import test_topptx as pptx

REPO = Path(__file__).resolve().parent.parent
NEW_DECK = REPO / "skill" / "scripts" / "new_deck.py"


@unittest.skipUnless(pptx.HAS_CHROME, "没有 Chrome")
class Check(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="deck-check-test-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.deck = self.tmp / "deck"
        subprocess.run([sys.executable, "-I", str(NEW_DECK), str(self.deck), "--title", "示范稿", "--langs", "zh-Hans,en"], check=True, capture_output=True)

    def swap(self, page, old, new):
        path = next((self.deck / "pages").glob(f"*-{page}.html"))
        text = path.read_text(encoding="utf-8")
        self.assertIn(old, text)
        path.write_text(text.replace(old, new, 1), encoding="utf-8")

    def said(self):
        return subprocess.run([sys.executable, "-I", "skeleton/check.py"], cwd=self.deck, capture_output=True, text=True, check=True).stdout

    def test_the_sample_pages_are_clean_in_both_languages(self):
        self.assertEqual(self.said().strip(), "版面查完：没有叠住、超出、没写位置的")

    def test_two_blocks_of_words_on_top_of_each_other_are_named(self):
        self.swap("text", "top:240px", "top:120px")
        out = self.said()
        self.assertIn("注意，text（zh-Hans）：<div>「这一段是一个独立的 p，里面只放…」 和 <ul>「列表用 ul 和 li 写，转出…」 叠在一起了", out)
        self.assertNotIn("text（en）", out)
        self.assertIn("版面查完：1 处要看", out)

    def test_a_block_left_to_flow_in_the_body_is_named(self):
        self.swap("table", '<table style="position:absolute;left:0;top:0;width:1770px">', "<table>")
        self.assertIn("注意，table（zh-Hans）：<table>「写法网页上的样子转成 PPT 以…」 没写位置", self.said())

    def test_a_block_below_the_body_and_one_too_small_for_its_words_are_named(self):
        self.swap("group", "left:0;top:0;width:564px;height:360px", "left:0;top:0;width:564px;height:160px")
        self.swap("group", "left:603px;top:0;", "left:603px;top:500px;")
        out = self.said()
        self.assertIn("<div.card>「第一步 标了组的容器 这张卡片转…」 里面的东西比框大，露到框外面了", out)
        self.assertIn("<div.card>「第二步 胶囊和里面的字 只含文字…」 超出内容区下沿 159 像素", out)

    def test_words_over_a_picture_are_not_reported(self):
        self.swap("text", '    <ul style="position:absolute;left:0;top:240px;width:1770px">', '    <img src="assets/mark.svg" alt="" style="position:absolute;left:0;top:0;width:400px;height:400px">\n    <ul style="position:absolute;left:0;top:240px;width:1770px">')
        self.assertNotIn("text（zh-Hans）", self.said())


if __name__ == "__main__":
    unittest.main()
