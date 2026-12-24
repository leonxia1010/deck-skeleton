# forge 稿子写法约定

这份约定只讲格式：文件怎么放，块怎么写，颜色、字、页码怎么引用。版面和内容怎么做，这里不管。

示范稿在 `skill-forge/template/`。照着它写。

形状和线、表格、图表的写法，分别在同一目录的 `forge-shapes.md`、`forge-tables.md`、`forge-charts.md`。

## 文件

```
稿子目录/
  deck.json          标题、版本、导出名、客户模板
  deck.forge         全稿共用：尺寸、语言、主题色和字体、样式名、参考线、母版、版式
  pages/03-plan.forge  一页一个文件
  assets/            图片、网页块用的 HTML、页面效果用的 CSS 和 JS（assets/web/）
```

- forge 文件是 JSON。
- 页面文件名开头的数字只管顺序。后面那段是页面名字，批注按它存。调顺序只改数字，名字不动。
- 排法固定：顶层的键一行一个，一块一行，一条讲稿一行，`group` 里的块一行一个。改完跑一次 `fmt`，它把排法理好，补上缺的 id，只写有变化的文件：

  ```sh
  bun skeleton/cli.js fmt
  ```

## 一页

```json
{
  "master": true,
  "zh": {
    "title": "开店清单",
    "blocks": [
      {"id": "title", "tbox": "上半年先开 7 家", "bbox": [56, 52, 800, 36], "st": "@title"}
    ],
    "notes": [
      {"text": "重点讲上海四家。"}
    ]
  },
  "en": {
    "title": "Store list",
    "blocks": [
      {"id": "title", "tbox": "7 stores in the first half", "bbox": [56, 52, 800, 36], "st": "@title"}
    ],
    "notes": []
  }
}
```

- `deck.forge` 的 `langs` 里每种语言，每页都要有一份。
- `"hidden": true`：放映、转 PPTX、转 PDF、拼成发出去的网页时都跳过这一页，页码也不算它。文件留着，网页左栏里是灰的。不隐藏就不写这一项。
- `title`：这一页的短标题，不画在页面上。页面上看得见的标题另写一块。
- `"layout": "内页"`：这一页用哪个版式。不写就只有母版。
- `"master": false`：这一页不画母版和版式的块，底色照旧。
- `"for": ["internal"]`：整页只给这些人看。
- `"bg_color"`：这一页的底色，也写主题色名字，如 `"#bg2"`。

网页上能新建、复制、删除、隐藏页，拖左栏的缩略图调顺序。点缩略图上的「⋯」或者右键缩略图，都是同一份菜单；新建页也能点上面的「添加幻灯片」。都是保存（⌘S）以后才写文件。

- 保存后文件名开头的数字从 01 重新排，只改数字，名字和内容不动，批注跟着页面走。
- 新建的页排在当前页后面，叫 `page`、`page-2`，每种语言各一份，里面没有块。版式默认和当前页一样，写在 `layout` 里；选「无」就不写。
- 复制的页排在原页后面，叫 `原名-2`、`原名-3`。块、讲稿、版式、`for`、`hidden` 都一样，块的 `id` 也不换；批注不跟过去。
- 用过的名字不再给新页用，因为批注和改动历史按名字找页。
- 至少留一页。每个版本也至少要有一页能放，不然隐藏和删除都不做。
- 两页的名字一样时（只有开头的数字不同），网页上什么页面操作都不做，先改掉一个名字。

## 块

块就是 forge 的块。块里写哪个键，就是哪种块：

| 键 | 是什么 | 写法 |
|---|---|---|
| `tbox` | 字 | 下面「字」 |
| `rect`、`circle`、`ellipse`、`trapezoid`、`chevron`、`home_plate`、`arrow`、`arc`、`barc`、`pie`、`preset` | 形状。键的值是框里的字 | `forge-shapes.md` |
| `line`、`lines`、`path` | 线 | `forge-shapes.md` |
| `table` | 表格 | `forge-tables.md` |
| `chart` | 图表 | `forge-charts.md` |
| `image` | 图片，值是图片文件的路径，如 `"assets/logo.svg"` | |
| `html` | 网页块：一份自己写的 HTML，放映时能动、能点。值是 HTML 文件的路径，如 `"assets/web/demo.html"` | 下面「网页块」 |
| `group` | 一组块，值是块的列表 | |

`bbox` 是 `[左, 上, 宽, 高]`，单位 pt，从页面左上角算。页面大小在 `deck.forge` 的 `width`、`height`。

