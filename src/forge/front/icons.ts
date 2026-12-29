const dots = (...at: readonly (readonly [number, number])[]) =>
  at
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.2" fill="currentColor" stroke="none"/>`)
    .join("");

const SHAPES = {
  undo: '<path d="M4 8h8a4 4 0 0 1 0 8H8M4 8l3.5-3.5M4 8l3.5 3.5"/>',
  redo: '<path d="M16 8H8a4 4 0 0 0 0 8h4M16 8l-3.5-3.5M16 8l-3.5 3.5"/>',
  caret: '<path d="m4.5 7.5 5.5 5.5 5.5-5.5"/>',
  play: '<path d="M6 4.3v11.4l9.5-5.7z"/>',
  ask: '<path d="M9.2 14.3H3.5l1-2.4A5.6 5.6 0 1 1 14.3 7"/><path d="M12.9 9.3a3.9 3.9 0 1 1-1.8 7.3l-1.9.4.5-1.8a3.9 3.9 0 0 1 3.2-5.9z"/>',
  aim: '<path d="m4.5 4.5 11.5 4.2-5 2.3-2.3 5z"/>',
  up: '<path d="M10 16V4.5M5 9.5l5-5 5 5"/>',
  comment: '<path d="M4 16.2V10a6.1 6.1 0 1 1 6.1 6.2z"/>',
  plus: '<path d="M10 4v12M3 10h14"/>',
  minus: '<path d="M3 10h14"/>',
  more: dots([5, 10], [10, 10], [15, 10]),
  tick: '<path d="m4 10.5 4 4 8-9"/>',
  back: '<path d="M12 4.5 6.5 10l5.5 5.5"/>',
  close: '<path d="m5 5 10 10M15 5 5 15"/>',
  next: '<path d="m7.5 4.5 5.5 5.5-5.5 5.5"/>',
  sliders:
    '<path d="M3 7h7.5M15 7h2M3 13h2M9.5 13H17"/><circle cx="12.7" cy="7" r="2.1"/><circle cx="7.3" cy="13" r="2.1"/>',
  export:
    '<path d="M10 3.5v9M6.5 9.2l3.5 3.5 3.5-3.5M3.5 13v1.8a1.7 1.7 0 0 0 1.7 1.7h9.6a1.7 1.7 0 0 0 1.7-1.7V13"/>',
  eye: '<path d="M2.5 10S5 4.8 10 4.8 17.5 10 17.5 10 15 15.2 10 15.2 2.5 10 2.5 10z"/><circle cx="10" cy="10" r="2.3"/>',
  eyeClosed:
    '<path d="M3 3l14 14M8 5.2A8 8 0 0 1 17.5 10a10 10 0 0 1-1.9 2.6M5.2 6.6A10 10 0 0 0 2.5 10a8 8 0 0 0 10.6 4.2M8.6 8.6a2 2 0 0 0 2.8 2.8"/>',
  clock: '<path d="M4 6.2A7 7 0 1 1 3 10M3.5 3v3.5H7M10 6.5V10l2.5 1.8"/>',
  warning: `<circle cx="10" cy="10" r="7"/><path d="M10 6.3v4.5"/>${dots([10, 13.5])}`,
  globe:
    '<circle cx="10" cy="10" r="7"/><path d="M3 10h14M10 3c2.3 2.2 2.3 11.8 0 14M10 3c-2.3 2.2-2.3 11.8 0 14"/>',
  rail: '<path class="fe-pane" d="M5.2 4h2.5v12H5.2A2.2 2.2 0 0 1 3 13.8V6.2A2.2 2.2 0 0 1 5.2 4z"/><rect x="3" y="4" width="14" height="12" rx="2.2"/><path d="M7.7 4v12"/>',
  window:
    '<rect x="6.5" y="3.5" width="10.5" height="8" rx="1.8"/><path d="M13.5 14.5V15a1.7 1.7 0 0 1-1.7 1.7H4.7A1.7 1.7 0 0 1 3 15v-4.5a1.7 1.7 0 0 1 1.5-1.7"/>',
  bold: '<path d="M6.5 4.3h4.3a2.8 2.8 0 0 1 0 5.6H6.5zM6.5 9.9h5.1a2.9 2.9 0 0 1 0 5.8H6.5z"/>',
  italic: '<path d="M8.5 4.3h5M6.5 15.7h5M11.2 4.3 8.8 15.7"/>',
  underline: '<path d="M6 3.5v5.7a4 4 0 0 0 8 0V3.5M5 16.5h10"/>',
  superscript: '<path d="m3.5 6.5 7.5 9M11 6.5l-7.5 9M13.7 5.3a1.6 1.6 0 1 1 2.7 1.2L13.7 9h3.1"/>',
  link: '<path d="M8.3 11.7a3 3 0 0 0 4.3 0l3-3a3 3 0 0 0-4.3-4.3l-1 1M11.7 8.3a3 3 0 0 0-4.3 0l-3 3a3 3 0 0 0 4.3 4.3l1-1"/>',
  lock: '<rect x="4.5" y="9" width="11" height="7.5" rx="2"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/>',
  words: '<path d="M4.5 6V4.5h11V6M10 4.5v11.5M8.2 16h3.6"/>',
  square: '<rect x="3.8" y="3.8" width="12.4" height="12.4" rx="1.6"/>',
  grid: '<rect x="3.5" y="3.5" width="5.3" height="5.3" rx="1.2"/><rect x="11.2" y="3.5" width="5.3" height="5.3" rx="1.2"/><rect x="3.5" y="11.2" width="5.3" height="5.3" rx="1.2"/><rect x="11.2" y="11.2" width="5.3" height="5.3" rx="1.2"/>',
  notes: '<path d="M4 5h12M4 9h12M4 13h7"/>',
  screen:
    '<path d="M3.5 7V5A1.5 1.5 0 0 1 5 3.5h2M13 3.5h2A1.5 1.5 0 0 1 16.5 5v2M16.5 13v2a1.5 1.5 0 0 1-1.5 1.5h-2M7 16.5H5A1.5 1.5 0 0 1 3.5 15v-2"/>',
  keyboard: '<rect x="2.5" y="5" width="15" height="10" rx="2.2"/><path d="M6.5 12.2h7"/>',
  component:
    '<path d="M10 2.8 12.5 5.3 10 7.8 7.5 5.3zM10 12.2l2.5 2.5-2.5 2.5-2.5-2.5zM5.3 7.5 7.8 10l-2.5 2.5L2.8 10zM14.7 7.5l2.5 2.5-2.5 2.5-2.5-2.5z"/>',
  image:
    '<rect x="3.5" y="3.5" width="13" height="13" rx="2.5"/><circle cx="7.8" cy="7.8" r="1.2"/><path d="m4 14.5 3.7-3.3 2.6 2.2 2.9-3 3.3 3"/>',
  table:
    '<rect x="3.5" y="4" width="13" height="12" rx="2"/><path d="M3.5 8h13M3.5 12h13M8 4v12"/>',
  chart: '<path d="M4 16.5h12.5M6 13.5V10M10 13.5V5M14 13.5V8"/>',
  down: '<path d="M10 4v11.5M5 10.5l5 5 5-5"/>',
  copy: '<path d="M6.9 8.8a1.9 1.9 0 0 1 1.9-1.9h6.2a1.9 1.9 0 0 1 1.9 1.9V15a1.9 1.9 0 0 1-1.9 1.9H8.8A1.9 1.9 0 0 1 6.9 15zM13.1 6.9V3.1h-10v10h3.8"/>',
  bin: '<path d="M4 5.8h12M8 5.5V4h4v1.5M5.5 6l.7 10h7.6l.7-10"/>',
  alignLeft: '<path d="M3.1 2.5v15M6.3 5.6h9.3v3.1H6.3zM6.3 11.9h5.6V15H6.3z"/>',
  alignCentreX: '<path d="M10 2.5v3.1M10 8.8v3.1M10 15v2.5M5 5.6h10v3.1H5zM6.9 11.9h6.2V15H6.9z"/>',
  alignRight: '<path d="M16.9 2.5v15M4.4 5.6h9.3v3.1H4.4zM8.1 11.9h5.6V15H8.1z"/>',
  alignTop: '<path d="M2.5 3.1h15M5.6 6.3v9.3h3.1V6.3zM11.9 6.3v5.6H15V6.3z"/>',
  alignCentreY: '<path d="M2.5 10h3.1M8.8 10h3.1M15 10h2.5M5.6 5v10h3.1V5zM11.9 6.9v6.2H15V6.9z"/>',
  alignBottom: '<path d="M2.5 16.9h15M5.6 4.4v9.3h3.1V4.4zM11.9 8.1v5.6H15V8.1z"/>',
  spreadX: '<path d="M3.1 3.1v13.8M16.9 3.1v13.8M8.4 6.3h3.2v7.5H8.4z"/>',
  spreadY: '<path d="M3.1 3.1h13.8M3.1 16.9h13.8M6.3 8.4h7.5v3.2H6.3z"/>',
  rect: '<rect x="3.5" y="4.5" width="13" height="11" rx="2"/>',
  round: '<rect x="3.5" y="4.5" width="13" height="11" rx="5"/>',
  oval: '<circle cx="10" cy="10" r="6.5"/>',
  list: `<path d="M8 5h8.5M8 10h8.5M8 15h8.5"/>${dots([4, 5], [4, 10], [4, 15])}`,
  wordsLeft: '<path d="M3.5 5h13M3.5 10h8M3.5 15h11"/>',
  wordsCentre: '<path d="M3.5 5h13M6 10h8M4.5 15h11"/>',
  wordsRight: '<path d="M3.5 5h13M8.5 10h8M5.5 15h11"/>',
  corner: '<path d="M4 16V9.5A5.5 5.5 0 0 1 9.5 4H16"/>',
  solid: '<path d="M3 10h14"/>',
  dashes: '<path d="M3 10h2.6M8.7 10h2.6M14.4 10H17"/>',
  dots: dots([3, 10], [6.5, 10], [10, 10], [13.5, 10], [17, 10]),
} as const;
export type IconName = keyof typeof SHAPES;

export function icon(name: IconName): SVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("class", `fe-i fe-i-${name}`);
  svg.innerHTML = SHAPES[name];
  return svg;
}
