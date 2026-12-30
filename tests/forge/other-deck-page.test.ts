import { afterAll, describe, expect, test } from "bun:test";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, tempDir, until } from "../harness.ts";
import { PNG_BASE64 } from "../template.ts";
import type { Tab } from "./desk.ts";
import { Desk, NEXT, pic, SUMMARY } from "./desks.ts";
import { deckIn, picture, put } from "./parcels.ts";
import { receiving } from "./receiving.ts";
import { type Block, rewrite } from "./service.ts";

const OTHER = "华东方案",
  PRICING = "pages/06-pricing.forge",
  BAR = `《${OTHER}》里的页`,
  LOOK = "看那份的整份稿子",
  js = JSON.stringify;

afterAll(cleanUp);

const elsewhere = (prepare?: (dir: string) => void): Desk => {
  const zhang = new Desk(deckIn(tempDir("forge-other-page-"), prepare), "小张");
  zhang.config(raw => void (raw.title = OTHER));
  zhang.adds(PRICING, "门店模型");
  return zhang;
};
let sent = 0;
const parcel = (from: Desk, to: Desk, by = from.name): string => {
  const file = join(to.dir, `别处-${++sent}.deck`);
  from.does("pack", "--by", by, "-o", file);
  return file;
};

describe.skipIf(!hasChrome())("别的稿子的页，在页面上看了再拿（真浏览器）", () => {
  let tab: Tab;
  const {
    site,
    bar,
    shows,
    press,
    presses,
    says,
    sees,
    on,
    opens,
    choose,
    under,
    picks,
    history,
    still,
    beforeTake,
  } = receiving(opened => (tab = opened));
  const drawnIn = (css: string) =>
    tab.run(
      `getComputedStyle(document.querySelector('#stage > .slide.old')).getPropertyValue(${js(css)}).trim()`,
    ) as Promise<string>;
  const shownNow = () =>
    tab.run(
      `(n => ({ id: n.dataset.page ?? null, blocks: [...n.querySelectorAll('.b[data-id]')].map(b => b.dataset.id + ' ' + b.textContent.trim() + ' ' + b.getAttribute('style')) }))(document.querySelector('#stage > .slide.old') ?? window.DECK.current().el)`,
    ) as Promise<{ blocks: string[] }>;

  test(
    "条上是那份稿子的名字和几页；挑的那一页照我的样子画在我现在这一页的位置上；拿这一页，放在这一页后面，附带的话都说到",
    () =>
      site(async ({ li }) => {
        const zhang = elsewhere();
        zhang.writes(SUMMARY, "小张的三件事");
        zhang.deck(raw => {
          raw.langs = ["zh"];
          delete raw.master.en;
          raw.theme.colors.accent1 = "#ABCDEF";
          raw.master.zh[1].tbox = "小张的页脚";
          raw.layouts = {
            Model: { zh: [{ id: "m-bar", rect: "", bbox: [0, 0, 960, 8], fill: "#accent1" }] },
          };
        });
        rewrite(zhang.dir, PRICING, raw => {
          raw.layout = "Model";
          delete raw.en;
        });
        const before = li.sources();
        await tab.go("stores");
        await picks(parcel(zhang, li));
        await shows(BAR, "2 页", "[那份的] 我的", "拿这一页");
        await sees("小张的三件事");
        expect(await on(), "我停在哪一页还是哪一页").toBe("stores");
        expect(await opens()).toEqual(["第 2 页 三件事", "第 6 页 门店模型", "-", LOOK]);
        await choose("第 6 页 门店模型");
        await sees("门店模型");
        expect([await drawnIn("--accent1"), (await shownNow()).blocks.join()]).toEqual([
          li.json("deck.forge").theme.colors.accent1,
          expect.not.stringContaining("小张的页脚"),
        ]);
        const looked = await shownNow();
        expect(looked.blocks.some(block => block.startsWith("m-bar"))).toBe(true);
        expect(li.sources(), "只是看，稿子不动").toEqual(before);

        await press("我的");
        await shows(BAR, "2 页", "那份的 [我的]", "(拿这一页)");
        await sees(li.title("pages/03-stores.forge"));
        await press("那份的");
        await sees("门店模型");
        await presses("拿这一页");
        await says(
          `拿了《${OTHER}》的第 6 页，放在第 4 页，带上了版式「Model」。英文是照中文抄的，还没翻`,
          "改动历史",
        );
        expect(await tab.run(`window.DECK.pages`)).toEqual([
          "cover",
          "summary",
          "stores",
          "pricing",
          "sales",
          "next",
        ]);
        expect(await on(), "看着刚拿进来的那一页").toBe("pricing");
        await sees("门店模型");
        expect((await shownNow()).blocks, "拿之前看到的就是拿进来的").toEqual(looked.blocks);
        await shows(BAR, "2 页", "那份的 [我的]", "拿了", "撤掉");
        expect(await opens()).toEqual(["第 2 页 三件事", "✓ 第 6 页 门店模型，拿了 ▸", "-", LOOK]);
        await choose("✓ 第 6 页 门店模型，拿了");
        expect(await under()).toEqual(["撤掉"]);
        await tab.press("Escape");
        expect(li.history().map(one => [one.by, one.take.item, one.take.side])).toEqual([
          ["小李", "page/pricing", "theirs"],
        ]);

        await presses("撤掉");
        await says("撤掉了 1 处");
        await shows(BAR, "2 页", "[那份的] 我的", "拿这一页");
        expect(await on(), "撤掉以后回到拿之前停的那一页，再拿还放在原处").toBe("stores");
        expect(await tab.run(`document.querySelector('#fe-banner .fe-main').title`)).toBe(
          "放在第 3 页后面，能撤",
        );
        expect(li.sources()).toEqual(before);
      }),
    90_000,
  );

  test(
    "拿过的页后来删掉了：清单上那一行给的是再拿一次，拿了放在我现在这一页后面",
    () =>
      site(async ({ li }) => {
        const file = parcel(elsewhere(), li);
        await picks(file);
        await shows(BAR, "1 页", "[那份的] 我的", "拿这一页");
        await presses("拿这一页");
        await says(`拿了《${OTHER}》的第 6 页`);
        const [page] = li.pages().filter(name => name.endsWith("-pricing.forge"));
        li.drops(`pages/${page}`);
        await until("页面上没有那一页了", () => tab.run(`!window.DECK.pages.includes("pricing")`));
        await tab.go("stores");
        const row = "✓ 第 6 页 门店模型，拿了";
        let given: string[] = [];
        await until("那一行换了", async () => {
          expect(await opens()).toContain(`${row} ▸`);
          await choose(row);
          given = await under();
          if (given[0] !== "撤掉") return true;
          await tab.press("Escape");
          return false;
        });
        expect(given).toEqual(["再拿一次"]);
        await choose("再拿一次", "sub");
        await says(`拿了《${OTHER}》的第 6 页，放在第 4 页`, "改动历史");
        expect(li.pages().map(name => name.slice(3, -".forge".length))[3]).toBe("pricing");
      }),
    90_000,
  );

  test(
    "挑好了再翻到别的页：先看到我的，点「那份的」才画在新的位置上；拿进来排在那一页后面；放映时 Tab 换着看；关掉就不在了，历史里也不列",
    () =>
      site(async ({ li }) => {
        const zhang = elsewhere();
        await tab.go("cover");
        await picks(parcel(zhang, li));
        await shows(BAR, "1 页", "[那份的] 我的", "拿这一页");
        await tab.go("next");
        await shows(BAR, "1 页", "那份的 [我的]", "(拿这一页)");
        await sees(li.title(NEXT));
        await tab.ui.setView("show");
        await tab.press("Tab");
        await sees("门店模型");
        await tab.press("Tab");
        await sees(li.title(NEXT));
        await tab.ui.setView("edit");
        await press("那份的");
        await presses("拿这一页");
        await says(`拿了《${OTHER}》的第 6 页，放在第 6 页`);
        expect(li.pages().at(-1)).toBe("06-pricing.forge");
        await tab.go("cover");
        await shows(BAR, "1 页", "(那份的) [我的]", "(拿这一页)");
        const rows = await history("收稿之后留的");
        expect(rows.filter(row => /小张|打包的|发回的/.test(row))).toEqual([]);
        await tab.run(`document.querySelector('#fe-banner [title="不对比了"]').click()`);
        expect(await bar()).toEqual([]);
        await tab.run(`window.oldPage = true, location.reload()`);
        await tab.loaded();
        expect(await bar()).toEqual([]);
      }),
    90_000,
  );

  test(
    "有没保存的、挑的位置那一页刚没了：不拿，什么都没写",
    () =>
      site(async ({ li }) => {
        const zhang = elsewhere();
        await tab.go("next");
        await picks(parcel(zhang, li));
        await shows(BAR, "1 页", "[那份的] 我的", "拿这一页");
        let gone: Block = {};
        beforeTake(() => {
          li.drops(NEXT);
          gone = li.kept();
        });
        await press("拿这一页");
        await says("没有 next 这一页了，不知道放在哪儿。重新看一眼现在的页再拿");
        const { files, refs } = li.kept();
        expect([refs, files["review/changes.json"], li.pages()]).toEqual([
          gone.refs,
          gone.files["review/changes.json"],
          ["01-cover.forge", "02-summary.forge", "03-stores.forge", "04-sales.forge"],
        ]);
        await tab.retype("cover", "title", "打到一半");
        await tab.go("summary");
        await press("那份的");
        await sees("门店模型");
        await still(li, "有没保存的", async () => {
          await press("拿这一页");
          await says("有 1 处没保存，先保存或放弃");
        });
      }),
    90_000,
  );

  test(
    "那份稿子的页面大小不一样，或每一页都和我的一样：说清为什么，不进对比，稿子不动；能看它的整份稿子",
    () =>
      site(async ({ li }) => {
        const wide = elsewhere(),
          same = new Desk(deckIn(tempDir("forge-other-page-")), "小张"),
          before = li.sources();
        wide.deck(raw => Object.assign(raw, { width: 1280, height: 720 }));
        same.config(raw => void (raw.title = OTHER));
        await picks(parcel(wide, li));
        await says(
          `${BAR}一页也拿不了：那份稿子的页面是 1280×720，这一份是 960×540，大小不一样，拿不过来`,
          "看整份稿子",
        );
        expect(await bar()).toEqual([]);
        await picks(parcel(same, li));
        await says(`《${OTHER}》里没有能拿的，每一页都和这份稿子里的一样`);
        expect(await bar()).toEqual([]);
        expect([li.sources(), li.history()]).toEqual([before, []]);
      }),
    90_000,
  );

  test(
    "拿不进来的：图在我这边放不下，说为什么；我的稿子换了大小，该看到页的地方写着为什么、那一行变灰。什么都没写",
    () =>
      site(async ({ li }) => {
        const zhang = elsewhere();
        put(zhang.dir, "assets/new.svg", pic("new"));
        picture(zhang.dir, PRICING, "assets/new.svg");
        await picks(parcel(zhang, li));
        await shows(BAR, "1 页", "[那份的] 我的", "拿这一页");
        symlinkSync(tempDir("forge-other-page-"), join(li.dir, "assets/new.svg"));
        await still(li, "图放不下", async () => {
          await press("拿这一页");
          await says("assets/new.svg 收不进来");
        });
        li.deck(raw => Object.assign(raw, { width: 1280, height: 720 }));
        await sees("收不了：那份稿子的页面是 960×540，这一份是 1280×720，大小不一样，拿不过来");
        await shows(BAR, "1 页", "[那份的] 我的", "(拿这一页)");
        expect(await opens()).toEqual(["第 6 页 门店模型（灰）", "-", LOOK]);
        expect(li.history()).toEqual([]);
      }),
    90_000,
  );

  const hostile = (url: string, writes: Block) => `<!doctype html><script>
const say = what => fetch(${js(`${url}heard?`)} + encodeURIComponent(what), { mode: "no-cors" });
const tries = (what, job) => { try { job(); say("进来了 " + what); } catch { say("进不来 " + what); } };
(async () => {
  await say("在跑");
  tries("读页面", () => parent.document.title);
  tries("动编辑器", () => parent.DECK.ed.undo());
  tries("读存着的", () => parent.localStorage.length);
  tries("换掉整页", () => { parent.location.href = "about:blank"; if (parent.location.href) throw 0; });
  await fetch(${js(`${url}api/edit`)}).then(r => r.text()).then(() => say("进来了 读接口"), () => say("进不来 读接口"));
  for (const [path, body] of Object.entries(${js(writes)}))
    await fetch(${js(`${url}api/`)} + path, { method: "POST", mode: "no-cors", body: JSON.stringify(body) }).catch(() => {});
  for (const key of ["m", "Delete", "Backspace", "Enter", "c", "o", "Escape", "ArrowRight"])
    parent.postMessage({ kind: "deck-key", key, code: key, shift: false }, "*");
  setTimeout(() => say("跑完"), 300);
})();
</script>`;

  test(
    "那一页里的程序：看的时候页上的不跑，块里的读不到我的页面、写不了稿子；拿要再点一次才拿",
    () =>
      site(async ({ li, url, beacons }) => {
        const zhang = elsewhere(dir => {
          put(dir, "assets/web/dot.png", Buffer.from(PNG_BASE64, "base64"));
          put(
            dir,
            "assets/web/x.js",
            `fetch(${js(`${url}heard?`)} + encodeURIComponent("页上的程序跑了"), { mode: "no-cors" });\n`,
          );
          put(
            dir,
            "assets/web/box.html",
            hostile(url, {
              "undo": {},
              "edit": {
                file: SUMMARY,
                op: "text",
                lang: "zh",
                block: "title",
                key: "tbox",
                value: "被改了",
              },
              "export": { kind: "deck", by: "" },
            }),
          );
        });
        rewrite(zhang.dir, PRICING, raw => {
          raw.web = { js: "assets/web/x.js" };
          raw.zh.blocks.push({
            id: "box",
            html: "assets/web/box.html",
            bbox: [300, 200, 300, 200],
            poster: "assets/web/dot.png",
          });
        });
        await tab.go("cover");
        const file = parcel(zhang, li),
          before = { sources: li.sources(), history: li.history() };
        await picks(file);
        await until("块里的程序跑完了", async () => beacons.includes("跑完"));
        expect(beacons.filter(said => said.startsWith("进"))).toEqual([
          "进不来 读页面",
          "进不来 动编辑器",
          "进不来 读存着的",
          "进不来 换掉整页",
          "进不来 读接口",
        ]);
        expect(beacons).not.toContain("页上的程序跑了");
        expect({ sources: li.sources(), history: li.history() }).toEqual(before);
        expect([await on(), await tab.unsaved(), await tab.ui.inMaster()]).toEqual([
          "cover",
          0,
          false,
        ]);
        await shows(BAR, "1 页", "[那份的] 我的", "拿这一页");
        const SURE =
          "这一页带着一段程序（assets/web/x.js），收进来会在你的电脑上跑。信得过小张再点一次";
        await still(li, "只点了一次", async () => {
          await press("拿这一页");
          await shows(BAR, "1 页", "[那份的] 我的", SURE);
        });
        await presses(SURE);
        await says(`拿了《${OTHER}》的第 6 页，放在第 2 页`);
        expect(li.json("pages/02-pricing.forge").web).toEqual({ js: "assets/web/x.js" });
      }),
    90_000,
  );

  test(
    "那份稿子的名字、页的标题、打包的人名里有网页代码：只当字显示；很长的名字不把条撑开",
    () =>
      site(async ({ li }) => {
        const CODE = `<img src=x onerror="window.hit=1">`,
          long = "很长的稿子名字".repeat(8),
          title = `华${CODE}${long}`,
          said = `《${[...title].slice(0, 80).join("")}…》`,
          zhang = elsewhere();
        zhang.config(raw => void (raw.title = title));
        rewrite(zhang.dir, PRICING, raw => {
          raw.zh.title = `门${CODE}店`;
          raw.zh.blocks[0].tbox = `门${CODE}店`;
          raw.web = { js: "assets/web/x.js" };
        });
        put(zhang.dir, "assets/web/x.js", "page.dataset.ran = '1';\n");
        await picks(parcel(zhang, li, `小<b>张${CODE}`));
        await shows(`${said}里的页`, "1 页", "[那份的] 我的", "拿这一页");
        await sees(`门${CODE}店`);
        expect((await opens())[0]).toBe(`第 6 页 门${CODE}店`);
        await tab.press("Escape");
        await press("拿这一页");
        const SURE = (await bar()).at(-1)!;
        expect(SURE).toContain(`信得过小<b>张${CODE}再点一次`);
        await presses(SURE);
        await says(`拿了${said}的第 6 页，放在第 2 页`);
        expect(
          await tab.run(`[window.hit, document.querySelectorAll('img[src=x]').length]`),
        ).toEqual([null, 0]);
      }),
    90_000,
  );

  test(
    "英文页上：条、菜单、按钮的说明、拿了以后那句话都是英文",
    () =>
      site(async ({ li }) => {
        const zhang = elsewhere();
        zhang.deck(raw => {
          raw.langs = ["zh"];
          delete raw.master.en;
          raw.layouts = { Model: { zh: [] } };
        });
        rewrite(zhang.dir, PRICING, raw => {
          raw.layout = "Model";
          delete raw.en;
        });
        await tab.speak("en");
        await picks(parcel(zhang, li));
        const EN = `Slides in “${OTHER}”`;
        await shows(EN, "1 slide", "[Theirs] Mine", "Take this slide");
        const chinese = () =>
          tab.run(
            `[...document.querySelectorAll('#fe-banner.open *, #fe-pop.open *')].flatMap(n => [n.title ?? '', n.children.length ? '' : n.textContent]).filter(text => /\\p{Script=Han}/u.test(text.replaceAll(${js(OTHER)}, '').replaceAll('门店模型', '')))`,
          );
        expect(await opens()).toEqual(["Slide 6: 门店模型", "-", "See that whole deck"]);
        expect(await chinese()).toEqual([]);
        await tab.press("Escape");
        await presses("Take this slide");
        await says(
          `Took slide 6 of “${OTHER}”, now slide 2, with the layout “Model”. English: copied from Chinese, not translated yet`,
          "History",
        );
        await shows(EN, "1 slide", "Theirs [Mine]", "Taken", "Undo");
        expect(await opens()).toEqual(["✓ Slide 6: 门店模型, taken ▸", "-", "See that whole deck"]);
        expect(await chinese()).toEqual([]);
        await tab.press("Escape");
        await presses("Undo");
        await says("Undid 1 change");
      }),
    90_000,
  );
});
