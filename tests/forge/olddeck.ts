import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EN, newDeck, type Deck, ZH } from "../harness.ts";

const CHART =
  '{"type":"column","categories":["甲","乙"],"series":[{"name":"数","values":[10,20]}],"highlight":["乙"]}';
const IN_BOX = "position:absolute;left:0;margin:0";

type Words = {
  cover: string;
  by: string;
  said: string;
  sentence: string;
  secret: string;
  ours: string;
  theirs: string;
  aside: string;
  plain: string;
  own: string;
  spare: string;
  line: string;
};
export const WORDS: Record<string, Words> = {
  [ZH]: {
    cover: "开店计划",
    by: "二〇二七年",
    said: "先说结论",
    sentence: "单店投入四百二十万元",
    secret: "，内部测算只要三百九十万元",
    ours: "底价是三百六十万元",
    theirs: "报价按合同",
    aside: "对方问起底价就说要回去算",
    plain: "这一页讲两分钟",
    own: "给自己人的一页",
    spare: "备用的一页",
    line: "示例公司 商业机密",
  },
  [EN]: {
    cover: "Store plan",
    by: "Year 2027",
    said: "Start with the answer",
    sentence: "Each store costs 4.2 million",
    secret: ", in house we count 3.9 million",
    ours: "Our floor is 3.6 million",
    theirs: "Price as in the contract",
    aside: "If they ask for the floor say we will check",
    plain: "Two minutes for this page",
    own: "A page for ourselves",
    spare: "A spare page",
    line: "Sample Co Confidential",
  },
};
export const SECRETS = Object.values(WORDS).flatMap(w => [w.secret, w.ours, w.aside, w.own]);
export const PLACE = { x: 0, y: 200, w: 800, h: 120 };

const both = (one: (words: Words, lang: string) => string): string =>
  [ZH, EN].map(lang => one(WORDS[lang]!, lang)).join("\n\n") + "\n";

export function oldDeck(): Deck {
  const deck = newDeck({ title: "开店计划" });
  deck.remove("pages");
  deck.setConfig({ pageNumber: true, output: "store-plan" });
  deck.write(
    "master.html",
    both(
      (w, lang) => `<section lang="${lang}">
  <img data-m="logo" src="assets/mark.svg" alt="">
  <p data-m="line" style="left:100px;top:1010px;font-size:18px;line-height:30px">${w.line}</p>
</section>`,
    ),
  );
  deck.write(
    "pages/01-cover.html",
    both(
      (w, lang) => `<section class="slide cover" lang="${lang}" data-master="none">
  <img class="mark" src="assets/mark.svg" alt="">
  <h1 class="ttl">${w.cover}</h1>
  <p class="by">${w.by}</p>
  <aside class="notes"><p>${w.said}</p></aside>
</section>`,
    ),
  );
  deck.write(
    "pages/02-cost.html",
    both(
      (w, lang) => `<section class="slide" lang="${lang}">
  <h2 class="ttl">${w.cover} 1</h2>
  <div class="body">
    <p style="${IN_BOX};top:0;width:1600px">${w.sentence}<span data-for="internal">${w.secret}</span></p>
    <p data-for="internal" style="${IN_BOX};top:200px;width:800px;height:120px">${w.ours}</p>
    <p data-for="external" style="${IN_BOX};top:200px;width:800px;height:120px">${w.theirs}</p>
    <div style="position:absolute;left:0;top:400px;width:300px;height:200px;background:linear-gradient(90deg,#204080,#80a0f0)"></div>
  </div>
  <aside class="notes"><p>${w.plain}</p><p data-for="internal">${w.aside}</p></aside>
</section>`,
    ),
  );
  deck.write(
    "pages/03-chart.html",
    both(
      (w, lang) => `<section class="slide" lang="${lang}">
  <h2 class="ttl">${w.cover} 2</h2>
  <div class="body"><div class="chart c1" data-chart='${CHART}'></div></div>
</section>`,
    ),
  );
  deck.write(
    "pages/04-ours.html",
    `<!-- for: internal -->\n${both(
      (w, lang) => `<section class="slide" lang="${lang}">
  <h2 class="ttl">${w.own}</h2>
</section>`,
    )}`,
  );
  deck.write(
    "pages/05-spare.html",
    `<!-- hidden -->\n${both(
      (w, lang) => `<section class="slide" lang="${lang}">
  <h2 class="ttl">${w.spare}</h2>
</section>`,
    )}`,
  );
  return deck;
}

