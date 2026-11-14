# 页面写法约定

写每一页网页时，同一种东西只用一种固定写法。作用和 PPT 的占位符一样：放映脚本、拼装脚本、转 PPT 的脚本都靠这些写法认出每样东西是什么。照着写的页面，以后转 PPT 不用返工。

每条都是默认做法，后面写了什么时候可以破。示范见新建稿子自带的 `pages/` 六页。

## 一页的骨头

```html
<section class="slide" lang="zh-Hans">
  <h2 class="ttl">标题是一句结论</h2>
  <div class="body">……内容……</div>
  <p class="foot">出处和口径</p>
</section>
```

- **一页一个文件**，放在 `pages/`。文件名开头的数字只管顺序，后面那段是页面名字：`03-keydom.html` 的名字是 `keydom`。调顺序只改数字，名字不动。审稿意见以后按页面名字存，名字一改意见就对不上了。
- **每种语言一个 `<section>`**，写上 `lang`。`deck.json` 的 `langs` 列了几种，每页就要有几个，顺序随意。没列的语言不进成品，所以英文可以先不写，等要出双语了再把 `en` 加进 `langs`。
- **`<section>` 上不写 `id`**，拼装时自动加。页面里面不要再套 `<section>` 标签。
- **隐藏一页**：文件第一行写 `<!-- hidden -->`。
- **三个带位**：`.ttl` 是标题，`.body` 是内容区，`.foot` 是页脚。位置由骨架按出血线定好，页面里不用再写它们的坐标。
  - 可以破：封面、章节页、大字页不用 `.body`，自由排。

## 骨架已经定好的东西

写 `theme.css` 之前要知道这些，不然样式会互相盖掉。

- **选择器**：骨架的带位写的是 `.slide .ttl`、`.slide .body`、`.slide .foot`、`.slide .pgno`。`theme.css` 排在骨架样式后面，要改这几样，选择器写成同样的两段（`.slide .ttl{…}`），只写 `.ttl{…}` 盖不过骨架。
- **能用变量改的先用变量**：`--bleed-x`、`--title-top`、`--title-bottom`、`--title2-bottom`、`--body-top`、`--body-bottom`、`--foot-top`、`--foot-bottom`、`--title-size`、`--title-lh`、`--title-align`、`--letterbox`（窗口不是 16:9 时画布外面那圈的颜色，默认黑）。在 `theme.css` 的 `:root` 里覆盖，出血线的显示会跟着变。
- **`.slide` 的默认值**：宽高 1920×1080，白底，字号 28px，行高 1.5，系统黑体。页面里所有元素是 `box-sizing:border-box`（宽高含内边距和边框）。字体、字色、底色在 `theme.css` 里用 `.slide{…}` 改。
- **当前显示的那一页**带 class `on`（`.slide.on`）。进场动画挂在它上面。
- **骨架占用的 id**：`stage`、`ov`（总览）、`bar`（工具条）、`kbp`（快捷键说明）、`toast`、`guides`，以及 `rv` 开头的（审稿栏）、`m-` 开头的（母版视图）。`data-m`、`data-master`、`data-chart`、`data-ppt` 这几个属性有固定含义。页面里不要用这些 id，`theme.css` 也不要改它们的样式。工具条在底边正中。

## 出血线

画布 1920×1080。背景可以铺满整页，文字和图不越线。

| 线 | 默认值 |
|---|---|
| 左右 | x=75 和 x=1845 |
| 标题带 | y=68 起，一行到 130，两行到 204 |
| 内容区 | y=294 到 995，995 不可越 |
| 页脚带 | y=1005 到 1041 |

- 工作版里按 G（或工具条上的「出血线」）显示出血线。
- **出血线可以直接拖**：用 `skeleton/serve.py` 打开，显示出血线后拖任意一条，页面跟着变。位置写进 `deck.json` 的 `grid` 并自动重拼。双击一条线恢复原值。左右两条用同一个数，拖一条另一条跟着动。
- 也可以在 `theme.css` 的 `:root` 里覆盖同名变量（变量名见 `skeleton/deck.css` 开头）。两处都写了，以 `deck.json` 的 `grid` 为准。
- 可以破：自由排的页不受标题带和内容区约束，但文字和图仍不越左右两条线。主体图示可以上探到 y=225，前提是标题只有一行。