forge 版的块多三样：

- **`id`**：块的名字。批注、改动记录、两种语言配对都按它认。一种语言里不能重复。新块可以不写，`pptx` 和 `fmt` 会补上 `b1`、`b2` 这样的 id。
- **`for`**：只给哪些人看，如 `["internal"]`。不写就是人人都看。每个版本给谁看，在 `deck.json` 的 `versions` 里定，见下面「deck.json」。默认三版：对外 `external`、对内 `internal`、讲者 `presenter`。
- **`st` 里的 `@样式名`**：见下面「字」。

改稿时：

- 直接改 forge 文件。改字、改位置、改颜色，都在原来那块上改，`id` 不动。
- 删一块就删那一行。加一块就加一行。
- 不要整页删了重写。`id` 一换，批注和改动记录就对不上了。

## 网页块

页面上的一块位置，放一份自己写的 HTML：动画、能点能拖的图、视频。字、图表、表格能用别的块写的，就用别的块，因为那些在 PPT 里还能改。

```json
{"id": "payback", "html": "assets/web/payback.zh.html", "bbox": [56, 132, 848, 280], "poster": "assets/web/payback.zh.png"}
```

| 键 | 写什么 |
|---|---|
| `html` | HTML 文件的路径，要在 `assets/` 下面 |
| `bbox` | 位置和大小，必须写 |
| `poster` | 静止时的图，要在 `assets/` 下面。不写就自动截一张（要本机有 Chrome） |

`id`、`for`、`step`、`enter`、`rot` 和别的块一样用。带 `step` 的，轮到它出来才开始动。

它只在放映翻到这一页时活着。编辑视图、缩略图、总览、讲者窗口、PDF、PPTX 里，都是同一张静止图，位置和大小就是 `bbox`。翻走就停，翻回来从头开始。

写 HTML 时：

- 一份完整的网页：开头写 `<!doctype html>` 和 `<meta charset="utf-8">`，`body` 的 `margin` 清成 0，按铺满整个窗口来排。窗口大小是 `bbox` 的宽高乘 2，单位 px。上面那块是 1696×560。
- 字号也乘 2：想和页面上 12pt 的字一样大，写 `24px`。
- 底是透明的，会露出页面的底色。
- 稿子的主题色和字体带不进去，色值和字体自己写。用到别的字体文件，就放进 `assets/`，用 `@font-face` 引。
- 样式、脚本、图、视频可以另放文件，路径从 HTML 文件所在的文件夹算。拼装时都装进网页里，断网也能放；里面再套的网页（`iframe`）也一样。视频会让文件变大，先压小。
- 装不进去的，拼装会停下，说清是哪个文件引的哪一个：找不到、不在 `assets/` 里、`file://` 这类本机地址、指到稿子外面的链接、两个文件互相引。
- 不引网上的东西，断网放不出来；拼装会提醒。
- 脚本里不用 `fetch` 读本地文件，不用 `import` 引别的文件，不用 `localStorage`，这三样放映时都不能用。数据直接写进脚本。
- 动画照顾「减少动态效果」：在 `@media (prefers-reduced-motion: reduce)` 里关掉动画，直接是放完的样子。自动截图截的就是这个样子。用脚本画的动画（`requestAnimationFrame`、`canvas`）要自己判断 `matchMedia("(prefers-reduced-motion: reduce)")`。
- 有视频就写 `poster`，自动截图会截到视频的第一格。自动播放的视频要加 `muted`。
- 往外跳的链接加 `target="_blank"`。
- 点过块里的按钮以后，方向键、空格照样翻页。在输入框里打字时不翻。脚本自己要用某个键，就在 `keydown` 里 `preventDefault()`。

自己做 `poster` 时，长宽比和 `bbox` 一样，像素是 `bbox` 的 4 倍（上面那块是 3392×1120），画的是动画放完的样子。改了 HTML 就要重出 `poster`，拼装不会替你查两边是否一样。不写 `poster` 时，HTML 或大小变了会自动重截。

中英两种语言的字不一样，就各写一份 HTML，共用样式和脚本，照示范稿 `assets/web/` 的写法。

`check` 只查网页块的框，不查里面的字。里面的字有没有超出，自己打开看。

## 普通块上的网页效果

标题、数字、卡片这些普通块，也能有网页才做得出的效果：鼠标放上去抬起来、数字滚动、一直循环的小动画。块照常写，在 PPT 里还能改。效果写成这一页自己的 CSS 和 JS，写在页面文件最外层：

