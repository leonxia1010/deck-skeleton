import { describe, expect, test } from "bun:test";
import { EN, newDeck, ZH, type Deck, type Server } from "./harness.ts";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const PNG_URL = "data:image/png;base64," + PNG.toString("base64");
const JPG_URL =
  "data:image/jpeg;base64," +
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.from("jfif")]).toString("base64");
const FOOT = "页脚带放出处和口径。";
const CARD = "第二步 胶囊和里面的字 只含文字的色块会合成一个带字的形状，不用另外标。";

const changes = (deck: Deck): any[] => deck.json("review/changes.json");
const last = (deck: Deck) => changes(deck).at(-1);
const foot = (s: Server) => s.at("text", ZH, { text: FOOT, tag: "p" });
const card = (s: Server) => s.at("group", ZH, { text: CARD, tag: "div" });
const pill = (s: Server) => s.at("group", ZH, { text: "第一步", tag: "span" });
const image = (s: Server, lang = ZH) => s.at("cover", lang, { tag: "img" });
const box = async (
  s: Server,
  page: string,
  at: Promise<unknown>,
  value: Record<string, unknown>,
  more: Record<string, unknown> = {},
) => s.save([{ page, lang: ZH, at: await at, box: value, ...more }]);

async function undo(s: Server, id: string) {
  expect((await s.post("/api/undo", { id })).status).toBe(200);
}