## 标题

- 用 `<h2 class="ttl">`，封面用 `<h1>`。一句结论，不超过两行。
- **对齐有三种**：左对齐、居中、右对齐。整稿的默认写在 `theme.css` 的 `--title-align`（`left`、`center`、`right`）。单页要换，在那页的 `<section>` 上写 `data-title="center"`。

## 文字

转 PPT 时，一个块级元素变成一个文本框。

- **一段字放一个独立的块**（`p`、`h3`、`li`、`td`），里面只放行内标签（`b`、`span`、`a`、`br`）。同一个块里不要既有散字又有子块。
- **换行**：默认让它自然折行，转出来的文本框开着自动换行。要固定断行写 `<br>`。整段不许折行写 `white-space:nowrap`。
- **行高写数值**（如 `line-height:1.5`），不用 `normal`。
- **不用伪元素写字**（`::before` 的 `content`）。伪元素里的字转不成文本框。
- **带字的容器不加旋转、缩放、模糊**，否则整块会变成图片。只做平移的不算（如 `translateX(-50%)` 居中）。
  - 可以破：就是要一张不可编辑的效果图时，在容器上标 `data-ppt="raster"`，见下。
- **链接**用 `<a href="https://…">` 包住文字，地址写全。

## 表格、列表、图表

- **表格用 `<table>`**。格子里只放文字和行内标签，不合并单元格（不用 `colspan`、`rowspan`）。
- **列表用 `<ul>`、`<ol>` 和 `<li>`**，项目符号用浏览器自带的。不用图片或符号字符冒充项目符号。
- **图表只写一份数字**：写一个空容器，`data-chart` 里放图表的类型和数字（用单引号包住 JSON）。图由骨架在拼装时画出来，撑满容器；以后转 PPT 也按这份数字出原生图表。容器的位置和大小在 `theme.css` 里定。

  ```html
  <div class="chart" data-chart='{"type":"column","categories":["甲","乙"],"series":[{"name":"销量","values":[10,20]}]}'></div>
  ```

  - `type`：`column` 竖柱、`bar` 横条、`line` 折线、`pie` 饼、`doughnut` 环。竖柱、横条、折线可以有多组 `series`，会带图例；饼和环只能一组。
  - 多组数默认并排。要叠成一根（看占比、看构成）加 `"stacked":true`，只用于竖柱和横条。
  - 竖柱、横条、折线可以有负数（如同比 -5），零线自动移到相应位置。饼、环、堆叠的图不能有负数。
  - 可选：`prefix`、`suffix` 是数字前后的单位（`"suffix":"%"`）；`highlight` 列出要强调的类别名，其余变灰；`"labels":false` 不标数字。
  - 颜色和字号在 `theme.css` 的 `:root` 里改：`--chart-1` 到 `--chart-6` 是系列色，`--chart-mute` 是变灰的颜色，`--chart-sep` 是饼和环每块之间的分隔线（设成页面底色），`--chart-on` 是堆叠时写在柱子里面的数字的颜色，`--chart-value-room` 是横条旁边给数字留的宽度，`--chart-axis`、`--chart-label-size`、`--chart-value-size`、`--chart-gap`、`--chart-bar-max`、`--chart-name-width`。
  - 容器里不要自己写内容。
  - 现在画不了的：柱和线叠在一张图上、刻度轴和网格线、瀑布图。
  - 可以破：骨架画不出的图自己画，容器上标 `data-ppt="raster"`。它在 PPT 里是一张图，不能改数。

## 形状和编组

- **要在 PPT 里能编辑的形状**，用带底色、边框、圆角的块写，不用 svg 画。
- **只含文字的色块**（胶囊、标签）会合成一个带字的形状，不用标。
- **要成组的**，在容器上写 `data-ppt="group"`，可以嵌套。没标的不编组。
- **要整块截成一张图的**（复杂插画、带滤镜的效果），在容器上写 `data-ppt="raster"`。
- **转 PPT 时要跳过的**（只给网页看的东西），写 `data-ppt="skip"`。

## 图片和字体

