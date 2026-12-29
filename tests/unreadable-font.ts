#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import type { Readable, Writable } from "node:stream";

const OWN = 1_000_000_000,
  unreadable = process.env.UNREADABLE!;
const browser = spawn(process.env.REAL_CHROME!, process.argv.slice(2), {
  stdio: ["inherit", "inherit", "inherit", "pipe", "pipe"],
});
const fromTest = createReadStream("", { fd: 3 }),
  toTest = createWriteStream("", { fd: 4 });
const toBrowser = browser.stdio[3] as Writable,
  fromBrowser = browser.stdio[4] as Readable;
const held = new Map<number, any>();
const send = (to: Writable, message: object) => to.write(JSON.stringify(message) + "\0");

function each(from: Readable, take: (message: any) => void): void {
  let rest = "";
  from.setEncoding("utf8");
  from.on("data", chunk => {
    const parts = (rest + chunk).split("\0");
    rest = parts.pop()!;
    for (const part of parts) take(JSON.parse(part));
  });
}

each(fromTest, call => {
  if (call.method !== "CSS.getPlatformFontsForNode") return send(toBrowser, call);
  held.set(call.id + OWN, call);
  send(toBrowser, { ...call, id: call.id + OWN, method: "CSS.getComputedStyleForNode" });
});
each(fromBrowser, answer => {
  const call = held.get(answer.id);
  if (!call) return send(toTest, answer);
  const family: string = answer.result.computedStyle.find(
    ({ name }: { name: string }) => name === "font-family",
  ).value;
  if (!family.replaceAll('"', "").startsWith(unreadable)) return send(toBrowser, call);
  send(toTest, {
    id: call.id,
    sessionId: call.sessionId,
    result: {
      fonts: [
        {
          familyName: ".LastResort",
          postScriptName: "LastResort",
          isCustomFont: false,
          glyphCount: 2,
        },
      ],
    },
  });
});
fromTest.on("close", () => toBrowser.end());
browser.on("exit", code => process.exit(code ?? 0));
