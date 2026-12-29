import { gzipSync } from "node:zlib";

export type Case = { group: string; name: string; files: (string | Uint8Array)[] };

const j = JSON.stringify;
const doc = (fields: object, panels: object[] = [{ blocks: [] }]) => j({ ...fields, panels });
const blocks = (list: object[], fields: object = {}, panel: object = {}) =>
  doc(fields, [{ ...panel, blocks: list }]);
const rect = (extra: object = {}) => ({ rect: "", bbox: [0, 0, 10, 10], ...extra });

const SCALARS = [
  "null",
  "true",
  "false",
  "0",
  "1",
  "2",
  "-1",
  "1.5",
  "0.5",
  "0.0",
  "1.0",
  "3.0",
  "-0",
  "1e18",
  "1e20",
  "1e400",
  "-1e400",
  '""',
  '"x"',
  "[]",
  "{}",
  "[1]",
  '{"a":1}',
];
const NUMERIC_TEXT = [
  "3",
  " 3 ",
  "3.0",
  "3.00",
  "3.",
  ".5",
  "+3",
  "-3",
  "-0",
  "03",
  "3_000",
  "_3",
  "3_",
  "3__0",
  "1_.5",
  "1._5",
  "1e3",
  "1E3",
  "1e",
  "e3",
  "0x10",
  "inf",
  "-inf",
  "+inf",
  "Infinity",
  "infinity",
  "INF",
  "nan",
  "NaN",
  "-nan",
  "\uff11\uff12",
  "\u00a03",
  "3\u00a0",
  "\u20033",
  "\x1c3",
  "\u00853",
  "\ufeff3",
  "3\n",
  "\t3",
  "1 000",
  "1e400",
  "9223372036854775807",
  "1_000.5",
  " 1_0",
  "1_0 ",
  ".",
  "+",
  "-",
  "",
  "  ",
];
const BOOL_TEXT = [
  "true",
  "True",
  "TRUE",
  "tRuE",
  "yes",
  "Yes",
  "on",
  "ON",
  "1",
  "0",
  "off",
  "f",
  "F",
  "t",
  "y",
  "n",
  "no",
  "false",
  " true",
  "true ",
  "\uff54rue",
];
const VALUES = [...SCALARS, ...[...NUMERIC_TEXT, ...BOOL_TEXT].map(text => j(text))];

const LISTS: Record<string, string[]> = {
  margin: ['[1,"2",3.5,true]', "[null]", '["x"]', "[1,2,3,4]", '["inf",1,2,3]', '[" 5 ",1,2,3]'],
  guides: [
    '[{"orient":"v","pos":5}]',
    '[{"orient":"v","pos":"5"}]',
    '[{"orient":"V","pos":5}]',
    '[{"orient":"v"}]',
    '[{"pos":5}]',
    '[{"orient":"v","pos":5,"x":1}]',
    "[5]",
    "[null]",
    '[{"orient":"h","pos":true}]',
    '[{"orient":"h","pos":" 1_0 "}]',
  ],
  sections: ["[1]", '[{"a":1}]'],
  panels: [
    "[null]",
    "[5]",
    "[[]]",
    "[{}]",
    '[{"blocks":5}]',
    '[{"blocks":[5]}]',
    '[{"blocks":[{}]}]',
    '[{},{"hidden":"yes"}]',
  ],
  blocks: [
    "[5]",
    "[null]",
    "[[]]",
    "[{}]",
    '[{"rect":""}]',
    '[{"group":5}]',
    '[{"group":[5]}]',
    '[{"group":null}]',
    '[{"block":5}]',
    '[{"block":{"group":[1]}}]',
    '[{"block":null}]',
    '[{"group":[{"group":[{"block":"x"}]}]}]',
    '[{"group":[{"block":{"block":[]}}]}]',
  ],
  transition: ['{"effect":"fade"}', '{"effect":5}'],
};

