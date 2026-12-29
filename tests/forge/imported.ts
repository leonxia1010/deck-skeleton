import { expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO, spawn, tempDir } from "../harness.ts";
import { importDeck } from "../roundtrip.ts";

export function imported(width: number, height: number, lang: string): string {
  const dir = tempDir("forge-kit-old-"),
    panels = [{ blocks: [{ tbox: "Old page", bbox: [40, 40, 300, 40] }] }];
  const fonts = {
    major: { latin: "Arial", ea: "PingFang SC" },
    minor: { latin: "Arial", ea: "PingFang SC" },
  };
  writeFileSync(
    join(dir, "old.forge"),
    JSON.stringify({
      schema_version: "forge.v1",
      unit: "pt",
      width,
      height,
      st: "18pt, #tx1",
      theme: { fonts },
      panels,
    }),
  );
  const done = spawn(
    [
      process.execPath,
      join(REPO, "src", "cli.ts"),
      "forge",
      join(dir, "old.forge"),
      "-o",
      join(dir, "old.pptx"),
    ],
    dir,
  );
  expect([done.code, done.err]).toEqual([0, ""]);
  const back = importDeck(join(dir, "old.pptx"), "--langs", lang);
  expect([back.code, back.err]).toEqual([0, ""]);
  return back.dir;
}
