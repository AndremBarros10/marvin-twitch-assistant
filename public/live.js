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

/** Black or white, whichever reads better on this colour. */
export function inkOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18 ? '#14110f' : '#ffffff';
}

/** Viewers pick their own name colour, and many are too dark for a dark background. Lighten those. */
export function readable(hex) {
  if (!hex) return 'var(--accent)';
  let c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  while (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] < 130) c = c.map((v) => Math.min(255, v + (255 - v) * 0.12 + 1));
  return `rgb(${c.map(Math.round).join(', ')})`;
}
