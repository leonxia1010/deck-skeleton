import type { Json, Raw } from "./deck.ts";

type Words = { zh: string; en: string };
export type Say = (zh: string, en: string) => string;
export type Blank = <T extends string | number[][]>(zh: T, en?: T) => T;
type Named = { name: string; title: Words };
type Ground = { master?: false; bg_color: string };
export type Wording = { say: Say; blank: Blank };
type Asked = Wording & { ground: boolean; photo: string };
type Theme =
  | "tx1"
  | "bg1"
  | "tx2"
  | "bg2"
  | "accent1"
  | "accent2"
  | "accent3"
  | "accent4"
  | "accent5"
  | "accent6"
  | "hlink"
  | "folHlink";
export type Text = "title" | "subtitle" | "body" | "label" | "figure" | "small";

export type Sample = Named & { ground?: Ground; photo?: true; blocks: (asked: Asked) => Raw[] };
export type Component = Named & { block: (wording: Wording) => Raw };
export type Look = Named & { colors: Record<Theme, string>; styles: Record<Text, Theme> };

export const [WIDTH, HEIGHT] = [960, 540];
export const TEXTS: Record<Text, string> = {
  title: "24pt, bold, #tx1",
  subtitle: "14pt, #tx2",
  body: "12pt, #tx1",
  label: "11pt, bold, #accent1",
  figure: "30pt, bold, #accent1",
  small: "9pt, #tx2",
};
export const PHOTO = {
  src: "assets/photo-here.svg",
  svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 1080"><rect width="960" height="1080" fill="currentColor" fill-opacity="0.25"/><path d="M0 1080L330 640L540 880L700 700L960 1000V1080Z" fill="currentColor" fill-opacity="0.35"/><circle cx="690" cy="430" r="80" fill="currentColor" fill-opacity="0.35"/></svg>\n',
};

const flush = { margin: [0, 0, 0, 0] };
const prose = { ...flush, line_spacing: 1.3 };
const words = (id: string, tbox: Json, bbox: number[], st: string, more: Raw = flush): Raw => ({
  id,
  tbox,
  bbox,
  st,
  ...more,
});
const plate = (id: string, bbox: number[], fill: string): Raw => ({ id, rect: "", bbox, fill });
const rule = (id: string, x: number, y: number, width: number): Raw => ({
  id,
  line: `0,0->${width},0`,
  bbox: [x, y, width, 0],
  stroke: "#40tx2",
  line_width: 0.75,
});
const heading = (title: string, sub: string): Raw[] => [
  words("title", title, [56, 52, 848, 36], "@title"),
  words("sub", sub, [56, 92, 848, 24], "@subtitle"),
];
const spaced = (list: string[]): Raw[] => list.map(text => ({ text, space_after: 12 }));

