import contextlib
import io
import json
import os
import shutil
import subprocess
import time
import unittest
from unittest import mock

import test_edit as base

ZH, EN = base.ZH, base.EN


class Pages(base.DeckCase):
    def setUp(self):
        super().setUp()
        self.ops = self.edit.pageops
        self.archive = self.build.archive

    def files(self):
        return self.ops.files_now()

    def names(self):
        return [self.ops.page_name(f) for f in self.files()]

    def want(self):
        out = []
        for f in self.files():
            text = self.ops.read(f)
            out.append({"name": self.ops.page_name(f), "hidden": self.ops.hidden_of(text), "for": self.ops.for_of(text), "from": None})
        return out

    def entry(self, want, name):
        return next(w for w in want if w["name"] == name)

    def save(self, want, base=None, was=None):
        return self.edit.save_pages(self.cfg(), self.files() if base is None else base, self.want() if was is None else was, want)

    def refused(self, want, base=None, was=None):
        with self.assertRaises(self.edit.Conflict) as e:
            self.save(want, base, was)
        return str(e.exception)

    def records(self):
        return self.edit.records()

    def undo(self, kind):
        return self.edit.undo(self.cfg(), next(c["id"] for c in reversed(self.records()) if c["kind"] == kind))

    def built(self, vid=None):
        with contextlib.redirect_stdout(io.StringIO()):
            return self.build.assemble(self.cfg(), vid)[1]["shown"]

    def sources(self):
        return {p.name: p.read_bytes() for p in (self.deck / "pages").iterdir()}

    def at_of(self, page, lang, tag, cls=None, nth=0):
        section = self.shown(page, lang)
        top = next(c for c in self.tree.tree(section).children if not isinstance(c, str))
        hits = [int(dict(n.attrs)["data-e"]) for n in top.walk() if "data-e" in dict(n.attrs) and n.tag == tag and (cls is None or cls in n.classes())]
        return self.page_at(section, hits[nth])[0]


class Numbers(Pages):
    def test_renumbering_keeps_separators_pads_and_adds_a_number_where_missing(self):
        order = ["cover", "plan", "text", "new"]
        files = {"cover": "01-cover.html", "plan": "7_plan.html", "text": "text.html", "new": None}
        self.assertEqual(self.ops.renumber(order, files), {"cover": "01-cover.html", "plan": "02_plan.html", "text": "03-text.html", "new": "04-new.html"})
        many = [f"p{k}" for k in range(100)]
        self.assertEqual(self.ops.renumber(many, {})["p0"], "001-p0.html")

    def test_text_only_saves_do_not_touch_file_names(self):
        os.rename(self.deck / "pages" / "03-table.html", self.deck / "pages" / "08-table.html")
        self.assertEqual(self.save(self.want()), {"files": self.files(), "made": set(), "changed": False})
        self.assertIn("08-table.html", self.files())


