import { connect, el, inkOn, messageParts, readable } from '/live.js';

const page = location.pathname.split('/').pop();
const root = document.getElementById('root');
let state = null;
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const bar = (f) => el('div', { class: 'bar' }, el('i', { style: { width: `${Math.min(100, Math.max(0, f * 100))}%` } }));

// Simple filled shapes, drawn here so nothing has to load from the internet.
const ICONS = {
  follow: 'M12 21C5 15 2 12 2 8a5 5 0 0 1 10-2 5 5 0 0 1 10 2c0 4-3 7-10 13z',
  sub: 'M12 2l3 7 7 .6-5.4 4.7L18.3 22 12 17.9 5.7 22l1.7-7.7L2 9.6 9 9z',
  gift: 'M11 7H8a2.5 2.5 0 1 1 3-3zm2 0h3a2.5 2.5 0 1 0-3-3zM3 8h8v5H3zm10 0h8v5h-8zM4 14h7v8H4zm9 0h7v8h-7z',
  cheer: 'M12 1l8 12-8 4-8-4zM4 15.5l8 4 8-4L12 23z',
  raid: 'M8 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm8.5 0a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7zM1 20c0-5 3-7 7-7s7 2 7 7zm16 0c0-3-.8-5-2-6.3C19.5 13 23 15 23 20z',
  reward: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 4.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11z',
};
ICONS.resub = ICONS.sub;
const icon = (kind) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', ICONS[kind]);
  path.setAttribute('fill', 'currentColor');
  svg.append(path);
  return svg;
};

