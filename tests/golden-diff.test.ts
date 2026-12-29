import { expect, test } from "bun:test";
import { diff } from "../scripts/golden-diff.ts";

const json = (a: unknown, b: unknown, tolerance?: number) =>
  diff({ kind: "json", data: a, tolerance }, { kind: "json", data: b }, new Map()).diff;

test("金样比 JSON：一样的不报，键的顺序不算，差在容差里的数不算", () => {
  expect(json({ a: 1, b: { c: ["x", null] } }, { b: { c: ["x", null] }, a: 1 })).toBeNull();
  expect(json({ box: { x: 1 } }, { box: { x: 1.4 } }, 0.5)).toBeNull();
});

test.each([
  ["里层的数", { box: { x: 1 } }, { box: { x: 2 } }, "$.box.x：A 1，B 2"],
  [
    "列表里对象的字",
    { list: [{ t: "甲" }] },
    { list: [{ t: "乙" }] },
    "$.list[0].t 第 1 行（第 0 字）起：A「甲」 B「乙」",
  ],
  [
    "多出来的键",
    { box: { x: 1, y: 2 } },
    { box: { x: 1, z: 3 } },
    "$.box：只有 A 有 y，只有 B 有 z",
  ],
  ["列表的长短", { list: [1] }, { list: [1, 2] }, "$.list：A 1 项，B 2 项"],
  ["一边是对象一边是列表", { v: { x: 1 } }, { v: [1] }, '$.v：A {"x":1}，B [1]'],
  ["一边是对象一边是空", { v: {} }, { v: null }, "$.v：A {}，B null"],
])("金样比 JSON：%s不同，报出在哪、两边各是什么", (_, a, b, expected) => {
  expect(json(a, b)).toBe(expected);
});
