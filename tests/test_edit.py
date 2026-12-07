import contextlib
import importlib.util
import io
import json
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
NEW_DECK = REPO / "skill" / "scripts" / "new_deck.py"
ZH, EN = "zh-Hans", "en"


def load(deck, name):
    for m in ("build", "charts", "htmltree", "edit", "archive", "pageops"):
        sys.modules.pop(m, None)
    spec = importlib.util.spec_from_file_location(name + "_under_test", deck / "skeleton" / (name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class DeckCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="deck-edit-test-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.deck = self.tmp / "稿子"
        subprocess.run([sys.executable, "-I", str(NEW_DECK), str(self.deck), "--title", "测试", "--langs", "zh-Hans,en"],
                       check=True, capture_output=True)
        self.edit = load(self.deck, "edit")
        self.build, self.tree = self.edit.build, self.edit.htmltree
        self.addCleanup(lambda: sys.path.remove(str(self.deck / "skeleton")) if str(self.deck / "skeleton") in sys.path else None)

    def cfg(self):
        return json.loads((self.deck / "deck.json").read_text(encoding="utf-8"))

    def file(self, page):
        return self.edit.page_file(page)

    def read(self, page):
        return self.file(page).read_text(encoding="utf-8")

    def swap(self, page, old, new, count=1):
        text = self.read(page)
        assert text.count(old) >= count, old
        self.file(page).write_text(text.replace(old, new, count), encoding="utf-8")

    def shown(self, page, lang):
        with contextlib.redirect_stdout(io.StringIO()):
            _, info = self.build.assemble(self.cfg())
        return info["by_lang"][lang][info["shown"].index(page)]

    def page_at(self, section, e):
        top = next(c for c in self.tree.tree(section).children if not isinstance(c, str))
        found, text, before, after = [], [], [], []

        def go(node, counted, stamped, drawn, inside):
            for c in node.children:
                if isinstance(c, str):
                    if counted:
                        (text if inside else after if found else before).append(c)
                    continue
                a = dict(c.attrs)
                hit = a.get("data-e") == str(e)
                if hit:
                    found.append(c)
                now_stamped, now_drawn = stamped or "data-e" in a, drawn or "data-chart" in a
                go(c, now_stamped and not now_drawn, now_stamped, now_drawn, inside or hit)

        go(top, True, False, False, False)
        node = found[0]
        norm = self.tree.norm
        return ({"e": e, "tag": node.tag, "text": "".join(text), "before": norm("".join(before))[-30:], "after": norm("".join(after))[:30]},
                section[node.open_end: node.close_start])

    def find(self, section, text, tag=None):
        top = next(c for c in self.tree.tree(section).children if not isinstance(c, str))
        hits = [int(dict(n.attrs)["data-e"]) for n in top.walk()
                if "data-e" in dict(n.attrs) and self.tree.norm(n.text()) == text and (tag is None or n.tag == tag)]
        return hits

    def change(self, page, lang, text, new_html=None, tag=None, nth=0, section=None, **more):
        section = section or self.shown(page, lang)
        at, inner = self.page_at(section, self.find(section, text, tag)[nth])
        return self.edit.edit_text(self.cfg(), page, lang, at, inner if new_html is None else new_html, **more)


class Stamp(DeckCase):
    def test_page_and_server_fold_whitespace_the_same_way(self):
        js = (self.deck / "skeleton" / "edit.js").read_text(encoding="utf-8")
        page = re.search(r"function norm\(s\) \{ return s\.replace\(/(.+?)/g", js).group(1)
        self.assertEqual(page, self.tree.WS.pattern)

    def test_work_version_numbers_elements_and_final_does_not(self):
        with contextlib.redirect_stdout(io.StringIO()):
            work, _ = self.build.assemble(self.cfg())
            final, _ = self.build.assemble(self.cfg(), "external")
        self.assertIn('<h2 class="ttl" data-e="0" data-t>', work)
        self.assertNotIn("data-e=", final)
        self.assertNotRegex(final.split("<body>")[1].split("<script>")[0], r"\sdata-t[\s>]")

    def test_the_editing_shell_is_only_in_the_work_version(self):
        with contextlib.redirect_stdout(io.StringIO()):
            work, _ = self.build.assemble(self.cfg())
            final, _ = self.build.assemble(self.cfg(), "external")
        for mark in ("sh-top", "deck:dirty", "api/save", "sh-dlg", "rv-card", "rv-pins"):
            self.assertIn(mark, work)
            self.assertNotIn(mark, final)
        self.assertIn("D.viewport", final)

    def test_what_counts_as_a_text_block(self):
        sec = self.tree.Section(
            '<section><h2>标题</h2><div class="tags"><span>甲</span><span>乙</span></div><div class="lead">散字 <b>加粗</b></div>'
            '<ul><li>一条</li><li>外层<ul><li>里层</li></ul></li></ul><p>图 <img src="assets/a.png"> 后</p><p></p>'
            '<svg><text>图里的字</text></svg><div data-chart=\'{}\'></div><p>没写结束<aside class="notes"><p>讲稿</p></aside></section>')
        units = [(sec.els[k].tag, self.tree.norm(sec.els[k].text())) for k in sorted(sec.units)]
        self.assertEqual(units, [("h2", "标题"), ("span", "甲"), ("span", "乙"), ("div", "散字 加粗"), ("li", "一条"), ("li", "里层")])
        self.assertFalse(any(n.is_notes() or (n.parent and n.parent.is_notes()) for n in sec.els))

    def test_master_page_number_and_drawn_chart_are_not_numbered(self):
        (self.deck / "master.html").write_text(f'<section lang="{ZH}"><p data-m="tag">母版的字</p></section>\n<section lang="{EN}"><p data-m="tag">Master</p></section>\n',
                                               encoding="utf-8")
        cfg = dict(self.cfg(), pageNumber=True)
        (self.deck / "deck.json").write_text(json.dumps(cfg, ensure_ascii=False), encoding="utf-8")
        chart = self.shown("chart", ZH)
        self.assertIn('<p data-m="tag">母版的字</p>', chart)
        self.assertRegex(chart, r'<p class="pgno">\d+</p>')
        drawn = re.search(r"data-chart='[^']*'[^>]*>(.*?)</div>\s*<div class=\"chart c2\"", chart, re.S).group(1)
        self.assertTrue(drawn.strip())
        self.assertNotIn("data-e=", drawn)
        changed, entry = self.change("chart", ZH, "来源：示例数据，2026 年 11 月", "来源：内部统计", section=chart)
        self.assertTrue(changed)
        self.assertIn('<p class="src">来源：内部统计</p>', self.read("chart"))


class EditText(DeckCase):
    def test_only_the_inside_of_that_element_changes(self):
        before = self.read("text")
        changed, entry = self.change("text", ZH, "不用图片或符号字符冒充项目符号", "不拿图片冒充项目符号")
        after = self.read("text")
        self.assertTrue(changed)
        self.assertEqual(after, before.replace("<li>不用图片或符号字符冒充项目符号</li>", "<li>不拿图片冒充项目符号</li>"))
        self.assertEqual((entry["old"], entry["new"]), ("<li>不用图片或符号字符冒充项目符号</li>", "<li>不拿图片冒充项目符号</li>"))
        self.assertEqual((entry["kind"], entry["page"], entry["lang"], entry["sync"]), ("text", "text", ZH, [EN]))
        self.assertTrue(entry["id"].startswith("e"))

    def test_untouched_content_writes_nothing(self):
        before = self.read("text")
        section = self.shown("text", ZH)
        for e in sorted(self.tree.Section(re.search(r"<section\b.*?</section>", before, re.S).group(0)).units):
            at, inner = self.page_at(section, e)
            self.assertEqual(self.edit.edit_text(self.cfg(), "text", ZH, at, inner), (False, None))
        self.assertEqual(self.read("text"), before)
        self.assertFalse((self.deck / "review" / "changes.json").exists())

    def test_two_identical_blocks_the_clicked_one_changes(self):
        self.swap("table", "<td>表格</td>", "<td>一样</td>")
        self.swap("table", "<td>看着也像表格</td>", "<td>一样</td>")
        before = self.read("table")
        self.change("table", ZH, "一样", "第二个", nth=1)
        self.assertEqual(self.read("table"), before.replace("<td>一堆小方块拼的</td><td>一样</td>", "<td>一堆小方块拼的</td><td>第二个</td>"))

    def test_file_changed_elsewhere_still_lands_on_the_right_block(self):
        section = self.shown("text", ZH)
        self.swap("text", "    <ul style=\"position:absolute;left:0;top:240px;width:100%\">", "    <p>AI 后来在前面插了一段。</p>\n    <ul style=\"position:absolute;left:0;top:240px;width:100%\">")
        self.swap("text", "<p>这一段是一个独立的 p", "<p>AI 改过的 p")
        changed, _ = self.change("text", ZH, "不用图片或符号字符冒充项目符号", "改到了对的那一条", section=section)
        self.assertTrue(changed)
        self.assertIn("<li>改到了对的那一条</li>", self.read("text"))
        self.assertIn("<li>列表用 ul 和 li 写，转出来是带项目符号的段落</li>", self.read("text"))

    def test_identical_blocks_after_a_shift_are_told_apart_by_what_is_around_them(self):
        self.swap("table", "<td>表格</td>", "<td>一样</td>")
        self.swap("table", "<td>看着也像表格</td>", "<td>一样</td>")
        section = self.shown("table", ZH)
        self.swap("table", "<table style=\"position:absolute;left:0;top:0;width:100%\">", "<p>插进来的一段</p>\n    <table style=\"position:absolute;left:0;top:0;width:100%\">")
        before = self.read("table")
        self.change("table", ZH, "一样", "第一个", nth=0, section=section)
        self.assertEqual(self.read("table"), before.replace("<td>table 标签</td><td>一样</td>", "<td>table 标签</td><td>第一个</td>"))

    def test_this_very_block_changed_nothing_is_written_and_current_content_comes_back(self):
        section = self.shown("text", ZH)
        self.swap("text", "<li>不用图片或符号字符冒充项目符号</li>", "<li>AI 把这一条<b>改了</b></li>")
        before = self.read("text")
        with self.assertRaises(self.edit.Conflict) as ctx:
            self.change("text", ZH, "不用图片或符号字符冒充项目符号", "我打的字", section=section)
        self.assertEqual(self.read("text"), before)
        self.assertEqual(ctx.exception.current["html"], "AI 把这一条<b>改了</b>")
        self.edit.edit_text(self.cfg(), "text", ZH, ctx.exception.current["at"], "我打的字")
        self.assertIn("<li>我打的字</li>", self.read("text"))

    def test_block_removed_is_a_conflict_without_current(self):
        section = self.shown("text", ZH)
        self.swap("text", '  <p class="foot">页脚带放出处和口径。</p>\n', "")
        with self.assertRaises(self.edit.Conflict) as ctx:
            self.change("text", ZH, "页脚带放出处和口径。", "新页脚", section=section)
        self.assertIsNone(ctx.exception.current)

    def test_fullwidth_space_entities_and_wrapped_lines_are_found(self):
        self.swap("text", "<li>不用图片或符号字符冒充项目符号</li>",
                  "<li>A&amp;B　全角空格\n        换了行，缩进很深&nbsp;&lt;尖括号&gt;</li>")
        before = self.read("text")
        section = self.shown("text", ZH)
        e = [k for k in self.find(section, "A&B　全角空格 换了行，缩进很深\xa0<尖括号>")]
        self.assertEqual(len(e), 1)
        at, inner = self.page_at(section, e[0])
        changed, _ = self.edit.edit_text(self.cfg(), "text", ZH, at, inner.replace("缩进很深", "缩进不深"))
        self.assertTrue(changed)
        self.assertEqual(self.read("text"), before.replace("缩进很深", "缩进不深"))

    def test_only_allowed_markup_gets_written(self):
        self.change("text", ZH, "不用图片或符号字符冒充项目符号",
                    '<strong>粗</strong><i>斜</i><span style="color: var(--accent);">主色</span><span style="color:var(--nope)">没定义的颜色</span>'
                    '<span style="color:#f00">随手填的色</span><sup>1</sup><a href="https://example.com/a?b=1&amp;c=2">链</a><a href="javascript:alert(1)">坏链</a>'
                    '<script>alert(1)</script><font color="red">红</font><div onclick="x()">块</div><img src="x" onerror="x()">换行<br>后面<b></b><br>')
        self.assertIn('<li><b>粗</b>斜<span style="color:var(--accent)">主色</span>没定义的颜色随手填的色<sup>1</sup>'
                      '<a href="https://example.com/a?b=1&amp;c=2">链</a>坏链红块换行<br>后面</li>', self.read("text"))

    def test_existing_elements_stay_as_written(self):
        self.swap("text", "<li>不用图片或符号字符冒充项目符号</li>",
                  '<li>前 <em class="k" data-x="1">原有的</em> <span data-for="internal">只给内部</span><br/>后</li>')
        section = self.shown("text", ZH)
        at, inner = self.page_at(section, self.find(section, "前 原有的 只给内部后")[0])
        self.assertIn("data-e=", inner)
        self.edit.edit_text(self.cfg(), "text", ZH, at, inner.replace("前 ", "前面 "))
        self.assertIn('<li>前面 <em class="k" data-x="1">原有的</em> <span data-for="internal">只给内部</span><br/>后</li>', self.read("text"))

    def test_empty_is_refused(self):
        before = self.read("text")
        with self.assertRaises(self.edit.Conflict):
            self.change("text", ZH, "不用图片或符号字符冒充项目符号", " <br> ")
        self.assertEqual(self.read("text"), before)

    def test_not_a_text_block_is_refused(self):
        section = self.shown("text", ZH)
        at, _ = self.page_at(section, 1)
        with self.assertRaises(self.edit.Conflict):
            self.edit.edit_text(self.cfg(), "text", ZH, at, "整块换掉")

    def test_other_language_is_untouched(self):
        self.change("text", EN, "Do not fake bullets with images or symbol characters", "No fake bullets")
        text = self.read("text")
        self.assertIn("<li>No fake bullets</li>", text)
        self.assertIn("<li>不用图片或符号字符冒充项目符号</li>", text)


class Undo(DeckCase):
    def test_undo_restores_the_file_exactly(self):
        before = self.read("text")
        _, first = self.change("text", ZH, "不用图片或符号字符冒充项目符号", "改一")
        _, second = self.change("text", ZH, "页脚带放出处和口径。", "改二")
        self.edit.undo(self.cfg(), first["id"])
        self.assertIn("<li>不用图片或符号字符冒充项目符号</li>", self.read("text"))
        self.assertIn('<p class="foot">改二</p>', self.read("text"))
        self.edit.undo(self.cfg(), second["id"])
        self.assertEqual(self.read("text"), before)
        self.assertEqual(self.edit.listing(self.cfg())["changes"], [])

    def test_undo_refuses_when_the_block_changed_again(self):
        _, entry = self.change("text", ZH, "不用图片或符号字符冒充项目符号", "改一")
        self.swap("text", "<li>改一</li>", "<li>AI 又改了</li>")
        before = self.read("text")
        with self.assertRaises(self.edit.Conflict):
            self.edit.undo(self.cfg(), entry["id"])
        self.assertEqual(self.read("text"), before)
        self.assertEqual(len(self.edit.listing(self.cfg())["changes"]), 1)

    def test_undo_picks_the_right_one_of_two_identical_blocks(self):
        self.swap("table", "<td>表格</td>", "<td>一样</td>")
        self.swap("table", "<td>看着也像表格</td>", "<td>一样</td>")
        before = self.read("table")
        _, a = self.change("table", ZH, "一样", "同一个字", nth=1)
        _, b = self.change("table", ZH, "一样", "同一个字", nth=0)
        self.edit.undo(self.cfg(), a["id"])
        self.assertEqual(self.read("table"), before.replace("<td>table 标签</td><td>一样</td>", "<td>table 标签</td><td>同一个字</td>"))
        self.edit.undo(self.cfg(), b["id"])
        self.assertEqual(self.read("table"), before)

    def test_editing_the_same_block_again_keeps_one_record_and_reverting_drops_it(self):
        before = self.read("text")
        _, a = self.change("text", ZH, "不用图片或符号字符冒充项目符号", "改一")
        _, b = self.change("text", ZH, "改一", "改二")
        changes = self.edit.listing(self.cfg())["changes"]
        self.assertEqual([(c["id"], c["old"], c["new"]) for c in changes], [(a["id"], "<li>不用图片或符号字符冒充项目符号</li>", "<li>改二</li>")])
        changed, gone = self.change("text", ZH, "改二", "不用图片或符号字符冒充项目符号")
        self.assertEqual((changed, gone), (True, None))
        self.assertEqual(self.read("text"), before)
        self.assertEqual(self.edit.listing(self.cfg())["changes"], [])

    def test_step_undo_goes_back_one_edit_and_full_undo_goes_back_to_the_start(self):
        before = self.read("text")
        _, a = self.change("text", ZH, "不用图片或符号字符冒充项目符号", "改一")
        self.change("text", ZH, "改一", "改<b>二</b>")
        self.change("text", ZH, "改二", "改三")
        page, left = self.edit.undo(self.cfg(), a["id"], step=True)
        self.assertIn("<li>改<b>二</b></li>", self.read("text"))
        self.assertEqual((page, left["new"], left["old"]), ("text", "<li>改<b>二</b></li>", "<li>不用图片或符号字符冒充项目符号</li>"))
        self.edit.undo(self.cfg(), a["id"], step=True)
        self.assertIn("<li>改一</li>", self.read("text"))
        self.change("text", ZH, "改一", "改四")
        page, left = self.edit.undo(self.cfg(), a["id"])
        self.assertIsNone(left)
        self.assertEqual(self.read("text"), before)
        self.assertEqual(self.edit.listing(self.cfg())["changes"], [])


class SaveMany(DeckCase):
    def edits(self, *pairs):
        zh, en = self.shown("text", ZH), self.shown("text", "en")
        out = []
        for lang, text, html in pairs:
            section = zh if lang == ZH else en
            at, _ = self.page_at(section, self.find(section, text)[0])
            out.append({"page": "text", "lang": lang, "at": at, "html": html})
        return out

    def test_neighbours_and_both_languages_in_one_file_each_get_their_own_record(self):
        before = self.read("text")
        edits = self.edits((ZH, "列表用 ul 和 li 写，转出来是带项目符号的段落", "第一条改长了很多很多很多很多很多很多很多很多"),
                           (ZH, "不用图片或符号字符冒充项目符号", "第二条"),
                           ("en", "Do not fake bullets with images or symbol characters", "Second"))
        edits.insert(0, {"page": "text", "lang": ZH, "notes": True, "html": "",
                      "text": "讲者备注写在这里：这页怎么讲、停在哪、要问对方什么。放映时按 N 看，按 P 开讲者视图。交付版不带。"})
        out = self.edit.save_many(self.cfg(), edits, "小王")
        self.assertEqual((out["saved"], out["failed"], [f.name for f in out["files"]]), ([0, 1, 2, 3], [], [self.file("text").name]))
        now = self.read("text")
        for want in ("<li>第一条改长了很多很多很多很多很多很多很多很多</li>", "<li>第二条</li>", "<li>Second</li>"):
            self.assertIn(want, now)
        self.assertNotIn("讲者备注写在这里", now)
        self.assertIn("Speaker notes go here", now)
        changes = self.edit.listing(self.cfg())["changes"]
        self.assertEqual(sorted(c["what"] for c in changes), ["改字", "改字", "改字", "改讲稿"])
        for c in changes:
            self.edit.undo(self.cfg(), c["id"])
        self.assertEqual(self.read("text"), before)

    def test_one_that_no_longer_matches_is_left_out_and_the_rest_are_written(self):
        edits = self.edits((ZH, "列表用 ul 和 li 写，转出来是带项目符号的段落", "第一条"), (ZH, "不用图片或符号字符冒充项目符号", "我打的字"))
        self.swap("text", "<li>不用图片或符号字符冒充项目符号</li>", "<li>AI 改了</li>")
        out = self.edit.save_many(self.cfg(), edits)
        self.assertEqual(out["saved"], [0])
        self.assertEqual((out["failed"][0]["i"], out["failed"][0]["current"]["html"]), (1, "AI 改了"))
        self.assertIn("<li>第一条</li>", self.read("text"))
        self.assertIn("<li>AI 改了</li>", self.read("text"))

    def test_nothing_changed_writes_nothing(self):
        before = self.read("text")
        out = self.edit.save_many(self.cfg(), self.edits((ZH, "不用图片或符号字符冒充项目符号", "不用图片或符号字符冒充项目符号")))
        self.assertEqual((out["saved"], out["failed"], out["files"]), ([0], [], []))
        self.assertEqual(self.read("text"), before)
        self.assertFalse((self.deck / "review" / "changes.json").exists())

    def test_the_same_block_twice_only_the_first_is_written(self):
        out = self.edit.save_many(self.cfg(), self.edits((ZH, "不用图片或符号字符冒充项目符号", "甲"), (ZH, "不用图片或符号字符冒充项目符号", "乙")))
        self.assertEqual((out["saved"], [f["i"] for f in out["failed"]]), ([0], [1]))
        self.assertIn("<li>甲</li>", self.read("text"))


class Notes(DeckCase):
    OLD = "讲者备注写在这里：这页怎么讲、停在哪、要问对方什么。放映时按 N 看，按 P 开讲者视图。交付版不带。"

    def test_change_notes(self):
        before = self.read("text")
        changed, entry = self.edit.edit_notes(self.cfg(), "text", ZH, self.OLD, "<p>第一段</p><div>第二段<b>重点</b></div><ul><li>一条</li></ul>散字")
        self.assertTrue(changed)
        self.assertEqual(self.read("text"), before.replace(
            f"    <p>{self.OLD}</p>\n", "    <p>第一段</p>\n    <p>第二段<b>重点</b></p>\n    <ul><li>一条</li></ul>\n    <p>散字</p>\n", 1))
        self.edit.undo(self.cfg(), entry["id"])
        self.assertEqual(self.read("text"), before)

    def test_notes_from_nothing_then_cleared(self):
        before = self.read("table")
        changed, entry = self.edit.edit_notes(self.cfg(), "table", ZH, "", "<p>新写的讲稿</p>")
        self.assertTrue(changed)
        zh, en = re.findall(r"<section\b.*?</section>", self.read("table"), re.S)
        self.assertTrue(zh.endswith('  <aside class="notes">\n    <p>新写的讲稿</p>\n  </aside>\n</section>'))
        self.assertNotIn("aside", en)
        with contextlib.redirect_stdout(io.StringIO()):
            _, info = self.build.assemble(self.cfg())
        self.assertEqual(info["notes"]["table"], {ZH: "<p>新写的讲稿</p>"})
        changed, gone = self.edit.edit_notes(self.cfg(), "table", ZH, "新写的讲稿", "<p><br></p>")
        self.assertEqual((changed, gone), (True, None))
        self.assertEqual(self.read("table"), before)
        self.assertEqual(self.edit.listing(self.cfg())["changes"], [])

    def test_clear_existing_notes_and_undo(self):
        before = self.read("text")
        changed, entry = self.edit.edit_notes(self.cfg(), "text", ZH, self.OLD, "")
        self.assertTrue(changed)
        zh = re.findall(r"<section\b.*?</section>", self.read("text"), re.S)[0]
        self.assertNotIn("aside", zh)
        self.assertTrue(zh.endswith('<p class="foot">页脚带放出处和口径。</p>\n</section>'))
        self.assertIn("Speaker notes go here", self.read("text"))
        self.edit.undo(self.cfg(), entry["id"])
        self.assertEqual(self.read("text"), before)

    def test_untouched_notes_write_nothing(self):
        before = self.read("text")
        self.assertEqual(self.edit.edit_notes(self.cfg(), "text", ZH, self.OLD, f"<p>{self.OLD}</p>"), (False, None))
        self.assertEqual(self.read("text"), before)

    def test_notes_changed_in_file_is_a_conflict(self):
        self.swap("text", "讲者备注写在这里", "AI 改过的讲稿")
        before = self.read("text")
        with self.assertRaises(self.edit.Conflict) as ctx:
            self.edit.edit_notes(self.cfg(), "text", ZH, self.OLD, "<p>我打的</p>")
        self.assertEqual(self.read("text"), before)
        self.assertIn("AI 改过的讲稿", ctx.exception.current["html"])

    def test_marked_paragraph_keeps_its_mark(self):
        self.swap("text", "    <p>讲者备注写在这里", '    <p data-for="internal">底价 40 万</p>\n    <p>讲者备注写在这里')
        self.edit.edit_notes(self.cfg(), "text", ZH, "底价 40 万 " + self.OLD, f'<p data-for="internal">底价 45 万</p><p>{self.OLD}</p>')
        self.assertIn(f'    <p data-for="internal">底价 45 万</p>\n    <p>{self.OLD}</p>\n', self.read("text"))


class ReplaceAll(DeckCase):
    def setUp(self):
        super().setUp()
        self.swap("text", "讲者备注写在这里", "讲者备注写在这里，PPT 也提一句")
        self.swap("text", "    <ul style=\"position:absolute;left:0;top:240px;width:100%\">", '    <div class="mix">散在外面的 PPT<p>里面一段</p></div>\n    <!-- 注释里的 PPT -->\n    <ul style=\"position:absolute;left:0;top:240px;width:100%\">')
        self.swap("text", '<p class="foot">页脚带放出处和口径。</p>', '<p class="foot" title="PPT">页脚带放出处和口径。<!-- PPT --></p>')

    def test_listed_places_are_the_places_changed_and_batch_undo_restores(self):
        before = {n: self.read(n) for n in ("cover", "text", "table", "chart", "group", "backup")}
        listed = self.edit.replace_all(self.cfg(), "PPT", "幻灯片", [ZH], dry=True)
        self.assertEqual({n: self.read(n) for n in before}, before)
        self.assertFalse((self.deck / "review" / "changes.json").exists())
        done = self.edit.replace_all(self.cfg(), "PPT", "幻灯片", [ZH], by="测试的人", dry=False)
        self.assertEqual(done["hits"], listed["hits"])
        self.assertEqual(done["skipped"], listed["skipped"])
        self.assertTrue(listed["hits"])
        zh_now = "".join(re.findall(r"<section\b.*?</section>", self.read(n), re.S)[0] for n in before)
        zh_was = "".join(re.findall(r"<section\b.*?</section>", before[n], re.S)[0] for n in before)
        self.assertEqual(zh_now.count("PPT"), 4)
        self.assertIn('<div class="mix">散在外面的 PPT<p>里面一段</p></div>', zh_now)
        self.assertIn("<!-- 注释里的 PPT -->", zh_now)
        self.assertIn('<p class="foot" title="PPT">页脚带放出处和口径。<!-- PPT --></p>', zh_now)
        self.assertEqual([s["text"] for s in done["skipped"]], ["散在外面的 PPT"])
        self.assertEqual(zh_now.count("幻灯片"), zh_was.count("PPT") - 4)
        self.assertIn("讲者备注写在这里，幻灯片 也提一句", zh_now)
        for n in before:
            self.assertEqual(re.findall(r"<section\b.*?</section>", self.read(n), re.S)[1], re.findall(r"<section\b.*?</section>", before[n], re.S)[1])
        changes = self.edit.listing(self.cfg())["changes"]
        self.assertEqual(len(changes), len(done["hits"]))
        self.assertEqual({c["batch"] for c in changes}, {done["batch"]})
        self.assertEqual({c["by"] for c in changes}, {"测试的人"})
        undone, left = self.edit.undo_batch(self.cfg(), done["batch"])
        self.assertEqual((len(undone), left), (len(changes), []))
        self.assertEqual({n: self.read(n) for n in before}, before)

    def test_one_of_a_batch_can_be_undone_alone(self):
        done = self.edit.replace_all(self.cfg(), "PPT", "幻灯片", [ZH], dry=False)
        changes = self.edit.listing(self.cfg())["changes"]
        one = next(c for c in changes if c["page"] == "table" and "原生表格" in c["old"] and c["at"]["tag"] == "h2")
        self.edit.undo(self.cfg(), one["id"])
        self.assertIn('<h2 class="ttl">表格用 table 标签写，转成 PPT 就是原生表格</h2>', self.read("table"))
        self.assertIn("<th>转成 幻灯片 以后</th>", self.read("table"))
        self.assertEqual(len(self.edit.listing(self.cfg())["changes"]), len(changes) - 1)

    def test_all_languages_and_entities(self):
        self.swap("table", "<td>表格</td>", "<td>A&amp;B</td>")
        done = self.edit.replace_all(self.cfg(), "A&B", "C<D", None, dry=False)
        self.assertIn("<td>C&lt;D</td>", self.read("table"))
        self.assertEqual(len(done["hits"]), 1)
        both = self.edit.replace_all(self.cfg(), "PowerPoint", "Keynote", None, dry=True)
        self.assertEqual({h["lang"] for h in both["hits"]}, {EN})
        self.assertTrue(both["hits"])

    def test_nothing_found(self):
        out = self.edit.replace_all(self.cfg(), "稿子里没有的词", "x", None, dry=False)
        self.assertEqual((out["hits"], out["batch"]), ([], None))


class ChangesForAI(DeckCase):
    def test_changes_md_lists_them_and_sync_clears_with_done_json(self):
        _, a = self.change("text", ZH, "不用图片或符号字符冒充项目符号", "改一", by="小王")
        _, b = self.edit.edit_notes(self.cfg(), "table", ZH, "", "<p>新讲稿</p>")
        md = (self.deck / "review" / "changes.md").read_text(encoding="utf-8")
        self.assertIn("## 待同步", md)
        self.assertIn(f"- [改字] {ZH}「不用图片或符号字符冒充项目符号」→「改一」（待同步：en，编号 {a['id']}，小王 改，", md)
        self.assertIn(f"编号 {b['id']}", md)
        self.assertLess(md.index("页 text"), md.index("页 table"))
        (self.deck / "review" / "done.json").write_text(json.dumps([a["id"]]), encoding="utf-8")
        self.edit.listing(self.cfg())
        md = (self.deck / "review" / "changes.md").read_text(encoding="utf-8")
        self.assertNotIn(a["id"], md)
        self.assertIn(b["id"], md)

    def test_a_change_overwritten_later_is_no_longer_waiting_for_sync(self):
        _, a = self.change("text", ZH, "不用图片或符号字符冒充项目符号", "改一")
        self.swap("text", "<li>改一</li>", "<li>AI 整句重写了</li>")
        out = self.edit.listing(self.cfg())
        self.assertEqual(out["gone"], [a["id"]])
        md = (self.deck / "review" / "changes.md").read_text(encoding="utf-8")
        self.assertNotIn("## 待同步", md)
        self.assertIn(f"这一段后来又改过，以文件里现在的为准，编号 {a['id']}", md)

    def test_one_language_deck_needs_no_receipt(self):
        cfg = dict(self.cfg(), langs=[ZH])
        (self.deck / "deck.json").write_text(json.dumps(cfg, ensure_ascii=False), encoding="utf-8")
        _, a = self.change("text", ZH, "不用图片或符号字符冒充项目符号", "改一")
        self.assertEqual(a["sync"], [])
        md = (self.deck / "review" / "changes.md").read_text(encoding="utf-8")
        self.assertNotIn("待同步", md)
        self.assertIn("不用处理", md)
        self.assertIn(a["id"], md)


class ReviewMarks(DeckCase):
    def mark(self, text, quote=None, kind="text"):
        section = self.shown("text", ZH)
        at, _ = self.page_at(section, self.find(section, text)[0])
        return {"id": "m" + format(abs(hash(text)) % 99999, "x"), "lang": ZH, "kind": kind, "tag": "fix", "quote": quote or text, "at": at, "note": ""}

    def where(self, *marks):
        state = {"deck": "", "choices": {}, "pages": {"text": {"status": "", "note": "", "marks": list(marks)}}}
        return self.edit.resolve_marks(self.cfg(), state)

    def text_of(self, e):
        sec = self.tree.Section(re.findall(r"<section\b.*?</section>", self.read("text"), re.S)[0])
        return self.tree.norm(sec.els[e].text())

    def test_marks_follow_their_sentence_when_things_move(self):
        m1 = self.mark("不用图片或符号字符冒充项目符号")
        m2 = self.mark("页脚带放出处和口径。")
        self.swap("text", "    <ul style=\"position:absolute;left:0;top:240px;width:100%\">", "    <p>在前面插一段</p>\n    <ul style=\"position:absolute;left:0;top:240px;width:100%\">")
        text = self.read("text")
        ul = re.search(r"    <ul style=\"position:absolute;left:0;top:240px;width:100%\">.*?</ul>\n", text, re.S).group(0)
        self.file("text").write_text(text.replace(ul, "", 1).replace('  <div class="body">\n', '  <div class="body">\n' + ul, 1), encoding="utf-8")
        where = self.where(m1, m2)
        self.assertEqual(self.text_of(where[m1["id"]]), "不用图片或符号字符冒充项目符号")
        self.assertEqual(self.text_of(where[m2["id"]]), "页脚带放出处和口径。")
        self.assertNotEqual(where[m1["id"]], m1["at"]["e"])

    def test_deleted_sentence_shows_up_as_unresolved(self):
        m = self.mark("不用图片或符号字符冒充项目符号")
        self.swap("text", "      <li>不用图片或符号字符冒充项目符号</li>\n", "")
        self.assertEqual(self.where(m), {m["id"]: None})

    def test_mark_survives_an_edit_that_keeps_the_quoted_words(self):
        m = self.mark("不用图片或符号字符冒充项目符号", quote="冒充项目符号")
        self.change("text", ZH, "不用图片或符号字符冒充项目符号", "别拿图片冒充项目符号")
        self.assertEqual(self.text_of(self.where(m)[m["id"]]), "别拿图片冒充项目符号")
        self.change("text", ZH, "别拿图片冒充项目符号", "整句换掉")
        self.assertEqual(self.where(m), {m["id"]: None})

    def test_old_comments_file_still_reads(self):
        old = {"id": "mold1", "lang": ZH, "kind": "text", "tag": "fix", "quote": "冒充", "selector": "div:nth-of-type(1) > ul:nth-of-type(1) > li:nth-of-type(2)",
               "note": "旧版记的", "ts": "2026-11-01T00:00:00.000Z"}
        self.assertEqual(self.where(old), {})
        gone_page = {"deck": "", "choices": {}, "pages": {"稿子里没有的页": {"status": "", "note": "", "marks": [self.mark("页脚带放出处和口径。")]}}}
        self.assertEqual(list(self.edit.resolve_marks(self.cfg(), gone_page).values()), [None])


class Lint(DeckCase):
    def test_each_kind_of_slip_is_reported_with_file_and_line(self):
        self.swap("text", "    <ul style=\"position:absolute;left:0;top:240px;width:100%\">", '    <div class="mix">散在外面的字<p>里面一段</p></div>\n    <p>用了<font color="red">老标签</font></p>\n'
                  '    <p style="line-height: normal">行高没写数值</p>\n    <p>合计 undefined 万，同比 NaN%</p>\n    <ul style=\"position:absolute;left:0;top:240px;width:100%\">')
        self.swap("table", "<td>表格</td>", '<td colspan="2">合并的格子</td>')
        self.swap("text", "<li>不用图片或符号字符冒充项目符号</li>", "<li>没写结束标签的一条")
        (self.deck / "theme.css").write_text((self.deck / "theme.css").read_text(encoding="utf-8") + "\n.body p{line-height:normal}\n", encoding="utf-8")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.build.main([])
        said = [l for l in out.getvalue().splitlines() if l.startswith("注意，") and ("行" in l)]
        text = "\n".join(said)
        line = self.read("text").split("\n").index('    <div class="mix">散在外面的字<p>里面一段</p></div>') + 1
        self.assertIn(f"注意，02-text.html 第 {line} 行：<div>「散在外面的字里面一段」 里字和别的块混在一起", text)
        self.assertIn(f"02-text.html 第 {line + 1} 行：<p>「用了老标签」 里的 <font> 不是约定里的行内标签", text)
        self.assertIn(f"02-text.html 第 {line + 2} 行：<p>「行高没写数值」 的行高写成了 normal", text)
        self.assertIn(f"02-text.html 第 {line + 3} 行：<p>「合计 undefined 万，同…」 里有 undefined", text)
        self.assertIn("没写结束标签，这一段在页面上改不了", text)
        self.assertIn("03-table.html 第 6 行：<td>「合并的格子」 合并了格子", text)
        self.assertIn("注意，theme.css 里有行高写成了 normal", text)
        self.assertEqual(len([l for l in said if "02-text.html" in l]), 5)

    def test_clean_sample_pages_report_nothing(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.build.main([])
        self.assertNotIn(" 行：", out.getvalue())

    def test_marked_element_left_open_and_bad_chart_stop_the_build_and_name_the_file(self):
        good = self.read("text")
        self.swap("text", "<li>列表用 ul 和 li 写，转出来是带项目符号的段落</li>", '<li data-for="internal">只给内部的一条，没闭合')
        with self.assertRaises(SystemExit) as ctx, contextlib.redirect_stdout(io.StringIO()):
            self.build.main([])
        self.assertIn("02-text.html", str(ctx.exception))
        self.file("text").write_text(good, encoding="utf-8")
        self.swap("chart", '"type":"column"', '"type":"柱子"')
        with self.assertRaises(SystemExit) as ctx, contextlib.redirect_stdout(io.StringIO()):
            self.build.main([])
        self.assertIn("04-chart.html", str(ctx.exception))

    def test_an_edit_reports_only_what_it_newly_brings(self):
        self.swap("text", "    <ul style=\"position:absolute;left:0;top:240px;width:100%\">", "    <p>原来就有 undefined</p>\n    <ul style=\"position:absolute;left:0;top:240px;width:100%\">")
        before = self.read("text")
        self.change("text", ZH, "不用图片或符号字符冒充项目符号", "合计 NaN 万")
        self.assertEqual(self.edit.new_warnings("02-text.html", before, self.read("text")), ["<li>「合计 NaN 万」 里有 NaN，多半是生成页面时漏了数"])


class FontCache(DeckCase):
    FONT = Path("/System/Library/Fonts/Supplemental/Arial.ttf")

    def test_same_characters_are_not_subset_twice(self):
        try:
            from fontTools import subset
        except ImportError:
            self.skipTest("没装 fonttools")
        if not self.FONT.is_file():
            self.skipTest("这台电脑上没有拿来试的字体")
        self.build.FONT_CACHE = self.tmp / "字体缓存"
        chars = {ord(c) for c in "Hello"}
        first = self.build.subset_font(self.FONT, chars)
        real = subset.Subsetter
        self.addCleanup(setattr, subset, "Subsetter", real)

        def boom(*a, **k):
            raise AssertionError("又截了一次")

        subset.Subsetter = boom
        self.assertEqual(self.build.subset_font(self.FONT, chars), first)
        with self.assertRaises(AssertionError):
            self.build.subset_font(self.FONT, chars | {ord("W")})


class Served(DeckCase):
    def setUp(self):
        super().setUp()
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.proc = subprocess.Popen([sys.executable, "-I", "skeleton/serve.py", "--lan", "--port", str(self.port)], cwd=self.deck,
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        self.addCleanup(self.stop)
        lines = [self.proc.stdout.readline() for _ in range(2)]
        m = re.search(r"http://([\d.]+):\d+/", lines[1]) if "其他设备" in lines[1] else None
        self.lan = m.group(1) if m else None

    def stop(self):
        self.proc.terminate()
        self.proc.wait(timeout=10)
        self.proc.stdout.close()

    def call(self, path, body=None, host="127.0.0.1", kind="application/json"):
        req = urllib.request.Request(f"http://{host}:{self.port}{path}", data=None if body is None else json.dumps(body).encode(),
                                     headers={} if body is None else {"Content-Type": kind}, method="GET" if body is None else "POST")
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def payload(self, new):
        section = self.shown("text", ZH)
        at, _ = self.page_at(section, self.find(section, "不用图片或符号字符冒充项目符号")[0])
        return {"by": "小王", "edits": [{"page": "text", "lang": ZH, "at": at, "html": new}]}

    def test_save_swaps_the_page_and_rebuilds_in_the_background(self):
        _, first = self.call("/api/mtime")
        self.assertIsNone(first["tokens"])
        code, out = self.call("/api/save", self.payload("页面上改的"))
        self.assertEqual(code, 200)
        self.assertEqual((out["saved"], out["failed"]), ([0], []))
        change = self.call("/api/changes")[1]["changes"][0]
        self.assertEqual(change["by"], "小王")
        self.assertIn('data-t>页面上改的</li>', out["pages"]["text"]["secs"][ZH])
        self.assertIn("<li>页面上改的</li>", self.read("text"))
        for _ in range(100):
            _, now = self.call("/api/mtime")
            if now["mtime"] != first["mtime"]:
                break
            time.sleep(0.1)
        self.assertEqual(now["tokens"], [out["token"]])
        self.assertEqual(now["error"], "")
        self.assertIn('data-t>页面上改的</li>', (self.deck / "index.html").read_text(encoding="utf-8"))
        code, back = self.call("/api/undo", {"id": change["id"]})
        self.assertEqual(code, 200)
        self.assertIn("<li>不用图片或符号字符冒充项目符号</li>", self.read("text"))
        self.assertEqual(self.call("/api/changes")[1]["changes"], [])

    def test_comments_and_replies_live_in_separate_files(self):
        section = self.shown("text", ZH)
        at, _ = self.page_at(section, self.find(section, "不用图片或符号字符冒充项目符号")[0])
        thread = {"id": "mabc", "kind": "el", "lang": ZH, "quote": "", "at": at, "msgs": [{"by": "小王", "ts": "2026-01-01T00:00:00Z", "text": "换个说法"}]}
        state = {"v": 2, "deck": "", "choices": {}, "all": [], "pages": {"text": {"marks": [thread]}}}
        replies = {"mabc": [{"by": "AI", "ts": "2026-01-01T01:00:00Z", "text": "改了"}]}
        (self.deck / "review").mkdir(exist_ok=True)
        (self.deck / "review" / "replies.json").write_text(json.dumps(replies, ensure_ascii=False), encoding="utf-8")
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}/api/review", data=json.dumps({"state": state, "md": "# 批注\n"}).encode(),
                                     headers={"Content-Type": "application/json"}, method="PUT")
        with urllib.request.urlopen(req, timeout=30) as r:
            self.assertEqual(r.status, 200)
        code, out = self.call("/api/review")
        self.assertEqual(code, 200)
        self.assertEqual(out["state"], state)
        self.assertEqual(out["replies"], replies)
        self.assertEqual(out["where"], {"mabc": at["e"]})
        self.assertEqual(json.loads((self.deck / "review" / "replies.json").read_text(encoding="utf-8")), replies)

    def test_a_tab_holding_old_comments_cannot_overwrite_newer_ones(self):
        def put(state, rev):
            req = urllib.request.Request(f"http://127.0.0.1:{self.port}/api/review", data=json.dumps({"state": state, "md": "", "rev": rev}).encode(),
                                         headers={"Content-Type": "application/json"}, method="PUT")
            try:
                with urllib.request.urlopen(req, timeout=30) as r:
                    return r.status, json.loads(r.read())
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read())

        def state(*ids):
            return {"v": 2, "deck": "", "choices": {}, "all": [{"id": i, "kind": "deck", "msgs": []} for i in ids], "pages": {}}

        opened = self.call("/api/review")[1]["rev"]
        self.assertEqual(self.call("/api/mtime")[1]["review"], opened)
        code, out = put(state("a"), opened)
        self.assertEqual(code, 200)
        self.assertEqual(self.call("/api/mtime")[1]["review"], out["rev"])
        self.assertNotEqual(out["rev"], opened)
        code, _ = put(state("b"), opened)
        self.assertEqual(code, 409)
        self.assertEqual(self.call("/api/review")[1]["state"], state("a"))
        code, _ = put(state("a", "b"), out["rev"])
        self.assertEqual(code, 200)
        self.assertEqual(self.call("/api/review")[1]["state"], state("a", "b"))

    def test_the_old_comments_file_is_kept_when_the_page_rewrites_it(self):
        def put(state):
            req = urllib.request.Request(f"http://127.0.0.1:{self.port}/api/review", data=json.dumps({"state": state, "md": ""}).encode(),
                                         headers={"Content-Type": "application/json"}, method="PUT")
            urllib.request.urlopen(req, timeout=30).close()

        review = self.deck / "review"
        put({"v": 2, "deck": "", "choices": {}, "all": [], "pages": {}})
        self.assertFalse((review / "comments.v1.json").exists())
        old = '{"deck": "整体意见", "choices": {}, "pages": {"text": {"status": "revise", "note": "", "marks": []}}}'
        (review / "comments.json").write_text(old, encoding="utf-8")
        put({"deck": "整体意见改了", "choices": {}, "pages": {}})
        self.assertFalse((review / "comments.v1.json").exists())
        (review / "comments.json").write_text(old, encoding="utf-8")
        put({"v": 2, "deck": "", "choices": {}, "all": [{"id": "m1"}], "pages": {}})
        self.assertEqual((review / "comments.v1.json").read_text(encoding="utf-8"), old)
        put({"v": 2, "deck": "", "choices": {}, "all": [], "pages": {}})
        self.assertEqual((review / "comments.v1.json").read_text(encoding="utf-8"), old)

    def test_conflict_comes_back_with_current_content(self):
        body = self.payload("我打的字")
        self.swap("text", "<li>不用图片或符号字符冒充项目符号</li>", "<li>AI 改了</li>")
        code, out = self.call("/api/save", body)
        self.assertEqual(code, 200)
        self.assertEqual(out["saved"], [])
        self.assertEqual((out["failed"][0]["i"], out["failed"][0]["current"]["html"]), (0, "AI 改了"))
        self.assertIsNone(out["token"])
        self.assertIn('data-t>AI 改了</li>', out["pages"]["text"]["secs"][ZH])
        self.assertIn("<li>AI 改了</li>", self.read("text"))

    def test_one_save_writes_several_places_in_several_pages(self):
        text, table = self.shown("text", ZH), self.shown("table", ZH)
        first, _ = self.page_at(text, self.find(text, "不用图片或符号字符冒充项目符号")[0])
        cell, _ = self.page_at(table, self.find(table, "表格")[0])
        gone = dict(first, text="文件里早就没有的一段", before="", after="")
        code, out = self.call("/api/save", {"by": "小王", "edits": [
            {"page": "text", "lang": ZH, "at": first, "html": "第一处"},
            {"page": "table", "lang": ZH, "at": cell, "html": "第二处"},
            {"page": "table", "lang": ZH, "notes": True, "text": "", "html": "<p>新讲稿</p>"},
            {"page": "text", "lang": ZH, "at": gone, "html": "写不进去的"},
            {"page": "没有这一页", "lang": ZH, "at": first, "html": "x"}]})
        self.assertEqual(code, 200)
        self.assertEqual(out["saved"], [0, 1, 2])
        self.assertEqual([f["i"] for f in out["failed"]], [3, 4])
        self.assertEqual(sorted(out["pages"]), ["table", "text"])
        self.assertIn("<li>第一处</li>", self.read("text"))
        self.assertIn("第二处", self.read("table"))
        self.assertIn("<p>新讲稿</p>", self.read("table"))
        self.assertEqual(sorted(c["what"] for c in self.call("/api/changes")[1]["changes"]), ["改字", "改字", "改讲稿"])

    def test_a_build_by_someone_else_is_not_tagged_as_ours(self):
        self.call("/api/mtime")
        self.swap("table", "<td>表格</td>", "<td>AI 改的</td>")
        _, first = self.call("/api/mtime")
        code, out = self.call("/api/save", self.payload("页面上改的"))
        for _ in range(100):
            _, now = self.call("/api/mtime")
            if now["mtime"] != first["mtime"]:
                break
            time.sleep(0.1)
        self.assertIsNone(now["tokens"])

    def test_other_devices_can_look_but_not_edit(self):
        if not self.lan or self.lan.startswith("127."):
            self.skipTest("这台电脑现在没有局域网地址")
        before = self.read("text")
        self.assertEqual(self.call("/api/mtime", host=self.lan)[0], 200)
        self.assertFalse(self.call("/api/changes", host=self.lan)[1]["local"])
        self.assertTrue(self.call("/api/changes")[1]["local"])
        for path, body in (("/api/save", self.payload("别的设备改的")), ("/api/undo", {"id": "e1"}), ("/api/replace", {"find": "PPT", "to": "x", "write": True})):
            code, out = self.call(path, body, host=self.lan)
            self.assertEqual(code, 403, path)
        self.assertEqual(self.read("text"), before)

    def test_requests_another_web_page_could_send_are_refused(self):
        before = self.read("text")
        code, _ = self.call("/api/save", self.payload("别的网页发来的"), kind="text/plain")
        self.assertEqual(code, 415)
        self.assertEqual(self.read("text"), before)

    def test_replace_lists_first_then_writes(self):
        code, listed = self.call("/api/replace", {"find": "PPT", "to": "幻灯片", "langs": [ZH]})
        self.assertEqual(code, 200)
        self.assertTrue(listed["hits"])
        self.assertIsNone(listed["mtime"])
        self.assertIn("转成 PPT 就是原生表格", self.read("table"))
        code, done = self.call("/api/replace", {"find": "PPT", "to": "幻灯片", "langs": [ZH], "write": True})
        self.assertEqual(done["hits"], listed["hits"])
        self.assertEqual(done["mtime"], self.call("/api/mtime")[1]["mtime"])
        self.assertIn("转成 幻灯片 就是原生表格", (self.deck / "index.html").read_text(encoding="utf-8"))
        code, back = self.call("/api/undo", {"batch": done["batch"]})
        self.assertEqual((back["undone"], back["left"]), (len(done["hits"]), []))
        self.assertIn("转成 PPT 就是原生表格", self.read("table"))


if __name__ == "__main__":
    unittest.main()
