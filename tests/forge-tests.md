# pptx-forge 的测试搬到了哪里

pptx-forge 的 106 个测试（`tests/test_*.py`，按函数算，参数化的算一个）都改成了黑盒：写一份 `.forge`，跑出 PPTX 的命令，读 PPTX 里的 XML。`DECK_IMPL=python` 跑 pptx-forge 的命令，`DECK_IMPL=bun` 跑 `bun src/cli.ts forge`。

| Python 文件 | 个数 | 搬成黑盒 | 没搬 |
|---|---|---|---|
| `test_template.py` | 10 | 10 | 0 |
| `test_render.py` | 37 | 37 | 0 |
| `test_macros.py` | 16 | 16 | 0 |
| `test_style.py` | 18 | 18 | 0 |
| `test_text.py` | 25 | 25 | 0 |
| 合计 | 106 | 106 | 0 |

下面「新测试」一栏写「文件：分组 > 测试名」。有几个 Python 测试里的个别断言从外面看不到，写在「备注」里；那个测试其余的断言都搬了。

## `test_template.py`

| Python 测试 | 新测试 | 备注 |
|---|---|---|
| `test_template_keeps_layouts_size_and_theme_and_drops_slides` | `forge-template.test.ts`：转 PPT 的底版 > 用底版：留下版式、页面大小和主题，去掉底版里的页 | 测试底版不用 python-pptx 做，拿 `src/pptx/templates/default.pptx`（python-pptx 自带的空白模板）改出一样的东西：800×450 磅、一页旧页、分节、一条参考线、改了名带一个形状的版式 |
| `test_template_size_wins_over_a_different_document_size` | 同上 > 文档写的宽和底版不同，用底版的 | |
| `test_missing_template_is_an_error` | 同上 > 底版不存在就报错 | 报错看退出码 1 和标准错误，另查没出文件 |
| `test_panel_layout_by_name_without_placeholders` | 同上 > 页按名字用版式，不带占位框 | |
| `test_blank_layout_is_found_by_its_chinese_name` | 同上 > 空白版式也认中文名 | |
| `test_guides_replace_the_old_ones_and_show`（两种） | 转 PPT 的参考线 > 参考线替换掉原有的并显示出来（`test.each`，两种） | |
| `test_without_guides_the_template_keeps_its_own` | 同上 > 不写参考线，底版自己的留着 | |
| `test_guides_create_the_slide_view_when_missing` | 同上 > 底版没有页面视图设置就补上 | Python 直接调内部函数 `_slide_view`；改成底版的 `viewProps.xml` 只有 `normalViewPr` 和 `gridSpacing`，出 PPTX 后看补上的结构 |
| `test_guide_with_a_bad_orient_is_an_error` | 同上 > 参考线方向写错就报错 | |
| `test_lang_tags_every_run_on_slides_and_notes`（两种） | 转 PPT 的语言标记 > 写了 lang：页上和讲稿里每段字都标上；没写 lang：每段字自己判断，只有英文的标 en-US | 参数化的两种拆成两个测试 |

## `test_render.py`

