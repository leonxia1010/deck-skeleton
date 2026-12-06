# 换图

用户把一张图换成另一个图片文件。新图存进 `assets/`，源文件里只换这张图的 `src`。

## Sub-features

- `image-drop` 把图片文件拖到图上，图当场换掉，算一处没保存。
- `image-undo` 保存前 `⌘Z` 换回原图。
- `image-save` 保存后新文件出现在 `assets/`，源文件那一行的 `src` 指向它，提示去补来源。
- `image-pick` 双击图片或点「换一张图」，弹出系统的选文件窗口。

## How to get to it (user POV)

- 把图片文件从访达拖到页面上的图上。
- 双击图片。
- 点一下图片选中它，右栏「格式」里点「换一张图」，或「插入」页签里点「换图」。

## Driving it with ego-browser

Preconditions:

- `doctor.sh <名字>` 退出码 0。
- 示范稿第 1 页有一张图 `img.mark`，源文件里是 `src="assets/mark.svg"`。

- **点一下选中图。** `await open(1); const a = await point("img.mark"); await click(a);` 之后 `picked()` 是 `选中 1 样[img]`。按 `Escape` 退出。
- **把文件放到图上。** 然后在页面里造一个文件并在图上派发 `drop`：

  ```js
  await ev(a => {
    const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), c => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "new-picture.png", { type: "image/png" }));
    document.elementFromPoint(a[0], a[1]).dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientX: a[0], clientY: a[1], dataTransfer: dt }));
  }, a);
  await wait(800);
  ```

  之后 `img.mark` 的 `src` 从 `data:image/svg+xml…` 变成 `data:image/png…`，`picked()` 是 `选中 1 样[img]`，`saveState()` 是 `有 1 处没保存`。
- **撤销、重做。** `await key("Meta+z");` `src` 回到 `data:image/svg+xml…`，`saveState()` 是 `已保存`。`await key("Meta+Shift+z");` 又换过去。
- **保存。** `await save();` 之后 `toast()` 里有「新图存成了 assets/new-picture.png，记得在 assets/来源.md 补上它的来源」。命令行里 `ls $R/deck/assets` 多了 `new-picture.png`，`git -C $R/deck diff -- pages/01-cover.html` 只有 `src="assets/mark.svg"` 变成 `src="assets/new-picture.png"` 这一行。
- **保存后撤不了。** `await key("Meta+z");` 之后 `toast()` 是「再往前的换图和加删已经保存了，到「改动历史」里撤（⌘F）」。
- **Proof.** 脚本输出存成 `replace-image.log`，`git diff` 和 `ls assets` 的结果存进证据。最后 `errors()` 是 `[]`。2026-12-06 在新建的示范稿上走了一遍，都对得上。

## Gotchas

- 服务器按图片类型（不是文件名后缀）收图、定后缀。`.jfif` 存成 `.jpg`，`.JPEG` 保留原后缀。v0.14.1 之前按后缀收，`.jfif` 页面上换了、保存时被拒。2026-12-06 在 v0.14.1 上把 `photo.jfif`（类型 image/jpeg）拖到封面图上保存，提示「新图存成了 assets/photo.jpg」，`git diff` 只有那一行 `src`。
- 2026-12-06 在 v0.14.1 上照上面的步骤走过：拖文件换图、撤销、重做、保存、保存后 `⌘Z` 的提示都对，`git diff` 只有中文封面那一行 `src`，改动记录「换图」带「待同步：en」。

- `image-pick` 这个入口脚本走不通：双击后弹的是系统的选文件窗口，`page.waitForFileChooser` 等不到它（2026-12-06 试过，10 秒超时），还会在用户的浏览器里留下一个打开的窗口。不要再试。这个入口只能报「没验」，不能拿 `image-drop` 的结果顶替。
- `image-drop` 用的是脚本造的 `drop` 事件，不是真从访达拖进来。它走的是页面上同一段接文件的代码，但系统那一段没走。
- 页面上显示的 `src` 是内嵌的图片数据（`data:` 开头），源文件里是 `assets/` 路径。比对源文件要看 `git diff`，不要看页面上的 `src`。
- 只认 png、jpg、gif、webp、svg。别的类型状态栏会说一句，图不变。
- 母版里的图在页面上换不了。
