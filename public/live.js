// Shared by the dashboard and the overlays: a socket that reconnects by itself, and safe DOM building.
export function connect(handlers) {
  const open = () => {
    const ws = new WebSocket(`ws://${location.host}`);
    ws.onopen = () => handlers.online?.(true);
    ws.onmessage = (e) => { const m = JSON.parse(e.data); handlers[m.type]?.(m.data); };
    ws.onclose = () => { handlers.online?.(false); setTimeout(open, 2000); };
  };
  open();
}

/** Text always goes in as text, never as HTML, so nothing a viewer types can run. */
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else if (k === 'style') for (const [p, x] of Object.entries(v)) n.style.setProperty(p, x);
    else if (k in n && k !== 'list') n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return n;
}

export const messageParts = (m) => (m.parts?.length ? m.parts : [{ text: m.text }]).map((p) => (p.emote
  ? el('img', { class: 'emote', alt: p.text, src: `https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(p.emote)}/default/dark/2.0` })
  : p.text));

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (c) => c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);

/** Black or white, whichever reads better on this colour. */
export const inkOn = (hex) => (luminance(rgb(hex)) > 0.182 ? '#050505' : '#ffffff');

/** Viewers pick their own name colour, and many are too dark for a dark background. Lighten those. */
export function readable(hex, light = 0.36) {
  if (!hex) return 'var(--accent-lit)';
  let c = rgb(hex);
  while (luminance(c) < light) c = c.map((v) => Math.min(255, v + (255 - v) * 0.08 + 1));
  return `rgb(${c.map(Math.round).join(', ')})`;
}

/** Put the streamer's own colour on the page. */
export function paint(accent, { style } = document.documentElement) {
  style.setProperty('--accent', accent);
  style.setProperty('--ink', inkOn(accent));
  style.setProperty('--accent-lit', readable(accent, 0.3));
}

/** MARVIN posts from the streamer's account and signs his lines. Show those as his. */
const SIGNED = '[MARVIN] ';
export function author(m) {
  if (!m.roles?.broadcaster || !m.text.startsWith(SIGNED)) return { marvin: false, name: m.name, parts: m.parts };
  const [first, ...rest] = m.parts?.length ? m.parts : [{ text: m.text }];
  return { marvin: true, name: 'MARVIN', parts: [{ ...first, text: first.text.slice(SIGNED.length) }, ...rest] };
}
