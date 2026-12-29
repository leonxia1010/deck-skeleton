import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DECK, named, rewrite, Service, STORES, SUMMARY } from "./service.ts";

type Seen = {
  revs: Record<string, string>;
  files: Record<string, string>;
  web: Record<string, string>;
};
type Answer = {
  drawn: Seen & { pages: string[]; frame: string };
  changed: { file: string; rev: string; raw: any; secs: string[]; notes: object; look?: string }[];
  web: Record<string, string>;
};

const opened = async (deck: Service): Promise<Answer["drawn"]> =>
  JSON.parse(
    (await (await fetch(deck.base)).text()).match(
      /Object\.assign\(window\.DECK,(\{.*\})\)<\/script>\s*$/,
    )![1]!,
  ).drawn;
const since = async (deck: Service, seen: Seen): Promise<Answer> =>
  (await deck.post("/api/since", seen)).body as Answer;
const files = (answer: Answer) => answer.changed.map(page => page.file);
const drawing = (color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="${color}"/></svg>`;

describe("从我画的那一份到现在，外面改了什么", () => {
  test("什么都没改：一页都不给；改了一页：只给那一页，带着新的字；照新的再问，又是一页都不给", () =>
    Service.use(async deck => {
      const seen = await opened(deck);
      expect(await since(deck, seen)).toEqual({ drawn: seen, changed: [], web: {} });
      deck.outside(STORES, raw => void (named(raw.zh.blocks, "sub").tbox = "外面改的一句"));
      const told = await since(deck, seen);
      expect(files(told)).toEqual([STORES]);
      expect(told.changed[0]!.secs.map(html => html.includes("外面改的一句"))).toEqual([
        true,
        false,
      ]);
      expect(told.changed[0]!.rev).toBe(await deck.rev(STORES));
      expect(files(await since(deck, told.drawn))).toEqual([]);
    }));

  test("自己存的那一页，拿存完的版本来问，不算外面改的；跟着又在外面改了另一页，只给另一页", () =>
    Service.use(async deck => {
      const seen = await opened(deck),
        { body } = await deck.change(SUMMARY, "text", { id: "title", value: "自己改的" });
      const mine = { ...seen, revs: { ...seen.revs, [SUMMARY]: body.rev } };
      expect(files(await since(deck, mine))).toEqual([]);
      deck.outside(STORES, raw => void (named(raw.zh.blocks, "sub").tbox = "外面改的一句"));
      expect(files(await since(deck, mine))).toEqual([STORES]);
    }));

  test("前面加了一页，后面的文件名都换了号：只给加的那一页，页的顺序是新的", () =>
    Service.use(async deck => {
      const seen = await opened(deck),
        { body } = await deck.change("pages/01-cover.forge", "page-add", {
          file: "pages/02-page.forge",
          after: "pages/01-cover.forge",
          value: null,
          pages: seen.pages,
        });
      expect(body.pages).toHaveLength(seen.pages.length + 1);
      const told = await since(deck, seen);
      expect(files(told)).toEqual(["pages/02-page.forge"]);
      expect(told.drawn.pages).toEqual(body.pages);
    }));

  test("改了母版：给 deck.forge，里面是每一页和每个版式；改了主题色：样式变了", () =>
    Service.use(async deck => {
      const seen = await opened(deck);
      deck.outside(DECK, raw => void (raw.theme.colors.accent1 = "#123456"));
      const told = await since(deck, seen);
      expect(files(told)).toEqual([DECK]);
      expect(told.changed[0]!.secs.length).toBeGreaterThan(2 * seen.pages.length);
      expect([told.changed[0]!.look!.includes("--accent1:#123456"), told.drawn.frame]).toEqual([
        true,
        seen.frame,
      ]);
    }));

  test("图的文件换了、页没改：给用它的那一页；没见过的图不算换了", () =>
    Service.use(
      async deck => {
        const seen = await opened(deck);
        writeFileSync(join(deck.dir, "assets/one.svg"), drawing("blue"));
        const told = await since(deck, seen);
        expect(files(told)).toEqual([STORES]);
        expect(told.changed[0]!.rev).toBe(seen.revs[STORES]!);
        expect(files(await since(deck, { ...seen, files: {} }))).toEqual([]);
      },
      dir => {
        mkdirSync(join(dir, "assets"), { recursive: true });
        writeFileSync(join(dir, "assets/one.svg"), drawing("red"));
        rewrite(
          dir,
          STORES,
          raw =>
            void raw.zh.blocks.push({ id: "pic", image: "assets/one.svg", bbox: [10, 10, 50, 50] }),
        );
      },
    ));

  test("图和网页块原样再存了一遍：一页都不给；跟着真的换了，照样给", () =>
    Service.use(
      async deck => {
        const seen = await opened(deck),
          again = (file: string) => writeFileSync(join(deck.dir, file), deck.text(file));
        ["assets/one.svg", "assets/live.html", "assets/live.css"].forEach(again);
        expect(await since(deck, seen)).toEqual({ drawn: seen, changed: [], web: {} });
        writeFileSync(join(deck.dir, "assets/one.svg"), drawing("tan"));
        const told = await since(deck, seen);
        expect(files(told)).toEqual([STORES]);
        again("assets/one.svg");
        expect(files(await since(deck, told.drawn))).toEqual([]);
        writeFileSync(join(deck.dir, "assets/one.svg"), drawing("red"));
        expect(files(await since(deck, told.drawn))).toEqual([STORES]);
      },
      dir => {
        mkdirSync(join(dir, "assets"), { recursive: true });
        writeFileSync(join(dir, "assets/one.svg"), drawing("red"));
        writeFileSync(
          join(dir, "assets/live.html"),
          `<!doctype html><link rel="stylesheet" href="live.css"><p>原来的</p>`,
        );
        writeFileSync(join(dir, "assets/live.css"), "p { color: red }");
        rewrite(
          dir,
          STORES,
          raw =>
            void raw.zh.blocks.push(
              { id: "pic", image: "assets/one.svg", bbox: [10, 10, 50, 50] },
              {
                id: "live",
                html: "assets/live.html",
                poster: "assets/one.svg",
                bbox: [10, 100, 100, 100],
              },
            ),
        );
      },
    ));

  test("网页块的源文件换了：给用它的那一页和新的源码", () =>
    Service.use(
      async deck => {
        const seen = await opened(deck);
        expect((await since(deck, seen)).web).toEqual({});
        writeFileSync(join(deck.dir, "assets/live.html"), "<!doctype html><p>后来的</p>");
        const told = await since(deck, seen);
        expect(files(told)).toEqual([STORES]);
        expect(told.web["assets/live.html"]).toContain("后来的");
      },
      dir => {
        mkdirSync(join(dir, "assets"), { recursive: true });
        writeFileSync(join(dir, "assets/live.html"), "<!doctype html><p>原来的</p>");
        writeFileSync(join(dir, "assets/still.svg"), drawing("red"));
        rewrite(
          dir,
          STORES,
          raw =>
            void raw.zh.blocks.push({
              id: "live",
              html: "assets/live.html",
              poster: "assets/still.svg",
              bbox: [10, 10, 100, 100],
            }),
        );
      },
    ));

  test.each<[string, string, (raw: any) => void]>([
    ["稿子名", "deck.json", raw => void (raw.title = "换了名字")],
    ["参考线", DECK, raw => void (raw.guides = [{ orient: "v", pos: 77 }])],
    ["页面大小", DECK, raw => void (raw.width = 1000)],
  ])("改了%s：外框变了，要重新打开", (_, file, touch) =>
    Service.use(async deck => {
      const { frame, ...seen } = await opened(deck);
      deck.outside(file, touch);
      expect((await since(deck, seen)).drawn.frame).not.toBe(frame);
    }),
  );

  test("只改一页的字、标一处只给对内看：外框不变", () =>
    Service.use(async deck => {
      const seen = await opened(deck);
      deck.outside(
        STORES,
        raw => void Object.assign(named(raw.zh.blocks, "sub"), { tbox: "改了", for: ["internal"] }),
      );
      const { drawn } = await since(deck, seen);
      expect(drawn.frame).toEqual(seen.frame);
    }));

  test("稿子写坏的时候问：照上一份好的答；改好了再问，给改过的页", () =>
    Service.use(async deck => {
      const seen = await opened(deck),
        good = deck.text(STORES);
      writeFileSync(join(deck.dir, STORES), "{");
      expect(files(await since(deck, seen))).toEqual([]);
      writeFileSync(join(deck.dir, STORES), good.replace("sub", "sub2"));
      expect(files(await since(deck, seen))).toEqual([STORES]);
    }));
});