export const SAMPLES: readonly Sample[] = [
  {
    name: "cover",
    title: { zh: "封面", en: "Cover" },
    ground: { master: false, bg_color: "#accent1" },
    blocks: ({ blank, ground }) => {
      const ink = ground ? ", #bg1" : "";
      return [
        words("client", blank("客户名称", "Client name"), [56, 64, 600, 26], `@subtitle${ink}`),
        words(
          "title",
          blank("提案的名字写在这里", "Name of the proposal"),
          [56, 212, 848, 58],
          `@title, 40pt${ink}`,
        ),
        words(
          "sub",
          blank("一句话说这份提案解决什么问题", "One sentence on the problem this proposal solves"),
          [56, 282, 848, 28],
          `@subtitle, 16pt${ink}`,
        ),
        words(
          "date",
          blank("公司名称  2027 年 1 月", "Company name  January 2027"),
          [56, 460, 600, 20],
          `@small, 11pt${ink}`,
        ),
      ];
    },
  },
  {
    name: "agenda",
    title: { zh: "目录", en: "Agenda" },
    blocks: ({ say, blank }) => [
      words("title", say("目录", "Agenda"), [56, 52, 240, 36], "@title"),
      ...[
        say("现在的情况", "Where we are now"),
        say("我们的判断", "What we think"),
        say("具体怎么做", "What we will do"),
        say("时间和分工", "Timing and roles"),
        say("报价", "Price"),
      ].flatMap((head, k) => {
        const n = k + 1,
          y = 56 + k * 84;
        return [
          words(`n${n}`, `${n}`, [344, y, 48, 40], "@figure"),
          words(`h${n}`, head, [408, y + 2, 496, 24], "@body, 16pt, bold"),
          words(
            `d${n}`,
            blank("用一句话说这一部分讲什么", "One sentence on what this part covers"),
            [408, y + 28, 496, 20],
            "@body, #tx2",
          ),
          ...(k < 4 ? [rule(`r${n}`, 344, y + 66, 560)] : []),
        ];
      }),
    ],
  },
  {
    name: "section",
    title: { zh: "章节页", en: "Section" },
    ground: { bg_color: "#bg2" },
    blocks: ({ blank }) => [
      words("num", "1", [56, 172, 120, 104], "@figure, 80pt"),
      words(
        "title",
        blank("这一部分的名字", "Name of this part"),
        [200, 188, 704, 46],
        "@title, 32pt",
      ),
      words(
        "sub",
        blank(
          "这一部分要回答的问题，写成一句话",
          "The question this part answers, in one sentence",
        ),
        [200, 242, 704, 28],
        "@subtitle, 16pt",
      ),
    ],
  },
  {
    name: "points",
    title: { zh: "结论加依据", en: "Point and reasons" },
    blocks: ({ blank }) => [
      ...heading(
        blank("一句话写出这一页的结论", "State the point of this page in one sentence"),
        blank("下面三条是依据", "Three reasons below"),
      ),
      ...[
        blank("第一条依据", "First reason"),
        blank("第二条依据", "Second reason"),
        blank("第三条依据", "Third reason"),
      ].flatMap((head, k) => {
        const n = k + 1,
          y = 148 + k * 112;
        return [
          rule(`r${n}`, 56, y, 848),
          words(`h${n}`, head, [56, y + 20, 240, 26], "@body, 16pt, bold"),
          words(
            `b${n}`,
            blank(
              "用一两句话把这条依据说完整，写清数字从哪里来、说明了什么。",
              "Give the whole reason in one or two sentences: where the number comes from and what it shows.",
            ),
            [328, y + 20, 576, 72],
            "@body, 14pt",
            prose,
          ),
        ];
      }),
    ],
  },
  {
    name: "compare",
    title: { zh: "两栏对比", en: "Two columns" },
    blocks: ({ say, blank }) => [
      ...heading(
        blank("一句话说出两边差在哪", "Say in one sentence how the two sides differ"),
        blank("左边是现在，右边是以后", "Now on the left, later on the right"),
      ),
      plate("left-bg", [56, 140, 412, 324], "#bg2"),
      words("left-head", say("现在", "Now"), [80, 160, 364, 26], "@body, 16pt, bold, #tx2"),
      words(
        "left-body",
        spaced([
          blank("第一个问题", "First problem"),
          blank("第二个问题", "Second problem"),
          blank("第三个问题", "Third problem"),
        ]),
        [80, 204, 364, 236],
        "@body, 14pt",
        prose,
      ),
      plate("right-bg", [492, 140, 412, 324], "#accent1"),
      words("right-head", say("以后", "Later"), [516, 160, 364, 26], "@body, 16pt, bold, #bg1"),
      words(
        "right-body",
        spaced([
          blank("第一个变化", "First change"),
          blank("第二个变化", "Second change"),
          blank("第三个变化", "Third change"),
        ]),
        [516, 204, 364, 236],
        "@body, 14pt, #bg1",
        prose,
      ),
    ],
  },
  {
    name: "columns",
    title: { zh: "三栏", en: "Three columns" },
    blocks: ({ blank }) => [
      ...heading(
        blank("一句话说出这三件事合起来的意思", "Say in one sentence what the three add up to"),
        blank("三件并列的事，一栏一件", "Three things side by side, one per column"),
      ),
      ...[
        blank("第一件事", "First thing"),
        blank("第二件事", "Second thing"),
        blank("第三件事", "Third thing"),
      ].flatMap((head, k) => {
        const n = k + 1,
          x = 56 + k * 288;
        return [
          plate(`c${n}-bg`, [x, 140, 272, 324], "#bg2"),
          words(`c${n}-num`, `${n}`, [x + 20, 160, 232, 40], "@figure"),
          words(`c${n}-head`, head, [x + 20, 212, 232, 26], "@body, 16pt, bold"),
          words(
            `c${n}-body`,
            blank(
              "用两三句话说清这件事做什么、谁来做、做完有什么不同。",
              "Two or three sentences: what it is, who does it, and what is different when it is done.",
            ),
            [x + 20, 248, 232, 196],
            "@body, 14pt",
            prose,
          ),
        ];
      }),
    ],
  },
  {
    name: "chart",
    title: { zh: "图表加结论", en: "Chart and point" },
    blocks: ({ say, blank }) => {
      const [before, after] = [say("去年", "Last year"), say("今年", "This year")],
        sums = blank([
          [8, 9],
          [9, 11],
          [10, 14],
          [11, 16],
        ]);
      return [
        ...heading(
          blank("一句话说出图里最该看的那个变化", "Say in one sentence which change to look at"),
          blank("单位写在这里", "Unit goes here"),
        ),
        {
          id: "chart",
          bbox: [56, 132, 560, 340],
          st: "10pt, #tx2",
          chart: {
            type: "bar",
            series: [
              { value: before, fill: "#66tx2" },
              { value: after, fill: "#accent1" },
            ],
            legend: { show: true, position: "bottom" },
            data: {
              table: [
                [say("季度", "Quarter"), before, after],
                ...[
                  say("一季度", "Q1"),
                  say("二季度", "Q2"),
                  say("三季度", "Q3"),
                  say("四季度", "Q4"),
                ].map((quarter, k) => [quarter, ...sums[k]!]),
              ],
            },
          },
        },
        words("fig", "+32%", [648, 152, 256, 44], "@figure"),
        words(
          "fig-head",
          blank("这个数是什么", "What this number is"),
          [648, 202, 256, 20],
          "@label",
        ),
        words(
          "fig-body",
          blank(
            "用一两句话说这个变化从哪里来，对这份提案意味着什么。",
            "One or two sentences: where the change comes from and what it means for this proposal.",
          ),
          [648, 232, 256, 120],
          "@body, 14pt",
          prose,
        ),
      ];
    },
  },
  {
    name: "picture",
    title: { zh: "图片加说明", en: "Picture and text" },
    photo: true,
    blocks: ({ blank, photo }) => [
      { id: "photo", image: photo, bbox: [0, 0, 480, 540], fill: "#tx2" },
      words(
        "title",
        blank("一句话说这张图要让人看见什么", "Say what to see in this picture"),
        [528, 152, 376, 72],
        "@title",
      ),
      words(
        "body",
        blank(
          "用两三句话写图里看不出来的那部分：在哪里、什么时候、结果怎么样。",
          "Two or three sentences on what the picture does not show: where, when, and how it turned out.",
        ),
        [528, 240, 376, 120],
        "@body, 14pt",
        prose,
      ),
      words(
        "source",
        blank("图片来源写在这里", "Picture source goes here"),
        [528, 372, 376, 18],
        "@small",
      ),
    ],
  },
];