| Python 测试 | 新测试 | 备注 |
|---|---|---|
| `test_simple_deck_size_and_slide_count` | `forge-shapes.test.ts`：转 PPT 的示范稿 > 页面大小、页数和版式 | 示范稿的警告也在这里查（Python 放在共用的 fixture 里） |
| `test_simple_cover_background_and_title` | 同上 > 封面背景和标题 | |
| `test_simple_text_box_body_is_explicit` | 同上 > 文字框的设置写明 | |
| `test_simple_shapes_carry_no_theme_style` | 同上 > 形状不带主题样式 | |
| `test_simple_metric_cards` | 同上 > 三张数字卡片 | |
| `test_simple_table` | 同上 > 示范稿里的表格 | |
| `test_simple_for_macro_row_and_line` | 同上 > $for 排的一行和一条线 | |
| `test_macros_fixture` | 同上 > 宏样例 | |
| `test_template_is_widescreen_arial` | 同上 > 空白模板是宽屏、主题字体是 Arial | |
| `test_group_without_local_coord_is_flattened_and_styles_inherit` | `forge-shapes.test.ts`：转 PPT 的形状 > 没有 local_coord 的组摊平，样式往下传 | |
| `test_document_and_panel_styles_inherit` | 同上 > 整份和页的样式往下传 | |
| `test_shapes_map_to_presets` | 同上 > 形状对上预设形状 | |
| `test_stroke_dash_opacity_rotation_and_shadow` | 同上 > 边线、虚线、透明度、旋转和阴影 | |
| `test_partly_rounded_rect_uses_custom_geometry` | 同上 > 只圆几个角的矩形用自定义形状 | |
| `test_line_ends_lines_and_path` | 同上 > 线头、折线和路径 | |
| `test_broken_block_is_skipped_without_leftovers` | 同上 > 坏块跳过，不留半个形状 | |
| `test_out_of_bounds_is_reported_for_text_only` | 同上 > 越界只报带字的 | |
| `test_warnings_use_source_block_numbers` | 同上 > 警告用原稿里的块编号 | |
| `test_bbox_overrides_and_missing_bbox` | 同上 > 单独给的边盖过 bbox，没 bbox 跳过 | |
| `test_run_hyperlink_becomes_slide_relationship` | 同上 > 文字框和表格格子里的链接成了页上的外部关系 | |
| `test_without_any_margin_insets_are_left_to_powerpoint` | 同上 > 哪层都没给边距，就不写，留给 PowerPoint | |
| `test_table_spans_borders_and_cell_styles` | `forge-table-image-chart.test.ts`：转 PPT 的表格 > 合并格、边线和格子样式 | |
| `test_table_border_below_a_row_spanning_cell` | 同上 > 跨行格子下面那行的上边线 | |
| `test_table_size_lists_that_do_not_fit_are_reported` | 同上 > 对不上行列数的宽高单子报出来，改成平分 | |
| `test_empty_table_cell_keeps_its_font_size` | 同上 > 空格子留着字号 | |
| `test_images_png_webp_svg_and_clip` | 转 PPT 的图片 > PNG、WebP、SVG 和裁切 | |
| `test_missing_image_draws_placeholder_and_warns` | 同上 > 找不到的图片画占位框并警告 | |
| `test_stretched_image_is_reported` | 同上 > 拉变形的图片报出来 | |
| `test_chart_fixture` | 转 PPT 的图表 > 图表样例 | |
| `test_chart_without_data_is_skipped` | 同上 > 没有数据的图表跳过 | |
| `test_unknown_chart_type_gets_placeholder` | 同上 > 不认识的图表类型画占位框 | |
| `test_notes_hidden_and_transition` | `forge-cli.test.ts`：转 PPT 的整份文档 > 讲稿、隐藏页和切换效果 | |
| `test_gzip_input_and_multi_file_merge` | 同上 > gzip 压过的输入、多个文件合成一份 | 页数看命令输出的「(2 slides)」 |
| `test_invalid_documents_raise`（六种） | 同上 > 写坏的文档报错，不出文件（`test.each`，六种） | `ForgeError` 换成退出码 1、标准错误以 `error: ` 开头 |
| `test_older_kr_files_and_schema_version_are_still_read` | 同上 > 旧的 .kr 文件和旧版本号照样读 | |
| `test_cli_text_and_json_output` | 转 PPT 的命令行 > 平常打一行字，--json 打一段 JSON | 输出路径改用相对路径，顺带查「wrote」那行的写法和 `pptxPath` 是解析过的绝对路径 |
| `test_cli_reports_errors` | 同上 > 出错时退出码 1，平常写到标准错误，--json 写到标准输出 | |

## `test_macros.py`

都在 `forge-macros.test.ts`：转 PPT 的 $for 展开。Python 直接调 `expand_blocks` 看展开后的块；这里出 PPTX 看形状的位置、字、填充和警告。