const pages = {
  alerts() {
    root.className = 'alerts';
    const KIND = { follow: 'New follower', sub: 'New subscriber', resub: 'Resub', gift: 'Gifted subs', cheer: 'Bits', raid: 'Raid', reward: 'Channel points' };
    const queue = [];
    let busy = false;
    const next = () => {
      const a = queue.shift();
      if (!a) { busy = false; return; }
      busy = true;
      const box = el('div', { class: 'alert' }, el('div', { class: 'icon' }, icon(a.kind)),
        el('div', { class: 'words' }, el('div', { class: 'kind' }, KIND[a.kind]), el('div', { class: 'line' }, a.text), a.message && el('div', { class: 'msg' }, a.message)));
      root.replaceChildren(box);
      chime(a.kind, state?.config.alerts.volume ?? 0.5);
      setTimeout(() => { box.classList.add('out'); setTimeout(() => { root.replaceChildren(); next(); }, 380); }, (state?.config.alerts.seconds ?? 6) * 1000);
    };
    return { alert(a) { queue.push(a); if (queue.length > 30) queue.shift(); if (!busy) next(); } };
  },

  chat() {
    root.className = 'chat';
    const add = (m) => {
      if (m.verdict !== 'allow' || m.text.startsWith('!')) return;
      const role = m.roles.broadcaster ? 'HOST' : m.roles.mod ? 'MOD' : m.roles.vip ? 'VIP' : m.roles.sub ? 'SUB' : '';
      root.append(el('p', { 'data-id': m.id, 'data-at': m.at }, role && el('i', { class: 'role', style: { 'font-style': 'normal' } }, role), el('b', { style: { color: readable(m.color) } }, m.name), ...messageParts(m)));
      while (root.children.length > 25) root.firstChild.remove();
    };
    // Quiet chat clears itself off the game.
    setInterval(() => {
      const fade = state?.config.theme.chatFade;
      for (const n of root.children) n.classList.toggle('old', Boolean(fade) && Date.now() - n.dataset.at > fade * 1000);
    }, 1000);
    return {
      chat: add, 'chat-approve'(m) { add({ ...m, at: Date.now() }); },
      history(list) { root.replaceChildren(); list.slice(-15).forEach(add); },
      'chat-remove'(ids) { for (const n of [...root.children]) if (ids.includes(n.dataset.id)) n.remove(); },
    };
  },

  goals() {
    root.className = 'stack';
    return { state(s) {
      const goals = s.config.goals.filter((g) => g.enabled && s.totals[g.metric] !== null);
      root.replaceChildren(...(goals.length ? [el('div', { class: 'card' }, ...goals.map((g) => {
        const n = s.totals[g.metric];
        const done = n >= g.target;
        return el('div', { class: `opt${done ? ' reached' : ''}` }, el('div', { class: 'row' }, el('span', {}, g.label), done ? el('span', { class: 'n' }, `${n}, reached!`) : el('span', { class: 'n' }, `${n} `, el('i', {}, `/ ${g.target}`))), bar(n / g.target));
      }))] : []));
    } };
  },

  poll() {
    root.className = 'stack';
    const card = (title, opts, value, foot, winner) => {
      const total = opts.reduce((n, o) => n + value(o), 0);
      return el('div', { class: 'card' }, el('h2', {}, title), ...opts.map((o) => {
        const f = total ? value(o) / total : 0;
        return el('div', { class: `opt${winner === o.id ? ' win' : ''}` }, el('div', { class: 'row' }, el('span', {}, o.title), el('span', {}, `${Math.round(f * 100)}%`)), bar(f));
      }), el('small', {}, foot));
    };
    const draw = () => {
      const { poll: p, prediction: q } = state ?? {};
      root.replaceChildren(...[
        p && card(p.title, p.choices, (c) => c.votes, p.done ? 'Poll closed' : `Vote in chat, ${clock(p.endsAt - Date.now())} left`),
        q && card(q.title, q.outcomes, (o) => o.points, q.done ? (q.winner ? 'Result is in' : 'Cancelled, points refunded') : q.locked ? 'Predictions locked' : 'Predict in chat', q.winner),
      ].filter(Boolean));
    };
    setInterval(() => { if (state?.poll) draw(); }, 1000);
    return { state: draw };
  },

  events() {
    root.className = 'events';
    root.style.height = '60px';
    return { state(s) {
      const items = [['follow', s.latest.follow], ['sub', s.latest.sub], ['cheer', s.latest.cheer], ['raid', s.latest.raid]];
      root.replaceChildren(...items.filter(([, v]) => v).map(([k, v]) => el('span', {}, icon(k), v)));
    } };
  },

  marvin() {
    root.className = 'marvin';
    const text = el('span');
    const bubble = el('div', { class: 'bubble' }, text);
    const head = el('div', { class: 'head' }, el('div', { class: 'face' }, el('i'), el('i'), el('u')));
    root.replaceChildren(head, bubble);
    let timer;
    return {
      state(s) { root.classList.toggle('hidden', !s.config.persona.enabled); root.classList.toggle('peek', !s.config.persona.idle); },
      marvin(m) {
        clearTimeout(timer);
        text.textContent = m.text;
        head.dataset.mood = m.mood;
        root.classList.add('talking');
        timer = setTimeout(() => { root.classList.remove('talking'); head.dataset.mood = ''; }, 4000 + Math.min(5000, m.text.length * 45));
      },
    };
  },

  camera() {
    root.className = 'camera';
    const name = el('span');
    root.replaceChildren(el('div', { class: 'hole' }), el('div', { class: 'plate' }, name));
    return { state(s) { name.textContent = s.config.theme.name || s.twitch.user || ''; } };
  },

  scene() {
    const type = new URLSearchParams(location.search).get('type');
    root.className = 'scene';
    const time = el('div', { class: 'clock' });
    const tick = () => {
      if (type !== 'starting') return;
      const left = (state?.countdownEndsAt ?? 0) - Date.now();
      time.textContent = !state?.countdownEndsAt ? '' : left > 0 ? clock(left) : 'Any moment now';
    };
    setInterval(tick, 250);
    let last = '';
    return { state(s) {
      const c = s.config.scenes[type] ?? s.config.scenes.brb;
      const key = JSON.stringify([c, s.config.theme, s.twitch.user]);
      if (key !== last) {
        last = key;
        root.replaceChildren(el('div', { class: 'disc' }), el('div', { class: 'disc' }), el('div', { class: 'who' }, s.config.theme.name || s.twitch.user || ''), el('h1', {}, c.title), el('div', { class: 'sub' }, c.subtitle), type === 'starting' && time);
      }
      tick();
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
  document.documentElement.style.setProperty('--accent', s.config.theme.accent);
  document.documentElement.style.setProperty('--ink', inkOn(s.config.theme.accent));
  document.documentElement.style.setProperty('--opacity', s.config.theme.opacity);
  h.state?.(s);
} });