const right = (text: string): Raw => ({ text, alignment: "right" });
const priced = (cells: string[], more: Raw = {}): Raw => ({
  tr: cells.map((text, k) => (k ? right(text) : text)),
  ...more,
});

export const COMPONENTS: readonly Component[] = [
  {
    name: "text-box",
    title: { zh: "文字盒", en: "Text box" },
    block: ({ blank }) => ({
      id: "text-box",
      group: [
        plate("text-box-bg", [56, 140, 412, 180], "#bg2"),
        words("text-box-head", blank("小标题", "Heading"), [76, 158, 372, 26], "@body, 16pt, bold"),
        words(
          "text-box-body",
          blank(
            "用两三句话写清一件事。字多了就把框拉大，或者拆成两个。",
            "Two or three sentences on one thing. If the text grows, make the box larger or split it in two.",
          ),
          [76, 192, 372, 110],
          "@body, 14pt",
          prose,
        ),
      ],
    }),
  },
  {
    name: "number-card",
    title: { zh: "数字卡", en: "Number card" },
    block: ({ blank }) => ({
      id: "number-card",
      group: [
        plate("number-card-bg", [56, 140, 272, 180], "#bg2"),
        plate("number-card-bar", [56, 140, 272, 4], "#accent1"),
        words("number-card-fig", "12", [76, 164, 232, 60], "@figure, 44pt"),
        words(
          "number-card-head",
          blank("这个数是什么", "What this number is"),
          [76, 232, 232, 20],
          "@label",
        ),
        words(
          "number-card-body",
          blank("一句话写它从哪里来。", "One sentence on where it comes from."),
          [76, 258, 232, 44],
          "@body",
          prose,
        ),
      ],
    }),
  },
  {
    name: "timeline",
    title: { zh: "时间线", en: "Timeline" },
    block: ({ say, blank }) => ({
      id: "timeline",
      group: [
        {
          id: "timeline-line",
          line: "0,0->848,0",
          bbox: [56, 236, 848, 0],
          stroke: "#tx2",
          line_width: 1.5,
        },
        ...(
          [
            [say("1 月", "January"), say("确认方案", "Agree the plan")],
            [say("2 月", "February"), say("小范围试", "Run a small trial")],
            [say("3 月", "March"), say("按结果改", "Adjust to results")],
            [say("4 月", "April"), say("全面铺开", "Roll out fully")],
          ] as const
        ).flatMap(([when, what], k) => {
          const n = k + 1,
            x = 56 + k * 216;
          return [
            { id: `timeline-dot${n}`, circle: "", bbox: [x, 229, 14, 14], fill: "#accent1" },
            words(`timeline-when${n}`, when, [x, 194, 200, 22], "@body, 14pt, bold, #accent1"),
            words(`timeline-what${n}`, what, [x, 260, 200, 24], "@body, 16pt, bold"),
            words(
              `timeline-more${n}`,
              blank("写这一步交出什么", "What this step delivers"),
              [x, 288, 200, 40],
              "@body",
              prose,
            ),
          ];
        }),
      ],
    }),
  },
  {
    name: "process",
    title: { zh: "流程", en: "Process" },
    block: ({ say, blank }) => ({
      id: "process",
      group: [
        say("了解", "Learn"),
        say("设计", "Design"),
        say("试行", "Pilot"),
        say("推广", "Roll out"),
      ].flatMap((name, k) => {
        const n = k + 1,
          x = 56 + k * 214;
        return [
          {
            id: `process-step${n}`,
            [k ? "chevron" : "home_plate"]: name,
            bbox: [x, 180, 206, 64],
            tip_depth: 0.1,
            fill: k ? "#bg2" : "#accent1",
            st: `@body, 16pt, bold, ${k ? "#tx1" : "#bg1"}`,
            alignment: "center",
            v_alignment: "center",
          },
          words(
            `process-more${n}`,
            blank("写这一步做什么、谁负责", "What happens here and who leads it"),
            [x + 8, 260, 182, 44],
            "@body",
            prose,
          ),
        ];
      }),
    }),
  },
  {
    name: "price-table",
    title: { zh: "报价表", en: "Price table" },
    block: ({ say, blank }) => ({
      id: "price-table",
      bbox: [56, 140, 848, 220],
      col_widths: [368, 160, 160, 160],
      row_heights: [44, 44, 44, 44, 44],
      st: "@body, 14pt",
      v_alignment: "center",
      bw_bottom: 0.75,
      stroke: "#40tx2",
      table: [
        priced(
          [
            say("项目", "Item"),
            say("数量", "Quantity"),
            say("单价（元）", "Unit price (CNY)"),
            say("小计（元）", "Subtotal (CNY)"),
          ],
          { fill: "#accent1", st: "bold, #bg1" },
        ),
        priced([blank("第一项服务", "First service"), "1", "80,000", "80,000"]),
        priced([blank("第二项服务", "Second service"), "3", "20,000", "60,000"]),
        priced([blank("第三项服务", "Third service"), "12", "5,000", "60,000"]),
        priced([say("合计", "Total"), "", "", "200,000"], { fill: "#bg2", st: "bold" }),
      ],
    }),
  },
  {
    name: "quote",
    title: { zh: "引语", en: "Quote" },
    block: ({ blank }) => ({
      id: "quote",
      group: [
        plate("quote-bar", [56, 176, 4, 138], "#accent1"),
        words(
          "quote-words",
          blank(
            "把客户或专家说过的一句原话放在这里，一字不改。两行以内最好读，再长就只留最要紧的那半句。",
            "Put one sentence a client or an expert said here, word for word. Two lines read best.",
          ),
          [84, 176, 760, 92],
          "@body, 24pt",
          { ...flush, line_spacing: 1.4 },
        ),
        words(
          "quote-who",
          blank("姓名，职务，什么时候在哪里说的", "Name, title, when and where it was said"),
          [84, 290, 760, 24],
          "@body, 14pt, #tx2",
        ),
      ],
    }),
  },
];