```json
{"web": {"css": "assets/web/targets.css", "js": "assets/web/targets.js"}, "zh": {"blocks": []}, "en": {"blocks": []}}
```

两样都可以不写。文件要在 `assets/` 下面。几种语言共用这一份，按块的 `id` 找块，所以各种语言里 `id` 要一样。几页可以用同一份。

效果只在放映翻到这一页时有。编辑视图、缩略图、总览、讲者窗口、打印、PDF、PPTX、`check` 里，都和没写 `web` 时一样。所以块要按静止的样子写：数字写最终的值，位置写停下来的位置。动画放完也要停在这个样子上。翻走就停，翻回来从头开始。

CSS：

```css
[data-id="k1"] { transition: translate 0.25s; }
[data-id="k1"]:hover { translate: 0 -12px; }
[data-id="live"] { animation: breathe 1.6s ease-in-out infinite; }
@keyframes breathe { 50% { scale: 1.6; } }
@media (prefers-reduced-motion: reduce) { [data-id="live"] { animation: none; } }
```

- 只管这一页，管不到别的页。`:scope` 是这一页自己。
- 长度单位 px 是 pt 的 2 倍：页面上 6pt 写 `12px`。
- 主题色写 `var(--accent1)`，12 个名字都能用。
- 挪动、缩放、转动写 `translate`、`scale`、`rotate`，不写 `transform`：转过角度的块自己用着 `transform`。
- 阴影写 `filter: drop-shadow(…)`，对形状、图片、`group` 都管用。
- 改形状的填充写 `[data-id="card"] path { fill: … }`。改字色写 `[data-id="fig"] [data-r] { color: … !important; }`，字的样式写在字自己身上，不加 `!important` 盖不过它。
- 带 `step` 的块，想等它出来再动，写 `[data-id="card"]:not(.fz-wait) { animation: … }`。
- 引图片、字体用 `url()`，路径从 CSS 文件所在的文件夹算，拼装时装进网页。不能写 `@import`。

JS：整个文件就是翻到这一页时跑的那一段，直接用 `page`：

```js
page.when("k1-fig", () => {
  if (page.calm) return;
  const [number] = page.runs("k1-fig"), end = number.textContent, started = performance.now();
  requestAnimationFrame(function draw(now) {
    const part = Math.min(1, (now - started) / 1200);
    number.textContent = part < 1 ? Math.round(end * part) : end;
    if (part < 1) requestAnimationFrame(draw);
  });
});
```

| 写法 | 做什么 |
|---|---|
| `page.when("id", el => { … })` | 这一块看得见时跑一次。带 `step` 的，轮到它出来才跑。要收尾就返回一个函数，翻走或块退回去时跑它 |
| `page.block("id")` | 这一块的元素。没有就是 `null`：标了 `for` 的块，别的版本里没有 |
| `page.runs("id")` | 这一块里的字，一段样式相同的字一个，顺序和 forge 文件里写的一样。改它的 `textContent`，字号颜色不变 |
| `page.calm` | 看的人是不是设了「减少动态效果」。是就不要动 |

- `page` 只找这一页自己的块，母版和版式里的找不到。
- 翻走以后，改过的字、加进块里的东西、挂在块上的点按都自动没了，`setTimeout`、`setInterval`、`requestAnimationFrame` 也自动停。只有挂在 `document`、`window` 上的监听和播着的声音要自己收，写在 `page.when` 返回的函数里。
- 不写 `import`、`export`，不用 `fetch` 读本地文件。用到的数据直接写进脚本。
- 从平滑切换翻进来的页，先滑完再开始跑。数字会先以最终的值滑过来，再从头滚。不想这样，这一页就不用平滑切换。
- 脚本跑出错，这一页的样式照样有，错在浏览器的控制台里看。
- CSS 和 JS 原样进发出去的网页，注释也在里面，不要写内部的话。

文件找不到、不在 `assets/` 里、花括号没配对、脚本语法错，拼装和转 PPTX 时会停下，说出哪一页哪里错。

要一整块自己画的东西（图、滑块、视频），用上面的「网页块」。

## 颜色

颜色写主题色的名字，如 `"fill": "#accent1"`。值在 `deck.forge` 的 `theme.colors` 里定一次。改那里一行，整份稿子跟着变。转成 PPTX 以后，这些块用的也是 PowerPoint 的主题色。

12 个名字：

