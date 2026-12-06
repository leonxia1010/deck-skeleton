import json
import re

import test_edit as base

ZH = base.ZH
FIRST, SECOND = "列表用 ul 和 li 写，转出来是带项目符号的段落", "不用图片或符号字符冒充项目符号"
LIST = f"    <ul style=\"position:absolute;left:0;top:240px;width:100%\">\n      <li>{FIRST}</li>\n      <li>{SECOND}</li>\n    </ul>\n"


class Arrange(base.DeckCase):
    def all_of(self, page, tag, lang=ZH):
        section = self.shown(page, lang)
        top = next(c for c in self.tree.tree(section).children if not isinstance(c, str))
        return [self.page_at(section, int(dict(n.attrs)["data-e"]))[0] for n in top.walk() if n.tag == tag and "data-e" in dict(n.attrs)]

    def save(self, *edits):
        return self.edit.save_many(self.cfg(), list(edits), "小王")

    def kids(self, page, parent_tag, order, lang=ZH, nth=0):
        return {"page": page, "lang": lang, "at": self.all_of(page, parent_tag, lang)[nth], "kids": order}

    def items(self, lang=ZH):
        return [{"at": at} for at in self.all_of("text", "li", lang)]

    def rows(self):
        return [{"at": at} for at in self.all_of("table", "tr")]

    def changes(self):
        return json.loads((self.deck / "review" / "changes.json").read_text(encoding="utf-8"))

    def test_a_new_item_goes_in_after_its_neighbour_with_the_same_indent_and_nothing_else_moves(self):
        before = self.read("text")
        first, second = self.items()
        out = self.save(self.kids("text", "ul", [first, {"like": first["at"], "html": "新加的<b>一条</b>"}, second]))
        self.assertEqual((out["saved"], out["failed"]), ([0], []))
        self.assertEqual(self.read("text"), before.replace(f"      <li>{FIRST}</li>\n", f"      <li>{FIRST}</li>\n      <li>新加的<b>一条</b></li>\n", 1))
        c = self.changes()[-1]
        self.assertEqual((c["kind"], c["what"], c["label"], c["sync"]), ("kids", "加一条", "加「新加的一条」", ["en"]))
        self.edit.undo(self.cfg(), c["id"])
        self.assertEqual(self.read("text"), before)

    def test_removing_the_first_item_takes_its_line_with_it_and_undo_puts_it_back(self):
        before = self.read("text")
        out = self.save(self.kids("text", "ul", self.items()[1:]))
        self.assertEqual(out["failed"], [])
        self.assertEqual(self.read("text"), before.replace(LIST, f"    <ul style=\"position:absolute;left:0;top:240px;width:100%\">\n      <li>{SECOND}</li>\n    </ul>\n", 1))
        c = self.changes()[-1]
        self.assertEqual((c["what"], c["label"]), ("删一条", f"删「{FIRST[:20]}…」"))
        self.edit.undo(self.cfg(), c["id"])
        self.assertEqual(self.read("text"), before)

    def test_a_removal_made_in_both_languages_is_not_left_to_sync(self):
        zh, en = dict(self.kids("text", "ul", self.items()[1:]), synced=["en"]), dict(self.kids("text", "ul", self.items("en")[1:], "en"), synced=[ZH])
        self.assertEqual(self.save(zh, en)["failed"], [])
        self.assertEqual(sorted((c["lang"], c["what"], c["sync"]) for c in self.changes()), [("en", "删一条", []), (ZH, "删一条", [])])

    def test_swapping_two_items_only_swaps_their_lines(self):
        before = self.read("text")
        self.save(self.kids("text", "ul", self.items()[::-1]))
        self.assertEqual(self.read("text"), before.replace(LIST, f"    <ul style=\"position:absolute;left:0;top:240px;width:100%\">\n      <li>{SECOND}</li>\n      <li>{FIRST}</li>\n    </ul>\n", 1))
        self.assertEqual((self.changes()[-1]["what"], self.changes()[-1]["label"]), ("调顺序", "调了顺序"))

    def test_a_list_cannot_be_emptied_and_the_same_order_writes_nothing(self):
        before = self.read("text")
        self.assertEqual(len(self.save(self.kids("text", "ul", []))["failed"]), 1)
        self.assertEqual(self.save(self.kids("text", "ul", self.items())), {"files": [], "saved": [0], "failed": []})
        self.assertEqual(self.read("text"), before)
        self.assertFalse((self.deck / "review" / "changes.json").exists())

    def test_an_empty_new_item_is_refused(self):
        first, second = self.items()
        out = self.save(self.kids("text", "ul", [first, second, {"like": second["at"], "html": " <br>"}]))
        self.assertEqual(len(out["failed"]), 1)
        self.assertIn("空的", out["failed"][0]["error"])

    def test_only_items_paragraphs_and_rows_can_be_added(self):
        before = self.read("text")
        paragraphs = [{"at": at} for at in self.all_of("text", "p") if at["text"] != "页脚带放出处和口径。"]
        blocks = [{"at": self.all_of("text", "div")[1]}, {"at": self.all_of("text", "ul")[0]}]
        self.assertEqual(len(self.save(self.kids("text", "div", blocks + [{"like": blocks[1]["at"], "html": "x"}]))["failed"]), 1)
        self.assertEqual(self.read("text"), before)
        self.assertEqual(self.save(self.kids("text", "div", [paragraphs[0], {"like": paragraphs[0]["at"], "html": "中间加一段"}], nth=1))["failed"], [])
        after = self.read("text")
        self.assertIn("自己折行。</p>\n      <p>中间加一段</p>\n    </div>", after)
        self.assertNotIn("要在固定位置断行", after.split('lang="en"')[0])
        self.assertEqual(self.changes()[-1]["what"], "改段落")

    def test_a_whole_block_is_removed_with_its_lines_and_undo_puts_it_back(self):
        before = self.read("text")
        en_before = before.split('lang="en"')[1]
        block = before.split("  <div class=\"body\">\n", 1)[1].split(LIST, 1)[0]
        out = self.save(self.kids("text", "div", [{"at": self.all_of("text", "ul")[0]}]))
        self.assertEqual(out["failed"], [])
        self.assertEqual(self.read("text"), before.replace(block, "", 1))
        self.assertEqual(self.read("text").split('lang="en"')[1], en_before)
        c = self.changes()[-1]
        self.assertEqual((c["what"], c["label"][:13], c["sync"]), ("删一样", "删「这一段是一个独立的 p", ["en"]))
        self.edit.undo(self.cfg(), c["id"])
        self.assertEqual(self.read("text"), before)

    def test_two_cards_go_in_one_save_and_the_one_left_stays_as_written(self):
        before = self.read("group")
        cards = [{"at": at} for at in self.all_of("group", "div")[1:]]
        zh = before.split('lang="en"')[0]
        kept = zh[zh.index("    <div class=\"card\" data-ppt=\"group\" style=\"position:absolute;left:603px"):]
        kept = kept[:kept.index("</div>\n") + 7]
        self.assertEqual(self.save(self.kids("group", "div", cards[1:2]))["failed"], [])
        after = self.read("group")
        self.assertEqual(after.split('lang="en"')[1], before.split('lang="en"')[1])
        self.assertIn("  <div class=\"body\">\n" + kept + "  </div>", after.split('lang="en"')[0])
        self.assertEqual(after.split('lang="en"')[0].count("class=\"card\""), 1)
        self.assertEqual(self.changes()[-1]["what"], "删 2 样")

    def test_the_content_area_can_be_emptied_and_undo_puts_everything_back(self):
        before = self.read("group")
        self.assertEqual(self.save(self.kids("group", "div", []))["failed"], [])
        after = self.read("group")
        self.assertIn("  <div class=\"body\">\n  </div>", after.split('lang="en"')[0])
        self.assertEqual(after.split('lang="en"')[1], before.split('lang="en"')[1])
        self.assertEqual(self.changes()[-1]["what"], "删 3 样")
        self.edit.undo(self.cfg(), self.changes()[-1]["id"])
        self.assertEqual(self.read("group"), before)

    def test_a_picture_in_its_own_frame_is_named_as_a_picture(self):
        self.swap("text", LIST, LIST + '    <div style="position:absolute;left:0;top:400px;width:200px"><img src="assets/mark.svg" alt=""></div>\n')
        before = self.read("text")
        body = self.all_of("text", "div")[0]
        keep = [{"at": at} for at in self.all_of("text", "div")[1:2]] + [{"at": self.all_of("text", "ul")[0]}]
        self.assertEqual(self.save({"page": "text", "lang": ZH, "at": body, "kids": keep})["failed"], [])
        self.assertNotIn("assets/mark.svg", self.read("text").split('lang="en"')[0])
        self.assertEqual(self.changes()[-1]["label"], "删「一张图」")
        self.edit.undo(self.cfg(), self.changes()[-1]["id"])
        self.assertEqual(self.read("text"), before)

    def test_on_a_chart_page_a_chart_or_a_line_beside_it_is_removed_and_a_chart_moves(self):
        before = self.read("chart")
        body, column, ring = self.all_of("chart", "div")
        cap, src, _ = self.all_of("chart", "p")
        self.assertEqual((body["text"].split(), column["text"]), (["销量，单位：万件", "来源：示例数据，2026", "年", "11", "月"], ""))
        self.assertEqual(self.save(self.kids("chart", "div", [{"at": cap}, {"at": ring}, {"at": src}]))["failed"], [])
        self.assertEqual(self.read("chart"), re.sub(r"\n    <div class=\"chart c1\"[^\n]*", "", before, count=1))
        c = self.changes()[-1]
        self.assertEqual((c["what"], c["label"], c["sync"]), ("删一样", "删「一张图表」", ["en"]))
        self.edit.undo(self.cfg(), c["id"])
        self.assertEqual(self.read("chart"), before)
        body, column, ring = self.all_of("chart", "div")
        self.assertEqual(self.save(self.kids("chart", "div", [{"at": column}, {"at": ring}, {"at": self.all_of("chart", "p")[1]}]))["failed"], [])
        self.assertNotIn("销量，单位：万件", self.read("chart").split('lang="en"')[0])
        self.assertEqual(self.changes()[-1]["label"], "删「销量，单位：万件」")
        out = self.save({"page": "chart", "lang": ZH, "at": self.all_of("chart", "div")[1], "box": {"left": "40px"}},
                        {"page": "chart", "lang": ZH, "at": self.all_of("chart", "p")[0], "html": "来源：内部统计"})
        self.assertEqual(out["failed"], [])
        zh = self.read("chart").split('lang="en"')[0]
        self.assertIn('<div class="chart c1" data-chart=\'{"type":"column","categories":["甲","乙","丙"],"series":[{"name":"示例数据","values":[10,20,30]}],"highlight":["丙"]}\' style="left:40px"></div>', zh)
        self.assertIn('<p class="src">来源：内部统计</p>', zh)
        for c in reversed(self.changes()):
            self.edit.undo(self.cfg(), c["id"])
        self.assertEqual(self.read("chart"), before)

    def test_speaker_notes_inside_the_content_area_do_not_stop_a_card_from_being_removed(self):
        self.swap("group", "<h3>标了组的容器</h3>", '<h3>标了组的容器</h3>\n      <aside class="notes"><p>这张卡片的讲稿</p></aside>')
        before = self.read("group")
        body, first, second, third = self.all_of("group", "div")
        self.assertNotIn("讲稿", body["text"])
        self.assertEqual(self.save(self.kids("group", "div", [{"at": first}, {"at": third}]))["failed"], [])
        self.assertNotIn("胶囊和里面的字", self.read("group").split('lang="en"')[0])
        self.assertIn("这张卡片的讲稿", self.read("group"))
        self.edit.undo(self.cfg(), self.changes()[-1]["id"])
        self.assertEqual(self.read("group"), before)

    def test_a_box_cannot_be_emptied_and_the_refusal_says_to_take_the_whole_box(self):
        before = self.read("group")
        out = self.save(self.kids("group", "div", [], nth=1))
        self.assertIn("选中整个框", out["failed"][0]["error"])
        self.assertEqual(self.read("group"), before)

    def test_something_that_is_not_a_child_of_that_box_is_refused(self):
        foot = next(at for at in self.all_of("text", "p") if at["text"] == "页脚带放出处和口径。")
        out = self.save(self.kids("text", "ul", self.items() + [{"at": foot}]))
        self.assertEqual(len(out["failed"]), 1)

    def test_retyping_one_item_and_reordering_in_one_save_both_land_and_each_undoes(self):
        before = self.read("text")
        first, second = self.items()
        out = self.save({"page": "text", "lang": ZH, "at": first["at"], "html": "第一条改了"}, self.kids("text", "ul", [second, first, {"like": first["at"], "html": "第三条"}]))
        self.assertEqual((out["saved"], out["failed"]), ([0, 1], []))
        self.assertEqual(self.read("text"), before.replace(LIST, f"    <ul style=\"position:absolute;left:0;top:240px;width:100%\">\n      <li>{SECOND}</li>\n      <li>第一条改了</li>\n      <li>第三条</li>\n    </ul>\n", 1))
        text, kids = sorted(self.changes(), key=lambda c: c["kind"] == "kids")
        self.assertEqual((text["at"]["text"], text["at"]["before"][-len(SECOND):]), ("第一条改了", SECOND))
        self.edit.undo(self.cfg(), kids["id"])
        self.assertEqual(self.read("text"), before.replace(FIRST, "第一条改了", 1))
        self.edit.undo(self.cfg(), text["id"])
        self.assertEqual(self.read("text"), before)

    def test_text_typed_into_an_item_removed_in_the_same_save_is_reported_not_written(self):
        first, second = self.items()
        out = self.save({"page": "text", "lang": ZH, "at": first["at"], "html": "改了又删"}, self.kids("text", "ul", [second]))
        self.assertEqual((out["saved"], [f["i"] for f in out["failed"]]), ([1], [0]))
        self.assertNotIn("改了又删", self.read("text"))

    def test_a_new_row_keeps_the_shape_of_its_neighbour_and_may_be_empty(self):
        before = self.read("table")
        head, one, two = self.rows()
        self.save(self.kids("table", "table", [head, one, {"like": one["at"], "cells": ["甲", "", "丙<i>斜</i>"]}, two, {"like": two["at"], "cells": []}]))
        self.assertEqual(self.read("table"), before.replace(
            "<tr><td>一堆小方块拼的</td><td>看着也像表格</td><td>一堆散的文本框</td></tr>\n",
            "<tr><td>甲</td><td></td><td>丙斜</td></tr>\n      <tr><td>一堆小方块拼的</td><td>看着也像表格</td><td>一堆散的文本框</td></tr>\n      <tr><td></td><td></td><td></td></tr>\n", 1))
        c = self.changes()[-1]
        self.assertEqual((c["what"], c["label"]), ("加 2 行", "加「甲 丙斜」；加「空的一行」"))
        self.edit.undo(self.cfg(), c["id"])
        self.assertEqual(self.read("table"), before)

    def test_an_empty_cell_can_be_typed_into_and_emptied_again(self):
        head, one, two = self.rows()
        self.save(self.kids("table", "table", [head, one, two, {"like": two["at"], "cells": []}]))
        empty = [at for at in self.all_of("table", "td") if not at["text"]]
        self.assertEqual(len(empty), 3)
        self.assertEqual(self.save({"page": "table", "lang": ZH, "at": empty[1], "html": "补上"})["failed"], [])
        self.assertIn("<tr><td></td><td>补上</td><td></td></tr>", self.read("table"))
        filled = next(at for at in self.all_of("table", "td") if at["text"] == "补上")
        self.assertEqual(self.save({"page": "table", "lang": ZH, "at": filled, "html": ""})["failed"], [])
        self.assertIn("<tr><td></td><td></td><td></td></tr>", self.read("table"))
        self.assertEqual(len(self.save({"page": "text", "lang": ZH, "at": self.items()[0]["at"], "html": ""})["failed"]), 1)

    def test_a_copy_of_something_with_blocks_inside_is_taken_from_the_file_as_it_will_be(self):
        self.swap("text", f"<li>{SECOND}</li>", f'<li id="x" class="k"><span class="tag">标</span><ul>\n        <li>里面的</li>\n      </ul></li>')
        first, outer, inner = self.all_of("text", "li")
        out = self.save({"page": "text", "lang": ZH, "at": inner, "html": "里面改了"},
                        self.kids("text", "ul", [{"at": first}, {"at": outer}, {"like": outer, "html": None}]))
        self.assertEqual(out["failed"], [])
        block = '<span class="tag">标</span><ul>\n        <li>里面改了</li>\n      </ul></li>'
        self.assertIn(f'      <li id="x" class="k">{block}\n      <li class="k">{block}\n    </ul>', self.read("text"))

    def test_loose_text_between_the_children_is_left_to_the_ai(self):
        self.swap("text", f"<li>{FIRST}</li>", f"散着的字<li>{FIRST}</li>")
        out = self.save(self.kids("text", "ul", self.items()[::-1]))
        self.assertIn("散着的字", out["failed"][0]["error"])

    def test_comments_and_blank_lines_travel_with_the_item_below_them(self):
        self.swap("text", f"      <li>{SECOND}</li>", f"\n      <!-- 第二条的注 -->\n      <li>{SECOND}</li>")
        self.save(self.kids("text", "ul", self.items()[::-1]))
        self.assertIn(f"    <ul style=\"position:absolute;left:0;top:240px;width:100%\">\n\n      <!-- 第二条的注 -->\n      <li>{SECOND}</li>\n      <li>{FIRST}</li>\n    </ul>", self.read("text"))

    def test_the_other_language_is_untouched_and_the_text_record_says_where(self):
        en_before = self.read("text").split('lang="en"')[1]
        first, second = self.items()
        self.save(self.kids("text", "ul", [first, second, {"like": second["at"], "html": "第三条"}]))
        self.assertEqual(self.read("text").split('lang="en"')[1], en_before)
        md = (self.deck / "review" / "changes.md").read_text(encoding="utf-8")
        self.assertIn(f"- [加一条] {ZH} 加「第三条」，在「{(FIRST + ' ' + SECOND)[:20]}…」里（待同步：en，", md)

    def test_a_later_edit_to_the_added_item_blocks_its_undo_until_it_is_undone_first_and_an_edit_elsewhere_does_not(self):
        before = self.read("text")
        first, second = self.items()
        self.save(self.kids("text", "ul", [first, second, {"like": second["at"], "html": "第三条"}]))
        added = self.changes()[-1]
        self.save({"page": "text", "lang": ZH, "at": self.items()[0]["at"], "html": "后来改的"})
        self.assertNotIn(added["id"], self.edit.listing(self.cfg())["gone"])
        self.save({"page": "text", "lang": ZH, "at": self.items()[2]["at"], "html": "第三条又改了"})
        with self.assertRaises(self.edit.Conflict):
            self.edit.undo(self.cfg(), added["id"])
        self.assertIn(added["id"], self.edit.listing(self.cfg())["gone"])
        self.assertIn(f"（待同步：en，编号 {added['id']}", (self.deck / "review" / "changes.md").read_text(encoding="utf-8"))
        self.edit.undo(self.cfg(), self.changes()[-1]["id"])
        self.edit.undo(self.cfg(), added["id"])
        self.assertEqual(self.read("text"), before.replace(FIRST, "后来改的", 1))
        self.edit.undo(self.cfg(), self.changes()[-1]["id"])
        self.assertEqual(self.read("text"), before)

    def test_a_removed_card_stays_to_sync_and_undoes_after_its_neighbour_is_retyped_and_moved(self):
        before = self.read("group")
        _, first, second, third = self.all_of("group", "div")
        self.save(self.kids("group", "div", [{"at": first}, {"at": third}]))
        cut = self.changes()[-1]
        self.assertEqual(self.save({"page": "group", "lang": ZH, "at": self.all_of("group", "p")[1], "html": "后来改了第三张卡片的字"})["failed"], [])
        self.assertEqual(self.save({"page": "group", "lang": ZH, "at": self.all_of("group", "div")[2], "box": {"left": "900px"}})["failed"], [])
        self.assertNotIn(cut["id"], self.edit.listing(self.cfg())["gone"])
        md = (self.deck / "review" / "changes.md").read_text(encoding="utf-8")
        self.assertIn(f"- [删一样] {ZH} 删「第二步 胶囊和里面的字 只含文字的色块会…」，在", md.split("## 别的改动")[0])
        self.assertIn(f"（待同步：en，编号 {cut['id']}", md)
        self.edit.undo(self.cfg(), cut["id"])
        self.assertEqual(self.read("group"), before.replace(
            '<p>这页的 section 上写了 data-title="center"，别的页跟整稿的默认走。</p>', "<p>后来改了第三张卡片的字</p>", 1).replace("left:1206px", "left:900px", 1))
        for c in reversed(self.changes()):
            self.edit.undo(self.cfg(), c["id"])
        self.assertEqual(self.read("group"), before)

    def test_a_removal_next_to_another_removal_waits_for_that_one_to_be_undone_and_stays_to_sync(self):
        before = self.read("group")
        _, first, second, third = self.all_of("group", "div")
        self.save(self.kids("group", "div", [{"at": first}, {"at": third}]))
        older = self.changes()[-1]
        _, first, third = self.all_of("group", "div")
        self.save(self.kids("group", "div", [{"at": third}]))
        with self.assertRaises(self.edit.Conflict):
            self.edit.undo(self.cfg(), older["id"])
        md = (self.deck / "review" / "changes.md").read_text(encoding="utf-8")
        self.assertNotIn("## 别的改动", md)
        self.assertIn(f"（待同步：en，编号 {older['id']}", md)
        self.edit.undo(self.cfg(), self.changes()[-1]["id"])
        self.edit.undo(self.cfg(), older["id"])
        self.assertEqual(self.read("group"), before)

    def test_one_save_that_removes_a_card_retypes_fills_and_moves_undoes_newest_first_back_to_the_start(self):
        before = self.read("group")
        _, first, second, third = self.all_of("group", "div")
        paragraphs = self.all_of("group", "p")
        out = self.save(self.kids("group", "div", [{"at": second}, {"at": third}]),
                        {"page": "group", "lang": ZH, "at": paragraphs[1], "html": "改过的第二张卡片的字"},
                        {"page": "group", "lang": ZH, "at": third, "box": {"background": "#ffffff"}},
                        {"page": "group", "lang": ZH, "at": second, "box": {"left": "500px"}})
        self.assertEqual(out["failed"], [])
        zh = self.read("group").split('lang="en"')[0]
        self.assertNotIn("标了组的容器", zh)
        self.assertIn("left:500px", zh)
        self.assertIn("<p>改过的第二张卡片的字</p>", zh)
        self.assertIn("height:360px;background:#ffffff", zh)
        self.assertEqual([c["what"] for c in self.changes()], ["改填充", "挪位置", "改字", "删一样"])
        for c in reversed(self.changes()):
            self.edit.undo(self.cfg(), c["id"])
        self.assertEqual(self.read("group"), before)

    def test_reordering_and_retyping_an_item_in_one_save_undoes_newest_first_back_to_the_start(self):
        before = self.read("text")
        first, second = self.items()
        self.save({"page": "text", "lang": ZH, "at": first["at"], "html": "第一条改了"}, self.kids("text", "ul", [second, first]))
        for c in reversed(self.changes()):
            self.edit.undo(self.cfg(), c["id"])
        self.assertEqual(self.read("text"), before)

    def test_a_review_mark_still_points_at_its_sentence_after_items_are_added_and_removed_around_it(self):
        self.swap("text", f"<li>{SECOND}</li>", f"<li>{SECOND}</li>\n      <li>第三条</li>\n      <li>{SECOND}</li>")
        first, second, third, twin = self.all_of("text", "li")
        state = {"pages": {"text": {"marks": [{"id": "m1", "lang": ZH, "kind": "element", "at": third, "quote": "第三条"}, {"id": "m2", "lang": ZH, "kind": "element", "at": twin, "quote": SECOND}]}}}
        self.assertEqual(self.edit.resolve_marks(self.cfg(), state), {"m1": third["e"], "m2": twin["e"]})
        self.save(self.kids("text", "ul", [{"at": second}, {"like": second, "html": "插在前面的"}, {"at": third}, {"at": twin}]))
        now = {at["e"]: at["text"] for at in self.all_of("text", "li")}
        found = self.edit.resolve_marks(self.cfg(), state)
        self.assertEqual((now[found["m1"]], now[found["m2"]]), ("第三条", SECOND))
        self.assertEqual(found["m2"], max(now))