class Hide(Pages):
    def test_hiding_writes_the_head_line_leaves_every_version_a_page_short_and_undo_puts_it_back(self):
        before = {v: len(self.built(v)) for v in ("internal", "external", "presenter")}
        text_before = self.read("table")
        want = self.want()
        self.entry(want, "table")["hidden"] = True
        self.save(want)
        self.assertTrue(self.read("table").startswith("<!-- hidden -->\n<section"))
        self.assertEqual({v: len(self.built(v)) for v in before}, {v: n - 1 for v, n in before.items()})
        self.assertEqual(self.records()[-1]["kind"], "hide")
        self.assertEqual(self.files()[2], "03-table.html")
        self.undo("hide")
        self.assertEqual(self.read("table"), text_before)
        self.assertEqual(self.records(), [])

    def test_a_hidden_page_missing_a_language_cannot_be_shown(self):
        path = self.deck / "pages" / "06-backup.html"
        text = path.read_text(encoding="utf-8")
        path.write_text(text[: text.index('<section class="slide" lang="en"')], encoding="utf-8")
        want = self.want()
        self.entry(want, "backup")["hidden"] = False
        self.assertEqual(self.refused(want), "这一页没有英文，取消隐藏以后整份稿子拼不出来，先让 AI 补上")

    def test_page_operations_wait_until_two_pages_stop_sharing_a_name(self):
        shutil.copy(self.deck / "pages" / "06-backup.html", self.deck / "pages" / "07-text.html")
        want = self.want()
        want[0]["hidden"] = True
        self.assertEqual(self.refused(want), "第 2 页和第 7 页都叫 text，先改掉一个名字")
        with self.assertRaises(self.edit.Conflict):
            self.edit.page_file("text")

    def test_hiding_every_page_one_version_can_see_is_refused(self):
        want = self.want()
        for w in want:
            w["hidden"] = True
        self.assertIn("一页都不剩", self.refused(want))

    def test_marking_the_whole_page_writes_the_head_and_undo_takes_it_off(self):
        text_before = self.read("chart")
        want = self.want()
        self.entry(want, "chart")["for"] = ["internal"]
        self.save(want)
        self.assertTrue(self.read("chart").startswith("<!-- for: internal -->\n<section"))
        self.assertNotIn("chart", self.built("external"))
        self.assertEqual(self.records()[-1]["label"], "整页只给自己人")
        self.undo("page-for")
        self.assertEqual(self.read("chart"), text_before)


class Delete(Pages):
    def test_a_deleted_page_comes_back_from_its_record_after_its_neighbour_even_after_a_reorder(self):
        table = (self.deck / "pages" / "03-table.html").read_bytes()
        want = [w for w in self.want() if w["name"] != "table"]
        self.save(want)
        self.assertEqual(self.names(), ["cover", "text", "chart", "group", "backup"])
        self.assertEqual(self.files()[2], "03-chart.html")
        want = self.want()
        want.insert(0, want.pop(1))
        self.save(want)
        self.assertEqual(self.names(), ["text", "cover", "chart", "group", "backup"])
        self.undo("delete")
        self.assertEqual(self.names(), ["text", "table", "cover", "chart", "group", "backup"])
        self.assertEqual((self.deck / "pages" / "02-table.html").read_bytes(), table)

    def test_the_last_page_cannot_go(self):
        self.assertIn("至少要留一页", self.refused([]))

    def test_without_an_archive_pages_are_not_deleted(self):
        shutil.rmtree(self.deck / ".git")
        subprocess.run(["git", "init", "-q"], cwd=self.tmp, check=True)
        want = [w for w in self.want() if w["name"] != "table"]
        self.assertEqual(self.refused(want), "这份稿子留不了存档，删了就找不回来。先用隐藏；要能删，在稿子目录里跑一次 git init")

    def test_a_deleted_page_comes_back_from_the_archive_byte_for_byte_in_its_place(self):
        self.swap("table", "<td>", "<td>手改了没拼 ")
        table = (self.deck / "pages" / "03-table.html").read_bytes()
        self.archive.keep(self.archive.KEPT_BEFORE_PAGE_OPS)
        kept = self.archive.timeline()[0]["id"]
        self.save([w for w in self.want() if w["name"] != "table"])
        self.assertNotIn("table", self.names())
        self.archive.keep("page-save")
        newest = self.archive.timeline()[0]
        self.assertEqual((newest["pages"], newest["reordered"]), (["table"], False))
        self.assertEqual(self.ops.bring_back(kept, "table"), ["pages/03-table.html"])
        self.assertEqual((self.deck / "pages" / "03-table.html").read_bytes(), table)
        self.assertEqual(self.names(), ["cover", "text", "table", "chart", "group", "backup"])
        self.assertEqual(self.ops.deleted_in(kept, self.records()), [])
        with self.assertRaises(self.edit.Conflict) as e:
            self.ops.bring_back(kept, "table")
        self.assertEqual(str(e.exception), "现在有一页也叫 table，先改掉那一页的名字或删掉它")

    def test_a_deleted_page_whose_name_was_taken_again_is_still_offered_back(self):
        self.archive.keep(self.archive.KEPT_BEFORE_PAGE_OPS)
        kept = self.archive.timeline()[0]["id"]
        self.save([w for w in self.want() if w["name"] != "table"])
        self.assertEqual(self.ops.deleted_in(kept, self.records()), ["table"])
        want = self.want()
        want.append({"name": "page", "hidden": False, "for": None, "from": {"blank": True}})
        self.save(want)
        os.rename(self.deck / "pages" / "06-page.html", self.deck / "pages" / "06-table.html")
        self.assertEqual(self.ops.deleted_in(kept, self.records()), ["table"])
        with self.assertRaises(self.edit.Conflict) as e:
            self.ops.bring_back(kept, "table")
        self.assertEqual(str(e.exception), "现在有一页也叫 table，先改掉那一页的名字或删掉它")
        self.assertEqual(self.ops.deleted_in(kept, []), [])