| 名字 | 用在 |
|---|---|
| `tx1` | 正文字 |
| `bg1` | 页面底色 |
| `tx2` | 次要的字：副标题、出处、页脚 |
| `bg2` | 次要的底色：卡片、表格的浅底 |
| `accent1` | 第一强调色。图表的数据没写颜色时，第一组用它 |
| `accent2` | 第二强调色。图表第二组数据默认用它 |
| `accent3` | 第三强调色 |
| `accent4` | 第四强调色 |
| `accent5` | 第五强调色 |
| `accent6` | 第六强调色 |
| `hlink` | 链接 |
| `folHlink` | 点过的链接 |

- 填充、描边、字色、表格、图表的颜色都能写名字。
- 半透明：名字前加两位十六进制的不透明度。`#80accent1` 约一半，`#40tx2` 约四分之一。
- 写色值 `#RRGGBB` 的时候：这个颜色不该跟着主题变，比如别家的品牌色。图片里的颜色（logo、SVG）本来就是固定的。

## 字

字号、粗细、颜色写成样式名。样式在 `deck.forge` 的 `styles` 里定一次：

```json
"styles": {
  "title": "24pt, bold, #tx1",
  "small": "9pt, #tx2"
}
```

块里写 `"st": "@title"`。后面还能接别的写法，写在后面的盖前面的：`"@title, #bg1"` 是白字的标题。

- `st` 能写的：字号 `14pt`；`bold`、`italic`、`underline`、`strike`；颜色；字体 `lt:Arial`（西文）、`ea:Noto Sans SC`（中文）。
- 样式里不能再写 `@样式名`。
- `deck.forge` 的 `st` 是全稿的默认字。
- `theme.fonts` 定主题字体：`major` 用于标题，`minor` 用于正文，每个分 `latin` 和 `ea`。
- 写了 `ea`，网页和 PPTX 的中文都用它。选客户电脑上也有的字体：没有的话，PowerPoint 会自己换一个。

### 一块里的字

`tbox` 的值、形状键的值、表格的一格，都能写成下面三种：

| 写法 | 例子 | 效果 |
|---|---|---|
| 一串字 | `"第一段\n第二段"` | `\n` 分段 |
| 带 `runs` 的一段 | `{"runs": [{"text": "四家", "st": "@label"}, {"text": "在上海"}]}` | 一段字里分几种写法。`runs` 里的 `\n` 是段里换行，不分段 |
| 段的列表 | `[{"text": "第一条", "list": "ol"}, {"text": "第二条", "list": "ol"}]` | 一项一段，每段能有自己的写法。一项的 `text` 里写 `\n`，分成写法一样的几段。一项也能写成带 `runs` 的 `{…}` |

`runs` 里每一项能写：

| 键 | 写法 | 效果 |
|---|---|---|
| `text` | 字 | 这一小段的字 |
| `st` | 字的写法，能用 `@样式名` | 只管这一小段 |
| `href` | 网址，如 `"https://example.com"`、`"mailto:a@example.com"` | 点了打开链接。字色照 `st` 来，要链接色就写 `#hlink` |
| `field` | `"page"` | 页码，见下面「页码」 |
| `baseline` | 数，字号的百分之几；上标写 `30`，下标写 `-25` | 字往上（负数往下）挪这么多，字缩到三分之二大。和 PowerPoint 的上标、下标一样，如 `{"text": "2", "baseline": 30}` |

### 段落

下面这些写在块上，管这块的每一段。写在段的列表里的一项上，只管这一段，盖过块上的。

| 键 | 写法 | 效果 |
|---|---|---|
| `alignment` | `"left"`、`"center"`、`"right"`、`"justify"`、`"distributed"` | 左右怎么对齐：靠左、居中、靠右、两端对齐、分散对齐。不写是 `left` |
| `line_spacing` | 数，如 `1.3`；或 `"20pt"` | 行距。数是单倍行距的几倍。`"20pt"` 是固定 20pt |
| `space_before` | 数，pt | 段前空多少。不写是 0 |
| `space_after` | 数，pt | 段后空多少。不写是 0 |
| `st` | 字的写法 | 写在段的列表里的一项上，只管这一段的字 |
| `list` | 见下表 | 段前加项目符号或编号。写在段的列表里的一项上，写在块上不管用 |

`list` 的值：