function envelope(): Case[] {
  const docFields = [
    "schema_version",
    "template",
    "source_mime",
    "unit",
    "width",
    "height",
    "st",
    "margin",
    "page_start",
    "lang",
    "guides",
    "sections",
    "panels",
    "title",
    "fill",
  ];
  const panelFields = [
    "title",
    "layout",
    "bg_color",
    "st",
    "hidden",
    "memo",
    "page_number",
    "page_start",
    "transition",
    "blocks",
    "fill",
  ];
  const literals = ['"forge.v1"', '"krl.v1.4"', '"forge.v2"', '"pt"', '"px"', '"v"'];
  const fromDoc = docFields.flatMap(field =>
    [...VALUES, ...literals, ...(LISTS[field] ?? [])].map(value => ({
      group: "外壳字段",
      name: `文档 ${field}=${value}`,
      files: [
        field === "panels"
          ? `{"panels":${value}}`
          : `{"panels":[{"blocks":[]}],"${field}":${value}}`,
      ],
    })),
  );
  const fromPanel = panelFields.flatMap(field =>
    [...VALUES, ...(LISTS[field] ?? [])].map(value => ({
      group: "外壳字段",
      name: `页 ${field}=${value}`,
      files: [`{"panels":[{"blocks":[],"${field}":${value}},{"page_start":2}],"page_start":5}`],
    })),
  );
  return [
    ...fromDoc,
    ...fromPanel,
    { group: "外壳字段", name: "空文档", files: ["{}"] },
    { group: "外壳字段", name: "只有 panels", files: ['{"panels":[]}'] },
  ];
}

const ST = [
  "Arial",
  "Arial, ea:SimSun, cs:Arial, 16pt, #FFFFFF, bold",
  "lt+ea:Inter",
  "ea:none",
  "cs:none",
  "ea+cs:none",
  "lt+ea:none",
  "LT:Arial",
  "Ea:None",
  "ea:NONE",
  "lt:none",
  "lt+ea+cs:微软雅黑",
  "ea+lt:X",
  "ea+ea:X",
  "xx:Arial",
  "ea:",
  "ea: SimSun ",
  "ea:Sim:Sun",
  "lt+:X",
  "+ea:X",
  "16pt",
  "16PT",
  "16Pt",
  "13.5pt",
  ".5pt",
  "5.pt",
  "\uff11\uff16pt",
  "\u0661\u0666pt",
  "16 pt",
  "-16pt",
  "16pt\u3000",
  "0pt",
  "#FFF",
  "#12",
  "#80FF0000",
  "#7aa9d6",
  "#GGGGGG",
  "# FFFFFF",
  "#FFFFFF\u00a0",
  "bold",
  "BOLD",
  "-bold",
  "-Italic",
  "--bold",
  "underline, strike",
  "italic, -italic",
  "Segoe Script, 13.5pt",
  ",,,",
  " , ",
  "",
  "none",
  "\x1cbold\x1c",
  "\u00a0bold",
  "\ufeffbold",
  "bold\u2028",
  "a,b",
  "Arial, Georgia",
  "ea:none, ea:SimSun",
  "#FFFFFF, #000000",
];