class Order(Pages):
    def test_moving_a_page_only_renames_and_the_archive_says_so(self):
        contents = {self.ops.page_name(f): self.ops.read(f) for f in self.files()}
        self.archive.keep("build")
        want = self.want()
        want.insert(3, want.pop(1))
        self.save(want)
        self.assertEqual(self.files(), ["01-cover.html", "02-table.html", "03-chart.html", "04-text.html", "05-group.html", "06-backup.html"])
        self.assertEqual({self.ops.page_name(f): self.ops.read(f) for f in self.files()}, contents)
        self.archive.keep("page-save")
        newest = self.archive.timeline()[0]
        self.assertEqual((newest["pages"], newest["other"], newest["reordered"]), ([], [], True))
        self.assertEqual(self.records()[-1]["label"], "调了顺序：挪了 text")

    def test_dragging_the_same_page_twice_is_one_record_and_undo_puts_the_order_back(self):
        order = self.names()
        want = self.want()
        want.insert(2, want.pop(1))
        self.save(want)
        want = self.want()
        want.insert(3, want.pop(2))
        self.save(want)
        self.assertEqual([c["kind"] for c in self.records()], ["reorder"])
        self.undo("reorder")
        self.assertEqual(self.names(), order)

    def test_several_pages_moved_to_the_front_keep_their_order(self):
        want = self.want()
        moved = [want[1], want[3], want[4]]
        rest = [w for w in want if w not in moved]
        self.save(moved + rest)
        self.assertEqual(self.names(), ["text", "chart", "group", "cover", "table", "backup"])

    def test_a_save_made_on_a_list_that_has_changed_since_is_refused_and_says_what_changed(self):
        base = self.files()
        (self.deck / "pages" / "09-extra.html").write_text(self.read("text"), encoding="utf-8")
        want = self.want()[:6]
        want.insert(0, want.pop(1))
        self.assertEqual(self.refused(want, base), "稿子的页在这期间变了（多了 extra），页面操作没存。新页上的字先复制出来或写成意见，再重新载入")

    def test_a_page_hidden_or_marked_elsewhere_since_loading_is_not_written_back(self):
        was = self.want()
        before = self.sources()
        for name, line in (("table", "<!-- hidden -->\n"), ("chart", "<!-- for: internal -->\n")):
            path = self.deck / "pages" / next(f for f in self.files() if self.ops.page_name(f) == name)
            path.write_text(line + path.read_text(encoding="utf-8"), encoding="utf-8")
        changed = self.sources()
        want = [dict(w) for w in was]
        want.insert(0, want.pop(1))
        message = self.refused(want, was=was)
        self.assertIn("table 隐藏了", message)
        self.assertIn("chart 改了给谁看", message)
        self.assertEqual(self.sources(), changed)
        self.assertNotEqual(changed, before)

    def test_a_failure_while_renaming_puts_every_file_back(self):
        before = self.sources()
        want = self.want()
        want.insert(0, want.pop(2))
        real = self.ops.rename_files

        def halfway(moves):
            real(moves[:1])
            raise OSError(5, "磁盘出错")

        with mock.patch.object(self.ops, "rename_files", halfway):
            message = self.refused(want)
        self.assertIn("「改文件名的数字」这一步没做成", message)
        self.assertEqual(self.sources(), before)
        self.assertEqual(self.records(), [])


