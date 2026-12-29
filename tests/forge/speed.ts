import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { largeDeck, type Shape } from "./large.ts";

process.env.CHROME ??= join(import.meta.dir, "..", "ego-chrome.ts");

const DECKS: Record<string, Shape> = {
  "pages-10": { pages: 10, blocks: 40 },
  "pages-20": { pages: 20, blocks: 40 },
  "pages-40": { pages: 40, blocks: 40 },
  "pages-80": { pages: 80, blocks: 40 },
  "blocks-75": { pages: 1, blocks: 75 },
  "blocks-150": { pages: 1, blocks: 150 },
  "blocks-300": { pages: 1, blocks: 300 },
  "words-0": { pages: 5, blocks: 10 },
  "words-2000": { pages: 5, blocks: 10, words: 2000 },
  "words-8000": { pages: 5, blocks: 10, words: 8000 },
  "words-20000": { pages: 82, blocks: 10, words: 20000 },
};
const COUNTED = ["LayoutCount", "RecalcStyleCount", "Nodes"],
  TIMED = ["LayoutDuration", "RecalcStyleDuration", "ScriptDuration", "TaskDuration"];
const flag = (name: string, fallback: string) =>
  process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const wanted = flag("decks", Object.keys(DECKS).join(",")).split(","),
  runs = Number(flag("runs", "3")),
  only = flag("steps", "").split(",").filter(Boolean),
  keep = flag("profiles", ""),
  out = flag("out", ""),
  port = Number(flag("port", "0"));

let asks = 0;
type Sample = { deck: string; step: string; ms: number; load: number } & Record<
  string,
  number | string
>;
const samples: Sample[] = [];
const quiet = `(DECK.ed && document.body.classList.contains('sh') && !DECK.ed.waiting())`;
const when = (ready: string) =>
  `new Promise(done => { const look = () => { let ok = false; try { ok = ${ready}; } catch {} if (!ok) return setTimeout(look, 2); document.body.offsetWidth; setTimeout(() => done(performance.now()), 0); }; look(); })`;
const from = (act: string, ready = quiet) =>
  `(async () => { const at = performance.now(); ${act}; return await ${when(ready)} - at; })()`;
const press = (key: string) =>
  `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', bubbles: true, cancelable: true }))`;
const pick = (id: string) =>
  `DECK.shell.select(DECK.current().el.querySelector('.b[data-id="${id}"]'))`;

function hottest(profile: {
  nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number } }[];
  samples: number[];
  timeDeltas: number[];
}): string {
  const spent = new Map<string, number>(),
    byId = new Map(profile.nodes.map(n => [n.id, n]));
  profile.samples.forEach((id, k) => {
    const { functionName, lineNumber } = byId.get(id)!.callFrame,
      name = `${functionName || "?"}:${lineNumber + 1}`;
    spent.set(name, (spent.get(name) ?? 0) + profile.timeDeltas[k]! / 1000);
  });
  return [...spent]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([name, ms]) => `${name} ${Math.round(ms)}ms`)
    .join(", ");
}

const chrome = Chrome.open(mkdtempSync(join(tmpdir(), "forge-speed-"))),
  session = await openPage(chrome);
const call = (method: string, params: object = {}): Promise<any> =>
  chrome.call(method, params, session, 600);
await call("Emulation.setDeviceMetricsOverride", {
  width: 1280,
  height: 900,
  deviceScaleFactor: 1,
  mobile: false,
});
await call("Performance.enable");
if (keep) await call("Profiler.enable");
const metrics = async (): Promise<Record<string, number>> =>
  Object.fromEntries(
    (await patiently(() => call("Performance.getMetrics"))).metrics.map(
      (m: { name: string; value: number }) => [m.name, m.value],
    ),
  );

async function measure(
  deck: string,
  step: string,
  act: () => Promise<number>,
  fresh = false,
): Promise<void> {
  if (only.length && !only.includes(step)) return void (await act());
  const before = fresh ? {} : await metrics(),
    profiled = !!keep;
  if (profiled) await call("Profiler.start");
  const ms = await act(),
    after = await metrics();
  if (profiled) {
    const { profile } = await call("Profiler.stop");
    writeFileSync(join(keep, `${deck}-${step}.cpuprofile`), JSON.stringify(profile));
    console.log(`  ${step}: ${hottest(profile)}`);
  }
  const spent = (name: string) => after[name]! - ((before as Record<string, number>)[name] ?? 0);
  samples.push({
    deck,
    step,
    ms,
    load: loadavg()[0]!,
    ...Object.fromEntries([
      ...COUNTED.map(name => [name, spent(name)]),
      ...TIMED.map(name => [name, Math.round(spent(name) * 1000)]),
    ]),
  });
}
async function patiently<T>(ask: () => Promise<T>, seconds = 400): Promise<T> {
  for (const until = Date.now() + seconds * 1000; ;) {
    try {
      return await ask();
    } catch (e) {
      if (!/timed out|navigated/.test(String(e)) || Date.now() > until) throw e;
    }
  }
}
async function say(js: string): Promise<any> {
  const slot = `window.asked[${++asks}]`;
  await patiently(() =>
    evaluate(
      chrome,
      session,
      `window.asked ??= {}, void (${slot} ??= Promise.resolve(${js}).then(value => ({ value: value ?? null }), error => ({ error: String(error) })).then(got => (${slot} = got)))`,
    ),
  );
  for (;;) {
    const got = await patiently(() => evaluate(chrome, session, `${slot}.then ? null : ${slot}`));
    if (got?.error) throw new Error(got.error);
    if (got) return got.value;
    await Bun.sleep(20);
  }
}
async function visit(url: string): Promise<void> {
  await call("Page.navigate", { url }).catch(e => {
    if (!/timed out/.test(String(e))) throw e;
  });
  await patiently(async () => {
    while (!(await evaluate(chrome, session, `location.href.startsWith(${JSON.stringify(url)})`)))
      await Bun.sleep(20);
  });
}