function styles(): Case[] {
  const inBlock = ST.map(st => ({
    group: "样式",
    name: `块 st=${j(st)}`,
    files: [blocks([rect({ st })])],
  }));
  const inPanel = ST.map(st => ({
    group: "样式",
    name: `页 st=${j(st)}`,
    files: [blocks([rect()], {}, { st })],
  }));
  const inDoc = ST.map(st => ({
    group: "样式",
    name: `文档 st=${j(st)}`,
    files: [blocks([rect()], { st })],
  }));
  const sizes = NUMERIC_TEXT.map(text => ({
    group: "样式",
    name: `字号 ${j(text)}pt`,
    files: [blocks([rect({ st: `${text}pt, ${text}PT` })])],
  }));
  const odd = ["5", "true", "false", "0", "[]", "{}", "[1]", "null", "0.0"].map(value => ({
    group: "样式",
    name: `块 st=${value}`,
    files: [`{"panels":[{"blocks":[{"rect":"","st":${value}},{"tbox":"x"}]}]}`],
  }));
  const chain = [
    ["Arial, 12pt, #111111", "ea:SimSun, bold", "14pt, -bold", "cs:none", "italic"],
    ["lt+ea+cs:X", "ea:none", "Y", "lt+ea:none", "-italic, #80000000"],
    ["bold", "", "", "-bold", ""],
  ].map((sts, index) => ({
    group: "样式",
    name: `继承链 ${index}`,
    files: [
      blocks(
        [{ group: [{ group: [rect({ st: sts[4] })], st: sts[3] }, rect()], st: sts[2] }],
        { st: sts[0], fill: "#010203", margin: [1, 2, 3, 4], word_wrap: false },
        { st: sts[1], stroke: "#040506", fill: null, margin_top: 9 },
      ),
    ],
  }));
  return [...inBlock, ...inPanel, ...inDoc, ...sizes, ...odd, ...chain];
}

const PAINTS = [
  "#FFFFFF",
  "#ffffff",
  "#80FF0000",
  "#00FF0000",
  "#FFF",
  "none",
  "NONE",
  " none ",
  "#FFFFFF, #4472C4 @90",
  "#FFFFFF,#000000@c50,50",
  "#FFFFFF, #000000 @r20,80",
  "#FFFFFF, #000000 @s50,50",
  "#FFFFFF, #000000 @C30,70",
  "#FFFFFF, #000000 @x",
  "#FFFFFF, #000000 @90deg",
  "#FFFFFF, #000000 @-45",
  "#FFFFFF, #000000 @450",
  "#FFFFFF, #000000 @1_0",
  "#FFFFFF, #000000 @inf",
  "#FFFFFF, #000000 @nan",
  "#FFFFFF, #000000 @\uff19\uff10",
  "#FFFFFF, #000000 @1e2",
  "#FFFFFF, #000000 @",
  "#FFFFFF, #000000 @ ",
  "#fff@",
  "#FFFFFF@",
  "#FFFFFF@90",
  "#FFFFFF, none @90",
  "none, #FFFFFF",
  "#FFFFFF, #GG0000",
  ",",
  "",
  ", ,",
  "#FFFFFF,",
  "#FFFFFF, #000000, #808080 @c",
  "#FFFFFF, #000000 @c50",
  "#FFFFFF, #000000 @c50,50,50",
  "#FFFFFF, #000000 @c 30 , 70 ",
  "#FFFFFF, #000000 @c\uff13\uff10,\uff17\uff10",
  "#FFFFFF, #000000 @ 45.5",
  "#FFFFFF\u3000",
  "\x1c#FFFFFF",
  "#FFFFFF, #000000 @c50,",
  "a@b@c",
  "#FFFFFF, #000000 @r",
  "#FFFFFF, #000000 @1.5e1",
  "red",
  "#FFFFFF, #000000 @c-10,110",
  "#AABBCCDD, #11223344 @45",
  "#'x",
  '#"x',
  "#'\"",
  "#\u0001\u007f\u0085\u00ad",
  "#\u00e9\u4e2d",
  "#\ud83d\ude00",
  "#\u200b\u2028",
  "#\\",
  "#\ud800",
  "#\t\n\r",
  "#\udb40\udc01",
  "#\u0378",
];

