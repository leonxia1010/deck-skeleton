const TAGS = [
  "div",
  "p",
  "span",
  "b",
  "em",
  "a",
  "ul",
  "ol",
  "li",
  "table",
  "tbody",
  "thead",
  "tr",
  "td",
  "th",
  "h1",
  "h2",
  "section",
  "aside",
  "figure",
  "pre",
  "blockquote",
  "header",
  "dl",
  "dt",
  "dd",
  "button",
  "i",
  "code",
  "sup",
  "strong",
  "small",
  "nav",
  "svg",
  "path",
  "math",
  "template",
  "DIV",
  "Span",
];
const VOIDS = ["br", "img", "hr", "input", "wbr", "BR"];
const ATTRS = [
  `class="x y"`,
  `class='notes'`,
  `class=notes`,
  `class="a\u3000notes"`,
  `data-for="internal"`,
  `data-for='external internal'`,
  `data-for`,
  `data-for=""`,
  `data-for=" "`,
  `id=a1`,
  `style="color:red;line-height:normal"`,
  `src="assets/a.png"`,
  `href="#x&amp;y"`,
  `title="a&lt;b&#x1F600;"`,
  `data-x=bare&amp`,
  `disabled`,
  `CLASS="Up"`,
  `data-e="3"`,
  `data-t`,
  `x = "spaced"`,
  `a=b/c`,
  `title='一"二'`,
  `alt="😀"`,
  `data-v=&notit;`,
  `colspan="2"`,
  `x==y`,
  `y='&#128512'`,
  `class="z" class="notes"`,
];
const TEXTS = [
  "文字",
  "Hello world",
  "  \n\t ",
  "😀",
  "𠮷野家",
  "🇨🇳",
  "&amp;",
  "&amp",
  "&ampx;",
  "&notit;",
  "&notin;",
  "&#x1F600;",
  "&#128512",
  "&#0;",
  "&#x80;",
  "&#x9F;",
  "&#1;",
  "&#xD800;",
  "&#x110000;",
  "&#13;",
  "&nbsp",
  "&;",
  "&#;",
  "& ",
  "a < b",
  "a <3 b",
  "x > y",
  "\r\n",
  "&lt",
  "undefined",
  "&CounterClockwiseContourIntegral;",
  "\u3000",
  "\u00a0",
  "\u2028",
  "\x1c",
  "ſ",
  "&#xFFFE;",
  "&#x7F;",
  "&AMP",
  "&ampamp;",
  "&#65",
  "a&b",
  "&x",
  "end&",
];
const JUNK = [
  "<!-- c -->",
  "<!---->",
  "<!-- a -- b -- >",
  "<!doctype html>",
  "<!DOCTYPE x>",
  "<?php x ?>",
  "<!bogus>",
  "<![CDATA[ x ]]>",
  "<![if IE]>",
  "<![endif]>",
  "</>",
  "</3>",
  "</ div>",
  '</div foo="a>b">',
  "</DIV >",
  "<div/>",
  "<p/>",
  "<br/>",
  "</br>",
  "</span>",
  "</p>",
  "</li>",
  "</td>",
  '<div\nclass="a"\n>',
  "<img src=x/>",
  '<div class="a"/>',
  '<div x="1"y="2">',
  '<div "x">',
  "<div =x>",
  "<span\u3000class=a>",
  "<a href=x>y</a>",
  "<script>if (a<b) {}</div><!-- </script >",
  "<SCRIPT>x</SCRIPT>",
  "<style>a>b{}</style>",
  "<script/>",
  "<script>x</ſcript>y</script>",
  "< notatag",
  "<p>a<div>b</div></p>",
  "<li>a<li>b",
  "<td>a<th>b",
  "<tr><td>1<tr><td>2",
  "<x:y>z</x:y>",
  "</sec\ntion>",
];
const ENDINGS = [
  "",
  "<a",
  "<",
  "<!-- open",
  "<script>tail",
  "&am",
  "<div x='open",
  "</",
  "<!doctype",
  "<?x",
  "&#x1F60",
];

export const PINNED_RANDOM = { count: 60, seed: 7 };

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomPages(count: number, seed: number): string[] {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const chance = (p: number) => r() < p;
  const attrs = () =>
    Array.from(
      { length: Math.floor(r() * 3) },
      () => (chance(0.15) ? "\n" : " ") + pick(ATTRS),
    ).join("");
  const content = (depth: number): string => {
    const parts: string[] = [];
    for (let i = Math.floor(r() * 5); i > 0; i--) {
      const roll = r();
      if (roll < 0.3) parts.push(pick(TEXTS));
      else if (roll < 0.4) parts.push(pick(JUNK));
      else if (roll < 0.47) parts.push(`<${pick(VOIDS)}${attrs()}${chance(0.3) ? "/" : ""}>`);
      else if (depth > 0) {
        const tag = pick(TAGS);
        const close = chance(0.8) ? `</${chance(0.1) ? tag.toUpperCase() : tag}>` : "";
        parts.push(`<${tag}${attrs()}>${content(depth - 1)}${close}`);
      }
    }
    return parts.join(chance(0.3) ? "\n  " : "");
  };
  return Array.from({ length: count }, () => {
    const head =
      (chance(0.2) ? "<!-- hidden -->\n" : "") + (chance(0.2) ? "<!-- for: internal -->\n" : "");
    const sections = Array.from(
      { length: 1 + Math.floor(r() * 2) },
      (_, k) =>
        `<section lang="${k ? "en" : "zh"}"${attrs()}>\n${content(4)}\n${chance(0.3) ? `<aside class="notes">${content(2)}</aside>` : ""}</section>\n`,
    );
    return head + sections.join("") + (chance(0.3) ? content(3) : "") + pick(ENDINGS);
  });
}