| 值 | 效果 |
|---|---|
| `"ul"` | 圆点 `•` |
| `"ul, –"` | 用逗号后面的字当符号，这里是 `–` |
| `"ol"` | 编号 1. 2. 3. |
| `"ol, a"`、`"ol, A"`、`"ol, i"`、`"ol, I"` | 编号 a. b. c.、A. B. C.、i. ii. iii.、I. II. III. |
| `"ol, 1@{})"`、`"ol, 1@({})"` | 编号 1) 2) 3)、(1) (2) (3)。`{}` 是编号的位置。`a`、`A`、`i`、`I` 也能这样写 |
| `"ul1"`、`"ol1"` | 第二层，多缩进一级。`"ul2"` 是第三层，依此类推 |

- 一块里连着几段都写 `"ol"`，编号接着往下数。
- 符号或编号占 18pt 宽，字从它后面开始。要别的宽，在同一项里写 `"list_indent": 24`。

### 框

下面这些写在块上。表格的写法见 `forge-tables.md`。

| 键 | 写法 | 效果 |
|---|---|---|
| `v_alignment` | `"top"`、`"center"`、`"bottom"` | 字在框里上下怎么对齐。不写是 `top` |
| `margin` | `[左, 右, 上, 下]`，pt | 字离框边多远。不写和 PowerPoint 一样：左右 7.2pt，上下 3.6pt。要字贴着框边写 `[0, 0, 0, 0]` |

## 页码

页码写成字段，不写数字：

```json
{"id": "page", "tbox": {"runs": [{"field": "page"}]}, "bbox": [844, 506, 60, 16], "st": "@small"}
```

转成 PPTX 后是 PowerPoint 的页码。调了顺序、加了页，它自己变。页码通常放在母版里。

## 两种语言

- `deck.forge` 的 `langs` 列出语言，第一种是默认语言，如 `["zh", "en"]`。
- 同一个东西在两种语言里用同一个 `id`。只在一种语言里有的块，用另一种语言里没用过的 `id`。
- 两种语言的位置各写各的。

## 讲稿

- 每种语言一个 `notes` 列表，一条一个 `{"text": "…"}`。
- 只给自己人的一条加 `"for": ["internal"]`。这里写的人群名要有版本的 `notes` 用到，不然哪个版本都带不上这一条。
- 讲稿进 PPT 每页的备注。

默认三版里，页面上的块和讲稿这样带：

| 版本 | 页面上的块 | 讲稿 |
|---|---|---|
| 对外 `external` | 不写 `for` 的块，和 `for` 里有 `external` 的块 | 不带 |
| 对内 `internal` | 不写 `for` 的块，和 `for` 里有 `internal` 的块 | 不写 `for` 的讲稿，和 `for` 里有 `internal` 的讲稿 |
| 讲者 `presenter` | 和对外版一样 | 和对内版一样 |

讲者版的页面和对外版一样，只多了讲稿。规则见下面「deck.json」的 `versions`。

## 母版和版式

和 PowerPoint 一样分三层：母版在最下，版式在中间，页面在最上。

```json
"master": {"bg_color": "#FFFFFF", "zh": […], "en": […]},
"layouts": {
  "内页": {"bg_color": "#F7F7F7", "zh": […], "en": […]},
  "图底": {"bg_image": "assets/master/底图.png", "zh": […], "en": […]},
  "封面": {"master": false, "zh": […], "en": […]}
}
```

- 母版写在 `deck.forge` 的 `master` 里，按语言各一个块列表。每页都有。没有母版的语言写 `"en": []`。
- 版式写在 `layouts` 里，名字随便起，按语言各一个块列表。页面写 `"layout": "内页"` 选它。网页上点缩略图的「⋯」，选「换版式」也能换，存进页面的 `layout`。
- 版式写 `"master": false`：用这个版式的页不画母版的块。
- 底图：母版和版式可以写 `"bg_image"`，值是图片文件的路径，铺满整页。它和 `bg_color` 一样是「底」，不是块：画在所有块下面，点不中，PPTX 里是真的背景。
- 底色和底图一起看：页面写了 `bg_color` 用页面的，再看版式，再看母版，取最先写了 `bg_color` 或 `bg_image` 的那一层；都没写用主题的 `bg1`。一层里两个都写，图在色上面。页面写 `"master": false`，底还在。
- 两种语言用同一个 `id`。母版、版式的 `id` 不要和页面里的重名。同一种语言里，母版和各版式之间也不能重名，重名了拼装时报错。
- 页码、页脚放在母版或版式里。封面不要页码，就把页码放在「内页」版式里。
- 在页面上点不中母版和版式的块。要改，在网页上按 M 进母版视图改，或者直接改 `deck.forge`。
- 网页上能给版式改名：母版视图里双击左栏版式下面的名字，或者点它的「⋯」选「重命名版式」。`layouts` 里换成新名字，顺序不变，用它的页面的 `layout` 一起换。母版就叫「母版」，不能改名。
- 网页上能新建、复制、删除版式：母版视图里点左栏版式的「⋯」，或者右键；新建版式也能点上面的「添加版式」。
  - 新建的是空版式：显示母版，没有块，排在选中的版式后面；选中的是母版就排在最后。
  - 复制的排在原版式后面，叫「原名 副本」。底色、底图、要不要显示母版、块都一样，块的 `id` 换成新的（`hero` 变成 `hero_2`），两种语言里还是同一个。
  - 有页面在用的版式删不掉，网页上说第几页在用，先给这些页换版式。