function colors(): Case[] {
  const fills = PAINTS.map(fill => ({
    group: "颜色",
    name: `fill=${j(fill)}`,
    files: [blocks([rect({ fill, stroke: fill })])],
  }));
  const bgs = PAINTS.map(bg => ({
    group: "颜色",
    name: `bg_color=${j(bg)}`,
    files: [blocks([rect()], {}, { bg_color: bg })],
  }));
  const odd = ["5", "null", "[]", "true", '{"a":1}'].map(value => ({
    group: "颜色",
    name: `fill=${value}`,
    files: [
      `{"fill":"#FFFFFF","panels":[{"blocks":[{"rect":"","fill":${value},"stroke":${value}}]}]}`,
    ],
  }));
  const angles = NUMERIC_TEXT.map(text => ({
    group: "颜色",
    name: `角度 ${j(text)}`,
    files: [
      blocks([
        rect({ fill: `#FFFFFF, #000000 @${text}`, stroke: `#FFFFFF, #000000 @c${text},${text}` }),
      ]),
    ],
  }));
  const inherited = {
    group: "颜色",
    name: "继承和置空",
    files: [
      blocks(
        [{ group: [rect(), rect({ fill: null }), rect({ stroke: "none" })], fill: "#123456" }],
        { stroke: "#ABCDEF" },
        { fill: "#FF0000, #0000FF @c" },
      ),
    ],
  };
  return [...fills, ...bgs, ...odd, ...angles, inherited];
}

function margins(): Case[] {
  const bases = [
    "[1,2,3,4]",
    '["1","2","3","4"]',
    "[true,false,1,2]",
    "[1,2,3]",
    "[null,1,2,3]",
    '["x",1,2,3]',
    "[[1],1,2,3]",
    "[{},1,2,3]",
    '"x"',
    "5",
    "null",
    '[" 1_0 ","\uff15","inf","-nan"]',
  ];
  const sides = [
    "5",
    '"5"',
    '" 5 "',
    '"\uff15"',
    '"1_0"',
    '"inf"',
    '"nan"',
    "true",
    "null",
    '"x"',
    "[1]",
    '"1e400"',
    '""',
    "{}",
  ];
  const fromBase = bases.map(base => ({
    group: "边距",
    name: `margin=${base}`,
    files: [`{"panels":[{"blocks":[{"rect":"","margin":${base}}]}]}`],
  }));
  const fromSide = sides.flatMap(side =>
    ["margin_left", "margin_bottom"].map(key => ({
      group: "边距",
      name: `${key}=${side}`,
      files: [
        `{"panels":[{"blocks":[{"rect":"","${key}":${side}},{"rect":"","margin":[1,2,3,4],"${key}":${side}}]}]}`,
      ],
    })),
  );
  const fromText = NUMERIC_TEXT.map(text => ({
    group: "边距",
    name: `margin_top=${j(text)}`,
    files: [blocks([rect({ margin_top: text })])],
  }));
  const fromDoc = [
    {
      group: "边距",
      name: "文档的边距传下去",
      files: [blocks([rect({ margin_top: 9 }), rect()], { margin: [1, "2", 3, 4] })],
    },
    {
      group: "边距",
      name: "文档的边距不是四个",
      files: [blocks([rect({ margin_right: 0 })], { margin: [1, 2] })],
    },
  ];
  return [...fromBase, ...fromSide, ...fromText, ...fromDoc];
}

function boxes(): Case[] {
  const variants: [string, string][] = [
    ["bbox", '"bbox":[0,0,10,10]'],
    ["三个数", '"bbox":[0,0,10]'],
    ["字符串", '"bbox":["0",0,10,10]'],
    ["真假", '"bbox":[true,0,10,10]'],
    ["空", '"bbox":[null,0,10,10]'],
    ["left 覆盖", '"bbox":[0,0,10,10],"left":5'],
    ["left 是 null", '"bbox":[0,0,10,10],"left":null'],
    ["width 字符串", '"bbox":[0,0,10,10],"width":"5"'],
    ["四个键", '"left":1,"top":2,"width":3,"height":4'],
    ["三个键", '"left":1,"top":2,"width":3'],
    ["bbox 是对象", '"bbox":{"a":1}'],
    ["小数", '"bbox":[0.1,0.2,0.30000000000000004,1e-7]'],
  ];
  const plain = variants.map(([name, fields]) => ({
    group: "位置",
    name,
    files: [`{"panels":[{"blocks":[{"rect":"",${fields}}]}]}`],
  }));
  const nested = {
    group: "位置",
    name: "local_coord 套两层",
    files: [
      blocks([
        {
          group: [
            { group: [rect({ bbox: [1, 1, 2, 2] })], local_coord: true, bbox: [5, 6, 50, 50] },
            { group: [rect()], local_coord: true },
          ],
          local_coord: 1,
          bbox: [100, 200, 300, 300],
        },
        { group: [rect()], local_coord: "", bbox: [9, 9, 9, 9] },
        { group: [rect()], local_coord: [], bbox: [9, 9, 9, 9] },
        { group: [rect()], local_coord: [0], left: 7, top: 8, width: 1, height: 1 },
      ]),
    ],
  };
  return [...plain, nested];
}