class NewPages(Pages):
    def test_a_copy_goes_after_its_page_with_edits_made_before_saving_and_undo_removes_it(self):
        text = self.read("text")
        want = self.want()
        want.insert(2, {"name": "text-2", "hidden": False, "for": None, "from": {"copy": "text"}})
        out = self.save(want)
        self.assertEqual(out["made"], {"text-2"})
        self.assertEqual(self.files()[2], "03-text-2.html")
        at, _ = self.page_at(self.shown("text-2", ZH), self.find(self.shown("text-2", ZH), "不用图片或符号字符冒充项目符号")[0])
        self.edit.save_many(self.cfg(), [{"page": "text-2", "lang": ZH, "at": at, "html": "复制出来的页上改的"}])
        self.edit.settle_new_pages(self.cfg(), out["made"])
        self.assertIn("复制出来的页上改的", self.read("text-2"))
        self.assertEqual(self.read("text"), text)
        self.assertEqual([c["kind"] for c in self.records()], ["copy"])
        self.undo("copy")
        self.assertNotIn("text-2", self.names())
        self.assertEqual(self.files()[2], "03-table.html")

    def test_a_blank_page_has_an_empty_slide_per_language(self):
        want = self.want()
        want.insert(1, {"name": "page", "hidden": False, "for": None, "from": {"blank": True}})
        self.save(want)
        self.assertEqual(self.read("page"), '<section class="slide" lang="zh-Hans">\n</section>\n\n<section class="slide" lang="en">\n</section>\n')
        self.assertIn("page", self.built("external"))

    def test_names_once_used_stay_taken(self):
        want = self.want()
        want.insert(2, {"name": "text-2", "hidden": False, "for": None, "from": {"copy": "text"}})
        self.save(want)
        self.archive.keep("build")
        self.save([w for w in self.want() if w["name"] != "text-2"])
        self.assertIn("text-2", self.ops.names_taken(self.records()))
        want = self.want()
        want.insert(2, {"name": "text-2", "hidden": False, "for": None, "from": {"copy": "text"}})
        self.assertEqual(self.refused(want), "新页的名字 text-2 已经用过了，重新载入再做")

    def test_undoing_a_change_that_would_empty_a_version_is_refused(self):
        for f in self.files():
            if f not in ("01-cover.html", "02-text.html"):
                (self.deck / "pages" / f).unlink()
        cover = self.deck / "pages" / "01-cover.html"
        cover.write_text("<!-- hidden -->\n" + cover.read_text(encoding="utf-8"), encoding="utf-8")
        want = self.want()
        want[0]["hidden"] = False
        want[1]["for"] = ["internal"]
        self.save(want)
        unhide = next(c["id"] for c in self.records() if c["kind"] == "unhide")
        with self.assertRaises(self.edit.Conflict) as e:
            self.edit.undo(self.cfg(), unhide)
        self.assertIn("「对外」「讲者」就一页都不剩了", str(e.exception))