for (const name of wanted) {
  const shape = DECKS[name]!,
    root = mkdtempSync(join(tmpdir(), "forge-speed-deck-"));
  largeDeck(root, shape);
  const at = performance.now(),
    service = new ForgeService(root);
  await service.start();
  const started = performance.now() - at,
    server = Bun.serve({
      hostname: "127.0.0.1",
      port,
      idleTimeout: 0,
      fetch: req => service.handle(req, "127.0.0.1"),
    });
  const base = `http://127.0.0.1:${server.port}/`,
    block = "k0";
  samples.push({ deck: name, step: "serve", ms: started, load: loadavg()[0]! });
  for (let run = 0; run < runs; run++) {
    await visit("about:blank");
    await measure(
      name,
      "open",
      async () => {
        await visit(base);
        return say(when(quiet));
      },
      true,
    );
    await say(
      `${when("document.readyState === 'complete'")}.then(() => new Promise(r => setTimeout(r, 300)))`,
    );
    await measure(name, "turn", () => say(from("DECK.show(DECK.list().length - 1); DECK.show(0)")));
    await measure(name, "select", () => say(from(pick(block))));
    await measure(name, "nudge", () => say(from(press("ArrowRight"))));
    const [x, y] = await say(
      `(() => { const r = DECK.current().el.querySelector('.b[data-id="${block}"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
    );
    const mouse = (type: string, dx: number) =>
      call("Input.dispatchMouseEvent", {
        type,
        x: x + dx,
        y: y + dx,
        button: "left",
        buttons: type === "mouseReleased" ? 0 : 1,
        clickCount: 1,
      });
    await measure(name, "drag", async () => {
      await say(
        `addEventListener('pointerdown', () => (window.pressedAt = performance.now()), { once: true, capture: true }), addEventListener('mousedown', () => (window.pressedAt ??= performance.now()), { once: true, capture: true }), window.pressedAt = undefined`,
      );
      await mouse("mousePressed", 0);
      for (let k = 1; k <= 8; k++) await mouse("mouseMoved", k * 5);
      await mouse("mouseReleased", 40);
      return say(`${when(quiet)}.then(at => at - window.pressedAt)`);
    });
    const unsaved = await say("DECK.unsaved()");
    if (unsaved !== 2) throw new Error(`${name}: 挪和拖以后该有 2 处没保存，实际 ${unsaved}`);
    await measure(name, "save", () =>
      say(from("DECK.ed.save()", `${quiet} && DECK.unsaved() === 0`)),
    );
  }
  void server.stop(true);
  await Bun.sleep(400);
  await service.fresh();
  rmSync(root, { recursive: true, force: true });
  for (const step of new Set(samples.filter(s => s.deck === name).map(s => s.step))) {
    const mine = samples.filter(s => s.deck === name && s.step === step),
      of = (key: string) => mine.map(s => Number(s[key])).sort((a, b) => a - b),
      mid = (key: string) => of(key)[Math.floor((mine.length - 1) / 2)]!;
    const spread = (key: string) =>
      `${Math.round(mid(key))} (${Math.round(of(key)[0]!)}–${Math.round(of(key).at(-1)!)})`;
    console.log(
      `${name.padEnd(12)} ${step.padEnd(7)} ${spread("ms").padEnd(22)} ms  load ${of("load")[0]!.toFixed(0)}–${of("load").at(-1)!.toFixed(0)}${step === "serve" ? "" : `  layouts ${spread("LayoutCount")}  styles ${spread("RecalcStyleCount")}  ms in layout ${mid("LayoutDuration")}, style ${mid("RecalcStyleDuration")}, script ${mid("ScriptDuration")}, all ${mid("TaskDuration")}`}`,
    );
  }
}
await visit("about:blank");
await chrome.call("Browser.close").catch(() => {});
if (out) writeFileSync(out, JSON.stringify(samples, null, 1));
process.exit(0);