const forOf = (extra: object, items: unknown = ["A", "B", "C"]) => ({
  $for: "$items, row",
  items,
  bbox: [0, 0, 300, 10],
  block: { rect: "$items" },
  ...extra,
});

function macros(): Case[] {
  const fromTests: [string, object[]][] = [
    [
      "行平分带间距",
      [
        {
          $for: "$items, row",
          items: ["Discover", "Design", "Develop", "Deploy"],
          bbox: [58, 120, 844, 80],
          gap: 16,
          block: { rect: "$items", fill: "$fills" },
          fills: ["#051C2C", "#1A3A5C", "#34587C", "#7AA9D6"],
        },
      ],
    ],
    [
      "列",
      [
        {
          $for: "$rows, column",
          rows: ["A", "B", "C"],
          bbox: [10, 20, 200, 100],
          gap: 5,
          block: { tbox: "$rows" },
        },
      ],
    ],
    [
      "默认行",
      [{ $for: "$items", items: ["A", "B"], bbox: [0, 0, 100, 10], block: { rect: "$items" } }],
    ],
    [
      "短数组循环",
      [forOf({ block: { rect: "$items", fill: "$fills" }, fills: ["#111111", "#222222"] })],
    ],
    ["模板定高", [forOf({ block: { rect: "$items", height: 40 } }, ["A", "B"])]],
    [
      "定宽有间距",
      [forOf({ bbox: [0, 0, 400, 10], gap: 10, block: { rect: "$items", width: 100 } })],
    ],
    ["定宽无间距", [forOf({ bbox: [0, 0, 400, 10], block: { rect: "$items", width: 100 } })]],
    ["嵌入和字面 $", [forOf({ block: { rect: "Step: $items costs $12" } }, ["Plan", "Ship"])]],
    [
      "整值换结构",
      [forOf({ block: { tbox: "$items" } }, [[{ text: "Bold", st: "bold" }, "Plain"], "Simple"])],
    ],
    ["共享属性包成组", [forOf({ st: "Arial, 16pt", stroke: "#000000" }, ["A", "B"])]],
    [
      "组模板",
      [
        {
          $for: "$labels, row",
          labels: ["One", "Two"],
          bbox: [0, 0, 500, 120],
          block: {
            group: [{ tbox: "$labels", bbox: [0, 0, 200, 24] }],
            local_coord: true,
            width: 200,
            height: 120,
          },
        },
      ],
    ],
    ["组里的宏", [{ group: [forOf({}, ["A", "B"])], fill: "#FFFFFF" }]],
    [
      "普通块原样",
      [
        { rect: "", bbox: [0, 0, 10, 10] },
        { tbox: "$not_a_macro", bbox: [0, 0, 10, 10] },
      ],
    ],
    ["渐变填充提醒", [forOf({ fill: "#051C2C, #7AA9D6" }, ["A", "B"])]],
    [
      "记得源位置",
      [
        rect(),
        forOf({}, ["A", "B"]),
        { $pyramid: ["x"], bbox: [0, 0, 10, 10] },
        { group: [{ tbox: "t", bbox: [0, 0, 10, 10] }] },
        forOf(
          {
            st: "bold",
            block: { group: [{ tbox: "$items", bbox: [0, 0, 10, 10] }], local_coord: true },
          },
          ["A"],
        ),
      ],
    ],
    ["$grid", [{ $grid: "$rows", rows: [["A"]], bbox: [0, 0, 10, 10], block: { rect: "$rows" } }]],
    ["$connector", [{ $connector: "#a.right -> #b.left" }]],
    ["两个宏键", [{ $grid: 1, ...forOf({}) }]],
  ];
  const specs: [string, unknown][] = [
    ["$items, column", "$items, column"],
    [" $items , column ", " $items , column "],
    ["全角空格", "$items,\u3000column"],
    ["Row", "$items, Row"],
    ["三段", "$items, row, extra"],
    ["没 $", "items"],
    ["#nodes", "#nodes"],
    ["只有 $", "$"],
    ["缺数组", "$missing"],
    ["数字", 5],
    ["null", null],
    ["true", true],
    ["数组", ["$items"]],
    ["对象", { a: 1 }],
    ["逗号结尾", "$items,"],
    ["concentric", "$items, concentric"],
    ["\\x1c 包着", "\x1c$items\x1c"],
    ["原型名", "$constructor"],
    ["单引号", "it's"],
    ["双引号", 'say "hi"'],
    ["两种引号", "'\"\u0000\ud800"],
  ];
  const fromSpecs = specs.map(([name, spec]): [string, object[]] => [
    `写法 ${name}`,
    [forOf({ $for: spec })],
  ]);
  const shapes: [string, object][] = [
    ["空数组", forOf({}, [])],
    ["不是数组", forOf({}, "x")],
    ["一项", forOf({}, [1])],
    ["缺模板", forOf({ block: undefined })],
    ["模板是数字", forOf({ block: 5 })],
    ["模板是数组", forOf({ block: [] })],
    ["空模板", forOf({ block: {} })],
    ["缺 bbox", forOf({ bbox: undefined })],
    ["bbox 三个", forOf({ bbox: [0, 0, 10] })],
    ["bbox 有字符串", forOf({ bbox: [0, 0, 10, "10"] })],
    ["bbox 有真假", forOf({ bbox: [0, 0, 10, true] })],
    ["bbox 小数", forOf({ bbox: [1.5, 2.25, 100.125, 7] })],
    ["gap 0", forOf({ gap: 0 })],
    ["gap 负", forOf({ gap: -5 })],
    ["gap 字符串", forOf({ gap: "5" })],
    ["gap 真", forOf({ gap: true })],
    ["gap null", forOf({ gap: null })],
    ["gap 小数", forOf({ gap: 2.5 })],
    ["定宽 null 用 bbox", forOf({ block: { rect: "$items", width: null, bbox: [0, 0, 40, 5] } })],
    ["定宽字符串", forOf({ block: { rect: "$items", width: "40" } })],
    ["定宽 false", forOf({ block: { rect: "$items", width: false, bbox: [0, 0, 40, 5] } })],
    ["一项定宽无间距", forOf({ block: { rect: "$items", width: 40 } }, ["A"])],
    [
      "定宽定高带 left",
      forOf({ block: { rect: "$items", width: 40, height: 3, left: 1, top: 2 } }),
    ],
    [
      "列定高",
      forOf({ $for: "$items, column", block: { rect: "$items", height: 2, bbox: [0, 0, 1, 9] } }),
    ],
    [
      "32 项舍入",
      forOf(
        { bbox: [0, 0, 1, 1] },
        Array.from({ length: 32 }, (_, k) => k),
      ),
    ],
    ["三等分", forOf({ bbox: [0, 0, 100, 10] })],
    ["七等分带间距", forOf({ bbox: [0.1, 0, 100, 10], gap: 1.3 }, [1, 2, 3, 4, 5, 6, 7])],
    [
      "嵌入各种值",
      forOf(
        {
          block: {
            tbox: "[$items]",
            note: "$items$items",
            d: "$$items",
            e: "$items_x",
            f: "${items}",
            g: "$items.",
          },
        },
        [
          "s",
          1,
          2.5,
          -0.5,
          1e-5,
          1.5e-7,
          123456789.125,
          true,
          false,
          null,
          [1, "a", null],
          { a: "b" },
          "it's",
          'say "hi"',
          "both '\"",
          "tab\there",
          "\u0000\u007f\u0085",
          "😀",
          "\u00a0\u200b\u3000",
          "\ud800",
          "\\",
        ],
      ),
    ],
    [
      "整值各种值",
      forOf({ block: { tbox: "$items", fill: "$items" } }, [null, true, 1, [1], { a: 1 }]),
    ],
    ["模板里的 $ 键不换", forOf({ block: { rect: "$items", $note: "$items", $source: "mine" } })],
    [
      "名字像数据的键不当数组",
      forOf({
        margin: [1, 2, 3, 4],
        transform: ["$x"],
        line_ends: [1],
        rcorners: [1],
        block: { rect: "$margin" },
      }),
    ],
    [
      "嵌套 $for",
      forOf(
        {
          block: {
            $for: "$inner, column",
            inner: "$items",
            bbox: [0, 0, 10, 30],
            block: { tbox: "$inner" },
          },
        },
        [["a", "b"], ["c"]],
      ),
    ],
    [
      "模板组孩子是数组值",
      forOf({ block: { group: "$kids" }, kids: [[rect()], [rect({ fill: "#FF0000" })]] }),
    ],
    ["共享 fill 是逗号", forOf({ fill: "," })],
    ["共享 fill 是数字", forOf({ fill: 5 })],
    ["共享 margin", forOf({ margin: [1, 2, 3, 4], margin_left: 0, autofit: true })],
    ["用户写的 $source 被覆盖", { rect: "", $source: "x", bbox: [0, 0, 1, 1] }],
    ["空名数组", forOf({ $for: "$", "": ["A", "B"] })],
  ];
  const fromShapes = shapes.map(([name, block]): [string, object[]] => [name, [block]]);
  const rejected: [string, object][] = [
    ["模板 st 换成数字", forOf({ block: { rect: "", st: "$sts" }, sts: [5] })],
    ["模板组孩子换成数字", forOf({ block: { group: "$kids" }, kids: [[5]] })],
    ["模板组孩子换成字符串", forOf({ block: { group: "$kids" }, kids: [["tbox"]] })],
  ];
  return [
    ...[...fromTests, ...fromSpecs, ...fromShapes].map(([name, list]) => ({
      group: "宏",
      name,
      files: [blocks(list)],
    })),
    ...rejected.map(([name, block]) => ({ group: "坏输入", name, files: [blocks([block])] })),
    {
      group: "宏",
      name: "原型名做数组名",
      files: [
        '{"panels":[{"blocks":[{"$for":"$__proto__","__proto__":["a","b"],"bbox":[0,0,10,10],"block":{"rect":"$__proto__"}}]}]}',
      ],
    },
  ];
}