class Marks(Pages):
    def test_a_block_marked_and_given_back_to_everyone_leaves_the_file_as_it_was(self):
        text = self.read("text")
        at = self.at_of("text", ZH, "ul")
        out = self.edit.save_many(self.cfg(), [{"page": "text", "lang": ZH, "at": at, "for": ["external"], "synced": [EN]}])
        self.assertEqual(out["failed"], [])
        self.assertIn('<ul style="position:absolute;left:0;top:240px;width:100%" data-for="external">', self.read("text"))
        self.assertEqual(self.records()[-1]["sync"], [])
        out = self.edit.save_many(self.cfg(), [{"page": "text", "lang": ZH, "at": self.at_of("text", ZH, "ul"), "for": None}])
        self.assertEqual(self.read("text"), text)
        self.assertEqual(self.records(), [])

    def test_both_languages_of_one_mark_are_undone_together_or_not_at_all(self):
        text = self.read("text")
        self.edit.save_many(self.cfg(), [{"page": "text", "lang": ZH, "at": self.at_of("text", ZH, "ul"), "for": ["internal"], "synced": [EN], "tie": "text|mark|8"},
                                         {"page": "text", "lang": EN, "at": self.at_of("text", EN, "ul"), "for": ["internal"], "synced": [ZH], "tie": "text|mark|8"}])
        zh, en = self.records()
        self.assertEqual((zh["batch"], zh["sync"], en["sync"]), (en["batch"], [], []))
        self.swap("text", 'top:290px;width:100%" data-for="internal"', 'top:300px;width:100%" data-for="internal"')
        with self.assertRaises(self.edit.Conflict) as e:
            self.edit.undo(self.cfg(), zh["id"])
        self.assertEqual(str(e.exception), self.edit.TIED)
        self.assertEqual(len(self.records()), 2)
        self.swap("text", 'top:300px;width:100%" data-for="internal"', 'top:290px;width:100%" data-for="internal"')
        self.edit.undo(self.cfg(), en["id"])
        self.assertEqual((self.read("text"), self.records()), (text, []))

    def test_a_table_row_takes_the_mark(self):
        at = self.at_of("table", ZH, "tr", nth=2)
        self.edit.save_many(self.cfg(), [{"page": "table", "lang": ZH, "at": at, "for": ["internal"]}])
        self.assertIn('<tr data-for="internal"><td>一堆小方块拼的</td>', self.read("table"))
        self.assertNotIn("一堆小方块拼的", "".join(self.build.assemble(self.cfg(), "external")[1]["by_lang"][ZH]))

    def test_marks_do_not_nest_for_different_people_either_way(self):
        self.edit.save_many(self.cfg(), [{"page": "text", "lang": ZH, "at": self.at_of("text", ZH, "ul"), "for": ["external"]}])
        out = self.edit.save_many(self.cfg(), [{"page": "text", "lang": ZH, "at": self.at_of("text", ZH, "li"), "for": ["internal"]}])
        self.assertIn("外面一层已经只给客户看", out["failed"][0]["error"])
        out = self.edit.save_many(self.cfg(), [{"page": "text", "lang": ZH, "at": self.at_of("text", ZH, "div", nth=1), "for": ["internal"]}])
        self.assertEqual(out["failed"], [])
        self.swap("text", ' data-for="internal"', "")
        out = self.edit.save_many(self.cfg(), [{"page": "text", "lang": ZH, "at": self.at_of("text", ZH, "div", "body"), "for": ["internal"]}])
        self.assertIn("里面已经有只给别的类人看的内容", out["failed"][0]["error"])

    def test_a_whole_page_cannot_go_to_people_who_would_lose_a_block_inside_it(self):
        self.edit.save_many(self.cfg(), [{"page": "text", "lang": ZH, "at": self.at_of("text", ZH, "ul"), "for": ["external"]}])
        before = self.read("text")
        want = self.want()
        self.entry(want, "text")["for"] = ["internal"]
        self.assertIn("text 这一页里面已经有只给别的类人看的内容，整页不能再只给自己人", self.refused(want))
        self.entry(want, "text")["for"] = ["external"]
        self.save(want)
        self.assertEqual(self.read("text"), "<!-- for: external -->\n" + before)

    def test_retyping_a_paragraph_with_marked_words_in_it_is_not_written(self):
        self.swap("text", "像这样，第二行从这里开始。", '像这样<span data-for="external">（对外的说法）</span>，第二行从这里开始。')
        section = self.shown("text", ZH)
        hit = [e for e in range(200) if 'data-e="%d"' % e in section and self.page_at(section, e)[0]["tag"] == "p"][1]
        at, _ = self.page_at(section, hit)
        out = self.edit.save_many(self.cfg(), [{"page": "text", "lang": ZH, "at": at, "html": "重新打的一段"}])
        self.assertEqual((out["failed"][0]["error"], out["failed"][0]["current"]), (self.edit.OLD_MARKS, None))

    def test_notes_with_marked_paragraphs_are_not_written(self):
        self.swap("text", "<p>讲者备注写在这里", '<p data-for="external">给客户讲者的话</p>\n    <p>讲者备注写在这里')
        src = self.read("text")
        inner = src[src.index('<aside class="notes">') + len('<aside class="notes">'): src.index("</aside>")]
        out = self.edit.save_many(self.cfg(), [{"page": "text", "lang": ZH, "notes": True, "text": self.edit.plain(inner), "html": "<p>全选重打的讲稿</p>"}])
        self.assertEqual((out["failed"][0]["error"], self.read("text")), (self.edit.OLD_MARKS, src))


