import base64
import json

import test_edit as base

ZH = base.ZH
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")
PNG_URL = "data:image/png;base64," + base64.b64encode(PNG).decode()
JPG_URL = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff\xe0jfif").decode()


class Layout(base.DeckCase):
    def at(self, page, text, tag, lang=ZH):
        section = self.shown(page, lang)
        return self.page_at(section, self.find(section, text, tag)[0])[0]

    def image_at(self, lang=ZH):
        section = self.shown("cover", lang)
        top = next(c for c in self.tree.tree(section).children if not isinstance(c, str))
        e = next(int(dict(n.attrs)["data-e"]) for n in top.walk() if n.tag == "img")
        return self.page_at(section, e)[0]

    def save(self, *edits):
        return self.edit.save_many(self.cfg(), list(edits), "小王")

    def changes(self):
        return json.loads((self.deck / "review" / "changes.json").read_text(encoding="utf-8"))

    def test_moving_writes_only_the_position_into_that_element(self):
        before = self.read("text")
        out = self.save({"page": "text", "lang": ZH, "at": self.at("text", "页脚带放出处和口径。", "p"), "box": {"left": "120px", "top": "300px"}})
        self.assertEqual((out["saved"], out["failed"]), ([0], []))
        after = self.read("text")
        self.assertEqual(after, before.replace('<p class="foot">页脚带放出处和口径。</p>', '<p class="foot" style="left:120px;top:300px">页脚带放出处和口径。</p>', 1))
        self.assertEqual(after.count("left:120px"), 1)
        c = self.changes()[-1]
        self.assertEqual((c["kind"], c["what"], c["label"], c["sync"]), ("box", "挪位置", "横 120，竖 300", ["en"]))

    def test_an_existing_style_keeps_everything_else(self):
        self.swap("text", '<p class="foot">', '<p style="position:absolute; left: 10px;color:red" class="foot">')
        self.save({"page": "text", "lang": ZH, "at": self.at("text", "页脚带放出处和口径。", "p"), "box": {"left": "44px", "width": "500px"}})
        self.assertIn('<p style="position:absolute; left: 44px;color:red;width:500px" class="foot">', self.read("text"))
        self.assertEqual((self.changes()[-1]["what"], self.changes()[-1]["label"]), ("改大小", "横 10→44，宽 500"))

    def test_two_moves_of_one_thing_are_one_change_and_undo_puts_the_file_back(self):
        before = self.read("text")
        self.save({"page": "text", "lang": ZH, "at": self.at("text", "页脚带放出处和口径。", "p"), "box": {"left": "120px", "top": "300px"}})
        self.save({"page": "text", "lang": ZH, "at": self.at("text", "页脚带放出处和口径。", "p"), "box": {"left": "150px"}})
        mine = [c for c in self.changes() if c["kind"] == "box"]
        self.assertEqual([c["label"] for c in mine], ["横 150，竖 300"])
        self.edit.undo(self.cfg(), mine[0]["id"])
        self.assertEqual(self.read("text"), before)

    def test_moving_and_retyping_the_same_block_in_one_save_both_land(self):
        at = self.at("text", "页脚带放出处和口径。", "p")
        out = self.save({"page": "text", "lang": ZH, "at": at, "html": "页脚改过。"}, {"page": "text", "lang": ZH, "at": at, "box": {"top": "900px"}})
        self.assertEqual((out["saved"], out["failed"]), ([0, 1], []))
        self.assertIn('<p class="foot" style="top:900px">页脚改过。</p>', self.read("text"))

    def test_taking_the_position_off_again_puts_the_file_back(self):
        before = self.read("text")
        self.save({"page": "text", "lang": ZH, "at": self.at("text", "页脚带放出处和口径。", "p"), "box": {"left": "120px", "top": "300px"}})
        self.save({"page": "text", "lang": ZH, "at": self.at("text", "页脚带放出处和口径。", "p"), "box": {"left": None, "top": None}})
        self.assertEqual(self.read("text"), before)

    def test_taking_one_value_off_keeps_the_rest_of_the_style(self):
        self.swap("text", '<p class="foot">', '<p style="color:red; left: 10px; top:5px" class="foot">')
        out = self.save({"page": "text", "lang": ZH, "at": self.at("text", "页脚带放出处和口径。", "p"), "box": {"left": None, "top": "8px"}})
        self.assertEqual((out["saved"], out["failed"]), ([0], []))
        self.assertIn('<p style="color:red; top:8px" class="foot">', self.read("text"))
        self.assertEqual(self.changes()[-1]["label"], "横 10→不写，竖 5→8")

    def test_a_width_can_go_back_to_a_share_of_the_body(self):
        self.swap("text", '<p class="foot">', '<p class="foot" style="width:100%">')
        before = self.read("text")
        foot = lambda: self.at("text", "页脚带放出处和口径。", "p")
        self.save({"page": "text", "lang": ZH, "at": foot(), "box": {"width": "900px"}})
        self.assertIn('<p class="foot" style="width:900px">', self.read("text"))
        out = self.save({"page": "text", "lang": ZH, "at": foot(), "box": {"width": "100%"}})
        self.assertEqual(out["failed"], [])
        self.assertEqual(self.read("text"), before)

    def test_a_position_that_is_not_pixels_is_refused(self):
        before = self.read("text")
        for bad in ({"left": "10em"}, {"left": "10px;color:red"}, {"color": "10px"}, {}):
            out = self.save({"page": "text", "lang": ZH, "at": self.at("text", "页脚带放出处和口径。", "p"), "box": bad})
            self.assertEqual(len(out["failed"]), 1, bad)
        self.assertEqual(self.read("text"), before)

    def test_lifting_a_block_out_writes_its_position_and_taking_it_off_puts_the_file_back(self):
        before = self.read("group")
        pill = lambda: self.at("group", "第一步", "span")
        out = self.save({"page": "group", "lang": ZH, "at": pill(), "box": {"position": "absolute", "left": "36px", "top": "37px", "width": "106px"}})
        self.assertEqual((out["saved"], out["failed"]), ([0], []))
        self.assertIn('<span class="pill" style="position:absolute;left:36px;top:37px;width:106px">第一步</span>', self.read("group"))
        self.assertEqual((self.changes()[-1]["what"], self.changes()[-1]["label"]), ("定住位置", "横 36，竖 37，宽 106"))
        self.save({"page": "group", "lang": ZH, "at": pill(), "box": {"position": None, "left": None, "top": None, "width": None}})
        self.assertEqual(self.read("group"), before)

    def test_a_fill_lands_as_a_hex_colour_and_reads_as_a_fill_in_the_history(self):
        before = self.read("group")
        card = lambda: self.at("group", "第二步 胶囊和里面的字 只含文字的色块会合成一个带字的形状，不用另外标。", "div")
        self.save({"page": "group", "lang": ZH, "at": card(), "box": {"background": "rgb(36, 87, 214)"}})
        self.assertEqual(self.read("group"), before.replace("left:603px;top:0;width:564px;height:360px", "left:603px;top:0;width:564px;height:360px;background:#2457d6", 1))
        self.assertEqual((self.changes()[-1]["what"], self.changes()[-1]["label"]), ("改填充", "填充 #2457d6"))
        self.save({"page": "group", "lang": ZH, "at": card(), "box": {"background": "transparent"}})
        self.assertIn("height:360px;background:transparent", self.read("group"))
        self.assertEqual(self.changes()[-1]["label"], "填充 无")
        self.save({"page": "group", "lang": ZH, "at": card(), "box": {"background": "rgba(0, 0, 0, 0.5)"}})
        self.assertIn("height:360px;background:rgba(0, 0, 0, 0.5)", self.read("group"))
        self.save({"page": "group", "lang": ZH, "at": card(), "box": {"background": None}})
        self.assertEqual(self.read("group"), before)

    def test_a_theme_colour_fill_lands_as_its_name_so_it_follows_the_theme(self):
        before = self.read("group")
        card = lambda: self.at("group", "第二步 胶囊和里面的字 只含文字的色块会合成一个带字的形状，不用另外标。", "div")
        self.save({"page": "group", "lang": ZH, "at": card(), "box": {"background": "var(--accent)"}})
        self.assertIn("height:360px;background:var(--accent)", self.read("group"))
        self.assertEqual((self.changes()[-1]["what"], self.changes()[-1]["label"]), ("改填充", "填充 accent"))
        refused = self.save({"page": "group", "lang": ZH, "at": card(), "box": {"background": "var(--nope)"}})
        self.assertEqual(len(refused["failed"]), 1)
        self.assertIn("height:360px;background:var(--accent)", self.read("group"))
        self.save({"page": "group", "lang": ZH, "at": card(), "box": {"background": None}})
        self.assertEqual(self.read("group"), before)

    def test_a_fill_given_to_both_languages_is_not_left_to_sync_but_a_move_still_is(self):
        card = lambda: self.at("group", "第二步 胶囊和里面的字 只含文字的色块会合成一个带字的形状，不用另外标。", "div")
        self.save({"page": "group", "lang": ZH, "at": card(), "box": {"background": "var(--accent)"}})
        self.assertEqual(self.changes()[-1]["sync"], ["en"])
        self.save({"page": "group", "lang": ZH, "at": card(), "box": {"background": None}})
        self.save({"page": "group", "lang": ZH, "at": card(), "box": {"background": "var(--accent)"}, "synced": ["en"]})
        self.assertEqual(self.changes()[-1]["sync"], [])
        self.assertNotIn("待同步", (self.deck / "review" / "changes.md").read_text(encoding="utf-8"))
        self.save({"page": "group", "lang": ZH, "at": card(), "box": {"left": "610px"}, "synced": ["en"]})
        self.assertEqual((len(self.changes()), self.changes()[-1]["sync"]), (1, ["en"]))
        self.save({"page": "group", "lang": ZH, "at": self.at("group", "第一步", "span"), "box": {"left": "40px", "background": "#ffffff"}, "synced": ["en"]})
        self.assertEqual(self.changes()[-1]["sync"], ["en"])

    def test_other_positioning_other_styles_and_fills_that_are_not_one_colour_are_refused(self):
        before = self.read("group")
        pill = self.at("group", "第一步", "span")
        bad = [{"position": "fixed"}, {"position": "relative"}, {"margin": "0"}, {"color": "red"}, {"background": "url(x)"}, {"background": "linear-gradient(red, blue)"},
               {"background": "#fff;color:red"}, {"background": "rgb(300, 0, 0)"}, {"background": "red"}, {"left": "var(--accent)"}]
        results = [self.save({"page": "group", "lang": ZH, "at": pill, "box": b}) for b in bad]
        self.assertEqual([len(r["failed"]) for r in results], [1] * len(bad))
        self.assertEqual([r["failed"][0]["error"] for r in results[:3]], ["定位只能写 absolute", "定位只能写 absolute", "位置和大小要写成像素或百分比"])
        self.assertEqual(self.read("group"), before)

    def test_a_new_image_lands_in_assets_and_only_that_src_changes(self):
        before = self.read("cover")
        out = self.save({"page": "cover", "lang": ZH, "at": self.image_at(), "image": {"name": "新 标志.PNG", "data": PNG_URL}})
        self.assertEqual(out["failed"], [])
        self.assertEqual((self.deck / "assets" / "新-标志.png").read_bytes(), PNG)
        self.assertEqual(self.read("cover"), before.replace('src="assets/mark.svg"', 'src="assets/新-标志.png"', 1))
        self.assertIn((self.deck / "assets" / "新-标志.png").resolve(), [f.resolve() for f in out["files"]])
        c = self.changes()[-1]
        self.assertEqual((c["kind"], c["what"], c["label"]), ("image", "换图", "mark.svg → 新-标志.png"))
        self.edit.undo(self.cfg(), c["id"])
        self.assertEqual(self.read("cover"), before)

    def test_a_name_already_taken_by_another_picture_gets_a_number(self):
        (self.deck / "assets" / "a.png").write_bytes(b"other")
        self.save({"page": "cover", "lang": ZH, "at": self.image_at(), "image": {"name": "a.png", "data": PNG_URL}})
        self.assertIn('src="assets/a-2.png"', self.read("cover"))
        self.assertEqual((self.deck / "assets" / "a.png").read_bytes(), b"other")
        self.save({"page": "cover", "lang": "en", "at": self.image_at("en"), "image": {"name": "a-2.png", "data": PNG_URL}})
        self.assertEqual(self.read("cover").count('src="assets/a-2.png"'), 2)
        self.assertFalse((self.deck / "assets" / "a-3.png").exists())

    def test_the_file_type_decides_the_ending_not_the_file_name(self):
        self.save({"page": "cover", "lang": ZH, "at": self.image_at(), "image": {"name": "照片.jfif", "data": JPG_URL}})
        self.save({"page": "cover", "lang": "en", "at": self.image_at("en"), "image": {"name": "photo.JPEG", "data": JPG_URL}})
        self.assertEqual([c["label"] for c in self.changes()[-2:]], ["mark.svg → 照片.jpg", "mark.svg → photo.jpeg"])
        self.assertTrue((self.deck / "assets" / "照片.jpg").exists())

    def test_what_is_not_a_picture_is_refused(self):
        before = self.read("cover")
        tries = [{"name": "a.bmp", "data": "data:image/bmp;base64,Qk0="}, {"name": "a.png", "data": "data:text/html;base64,PGI+"}, {"name": "a.png", "data": "没有逗号"}, {"name": "../a.png", "data": PNG_URL}]
        results = [self.save({"page": "cover", "lang": ZH, "at": self.image_at(), "image": t}) for t in tries]
        self.assertEqual([len(r["failed"]) for r in results], [1, 1, 1, 0])
        self.assertTrue((self.deck / "assets" / "a.png").exists())
        self.assertFalse((self.deck / "a.png").exists())
        self.undo_all()
        self.assertEqual(self.read("cover"), before)
        text_at = self.at("text", "页脚带放出处和口径。", "p")
        self.assertEqual(len(self.save({"page": "text", "lang": ZH, "at": text_at, "image": {"name": "a.png", "data": PNG_URL}})["failed"]), 1)

    def undo_all(self):
        for c in reversed(self.changes()):
            self.edit.undo(self.cfg(), c["id"])

    def test_the_text_version_of_the_record_says_what_moved(self):
        self.save({"page": "text", "lang": ZH, "at": self.at("text", "页脚带放出处和口径。", "p"), "box": {"left": "120px"}})
        md = (self.deck / "review" / "changes.md").read_text(encoding="utf-8")
        self.assertIn(f"- [挪位置] {ZH} 横 120，在「页脚带放出处和口径。」上（待同步：en，", md)