const bytes = (text: string) => new TextEncoder().encode(text);
const concat = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap(part => [...part]));

function gzipped(): Case[] {
  const plain = blocks([forOf({}), rect({ st: "bold", fill: "#FF0000" })], { st: "Arial" });
  const whole = gzipSync(plain);
  const half = plain.length >> 1;
  return [
    ["gzip", [whole]],
    ["两段 gzip", [concat(gzipSync(plain.slice(0, half)), gzipSync(plain.slice(half)))]],
    ["截断", [whole.subarray(0, 15)]],
    ["后面有垃圾", [concat(whole, bytes("xyz"))]],
    ["后面补零", [concat(whole, new Uint8Array(8))]],
    ["只有魔数", [Uint8Array.of(0x1f, 0x8b)]],
    ["里面不是 UTF-8", [gzipSync(Uint8Array.of(0x7b, 0xff, 0x7d))]],
    ["里面带 BOM", [gzipSync(`\ufeff${plain}`)]],
    ["里面是数组", [gzipSync("[]")]],
    ["gzip 加普通合并", [whole, plain]],
  ].map(([name, files]) => ({ group: "gzip", name: name as string, files: files as Uint8Array[] }));
}

function broken(): Case[] {
  const texts: [string, string | Uint8Array][] = [
    ["不是 JSON", "not json"],
    ["空文件", ""],
    ["半截", "{"],
    ["数组", "[]"],
    ["null", "null"],
    ["数字", "5"],
    ["字符串", '"x"'],
    ["BOM", '\ufeff{"panels":[]}'],
    ["坏 UTF-8", Uint8Array.of(0x7b, 0xc3, 0x28, 0x7d)],
    ["超长编码", Uint8Array.of(0x22, 0xc0, 0xaf, 0x22)],
    ["编码的代理", Uint8Array.of(0x22, 0xed, 0xa0, 0x80, 0x22)],
    ["字符串里有控制符", '{"panels":[],"title":"a\u0001b"}'],
    ["缺 panels", '{"width":10}'],
    ["panels 是字符串", '{"panels":"x"}'],
    ["重复键", '{"panels":5,"panels":[]}'],
    ["尾逗号", '{"panels":[],}'],
    ["单引号", "{'panels':[]}"],
    ["注释", '{"panels":[] /* x */}'],
    ["前后空白", ' \n\t{"panels":[]}\r\n '],
    ["换页符", '\f{"panels":[]}'],
    ["块组里有数字", blocks([{ group: [rect(), 5] }])],
    ["模板组里有 null", blocks([forOf({ block: { group: [null] } })])],
  ];
  return texts.map(([name, text]) => ({ group: "坏输入", name, files: [text] }));
}