- **图片放 `assets/`**，可以分子目录。页面里写相对路径 `src="assets/xxx.png"`，`theme.css` 里写 `url(assets/xxx.png)`。拼装时全部内嵌，成品是一个断网可放的文件。不直接引用网上的图。
- **字体文件放 `assets/fonts/`**，在 `deck.json` 的 `fonts` 里登记，拼装时按用到的字截取后内嵌：

  ```json
  "fonts": [{"family": "Noto Sans SC", "file": "assets/fonts/NotoSansSC.ttf", "weight": "100 900"}]
  ```

  `family` 要和样式里的 `font-family` 一致。可变字体的 `weight` 写范围，普通字体一个字重登记一条。不登记字体就用系统字体，换一台电脑字形可能不同。
- 不从网上加载字体、样式、脚本。拼装时发现了会提示。

## 母版

母版管每一页都出现的东西：logo、每页都有的一行字、装饰条。作用和 PPT 的母版一样，改一处全稿变。

- **写在稿子目录的 `master.html` 里**，和页面一样每种语言一个 `<section lang="…">`。里面每样东西带一个 `data-m="名字"`，名字只用字母、数字、横线：

  ```html
  <section lang="zh-Hans">
    <img data-m="logo" src="assets/logo.png" alt="">
    <p data-m="note">仅供内部讨论</p>
  </section>
  ```

- 拼装时这些东西放进每一页，垫在页面内容下面。某一页不要母版（封面、章节页），在那页的 `<section>` 上写 `data-master="none"`。
- **初始位置和样式写在 `theme.css`**，如 `[data-m="logo"]{left:1700px;top:1000px;width:140px}`。母版里的东西都是绝对定位，不要用 `transform` 定位。
- **用户可以自己拖**：用 `skeleton/serve.py` 打开，按 `M`（或工具条上的「母版」）进母版视图。拖元素改位置，拖右下角的圆点改大小，方向键微调，双击恢复原值。拖的时候会贴到出血线和页面中线。位置和大小写进 `deck.json` 的 `master`，以它为准。
- 图片按比例缩放。不是图片的只改框的宽高，里面的字号不跟着变。要整体缩放的组合（图标加字的 logo）做成一张图。
- 标题、内容区、页脚的位置不在母版里拖，用出血线调。
- 每页内容不同、位置相同的东西（如板块名）不放母版，写在页面里，位置在 `theme.css` 里统一定。
- 不用伪元素（`::before` 的 `content`）给每页加 logo 或文字，那样转不成 PPT 的母版。

## 页码和标签图标

- **页面上默认不印页码**，工具条上有。要印就把 `deck.json` 的 `pageNumber` 改成 `true`，拼装时加在页脚带右侧。
- **浏览器标签图标**：`deck.json` 的 `favicon` 指向 `assets/` 里的一张图。

## deck.json 里的设置

| 键 | 作用 |
|---|---|
| `title` | 稿子标题。双语时可以写成 `{"zh-Hans":"…","en":"…"}` |
| `langs` | 语言，第一种是默认语言 |
| `pageNumber` | `true` 时页脚带右侧印页码 |
| `favicon` | 浏览器标签图标，指向 `assets/` 里的图 |
| `fonts` | 要内嵌的字体，见上 |
| `output` | 交付版的文件名，带 `.html`；留空用目录名 |
| `compare` | 稿子 git 里的一个标签或提交。填了以后工作版带上那一版的页面，放映时按 Tab 对比。旧版页面用现在的 `theme.css` 显示 |
| `master` | 母版里各样东西的位置和大小，如 `{"logo":{"x":1700,"y":1000,"w":140}}`。在母版视图里拖的时候自动写入 |
| `grid` | 出血线的位置，单位是像素，如 `{"bleed-x":90,"body-top":320}`。在浏览器里拖出血线时自动写入，也可以手改。能用的键：`bleed-x`、`title-top`、`title-bottom`、`title2-bottom`、`body-top`、`body-bottom`、`foot-top`、`foot-bottom` |
| `keepCJK` | 英文页里允许留下的中文（账号名之类），一个字符串数组。不在里面的中文，拼装时会提示漏翻 |

## 样式写在哪

- 这份稿子的版式和配色写在 `theme.css`。
- `skeleton/` 整个目录不手改。要改骨架，去骨架的开发仓库改，发新版后用 `new_deck.py --upgrade` 换进来。
