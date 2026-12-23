import { connect, el, inkOn, messageParts, readable } from '/live.js';

const page = location.pathname.split('/').pop();
const root = document.getElementById('root');
let state = null;
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const bar = (f) => el('div', { class: 'bar' }, el('i', { style: { width: `${Math.min(100, Math.max(0, f * 100))}%` } }));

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
      const box = el('div', { class: 'alert' }, el('div', { class: 'kind' }, KIND[a.kind]), el('div', { class: 'line' }, a.text), a.message && el('div', { class: 'msg' }, a.message));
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
      root.append(el('p', { 'data-id': m.id }, el('b', { style: { color: readable(m.color) } }, m.name), ...messageParts(m)));
      while (root.children.length > 25) root.firstChild.remove();
    };
    return {
      chat: add, 'chat-approve': add,
      history(list) { root.replaceChildren(); list.slice(-15).forEach(add); },
      'chat-remove'(ids) { for (const n of [...root.children]) if (ids.includes(n.dataset.id)) n.remove(); },
    };
  },

  goals() {
    root.className = 'stack';
    return { state(s) {
      root.replaceChildren(...s.config.goals.filter((g) => g.enabled && s.totals[g.metric] !== null).map((g) => el('div', { class: 'card' },
        el('div', { class: 'row' }, el('span', {}, g.label), el('span', {}, `${s.totals[g.metric]} / ${g.target}`)), bar(s.totals[g.metric] / g.target))));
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
      const items = [['Latest follow', s.latest.follow], ['Latest sub', s.latest.sub], ['Latest cheer', s.latest.cheer], ['Latest raid', s.latest.raid]];
      root.replaceChildren(...items.filter(([, v]) => v).map(([k, v]) => el('span', {}, el('em', {}, k), v)));
    } };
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
  h.state?.(s);
} });