class Split(Pages):
    def thread(self, at):
        state = {"v": 2, "pages": {"group": {"marks": [{"id": "m1", "lang": ZH, "kind": "el", "at": at, "quote": ""}]}}}
        (self.deck / "review").mkdir(exist_ok=True)
        (self.deck / "review" / "comments.json").write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")

    def test_a_card_splits_into_two_marked_copies_comments_stay_on_the_first_and_undo_joins_them(self):
        before = self.read("group")
        card = self.at_of("group", ZH, "div", "card")
        third = self.at_of("group", ZH, "div", "card", 2)
        self.thread(third)
        out = self.edit.save_many(self.cfg(), [{"page": "group", "lang": ZH, "at": card, "split": "internal", "synced": [EN], "tie": "group|split|9"},
                                               {"page": "group", "lang": EN, "at": self.at_of("group", EN, "div", "card"), "split": "internal", "synced": [ZH], "tie": "group|split|9"}])
        self.assertEqual(out["failed"], [])
        text = self.read("group")
        self.assertEqual(text.count('class="card" data-ppt="group" style="position:absolute;left:0;top:0;width:564px;height:360px" data-for="internal"'), 2)
        self.assertEqual(text.count('data-for="external"'), 2)
        marks = json.loads((self.deck / "review" / "comments.json").read_text(encoding="utf-8"))["pages"]["group"]["marks"]
        section = self.shown("group", ZH)
        self.assertIn("第三步", self.page_at(section, marks[0]["at"]["e"])[1])
        self.assertEqual([c["sync"] for c in self.records()], [[], []])
        self.edit.undo(self.cfg(), self.records()[0]["id"])
        self.assertEqual((self.read("group"), self.records()), (before, []))

    def test_splitting_is_refused_when_the_look_hangs_on_the_id_or_there_are_three_kinds_of_people(self):
        self.swap("group", 'class="card" data-ppt="group" style="position:absolute;left:0;top:0;', 'id="first" class="card" data-ppt="group" style="position:absolute;left:0;top:0;')
        (self.deck / "theme.css").write_text((self.deck / "theme.css").read_text(encoding="utf-8") + "\n#first{color:red}\n", encoding="utf-8")
        out = self.edit.save_many(self.cfg(), [{"page": "group", "lang": ZH, "at": self.at_of("group", ZH, "div", "card"), "split": "internal"}])
        self.assertEqual(out["failed"][0]["error"], "这一块的样子写在 #first 上，分开会丢样子，写一条批注让 AI 分")
        cfg = self.cfg()
        cfg["versions"] = dict(self.build.DEFAULT_VERSIONS, partner={"name": "合作方", "audience": "partner", "notes": False})
        (self.deck / "deck.json").write_text(json.dumps(cfg, ensure_ascii=False), encoding="utf-8")
        out = self.edit.save_many(self.cfg(), [{"page": "group", "lang": ZH, "at": self.at_of("group", ZH, "div", "card", 1), "split": "internal"}])
        self.assertIn("正好两类人", out["failed"][0]["error"])


