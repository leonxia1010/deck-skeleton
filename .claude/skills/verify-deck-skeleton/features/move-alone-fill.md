# 单独动框里的一样东西、换填充

规则只有一句：动的是选中的那个；按住一个没选中的东西拖，动的是它所在的框。选中的东西没有自己的位置时，编辑器先把它所在的框里排着的几样东西原地定住，再挪它。填充写进元素自己的 `style`。

## Sub-features

- `move-typing-frame` 双击进一段字，拖虚线框的边，只动这段字，打的字留着，拖完它是选中的。
- `move-selected` 点两下选中一行（第一下选中整块，第二下选中这一行），再按住它拖，只动它，同一个框里别的几样原地定住。
- `lift-stays-put` 拿出来的那一下，同一个框里别的东西位置差不超过 1 像素，外面的框不动。
- `lift-one-undo` 一次 `⌘Z` 回到和开始一样，`⇧⌘Z` 回到拖完的样子。拖到一半按 `Esc` 全部回去。
- `lift-old-style` 老写法的页面（东西直接排在 `.body` 里，并排的卡片用 `flex`）也能拿出来，并排的另一张卡片高度不变。
- `not-alone` 拖选中的列表条目，动的是整个列表，状态栏说「列表里的一条不单独动，动的是整个列表」。
- `framed-image` 图外面套着同样大小的固定位置框时，拖选中的图，框和图一起动，选中的还是图。
- `fill-ribbon` 选中一张卡片，「开始」工具条里的「填充」能点，弹出主题色、白、浅灰、无填充、更多颜色。
- `fill-save` 保存后文件里这张卡片多 `background:var(--accent)`（主题色写名字，自选颜色写 `#…`），改动记录是「改填充」。
- `fill-both-langs` 双语稿里换填充，另一种语言那一页上对应的同一个东西跟着变，`⌘Z` 两边一起撤、不跳语言；保存后两种语言各一条「改填充」，都没有「待同步」。挪位置只改当前语言，记「待同步」。另一种语言那页结构不一样（比如少一张卡片），或者对应的东西位置对不上（比如两张卡片的 `left` 对调）时不改它，记「待同步」，页面提示「另一种语言那页对不上这一个……」。英文小标题变长、正文被推下去时，正文照样两边一起换。
- `fill-follows-theme` 把稿子 `theme.css` 里的 `--accent` 换一个色值、重新拼装，填过主题色的卡片跟着变，转出来的 PPT 里也是新颜色。保存后 `⌘Z` 再保存，文件回到原样。

## How to get to it (user POV)

1. 编辑视图里翻到卡片页（示范稿第 5 页）。
2. 双击卡片里的胶囊、小标题或正文，进去打字，外面出现虚线框。
3. 把鼠标挪到虚线框的边上，按住拖。或者点两下选中这一行，再按住它拖。
4. 点一下卡片（卡片有底色，点里面哪里都算），选中整张卡片，点顶上「开始」里的「填充 ▾」。

## Driving it with ego-browser

```js
await open(5);
await dbl(await onText(".card .pill", 0));
const edge = await ev(() => { const r = document.querySelector("#sh-box .sh-edge-n").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
await drag(edge, [120, 90]);
console.log(await where(":is(.card:nth-of-type(1) .pill, .card:nth-of-type(1) h3, .card:nth-of-type(1) p)"), await picked(), await toast());
await key("Escape"); await key("Escape"); await key("Escape");

const h3 = await onText(".card h3", 1);
await click(h3); await click(h3);
await drag(h3, [0, 60]);
console.log(await where(":is(.card:nth-of-type(2) .pill, .card:nth-of-type(2) h3, .card:nth-of-type(2) p)"), await where(".card:nth-of-type(2)"), await picked());
await key("Meta+z");
await key("Escape"); await key("Escape"); await key("Escape");

const corner = await ev(() => { const r = document.querySelectorAll(".slide.on .card")[0].getBoundingClientRect(); return [r.right - 14, r.top + 12]; });
await click(corner);
await click(await ribbon("填充 ▾"));
await click(await menuItem("accent"));
await save();
console.log(await saveState(), await errors());
await done();
```

2026-12-06 在新建的示范稿上跑出来的：