const inked = (accent: Theme): Look["styles"] => ({
  title: "tx1",
  subtitle: "tx2",
  body: "tx1",
  label: accent,
  figure: accent,
  small: "tx2",
});

export const LOOKS: readonly Look[] = [
  {
    name: "green",
    title: { zh: "墨绿", en: "Green" },
    styles: inked("accent1"),
    colors: {
      tx1: "#1F2328",
      bg1: "#FFFFFF",
      tx2: "#5B6470",
      bg2: "#F2F4F1",
      accent1: "#2F6B4F",
      accent2: "#C9A227",
      accent3: "#4E7CA8",
      accent4: "#B5523B",
      accent5: "#7A8F3A",
      accent6: "#6B5B95",
      hlink: "#2F6B4F",
      folHlink: "#6B5B95",
    },
  },
  {
    name: "navy",
    title: { zh: "深蓝", en: "Navy" },
    styles: inked("accent1"),
    colors: {
      tx1: "#1B2430",
      bg1: "#FFFFFF",
      tx2: "#566272",
      bg2: "#EEF2F7",
      accent1: "#1F4E79",
      accent2: "#E08A3C",
      accent3: "#3E8E9C",
      accent4: "#B4443C",
      accent5: "#6E8B3D",
      accent6: "#7A5C99",
      hlink: "#1F4E79",
      folHlink: "#7A5C99",
    },
  },
  {
    name: "mono",
    title: { zh: "黑白", en: "Black and white" },
    styles: inked("accent2"),
    colors: {
      tx1: "#1A1A1A",
      bg1: "#FFFFFF",
      tx2: "#5E5E5E",
      bg2: "#F3F3F3",
      accent1: "#262626",
      accent2: "#C8372D",
      accent3: "#7F7F7F",
      accent4: "#A65E2E",
      accent5: "#5C7A4A",
      accent6: "#4A6078",
      hlink: "#C8372D",
      folHlink: "#4A6078",
    },
  },
];
