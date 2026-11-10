---
name: deck-skeleton
description: HTML 演示稿（网页当 PPT 放）的骨架：一条命令新建稿子，一页一个文件拼成断网可放的单文件，自带翻页、触屏、全屏、中英切换、总览、出血线、标题三种对齐、按数字画图表，以及一套以后能转 PPT 的页面写法约定。新建 HTML 演示稿、html ppt、网页幻灯片、提案页、比稿稿子，或在用本骨架建的稿子（目录里有 skeleton/VERSION）里写页面、拼装、升级骨架时使用。不管故事线、文案和视觉风格。
---

# deck-skeleton

管三件事：新建稿子、把页面拼成成品、规定页面怎么写。放映功能都在骨架里，新稿子不用再写。

## 命令

```sh
# 新建稿子（目录必须不存在或是空的）。双语稿加 --langs zh-Hans,en
python3 -I ${CLAUDE_SKILL_DIR}/scripts/new_deck.py <稿子目录> --title "标题"

# 拼工作版 index.html（在稿子目录里跑；带出血线，按 G 显示）
python3 -I skeleton/build.py

# 拼交付版（不带只给做稿人用的东西），文件名取 deck.json 的 output，没填就用目录名
python3 -I skeleton/build.py --final

# 把稿子的骨架换成本技能当前的版本（只换 skeleton/）
python3 -I ${CLAUDE_SKILL_DIR}/scripts/new_deck.py --upgrade <稿子目录>
```

## 写页面之前

先读 `references/page-conventions.md`。它规定一页的结构、出血线、标题对齐、文字和表格的写法、图表怎么只写一份数字、编组标记。照着写，以后转 PPT 不用返工。

## 做稿子的规矩

- 页面写在 `pages/`，版式和配色写在 `theme.css`，图片和字体放 `assets/`，设置在 `deck.json`。
- 新稿子自带六页示范页。看懂写法后，写自己的页面前把示范页、`theme.css` 里的示范样式、`assets/mark.svg` 都删掉，并改掉 `deck.json` 的 `favicon`。
- `deck.json` 的 `output` 是交付版的文件名，带 `.html`；留空就用目录名。`index.html` 和交付版都提交进稿子的 git。
- `skeleton/` 不手改。骨架有问题，告诉用户去骨架的开发仓库改。
- 每改一轮就拼一次，拼完打开到改的那一页给用户看：`index.html#页号`。其他语言是 `#页号/en`。
- 拼装输出里的「注意」和报错要处理完再交。
- 稿子目录是独立的 git 仓库。试大改动之前先提交，不行就还原。
- 放映快捷键在页面上按 `?` 看。

## 这一版没有的

批注和审稿、新旧版对比、PDF、转 PPT 都还没做。用户要这些时如实说，不要临时往稿子里手写一套。