const FILM =
  "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAHdEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggETTbuMU6uEHFO7a1OsggHH7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiEB5AAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAvrwgDgkLCBILqBEpqBAlWwhFW5gQESVMNn0HNzzWPAi2PFiAAAAAAAAAABZ8iYRaOHRU5DT0RFUkSHi0xhdmMgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMC40MDAwMDAwMDAAH0O2ddrngQCjvoEAAIDQAgCdASogABIAAEcIhYWIhYSIAgICdaoD+AIIIRzy0P778G//2Gf9hn/YZ//YZ//3+q9/Ve/qv9oQo5WBAMgAsQEAARAQABgAGFgv9AAIcAAcU7trkbuPs4EAt4r3gQHxggFo8IED";

export const LOOKS = {
  film: ["放一段门店的录像", "录像是样片"],
  pseudo: ["合计两步", "选址", "开门"],
  shapes: ["渐变的大字", "滤镜里的一句话", "渐变底上的字", "转过来的字"],
  caps: {
    shown: ["OPENING SOON", "2 New Stores"],
    held: ["behind the glass", "side street"],
  },
};

export function looksDeck(): Deck {
  const deck = newDeck({ title: "样式", langs: ZH });
  const page = (file: string, title: string, body: string) =>
    deck.write(
      `pages/${file}.html`,
      `<section class="slide" lang="${ZH}">\n<h2 class="ttl">${title}</h2>\n<div class="body">${body}</div>\n</section>\n`,
    );
  deck.remove("pages");
  deck.setConfig({ pageNumber: true });
  deck.write("assets/film.webm", Buffer.from(FILM, "base64"));
  deck.write(
    "theme.css",
    `${deck.read("theme.css")}
.steps{counter-reset:step;position:absolute;left:0;top:40px;width:900px}
.steps p{counter-increment:step;position:relative;padding-left:120px}
.steps p::before{content:"第 " counter(step) " 步";position:absolute;left:0;top:0;color:var(--accent);font-weight:700}
.steps p::after{content:"";position:absolute;left:0;bottom:-12px;width:80px;height:4px;background:var(--accent-2)}
.wash{position:absolute;left:0;top:0;width:700px;height:200px;border-radius:24px;background:linear-gradient(120deg,#204080,#80a0f0 60%,#f0f4ff)}
.wash p{position:absolute;left:40px;top:60px;margin:0;color:#fff}
.body .big{position:absolute;left:800px;top:0;margin:0;font-size:96px;line-height:1.2;font-weight:700;background:linear-gradient(90deg,#c03060,#3060c0);-webkit-background-clip:text;background-clip:text;color:transparent}
.curve{position:absolute;left:0;top:260px;width:600px;height:240px}
.tag{position:absolute;left:700px;top:300px;width:240px;height:160px;background:#12a594;clip-path:polygon(0 0,80% 0,100% 50%,80% 100%,0 100%)}
.soft{position:absolute;left:1040px;top:300px;width:300px;height:160px;filter:blur(3px) saturate(.6)}
.soft p{margin:0;color:#c03060}
.loud{text-transform:uppercase}
.proper{text-transform:capitalize}
.body .loud,.body .proper{position:absolute;left:0;margin:0}
.glass{position:absolute;left:900px;top:0;width:500px;height:260px;filter:blur(1px)}
.tilt{position:absolute;left:1440px;top:320px;margin:0;transform:rotate(-8deg);color:#3060c0}
`,
  );
  page(
    "01-film",
    LOOKS.film[0]!,
    `<video src="assets/film.webm" muted loop autoplay playsinline style="position:absolute;left:0;top:0;width:640px;height:360px"></video>
     <p style="position:absolute;left:0;top:400px;width:640px">${LOOKS.film[1]}</p>`,
  );
  page(
    "02-pseudo",
    LOOKS.pseudo[0]!,
    `<div class="steps"><p>${LOOKS.pseudo[1]}</p><p>${LOOKS.pseudo[2]}</p></div>`,
  );
  page(
    "03-shapes",
    "各种画法",
    `<div class="wash"><p>${LOOKS.shapes[2]}</p></div>
     <p class="big">${LOOKS.shapes[0]}</p>
     <svg class="curve" viewBox="0 0 300 120"><defs><linearGradient id="ink"><stop offset="0" stop-color="#c03060"/><stop offset="1" stop-color="#3060c0"/></linearGradient></defs><path d="M10 100C80 10 160 10 290 60" fill="none" stroke="url(#ink)" stroke-width="6" stroke-linecap="round"/><circle cx="290" cy="60" r="8" fill="#3060c0"/></svg>
     <div class="tag"></div>
     <div class="soft"><p>${LOOKS.shapes[1]}</p></div>
     <p class="tilt">${LOOKS.shapes[3]}</p>`,
  );
  page(
    "04-caps",
    "大写",
    `<p class="loud" style="top:0">Opening soon</p>
     <p class="proper" style="top:100px">2 new stores</p>
     <div class="glass"><p class="loud" style="top:0">${LOOKS.caps.held[0]}</p><p class="proper" style="top:100px">${LOOKS.caps.held[1]}</p></div>`,
  );
  return deck;
}