| Python 测试 | 新测试 | 备注 |
|---|---|---|
| `test_for_row_splits_width_evenly_with_gap` | 排一行，宽度扣掉间距平分 | |
| `test_for_column_stacks_vertically` | column 往下排 | |
| `test_for_layout_defaults_to_row` | 不写排法就是一行 | |
| `test_shorter_parallel_array_cycles` | 短的并列数组轮着用 | |
| `test_template_height_overrides_bbox_height` | 模板给了高就不用 bbox 的高 | 「展开后的块里没有 `height` 键」从外面看不到，只看形状的高 |
| `test_fixed_width_with_gap_packs_from_the_start` | 定宽加间距从头挨着排 | |
| `test_fixed_width_without_gap_spreads_edge_to_edge` | 定宽不给间距就两头撑满 | |
| `test_embedded_tokens_and_literal_dollar_signs` | 嵌在字里的 $items 换掉，别的 $ 照留 | |
| `test_whole_value_substitution_keeps_structured_items` | 整个值换掉时保留结构 | 「换进去的是拷贝，不是原对象」从外面看不到 |
| `test_shared_properties_wrap_the_result_in_a_group` | 宏上的共同属性传给每一个 | 包出来的组没有 `local_coord`，出 PPTX 时摊平，从外面看是每个形状都带上共同的样式和边线 |
| `test_group_template_gets_slot_bbox_and_substituted_children` | 组当模板：每格一个组，组里的字各自换掉 | |
| `test_macros_inside_groups_are_expanded` | 组里的宏也展开 | |
| `test_plain_blocks_pass_through_untouched` | 普通块原样过去 | 「不改原稿里的块」从外面看不到 |
| `test_unsupported_or_broken_macros_warn_and_are_dropped`（八种） | 不支持或写坏的宏警告一次、整个丢掉（`test.each`，八种） | 警告前面多了页号 `[slide 1] ` |
| `test_gradient_fill_on_the_macro_warns_that_it_is_not_split` | 宏上的渐变不拆开，每个都拿整段渐变并警告 | |
| `test_blocks_remember_their_place_in_the_source` | 展开出来的块记着自己在原稿里的位置 | 位置从警告里看：每个块都放到页外，越界警告带着它在原稿里的位置。不带字的组自己不报越界，只看到组里的字 |

## `test_style.py`

| Python 测试 | 新测试 | 备注 |
|---|---|---|
| `test_parse_st_full_example` | `forge-style.test.ts`：转 PPT 的样式写法 > 一整串样式 | Python 直接调 `parse_st` 比 `Style`；这里看字的 `a:rPr` |
| `test_parse_st_is_order_free` | 同上 > 先后顺序不要紧 | |
| `test_parse_st_unified_font_and_ea_none` | 同上 > 拉丁和东亚一起设，ea:none | |
| `test_parse_st_complex_script_font_alone_and_joined` | 同上 > 复杂文种字体单独设、和别的一起设 | |
| `test_parse_st_existing_font_tokens_keep_their_meaning` | 同上 > 原有的字体写法意思不变 | |
| `test_merge_inherits_and_cancels_complex_script_font` | 同上 > 往下传的复杂文种字体能接着用，也能用 cs:none 取消 | 上级是块的 `st`，下级是一段字的 `st` |
| `test_parse_st_flags_and_negation` | 同上 > 开关和前面加减号的取消 | |
| `test_parse_st_font_name_ending_in_pt_is_not_a_size` | 同上 > 以 pt 结尾的字体名不当字号 | |
| `test_parse_st_empty_and_none` | 同上 > 空样式和不写一样 | |
| `test_parse_st_rejects_bad_colour` | 同上 > 样式里颜色写错，这个块跳过并警告 | `ColorError` 从外面看是这个块跳过、警告里写着 `ColorError` |
| `test_merge_child_wins_and_unset_inherits` | 同上 > 子级给了的盖过上级，没给的接着用上级的 | |
| `test_parse_color_rgb_and_alpha_first` | 转 PPT 的颜色 > RGB 和透明度写在前面的颜色 | |
| `test_parse_color_none_and_invalid` | 同上 > none 不填，写错的颜色整块跳过 | 空字 `""` 当填充时走的是渐变那条路，报的是「渐变至少两段」，也是 `ColorError` |
| `test_parse_paint_gradients` | 同上 > 渐变的几种写法、纯色和不填 | |
| `test_fill_element_solid_with_alpha` | `forge-shapes.test.ts`：转 PPT 的形状 > 填充：半透明纯色、三段线性渐变、径向渐变、不填 | `.forge` 里透明度只能写两位十六进制，所以用 `#80` 查（50196），不是 Python 测试里直接给的 0.5（50000） |
| `test_fill_element_linear_gradient` | 同上 | 一个新测试兜着三个 `fill_element` 测试 |
| `test_fill_element_radial_gradient_and_none` | 同上 | |
| `test_chart_font_writes_typefaces_in_schema_order` | `forge-table-image-chart.test.ts`：转 PPT 的图表 > 图表的字体照规范顺序写拉丁、东亚、复杂文种 | |

