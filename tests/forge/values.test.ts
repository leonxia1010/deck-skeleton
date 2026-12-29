import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { cleanUp, hasChrome, tempDir } from "../harness.ts";
import {
  AT_ONCE,
  Bench,
  everything,
  FAST,
  oneOfEach,
  PAYLOADS,
  readAll,
  sweep,
  type Tally,
  type Value,
  valuesOf,
} from "./values.ts";

const WRITTEN = [
  "fonts.[].family",
  "fonts.[].weight",
  "fonts.[].style",
  "favicon",
  "title.zh",
  "external.name.zh",
  "页面 section",
  "页面 tbox blocks.[].id",
  "页面 tbox runs.[].text",
  "页面 tbox runs.[].href",
  "页面 tbox blocks.[].st",
  "页面 chart chart.legend.st",
  "页面 image blocks.[].image",
];

afterAll(cleanUp);

describe.skipIf(!hasChrome())("稿子里的每个值，写什么都还是那个值", () => {
  let chrome: Chrome, bench: Bench, dir: string, values: Value[];
  beforeAll(async () => {
    dir = join(tempDir("forge-values-"), "deck");
    everything(dir);
    values = oneOfEach(valuesOf(readAll(dir)));
    chrome = Chrome.open(tempDir("forge-values-chrome-"));
    bench = await Bench.open(chrome);
  }, 60_000);
  afterAll(async () => {
    bench?.close();
    await chrome?.close();
  });
  const wrong = ({ bad, odd }: Tally) =>
    [...bad, ...odd].map(
      ({ value, payload, drawn, found }) =>
        `${value.kind}，${payload}，${drawn}：${found.join("、")}`,
    );

  test("每一种值都试一遍：要么说清原因停下，要么页面里不多一样东西", async () => {
    const tally = await sweep(bench, dir, values, AT_ONCE, undefined, ["working"]);
    expect(wrong(tally)).toEqual([]);
    expect([tally.values > 300, tally.tried - tally.refused > 400]).toEqual([true, true]);
  }, 180_000);

  test("写进属性、样式、脚本和正文的几种值，在改稿的网页、发出去的网页、单画的一页里都试", async () => {
    const written = WRITTEN.map(kind => values.find(value => value.kind.endsWith(kind))!);
    expect(
      wrong(
        await sweep(
          bench,
          dir,
          written,
          PAYLOADS.filter(({ name }) => FAST.has(name)),
        ),
      ),
    ).toEqual([]);
  }, 180_000);
});
