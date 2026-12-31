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
  return deck;
}
