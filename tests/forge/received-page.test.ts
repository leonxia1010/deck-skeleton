import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, readFileSync, symlinkSync, existsSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, tempDir, until } from "../harness.ts";
import { Tab } from "./desk.ts";
import {
  COVER,
  type Desk,
  handedOut,
  NEXT,
  pic,
  RECEIVED,
  SALES,
  STORES,
  SUMMARY,
  team,
} from "./desks.ts";
import { picture, put, relist, repoint, run as cli } from "./parcels.ts";
import { type Block, named, rewrite } from "./service.ts";
import { PNG_BASE64 } from "../template.ts";
import { receiving } from "./receiving.ts";

const APPENDIX = "pages/06-appendix.forge",
  BOX = "assets/web/box.html",
  DOT = "assets/web/dot.png",
  js = JSON.stringify;

const spoken = (raw: Block): void => {
  if ("zh" in raw && "en" in raw) raw.ja = structuredClone(raw.zh);
  else for (const one of Object.values(raw)) if (one && typeof one === "object") spoken(one);
};

afterAll(cleanUp);

describe.skipIf(!hasChrome())("同事发回来的，在页面上看了再收（真浏览器）", () => {
  let tab: Tab;
  const {
    site,
    bar,
    shows,
    press,
    presses,
    says,
    seen,
    sees,
    on,
    opens,
    choose,
    under,
    picks,
    receives,
    rowSays,
    history,
    unfolds,
    still,
    beforeTake,
  } = receiving(opened => (tab = opened));

  test(
    "选一个文件，换着看，点收，下一项出来，全定完说都定了",
    () =>
      site(async ({ li, wang }) => {
        wang.writes(SUMMARY, "小王改的三件事");
        wang.writes(SALES, "小王改的销售额");
        const his = wang.sources(),
          before = li.sources();
        await tab.go("next");
        await receives(li, wang, "收到小王发回的，2 项没定");
        await shows("小王发回的", "2 项没定", "[小王的] 我的", "收", "不收");
        await sees("小王改的三件事");
        expect(await on()).toBe("summary");
        expect(li.sources(), "只是看，稿子不动").toEqual(before);
        expect(await opens()).toEqual([
          "第 2 页，小王改了",
          "第 4 页，小王改了",
          "-",
          "收下小王改的和加的 2 页",
          "看小王的整份稿子",
        ]);
        await tab.press("Escape");

        await press("我的");
        await shows("小王发回的", "2 项没定", "小王的 [我的]", "收", "不收");
        await sees(li.title(SUMMARY));
        await tab.ui.setView("show");
        await tab.press("Tab");
        await sees("小王改的三件事");
        await tab.press("Tab");
        await sees(li.title(SUMMARY));
        await tab.ui.setView("edit");

        await presses("收");
        await says("收了第 2 页", "改动历史");
        await shows("小王发回的", "1 项没定", "[小王的] 我的", "收", "不收");
        await sees("小王改的销售额");
        expect(li.sources()).toEqual({ ...before, [SUMMARY]: his[SUMMARY]! });
        await presses("不收");
        await says("没收第 4 页");
        await shows("小王发回的", "都定了", "小王的 [我的]", "没收", "撤掉");
        expect(li.sources()).toEqual({ ...before, [SUMMARY]: his[SUMMARY]! });
        expect(li.history().map(c => [c.by, c.take.item, c.take.side])).toEqual([
          ["小李", "page/summary", "theirs"],
          ["小李", "page/sales", "mine"],
        ]);
      }),
    90_000,
  );

  test(
    "撤掉一条，那一行回到没定；后面又改过的撤不了，说先撤后面的",
    () =>
      site(async ({ li, wang }) => {
        wang.writes(SUMMARY, "小王改的三件事");
        const before = li.sources();
        await receives(li, wang, "1 项没定");
        await shows("小王发回的", "1 项没定", "[小王的] 我的", "收", "不收");
        await presses("收");
        await shows("小王发回的", "都定了", "小王的 [我的]", "收了", "撤掉");
        expect(await opens()).toEqual(["✓ 第 2 页，收了 ▸", "-", "看小王的整份稿子"]);
        await choose("✓ 第 2 页，收了");
        expect(await under()).toEqual(["撤掉"]);
        await tab.press("Escape");
        await presses("撤掉");
        await shows("小王发回的", "1 项没定", "[小王的] 我的", "收", "不收");
        expect(li.sources()).toEqual(before);

        await presses("收");
        li.writes(SUMMARY, "小李收完又改的");
        await until(
          "页面换上了",
          async () => (await tab.words("summary", "title")) === "小李收完又改的",
        );
        await still(li, "撤不掉", async () => {
          await press("撤掉");
          await says("先撤掉后面的改动：", "又改过");
        });
        await shows("小王发回的", "都定了", "小王的 [我的]", "收了", "撤掉");
      }),
    90_000,
  );

  test(
    "两边都改了的页只有「用小王的」「留我的」；用小王的要再点一次",
    () =>
      site(async ({ li, wang }) => {
        wang.writes(SALES, "小王改的销售额");
        li.writes(SALES, "小李改的销售额");
        await receives(li, wang, "1 项没定");
        await shows("小王发回的", "1 项没定", "[小王的] 我的", "用小王的", "留我的");
        const SURE = "再点一次，你改的会被换掉，能撤";
        await still(li, "只点了一次", async () => {
          await press("用小王的");
          await shows("小王发回的", "1 项没定", "[小王的] 我的", SURE, "留我的");
          await tab.go("cover");
          await tab.go("sales");
          await shows("小王发回的", "1 项没定", "小王的 [我的]", "用小王的", "留我的");
        });
        await presses("用小王的", SURE);
        await says("收了第 4 页");
        expect(li.title(SALES)).toBe("小王改的销售额");
        await presses("撤掉");
        expect(li.title(SALES)).toBe("小李改的销售额");
        await shows("小王发回的", "1 项没定", "[小王的] 我的", "用小王的", "留我的");
        await presses("留我的");
        await says("第 4 页留了我的");
        expect(li.title(SALES)).toBe("小李改的销售额");
      }),
    90_000,
  );

  test(
    "小王删的页：看到的是我的，「小王的」点不了；收要再点一次",
    () =>
      site(async ({ li, wang }) => {
        wang.drops(STORES);
        await receives(li, wang, "1 项没定");
        const bare = ["小王发回的", "1 项没定", "(小王的) [我的]", "小王删了这一页"] as const;
        await shows(...bare, "收", "不收");
        expect(await on()).toBe("stores");
        await sees(li.title(STORES));
        const SURE = "再点一次，这一页会删掉，能撤";
        await still(li, "只点了一次", async () => {
          await press("收");
          await shows(...bare, SURE, "不收");
        });
        await presses(SURE);
        await says("照小王的，删掉了第 3 页");
        await until("第 3 页没了", async () => !li.pages().includes("03-stores.forge"));
        await opens();
        await choose("✓ 第 3 页，收了");
        await tab.run(`window.oldPage = true`);
        await choose("撤掉", "sub");
        await tab.loaded();
        await shows(...bare, "收", "不收");
        expect(li.pages()).toContain("03-stores.forge");
      }),
    90_000,
  );

  test(
    "小王加的页：画在它会落的地方，说排在第几页后面；收了就在那儿",
    () =>
      site(async ({ li, wang }) => {
        wang.adds("pages/03-z-extra.forge", "附录");
        wang.adds("pages/00-first.forge", "开场");
        await receives(li, wang, "2 项没定");
        await shows(
          "小王发回的",
          "2 项没定",
          "[小王的] 我的",
          "小王加的，收了排在最前面",
          "收",
          "不收",
        );
        await sees("开场");
        expect(await on()).toBe("cover");
        expect(await opens()).toEqual([
          "小王加的「开场」",
          "小王加的「附录」",
          "-",
          "收下小王改的和加的 2 页",
          "看小王的整份稿子",
        ]);
        await choose("小王加的「附录」");
        await shows(
          "小王发回的",
          "2 项没定",
          "[小王的] 我的",
          "小王加的，收了排在第 3 页后面",
          "收",
          "不收",
        );
        await sees("附录");
        expect(await on()).toBe("stores");
        await press("我的");
        await sees(li.title(STORES));
        await press("小王的");
        await sees("附录");
        await presses("收");
        await says("收了「附录」");
        expect(await tab.run(`window.DECK.pages`)).toEqual([
          "cover",
          "summary",
          "stores",
          "z-extra",
          "sales",
          "next",
        ]);
        await sees("开场");
      }),
    90_000,
  );

  test(
    "你删掉的页小王又改了：说清是哪种，收了就回来；他加的页连批注一起进来",
    () =>
      site(async ({ li, wang }) => {
        wang.writes(STORES, "小王改过的门店");
        wang.adds(APPENDIX, "附录");
        const msgs = [{ by: "小王", ts: "2026-12-28T07:00:00.000Z", text: "附录还缺一张表" }],
          marks = [{ id: "m9", kind: "page", lang: "zh", quote: "", msgs, to: "people" }];
        put(
          wang.dir,
          "review/comments.json",
          js({ v: 2, deck: "", all: [], choices: {}, pages: { appendix: { marks } } }),
        );
        li.drops(STORES);
        await receives(li, wang, "2 项没定");
        const revived = `你删掉的「${wang.json(STORES).zh.title}」，小王改了`;
        expect((await opens()).slice(0, 2).sort()).toEqual([revived, "小王加的「附录」"].sort());
        await choose(revived);
        await shows(
          "小王发回的",
          "2 项没定",
          "[小王的] 我的",
          "你删掉的，小王改了，收了排在第 2 页后面",
          "用小王的",
          "留我的",
        );
        await sees("小王改过的门店");
        await presses("用小王的");
        await until("第 3 页回来了", async () => li.pages().includes("03-stores.forge"));
        await sees("附录");
        await presses("收");
        await says("收了「附录」，带着 1 条批注");
      }),
    90_000,
  );

  test(
    "点下去的那一刻我在外面又改了这一页：不收，我刚改的还在，条回到没点过的样子",
    () =>
      site(async ({ li, wang }) => {
        wang.writes(SALES, "小王改的销售额");
        li.writes(SALES, "小李改的销售额");
        await receives(li, wang, "1 项没定");
        const SURE = "再点一次，你改的会被换掉，能撤";
        await press("用小王的");
        await shows("小王发回的", "1 项没定", "[小王的] 我的", SURE, "留我的");
        beforeTake(() => li.writes(SALES, "小李刚又改的"));
        await press(SURE);
        await says("第 4 页");
        await shows("小王发回的", "1 项没定", "[小王的] 我的", "用小王的", "留我的");
        expect(li.title(SALES)).toBe("小李刚又改的");
        expect(li.history().filter(one => one.take)).toEqual([]);
      }),
    90_000,
  );

  test(
    "整批收：只收小王一个人改的和加的，收不进来就停下，说停在哪儿",
    () =>
      site(async ({ li, wang }) => {
        for (const page of [COVER, SUMMARY, STORES, SALES]) wang.writes(page, "小王改的");
        wang.adds(APPENDIX, "附录");
        wang.drops(NEXT);
        li.writes(SALES, "小李改的销售额");
        put(wang.dir, "assets/new.svg", pic("new"));
        picture(wang.dir, STORES, "assets/new.svg");
        const file = wang.back(li);
        symlinkSync("/没有这个地方/x.svg", join(li.dir, "assets/new.svg"));
        await picks(join(li.dir, file));
        await says("6 项没定");
        await opens();
        await tab.run(`window.oldPage = true`);
        await choose("收下小王改的和加的 4 页");
        await tab.loaded();
        await says("收了 2 页。第 3 页收不了：assets/new.svg 收不进来", "后面 1 页没动");
        expect(li.history().map(c => c.take.item)).toEqual(["page/cover", "page/summary"]);
        expect(await opens()).toEqual([
          "第 3 页，小王改了",
          "第 4 页，两边都改了",
          "小王加的「附录」",
          "第 5 页，小王删了",
          "✓ 第 1 页，收了 ▸",
          "✓ 第 2 页，收了 ▸",
          "-",
          "收下小王改的和加的 2 页",
          "看小王的整份稿子",
        ]);
        expect(await on(), "停在收不进来的那一页").toBe("stores");
      }),
    90_000,
  );

  test("我的稿子多一种语言，他加的页没有这种语言：照样收，说这种语言是照中文抄的", () => {
    const from = team(),
      { li } = from;
    li.deck(raw => {
      spoken(raw);
      raw.langs.push("ja");
    });
    for (const page of li.pages()) rewrite(li.dir, `pages/${page}`, spoken);
    return site(async ({ wang }) => {
      wang.adds(APPENDIX, "附录");
      await receives(li, wang, "1 项没定");
      await sees("附录");
      await presses("收");
      await says("收了「附录」", "ja 是照中文抄的，还没翻");
      expect(li.json(APPENDIX).ja).toEqual(li.json(APPENDIX).zh);
    }, from);
  }, 90_000);

  test("收不了的页：该看到页的地方写着为什么，那一行变灰；点「不收」照样定下来", () => {
    const from = team(),
      { li } = from;
    li.deck(raw => Object.assign(raw, { width: 1280, height: 720 }));
    return site(async ({ wang }) => {
      wang.adds(APPENDIX, "附录");
      await receives(li, wang, "1 项没定");
      const why = await until("写着为什么", async () => {
        const said = await seen();
        return said.startsWith("收不了：") && said;
      });
      expect(why).toBe("收不了：那份稿子的页面是 960×540，这一份是 1280×720，大小不一样，拿不过来");
      await shows("小王发回的", "1 项没定", "[小王的] 我的", "(收)", "不收");
      expect(await opens()).toEqual(["小王加的「附录」（灰）", "-", "看小王的整份稿子"]);
      await choose("小王加的「附录」");
      await sees(why);
      const before = li.sources();
      await presses("不收");
      await says("没收「附录」");
      expect(await opens()).toEqual(["✓ 小王加的「附录」，没收 ▸", "-", "看小王的整份稿子"]);
      expect(li.sources()).toEqual(before);
    }, from);
  }, 90_000);

  test(
    "整份稿共用的几样在菜单里收：分节、主题、版式、样式各有自己的「收」「不收」",
    () =>
      site(async ({ li, wang }) => {
        wang.deck(raw => {
          raw.theme.colors.accent1 = "#112233";
          raw.styles.figure = "30pt, bold, #445566";
        });
        li.deck(raw => void (raw.styles.figure = "30pt, bold, #778899"));
        await receives(li, wang, "2 项没定");
        expect(await opens()).toEqual(["主题 ▸", "样式「figure」 ▸", "-", "看小王的整份稿子"]);
        await choose("样式「figure」");
        expect(await under()).toEqual(["用小王的", "留我的"]);
        await still(li, "只点了一次", async () => {
          await choose("用小王的", "sub");
          expect(await under()).toEqual(["再点一次，你改的会被换掉，能撤", "留我的"]);
        });
        await choose("主题");
        expect(await under()).toEqual(["收", "不收"]);
        await tab.run(`window.oldPage = true`);
        await choose("收", "sub");
        await tab.loaded();
        await says("收了主题");
        const { theme, styles } = li.json("deck.forge");
        expect([theme.colors.accent1, styles.figure]).toEqual(["#112233", "30pt, bold, #778899"]);
      }),
    90_000,
  );

  test("网页块放的是他的内容，不是我同名的那个文件；和存档对比时也一样", () => {
    const said = (who: string) =>
        `<!doctype html><p>${who}</p><script>parent.postMessage({ demo: ${js(who)} }, "*")</script>`,
      from = handedOut(dir => {
        put(dir, DOT, Buffer.from(PNG_BASE64, "base64"));
        put(dir, BOX, said("小李的块"));
        rewrite(dir, SUMMARY, raw => {
          raw.zh.blocks.push({ id: "box", html: BOX, bbox: [300, 200, 300, 200], poster: DOT });
        });
      });
    from.li.does("build");
    return site(async ({ li, wang, url }) => {
      put(wang.dir, BOX, said("小王的块"));
      await receives(li, wang, "1 项没定");
      const framed = `[...document.querySelectorAll('#stage > .slide.old .fz-web')].map(h => !!h.shadowRoot?.querySelector('iframe'))`;
      await until("他的块在放", () => tab.run(`heard.includes("小王的块")`));
      expect(await tab.run(framed)).toEqual([true]);
      expect(await tab.run(`heard`)).toEqual(["小王的块"]);
      await presses("收");
      const { timeline } = (await (await fetch(`${url}api/archives`)).json()) as Block;
      await history("对比");
      await unfolds();
      await tab.run(`window.heard.length = 0`);
      await tab.run(
        `document.querySelector('#rv .fe-kept[data-kept="${timeline.at(-1).id}"]').querySelectorAll('.fe-back')[1].click()`,
      );
      await until("换成和存档比了", async () => (await bar())[0]?.includes("的存档对比"));
      await press("那时的");
      await until("那时的块在放", () => tab.run(`heard.includes("小李的块")`));
    }, from);
  }, 90_000);

  test("他页面里的程序进不来：看的时候写不了稿子，读不到我的页面，也按不了我的键", () => {
    const from = handedOut(dir => {
      put(dir, DOT, Buffer.from(PNG_BASE64, "base64"));
      put(dir, BOX, "<!doctype html><p>小李的块</p>");
      rewrite(dir, SUMMARY, raw => {
        raw.zh.blocks.push({ id: "box", html: BOX, bbox: [300, 200, 300, 200], poster: DOT });
      });
    });
    return site(async ({ li, wang, url, beacons }) => {
      wang.writes(COVER, "小王改的封面");
      await receives(li, wang, "1 项没定");
      await presses("收");
      const writes = {
        "undo": {},
        "redo": {},
        "edit": {
          file: SUMMARY,
          op: "text",
          lang: "zh",
          block: "title",
          key: "tbox",
          value: "被改了",
        },
        "archive/restore": { id: "0".repeat(40) },
        "received/drop": { id: li.kept().refs.match(/deck-received\/(\w+)/)[1] },
        "export": { kind: "deck", by: "" },
      };
      put(
        wang.dir,
        BOX,
        `<!doctype html><script>
const say = what => fetch(${js(`${url}heard?`)} + encodeURIComponent(what), { mode: "no-cors" });
const tries = (what, job) => { try { job(); say("进来了 " + what); } catch { say("进不来 " + what); } };
(async () => {
  await say("在跑");
  tries("读页面", () => parent.document.title);
  tries("动编辑器", () => parent.DECK.ed.undo());
  tries("读存着的", () => parent.localStorage.length);
  tries("换掉整页", () => { parent.location.href = "about:blank"; if (parent.location.href) throw 0; });
  await fetch(${js(`${url}api/edit`)}).then(r => r.text()).then(() => say("进来了 读接口"), () => say("进不来 读接口"));
  for (const [path, body] of Object.entries(${js(writes)})) {
    await fetch(${js(`${url}api/`)} + path, { method: "POST", mode: "no-cors", body: JSON.stringify(body) }).catch(() => {});
  }
  const form = document.body.appendChild(document.createElement("form"));
  form.method = "post"; form.enctype = "text/plain"; form.action = ${js(`${url}api/undo`)};
  const hole = document.body.appendChild(document.createElement("iframe"));
  hole.name = "hole"; form.target = "hole";
  form.submit();
  for (const key of ["m", "Delete", "Backspace", "Enter", "c", "o", "Escape", "ArrowRight"])
    parent.postMessage({ kind: "deck-key", key, code: key, shift: false }, "*");
  setTimeout(() => say("跑完"), 300);
})();
</script>`,
      );
      put(
        wang.dir,
        "assets/web/x.js",
        `fetch(${js(`${url}heard?`)} + encodeURIComponent("页上的程序跑了"), { mode: "no-cors" });\n`,
      );
      rewrite(wang.dir, SUMMARY, raw => void (raw.web = { js: "assets/web/x.js" }));
      const file = wang.back(li),
        parcel = join(tempDir("forge-received-page-"), "再发.deck");
      copyFileSync(join(li.dir, file), parcel);
      const before = { sources: li.sources(), history: li.history() };
      await picks(parcel);
      await until("他的程序跑完了", async () => beacons.includes("跑完"));
      expect(beacons.filter(said => said.startsWith("进"))).toEqual([
        "进不来 读页面",
        "进不来 动编辑器",
        "进不来 读存着的",
        "进不来 换掉整页",
        "进不来 读接口",
      ]);
      expect(beacons).not.toContain("页上的程序跑了");
      expect({ sources: li.sources(), history: li.history() }).toEqual(before);
      expect((li.kept().refs.match(/deck-received\//g) as string[]).length).toBe(2);
      expect(await (await fetch(`${url}api/export`)).json()).toEqual({ state: "idle" });
      expect([await on(), await tab.unsaved(), await tab.ui.inMaster()]).toEqual([
        "summary",
        0,
        false,
      ]);
      await shows("小王发回的", "1 项没定", "[小王的] 我的", "收", "不收");

      const SURE =
        "这一页带着一段程序（assets/web/x.js），收进来会在你的电脑上跑。信得过小王再点一次";
      expect((await opens()).filter(row => row.startsWith("收下"))).toEqual([]);
      await tab.press("Escape");
      await still(li, "只点了一次", async () => {
        await press("收");
        await shows("小王发回的", "1 项没定", "[小王的] 我的", SURE, "不收");
      });
      await presses(SURE);
      await says("收了第 2 页");
      expect(li.json(SUMMARY).web).toEqual({ js: "assets/web/x.js" });
    }, from);
  }, 90_000);

  test(
    "他写的名字、标题、页名里有网页代码：只当字显示",
    () =>
      site(async ({ li, wang }) => {
        const CODE = `<img src=x onerror="window.hit=1">`,
          WHO = `小<b>王${CODE}`;
        wang.adds(`pages/06-<i>${CODE}.forge`, `附${CODE}录`);
        wang.does("pack", "--back", "--by", WHO, "-o", "odd.deck");
        copyFileSync(join(wang.dir, "odd.deck"), join(li.dir, "odd.deck"));
        await picks(join(li.dir, "odd.deck"));
        await says(`收到${WHO}发回的，1 项没定`);
        await shows(
          `${WHO}发回的`,
          "1 项没定",
          `[${WHO}的] 我的`,
          `${WHO}加的，收了排在第 5 页后面`,
          "收",
          "不收",
        );
        await sees(`附${CODE}录`);
        expect((await opens())[0]).toBe(`${WHO}加的「附${CODE}录」`);
        await tab.press("Escape");
        await history(`${WHO}发回的`);
        await presses("收");
        await says(`收了「附${CODE}录」`);
        expect(
          await tab.run(`[window.hit, document.querySelectorAll('img[src=x]').length]`),
        ).toEqual([null, 0]);
      }),
    90_000,
  );

  test("收稿前后各留一份存档，历史里说得出是哪一份", () => {
    const from = team();
    from.li.does("build");
    from.li.writes(COVER, "小李还没留过的一改");
    from.wang.writes(SUMMARY, "小王改的三件事");
    from.li.takes(from.wang.back(from.li), "summary");
    return site(async () => {
      await history("存档");
      await unfolds();
      await history("收稿之前留的");
      await history("收稿之后留的");
    }, from);
  }, 90_000);

  test(
    "改动历史最上面一行是没定完的那份：看、对比、拿掉；拿掉先问一次",
    () =>
      site(async ({ li, wang, chen }) => {
        li.does("build");
        wang.writes(SUMMARY, "小王改的三件事");
        wang.writes(SALES, "小王改的销售额");
        await receives(li, wang, "2 项没定");
        await tab.run(`document.querySelector('#fe-banner [title="不对比了"]').click()`);
        expect(await bar()).toEqual([]);
        const [first, second] = await history("小王发回的");
        expect(first).toBe("小王发回的｜看｜对比｜拿掉这一份");
        expect(second).toStartWith("存档");
        const act = (label: string) =>
          tab.run(
            `[...document.querySelector('#rv .fe-changes > .fe-got').querySelectorAll('button')].find(n => (n.textContent || n.title) === ${js(label)}).click()`,
          );
        await act("对比");
        await shows("小王发回的", "2 项没定", "[小王的] 我的", "收", "不收");
        await presses("收");
        await history("对比");
        await still(li, "只点了一次", () => act("拿掉这一份"));
        await act("还有 1 项没定，再点一次就拿掉");
        await until(
          "那一行没了",
          async () => !(await rowSays()).some(row => row.includes("发回的")),
        );
        expect(await bar(), "正在看的那份拿掉了，就不对比了").toEqual([]);
        expect(li.kept().refs).not.toContain("deck-received");

        wang.does("pack", "--by", "小王");
        const theirs = join(chen.dir, "..", "接着小王的");
        expect(
          cli(chen.dir, ["new", theirs, "--from", join(wang.dir, "开店计划-给同事.deck")]).code,
        ).toBe(0);
        copyFileSync(join(wang.dir, "开店计划-给同事.deck"), join(li.dir, "whole.deck"));
        rewrite(theirs, NEXT, raw => void (named(raw.zh.blocks, "title").tbox = "小陈接着改的"));
        expect(cli(theirs, ["pack", "--back", "--by", "小陈"]).code).toBe(0);
        copyFileSync(join(theirs, "接着小王的-小陈改的.deck"), join(li.dir, "chen.deck"));
        for (const name of ["whole.deck", "chen.deck"]) {
          await picks(join(li.dir, name));
          await says("收到小");
        }
        await history("小陈发回的");
        const theOne = `[...document.querySelectorAll('#rv .fe-changes > .fe-got')].find(n => n.textContent.includes('小王发回的'))`;
        await tab.run(`${theOne}.querySelector('[title="拿掉这一份"]').click()`);
        expect(
          await tab.run(`${theOne}.lastElementChild.textContent + ${theOne}.textContent`),
        ).toContain("小陈发回的那份是接着这一份改的，拿掉以后它就对不上了。还有");
      }),
    120_000,
  );

  test(
    "收到的两份里有一份读不出来：它单占一行写着为什么，只剩拿掉，英文页面上也一样；另一份照样能对比",
    () =>
      site(async ({ li, wang, chen }) => {
        li.does("build");
        wang.writes(SUMMARY, "小王改的三件事");
        chen.writes(SALES, "小陈改的销售额");
        await receives(li, wang, "收到小王发回的，1 项没定");
        await receives(li, chen, "收到小陈发回的，1 项没定");
        await tab.run(`document.querySelector('#fe-banner [title="不对比了"]').click()`);
        const LOST = "这份稿子的 git 里少了东西，这一份存档用不了",
          GOT = "#rv .fe-changes > .fe-got",
          kept = async () =>
            (
              (await tab.run(`fetch('api/archives').then(r => r.json())`)) as {
                received: { id: string; by: string }[];
              }
            ).received,
          got = () =>
            tab.run(
              `[...document.querySelectorAll(${js(GOT)})].map(n => [...n.querySelectorAll('.fe-by b, .fe-words, button')].map(x => x.textContent || x.title).join('｜'))`,
            ) as Promise<string[]>,
          redrawn = async (has: string) => {
            await tab.ui.openPanel("format");
            await history(has);
            return got();
          },
          act = (row: number, label: string) =>
            tab.run(
              `[...document.querySelectorAll(${js(GOT)})].at(${row}).querySelectorAll('button').values().find(n => (n.textContent || n.title) === ${js(label)}).click()`,
            ),
          his = (await kept()).find(one => one.by === "小王")!.id;
        repoint(li.dir, RECEIVED + his, `deck/${SUMMARY}`, "f".repeat(40));
        expect(await redrawn(LOST)).toEqual([
          "小陈发回的｜看｜对比｜拿掉这一份",
          `小王发回的｜拿掉这一份｜${LOST}`,
        ]);
        await tab.speak("en");
        expect(await redrawn("cannot be read")).toEqual([
          "From 小陈｜View｜Compare｜Remove this one",
          "From 小王｜Remove this one｜This one cannot be read right now",
        ]);
        await tab.speak("zh");
        relist(li.dir, RECEIVED + his, "{");
        expect((await redrawn("收到的一份")).at(-1)).toBe(`收到的一份｜拿掉这一份｜${LOST}`);
        await act(-1, "拿掉这一份");
        expect([(await got()).at(-1), (await kept()).length]).toEqual([
          `收到的一份｜再点一次就拿掉｜${LOST}`,
          2,
        ]);
        await act(-1, "再点一次就拿掉");
        await until("那一行没了", async () => (await got()).length === 1);
        expect((await kept()).map(one => one.by)).toEqual(["小陈"]);
        await act(0, "对比");
        await shows("小陈发回的", "1 项没定", "[小陈的] 我的", "收", "不收");
      }),
    120_000,
  );

  test(
    "拖进窗口也能收；没保存的先存；太大的、不是稿子的说清为什么，什么都没动",
    () =>
      site(async ({ li, wang }) => {
        wang.writes(SUMMARY, "小王改的三件事");
        const file = readFileSync(join(li.dir, wang.back(li))).toString("base64"),
          drops = (made: string) =>
            tab.run(
              `(() => { const clip = new DataTransfer(), file = ${made}; clip.items.add(file); const go = type => document.querySelector('#fe-top').dispatchEvent(Object.assign(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: clip }))); go('dragover'); return go('drop'); })()`,
            );
        await still(li, "太大", async () => {
          await drops(`new File([new Uint8Array(2 ** 27 + 1)], '大.deck')`);
          await says("这个文件超过 128 MB，网页上收不了。让 AI 用命令收：take <文件>");
        });
        await still(li, "坏的", async () => {
          await drops(`new File(['不是一个包'], '坏.deck')`);
          await says("这个文件坏了或没下完，让对方再发一次");
        });
        expect(await bar()).toEqual([]);
        expect(
          await drops(
            `new File([Uint8Array.from(atob(${js(file)}), c => c.charCodeAt(0))], '小王.deck')`,
          ),
          "接住了，浏览器不会自己打开它",
        ).toBe(false);
        await says("收到小王发回的，1 项没定");
        await shows("小王发回的", "1 项没定", "[小王的] 我的", "收", "不收");
        await tab.retype("cover", "title", "打到一半");
        await tab.go("summary");
        await still(li, "有没保存的", async () => {
          await press("收");
          await says("有 1 处没保存，先保存或放弃");
        });
      }),
    90_000,
  );

  test(
    "旧的一份在新的之后才收：说他后来又发过，打开的是新的那份；带来的批注说一声",
    () =>
      site(async ({ li, wang }) => {
        wang.writes(SUMMARY, "第一版");
        const old = wang.back(li);
        wang.writes(SUMMARY, "第二版");
        const msgs = [{ by: "小王", ts: "2026-12-28T07:00:00.000Z", text: "这里要不要改" }],
          marks = [{ id: "m1", kind: "page", lang: "zh", quote: "", msgs, to: "people" }];
        put(
          wang.dir,
          "review/comments.json",
          js({ v: 2, deck: "", all: [], choices: {}, pages: { summary: { marks } } }),
        );
        await receives(li, wang, "收到小王发回的，1 项没定，带来 1 条批注");
        await tab.run(`document.querySelector('#toast .fe-way').click()`);
        await until("批注清单里有它", () =>
          tab.run(`document.querySelector('#rv').textContent.includes('这里要不要改')`),
        );
        await sees("第二版");
        await picks(join(li.dir, old));
        const said = await says("小王后来又发过一份");
        expect(said).toMatch(/^小王后来又发过一份（\d\d-\d\d \d\d:\d\d），这一份里有的那一份都有/);
        await shows("小王发回的", "1 项没定", "[小王的] 我的", "收", "不收");
        await sees("第二版");
      }),
    90_000,
  );

  test.each([
    ["在条上点收", () => press("收")],
    [
      "点清单上那一行的对比",
      () =>
        tab.run(
          `[...document.querySelectorAll('#rv .fe-got button')].find(n => n.textContent === '对比').click()`,
        ),
    ],
    ["稿子在别处改了", (li: Desk) => li.writes(COVER, "小李改的封面")],
    ["刷新页面", (_: Desk, url: string) => tab.visit(url)],
  ] as [string, (li: Desk, url: string) => unknown][])(
    "条上开着他的第一份，命令收进了第二份，%s：说他后来又发过，换成新的那份，不说都定了",
    (how, act) =>
      site(async ({ li, wang, url }) => {
        wang.writes(SUMMARY, "第一版");
        await receives(li, wang, "1 项没定");
        await sees("第一版");
        if (how.includes("清单")) await history("小王发回的");
        wang.writes(SUMMARY, "第二版");
        wang.writes(SALES, "小王改的销售额");
        const second = wang.back(li);
        li.list(second);
        await act(li, url);
        await says("小王后来又发过一份（", "），这一份里有的那一份都有");
        await shows("小王发回的", "2 项没定", "[小王的] 我的", "收", "不收");
        await sees("第二版");
        expect(li.title(SUMMARY)).not.toContain("版");
        await presses("收");
        await shows("小王发回的", "1 项没定", "[小王的] 我的", "收", "不收");
        expect([li.title(SUMMARY), li.list(second)]).toEqual([
          "第二版",
          ["sales 第 4 页，小王改了", "summary ✓ 第 2 页，收了"],
        ]);
      }),
    90_000,
  );

  test(
    "收了、整份退回、又收：历史里前一条撤不了，说现在算数的是哪一条；条上的撤掉照样撤，撤完还能收",
    () =>
      site(async ({ li, wang, url }) => {
        li.does("build");
        const mine = li.title(SUMMARY);
        wang.writes(SUMMARY, "小王改的三件事");
        const post = (path: string, body: object) =>
          fetch(`${url}api/${path}`, { method: "POST", body: js(body) }).then(r => r.json());
        await receives(li, wang, "1 项没定");
        await presses("收");
        await shows("小王发回的", "都定了", "小王的 [我的]", "收了", "撤掉");
        const { timeline } = (await (await fetch(`${url}api/archives`)).json()) as Block;
        await post("archive/restore", { id: timeline.at(-1).id });
        await shows("小王发回的", "1 项没定", "小王的 [我的]", "收", "不收");
        expect(li.title(SUMMARY)).toBe(mine);
        await presses("收");
        await shows("小王发回的", "都定了", "小王的 [我的]", "收了", "撤掉");
        await history("整份退回");
        await still(li, "撤不掉前一条", async () => {
          await tab.ui.command("history-undo-one", 2);
          await says("这一条不算数了", "现在算数的是后面那一条：小王的第 2 页（", "就撤那一条");
        });
        expect(li.title(SUMMARY)).toBe("小王改的三件事");
        await presses("撤掉");
        await shows("小王发回的", "1 项没定", "[小王的] 我的", "收", "不收");
        expect(li.title(SUMMARY)).toBe(mine);
        await presses("收");
        await shows("小王发回的", "都定了", "小王的 [我的]", "收了", "撤掉");
        expect(li.title(SUMMARY)).toBe("小王改的三件事");
      }),
    90_000,
  );

  test.each([
    ["在别处", (li: Desk) => li.drops(APPENDIX)],
    [
      "在页面上",
      async () => {
        await tab.go("appendix");
        await tab.ui.command("page-delete");
        await tab.ui.command("save");
      },
    ],
  ] as [string, (li: Desk) => unknown][])(
    "收过的页后来%s删掉了：清单上那一行给的是再收一次，收了又回来，那一行又给撤掉",
    (_, deletes) =>
      site(async ({ li, wang }) => {
        wang.adds(APPENDIX, "附录");
        await receives(li, wang, "1 项没定");
        await presses("收");
        await shows("小王发回的", "都定了", "(小王的) [我的]");
        await deletes(li);
        await until("文件没有了", async () => !li.pages().includes("06-appendix.forge"));
        await until("页面上没有那一页了", () => tab.run(`!window.DECK.pages.includes("appendix")`));
        const row = "✓ 你删掉的「附录」，收了";
        await until("清单换上了", async () => {
          const rows = await opens();
          if (rows.includes(`${row} ▸`)) return true;
          await tab.press("Escape");
          return false;
        });
        await choose(row);
        expect(await under()).toEqual(["再收一次"]);
        await choose("再收一次", "sub");
        await says("收了「附录」", "改动历史");
        expect(li.title(APPENDIX)).toBe("附录");
        expect(await opens()).toEqual(["✓ 第 6 页，收了 ▸", "-", "看小王的整份稿子"]);
        await choose("✓ 第 6 页，收了");
        expect(await under()).toEqual(["撤掉"]);
        await tab.press("Escape");
      }),
    90_000,
  );

  test(
    "打包给同事：说清带了什么，有没保存的先存，包好了说怎么打开",
    () =>
      site(async ({ li }) => {
        await tab.run(`localStorage.removeItem("deck-editor-name")`);
        await tab.run(`document.querySelector('#fe [data-cmd=menu-export]').click()`);
        expect((await tab.ui.menuWords()).map(row => row.replace(/ [⌘⇧].*$/, ""))).toEqual([
          "导出 PPTX",
          "导出 PDF",
          "导出网页",
          "导出能写批注的网页",
          "-",
          "打包给同事",
          "-",
          "打印，或存成 PDF",
        ]);
        await tab.run(`document.querySelector('#fe [data-cmd=menu-export]').click()`);
        await tab.retype("summary", "title", "还没保存的");
        await tab.ui.command("export-deck");
        const dialog = await until("面板开了", () => tab.ui.exportDialog());
        expect([dialog.title, dialog.said, dialog.go]).toEqual([
          "打包给同事",
          ["里面有讲稿、对内的页和批注，只给自己人", "有 1 处没保存"],
          "保存并打包",
        ]);
        await tab.run(
          `(n => (n.value = "小李", n.dispatchEvent(new Event("input")), n.dispatchEvent(new Event("change"))))([...document.querySelectorAll('.fe-export label')].find(n => n.textContent.includes('你的名字')).querySelector('input'))`,
        );
        await tab.ui.command("export-go");
        const end = await until("包好了", async () => {
          const said = await tab.ui.exportEnd();
          return said.length > 0 && said;
        });
        expect(end).toEqual([
          "开店计划-给同事.deck",
          "同事把文件交给自己的 AI，说“打开这份稿子”",
          "在访达里显示",
        ]);
        expect(li.title(SUMMARY)).toBe("还没保存的");
        const up = tempDir("forge-received-page-");
        expect(cli(up, ["new", join(up, "拷贝"), "--from", join(li.dir, end[0]!)]).out).toContain(
          "小李",
        );
        await tab.ui.command("export-deck");
        expect(
          await tab.run(`document.querySelector('.fe-export').textContent.includes('你的名字')`),
          "名字记下了，不再问",
        ).toBe(false);
        await tab.press("Escape");
      }),
    90_000,
  );

  test("打包给同事：写完名字按回车就打包；输入法在选字时按的回车不算", () =>
    site(async ({ li }) => {
      await tab.run(`localStorage.removeItem("deck-editor-name")`);
      await tab.ui.command("export-deck");
      await until("面板开了", () => tab.ui.exportDialog());
      await tab.run(
        `(n => (n.value = "小李", n.dispatchEvent(new Event("input"))))(document.activeElement)`,
      );
      await tab.enter(true);
      expect((await tab.ui.exportDialog())?.go).toBe("打包");
      await tab.enter();
      const end = await until("包好了", async () => {
        const said = await tab.ui.exportEnd();
        return said.length > 0 && said;
      });
      expect(end[0]).toBe("开店计划-给同事.deck");
      expect(await tab.run(`localStorage.getItem("deck-editor-name")`)).toBe("小李");
      expect(existsSync(join(li.dir, end[0]!))).toBe(true);
    }));

  test("发回改动：只有打开来的拷贝有；说改了哪几页，没改就说没有要发回的；没用上的图说它不发，发完也说", () => {
    const { li, wang, chen } = team();
    return site(
      async () => {
        await tab.run(`document.querySelector('#fe [data-cmd=menu-export]').click()`);
        expect((await tab.ui.menuWords())[0]).toStartWith("发回改动");
        await tab.run(`document.querySelector('#fe [data-cmd=menu-export]').click()`);
        const dialog = async () => {
          await tab.ui.command("export-changes");
          return until("面板开了", async () => {
            const now = await tab.ui.exportDialog();
            return now && now.said.length > 0 && now;
          });
        };
        const none = await dialog();
        expect([none.title, none.said, none.go]).toEqual([
          "发回改动",
          ["和拿到的时候一样，没有要发回的"],
          "打包",
        ]);
        expect(await tab.run(`document.querySelector('#fe-modal .fe-main').disabled`)).toBe(true);
        await tab.press("Escape");
        const unused = "assets/新图.svg 没有哪一页在用，不会发回去；要发就先把它用到页里";
        put(wang.dir, "assets/新图.svg", pic("new"));
        wang.writes(SALES, "小王改的销售额");
        wang.adds(APPENDIX, "附录");
        await until(
          "页面换上了",
          async () => (await tab.words("sales", "title")) === "小王改的销售额",
        );
        await tab.retype("summary", "title", "还没保存的");
        const some = await dialog();
        expect([some.said, some.go]).toEqual([
          [`改了第 4 页，加了 1 页。${unused}`, "有 1 处没保存"],
          "保存并打包",
        ]);
        await tab.ui.command("export-go");
        const end = await until("包好了", async () => {
          const said = await tab.ui.exportEnd();
          return said.length > 0 && said;
        });
        expect([end[0], end.at(-1)]).toEqual(["开店计划-小李改的.deck", "在访达里显示"]);
        expect(
          await tab.run(
            `[...document.querySelectorAll('#fe-exported li')].map(n => n.textContent)`,
          ),
        ).toContain(`注意，${unused}`);
        copyFileSync(join(wang.dir, end[0]!), join(li.dir, "back.deck"));
        expect(li.list("back.deck")).toEqual([
          "summary 第 2 页，小李改了",
          "sales 第 4 页，小李改了",
          "appendix 小李加的「附录」",
        ]);
      },
      { li: wang, wang: li, chen },
    );
  }, 90_000);
});