export function movesDeck(): Deck {
  const deck = newDeck({ title: "动效", langs: `${ZH},${EN}` });
  const page = (file: string, body: string, english = body) =>
    deck.write(
      `pages/${file}.html`,
      [
        [ZH, body],
        [EN, english],
      ]
        .map(
          ([lang, inner]) =>
            `<section class="slide" lang="${lang}">\n<h2 class="ttl">${file}</h2>\n<div class="body">${inner}</div>\n</section>\n`,
        )
        .join("\n"),
    );
  deck.remove("pages");
  deck.write(
    "theme.css",
    `${deck.read("theme.css")}
@property --n{syntax:"<integer>";initial-value:0;inherits:false}
.body .count{position:absolute;left:0;top:0;margin:0;font-size:120px;line-height:1;counter-reset:n var(--n);animation:count 1.2s ease-out .2s both}
.count::after{content:counter(n) "%"}
.badge{position:absolute;left:500px;top:0;width:260px;height:120px;border-radius:20px;background:#204080;transform:rotate(6deg);animation:drop .8s ease-out .1s both}
.body .badge p{margin:0;padding:30px;color:#fff;animation:lit 1.6s ease-in-out infinite}
.body .type{position:absolute;left:900px;top:20px;margin:0;white-space:nowrap;overflow:hidden;max-width:700px;animation:type 1s steps(8) .3s both}
.wipe{position:absolute;left:0;top:200px;width:400px;height:100px;background:#12a594;animation:wipe .9s linear both}
.wipe::after{content:"";position:absolute;right:20px;top:20px;width:60px;height:60px;border-radius:50%;background:#f59f00;animation:beat 1s ease-in-out infinite alternate}
.gauge{position:absolute;left:500px;top:180px;width:200px;height:200px}
.gauge .arc{fill:none;stroke:#e5484d;stroke-width:12;stroke-dasharray:251.3;stroke-dashoffset:100.5;animation:arc 1s ease-out both}
.gauge .hand{transform-origin:50px 50px;animation:turn 1s ease-out both}
.link{position:absolute;left:0;top:420px;width:420px;height:180px;border-radius:16px;background:#f6f7f9;transition:background-color .2s}
.body .link p{margin:0;padding:20px 24px 0;color:#1a1a1a;transition:color .2s}
.link:hover{background-color:#dbe6ff}
.link:hover p{color:#c03060}
.link .more{opacity:.4;transition:opacity .3s}
.link:hover .more{opacity:1}
.wide{position:absolute;left:500px;top:420px;height:60px;width:600px;background:#8e4ec6;animation:wide 1s linear both}
.body .soft{position:absolute;left:500px;top:520px;margin:0;animation:soft 1s linear both}
.body .steps{position:absolute;left:0;top:0;margin:0}
.steps li{animation:up .6s ease-out both}
.steps li:nth-child(2){animation-delay:.3s}
.card{position:absolute;left:600px;top:0;width:420px;height:200px;border-radius:18px;background:#fff;filter:drop-shadow(0 6px 10px rgba(0,0,0,.2));animation:up .5s ease both;transition:transform .25s}
.card:hover{transform:translateY(-12px)}
.body .card p{margin:0;padding:24px}
@keyframes count{from{--n:0}to{--n:86}}
@keyframes drop{from{opacity:0;transform:translateY(-60px) rotate(-20deg) scale(.5)}to{opacity:1;transform:translateY(0) rotate(6deg) scale(1)}}
@keyframes lit{50%{color:#f59f00}}
@keyframes type{from{max-width:0}}
@keyframes wipe{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}
@keyframes beat{to{transform:scale(1.4)}}
@keyframes arc{from{stroke-dashoffset:251.3}}
@keyframes turn{from{transform:rotate(-120deg)}}
@keyframes wide{from{width:0}}
@keyframes up{from{opacity:0;transform:translateY(30px)}}
@keyframes soft{from{filter:blur(12px)}to{filter:none}}
`,
  );
  const moving = (words: { type: string; badge: string }) =>
    `<p class="count"></p>
     <div class="badge"><p>${words.badge}</p></div>
     <p class="type">${words.type}</p>
     <div class="wipe"></div>
     <svg class="gauge" viewBox="0 0 100 100"><path class="arc" d="M50 10a40 40 0 1 1 0 80a40 40 0 1 1 0-80"/><g class="hand"><path d="M50 50V22" stroke="#1a1a1a" stroke-width="4" fill="none"/><circle cx="50" cy="50" r="6" fill="#1a1a1a"/></g></svg>`;
  page(
    "01-moves",
    moving({ type: "一个字一个字出来的一句话", badge: "落下来" }),
    moving({ type: "A line that types itself out", badge: "Drops in" }),
  );
  page(
    "02-hover",
    `<div class="link" data-ppt="group"><p>鼠标放上来</p><p class="more">再多说一句</p></div>
     <ul class="steps"><li>先开店</li><li>再铺货</li></ul>
     <div class="card" data-ppt="group"><p>抬起来的卡片</p></div>`,
  );
  page(
    "03-rest",
    `<div class="wide"></div><p class="soft">从模糊变清楚</p><p style="opacity:0">谁也看不见的一句</p>`,
  );
  return deck;
}

