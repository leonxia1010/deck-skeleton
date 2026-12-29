import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "./args.ts";
import { assemble } from "./build.ts";
import { asUri, Chrome, evaluate, load, openPage, workDir } from "./chrome.ts";
import { exportName, readConfig, versionName } from "./config.ts";
import { DeckError } from "./error.ts";
import { checkOutput, outputOf, writeOutput } from "./output.ts";
import { purePath } from "./topptx.ts";

const HELP = `usage: pdf [-h] [--lang LANG] [-o OUT] [--keep] [--presenter]
           [--version VERSION]

把稿子转成 PDF，字能选能搜，一种语言一个文件，每页是 PPT 宽屏大小

options:
  -h, --help         show this help message and exit
  --lang LANG        只出这一种语言
  -o OUT, --out OUT  输出文件（只出一种语言时）
  --keep             留下中间文件（拼出来的网页）
  --presenter        同 --version presenter。PDF 里没有讲稿，文件名加 -presenter
  --version VERSION  出哪一种版本，不加就是 external`;

export const WIDE_IN = [40 / 3, 7.5];

const PRINT =
  "@page{margin:0}" +
  "html,body{margin:0!important;padding:0!important;width:1920px!important;height:auto!important;overflow:visible!important}" +
  "body>*:not(#stage){display:none!important}" +
  "#stage{position:static!important;transform:none!important;width:1920px!important;height:auto!important}" +
  "#stage>*:not(.pdf){display:none!important}" +
  ".slide.pdf{display:block!important;position:relative!important;break-inside:avoid}" +
  ".slide.pdf~.slide.pdf{break-before:page}" +
  "[data-ppt=skip]{visibility:hidden!important}" +
  "*,*::before,*::after{animation:none!important;transition:none!important}";

export const lay = (lang: string) => `(async function(){
  var css=document.createElement('style');css.textContent=${JSON.stringify(PRINT)};document.head.appendChild(css);
  document.documentElement.lang=${JSON.stringify(lang)};
  var slides=[].slice.call(document.querySelectorAll('#stage>.slide[lang=${JSON.stringify(lang)}]'));
  [].forEach.call(document.querySelectorAll('#stage>.slide.on'),function(s){s.classList.remove('on')});
  slides.forEach(function(s){s.classList.add('pdf','on')});
  var faces=[];document.fonts.forEach(function(f){faces.push(f.load().catch(function(){}))});
  await Promise.all(faces);await document.fonts.ready;
  await Promise.all([].map.call(document.images,function(i){return i.decode().catch(function(){})}));
  var shown=function(v){return v.checkVisibility({visibilityProperty:true})};
  await Promise.all([].filter.call(document.querySelectorAll('video'),shown).map(function(v){return new Promise(function(r){
    v.pause();v.controls=false;v.preload='auto';v.addEventListener('error',r,{once:true});setTimeout(r,10000);v.requestVideoFrameCallback(function(){r()});v.currentTime=0})}));
  await new Promise(function(r){requestAnimationFrame(function(){requestAnimationFrame(r)})});
  return {count:slides.length,videos:slides.map(function(s,k){return [].some.call(s.querySelectorAll('video'),shown)&&[k+1,s.getAttribute('data-page')]}).filter(Boolean)}})()`;

export async function main(root: string, argv: string[]): Promise<void> {
  const a = parseArgs(
    HELP,
    [
      { long: "--lang", takes: true },
      { long: "--out", short: "-o", takes: true },
      { long: "--keep", takes: false },
      { long: "--presenter", takes: false },
      { long: "--version", takes: true },
    ],
    argv,
  );
  if (a === null) {
    console.log(HELP);
    return;
  }
  const lang = a.get("--lang") as string | undefined,
    outArg = a.get("--out") as string | undefined;
  const keep = a.has("--keep");
  const cfg = readConfig(root);
  const vid =
    (a.get("--version") as string | undefined) || (a.has("--presenter") ? "presenter" : "external");
  const view = cfg.versions.get(vid);
  if (!view)
    throw new DeckError(
      `这份稿子没有叫 ${vid} 的版本。有的是：${[...cfg.versions.keys()].join("、")}`,
    );
  if (lang && !cfg.langs.includes(lang)) throw new DeckError(`deck.json 的 langs 里没有 ${lang}`);
  const langs = lang ? [lang] : cfg.langs;
  if (outArg !== undefined && langs.length > 1)
    throw new DeckError("-o 只能和 --lang 一起用：一种语言一个文件");
  const outs = langs.map(l => outputOf(outArg, join(root, exportName(root, cfg, vid, l, ".pdf"))));
  outs.forEach(checkOutput);
  const scratch = workDir("deck-pdf-");
  const work = scratch.path;
  try {
    const [html] = await assemble(root, cfg, { vid, inline: false, notesUi: false });
    const page = join(work, "print.html");
    writeFileSync(
      page,
      html.replace("<head>", () => `<head><base href="${asUri(root)}/">`),
    );
    const chrome = Chrome.within(work);
    try {
      const s = await openPage(chrome);
      await chrome.call("Emulation.setEmulatedMedia", { media: "screen" }, s);
      for (const [k, l] of langs.entries()) {
        await load(chrome, s, page, l, "");
        const { count, videos }: { count: number; videos: [number, string][] } = await evaluate(
          chrome,
          s,
          lay(l),
        );
        const pdf = await chrome.call(
          "Page.printToPDF",
          {
            paperWidth: WIDE_IN[0],
            paperHeight: WIDE_IN[1],
            marginTop: 0,
            marginBottom: 0,
            marginLeft: 0,
            marginRight: 0,
            scale: 2 / 3,
            printBackground: true,
            preferCSSPageSize: false,
          },
          s,
          600,
        );
        const out = purePath(outs[k]!.path);
        writeOutput(outs[k]!, Buffer.from(pdf.data, "base64"));
        console.log(`已转好 ${out}：${count} 页（${l}）`);
        for (const [nth, name] of videos)
          console.log(
            `注意，第 ${nth} 页（${name}）的视频在 PDF 里是它的第一帧。要换成封面图，视频写 data-ppt="skip"，下面垫一张图`,
          );
        console.log(`版本：${versionName(vid, view.name)}`);
        if (view.audience !== "external")
          console.log("注意，这一份带着只给自己人的内容，不要发给客户");
        if (view.notes !== false) console.log("讲稿不进 PDF。要带讲稿的用 pptx --presenter");
      }
    } finally {
      await chrome.close();
    }
    if (keep) console.log(`中间文件在 ${work}`);
  } finally {
    scratch.close(keep);
  }
}
