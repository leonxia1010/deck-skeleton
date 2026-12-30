import { afterAll, beforeAll, expect } from "bun:test";
import { join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { tempDir, until } from "../harness.ts";
import { Tab } from "./desk.ts";
import { type Desk, type Team, team } from "./desks.ts";
import { midReload } from "./ui.ts";

const js = JSON.stringify;
const LISTEN = `window.heard = []; addEventListener("message", e => { if (e.data && e.data.demo) heard.push(e.data.demo); });`;

export type Site = Team & { url: string; beacons: string[] };

export function receiving(opened: (tab: Tab) => void) {
  let chrome: Chrome, tab: Tab;
  let justBeforeTake: (() => void) | null = null;
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-received-page-"));
    tab = await Tab.open(chrome);
    opened(tab);
    await cdp("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: LISTEN });
  });
  afterAll(async () => {
    await chrome?.close();
  });
  const cdp = (method: string, params: object) =>
    chrome.call(method, params as Record<string, unknown>, tab["session"]);

  async function site(
    body: (site: Site) => Promise<void>,
    from: Team = team(),
    beside: (path: string) => Response | null = () => null,
  ): Promise<void> {
    const service = new ForgeService(from.li.dir),
      beacons: string[] = [];
    justBeforeTake = null;
    await service.start();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      idleTimeout: 0,
      fetch: req => {
        const { pathname, search } = new URL(req.url);
        if (pathname === "/api/take") {
          justBeforeTake?.();
          justBeforeTake = null;
        }
        if (pathname !== "/heard") return beside(pathname) ?? service.handle(req, "127.0.0.1");
        beacons.push(decodeURIComponent(search.slice(1)));
        return new Response("");
      },
    });
    try {
      const url = `http://127.0.0.1:${server.port}/`;
      await tab.visit(url);
      await tab.run(`localStorage.setItem("deck-editor-name", "小李")`);
      await body({ ...from, url, beacons });
    } finally {
      await tab
        .run(
          `(localStorage.removeItem("deck-editor-name"), sessionStorage.removeItem("deck-forge-compare:/"), sessionStorage.removeItem("deck-forge-restored:/"), window.DECK.ed.discard()).then(() => (window.DECK.shell.set("edit"), window.DECK.setVersion("internal"), window.DECK.show(0, "zh")))`,
        )
        .catch(midReload);
      void server.stop(true);
    }
  }

  const bar = () =>
    tab.run(`(() => {
      const named = n => n.disabled ? '(' + n.textContent + ')' : n.classList.contains('on') ? '[' + n.textContent + ']' : n.textContent;
      return [...document.querySelectorAll('#fe-banner.open.fe-comparing > *')]
        .filter(n => !n.matches('.fe-square'))
        .map(n => n.matches('.fe-sides') ? [...n.children].map(named).join(' ') : named(n));
    })()`) as Promise<string[]>;
  const spills = () =>
    tab.run(`(() => {
      const box = document.querySelector('#fe-banner').getBoundingClientRect(),
        side = document.querySelector('#rv').getBoundingClientRect(),
        out = (n, r) => n.left < r.left - 1 || n.right > r.right + 1 || n.top < r.top - 1 || n.bottom > r.bottom + 1;
      return [
        ...[...document.querySelectorAll('#fe-banner *')].filter(n => out(n.getBoundingClientRect(), box)).map(n => n.textContent),
        ...(side.width && box.right > side.left ? ['条压到右栏'] : []),
        ...[...document.querySelectorAll('#fe-banner .fe-from')].filter(n => n.getBoundingClientRect().height > 30).map(n => '折成了几行：' + n.textContent),
        ...[...document.querySelectorAll('#fe-banner button')].filter(n => !n.title).map(n => '悬停没有说明：' + n.textContent),
      ];
    })()`) as Promise<string[]>;
  const shows = async (...words: string[]) => {
    let last: string[] = [];
    await until(`对比条是 ${js(words)}`, async () => {
      last = await bar().catch(e => (midReload(e), []));
      return js(last) === js(words);
    }).catch(() => {});
    expect(last).toEqual(words);
    expect(
      await spills(),
      "对比条里每一样都在条里面，条不压到两边，开头那几个字在一行里，每个按钮悬停都有说明",
    ).toEqual([]);
  };
  const press = (label: string) =>
    tab.run(
      `[...document.querySelectorAll('#fe-banner.open button')].find(n => n.textContent === ${js(label)}).click()`,
    );
  const presses = async (...labels: string[]) => {
    await tab.run(`window.oldPage = true`);
    for (const label of labels) await press(label);
    await tab.loaded();
  };
  const says = (...words: string[]) =>
    until(`说了「${words.join("」「")}」`, async () => {
      const said = await (async () =>
        (await tab.ui.warning()) ?? (await tab.ui.shownToast()))().catch(midReload);
      return said && words.every(word => said.includes(word)) && said;
    });
  const seen = () =>
    tab.run(`(() => {
      const { left, top, width, height } = document.querySelector('#stage').getBoundingClientRect(),
        slide = document.elementFromPoint(left + width / 2, top + height / 2).closest('.slide');
      return slide.querySelector('.b[data-id="title"]')?.textContent.trim() ?? slide.textContent.trim();
    })()`) as Promise<string>;
  const sees = async (words: string) => {
    let last = "";
    await until(`看到「${words}」`, async () => (last = await seen()) === words).catch(() => {});
    expect(last).toBe(words);
  };
  const on = () => tab.run(`window.DECK.current().name`) as Promise<string>;
  const rows = () =>
    tab.run(
      `[...document.querySelectorAll('#fe-pop.open > *')].map(n => n.tagName === 'HR' ? '-' : n.querySelector('.fe-ml').textContent + (n.classList.contains('fe-faint') ? '（灰）' : '') + (n.ariaHasPopup ? ' ▸' : ''))`,
    ) as Promise<string[]>;
  const opens = async () => {
    await tab.run(`document.querySelector('#fe-banner.open > button').click()`);
    return rows();
  };
  const choose = (label: string, menu = "pop") =>
    tab.run(
      `[...document.querySelectorAll('#fe-${menu}.open .fe-mi')].find(n => n.querySelector('.fe-ml').textContent === ${js(label)}).click()`,
    );
  const under = () =>
    tab.run(
      `[...document.querySelectorAll('#fe-sub.open .fe-ml')].map(n => n.textContent)`,
    ) as Promise<string[]>;

  const picks = async (file: string) => {
    await tab.ui.command("receive-open");
    const { result } = (await cdp("Runtime.evaluate", {
      expression: `document.querySelector('input[type=file][accept=".deck"]')`,
    })) as { result: { objectId: string } };
    await cdp("DOM.setFileInputFiles", { files: [file], objectId: result.objectId });
  };
  const receives = async (li: Desk, from: Desk, said: string) => {
    await picks(join(li.dir, from.back(li)));
    await says(said);
  };
  const rowSays = () =>
    tab.run(
      `[...document.querySelectorAll('#rv .fe-changes > *')].map(n => [...n.querySelectorAll('.fe-by b, .fe-words, .fe-at span, button')].map(x => x.textContent || x.title).join('｜'))`,
    ) as Promise<string[]>;
  const history = async (has: string) => {
    await tab.ui.openPanel("history");
    return until(`历史里有「${has}」`, async () => {
      const said = await rowSays();
      return said.some(row => row.includes(has)) && said;
    });
  };
  const unfolds = () =>
    tab.run(`document.querySelectorAll('#rv .fe-kept > .fe-older').forEach(n => n.click())`);
  const still = async (li: Desk, what: string, act: () => Promise<unknown>) => {
    const look = `fetch('api/mtime').then(r => r.json())`;
    await tab.run(look);
    const before = li.kept();
    await act();
    await tab.run(look);
    expect(li.kept(), `${what}：文件、历史和存档都没动`).toEqual(before);
  };

  return {
    site,
    bar,
    spills,
    shows,
    press,
    presses,
    says,
    seen,
    sees,
    on,
    rows,
    opens,
    choose,
    under,
    picks,
    receives,
    rowSays,
    history,
    unfolds,
    still,
    beforeTake: (job: () => void) => void (justBeforeTake = job),
  };
}
