import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { Chrome, evaluate, openPage } from "../src/deck/chrome.ts";
import { hasChrome, newDeck, skipping, until, type Deck, type Server } from "./harness.ts";
import { MADE, madePage, markInternal, pdfInfo, pdfText, SECRET } from "./made.ts";
import { readPptx } from "./pptx.ts";

const POPPLER = !!Bun.which("pdftotext") && !!Bun.which("pdfinfo");
const SKIP = skipping("export.test.ts", {
  Export: !hasChrome() ? "没有 Chrome" : POPPLER ? "" : "没装 poppler（pdftotext、pdfinfo）",
});

async function exported(
  s: Server,
  version: string,
  format: string,
  lang = "zh-Hans",
): Promise<any> {
  const started = await s.post("/api/export", { version, format, lang });
  expect(started.status).toBe(200);
  return until(
    `导出 ${version} ${format}`,
    async () => {
      const r = (await s.get("/api/export")).body;
      return r.state === "running" ? false : r;
    },
    100,
  );
}

function contentOf(file: string): string {
  if (file.endsWith(".pdf")) return pdfText(file);
  if (file.endsWith(".pptx")) return JSON.stringify(readPptx(file));
  return readFileSync(file, "utf8");
}

function stubOpen(deck: Deck, code = 0): { env: Record<string, string>; calls: () => string } {
  const bin = join(deck.tmp, "bin"),
    log = join(deck.tmp, "open.log");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "open"), `#!/bin/sh\nprintf '%s\\n' "$@" >> "${log}"\nexit ${code}\n`);
  chmodSync(join(bin, "open"), 0o755);
  writeFileSync(log, "");
  return { env: { PATH: `${bin}:${process.env.PATH}` }, calls: () => readFileSync(log, "utf8") };
}

const NOTES = "讲者备注写在这里";

async function whoInDialog(deck: Deck, s: Server): Promise<string[]> {
  const chrome = Chrome.open(join(deck.tmp, "chrome"));
  try {
    const page = await openPage(chrome);
    await chrome.call("Page.navigate", { url: s.url + "/" }, page);
    await chrome.wait("Page.loadEventFired", page);
    return await evaluate(
      chrome,
      page,
      `new Promise(function (ok) {
      (function look() {
        var b = [].find.call(document.querySelectorAll('button'), function (x) { return x.textContent === '导出' && !x.style.display; });
        if (!b) return setTimeout(look, 50);
        b.click();
        ok([].map.call(document.querySelector('#sh-dlg .sh-choice').children, function (x) { return x.textContent; }));
      })();
    })`,
    );
  } finally {
    await chrome.close();
  }
}

const NAMES: Record<string, Record<string, string>> = {
  internal: { html: "稿子-internal.html", pptx: "稿子-internal.pptx", pdf: "稿子-internal.pdf" },
  external: { html: "稿子.html", pptx: "稿子.pptx", pdf: "稿子.pdf" },
  presenter: {
    html: "稿子-presenter.html",
    pptx: "稿子-presenter.pptx",
    pdf: "稿子-presenter.pdf",
  },
};

