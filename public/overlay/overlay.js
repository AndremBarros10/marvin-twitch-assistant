import { author, connect, el, messageParts, paint, readable } from '/live.js';
import { face, symbol } from '/face.js';

const page = location.pathname.split('/').pop();
const root = document.getElementById('root');
let state = null;
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const fill = () => el('i', { class: 'fill' });
const setFill = (node, f) => node.style.setProperty('--f', Math.round(Math.min(1, Math.max(0, f)) * 1000) / 10);

/** Make text smaller until it fits, down to `min` pixels. */
function fit(node, max, min, fits) {
  for (let px = max; px >= min; px -= 2) { node.style.fontSize = `${px}px`; if (fits()) return; }
}

/** Shows one group at a time and moves on every 8 seconds, for when not everything fits. */
function pager() {
  let pages = []; let at = 0;
  const show = (i) => { at = i; pages.forEach((p, n) => p.classList.toggle('on', n === at)); };
  setInterval(() => { if (pages.length > 1) show((at + 1) % pages.length); }, 8000);
  return (nodes, first) => {
    pages = nodes.map((n) => el('div', { class: 'page' }, n));
    root.replaceChildren(...pages);
    show(Math.max(0, Math.min(first ?? at, pages.length - 1)));
  };
}

const pages = {
  alerts() {
    root.className = 'alerts';
    const queue = [];
    let busy = false;
    const words = (a) => {
      const i = a.user ? a.text.indexOf(a.user) : -1;
      if (i < 0) return [a.text];
      return [a.text.slice(0, i), el('span', { class: i ? 'user' : 'user first' }, a.user), a.text.slice(i + a.user.length)];
    };
    const next = () => {
      const a = queue.shift();
      if (!a) { busy = false; return; }
      busy = true;
      const box = el('div', { class: 'alert' }, face({ kind: a.kind }),
        el('div', { class: 'clip' }, el('div', { class: 'words' }, el('div', { class: 'line' }, ...words(a)), a.message && el('div', { class: 'msg' }, a.message))));
      root.replaceChildren(box);
      const name = box.querySelector('.first');
      if (name) fit(name, 62, 36, () => name.scrollWidth <= name.parentNode.clientWidth);
      chime(a.kind, state?.config.alerts.volume ?? 0.5);
      setTimeout(() => { box.classList.add('out'); setTimeout(() => { root.replaceChildren(); next(); }, 480); }, (state?.config.alerts.seconds ?? 6) * 1000);
    };
    return { state(s) { root.classList.toggle('plain', !s.config.persona.enabled); }, alert(a) { queue.push(a); if (queue.length > 30) queue.shift(); if (!busy) next(); } };
  },

  chat() {
    root.className = 'chat still';
    // A message that no longer fits is hidden whole, never sliced through the middle.
    const tidy = () => { for (const n of root.children) n.classList.toggle('cut', n.offsetTop < 0 && n !== root.lastChild); };
    const add = (m) => {
      if (m.verdict !== 'allow' || m.text.startsWith('!')) return;
      const by = author(m);
      const role = m.roles.broadcaster ? 'host' : m.roles.mod ? 'mod' : m.roles.vip ? 'vip' : m.roles.sub ? 'sub' : '';
      root.append(el('p', { 'data-id': m.id, 'data-at': m.at }, el('b', { class: by.name.length > 18 ? 'long' : '', style: { color: by.marvin ? 'var(--accent-lit)' : readable(m.color) } }, by.marvin ? face() : role && symbol(role), by.name), ...messageParts({ ...m, parts: by.parts })));
      while (root.children.length > 25) root.firstChild.remove();
      tidy();
    };
    // Quiet chat clears itself off the game.
    setInterval(() => {
      const fade = state?.config.theme.chatFade;
      for (const n of root.children) n.classList.toggle('old', Boolean(fade) && Date.now() - n.dataset.at > fade * 1000);
    }, 1000);
    root.addEventListener('load', tidy, true); // emotes arrive late and push messages up
    return {
      chat: add, 'chat-approve'(m) { add({ ...m, at: Date.now() }); },
      history(list) { root.replaceChildren(); list.slice(-15).forEach(add); },
      'chat-remove'(ids) { for (const n of [...root.children]) if (ids.includes(n.dataset.id)) n.remove(); tidy(); },
    };
  },

  goals() {
    const show = pager();
    let key = ''; let nodes = [];
    return { state(s) {
      const goals = s.config.goals.filter((g) => g.enabled && s.totals[g.metric] !== null);
      const now = JSON.stringify(goals);
      if (now !== key) { // built once, so the bars slide when a number changes
        key = now;
        nodes = goals.map((g) => el('div', { class: 'goal' }, el('div', { class: 'row' }, el('span', { class: 'label' }, g.label), el('span', { class: 'n' })), el('div', { class: 'gauge' }, fill())));
        show(Array.from({ length: Math.ceil(nodes.length / 3) }, (_, i) => el('div', {}, ...nodes.slice(i * 3, i * 3 + 3))));
      }
      goals.forEach((g, i) => {
        const n = s.totals[g.metric];
        nodes[i].querySelector('.n').replaceChildren(...(n >= g.target ? [symbol('yes'), String(n)] : [String(n), el('small', {}, ` / ${g.target}`)]));
        setFill(nodes[i].querySelector('.fill'), n / g.target);
      });
    } };
  },

  poll() {
    root.className = 'polls';
    const cards = new Map();
    const card = (id, title, opts) => {
      if (cards.has(id)) return cards.get(id);
      const rows = opts.map((o) => { const f = fill(); const n = el('span', { class: 'n' }); return { id: o.id, f, n, node: el('div', { class: 'choice' }, f, el('span', { class: 'name' }, o.title), n) }; });
      const foot = el('div', { class: 'foot' });
      const c = { rows, foot, node: el('div', { class: rows.length > 5 ? 'poll dense' : 'poll' }, el('h2', {}, title), foot, ...rows.map((r) => r.node)) };
      cards.set(id, c);
      root.append(c.node);
      return c;
    };
    const set = (c, value, foot, winners) => {
      const total = c.rows.reduce((n, r) => n + value(r.id), 0);
      c.foot.textContent = foot;
      for (const r of c.rows) {
        const f = total ? value(r.id) / total : 0;
        const won = Boolean(winners?.includes(r.id));
        setFill(r.f, f);
        r.n.textContent = `${Math.round(f * 100)}%`;
        r.node.classList.toggle('lost', Boolean(winners?.length) && !won);
        if (won && !r.node.classList.contains('win')) { r.node.classList.add('win'); r.node.prepend(symbol('yes')); }
      }
    };
    const draw = () => {
      const { poll: p, prediction: q } = state ?? {};
      for (const [id, c] of cards) if (id !== p?.id && id !== q?.id) { cards.delete(id); c.node.classList.add('out'); setTimeout(() => { c.node.remove(); size(); }, 320); }
      if (p) {
        const votes = (id) => p.choices.find((c) => c.id === id)?.votes ?? 0;
        const most = Math.max(...p.choices.map((c) => c.votes));
        set(card(p.id, p.title, p.choices), votes, p.done ? 'Poll closed' : `Vote in chat, ${clock(p.endsAt - Date.now())} left`, p.done && most > 0 ? p.choices.filter((c) => c.votes === most).map((c) => c.id) : null);
      }
      if (q) set(card(q.id, q.title, q.outcomes), (id) => q.outcomes.find((o) => o.id === id)?.points ?? 0, q.done ? (q.winner ? 'Result is in' : 'Cancelled, points refunded') : q.locked ? 'Predictions locked' : 'Predict in chat', q.winner ? [q.winner] : null);
      size();
    };
    // Ten outcomes, or a poll and a prediction together, shrink to stay inside the box.
    const size = () => {
      const tall = [...root.children].reduce((h, n) => h + n.offsetHeight + 8, -8);
      root.style.transform = tall > innerHeight ? `scale(${innerHeight / tall})` : '';
    };
    setInterval(() => { if (state?.poll) draw(); }, 1000);
    return { state: draw };
  },

  events() {
    const show = pager();
    let before = null;
    return { state(s) {
      const items = ['follow', 'sub', 'cheer', 'raid'].map((k) => [k, s.latest[k]]).filter(([, v]) => v);
      const key = JSON.stringify(items);
      if (key === before?.key) return;
      const changed = before && items.findIndex(([k, v]) => before.latest[k] !== v);
      before = { key, latest: s.latest };
      const nodes = items.map(([k, v]) => el('span', {}, symbol(k), el('b', {}, v)));
      const probe = el('div', { class: 'strip', style: { 'max-width': 'none', visibility: 'hidden' } }, ...nodes);
      root.replaceChildren(probe);
      const widths = nodes.map((n) => n.offsetWidth);
      const groups = []; let room = 0; let first;
      nodes.forEach((n, i) => {
        if (widths[i] > room) { groups.push([]); room = innerWidth - 12; }
        room -= widths[i];
        groups.at(-1).push(n);
        if (i === changed) first = groups.length - 1; // show the newest one straight away
      });
      show(groups.map((g) => el('div', { class: 'strip' }, ...g)), first);
    } };
  },

  marvin() {
    root.className = 'marvin';
    const bubble = el('div', { class: 'bubble' });
    const head = face();
    root.replaceChildren(head, bubble);
    let timer;
    return {
      state(s) { root.classList.toggle('hidden', !s.config.persona.enabled); root.classList.toggle('peek', !s.config.persona.idle); },
      marvin(m) {
        clearTimeout(timer);
        bubble.textContent = m.text;
        fit(bubble, /\S{20}/.test(m.text) ? 23 : 27, 18, () => bubble.scrollHeight <= bubble.clientHeight + 1);
        head.dataset.mood = m.mood;
        root.classList.add('talking');
        timer = setTimeout(() => { root.classList.remove('talking'); head.dataset.mood = ''; }, 4000 + Math.min(5000, m.text.length * 45));
      },
    };
  },

  camera() {
    root.className = 'camera';
    const plate = el('div', { class: 'plate' });
    root.replaceChildren(el('div', { class: 'hole' }), plate);
    return { state(s) { plate.textContent = s.config.theme.name || s.twitch.user || ''; } };
  },

  scene() {
    const asked = new URLSearchParams(location.search).get('type');
    const type = ['starting', 'brb', 'ending'].includes(asked) ? asked : 'brb';
    const head = face({ mood: { starting: '', brb: 'asleep', ending: 'happy' }[type], kind: { starting: 'play', brb: 'pause', ending: 'ending' }[type] });
    const who = el('div', { class: 'who' }); const title = el('h1'); const sub = el('div', { class: 'sub' }); const time = el('div', { class: 'clock' });
    const text = el('div', { class: 'text' }, who, title, sub, time);
    root.replaceChildren(head, text);
    const tick = () => {
      if (type !== 'starting') return;
      const left = (state?.countdownEndsAt ?? 0) - Date.now();
      time.textContent = !state?.countdownEndsAt ? '' : left > 0 ? clock(left) : 'Any moment now';
      time.classList.toggle('soon', left <= 0);
      head.dataset.mood = state?.countdownEndsAt && left < 60_000 ? 'awake' : ''; // he wakes up for the last minute
    };
    setInterval(tick, 250);
    return { state(s) {
      const c = s.config.scenes[type];
      root.className = s.config.persona.enabled ? 'scene' : 'scene plain'; // no personality: a plain symbol instead of his eyes
      who.textContent = s.config.theme.name || s.twitch.user || '';
      title.textContent = c.title;
      sub.textContent = c.subtitle;
      tick();
      fit(title, 148, 60, () => text.offsetHeight < 660);
      fit(sub, 50, 30, () => text.offsetHeight < 860);
    } };
  },
};

let audio;
function chime(kind, volume) {
  if (!volume) return;
  audio ??= new AudioContext();
  const notes = { follow: [523, 784], sub: [523, 659, 784], resub: [523, 659, 784, 1047], gift: [659, 784, 988, 1319], cheer: [988, 1319], raid: [392, 523, 659, 784, 1047], reward: [784, 659] }[kind] ?? [660];
  notes.forEach((f, i) => {
    const t = audio.currentTime + 0.05 + i * 0.12;
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = 'triangle';
    o.frequency.value = f;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(volume * 0.4, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.55);
  });
}

const h = pages[page]();
connect({ ...h, state(s) {
  state = s;
  paint(s.config.theme.accent);
  document.documentElement.style.setProperty('--opacity', s.config.theme.opacity);
  h.state?.(s);
} });