- `layouts` 里写的顺序就是网页左栏和 PPTX 里的顺序。
- 转成 PPTX 后是真的 PowerPoint 母版和版式。客户在母版视图里改一次，用到它的页都变。

## 客户的 PPT 模板

```sh
bun skeleton/cli.js import-template assets/tpl/模板.pptx
```

- 跑一次，模板母版上看得见的东西搬进 `master`，全部版式照模板的顺序搬进 `layouts`，名字不变。模板的占位符不搬：只有占位符的版式写成没有块的一项，如 `"Title Slide": {"from": "Title Slide", "zh": [], "en": []}`，网页上只看得见母版。
- 模板里几个版式同名（两个母版各带一套默认版式时常见）：照样都导入，第一个用原名，后面的加序号，如「Title Slide 2」。清单里说它原来叫什么、现在叫什么。
- 导入时每个版式写 `"from"`，记着它是模板里的哪个版式：写字符串就是模板里的版式名（同名里的第一个）；同名里的第 n 个（n 从 2 起）写 `{"name": "Title Slide", "nth": 2}`。转 PPTX 时按 `from` 找模板里的版式，所以版式在 `deck.forge` 里改了名也还画在原来那个版式上，PPTX 里用 `deck.forge` 的名字。没写 `from` 的版式（以前导入的、没用模板的）按版式自己的名字找。`from` 是导入时记下的，别手改。在网页上给没写 `from` 的版式改名、复制时，导入过模板的稿子会写上 `"from": "原来的名字"`；几个版式写同一个 `from`，PPTX 里各是一个版式，原件和占位符都在；`from` 对不上模板里任何版式的，转 PPTX 时照没有模板版式新建一个。导入过模板的稿子里，在网页上新建的版式写 `"from": null`，意思是自己建的、不认模板里的版式，改名、复制都带着它。
- 图片存进 `assets/master/`。模板用图片做底的，写成那一层的 `bg_image`。画布大小、主题色、主题字体一起抄进 `deck.forge`。
- 搬来的块带 `"from"`，值是模板里那个形状的编号。自己加的块不带。
- 搬不了的形状（表格、图表、SmartArt、浏览器画不了的图片）成为原件：`{"keep": 7, "name": "图表 3", "bbox": […]}`。PPTX 里原样保留，网页上画一个带名字的虚线框。原件只能删，不能挪、不能改。只能放在母版和版式里。
- 导入后打印清单：搬了什么，哪些成了原件，模板的页码占位符在哪。页码要自己加一块。
- 模板母版和版式上的动画，转 PPTX 时跟着原来那个形状走。跟不上的去掉：形状在组里、搬过来成了好几块、藏起来的，导入清单里点名；之后在 `deck.forge` 里删了那块，它的动画也跟着没了。
- `deck.json` 的 `pptx.layout`、`pptx.layouts` 搬到各页的 `layout`，再从 `deck.json` 拿掉。
- 稿子里已经有页面、画布又和模板不一样时，导入停下，不自动缩放。
- 之后网页不看模板文件。转 PPTX 时拿它当外壳：占位符留着，母版和版式照 `deck.forge` 重画。PPTX 里只有 `deck.forge` 的 `layouts` 里写着的版式，删掉的不出现。只有占位符的版式没改过的话，PPTX 里除了名字和模板一字不差。有页面没选版式，或者一个版式都没写时，用模板自带的空白版式；那个版式上有东西就另加一个空白的，排在最后。
- 客户发了新模板：再跑一次。先列出会换掉什么，加 `--replace` 才换。带 `from` 的块换新，自己加的块留下。版式按 `from` 对上次导入的那个（没写 `from` 的按名字对），改过名的版式留着你起的名字，不当成新版式；复制出来的一起换新。`deck.forge` 里缺的版式（以前导入时没搬的、在网页上删掉的）照模板的顺序加进来，跑之前的清单里写着「新加」。自己建的版式不动。
- 模板文件改了没重新导入，稿子不变，`build` 和 `check` 提醒。
- `deck.json` 写了模板但没导入过，`build`、`serve`、`pptx`、`pdf`、`check` 停下，提示跑 `import-template`。