function merges(): Case[] {
  const a = doc({ width: 100, st: "bold", fill: "#111111", title: "A" }, [{ blocks: [rect()] }]);
  const b = doc({ width: 200, st: "italic", title: "B" }, [
    { blocks: [rect({ fill: "#222222" })], page_start: 9 },
  ]);
  return [
    { group: "合并", name: "两份", files: [a, b] },
    { group: "合并", name: "三份", files: [a, b, a] },
    { group: "合并", name: "第二份没有 panels", files: [a, '{"width":1}'] },
    { group: "合并", name: "第二份 panels 不是列表", files: [a, '{"panels":{}}'] },
    { group: "合并", name: "第一份是坏 JSON", files: ["{", a] },
    { group: "合并", name: "一份都没有", files: [] },
  ];
}

function numbersAndKeys(): Case[] {
  return [
    {
      name: "嵌进字里的 1.0",
      files: [
        '{"panels":[{"blocks":[{"$for":"$n","n":[1.0,2.0],"bbox":[0,0,10,10],"block":{"tbox":"No. $n"}}]}]}',
      ],
    },
    { name: "NaN 字面量", files: ['{"panels":[{"blocks":[{"rect":"","bbox":[0,0,NaN,10]}]}]}'] },
    { name: "c\u017f 前缀", files: [blocks([rect({ st: "c\u017f:Arial" })])] },
    {
      name: "数字键对象嵌进字里",
      files: [
        '{"panels":[{"blocks":[{"$for":"$n","n":[{"b":1,"1":2}],"bbox":[0,0,10,10],"block":{"tbox":"$n!"}}]}]}',
      ],
    },
    {
      name: "超过 2^53 的整数",
      files: [
        '{"panels":[{"blocks":[{"$for":"$n","n":[9007199254740993],"bbox":[0,0,10,10],"block":{"tbox":"$n!"}}]}]}',
      ],
    },
  ].map(item => ({ group: "数和键的边角", ...item }));
}

export function boundaryCases(): Case[] {
  return [
    ...envelope(),
    ...styles(),
    ...colors(),
    ...margins(),
    ...boxes(),
    ...macros(),
    ...gzipped(),
    ...broken(),
    ...merges(),
    ...numbersAndKeys(),
  ];
}