const drawn = (color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="${color}"/></svg>`;
export const STRAYS = {
  secrets: ["#a01010", "#10a010", "#1010a0", "#a0a010"].map(drawn),
  refs: ["../outside/up.svg", "assets/linked.svg", "../outside/held.svg", "../outside/ground.svg"],
  words: ["图旁边的一句话", "玻璃里的一句话"],
};

export function strayDeck(): Deck {
  const deck = newDeck({ title: "外面的图", langs: ZH }),
    outside = join(deck.dir, "..", "outside"),
    [up, linked, held, ground] = STRAYS.secrets;
  mkdirSync(outside);
  for (const [name, text] of [
    ["up", up],
    ["linked", linked],
    ["held", held],
    ["ground", ground],
  ])
    writeFileSync(join(outside, `${name}.svg`), text!);
  symlinkSync(join(outside, "linked.svg"), join(deck.dir, "assets/linked.svg"));
  deck.remove("pages");
  deck.write(
    "theme.css",
    `${deck.read("theme.css")}
.glass{position:absolute;left:900px;top:0;width:500px;height:260px;filter:blur(1px)}
.wall{position:absolute;left:0;top:400px;width:300px;height:200px;background:#e0e4ea url("../outside/ground.svg")}
`,
  );
  deck.write(
    "pages/01-stray.html",
    `<section class="slide" lang="${ZH}">
<h2 class="ttl">外面的图</h2>
<div class="body">
  <img src="../outside/up.svg" alt="" style="position:absolute;left:0;top:0;width:200px;height:120px">
  <img src="assets/linked.svg" alt="" style="position:absolute;left:220px;top:0;width:200px;height:120px">
  <img src="assets/mark.svg" alt="" style="position:absolute;left:440px;top:0;width:120px;height:120px">
  <p style="position:absolute;left:0;top:200px;margin:0">${STRAYS.words[0]}</p>
  <div class="wall"></div>
  <div class="glass"><img src="../outside/held.svg" alt=""><p>${STRAYS.words[1]}</p></div>
</div>
</section>
`,
  );
  return deck;
}

export const STEPS: Record<string, Record<string, string>> = {
  [ZH]: {
    first: "先看第一句",
    beside: "图旁边的话",
    panel: "卡片里的话",
    pop: "最后弹出来",
    rest: "这一页不用按",
    near: "近处的店",
    middle: "中间的店",
    far: "远处的店",
    shops: "家店",
    glass: "玻璃上一直有的",
    held: "玻璃上后出来的",
    one: "先选址",
    two: "再装修",
    three: "最后开门",
    desk: "收银台",
    shelf: "货架",
    door: "店门",
    pay: "先从收银台看起",
    pick: "再看货架",
    leave: "最后看店门",
  },
  [EN]: {
    first: "The first line",
    beside: "Next to the picture",
    panel: "Inside the card",
    pop: "Pops in last",
    rest: "Nothing to press here",
    near: "The near shop",
    middle: "The middle shop",
    far: "The far shop",
    shops: "shops",
    glass: "Always on the glass",
    held: "Later on the glass",
    one: "Pick a place",
    two: "Fit it out",
    three: "Open the door",
    desk: "Till",
    shelf: "Shelf",
    door: "Exit",
    pay: "Begin at the till",
    pick: "Then the shelf",
    leave: "Then the exit",
  },
};

const UNFOLD = `(function () {
  if (window.unfolding) return;
  window.unfolding = true;
  var out = 0;
  function page() { return document.querySelector("#stage > .slide.on"); }
  function parts() { return [].slice.call(page().querySelectorAll("[data-go]")); }
  function most() { return parts().reduce(function (n, el) { return Math.max(n, +el.dataset.go); }, 0); }
  function draw() {
    var lit = page().querySelector("[data-lit]") && out < most();
    parts().forEach(function (el) {
      var turn = +el.dataset.go;
      el.classList.toggle("unseen", turn > out);
      el.classList.toggle("past", !!lit && turn < out);
      el.classList.toggle("lead", !!lit && turn === out);
    });
  }
  function count(el) {
    var end = +el.dataset.upto, from = performance.now();
    (function tick() {
      var part = Math.min(1, (performance.now() - from) / 700);
      el.textContent = Math.round(end * part).toLocaleString("en-US");
      if (part < 1) requestAnimationFrame(tick);
    })();
  }
  addEventListener("keydown", function (e) {
    if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].indexOf(e.key) < 0 || out >= most()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    out += 1;
    draw();
    parts().forEach(function (el) {
      if (+el.dataset.go === out) el.querySelectorAll("[data-upto]").forEach(count);
    });
  }, true);
  document.addEventListener("deck:show", function () { out = 0; draw(); });
})();`;

export function lostDeck(): Deck {
  const deck = newDeck({ title: "会丢字的一页", langs: ZH });
  deck.remove("pages");
  deck.write("theme.css", `${deck.read("theme.css")}\n.unseen{opacity:0}\n`);
  deck.write(
    "pages/01-lost.html",
    `<section class="slide" lang="${ZH}">
<h2 class="ttl">只有一页</h2>
<div class="body"><title data-go="1" style="display:block">写在标题标签里的一句</title></div>
<script>${UNFOLD}</script>
</section>
`,
  );
  return deck;
}

const SPOTS = `.room{position:absolute;left:0;top:60px;width:1100px;height:380px;border-radius:40px;overflow:hidden;background:#dfe7f2}
.room .past{opacity:.34}
.room .lead{box-shadow:0 0 0 4000px rgba(17,24,39,.42);z-index:3}
.spot{position:absolute;top:80px;width:240px;height:200px;border-radius:16px;transition:opacity .8s,transform .8s,box-shadow .9s}
.body .spot p{position:absolute;margin:0;left:24px;top:24px}
`;
const room = (names: (string | undefined)[], look: (k: number) => string): string =>
  `<div class="room" data-lit>${names
    .map(
      (name, k) =>
        `<div class="spot${look(k)}" data-go="${k + 1}" style="left:${40 + k * 340}px"><p>${name}</p></div>`,
    )
    .join("")}</div>`;

export function paintedDeck(): Deck {
  const deck = newDeck({ title: "圈在框里的灯", langs: ZH }),
    w = STEPS[ZH]!;
  deck.remove("pages");
  deck.write(
    "theme.css",
    `${deck.read("theme.css")}
.unseen{opacity:0;transform:translateY(18px)}
${SPOTS}.room{overflow:visible;contain:paint}
`,
  );
  deck.write(
    "pages/01-painted.html",
    `<section class="slide" lang="${ZH}">
<h2 class="ttl">painted</h2>
<div class="body">${room([w.near, w.middle, w.far], () => "")}</div>
<script>${UNFOLD}</script>
</section>
`,
  );
  return deck;
}

export const UNLIKE = ["fill", "border", "photo", "sketch", "words"];

export function unlikeDeck(): Deck {
  const deck = newDeck({ title: "画法不一样的", langs: ZH }),
    held = [
      '<i style="background:#c03060"></i>',
      '<i style="border:12px solid #204080"></i>',
      '<img src="assets/mark.svg" alt="">',
      '<svg viewBox="0 0 30 20"><path d="M0 0H30V20H0Z" fill="#12a594"/></svg>',
      "<p>描了边的字</p>",
    ];
  deck.remove("pages");
  deck.write(
    "theme.css",
    `${deck.read("theme.css")}
.held{position:absolute;top:0;width:200px;height:120px;contain:paint}
.held :is(i,img,svg){position:absolute;left:0;top:0;width:300px;height:200px;box-sizing:border-box}
.body .held p{margin:0;font-size:48px;-webkit-text-stroke:6px #c03060}
`,
  );
  deck.write(
    "pages/01-unlike.html",
    `<section class="slide" lang="${ZH}">
<h2 class="ttl">画法</h2>
<div class="body">${held
      .map((one, k) => `<div class="held" id="${UNLIKE[k]}" style="left:${k * 340}px">${one}</div>`)
      .join("")}<p style="position:absolute;left:0;top:300px;margin:0">照旧的一句</p></div>
</section>
`,
  );
  return deck;
}

export function stepsDeck(): Deck {
  const deck = newDeck({ title: "一下一下出来", langs: `${ZH},${EN}` });
  const page = (file: string, body: (words: Record<string, string>) => string, tail = "") =>
    deck.write(
      `pages/${file}.html`,
      [ZH, EN]
        .map(
          (lang, k) =>
            `<section class="slide" lang="${lang}">\n<h2 class="ttl">${file}</h2>\n<div class="body">${body(STEPS[lang]!)}</div>\n${k ? "" : tail}</section>\n`,
        )
        .join("\n"),
    );
  deck.remove("pages");
  deck.write(
    "theme.css",
    `${deck.read("theme.css")}
[data-go]{transition:opacity .8s,transform .8s,filter .8s}
[data-go].unseen{opacity:0;transform:translateY(18px);pointer-events:none}
.unseen,.unseen *{animation:none!important}
[data-go].past{opacity:.34}
.lead{box-shadow:0 0 0 4000px rgba(0,0,0,.6);z-index:3}
.body p,.body img,.body ul,.panel,.shop,.glass{position:absolute;left:0;top:0;margin:0}
.panel{left:0;top:320px;width:520px;height:200px;border-radius:16px;background:#dbe6ff}
.body .panel p{left:30px;top:30px}
.panel i{position:absolute;left:30px;top:120px;width:300px;height:30px;background:#204080;animation:grow 1s ease-out both}
.body .pop{left:700px;top:320px;transition-delay:.3s}
.body .pop.unseen{transform:scale(.6)}
.shop{top:60px;width:360px;height:220px;border-radius:14px;background:#fff3d6}
.body .shop p{left:24px;top:24px}
.glass{left:700px;width:600px;height:260px;background:#e0e4ea;filter:blur(1px)}
.body .glass p{left:20px;top:20px}
.body .glass p+p{top:120px}
${SPOTS}.room::after{content:"2027";position:absolute;right:40px;bottom:20px;padding:0 20px;color:#fff;background:#204080;animation:sweep 1s ease-out both}
.spot.glass-over{backdrop-filter:blur(2px)}
.spot.stays.unseen,.spot.stays.past{opacity:1;transform:none}
.body .tale{top:500px}
.tale.lead{box-shadow:none}
@keyframes grow{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}
@keyframes sweep{from{opacity:0}}
`,
  );
  page(
    "01-open",
    w => `<p data-go="1">${w.first}</p>
    <img data-go="2" src="assets/mark.svg" alt="" style="top:120px;width:120px;height:120px">
    <p data-go="2" style="left:160px;top:150px">${w.beside}</p>
    <div class="panel" data-go="3"><p>${w.panel}</p><i></i></div>
    <p class="pop" data-go="4">${w.pop}</p>`,
    `<script>${UNFOLD}</script>\n`,
  );
  page("02-rest", w => `<p>${w.rest}</p>`);
  page(
    "03-focus",
    w =>
      `<div data-lit>${[w.near, w.middle, w.far]
        .map(
          (name, k) =>
            `<div class="shop" data-go="${k + 1}" style="left:${k * 400}px"><p>${name}</p></div>`,
        )
        .join("")}</div>`,
  );
  page(
    "04-list",
    w =>
      `<ul>${[w.one, w.two, w.three]
        .map((said, k) => `<li data-go="${k + 1}">${said}</li>`)
        .join("")}</ul>`,
  );
  page(
    "05-count",
    w => `<p data-go="1"><b data-upto="1280">1,280</b> ${w.shops}</p>
    <div class="glass"><p>${w.glass}</p><p data-go="2">${w.held}</p></div>`,
  );
  page("06-room", w => room([w.near, w.middle, w.far], () => ""));
  page(
    "07-tour",
    w =>
      room([w.desk, w.shelf, w.door], k => (k === 1 ? " stays glass-over" : " stays")) +
      [w.pay, w.pick, w.leave]
        .map(
          (said, k) => `<p class="tale" data-go="${k + 1}" style="left:${k * 560}px">${said}</p>`,
        )
        .join(""),
  );
  return deck;
}
