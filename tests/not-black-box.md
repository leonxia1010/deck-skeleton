# 没改成黑盒的 Python 测试

改写时一个 Python 测试从外面看不到它测的东西，就记在这里，不写黑盒测试。每条写：

| Python 测试 | 为什么从外面看不到 | 由什么兜着 |
|---|---|---|
| `test_topptx.py` `SampleTest.test_positions_within_half_point` | 拿报价稿转出来和对照 PPTX 比。真稿子和对照只在本机 `samples.local.json` 里，黑盒测试不用真稿子当素材 | 金样对比：报价稿的拷贝在输入里，新旧 `.forge` 和 PPTX 按内容比 |
| `test_topptx.py` `SampleTest.test_layouts_and_guides` | 同上 | 同上 |
| `test_topptx.py` `SampleTest.test_same_text` | 同上 | 同上 |
| `test_topptx.py` `SampleTest.test_run_styles` | 同上 | 同上 |
| `test_topptx.py` `SampleTest.test_bullet_text_starts_at_12_9pt` | 同上 | 同上 |
| `test_topptx.py` `SampleTest.test_images_are_original_files_with_same_crop` | 同上 | 同上 |
| `test_topptx.py` `SampleTest.test_validate` | 同上 | 同上 |
| `test_topptx.py` `Round1Test.test_shapes_lines_and_arrow_heads_same` | 拿研讨稿转讲者版，和对照 PPTX 比。真稿子和对照只在本机 `samples.local.json` 里，黑盒测试不用真稿子当素材 | 金样对比：研讨稿的拷贝在输入里，新旧 `.forge` 和 PPTX 按内容比 |
| `test_topptx.py` `Round1Test.test_presets_and_arrows_present` | 同上 | 同上 |
| `test_topptx.py` `Round1Test.test_multi_paragraph_shapes_are_one_shape` | 同上 | 同上 |
| `test_topptx.py` `Round1Test.test_notes` | 同上 | 同上 |
| `test_topptx.py` `Round1Test.test_no_text_under_shapes` | 同上 | 同上 |
| `test_topptx.py` `Round1Test.test_validate` | 同上 | 同上 |

「由什么兜着」只写两种：金样对比（`scripts/golden.ts`，第 4 块）或解析器比对（`scripts/compare-parser.ts`、`tests/parser.test.ts`）。

## 已经改完的文件

| 文件 | Python 测试 | 改成黑盒 | 记在这里 |
|---|---|---|---|
| `test_archive.py` | 14 | 14 | 0 |
| `test_versions.py` | 29 | 29 | 0 |
| `test_layout.py` | 18 | 18 | 0 |
| `test_check.py` | 7 | 7 | 0 |
| `test_edit.py` | 59 | 59 | 0 |
| `test_pages.py` | 34 | 34 | 0 |
| `test_arrange.py` | 29 | 29 | 0 |
| `test_topptx.py` | 39 | 26 | 13 |