## `test_text.py`

都在 `forge-text.test.ts`：转 PPT 的文字（第 14 块搬的，私密词已换掉）。

| Python 测试 | 新测试 |
|---|---|
| `test_string_splits_paragraphs_on_newline` | 换行分段 |
| `test_soft_break_stays_in_one_paragraph` | 软换行留在同一段 |
| `test_array_items_become_paragraphs` | 数组每项一段 |
| `test_empty_string_yields_one_empty_paragraph` | 空字是一个空段 |
| `test_numbers_are_rendered_without_trailing_zero` | 数字不带多余的 .0 |
| `test_runs_inherit_and_override_style` | 一段里的字继承又覆盖样式 |
| `test_run_colour_key_and_gradient_text` | 一段字的 color 和渐变字 |
| `test_run_properties_are_always_explicit` | 字的属性都写明 |
| `test_underline_strike_and_ea_none` | 下划线、删除线、ea:none |
| `test_complex_script_font_follows_latin_and_east_asian` | 复杂文种字体跟拉丁和东亚字体 |
| `test_language_follows_han_characters_per_run` | 语言跟着每段字里有没有汉字 |
| `test_paragraph_spacing_defaults_and_values` | 段距的默认值和给的值 |
| `test_page_field_shows_the_slide_number` | 页码字段显示页码 |
| `test_parse_list_micro_syntax`（参数化） | 列表写法 %s（`test.each`） |
| `test_parse_list_object_form_and_errors` | 列表的对象写法、不写列表、写错列表 |
| `test_bullet_paragraph_properties` | 列表段落的属性 |
| `test_paragraph_properties_follow_schema_order` | 段落属性照规范的顺序 |
| `test_parse_paragraphs_text_with_newline_shares_properties` | text 里换行的各段共用属性 |
| `test_control_characters_are_dropped` | 控制字去掉 |
| `test_configure_body_writes_explicit_values` | 文字框的设置都写明，旧的清掉 |
| `test_configure_body_defaults` | 文字框的默认设置 |
| `test_end_of_paragraph_mark_takes_the_last_run_style` | 段尾标记跟最后一段字的样式 |
| `test_blank_line_keeps_the_style_but_fully_empty_text_is_bare` | 空行留样式，完全没字就只留空段 |
| `test_block_level_spacing_sets_first_last_flag` | 块级段距才写首末段标记 |
| `test_run_hyperlink_registers_target_and_keeps_text_colour` | 链接登记到页上，字保留自己的颜色 |

## 不是从 Python 搬来的

| 新测试 | 测什么 |
|---|---|
| `forge-cli.test.ts`：页面超出 PowerPoint 的大小、标题超过 255 个字：整份失败，不出文件 | 两套程序都是退出码 1、不出文件 |
| `forge-cli.test.ts`：页面超界、标题超长报一句话，不报堆栈 | 只对 `bun`：Python 在这两处崩出堆栈，新程序报一句 `error: …` |
| `bundle.test.ts`：打包出的程序带着空白模板和画图的 wasm，出的 PPTX 和源码跑的一样 | 打包结果放进临时目录出 PPTX，和 `bun src/cli.ts` 出的逐个部件比，`core.xml` 的时间不比 |