describe("Layout", () => {
  test("挪位置只把位置写进那个元素", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    const out = await box(s, "text", foot(s), { left: "120px", top: "300px" });
    expect([out.saved, out.failed]).toEqual([[0], []]);
    const after = deck.page("text");
    expect(after).toBe(
      before.replace(
        `<p class="foot">${FOOT}</p>`,
        `<p class="foot" style="left:120px;top:300px">${FOOT}</p>`,
      ),
    );
    expect(after.split("left:120px")).toHaveLength(2);
    const c = last(deck);
    expect([c.kind, c.what, c.label, c.sync]).toEqual(["box", "挪位置", "横 120，竖 300", [EN]]);
  });

  test("原有的 style 里别的都留着", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.swap(
      "text",
      '<p class="foot">',
      '<p style="position:absolute; left: 10px;color:red" class="foot">',
    );
    await box(s, "text", foot(s), { left: "44px", width: "500px" });
    expect(deck.page("text")).toContain(
      '<p style="position:absolute; left: 44px;color:red;width:500px" class="foot">',
    );
    expect([last(deck).what, last(deck).label]).toEqual(["改大小", "横 10→44，宽 500"]);
  });

  test("同一个东西挪两次算一处改动，撤掉后文件回到原样", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    await box(s, "text", foot(s), { left: "120px", top: "300px" });
    await box(s, "text", foot(s), { left: "150px" });
    const mine = changes(deck).filter(c => c.kind === "box");
    expect(mine.map(c => c.label)).toEqual(["横 150，竖 300"]);
    await undo(s, mine[0].id);
    expect(deck.page("text")).toBe(before);
  });

  test("一次保存里同一块既挪位置又改字，两样都落下", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const at = await foot(s);
    const out = await s.save([
      { page: "text", lang: ZH, at, html: "页脚改过。" },
      { page: "text", lang: ZH, at, box: { top: "900px" } },
    ]);
    expect([out.saved, out.failed]).toEqual([[0, 1], []]);
    expect(deck.page("text")).toContain('<p class="foot" style="top:900px">页脚改过。</p>');
  });

  test("再把位置去掉，文件回到原样", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    await box(s, "text", foot(s), { left: "120px", top: "300px" });
    await box(s, "text", foot(s), { left: null, top: null });
    expect(deck.page("text")).toBe(before);
  });

  test("去掉一个值，style 里别的留着", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.swap(
      "text",
      '<p class="foot">',
      '<p style="color:red; left: 10px; top:5px" class="foot">',
    );
    const out = await box(s, "text", foot(s), { left: null, top: "8px" });
    expect([out.saved, out.failed]).toEqual([[0], []]);
    expect(deck.page("text")).toContain('<p style="color:red; top:8px" class="foot">');
    expect(last(deck).label).toBe("横 10→不写，竖 5→8");
  });

  test("宽度能改回占正文的百分比", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.swap("text", '<p class="foot">', '<p class="foot" style="width:100%">');
    const before = deck.page("text");
    await box(s, "text", foot(s), { width: "900px" });
    expect(deck.page("text")).toContain('<p class="foot" style="width:900px">');
    const out = await box(s, "text", foot(s), { width: "100%" });
    expect(out.failed).toEqual([]);
    expect(deck.page("text")).toBe(before);
  });

  test("不是像素的位置不收", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("text");
    for (const bad of [{ left: "10em" }, { left: "10px;color:red" }, { color: "10px" }, {}]) {
      const out = await box(s, "text", foot(s), bad);
      expect(out.failed).toHaveLength(1);
    }
    expect(deck.page("text")).toBe(before);
  });

  test("把一块拎出来写上位置，再去掉，文件回到原样", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("group");
    const out = await box(s, "group", pill(s), {
      position: "absolute",
      left: "36px",
      top: "37px",
      width: "106px",
    });
    expect([out.saved, out.failed]).toEqual([[0], []]);
    expect(deck.page("group")).toContain(
      '<span class="pill" style="position:absolute;left:36px;top:37px;width:106px">第一步</span>',
    );
    expect([last(deck).what, last(deck).label]).toEqual(["定住位置", "横 36，竖 37，宽 106"]);
    await box(s, "group", pill(s), { position: null, left: null, top: null, width: null });
    expect(deck.page("group")).toBe(before);
  });

  test("填充写成十六进制颜色，记录里读作填充", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("group");
    await box(s, "group", card(s), { background: "rgb(36, 87, 214)" });
    expect(deck.page("group")).toBe(
      before.replace(
        "left:603px;top:0;width:564px;height:360px",
        "left:603px;top:0;width:564px;height:360px;background:#2457d6",
      ),
    );
    expect([last(deck).what, last(deck).label]).toEqual(["改填充", "填充 #2457d6"]);
    await box(s, "group", card(s), { background: "transparent" });
    expect(deck.page("group")).toContain("height:360px;background:transparent");
    expect(last(deck).label).toBe("填充 无");
    await box(s, "group", card(s), { background: "rgba(0, 0, 0, 0.5)" });
    expect(deck.page("group")).toContain("height:360px;background:rgba(0, 0, 0, 0.5)");
    await box(s, "group", card(s), { background: null });
    expect(deck.page("group")).toBe(before);
  });

  test("主题色填充写成它的名字，跟着主题走", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("group");
    await box(s, "group", card(s), { background: "var(--accent)" });
    expect(deck.page("group")).toContain("height:360px;background:var(--accent)");
    expect([last(deck).what, last(deck).label]).toEqual(["改填充", "填充 accent"]);
    const refused = await box(s, "group", card(s), { background: "var(--nope)" });
    expect(refused.failed).toHaveLength(1);
    expect(deck.page("group")).toContain("height:360px;background:var(--accent)");
    await box(s, "group", card(s), { background: null });
    expect(deck.page("group")).toBe(before);
  });

  test("两种语言都给了的填充不用再同步，挪位置还要", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    await box(s, "group", card(s), { background: "var(--accent)" });
    expect(last(deck).sync).toEqual([EN]);
    await box(s, "group", card(s), { background: null });
    await box(s, "group", card(s), { background: "var(--accent)" }, { synced: [EN] });
    expect(last(deck).sync).toEqual([]);
    expect(deck.read("review/changes.md")).not.toContain("待同步");
    await box(s, "group", card(s), { left: "610px" }, { synced: [EN] });
    expect([changes(deck).length, last(deck).sync]).toEqual([1, [EN]]);
    await box(s, "group", pill(s), { left: "40px", background: "#ffffff" }, { synced: [EN] });
    expect(last(deck).sync).toEqual([EN]);
  });

  test("别的定位、别的样式、不是一种颜色的填充都不收", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("group");
    const at = await pill(s);
    const bad = [
      { position: "fixed" },
      { position: "relative" },
      { margin: "0" },
      { color: "red" },
      { background: "url(x)" },
      { background: "linear-gradient(red, blue)" },
      { background: "#fff;color:red" },
      { background: "rgb(300, 0, 0)" },
      { background: "red" },
      { left: "var(--accent)" },
    ];
    const results = [];
    for (const b of bad) results.push(await box(s, "group", Promise.resolve(at), b));
    expect(results.map(r => r.failed.length)).toEqual(bad.map(() => 1));
    expect(results.slice(0, 3).map(r => r.failed[0].error)).toEqual([
      "定位只能写 absolute",
      "定位只能写 absolute",
      "位置和大小要写成像素或百分比",
    ]);
    expect(deck.page("group")).toBe(before);
  });

  test("新图存进 assets，只改那一个 src", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("cover");
    const out = await s.save([
      {
        page: "cover",
        lang: ZH,
        at: await image(s),
        image: { name: "新 标志.PNG", data: PNG_URL },
      },
    ]);
    expect(out.failed).toEqual([]);
    expect(deck.bytes("assets/新-标志.png")).toEqual(PNG);
    expect(deck.page("cover")).toBe(
      before.replace('src="assets/mark.svg"', 'src="assets/新-标志.png"'),
    );
    expect(out.warn).toContain("新图存成了 assets/新-标志.png，记得在 assets/来源.md 补上它的来源");
    const c = last(deck);
    expect([c.kind, c.what, c.label]).toEqual(["image", "换图", "mark.svg → 新-标志.png"]);
    await undo(s, c.id);
    expect(deck.page("cover")).toBe(before);
  });

  test("名字被别的图占了就加编号", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.write("assets/a.png", "other");
    await s.save([
      { page: "cover", lang: ZH, at: await image(s), image: { name: "a.png", data: PNG_URL } },
    ]);
    expect(deck.page("cover")).toContain('src="assets/a-2.png"');
    expect(deck.read("assets/a.png")).toBe("other");
    await s.save([
      {
        page: "cover",
        lang: EN,
        at: await image(s, EN),
        image: { name: "a-2.png", data: PNG_URL },
      },
    ]);
    expect(deck.page("cover").split('src="assets/a-2.png"')).toHaveLength(3);
    expect(deck.has("assets/a-3.png")).toBe(false);
  });

  test("文件后缀按图的类型定，不按文件名", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    await s.save([
      { page: "cover", lang: ZH, at: await image(s), image: { name: "照片.jfif", data: JPG_URL } },
    ]);
    await s.save([
      {
        page: "cover",
        lang: EN,
        at: await image(s, EN),
        image: { name: "photo.JPEG", data: JPG_URL },
      },
    ]);
    expect(
      changes(deck)
        .slice(-2)
        .map(c => c.label),
    ).toEqual(["mark.svg → 照片.jpg", "mark.svg → photo.jpeg"]);
    expect(deck.has("assets/照片.jpg")).toBe(true);
  });

  test("不是图的不收", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("cover");
    const tries = [
      { name: "a.bmp", data: "data:image/bmp;base64,Qk0=" },
      { name: "a.png", data: "data:text/html;base64,PGI+" },
      { name: "a.png", data: "没有逗号" },
      { name: "../a.png", data: PNG_URL },
    ];
    const results = [];
    for (const t of tries)
      results.push(await s.save([{ page: "cover", lang: ZH, at: await image(s), image: t }]));
    expect(results.map(r => r.failed.length)).toEqual([1, 1, 1, 0]);
    expect(deck.has("assets/a.png")).toBe(true);
    expect(deck.has("a.png")).toBe(false);
    for (const c of changes(deck).reverse()) await undo(s, c.id);
    expect(deck.page("cover")).toBe(before);
    const onText = await s.save([
      { page: "text", lang: ZH, at: await foot(s), image: { name: "a.png", data: PNG_URL } },
    ]);
    expect(onText.failed).toHaveLength(1);
  });

  test("记录的文字版写明挪了什么", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    await box(s, "text", foot(s), { left: "120px" });
    expect(deck.read("review/changes.md")).toContain(
      `- [挪位置] ${ZH} 横 120，在「${FOOT}」上（待同步：en，`,
    );
  });
});