class ServedPages(base.Served):
    def files(self):
        return sorted(p.name for p in (self.deck / "pages").glob("*.html"))

    def want(self):
        ops = self.edit.pageops
        return [{"name": ops.page_name(f), "hidden": ops.hidden_of(ops.read(f)), "for": ops.for_of(ops.read(f)), "from": None} for f in self.files()]

    def test_two_saves_in_a_row_with_page_operations_both_land_and_history_undoes_them(self):
        want = self.want()
        want.insert(0, want.pop(1))
        code, out = self.call("/api/save", {"edits": [], "pages": {"base": self.files(), "was": self.want(), "want": want}})
        self.assertEqual((code, out["pagesError"]), (200, ""))
        self.assertEqual(out["files"][0], "01-text.html")
        want = self.want()
        want.insert(1, {"name": "page", "hidden": False, "for": None, "from": {"blank": True}})
        code, out = self.call("/api/save", {"edits": [], "pages": {"base": out["files"], "was": self.want(), "want": want}})
        self.assertEqual((code, out["pagesError"], out["files"][1]), (200, "", "02-page.html"))
        self.assertIn("page", out["pages"])
        kinds = [c["kind"] for c in self.call("/api/changes")[1]["changes"]]
        self.assertEqual(kinds, ["reorder", "new"])
        self.assertTrue(any(a["kept_at"] == "before-page-ops" for a in self.call("/api/archives")[1]["timeline"]))
        for c in reversed(self.call("/api/changes")[1]["changes"]):
            code, back = self.call("/api/undo", {"id": c["id"]})
            self.assertEqual((code, back["reload"]), (200, True))
        self.assertEqual(self.files()[:2], ["01-cover.html", "02-text.html"])
        self.assertIn("text", self.call("/api/pages")[1]["taken"])

    def test_a_refused_page_list_still_saves_text_on_other_pages(self):
        base_files, was = self.files(), self.want()
        (self.deck / "pages" / "09-extra.html").write_text((self.deck / "pages" / "02-text.html").read_text(encoding="utf-8"), encoding="utf-8")
        want = [w for w in self.want() if w["name"] != "extra"]
        want.insert(0, want.pop(1))
        payload = self.payload("别的页照常存")
        payload["pages"] = {"base": base_files, "was": was, "want": want}
        code, out = self.call("/api/save", payload)
        self.assertEqual(code, 200)
        self.assertIn("多了 extra", out["pagesError"])
        self.assertEqual(out["saved"], [0])
        self.assertIsNone(out["files"])

    def test_a_deleted_page_is_listed_and_restored_from_the_archive(self):
        want = [w for w in self.want() if w["name"] != "table"]
        code, out = self.call("/api/save", {"edits": [], "pages": {"base": self.files(), "was": self.want(), "want": want}})
        self.assertEqual(code, 200)
        held = next(a for a in self.call("/api/archives")[1]["timeline"] if a["kept_at"] == "before-page-ops")
        self.assertIn("table", self.call("/api/archive/pages?id=" + held["id"])[1]["pages"])
        code, out = self.call("/api/archive/restore", {"id": held["id"], "page": "table", "deleted": True})
        self.assertEqual((code, out["changed"]), (200, ["pages/03-table.html"]))
        time.sleep(0.2)
        self.assertIn("03-table.html", self.files())


if __name__ == "__main__":
    unittest.main()
