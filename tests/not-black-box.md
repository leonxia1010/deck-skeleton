# 没改成黑盒的 Python 测试

改写时一个 Python 测试从外面看不到它测的东西，就记在这里，不写黑盒测试。每条写：

| Python 测试 | 为什么从外面看不到 | 由什么兜着 |
|---|---|---|

「由什么兜着」只写两种：金样对比（`scripts/golden.ts`，第 4 块）或解析器比对（`tests/parser.test.ts`，对的是 Python 当时给的结果，钉在 `tests/parser-expected.json`）。左边这些 Python 测试在第 11 块删了，要看原文去 v0.15.0 标签。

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
| `test_topptx.py` | 39 | 39 | 0 |