describe.skipIf(!!SKIP.Export)("Export", () => {
  for (const version of Object.keys(NAMES)) {
    test(`${version} 三种格式各出一份，名字对，对外的查不到内部的字，都没有导出按钮`, async () => {
      await using deck = newDeck();
      markInternal(deck);
      const s = await deck.serve();
      for (const format of ["html", "pptx", "pdf"]) {
        const done = await exported(s, version, format);
        expect([done.state, done.error, done.name, done.file]).toEqual([
          "done",
          "",
          NAMES[version]![format],
          deck.path(NAMES[version]![format]!),
        ]);
        expect(done.onlyOurs).toBe(
          version === "internal" || (version === "presenter" && format !== "pdf"),
        );
        const text = contentOf(done.file);
        expect(text.includes(SECRET)).toBe(version === "internal");
        expect(text).not.toContain("exportDlg");
        expect(text).not.toContain("导出");
        expect(text).toContain("一段字放一个块");
      }
      if (version === "internal")
        expect(pdfInfo(deck.path("稿子-internal.pdf"))).toEqual({
          pages: 5,
          size: "960 x 540 pts",
        });
    });
  }

  test("别的语言出自己的 PPTX 和 PDF，网页一份装着所有语言", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    expect((await exported(s, "external", "pdf", "en")).name).toBe("稿子-en.pdf");
    expect(pdfText(deck.path("稿子-en.pdf"))).toContain("One block per paragraph");
    expect((await exported(s, "external", "pptx", "en")).name).toBe("稿子-en.pptx");
    expect((await exported(s, "external", "html", "en")).name).toBe("稿子.html");
  });

  test("一次只出一份；进度只给名字和秒数，命令打的字进终端，不给页面", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    expect(
      (await s.post("/api/export", { version: "external", format: "pptx", lang: "zh-Hans" }))
        .status,
    ).toBe(200);
    const second = await s.post("/api/export", {
      version: "external",
      format: "pdf",
      lang: "zh-Hans",
    });
    expect(second).toEqual({ status: 409, body: { error: "正在出 稿子.pptx，出完再导出下一份" } });
    const replies: any[] = [];
    await until(
      "PPTX 出完",
      async () => {
        replies.push((await s.get("/api/export")).body);
        return replies.at(-1).state === "done";
      },
      100,
    );
    expect(replies[0]).toMatchObject({
      state: "running",
      name: "稿子.pptx",
      seconds: expect.any(Number),
    });
    expect(replies.filter(r => JSON.stringify(r).includes("已转好"))).toEqual([]);
    expect(s.log()).toContain(`已转好 ${deck.path("稿子.pptx")}：5 页（zh-Hans）`);
    expect(deck.has("稿子.pdf")).toBe(false);
  });

  test("参数不对的不出", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    expect(
      (await s.post("/api/export", { version: "客户", format: "pdf", lang: "zh-Hans" })).status,
    ).toBe(400);
    expect(
      (await s.post("/api/export", { version: "external", format: "docx", lang: "zh-Hans" }))
        .status,
    ).toBe(400);
    expect(
      (await s.post("/api/export", { version: "external", format: "pdf", lang: "fr" })).status,
    ).toBe(400);
    expect((await s.get("/api/export")).body).toEqual({ state: "idle" });
    expect((await s.post("/api/export/reveal", {})).status).toBe(409);
  });

  test("开 --lan 时，别的设备不能导出、不能看检查、不能在访达里显示", async () => {
    await using deck = newDeck();
    const s = await deck.serve({ lan: true });
    const host = {
      host: await until(
        "服务打出局域网地址",
        async () => /其他设备：http:\/\/([^:/]+):/.exec(s.log())?.[1],
      ),
    };
    expect(
      (await s.post("/api/export", { version: "external", format: "html", lang: "zh-Hans" }, host))
        .status,
    ).toBe(403);
    expect((await s.get("/api/export", host)).status).toBe(403);
    expect((await s.get("/api/check?version=external&lang=zh-Hans", host)).status).toBe(403);
    expect((await s.post("/api/export/reveal", {}, host)).status).toBe(403);
    expect(deck.has("稿子.html")).toBe(false);
  });

  test("导出前检查：报出截断的字和字压字，不报叠在色块上的字；对外版不查只给自己人的页", async () => {
    await using deck = newDeck();
    madePage(deck, "made", MADE);
    deck.write("pages/07-made.html", "<!-- for: internal -->\n" + deck.read("pages/07-made.html"));
    const s = await deck.serve();
    const inside = (await s.get("/api/check?version=internal&lang=zh-Hans")).body.found;
    const kinds = inside.map((f: any) => f.kind).sort();
    expect(kinds).toEqual(["canvas", "cut", "number", "overlap", "small"]);
    expect(inside.find((f: any) => f.kind === "cut")).toEqual({
      kind: "cut",
      n: 6,
      page: "made",
      text: "<p.cut>「这一段字写得很长很长，框只有一行…」 里面的东西比框大，露到框外面了",
    });
    expect(JSON.stringify(inside)).not.toContain("叠在色块上的字");
    expect((await s.get("/api/check?version=external&lang=zh-Hans")).body).toEqual({ found: [] });
    expect((await s.get("/api/check?version=客户&lang=zh-Hans")).status).toBe(400);
  });

  test("没分内外的稿子只有带讲稿、不带讲稿两项", async () => {
    await using deck = newDeck();
    expect(await whoInDialog(deck, await deck.serve())).toEqual(["带讲稿", "不带讲稿"]);
  });

  for (const format of ["html", "pptx", "pdf"]) {
    test(`没分内外的稿子导出 ${format}：带讲稿、不带讲稿各出的文件名对`, async () => {
      await using deck = newDeck();
      const s = await deck.serve();
      const talk = await exported(s, "presenter", format),
        bare = await exported(s, "external", format);
      expect([talk.name, talk.onlyOurs]).toEqual([`稿子-presenter.${format}`, format !== "pdf"]);
      expect([bare.name, bare.onlyOurs]).toEqual([`稿子.${format}`, false]);
      expect(contentOf(talk.file).includes(NOTES)).toBe(format !== "pdf");
      expect(contentOf(bare.file)).not.toContain(NOTES);
    });
  }

  test("在访达里显示的是刚导出的那个文件", async () => {
    await using deck = newDeck();
    const open = stubOpen(deck);
    const s = await deck.serve({ env: open.env });
    expect(await s.post("/api/export/reveal", {})).toEqual({
      status: 409,
      body: { error: "还没有导出好的文件" },
    });
    await exported(s, "external", "html");
    expect(await s.post("/api/export/reveal", {})).toEqual({
      status: 200,
      body: { shown: deck.path("稿子.html") },
    });
    expect(open.calls()).toBe(`-R\n${deck.path("稿子.html")}\n`);
    deck.remove("稿子.html");
    expect(await s.post("/api/export/reveal", {})).toEqual({
      status: 409,
      body: { error: "稿子.html 不在稿子目录里了" },
    });
    expect(open.calls()).toBe(`-R\n${deck.path("稿子.html")}\n`);
  });

  test("访达没打开时说一句，不说打开了", async () => {
    await using deck = newDeck();
    const open = stubOpen(deck, 1);
    const s = await deck.serve({ env: open.env });
    await exported(s, "external", "html");
    expect(await s.post("/api/export/reveal", {})).toEqual({
      status: 409,
      body: { error: "访达没打开 稿子.html" },
    });
    expect(open.calls()).toBe(`-R\n${deck.path("稿子.html")}\n`);
  });

  test("导出失败时把原因给页面", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.swap(
      "text",
      "<li>列表用 ul 和 li 写，转出来是带项目符号的段落</li>",
      '<li data-for="internal">没写结束标签',
    );
    const done = await exported(s, "external", "html");
    expect(done.state).toBe("failed");
    expect(done.error).toContain("data-for");
    expect(basename(done.file)).toBe("稿子.html");
  });
});