## 转场和逐项出现

网页放映时和 PPTX 在 PowerPoint 里放映时一样动。

转场写在 `deck.forge` 顶层，全稿都用；一页里另写一个，只换这一页：

```json
{"schema": "deck.v1", "transition": "fade", "…": "…"}
```

```json
{"transition": "push", "zh": {"blocks": []}, "en": {"blocks": []}}
```

- 可以写 `"fade"`（淡入）、`"push"`（新的一页从右边推进来）、`"morph"`（平滑切换，见下面）。一页写 `"none"` 是这一页不转场。都不写就没有转场。
- 转场在往后翻到这一页时放。往回翻不放，只有平滑切换往回翻时滑回去。

**平滑切换**：`"morph"` 写在后面那一页上。这一页和上一页里 `id` 相同的块，从上一页的位置、大小、颜色、字号滑到这一页的。转成 PPTX 是 PowerPoint 的「平滑」，不认它的老版本 PowerPoint 放成淡入。

```json
{"zh": {"blocks": [{"id": "card", "rect": "", "bbox": [56, 140, 272, 300], "fill": "#bg2"}]}}
```

```json
{"transition": "morph", "zh": {"blocks": [{"id": "card", "rect": "", "bbox": [56, 288, 848, 132], "fill": "#accent1"}]}}
```

- 最省事的写法：复制上一页的文件，`id` 都不改，只改要动的块的 `bbox`、颜色、字号，再在新的一页写 `"transition": "morph"`。
- 哪些块滑，只看 `id`。两页里不是同一样东西的块，不要用同一个 `id`；要它滑过来，两页的 `id` 要一字不差。
- 只在一页里有的块淡入淡出。
- 两页里同一个 `id` 要是同一类：形状和文字框算一类，图片、线、表格各算一类。网页块和图片算一类。不同类的淡入淡出。图表不滑，两页一样就不动，不一样就淡入淡出。
- 字变了的块，旧字淡出、新字淡入，两份一起挪。
- `group` 里的块按各自的 `id` 滑。写了 `"local_coord": true` 的组整组一起滑。
- 这一页写了 `step` 的块不滑：上一页的那份淡出，按到它那一下才出来。要它滑过来就不写 `step`。
- 母版和版式里的块不滑：两页一样的一直在，不一样的淡入淡出。
- 按语言各配各的：中文页和中文页的 `id` 配，英文页和英文页配。
- 系统设了「减少动效」的电脑上，网页直接换页。
- 转出的 PPTX 里，这两页的形状名字开头带 `!!`（如 `!!card`）。PowerPoint 靠它认出是同一个东西，不要改掉。

逐项出现写在块上：

```json
{"id": "c1", "rect": "", "bbox": [56, 140, 272, 300], "fill": "#bg2", "step": 1}
{"id": "c2", "tbox": "…", "bbox": [344, 140, 272, 300], "step": 2, "enter": "fly-left"}
{"id": "list", "tbox": [{"text": "第一条"}, {"text": "第二条"}], "bbox": [56, 460, 800, 60], "step": 3, "build": "paragraph"}
```

- `step`：放映时第几下出来，写正整数。同一页里数字一样的一起出来。不写 `step` 的块一开始就在。
- `enter`：怎么出来。不写是 `"fade"`。

  | 写法 | 效果 |
  |---|---|
  | `"appear"` | 直接出现 |
  | `"fade"` | 淡入 |
  | `"fly"` | 从下面飞进来 |
  | `"fly-left"`、`"fly-right"`、`"fly-top"`、`"fly-bottom"` | 从左边、右边、上面、下面飞进来 |
  | `"wipe"` | 从下往上擦出来 |
  | `"wipe-left"`、`"wipe-right"`、`"wipe-top"`、`"wipe-bottom"` | 从左边、右边、上面、下面擦出来 |
  | `"zoom"` | 从中心放大出来 |

