const task = await taskSpace("verify-deck-skeleton " + RUN + " " + Date.now());
const page = task.page("p1");
const wait = ms => new Promise(r => setTimeout(r, ms));
const ev = (fn, arg) => (arg === undefined ? page.evaluate(fn) : page.evaluate(fn, arg));
await page
  .cdp("Emulation.setDeviceMetricsOverride", {
    width: 1600,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  })
  .catch(() => {});
const open = async (slide, lang) => {
  await page.goto(BASE + "/?nofs&r=" + Date.now() + "#" + slide + (lang ? "/" + lang : ""));
  await wait(1800);
  await ev(() => {
    window.__err = [];
    addEventListener("error", e => window.__err.push(e.message + " @" + e.lineno));
  });
};
const key = async k => {
  await page.keyboard.press(k);
  await wait(250);
};
const type = async s => {
  await page.keyboard.type(s);
  await wait(200);
};
const click = async p => {
  await page.mouse.click(p[0], p[1]);
  await wait(250);
};
const drag = async (from, by) => {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(from[0] + (by[0] * i) / 8, from[1] + (by[1] * i) / 8);
    await wait(16);
  }
  await page.mouse.up();
  await wait(250);
};
const dbl = async p => {
  await page.mouse.click(p[0], p[1], { clickCount: 2 });
  await wait(300);
};
const shiftClick = async p => {
  await page.keyboard.down("Shift");
  await page.mouse.click(p[0], p[1]);
  await page.keyboard.up("Shift");
  await wait(250);
};
const dragTo = async (from, to) => {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(
      from[0] + ((to[0] - from[0]) * i) / 10,
      from[1] + ((to[1] - from[1]) * i) / 10,
    );
    await wait(16);
  }
  await page.mouse.up();
  await wait(250);
};
const onText = (selector, nth, fx, fy) =>
  ev(
    a => {
      const n = document.querySelectorAll(".slide.on " + a[0])[a[1] || 0],
        g = document.createRange();
      g.selectNodeContents(n);
      const r = g.getBoundingClientRect();
      return [
        r.left + r.width * (a[2] == null ? 0.5 : a[2]),
        r.top + r.height * (a[3] == null ? 0.5 : a[3]),
      ];
    },
    [selector, nth, fx, fy],
  );
const at = (x, y) =>
  ev(
    a => {
      const o = document.querySelector(".slide.on").getBoundingClientRect(),
        k = o.width / 1920;
      return [o.left + a[0] * k, o.top + a[1] * k];
    },
    [x, y],
  );
const inkOf = selector =>
  ev(
    q =>
      [...document.querySelectorAll(".slide.on " + q)]
        .map(n => {
          const g = document.createRange();
          g.selectNodeContents(n);
          const r = g.getBoundingClientRect(),
            o = document.querySelector(".slide.on").getBoundingClientRect(),
            k = o.width / 1920;
          return [
            Math.round((r.left - o.left) / k),
            Math.round((r.top - o.top) / k),
            Math.round(r.width / k),
            Math.round(r.height / k),
          ].join(",");
        })
        .join(" | "),
    selector,
  );
const picked = () =>
  ev(() => {
    const s = [...document.querySelectorAll(".slide.on .sh-sel")].map(n => n.tagName.toLowerCase()),
      e = document.querySelector(".ed-cur");
    return (
      (e ? "打字中<" + e.tagName.toLowerCase() + "> " : "") +
      "选中 " +
      s.length +
      " 样[" +
      s.join(",") +
      "]"
    );
  });
const guides = () =>
  ev(
    () =>
      [...document.querySelectorAll("#sh-guides i")].filter(
        i => getComputedStyle(i).display !== "none",
      ).length,
  );
const ribbon = label =>
  ev(t => {
    const b = [...document.querySelectorAll(".sh-ribbon button")].find(
        b => b.textContent.trim() === t,
      ),
      r = b.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }, label);
const menuItem = label =>
  ev(t => {
    const b = [...document.querySelectorAll("#sh-menu button")].find(
        b => b.textContent.trim() === t,
      ),
      r = b.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }, label);
const point = (selector, nth, dx) =>
  ev(
    a => {
      const n = document.querySelectorAll(".slide.on " + a[0])[a[1] || 0],
        r = n.getBoundingClientRect();
      return [r.left + (a[2] == null ? Math.min(40, r.width / 2) : a[2]), r.top + r.height / 2];
    },
    [selector, nth, dx],
  );
const where = selector =>
  ev(
    q =>
      [...document.querySelectorAll(".slide.on " + q)]
        .map(n => {
          const r = n.getBoundingClientRect(),
            o = document.querySelector(".slide.on").getBoundingClientRect(),
            k = o.width / 1920;
          return [
            Math.round((r.left - o.left) / k),
            Math.round((r.top - o.top) / k),
            Math.round(r.width / k),
            Math.round(r.height / k),
          ].join(",");
        })
        .join(" | "),
    selector,
  );
const handle = side =>
  ev(s => {
    const h = document.querySelector("#sh-box .sh-h-" + s).getBoundingClientRect();
    return [h.left + h.width / 2, h.top + h.height / 2];
  }, side);
const saveState = () => ev(() => document.querySelector(".sh-save").textContent);
const toast = () =>
  ev(() => {
    const t = document.getElementById("toast");
    return t && t.classList.contains("open") ? t.textContent : "";
  });
const status = () =>
  ev(() => document.querySelector("#sh-status").innerText.replace(/\n/g, " ｜ "));
const selected = () =>
  ev(() => {
    const s = document.querySelector(".sh-sel"),
      e = document.querySelector(".ed-cur");
    return (
      (e ? "打字中<" + e.tagName.toLowerCase() + ">" : "") +
        (s ? "选中<" + s.tagName.toLowerCase() + ">" : "") || "什么都没选"
    );
  });
const errors = () => ev(() => JSON.stringify(window.__err));
const shot = name => page.screenshot({ path: EVIDENCE + "/" + name + ".png" });
const save = async () => {
  await page.keyboard.press("Meta+s");
  await wait(1500);
};
const done = () => task.finish({ keep: [] });
