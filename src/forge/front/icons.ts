const dots = (...at: readonly (readonly [number, number])[]) => at.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.2" fill="currentColor" stroke="none"/>`).join("");

const SHAPES = {
  undo: '<path d="M4 8h8a4 4 0 0 1 0 8H8M4 8l3.5-3.5M4 8l3.5 3.5"/>',
  redo: '<path d="M16 8H8a4 4 0 0 0 0 8h4M16 8l-3.5-3.5M16 8l-3.5 3.5"/>',
  caret: '<path d="m4.5 7.5 5.5 5.5 5.5-5.5"/>',
  play: '<path d="M6 4.3v11.4l9.5-5.7z"/>',
  ask: '<path d="M9.2 14.3H3.5l1-2.4A5.6 5.6 0 1 1 14.3 7"/><path d="M12.9 9.3a3.9 3.9 0 1 1-1.8 7.3l-1.9.4.5-1.8a3.9 3.9 0 0 1 3.2-5.9z"/>',
  aim: '<path d="m4.5 4.5 11.5 4.2-5 2.3-2.3 5z"/>',
  up: '<path d="M10 16V4.5M5 9.5l5-5 5 5"/>',
  comment: '<path d="M4 16.2V10a6.1 6.1 0 1 1 6.1 6.2z"/>',
  plus: '<path d="M10 4v12M4 10h12"/>',
  minus: '<path d="M4 10h12"/>',
  more: dots([5, 10], [10, 10], [15, 10]),
  tick: '<path d="m4 10.5 4 4 8-9"/>',
  close: '<path d="m5 5 10 10M15 5 5 15"/>',
  next: '<path d="m7.5 4.5 5.5 5.5-5.5 5.5"/>',
  sliders: '<path d="M3 7h7.5M15 7h2M3 13h2M9.5 13H17"/><circle cx="12.7" cy="7" r="2.1"/><circle cx="7.3" cy="13" r="2.1"/>',
  export: '<path d="M10 3.5v9M6.5 9.2l3.5 3.5 3.5-3.5M3.5 13v1.8a1.7 1.7 0 0 0 1.7 1.7h9.6a1.7 1.7 0 0 0 1.7-1.7V13"/>',
  eye: '<path d="M2.5 10S5 4.8 10 4.8 17.5 10 17.5 10 15 15.2 10 15.2 2.5 10 2.5 10z"/><circle cx="10" cy="10" r="2.3"/>',
  eyeClosed: '<path d="M3 3l14 14M8 5.2A8 8 0 0 1 17.5 10a10 10 0 0 1-1.9 2.6M5.2 6.6A10 10 0 0 0 2.5 10a8 8 0 0 0 10.6 4.2M8.6 8.6a2 2 0 0 0 2.8 2.8"/>',
  clock: '<path d="M4 6.2A7 7 0 1 1 3 10M3.5 3v3.5H7M10 6.5V10l2.5 1.8"/>',
  warning: `<circle cx="10" cy="10" r="7"/><path d="M10 6.3v4.5"/>${dots([10, 13.5])}`,
  globe: '<circle cx="10" cy="10" r="7"/><path d="M3 10h14M10 3c2.3 2.2 2.3 11.8 0 14M10 3c-2.3 2.2-2.3 11.8 0 14"/>',
  rail: '<rect x="3" y="4" width="14" height="12" rx="2.2"/><path d="M7.7 4v12"/>',
  window: '<rect x="6.5" y="3.5" width="10.5" height="8" rx="1.8"/><path d="M13.5 14.5V15a1.7 1.7 0 0 1-1.7 1.7H4.7A1.7 1.7 0 0 1 3 15v-4.5a1.7 1.7 0 0 1 1.5-1.7"/>',
  bold: '<path d="M6.5 4.3h4.3a2.8 2.8 0 0 1 0 5.6H6.5zM6.5 9.9h5.1a2.9 2.9 0 0 1 0 5.8H6.5z"/>',
  italic: '<path d="M8.5 4.3h5M6.5 15.7h5M11.2 4.3 8.8 15.7"/>',
  underline: '<path d="M6 3.5v5.7a4 4 0 0 0 8 0V3.5M5 16.5h10"/>',
  superscript: '<path d="m3.5 6.5 7.5 9M11 6.5l-7.5 9M13.7 5.3a1.6 1.6 0 1 1 2.7 1.2L13.7 9h3.1"/>',
  link: '<path d="M8.3 11.7a3 3 0 0 0 4.3 0l3-3a3 3 0 0 0-4.3-4.3l-1 1M11.7 8.3a3 3 0 0 0-4.3 0l-3 3a3 3 0 0 0 4.3 4.3l1-1"/>',
} as const;
export type IconName = keyof typeof SHAPES;

export function icon(name: IconName): SVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("class", `fe-i fe-i-${name}`);
  svg.innerHTML = SHAPES[name];
  return svg;
}
