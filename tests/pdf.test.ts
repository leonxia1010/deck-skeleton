import { describe, expect, test } from "bun:test";
import { hasChrome, newDeck, skipping } from "./harness.ts";
import { markInternal, pdfInfo, pdfText, SECRET } from "./made.ts";

const POPPLER = !!Bun.which("pdftotext") && !!Bun.which("pdfinfo");
const SKIP = skipping("pdf.test.ts", { Pdf: !hasChrome() ? "没有 Chrome" : POPPLER ? "" : "没装 poppler（pdftotext、pdfinfo）" });

describe.skipIf(!!SKIP.Pdf)("Pdf", () => {
  test("三种版本、两种语言各出一份，名字照 pptx 的规矩，宽屏大小，字能搜到", async () => {
    await using deck = newDeck();
    markInternal(deck);
    const names: Record<string, [string, string]> = {
      internal: ["稿子-internal.pdf", "稿子-en-internal.pdf"],
      external: ["稿子.pdf", "稿子-en.pdf"],
      presenter: ["稿子-presenter.pdf", "稿子-en-presenter.pdf"],
    };
    for (const [vid, [zh, en]] of Object.entries(names)) {
      const said = deck.runOk("pdf", "--version", vid);
      expect(said).toContain(`已转好 ${deck.path(zh)}：${vid === "internal" ? 5 : 4} 页（zh-Hans）`);
      expect(said).toContain(`已转好 ${deck.path(en)}：${vid === "internal" ? 5 : 4} 页（en）`);
      expect(pdfInfo(deck.path(zh))).toEqual({ pages: vid === "internal" ? 5 : 4, size: "960 x 540 pts" });
      expect(pdfText(deck.path(zh))).toContain("一段字放一个块");
      expect(pdfText(deck.path(en))).toContain("One block per paragraph");
      expect(said.includes("只给自己人")).toBe(vid === "internal");
    }
    expect(pdfText(deck.path("稿子-internal.pdf"))).toContain(SECRET);
    for (const f of ["稿子.pdf", "稿子-en.pdf", "稿子-presenter.pdf"]) expect(pdfText(deck.path(f))).not.toContain(SECRET);
  });

  test("链接还在，点得开", async () => {
    await using deck = newDeck();
    deck.runOk("pdf", "--lang", "zh-Hans");
    expect(deck.bytes("稿子.pdf").toString("latin1")).toContain("/URI (https://example.com/)");
  });

  test("-o 只和 --lang 一起用；没有的版本直说", async () => {
    await using deck = newDeck();
    const out = deck.tmp + "/别处.pdf";
    expect(deck.runOk("pdf", "--lang", "en", "-o", out)).toContain(`已转好 ${out}：5 页（en）`);
    expect(pdfInfo(out).pages).toBe(5);
    expect(deck.run("pdf", "-o", out).err).toContain("-o 只能和 --lang 一起用");
    expect(deck.run("pdf", "--version", "客户").err).toContain("这份稿子没有叫 客户 的版本。有的是：internal、external、presenter");
  });
});