- `"build": "paragraph"`：只写在有字的块上。这块从它的 `step` 开始一段占一下：第一段在第 `step` 下，第二段在第 `step + 1` 下，空段不占。和后面几下数字一样的块跟着那一段一起出来。形状有底色时，底色和第一段一起出来。
- 这三个键不分语言：写在一种语言的块上就行，另一种语言里同一个 `id` 的块一起动。两种语言都写时要写成一样。
- 写在块的最外层。`group` 里的块不能单独出来，写在 `group` 上，整组一起出来。母版和版式里的块不做逐项出现。
- 一页里所有步出完，再按一下才翻页。往回翻到的页是出完的样子。总览、讲者视图的下一页、PDF、打印都是出完的样子。编辑视图里不动，所有块都在。

## deck.json

```json
{
  "title": {"zh": "云杉咖啡 2027 年开店计划", "en": "Spruce Coffee 2027 Store Plan"},
  "output": "store-plan",
  "versions": {
    "external": {"name": {"zh": "对外", "en": "External"}, "audience": "external", "notes": false},
    "internal": {"name": {"zh": "对内", "en": "Internal"}, "audience": "internal", "notes": "internal"},
    "presenter": {"name": {"zh": "讲者", "en": "Presenter"}, "audience": "external", "notes": "internal"}
  },
  "pptx": {"template": "assets/tpl/模板.pptx"}
}
```

每个键都能不写。

| 键 | 写法 | 效果 |
|---|---|---|
| `title` | 一串字，或按语言写 `{"zh": "…", "en": "…"}` | 稿子的标题，写进 PPTX 的文件属性。不写用稿子目录的名字 |
| `output` | 文件名的开头，如 `"store-plan"`。后面带不带 `.html` 都行 | 转出来的文件叫什么。不写用稿子目录的名字 |
| `versions` | 见下面 | 有哪几个版本，每版给谁看 |
| `pptx.template` | 客户模板的路径，从稿子目录算。`import-template` 会写上 | 转 PPTX 时拿它当外壳。见上面「客户的 PPT 模板」 |

转出来的 PPTX 叫 `开头-语言-版本.pptx`。默认语言不加 `-语言`，对外版不加 `-版本`。上面的例子转出：

- `store-plan.pptx`：中文对外版
- `store-plan-en.pptx`：英文对外版
- `store-plan-presenter.pptx`：中文讲者版
- `store-plan-en-presenter.pptx`：英文讲者版

`versions` 每一项的键是版本名，值是：

| 键 | 写法 | 效果 |
|---|---|---|
| `name` | 一串字，或 `{"zh": "…", "en": "…"}` | 版本叫什么，转完时打印出来。不写用版本名 |
| `audience` | 一个人群名，如 `"external"` | 一定要写。块和整页写了 `for` 的，`for` 里有这个名字才出现。不写 `for` 的都出现 |
| `notes` | `false`，或一个人群名，如 `"internal"` | `false` 不带讲稿。写人群名时，带不写 `for` 的讲稿，和 `for` 里有这个名字的讲稿。不写是 `false` |

- 版本名和人群名只用字母、数字、`_`、`-`。版本名会进文件名。
- 不写 `versions`，就是例子里的三版。写了 `versions`，只有写出来的这几版，不和默认的三版合并。
- `pptx` 命令不加 `--version` 时转 `external`，加 `--presenter` 时转 `presenter`。自己写 `versions` 时留着这两个名字，不然要用 `--version` 指定版本。

## 稿子目录里不放生成脚本

不写脚本来生成 forge 文件。直接改 forge 文件。脚本一跑会重新生成整页，冲掉 `id`，也冲掉在页面上改过的东西。

## 检查

```sh
bun skeleton/cli.js check
bun skeleton/cli.js pptx
```

- `check` 在浏览器里量每一块：字超出自己的框，报出第几页、块 id、超出多少。框是固定的，字多了不会把下面的东西推开。
- `check` 也报写错的 `transition`、`step`、`enter`、`build`，说出哪一页哪一块、可以写什么。
- `pptx` 每种语言出一个 PPTX，放在稿子目录里。顺手补上缺的 `id`。
- 打印了「注意」就是有问题，照着改。没有「注意」才算干净。
- `--lang zh` 只出一种语言，`--presenter` 出带讲稿的讲者版，`--version internal` 出别的版本。
- 打开 `index.html` 和 PPTX 看每一页。