- 双击胶囊以后 `picked()` 是 `打字中<span> 选中 0 样[]`。
- 起点胶囊 `112,332,106,45`、小标题 `112,396,490,44`、正文 `112,453,490,83`。拖虚线框以后胶囊大约在 `324,502,106,45`（拖的时候会吸到附近的线，落点差几个到十来个像素；2026-12-06 v0.14.1 上是 `333,495`），小标题 `112,397,490,44`，正文不变，卡片不变，`picked()` 是 `选中 1 样[span]`，提醒是「这个框里的几样东西原地定住了，以后各动各的，不再自动往下排」。一次 `⌘Z` 三样都回到起点，`⇧⌘Z` 又回去，`saveState()` 是 `有 3 处没保存`。
- 第二张卡点两下小标题，`picked()` 是 `选中 1 样[h3]`。往下拖以后小标题到 `722,495`，胶囊、正文和卡片都不动，选中的还是 `h3`。一次 `⌘Z` 回到 `715,396`。
- 点第一张卡的右上角一下，`picked()` 是 `选中 1 样[div]`。
- 菜单是 `accent / 白 / 浅灰 / 无填充 / 更多颜色…`。
- 保存后 `git diff -- pages` 只有这五行变了：中文那页的卡片多 `;background:var(--accent)`，胶囊、小标题、正文各多 `style="position:absolute;left:…;top:…;width:…"`（胶囊大约是 `left:248px;top:207px`，随吸附的落点变，v0.14.1 上是 `left:257px;top:200px`；没动过的小标题是 `left:36px;top:82px;width:490px`）；英文那页第一张卡片也多 `;background:var(--accent)`。改动记录是两条「改填充」（中英各一条，不带待同步），加上胶囊、小标题、正文三条「定住位置」（带「待同步：en」）。第二张卡拖了又撤回的那一下不进文件。

老写法的页面示范稿里没有，要验 `lift-old-style`、`not-alone`、`framed-image`，先往稿子里加一页：`.body` 里直接放一段 `<p>`、一个 `display:flex` 的 `<div>` 里两张 `.card`（一张里带一个 `<img>`）、一个 `<ul>`、一个固定位置的 `<div>` 里套一张同样大小的 `<img>`，然后 `bun skeleton/cli.js build`。

## Gotchas

- 老写法的页面上，没选中时按住一段字拖，动的是整个内容区（提示「这一块没有自己的位置……」），这是对的；选中以后再拖才单独挪。2026-12-06 v0.14.0 和 v0.14.1 改前，选中以后拖也动整个内容区，v0.14.1 修了：选中段落往下拖，段落从 `75,294` 到 `75,370`，内容区和两张卡片不动；拖选中的列表条，动的是整个列表，状态栏「列表里的一条不单独动，动的是整个列表」。
- 老写法的页面上把段落拖到卡片上面以后，再按那里按到的是卡片，不是段落。脚本里拖完要挪到不叠的地方再量、再拖。

- `where()` 的选择器只给第一段加了 `.slide.on`，写逗号分开的几段会把缩略图里的也量进来。几段一起量时写成 `":is(.a, .b)"`。
- 卡片没选中时，点卡片里哪里（字上、空白处）第一下都是选中整张卡片。卡片已经选中、又点到里面一行，选中的会变成这一行。要再选回卡片，按 `Esc`。
- 脚本中途报错不会走到 `done()`，标签页会留在用户的浏览器里。出错后用 `listTaskSpaces()` 找名字以 `verify-deck-skeleton <名字> ` 开头的，`claimTaskSpace` 后 `finish({keep: []})`。
- 另一种语言那一页也在页面里，只是没显示。量它要自己找：`[...document.querySelectorAll("#stage .slide:not(.old)[lang=en]")].find(s => s.getAttribute("data-page") === 当前页名)`。`where()` 只量正在显示的那页。
- 选中的东西身上有编辑器临时加的 class（`sh-sel`，打字时 `ed-cur`）。在页面里拿 `className` 比两个元素会对不上。
- `ev()` 里的函数在页面里跑，页面的全局对象是 `window.DECK`，没有 `D`。
- 提醒条显示 3.5 秒。连着做两步时读到的可能是上一步的提醒。
- 右栏默认是收起的，「格式」里的填充和自选颜色要先点「更多颜色…」或状态栏的「批注」打开右栏。自选颜色是系统的取色窗口，脚本点不了，报「没验」。
- 拿出来以后跑 `bun skeleton/cli.js check`，拖叠住的地方会报出来，这是对的。
