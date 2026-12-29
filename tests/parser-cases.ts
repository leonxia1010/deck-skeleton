export const CASES: Record<string, string> = {
  "空": "",
  "只有字": "a &amp; b",
  "列表省略结束标签": "<section><ul><li>一<li>二<li>三</ul></section>",
  "嵌套列表不互相关闭": "<section><ul><li>a<ul><li>b</ul><li>c</ul></section>",
  "有序列表里的列表项不关外层": "<section><ul><li>a<ol><li>b<li>c</ol>d</ul></section>",
  "表格嵌套的格子不关外层":
    "<section><table><tr><td>a<table><tr><td>b<td>c</table><table><td>e</table>d</table></section>",
  "表格省略结束标签": "<section><table><tr><td>1<td>2<tr><th>3<td>4</table></section>",
  "块元素关闭段落": "<section><p>一<div>二</div><p>三<ul><li>四</ul><p>五<span>六</span></section>",
  "段落里写块再写结束标签": '<section><p data-for="internal">a<div>b</div></p></section>',
  "多出来的结束标签": "<section></span><div>a</b></div></p></section>",
  "结束标签关掉中间没关的": "<section><div><span><b>a</div>b</section>",
  "没写结束标签到文件尾": "<section><div><p>a",
  "自闭合非空元素": '<section><div/>a<p/>b<span class="x"/></section>',
  "空元素": '<section><p>a<br>b<br/>c</br><img src="assets/a.png">d</p></section>',
  "注释切开文字": "<section><p>a<!-- x -->b<!---->c<!-- a -- b -- >d</p></section>",
  "没关的注释": "<section><p>a<!-- open",
  "声明和处理指令": "<!DOCTYPE html><?xml x?><!bogus><section><p>a</p></section>",
  "标记段": "<section><p>a<![CDATA[ <b> ]]>b<![if IE]>c<![endif]></p></section>",
  "坏的标记段": "<section><p><![x </p></section>",
  "坏的标记段名字": "<section><p><![ x]]></p></section>",
  "实体":
    "<section><p>&amp; &amp &ampx; &notit; &notin; &lt &AMP &ampamp; &CounterClockwiseContourIntegral; &;</p></section>",
  "数字实体":
    "<section><p>&#x1F600; &#128512 &#0; &#x80; &#x9F; &#1; &#xD800; &#x110000; &#13; &#xFFFE; &#x7F; &#65 &#;</p></section>",
  "属性里的实体":
    "<section><a href=\"?a=1&amp;b=2&copy=3\" title='&lt;&#x1F600;' data-x=bare&amp>x</a></section>",
  "属性的各种写法":
    '<section><div class="a" CLASS=\'b\' data-for x = "y" z==w a=b/c "q" =oops>t</div></section>',
  "重复属性取最后一个":
    '<section><aside class="x" class="notes">讲稿</aside><p class="notes" class="y">字</p></section>',
  "讲稿不编号":
    '<section><h1>标题</h1><aside class="notes"><p>讲稿</p></aside><p>正文</p></section>',
  "表情符号占两个位置": '<section><p>😀 前</p><p data-for="internal">🇨🇳<b>𠮷</b>后</p></section>',
  "前后文截三十个字":
    "<section><p>" +
    "😀".repeat(20) +
    "字字字</p><p>中</p><p>" +
    "𠮷".repeat(40) +
    "</p></section>",
  "脚本和样式里的字原样留着":
    "<section><script>if (a<b && c>d) {}</div><!-- </script ><p>a</p><style>p>b{}</STYLE></section>",
  "脚本没关": "<section><p>a</p><script>if (a<b) {}",
  "大写的标签名": "<section><DIV CLASS=X><Span>a</SPAN></div></section>",
  "坏的结束标签": '<section><div>a</ div>b</div foo="a>b">c</>d</3>e</DIV ></section>',
  "坏的开始标签": '<section><div "x">a</div><div x="1"y="2">b</div>< notatag c</section>',
  "文件尾停在半个标签": "<section><p>a</p></section><a",
  "文件尾停在小于号": "<section><p>a</p></section><",
  "文件尾停在半个实体": "<section><p>a</p></section>x &am",
  "标签里换行": '<section><div\nclass="a"\n>x</div\n></section>',
  "回车换行": "<section>\r\n<p>a\r\nb</p>\r\n</section>",
  "版本标记":
    '<section><p data-for="internal">a</p><img data-for="external" src=x><div data-for><span data-for="">b</span></div></section>',
  "版本标记没关": '<section><div><p data-for="internal">a</div></section>',
  "版本标记被隐含关闭": '<section><ul><li data-for="internal">a<li>b</ul></section>',
  "两个语言":
    '<!-- hidden -->\n<section lang="zh"><p>中</p></section>\n<section lang="en"><p>en</p></section>',
  "改字单位":
    '<section><div><p>a <b>b</b></p><td>格</td><figure><img src="assets/x.png"><span>图</span></figure><div>散字<p>段</p></div></div></section>',
  "改字单位里不能有内嵌素材":
    '<section><p>a<img src="assets/x.png"></p><p>b<span data-src="assets/y">c</span></p></section>',
  "不透明元素":
    "<section><svg><text>a</text></svg><math><mi>x</mi></math><template><p>t</p></template></section>",
  "大小写不分的脚本结束": "<section><script>a</ſcript>b</script><p>c</p></section>",
  "空白字符": '<section><p class="a\u3000notes">\u3000a\u00a0b\u2028c\x1cd</p></section>',
};
