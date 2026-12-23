// MARVIN's face and the event symbols, drawn here so nothing has to load from the internet.
const NS = 'http://www.w3.org/2000/svg';
const shape = (tag, props, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
};

const SYMBOLS = {
  follow: 'M12 21C5 15 2 12 2 8a5 5 0 0 1 10-2 5 5 0 0 1 10 2c0 4-3 7-10 13z',
  sub: 'M12 2l3 7 7 .6-5.4 4.7L18.3 22 12 17.9 5.7 22l1.7-7.7L2 9.6 9 9z',
  gift: 'M11 7H8a2.5 2.5 0 1 1 3-3zm2 0h3a2.5 2.5 0 1 0-3-3zM3 8h8v5H3zm10 0h8v5h-8zM4 14h7v8H4zm9 0h7v8h-7z',
  cheer: 'M12 1l8 12-8 4-8-4zM4 15.5l8 4 8-4L12 23z',
  raid: 'M8 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm8.5 0a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7zM1 20c0-5 3-7 7-7s7 2 7 7zm16 0c0-3-.8-5-2-6.3C19.5 13 23 15 23 20z',
  reward: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 4.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11z',
  host: 'M2 6l5.5 4L12 3l4.5 7L22 6l-2 11H4zM4 19h16v2.500H4z',
  mod: 'M12 2l9 3v7c0 5-4 8.5-9 10-5-1.5-9-5-9-10V5z',
  vip: 'M6 3h12l4 6-10 13L2 9z',
  play: 'M6 3l15 9-15 9z',
  pause: 'M5 3h5v18H5zM14 3h5v18h-5z',
  yes: 'M9.5 20L2 12.5 5 9.500l4.5 4.500L19 4.500l3 3z',
  no: 'M5 2l7 7 7-7 3 3-7 7 7 7-3 3-7-7-7 7-3-3 7-7-7-7z',
  wait: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.5 4h3v5.500l4 2.5-1.5 2.5-5.5-3.500z',
};
SYMBOLS.resub = SYMBOLS.sub;
SYMBOLS.ending = SYMBOLS.follow;

export const symbol = (kind) => shape('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, shape('path', { d: SYMBOLS[kind], fill: 'currentColor' }));

/** The face. `kind` also puts an event symbol on his screen, hidden until the page's CSS shows it. */
export function face({ mood = '', kind } = {}) {
  const eye = (x) => shape('g', {},
    shape('rect', { class: 'ball', x, y: 43, width: 17, height: 28, rx: 8 }),
    shape('ellipse', { class: 'cheek', cx: x + 8.5, cy: 74, rx: 15, ry: 17 }),
    shape('rect', { class: 'lid', x: x - 3, y: 38, width: 23, height: 35 }),
    shape('rect', { class: 'blink', x: x - 3, y: 38, width: 23, height: 32 }));
  const twice = (tag, props) => [shape(tag, { ...props, class: 'shell' }), shape(tag, { ...props, class: 'shade' })];
  const svg = shape('svg', { viewBox: '0 0 120 112', class: 'face', 'aria-hidden': 'true' },
    ...twice('path', { d: 'M79 20l3-13 14-5 2.5 5.500L86 12l-2 8z' }), // a slightly bent antenna
    ...twice('rect', { x: 0, y: 46, width: 14, height: 28, rx: 5 }), ...twice('rect', { x: 106, y: 46, width: 14, height: 28, rx: 5 }),
    shape('rect', { class: 'shell', x: 6, y: 16, width: 108, height: 96, rx: 22 }),
    shape('rect', { class: 'glass', x: 16, y: 26, width: 88, height: 66, rx: 15 }),
    shape('g', { class: 'eyes' }, eye(34), eye(69), shape('rect', { class: 'mouth', x: 53, y: 78, width: 14, height: 4, rx: 2 })));
  if (kind) svg.append(shape('g', { transform: 'translate(35 34) scale(2.08)' }, shape('path', { class: 'symbol', d: SYMBOLS[kind] })));
  svg.dataset.mood = mood;
  return svg;
}
