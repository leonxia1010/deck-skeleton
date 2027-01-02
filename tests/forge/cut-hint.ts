import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, tempDir } from "../harness.ts";

const HISTORY = join("review", "changes.json"),
  dir = tempDir("forge-cut-hint-");
copyDemo(dir);
const service = new ForgeService(dir);
await service.start();
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: req => service.handle(req, "127.0.0.1"),
});
const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};
const change = async (body: Record<string, unknown>) =>
  call("POST", "/api/edit", {
    file: "deck.forge",
    rev: (await call("GET", "/api/edit")).body.revs["deck.forge"],
    lang: "zh",
    ...body,
  });
await change({ op: "layout-add", value: "新的" });
await change({ op: "rename", layout: "新的", value: "改名的" });
const kept = ["deck.forge", HISTORY].map(file => [file, readFileSync(join(dir, file), "utf8")]);
const out = [];
for (const hint of process.argv.slice(2)) {
  for (const [file, text] of kept) writeFileSync(join(dir, file!), text!);
  writeFileSync(
    join(dir, HISTORY),
    JSON.stringify(
      JSON.parse(readFileSync(join(dir, HISTORY), "utf8"), (key, value) =>
        key === "cut" ? { ...value, at: 1, laid: { old: [hint], new: [hint] } } : value,
      ),
    ),
  );
  const { status } = await call("POST", "/api/undo");
  out.push({
    hint,
    status,
    layouts: Object.keys(JSON.parse(readFileSync(join(dir, "deck.forge"), "utf8")).layouts),
  });
}
console.log(JSON.stringify(out));
await server.stop(true);
cleanUp();
process.exit(0);
