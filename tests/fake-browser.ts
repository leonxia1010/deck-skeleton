#!/usr/bin/env bun
import { appendFileSync, createReadStream, mkdirSync, readFileSync, writeSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { NEVER } from "./never.ts";
import { PNG_BASE64, WEBP_BASE64 } from "./template.ts";

const profile = process.argv
  .find(arg => arg.startsWith("--user-data-dir="))!
  .slice("--user-data-dir=".length);
mkdirSync(profile, { recursive: true });
if (process.env.BROWSERS) appendFileSync(process.env.BROWSERS, `${process.pid}\n`);

const say = (message: object) => writeSync(4, JSON.stringify(message) + "\0");
const answers: Record<string, object> = {
  "Target.createTarget": { targetId: "page" },
  "Target.attachToTarget": { sessionId: "page" },
  "Runtime.evaluate": {
    result: process.env.EVALUATES ? { value: JSON.parse(process.env.EVALUATES) } : {},
  },
  "Page.printToPDF": { data: Buffer.from("%PDF-").toString("base64") },
};
const shots: Record<string, string> = { png: PNG_BASE64, webp: WEBP_BASE64 };
let rest = "";
createReadStream("", { fd: 3, encoding: "utf8" }).on("data", chunk => {
  const calls = (rest + chunk).split("\0");
  rest = calls.pop()!;
  for (const { id, method, params, sessionId } of calls.map(call => JSON.parse(call))) {
    if (method === "Page.captureScreenshot" && params.format === "webp" && process.env.NO_LIGHT)
      say({ id, error: { message: "webp" } });
    else
      say({
        id,
        result:
          method === "Page.captureScreenshot"
            ? { data: shots[params.format ?? "png"] }
            : (answers[method] ?? {}),
      });
    if (method === "Browser.close") process.exit(0);
    if (
      method === "Page.navigate" &&
      !readFileSync(fileURLToPath(params.url.replace(/\?.*$/, "")), "utf8").includes(NEVER)
    )
      say({ method: "Page.loadEventFired", params: {}, sessionId });
  }
});
setInterval(() => {}, 1000);
