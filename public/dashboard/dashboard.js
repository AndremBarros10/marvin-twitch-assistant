import { author, connect, el, messageParts, paint, readable } from '/live.js';
import { face, symbol } from '/face.js';

const $ = (id) => document.getElementById(id);
let S = null;
let online = true;
let tab = 'Live';
let chat = [];
let device = null;
const TABS = ['Live', 'Streams', 'Moderation', 'Commands', 'Overlays', 'Setup'];

let toastTimer;
function toast(msg, err, undo) {
  $('toast-text').textContent = msg;
  $('toast').className = err ? 'show err' : 'show';
  $('toast-undo').hidden = !undo;
  $('toast-undo').onclick = () => { $('toast').className = ''; undo(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').className = ''; }, undo ? 8000 : err ? 6000 : 2500);
}
async function post(path, body = {}, done) {
  try {
    const r = await fetch(`/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    if (done) toast(done);
    return data;
  } catch (e) { toast(e.message === 'Failed to fetch' ? 'MARVIN is not running' : e.message, true); return null; }
}
const act = (name, body, done) => post(`action/${name}`, body, done);
const save = (section, body, done = 'Saved') => post(`config/${section}`, body, done);
const copy = (text) => navigator.clipboard.writeText(text).then(() => toast('Copied'), () => toast('Could not copy. Select the text and copy it yourself.', true));

const btn = (label, onclick, cls = '') => el('button', { type: 'button', class: cls, onclick }, label);
/** For things that are hard to take back: the first press only asks, and a double-click doesn't count as two. */
function sureBtn(label, sure, onclick, cls = 'bad') {
  let since = 0; let timer;
  const calm = () => { clearTimeout(timer); since = 0; b.textContent = label; b.className = cls; };
  const b = btn(label, () => {
    if (!since) { since = Date.now(); b.textContent = sure; b.className = 'sure'; timer = setTimeout(calm, 5000); return; }
    if (Date.now() - since < 400) return;
    calm(); onclick();
  }, cls);
  b.addEventListener('blur', calm);
  return b;
}
const field = (label, input) => el('label', {}, el('span', {}, label), input);
const check = (label, checked) => { const input = el('input', { type: 'checkbox', checked }); return { input, node: el('label', { class: 'check' }, input, el('span', {}, label)) }; };
const num = (value, min = 0, extra = {}) => el('input', { type: 'number', value, min, ...extra });
const select = (options, value) => el('select', { value }, ...options.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return el('option', { value: v, selected: v === value }, t); }));
const time = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const span = (s) => (s < 120 ? `${s} seconds` : s < 7200 ? `${Math.round(s / 60)} minutes` : s < 172_800 ? `${Math.round(s / 3600)} hours` : `${Math.round(s / 86_400)} days`);
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const p = (text, cls = 'dim') => el('p', { class: cls }, text);

/** Redraw only when the data changed, so buttons don't vanish mid-click. */
function draw(node, data, make) {
  const key = JSON.stringify(data);
  if (node.dataset.key === key) return;
  node.dataset.key = key;
  node.dataset.at = performance.now();
  node.replaceChildren(...[make()].flat().filter(Boolean));
}
/** When a list has just moved, a click may have been meant for what was there before. Drop it. */
const steady = (node) => {
  node.addEventListener('click', (e) => { if (e.detail && performance.now() - (node.dataset.at ?? -1e9) < 400) { e.stopPropagation(); e.preventDefault(); } }, true);
  return node;
};

// ---------- the bar at the top ----------
const head = face();
const obsUnused = () => S.demo && !S.obs.connected;
const counting = () => S.obs.scene === S.sceneNames.starting && S.countdownEndsAt > Date.now();

/** The one thing you most need to know right now: [level, mood, headline, detail, button]. */
function verdict() {
  const tw = S.twitch.status;
  const waiting = S.review.length;
  const live = S.startedAt ? `Live for ${long(Math.floor((Date.now() - S.startedAt) / 60_000))}${S.stream ? `, ${some(S.stream.chatters, 'person', 'people')} chatted` : ''}` : 'Not live';
  const setup = ['Open Setup', 'Setup'];
  if (!online) return ['bad', 'asleep', 'Lost contact with MARVIN', 'Is it still running? This page reconnects by itself.'];
  if (tw === 'offline') return ['bad', 'asleep', "Twitch isn't connected", 'Chat is not being moderated.', setup];
  if (tw === 'connecting' || tw === 'reconnecting') return ['act', 'awake', tw === 'connecting' ? 'Connecting to Twitch' : 'Reconnecting to Twitch', 'Chat is not being moderated until it is back.'];
  const onAir = counting() && S.goLiveAfter && S.config.scenes.autoLive && clock(S.countdownEndsAt - Date.now());
  if (waiting) return ['act', 'wow', waiting === 1 ? '1 message needs your decision' : `${waiting} messages need your decision`, onAir ? `Your camera goes on stream in ${onAir}` : live, ['Decide', 'Live']];
  if (tw === 'warning') return ['act', 'awake', 'Twitch is only partly connected', S.twitch.detail, setup];
  if (onAir) return ['act', 'awake', `Your camera goes on stream in ${onAir}`, `Then OBS switches to ${S.liveScene}.`, ['Change', 'Live', 'controls']];
  if (!S.obs.connected && !S.demo) return ['act', 'dry', "OBS isn't connected", 'Chat is moderated, but MARVIN cannot switch scenes.', setup];
  if (!S.config.moderation.enabled) return ['act', 'sleepy', 'Moderation is turned off', live, ['Open Moderation', 'Moderation']];
  const failed = S.log.find((e) => e.kind === 'error');
  if (failed && Date.now() - failed.at < 300_000) return ['act', 'dry', 'Something went wrong', failed.reason || failed.text, ['See the log', 'Live', 'log']];
  if (S.shield) return ['ok', 'awake', 'Shield Mode is on', live];
  return ['ok', '', 'Nothing needs you', live];
}
let toGo;
function drawTop() {
  if (!S) return;
  const [level, mood, headline, detail, go] = verdict();
  const set = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
  $('now').dataset.level = level;
  head.dataset.mood = mood;
  // The countdown changes every second, so screen readers only hear the headline when it isn't one.
  $('headline').setAttribute('role', /\d:\d\d/.test(headline) ? 'heading' : 'status');
  set('headline', headline);
  set('detail', [S.twitch.user, detail].filter(Boolean).join(': '));
  toGo = go;
  const paned = go?.[2] && live.panes?.[0].offsetParent && live.grid.dataset.pane !== go[2];
  $('goto').hidden = !go || (go[1] === tab && !paned);
  $('now').dataset.go = String(!$('goto').hidden);
  if (go) set('goto', go[0]);
  document.title = S.review.length ? `(${S.review.length}) MARVIN` : 'MARVIN';
}
$('goto').onclick = () => { show(toGo[1]); if (toGo[2]) pane(toGo[2]); drawTop(); };
$('face').append(head);
setInterval(drawTop, 1000);

function drawStatus() {
  const tw = S.twitch.status;
  const chip = (cls, sign, name, state) => el('span', { class: `chip ${cls}`, title: `${name} ${state}` }, symbol(sign), name, el('span', { class: 'sr' }, ` ${state}`));
  draw($('status'), [tw, S.obs.connected, S.demo], () => [
    tw === 'connected' ? chip('ok', 'yes', 'Twitch', 'connected') : tw === 'offline' ? chip('off', 'no', 'Twitch', 'not connected') : chip('wait', 'wait', 'Twitch', tw === 'warning' ? 'partly connected' : tw),
    S.obs.connected ? chip('ok', 'yes', 'OBS', 'connected') : obsUnused() ? chip('none', 'no', 'OBS', 'not used in demo mode') : chip('off', 'no', 'OBS', 'not connected')]);
  draw($('shield'), S.shield, () => {
    const close = () => { ask.hidden = true; main.setAttribute('aria-expanded', 'false'); };
    const ask = el('div', { class: 'ask', hidden: true, role: 'group', 'aria-label': 'Shield Mode', onkeydown: (e) => { if (e.key === 'Escape') { close(); main.focus(); } } },
      el('p', {}, S.shield ? 'Chat goes back to its normal rules.' : 'For a raid or hate attack. Shield Mode locks chat down using the rules you set in Twitch.'),
      el('div', { class: 'btns' }, btn(S.shield ? 'Turn it off' : 'Turn it on', () => act('shield', { on: !S.shield }).then((r) => r || close()), 'sure'), btn('Cancel', () => { close(); main.focus(); })));
    const main = el('button', { type: 'button', class: S.shield ? 'on' : '', 'aria-expanded': 'false', onclick: () => { ask.hidden = !ask.hidden; main.setAttribute('aria-expanded', String(!ask.hidden)); if (!ask.hidden) ask.querySelector('button:last-child').focus(); } }, symbol('mod'), S.shield ? 'Shield Mode on' : 'Shield Mode off');
    $('shield').shut = close;
    return [main, ask];
  });
}

document.addEventListener('pointerdown', (e) => { if (!$('shield').contains(e.target)) $('shield').shut?.(); });

// ---------- Live ----------
const live = {};
const zone = (name, pane, title, ...kids) => el('section', { class: `zone z-${name} p-${pane}` }, title && el('h2', {}, title), ...kids);
function buildLive() {
  live.feed = el('div', { class: 'feed still', tabIndex: 0, 'aria-label': 'Chat messages' });
  live.jump = btn('Newest messages', () => toEnd(), 'jump'); live.jump.hidden = true;
  live.feed.addEventListener('scroll', () => { if (atEnd()) live.jump.hidden = true; });
  const say = el('input', { placeholder: 'Send a message as you', maxLength: 500, 'aria-label': 'Message' });
  live.cases = steady(el('div', { class: 'scroll' }));
  live.none = el('div', { class: 'clear' }, symbol('yes'), 'Nothing waiting. Unclear messages and suggested bans show up here.');
  live.log = steady(el('div', { class: 'scroll', tabIndex: 0, 'aria-label': 'What MARVIN did' }));
  live.scenes = el('div');
  live.air = el('div');
  live.tally = el('span', { class: 'tally' });
  live.here = el('div', { class: 'scroll', tabIndex: 0, 'aria-label': 'Who arrived' });
  live.vote = steady(el('div'));
  const title = el('input', { maxLength: 60 });
  const choices = el('textarea', {});
  const secs = num(60, 15);
  const start = (kind) => act(kind, { title: title.value, choices: choices.value.split('\n'), seconds: secs.value }, 'Started').then((r) => { if (r) { title.value = ''; choices.value = ''; live.form.open = false; } });
  live.form = el('details', {}, el('summary', {}, 'Start a poll or prediction'), field('Question', title), field('Choices, one per line', choices), field('Open for (seconds)', secs), el('div', { class: 'btns' }, btn('Start poll', () => start('poll')), btn('Start prediction', () => start('prediction'))));
  live.review = zone('review', 'all', 'Needs your decision', live.cases, live.none);
  live.panes = [['now', 'Chat'], ['controls', 'Scenes and polls'], ['log', 'Log']].map(([id, label]) => { const b = btn(label, () => pane(id)); b.dataset.id = id; return b; });
  live.grid = el('div', { class: 'live-grid' },
    el('div', { class: 'col' }, live.review, zone('log', 'log', 'What MARVIN did', live.log)),
    el('div', { class: 'col' }, zone('chat', 'now', 'Chat', el('div', { class: 'wrap' }, live.feed, live.jump), el('form', { class: 'say', onsubmit: (e) => { e.preventDefault(); if (say.value.trim()) act('say', { text: say.value }).then((r) => { if (r) say.value = ''; }); } }, say, el('button', {}, 'Send')))),
    el('div', { class: 'col col-side' }, zone('here', 'now', '', el('h2', {}, 'Just arrived ', live.tally), live.here), zone('scenes', 'controls', 'Scenes', live.air, live.scenes), zone('vote', 'controls', '', live.vote, live.form)));
  live.node = el('div', { class: 'live-root' }, el('div', { class: 'panes', role: 'group', 'aria-label': 'Part of the Live page' }, ...live.panes), live.grid);
  live.node.style.height = '100%';
  pane('now');
  live.feed.replaceChildren(...chat.map(line));
}
function pane(id) {
  live.grid.dataset.pane = id;
  for (const b of live.panes) b.setAttribute('aria-pressed', String(b.dataset.id === id));
  if (id === 'now') toEnd();
}
const atEnd = () => live.feed.scrollHeight - live.feed.scrollTop - live.feed.clientHeight < 60;
const toEnd = () => { live.feed.scrollTop = live.feed.scrollHeight; live.jump.hidden = true; };

const ago = (d) => (d < 1 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`);
const seenBefore = (v) => `${v.streams} streams, last seen ${ago(v.days)}`;
const viewerTag = (v, full) => el('span', { class: `tag ${v.status}`, title: v.status === 'new' ? '' : seenBefore(v) }, v.status === 'new' ? 'first time here' : full ? `${v.status === 'regular' ? 'regular, ' : ''}${seenBefore(v)}` : v.status === 'regular' ? `regular, ${v.streams} streams` : 'came back');
const line = (m) => {
  const by = author(m);
  return el('div', { 'data-id': m.id, class: m.verdict === 'allow' ? '' : 'held' }, m.verdict !== 'allow' && el('i', {}, 'Kept off stream'), by.marvin && face(), el('b', { style: { color: by.marvin ? 'var(--accent-lit)' : readable(m.color) } }, by.name), m.viewer?.first ? viewerTag(m.viewer) : ' ', ...messageParts({ ...m, parts: by.parts }));
};
function addLine(m) {
  chat.push(m);
  if (chat.length > 150) chat.shift();
  if (!live.feed) return;
  const follow = atEnd();
  live.feed.append(line(m));
  while (live.feed.children.length > 150) live.feed.firstChild.remove();
  if (follow) toEnd(); else live.jump.hidden = false;
}

// Oldest first, and rows stay put while others come and go, so a button never moves under your pointer when a message arrives.
const cases = new Map();
function makeCase(r) {
  const decide = (decision, done) => async () => {
    const undo = () => { const e = S.log.find((x) => x.userId === r.userId && x.kind === decision && !x.undone); if (e) act('undo', { id: e.id }, 'Undone'); else toast('Use Undo in the log', true); };
    if (await act('review', { id: r.id, decision })) toast(`${done} ${r.user}`, false, ['timeout', 'ban'].includes(decision) && undo);
  };
  const already = r.already.replace(/(\d+)s\b/, (_, s) => span(Number(s)));
  return el('div', { class: 'case' }, el('b', {}, r.user), el('p', { class: 'said' }, r.text), el('p', { class: 'why' }, r.reason, already && `. ${already}.`),
    el('div', { class: 'btns' }, btn(r.already ? 'Undo timeout' : 'Allow', decide('allow', 'Allowed')), !r.already && btn('Delete', decide('delete', 'Deleted message from')), !r.already && btn('Time out', decide('timeout', 'Timed out')), sureBtn('Ban', 'Confirm ban', decide('ban', 'Banned'))));
}
function drawReview() {
  const ids = new Set(S.review.map((r) => r.id));
  for (const [id, node] of cases) {
    if (ids.has(id)) continue;
    const next = (node.nextSibling ?? node.previousSibling)?.querySelector('button');
    const focused = node.contains(document.activeElement);
    node.remove(); cases.delete(id);
    live.cases.dataset.at = performance.now();
    if (focused) (next ?? live.feed).focus({ preventScroll: true });
  }
  for (const r of [...S.review].reverse()) if (!cases.has(r.id)) { const node = makeCase(r); cases.set(r.id, node); live.cases.append(node); }
  live.none.hidden = S.review.length > 0;
  live.cases.hidden = !S.review.length;
  live.review.classList.toggle('none', !S.review.length);
  live.grid.classList.toggle('waiting', S.review.length > 0);
}

const DID = { delete: 'Deleted', timeout: 'Timed out', ban: 'Banned', allow: 'Allowed', error: 'Problem:', shield: '', scene: '' };
function drawHere() {
  const at = new Map(chat.filter((m) => m.viewer?.first).map((m) => [m.userId, m.at]));
  const list = [...S.here].sort((a, b) => (at.get(b.id) ?? 0) - (at.get(a.id) ?? 0));
  const minutes = Math.floor(Date.now() / 60_000);
  const count = (s) => S.here.filter((v) => v.status === s).length;
  live.tally.textContent = S.stream && S.here.length ? [count('new') && `${count('new')} new`, count('returning') && `${count('returning')} came back`, count('regular') && some(count('regular'), 'regular')].filter(Boolean).join(', ') : '';
  draw(live.here, [list, Boolean(S.stream), minutes], () => {
    if (!S.stream) return p('Fills up with the people chatting while you are live.');
    if (!list.length) return p('Nobody has chatted yet.');
    return list.map((v) => { const m = at.has(v.id) && Math.floor((Date.now() - at.get(v.id)) / 60_000); return el('div', { class: 'came' }, el('b', {}, v.name), viewerTag(v, true), m !== false && el('time', {}, m < 1 ? 'now' : `${m} min`)); });
  });
}
function drawScenes() {
  const starting = counting(); const auto = S.config.scenes.autoLive;
  draw(live.air, [starting, S.countdownEndsAt, S.goLiveAfter, auto, S.liveScene], () => starting && el('div', { class: 'air' },
    el('p', {}, auto && S.goLiveAfter ? `Going to ${S.liveScene}, with your camera, in` : 'Staying here when the countdown ends. Time left'),
    el('p', { class: 'big', id: 'left' }, clock(S.countdownEndsAt - Date.now())),
    el('div', { class: 'btns' }, btn('Add 2 minutes', () => act('countdown-add', {}, 'Added 2 minutes')), auto && btn(S.goLiveAfter ? "Don't switch" : 'Switch after all', () => act('countdown-wait', { wait: S.goLiveAfter })))));
  draw(live.scenes, S.obs, () => (S.obs.connected
    ? [el('div', { class: 'scenes' }, ...S.obs.scenes.map((s) => (s === S.obs.scene ? el('button', { type: 'button', class: 'main', 'aria-current': 'true' }, el('small', {}, 'On stream now'), s) : btn(s, () => act('obs-scene', { scene: s }, `Switched to ${s}`))))),
      btn('Restart countdown', () => act('countdown', {}, 'Countdown restarted'), 'quiet')]
    : p(S.obs.error || 'OBS is not connected')));
}
setInterval(() => { if (S && $('left')) { $('left').textContent = clock(S.countdownEndsAt - Date.now()); if (!counting()) drawScenes(); } if (S && live.here) drawHere(); }, 1000);

function drawVote() {
  const running = (S.poll && !S.poll.done) || (S.prediction && !S.prediction.done);
  live.form.hidden = Boolean(running);
  const rows = (list, extra) => list.map((o) => el('div', { class: 'tallied', 'data-id': o.id }, el('i'), el('span', {}, o.title), el('span', { class: 'n' }), extra?.(o)));
  const { poll: v, prediction: q } = S;
  // Votes come in all the time, so only the numbers change; the buttons stay.
  draw(live.vote, [v?.id, v?.done, q?.id, q?.done, q?.winner], () => [
    v && el('div', {}, el('h2', {}, v.title), ...rows(v.choices), v.done ? p('Poll closed') : btn('End poll', () => act('poll-end', {}, 'Poll ended'))),
    q && el('div', {}, el('h2', {}, q.title), ...rows(q.outcomes, (o) => (q.done ? q.winner === o.id && el('b', {}, 'Won') : sureBtn('This won', 'Pay out', () => act('prediction-end', { winner: o.id }, 'Paid out'), ''))), !q.done && sureBtn('Cancel and refund', 'Confirm refund', () => act('prediction-end', {}, 'Refunded')))]);
  const fillIn = (list, value, unit) => {
    const total = list.reduce((n, o) => n + value(o), 0);
    for (const row of live.vote.querySelectorAll('.tallied')) {
      const o = list.find((x) => x.id === row.dataset.id);
      if (!o) continue;
      row.querySelector('i').style.transform = `scaleX(${total ? value(o) / total : 0})`;
      row.querySelector('.n').textContent = `${value(o)}${unit}`;
    }
  };
  if (v) fillIn(v.choices, (c) => c.votes, '');
  if (q) fillIn(q.outcomes, (o) => o.points, ' points');
}
function updateLive() {
  drawReview();
  draw(live.log, S.log, () => (S.log.length ? S.log.slice(0, 60).map((e) => el('div', { class: `act ${e.kind}${e.undone ? ' undone' : ''}` },
    el('div', {}, el('b', { class: 'did' }, `${DID[e.kind] ?? ''} ${e.user ?? ''}`.trim()), ' ', e.text, el('div', { class: 'dim' }, [time(e.at), e.reason, e.seconds && `for ${span(e.seconds)}`, e.byYou && 'by you', e.undone && 'undone'].filter(Boolean).join(', '))),
    ['timeout', 'ban'].includes(e.kind) && !e.undone && btn('Undo', () => act('undo', { id: e.id }, 'Undone')))) : p('No actions yet.')));
  drawHere(); drawScenes(); drawVote();
}

// ---------- settings ----------
// Pages with changes you haven't saved are kept as they are, so looking at another tab loses nothing.
const built = {};
const isDirty = (t) => Boolean(built[t] && (built[t].matches('.dirty') || built[t].querySelector('.dirty')));
const dirty = () => TABS.filter(isDirty);
window.addEventListener('beforeunload', (e) => { if (dirty().length) e.preventDefault(); });
const touch = (section, on = true) => { section.classList.toggle('dirty', on); drawTabs(); };

/** One settings section. `read` returns what to save. */
function sheet(id, title, about, kids, saver) {
  const section = el('section', { id: `s-${id}` }, el('div', { class: 'about' }, el('h2', {}, title), ...[about].flat().filter(Boolean).map((x) => (typeof x === 'string' ? p(x, '') : x))), el('div', { class: 'body' }, ...kids));
  if (saver) savable(section, saver, section.lastChild);
  return section;
}
/** Give `node` a Save button (put in `place`) and a note while something in it isn't saved. */
function savable(node, saver, place) {
  let version = 0;
  node.save = async (done) => { const v = version; const r = await saver.run(done); if (r && v === version) touch(node, false); return r; };
  const changed = () => { version++; touch(node); };
  node.addEventListener('input', changed); node.addEventListener('changed', changed);
  place.append(el('div', { class: 'savebar' }, btn(saver.label, () => node.save(), 'main'), el('span', { class: 'unsaved' }, symbol('wait'), 'Not saved yet')));
}
const page = (...sections) => el('div', { class: 'sheet' }, sections.length > 2 && el('nav', { class: 'jumps', 'aria-label': 'On this page' }, ...sections.map((s) => el('a', { href: `#${s.id}` }, s.querySelector('h2').textContent))), ...sections);
const lines = (values) => el('textarea', { value: values.join('\n') });
const txt = (value) => el('input', { value, maxLength: 450 });

function buildModeration() {
  const m = S.config.moderation;
  const c = Object.fromEntries([['enabled', 'Moderate chat'], ['exemptVips', 'Let VIPs post links and skip spam checks'], ['slurFilter', 'Slurs'], ['scamFilter', 'Scams and viewer-bot adverts'], ['linkFilter', 'Links that are not on your allowed list'], ['repeatFilter', 'Repeated messages'], ['floodFilter', 'Sending messages too fast'], ['capsFilter', 'Mostly capitals']].map(([k, l]) => [k, check(l, m[k])]));
  const n = Object.fromEntries([['repeatCount', 'Same message within 30 seconds'], ['floodCount', 'Messages within 10 seconds'], ['mentionLimit', 'Most people tagged at once'], ['strikesBeforeTimeout', 'Deleted messages before a timeout'], ['spamTimeout', 'Spam timeout (seconds)'], ['severeTimeout', 'Slur and scam timeout (seconds)'], ['permitSeconds', '!permit lasts (seconds)']].map(([k, l]) => [k, { input: num(m[k], 1), label: l }]));
  const t = Object.fromEntries([['blockedTerms', 'Always delete these words'], ['watchTerms', 'Ask me about these words'], ['allowedDomains', 'Sites people may link to']].map(([k, l]) => [k, { input: lines(m[k]), label: l }]));
  const read = () => ({ ...Object.fromEntries(Object.entries(c).map(([k, x]) => [k, x.input.checked])), ...Object.fromEntries(Object.entries(n).map(([k, x]) => [k, x.input.value])), ...Object.fromEntries(Object.entries(t).map(([k, x]) => [k, x.input.value.split('\n')])) });
  // One setting on disk, so one Save button, which stays in reach while you scroll.
  const node = page(
    sheet('chat', 'Chat moderation', ['MARVIN deletes messages and times people out by himself. He leaves bans to you.', 'You and your mods are never moderated.'], [el('div', {}, c.enabled.node, c.exemptVips.node)]),
    sheet('catch', 'What to catch', 'The built-in slur list is short and covers English and Portuguese. Add your own words below, and keep Twitch AutoMod on as a second layer.', [el('div', { class: 'checks' }, ...['slurFilter', 'scamFilter', 'linkFilter', 'repeatFilter', 'floodFilter', 'capsFilter'].map((k) => c[k].node))]),
    sheet('words', 'Words and sites', 'One per line.', Object.values(t).map((x) => field(x.label, x.input))),
    sheet('limits', 'Limits', 'How much is too much, and how long timeouts last.', [el('div', { class: 'grid' }, ...Object.values(n).map((x) => field(x.label, x.input)))]));
  savable(node, { label: 'Save moderation', run: (done) => save('moderation', read(), done) }, node);
  return node;
}

/** Editable rows for a list setting. cols: [key, heading, makeInput, wide?] */
function rows(section, cols, blank, addLabel) {
  const box = el('div');
  const none = p('Nothing here yet.');
  const changed = () => { none.hidden = box.children.length > 0; box.dispatchEvent(new CustomEvent('changed', { bubbles: true })); };
  const add = (item) => {
    const on = el('input', { type: 'checkbox', checked: item.enabled, 'aria-label': 'On' });
    const cells = cols.map(([k, h, make, wide]) => { const i = make(item[k]); return { k, i, node: el('label', { class: wide ? 'cell wide' : 'cell' }, el('span', {}, h), i) }; });
    const row = el('div', { class: `edit ${section}` }, on, ...cells.map((x) => x.node), btn('Remove', () => { row.remove(); changed(); }, 'quiet'));
    row.read = () => ({ enabled: on.checked, ...Object.fromEntries(cells.map((x) => [x.k, x.i.value])) });
    box.append(row);
    return cells;
  };
  S.config[section].forEach(add);
  none.hidden = box.children.length > 0;
  return {
    nodes: [el('div', {}, el('div', { class: `edit head ${section}`, 'aria-hidden': 'true' }, el('span'), ...cols.map(([, h]) => el('span', {}, h)), el('span', { class: 'quiet' }, 'Remove')), box, none), el('div', {}, btn(addLabel, () => { const [first] = add(blank); changed(); first.i.focus(); }))],
    saver: { label: 'Save', run: (done) => save(section, [...box.children].map((r) => r.read()), done) },
  };
}

function buildCommands() {
  const c = S.config.persona;
  const on = check('Give MARVIN a personality', c.enabled); const idle = check('Keep the character on screen between lines', c.idle);
  const much = select([['quiet', 'Quiet: only answers when spoken to'], ['normal', 'Normal: also reacts to subs, gifts, bits and raids'], ['chatty', 'Chatty: also greets viewers and fills silences']], c.chattiness);
  const lang = select([['en', 'English'], ['pt', 'Português']], c.language);
  const own = lines(c.lines);
  const commands = rows('commands', [['name', 'Name', txt, true], ['reply', 'Reply', txt, true], ['level', 'Who can use it', (v) => select(['everyone', ['sub', 'subs'], ['vip', 'VIPs'], ['mod', 'mods'], ['broadcaster', 'only me']], v)], ['cooldown', 'Wait (s)', (v) => num(v)]], { name: '', reply: '', level: 'everyone', cooldown: 10, enabled: true }, 'Add a command');
  const timers = rows('timers', [['text', 'Message', txt, true], ['minutes', 'Minutes', (v) => num(v, 1)], ['minLines', 'Chat lines', (v) => num(v)]], { text: '', minutes: 20, minLines: 5, enabled: true }, 'Add a message');
  return page(
    sheet('commands', 'Commands', ['Replies can use {user}, {args}, {uptime} and {count}.', 'Always on: !commands, !uptime, and for mods !so, !permit and !cmd set/del.'], commands.nodes, commands.saver),
    sheet('timers', 'Timed messages', 'Posted only while you are live, and only after enough new chat lines.', timers.nodes, timers.saver),
    sheet('persona', 'Personality', ['Viewers can type !marvin, or start a message with "Marvin".', 'His lines appear in chat signed [MARVIN], since they are posted from your account.'],
      [el('div', {}, on.node, idle.node), el('div', { class: 'grid' }, field('How talkative', much), field('Language', lang)), field('Your own lines for quiet moments, one per line (Chatty only)', own)],
      { label: 'Save personality', run: (done) => save('persona', { enabled: on.input.checked, idle: idle.input.checked, chattiness: much.value, language: lang.value, lines: own.value.split('\n') }, done) }),
    buildRewards());
}
function buildRewards() {
  const title = el('input', { maxLength: 45 }); const cost = num(100, 1); const secs = num(10, 1);
  const what = select([['alert', 'Show an alert'], ['scene', 'Switch OBS scene for a while']], 'alert');
  const scene = select(S.obs.scenes, '');
  const extra = el('div', { class: 'grid', hidden: true }, field('Scene', scene), field('For how long (seconds)', secs));
  what.onchange = () => { extra.hidden = what.value !== 'scene'; };
  return sheet('rewards', 'Channel point rewards', ['Make a reward here, or use ones you already have on Twitch from the Setup tab.', 'Twitch has opened channel points to more streamers, but may still require Affiliate or Partner for rewards made by apps.'], [
    S.config.rewards.length > 0 && el('div', {}, ...S.config.rewards.map((r) => el('div', { class: 'line' }, el('span', {}, el('b', {}, r.title), `, ${r.cost} points: ${r.action === 'scene' ? `shows ${r.scene} for ${r.seconds} seconds` : 'shows an alert'}${r.linked ? '. Made on Twitch.' : ''}`), sureBtn(r.linked ? 'Stop using' : 'Delete', r.linked ? 'Confirm stop' : 'Confirm delete', () => act('reward-delete', { id: r.id }, r.linked ? 'MARVIN no longer reacts to it. It is still on Twitch.' : 'Deleted').then((x) => x && rebuildRewards()))))),
    el('div', { class: 'grid' }, field('Name', title), field('Cost', cost), field('What it does', what)), extra,
    el('div', {}, btn('Create reward', () => act('reward-create', { title: title.value, cost: cost.value, action: what.value, scene: scene.value, seconds: secs.value }, 'Reward created').then((r) => r && rebuildRewards()), 'main'))].filter(Boolean));
}
/** Only this section, so unsaved commands above it stay. */
const rebuildRewards = () => setTimeout(() => built.Commands?.querySelector('#s-rewards')?.replaceWith(buildRewards()), 200);

/** What the overlays will look like, before saving. */
function sample(accent, opacity, name) {
  const half = () => el('div', { class: 'half' }, el('div', { class: 'hello' }, face(), el('span', { class: 'who' })), el('div', {}, el('b', {}, 'viewer'), ' chat looks like this'), el('div', { class: 'meter' }, 'Follower goal', el('i')));
  const node = el('div', { class: 'sample', 'aria-hidden': 'true' }, half(), half());
  const show_ = () => { paint(accent.value, node); node.style.setProperty('--opacity', opacity.value); for (const w of node.querySelectorAll('.who')) w.textContent = name.value || S.twitch.user || 'Your channel'; };
  for (const i of [accent, opacity, name]) i.addEventListener('input', show_);
  show_();
  return node;
}
function buildOverlays() {
  const { theme, alerts, scenes } = S.config;
  const accent = el('input', { type: 'color', value: theme.accent }); const name = txt(theme.name);
  const opacity = el('input', { type: 'range', min: 0.3, max: 1, step: 0.05, value: theme.opacity }); const fade = num(theme.chatFade);
  const LABEL = { follow: 'Follow', sub: 'New sub', resub: 'Resub', gift: 'Gifted subs', cheer: 'Bits', raid: 'Raid', reward: 'Reward' };
  const test = async (k) => { if (alertSheet.classList.contains('dirty') && !(await alertSheet.save(''))) return; act('test-alert', { kind: k }, 'Sent to the alert overlay'); };
  const a = Object.entries(LABEL).map(([k, l]) => { const on = el('input', { type: 'checkbox', checked: alerts[k].enabled, 'aria-label': `${l} on` }); const t = txt(alerts[k].text); t.setAttribute('aria-label', `${l} text`); t.className = 'wide'; const b = btn('Test', () => test(k)); b.setAttribute('aria-label', `Test ${l}`); return { k, on, t, node: el('div', { class: 'edit alerts' }, on, el('span', {}, l), t, b) }; });
  const volume = el('input', { type: 'range', min: 0, max: 1, step: 0.05, value: alerts.volume }); const seconds = num(alerts.seconds, 1);
  const cheerMin = num(alerts.cheer.minimum, 1); const raidMin = num(alerts.raid.minimum, 1);
  const alertSheet = sheet('alerts', 'Alerts', ['Text can use {user}, {amount} and {reward}.', 'Test saves your changes first, then shows the alert on stream.'], [el('div', {}, ...a.map((x) => x.node)),
    el('div', { class: 'grid' }, field('Volume', volume), field('Seconds on screen', seconds), field('Smallest cheer (bits)', cheerMin), field('Smallest raid (viewers)', raidMin))],
  { label: 'Save alerts', run: (done) => save('alerts', { volume: volume.value, seconds: seconds.value, ...Object.fromEntries(a.map((x) => [x.k, { enabled: x.on.checked, text: x.t.value, ...(x.k === 'cheer' && { minimum: cheerMin.value }), ...(x.k === 'raid' && { minimum: raidMin.value }) }])) }, done) });
  const goals = rows('goals', [['metric', 'Counts', (v) => select([['followers', 'Followers'], ['subs', 'Subs']], v)], ['label', 'Label', txt, true], ['target', 'Target', (v) => num(v, 1)]], { metric: 'followers', label: 'Follower goal', target: 100, enabled: true }, 'Add a goal');
  const s = [['starting', 'Starting soon'], ['brb', 'Break'], ['ending', 'Ending']].map(([k, l]) => ({ k, l, title: txt(scenes[k].title), subtitle: txt(scenes[k].subtitle) }));
  const minutes = num(scenes.starting.minutes, 1); const so = check('Shout out raiders automatically', scenes.autoShoutoutRaids);
  const first = check('When I press Start Streaming, open on Starting Soon', scenes.autoStarting); const go = check('When the countdown ends, switch to my live scene (your camera goes on stream)', scenes.autoLive);
  const urls = [['Alerts', 'alerts', '900 x 320'], ['Chat', 'chat', '440 x 620'], ['Goals', 'goals', '440 x 200'], ['Poll and prediction', 'poll', '440 x 380'], ['Latest events', 'events', '900 x 60'], ['Camera frame', 'camera', '640 x 404'], ['MARVIN character', 'marvin', '560 x 170'], ['Starting soon', 'scene?type=starting', '1920 x 1080'], ['Break', 'scene?type=brb', '1920 x 1080'], ['Ending', 'scene?type=ending', '1920 x 1080']];
  return page(
    sheet('look', 'Look', 'The colour is MARVIN\'s shell, the camera frame and the bars. The picture shows it over something bright and something dark.', [sample(accent, opacity, name), el('div', { class: 'grid' }, field('Accent colour', accent), field('How solid the boxes are', opacity), field('Name on the scenes and camera (blank uses your channel name)', name), field('Fade chat after (seconds, 0 keeps it)', fade))],
      { label: 'Save look', run: (done) => save('theme', { accent: accent.value, name: name.value, opacity: opacity.value, chatFade: fade.value }, done) }),
    alertSheet,
    buildCamera(),
    sheet('goals', 'Goals', 'Three fit at once. With more, they take turns.', goals.nodes, goals.saver),
    sheet('scenes', 'Scenes', 'What the full-screen scenes say, and when MARVIN switches for you.', [...s.map((x) => el('div', { class: 'grid' }, field(`${x.l} title`, x.title), field(`${x.l} subtitle`, x.subtitle))), el('div', { class: 'grid' }, field('Countdown (minutes)', minutes)), el('div', {}, first.node, go.node, so.node)],
      { label: 'Save scenes', run: (done) => save('scenes', { ...Object.fromEntries(s.map((x) => [x.k, { title: x.title.value, subtitle: x.subtitle.value, ...(x.k === 'starting' && { minutes: minutes.value }) }])), autoShoutoutRaids: so.input.checked, autoStarting: first.input.checked, autoLive: go.input.checked, liveScene: S.config.scenes.liveScene }, done) }),
    sheet('addresses', 'Overlay addresses', 'Setup can add these to OBS for you. To add one by hand, use a Browser source with this address and size.',
      [el('div', {}, ...urls.map(([l, path, size]) => { const b = btn('Copy', () => copy(`${location.origin}/overlay/${path}`)); b.setAttribute('aria-label', `Copy address of ${l}`); return el('div', { class: 'line' }, el('div', {}, el('b', {}, l), el('span', { class: 'dim' }, ` ${size}`), el('br'), el('code', {}, `${location.origin}/overlay/${path}`)), b); }))]));
}

function buildCamera() {
  const c = S.config.camera;
  const spot = (v, label) => el('label', { class: v }, el('input', { type: 'radio', name: 'spot', value: v, checked: c.position === v }), el('span', {}, label));
  const spots = el('fieldset', {}, el('legend', {}, 'Where your camera goes on the screen'), el('div', { class: 'spots' }, spot('top-left', 'Top left'), spot('top-right', 'Top right'), spot('bottom-left', 'Bottom left'), spot('bottom-center', 'Bottom centre'), spot('bottom-right', 'Bottom right')), el('div', { class: 'pick' }, spot('none', 'No camera')));
  const size = select([['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], c.size);
  const names = [...new Set([...S.obs.sources ?? [], c.source].filter(Boolean))];
  const source = select([['', 'Just add the frame'], ...names.map((n) => [n, n])], c.source);
  return sheet('camera', 'Camera', [`Puts a frame on ${S.liveScene} and moves the other overlays out of its way.`, 'If you pick your camera, it is cropped to 16:9 and moved behind the frame. Nothing else of yours moves.'],
    [spots, el('div', { class: 'grid' }, field('Size', size), field('Camera source in OBS', source))],
    { label: 'Apply to OBS', run: () => act('arrange', { position: spots.querySelector(':checked').value, size: size.value, source: source.value }, 'Layout applied') });
}

// ---------- streams ----------
const long = (min) => (min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${min % 60}m`);
function facts(s) {
  return [
    ['Length', long(s.minutes)], ['Viewers', s.peak ? `${s.average} on average, ${s.peak} at most` : 'not measured'],
    ['Chat', `${some(s.messages, 'message')} from ${some(s.chatters, 'person', 'people')}`],
    ['People', `${s.newcomers} first time, ${s.returning} came back, ${some(s.regulars, 'regular')}`],
    ['New followers', s.follows.length ? `${s.follows.length}: ${s.follows.join(', ')}` : '0'],
    (s.subs.length || s.resubs.length || s.gifts) && ['Subs', `${s.subs.length} new, ${s.resubs.length} renewed, ${s.gifts} gifted`],
    s.bits && ['Bits', String(s.bits)], s.raids.length && ['Raids', s.raids.join(', ')],
    s.top.length && ['Most active', s.top.slice(0, 5).map((p) => `${p.name} (${p.messages})`).join(', ')],
    ['Moderation', `${s.moderation.delete} deleted, ${some(s.moderation.timeout, 'timeout')}, ${some(s.moderation.ban, 'ban')}, ${s.moderation.review} sent to you`],
  ].filter(Boolean);
}
const numbers = (s) => el('div', { class: 'nums' }, ...[[long(s.minutes), 'long'], [s.peak || '?', s.peak ? 'viewers at most' : 'viewers, not measured'], s.peak > 0 && [s.average, 'viewers on average'], [s.chatters, s.chatters === 1 ? 'person chatted' : 'people chatted'], [s.newcomers, 'first time here'], [s.follows.length, s.follows.length === 1 ? 'new follower' : 'new followers']].filter(Boolean).map(([n, label]) => el('div', {}, el('span', { class: 'big' }, String(n)), el('span', {}, label))));
const factList = (s) => el('dl', {}, ...facts(s).filter(([k]) => !['Length', 'Viewers'].includes(k)).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
const day = (t) => new Date(t).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
const streams = {};
function buildStreams() {
  streams.now = el('div', { class: 'plainly' });
  const box = el('div', { class: 'sheet' }, streams.now, p('Loading...'));
  act('history').then((h) => {
    if (!h) return;
    const forget = (id, name) => act('forget', { id }, `Forgot ${name}`).then((r) => r && setTimeout(() => tab === 'Streams' && show('Streams'), 200));
    const who = el('input', { name: 'who', placeholder: 'Name', 'aria-label': 'Name to forget' });
    box.replaceChildren(streams.now,
      sheet('past', 'Past streams', 'Copy summary leaves the moderation part out.', [el('div', {}, !h.streams.length && p('Your first summary appears here when you end a stream.'), ...h.streams.map((s, i) => el('details', { class: 'past', open: i === 0 && !S.stream }, el('summary', {}, el('b', {}, day(s.startedAt)), el('span', { class: 'dim' }, ` ${long(s.minutes)}, ${some(s.chatters, 'chatter')}, ${some(s.follows.length, 'new follower')}`)), numbers(s), factList(s),
        s.actions.length > 0 && el('details', {}, el('summary', {}, 'What MARVIN and you moderated'), ...s.actions.map((a) => el('p', {}, el('span', { class: 'dim' }, `${time(a.at)} `), `${DID[a.kind]} `, el('b', {}, a.user), ` ${a.text} `, el('span', { class: 'dim' }, a.reason ?? '')))),
        btn('Copy summary', () => copy([`Stream summary, ${day(s.startedAt)}`, ...facts(s).filter(([k]) => k !== 'Moderation').map(([k, v]) => `${k}: ${v}`)].join('\n'))))))]),
      sheet('regulars', 'Your regulars', ['People who chatted in at least 3 streams.', `MARVIN has met ${some(h.known, 'person', 'people')} since he started counting, and forgets anyone away for a year. This stays on your PC.`], [
        el('div', {}, !h.regulars.length && p('Nobody yet.'), ...h.regulars.map((v) => el('div', { class: 'line' }, el('span', {}, el('b', {}, v.name), el('span', { class: 'dim' }, ` ${v.streams} streams, ${some(v.messages, 'message')}, last seen ${ago(v.days)}`)), sureBtn('Forget', 'Confirm', () => forget(v.id, v.name), 'quiet')))),
        el('div', {}, p('Make MARVIN forget anyone, regular or not. This cannot be undone.'), el('form', { class: 'forget', onsubmit: (e) => { e.preventDefault(); if (who.value.trim()) forget(who.value.trim(), who.value.trim()); } }, who, el('button', {}, 'Forget')))]));
  });
  return box;
}
const updateStreams = () => draw(streams.now, S.stream, () => S.stream && sheet('current', 'This stream so far', null, [numbers(S.stream), factList(S.stream)]));

// ---------- setup ----------
const setup = {};
function step(n, title) {
  const mark = el('div', { class: 'mark' }, String(n)); const state = el('span', { class: 'sr' }); const said = el('p'); const body = el('div');
  const node = el('div', { class: 'step' }, mark, el('div', {}, el('h2', {}, title, state), said, body));
  body.style.cssText = 'display:grid;gap:14px';
  return { node, body, set(kind, text) { if (node.dataset.state !== kind) { node.dataset.state = kind; mark.replaceChildren(kind === 'done' ? symbol('yes') : String(n)); state.textContent = { done: ', done', now: ', do this next', later: '' }[kind]; } said.textContent = text; } };
}
function buildSetup() {
  const id = txt(S.config.twitch.clientId); id.required = true;
  const url = txt(S.config.obs.url); const pass = el('input', { type: 'password', autocomplete: 'off', placeholder: S.config.obs.hasPassword ? 'Saved. Type to replace it.' : '' });
  const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener' }, text);
  setup.twitch = step(1, 'Connect Twitch'); setup.obs = step(2, 'Connect OBS'); setup.build = step(3, 'Add the scenes and overlays to OBS'); setup.test = step(4, 'Check that it works');
  setup.code = el('div'); setup.out = el('div'); setup.pick = el('div');
  setup.twitchForm = el('details', {}, el('summary', {}, 'How to connect'),
    el('ol', {}, el('li', {}, 'Open ', link('https://dev.twitch.tv/console/apps/create', 'dev.twitch.tv'), ' and create an app. The name must be unique, for example marvin-yourchannel.'),
      el('li', {}, 'As the redirect URL, use ', el('code', {}, 'https://localhost'), ' ', btn('Copy', () => copy('https://localhost'), 'quiet')), el('li', {}, 'Set the client type to Public.'), el('li', {}, 'Create it, then paste its client ID here. You do not need a client secret.')),
    el('form', { onsubmit: async (e) => { e.preventDefault(); if (await save('twitch', { clientId: id.value }, '')) { device = await act('login'); updateSetup(); } } }, field('Client ID', id), el('button', { class: 'main' }, 'Save and connect')));
  setup.obsForm = el('details', {}, el('summary', {}, 'How to connect'),
    el('ol', {}, el('li', {}, 'In OBS, open Tools, then WebSocket Server Settings.'), el('li', {}, 'Tick Enable WebSocket server.'), el('li', {}, 'Press Show Connect Info, and copy the password here.')),
    el('form', { onsubmit: (e) => { e.preventDefault(); save('obs', { url: url.value, password: pass.value, enabled: true }); } }, el('div', { class: 'grid' }, field('Password', pass), field('Address (leave as it is)', url)), el('button', { class: 'main' }, 'Save and connect')));
  setup.twitch.body.append(setup.code, setup.twitchForm, setup.out);
  setup.obs.body.append(setup.obsForm);
  setup.build.body.append(setup.pick);
  setup.test.body.append(el('div', { class: 'btns' }, btn('Send a test alert', () => act('test-alert', { kind: 'follow' }, 'Sent to the alert overlay'))));
  setup.was = {};
  return el('div', { class: 'steps' }, el('h2', {}, 'Setup'), p('You only do this once.'), ...[setup.twitch, setup.obs, setup.build, setup.test].map((s) => s.node), buildBring());
}
function updateSetup() {
  updateBring();
  if (S.twitch.status === 'connected') device = null;
  const tw = Boolean(S.twitch.user); const obs = S.obs.connected;
  const ours = [S.sceneNames.starting, S.sceneNames.brb, S.sceneNames.ending, S.liveScene].every((s) => S.obs.scenes.includes(s));
  // Open the instructions when it's that step's turn, and fold them away once it's done.
  const fold = (key, node, done, turn) => { const now = `${done} ${turn}`; if (setup.was[key] !== now) { setup.was[key] = now; node.open = turn; node.firstChild.textContent = done ? 'Change the connection' : 'How to connect'; } };
  setup.twitch.set(tw ? 'done' : 'now', tw ? `Connected as ${S.twitch.user}. ${S.twitch.detail}` : `Not connected. ${S.twitch.detail}`);
  fold('twitch', setup.twitchForm, tw, !tw);
  draw(setup.code, device, () => device && el('div', { class: 'device' }, el('p', {}, 'Open ', el('a', { href: device.url, target: '_blank', rel: 'noopener' }, 'Twitch activation'), ' and check that the code matches:'), el('p', { class: 'code' }, device.code), p('Keep this off stream. This page updates by itself once you approve.')));
  draw(setup.out, tw, () => tw && sureBtn('Disconnect Twitch', 'Confirm disconnect', () => act('logout'), ''));
  setup.obs.set(obs ? 'done' : tw ? 'now' : 'later', obs ? 'Connected.' : S.obs.error || 'Not connected.');
  fold('obs', setup.obsForm, obs, tw && !obs);
  setup.build.set(obs && ours ? 'done' : obs ? 'now' : 'later', 'Adds Starting Soon, Be Right Back and Ending scenes, plus the overlays on your live scene. Nothing you already have is changed or removed.');
  draw(setup.pick, [obs, ours, S.obs.scenes], () => {
    if (!obs) return p('Connect OBS first.');
    const pick = select([['', 'Make a new scene called MARVIN Live'], ...S.obs.scenes.filter((s) => !Object.values(S.sceneNames).includes(s)).map((s) => [s, `Add to my scene: ${s}`])], S.config.scenes.liveScene);
    const go = el('div', {}, btn(ours ? 'Set up OBS again' : 'Set up OBS', () => act('obs-setup', { scene: pick.value }).then((r) => r && toast(r.added.length ? `Added ${r.added.length} items to OBS` : 'Everything was already there')), ours ? '' : 'main'));
    go.style.marginTop = '14px';
    return [field('Where should the live overlays go?', pick), go];
  });
  setup.test.set(obs && ours ? 'now' : 'later', S.config.ownOverlays.Alerts ? `Your own alerts are in use on ${S.liveScene}, so test those where you made them. MARVIN's test alert only shows on the Starting Soon and Be Right Back scenes.` : "Send a test alert and look at the OBS preview. If you see it but viewers wouldn't hear it, check that OBS is capturing Desktop Audio.");
}

// ---------- bringing in what you already have ----------
const bring = {};
const part = (title, about, ...kids) => el('section', {}, el('h3', {}, title), p(about), ...kids);
function buildBring() {
  Object.assign(bring, { obs: el('div'), obsOut: el('div'), words: el('div'), wordsOut: el('div'), code: null, rewards: el('div'), rewardsOut: el('div') });
  return el('div', { class: 'bring' }, el('h2', {}, 'Bring in what you already have'), p('Optional. Looking changes nothing. You choose what to use after seeing the list.'),
    part('Overlays already in OBS', 'Keep using your own alerts, chat or goals, for example from StreamElements or Streamlabs. MARVIN hides his version and leaves yours as it is.', bring.obs, bring.obsOut),
    part('Blocked words on Twitch', 'Twitch goes on blocking these by itself. With a copy, MARVIN also keeps them out of the messages shown in alerts.', bring.words, bring.wordsOut),
    part('Channel point rewards on Twitch', 'Let MARVIN show an alert or switch scene when a viewer redeems a reward you made yourself. He can\'t refund those, so if one fails you refund it on Twitch.', bring.rewards, bring.rewardsOut));
}
function updateBring() {
  const connected = S.twitch.status === 'connected';
  draw(bring.obs, [S.obs.connected, S.config.ownOverlays], () => {
    const used = Object.entries(S.config.ownOverlays).filter(([, v]) => v);
    return [used.length > 0 && p(`Yours in use: ${used.map(([k, v]) => `${v} for ${k.toLowerCase()}`).join(', ')}.`, ''), S.obs.connected ? btn('Look in OBS', lookObs) : p('Connect OBS first.')].filter(Boolean);
  });
  if (S.canReadTerms) bring.code = null;
  draw(bring.words, [connected, S.canReadTerms, bring.code], () => {
    if (!connected) return p('Connect Twitch first.');
    if (S.canReadTerms) return btn('Look for blocked words', lookWords);
    if (bring.code) return el('div', { class: 'device' }, el('p', {}, 'Open ', el('a', { href: bring.code.url, target: '_blank', rel: 'noopener' }, 'Twitch activation'), ' and check that the code matches:'), el('p', { class: 'code' }, bring.code.code), p('Keep this off stream. This page updates by itself once you approve.'));
    return [p('MARVIN needs one more permission from you, to read the list. He reconnects to Twitch afterwards, which takes a few seconds, so do this while you are not live.', ''), btn('Allow on Twitch', async () => { bring.code = await act('login'); updateBring(); })];
  });
  draw(bring.rewards, connected, () => (connected ? btn('Look for rewards', lookRewards) : p('Connect Twitch first.')));
}
const OVERLAY = { Alerts: 'Alerts', Chat: 'Chat', Goals: 'Goals', Poll: 'Poll and prediction', 'Latest events': 'Latest events' };
async function lookObs() {
  const r = await act('obs-look');
  if (!r) return;
  const own = S.config.ownOverlays;
  if (!r.sources.length && !Object.values(own).some(Boolean)) { bring.obsOut.replaceChildren(p('No browser sources of yours found in OBS.', '')); return; }
  const picks = Object.entries(OVERLAY).map(([role, label]) => {
    const names = [...new Set([...r.sources.map((s) => s.name), own[role]].filter(Boolean))];
    const like = r.sources.filter((s) => s.looks === role);
    return { role, label, input: select([['', "MARVIN's"], ...names.map((n) => [n, `Mine: ${n}`])], own[role] || (like.length === 1 && !Object.values(own).some(Boolean) ? like[0].name : '')) };
  });
  const notes = el('div', { role: 'status' });
  bring.obsOut.replaceChildren(
    el('div', {}, ...r.sources.map((s) => el('div', { class: 'line' }, el('span', {}, el('b', {}, s.name), el('span', { class: 'dim' }, ` ${s.from}, ${s.scenes.length ? `on ${s.scenes.join(', ')}` : 'not on a scene'}`))))),
    p(`Choose who shows what on ${S.liveScene}. If one source shows several things, as StreamElements overlays often do, choose it for each of them.`, ''),
    el('div', { class: 'grid' }, ...picks.map((x) => field(x.label, x.input))),
    btn('Use these', async () => {
      const done = await act('obs-own', Object.fromEntries(picks.map((x) => [x.role, x.input.value])), 'Done. Check the OBS preview.');
      if (done) notes.replaceChildren(...done.notes.map((n) => p(n, 'note')));
    }, 'main'), notes);
}
async function lookWords() {
  const r = await act('terms-look');
  if (!r) return;
  const extra = [r.already && `${r.already} already in MARVIN`, r.temporary && `${r.temporary} temporary (left out)`, r.unusable.length && `${r.unusable.length} MARVIN can't match (left out)`].filter(Boolean);
  const all = r.add.length + r.already + r.temporary + r.unusable.length;
  const list = (title, words) => words.length > 0 && el('details', {}, el('summary', {}, title), el('p', { class: 'words' }, words.join(', ')));
  bring.wordsOut.replaceChildren(...[
    p(all ? `Found ${some(all, 'word')} on Twitch. ${r.add.length} new${extra.length ? `, ${extra.join(', ')}` : ''}.` : 'You have no blocked words on Twitch.', ''),
    list('Show the new words (they may be offensive, so not on stream)', r.add), list('Show the ones left out', r.unusable),
    r.add.length > 0 && btn(`Copy ${some(r.add.length, 'word')} to MARVIN`, async () => {
      if (isDirty('Moderation')) { toast('You have unsaved changes in Moderation. Save them first.', true); return; }
      const done = await act('terms-add', { terms: r.add });
      if (!done) return;
      bring.wordsOut.replaceChildren(p('Copied. You can edit them in Moderation, under Always delete these words.', ''));
      toast(`Copied ${some(done.added.length, 'word')}`, false, () => act('terms-remove', { terms: done.added }, 'Removed again').then((x) => x && bring.wordsOut.replaceChildren()));
    }, 'main')].filter(Boolean));
}
async function lookRewards() {
  const r = await act('rewards-look');
  if (!r) return;
  if (!r.rewards.length) { bring.rewardsOut.replaceChildren(p('No other rewards found on your channel.', '')); return; }
  const list = r.rewards.map((w) => {
    const on = check(`${w.title}, ${w.cost} points`, false);
    const what = select([['alert', 'Show an alert'], ['scene', 'Switch OBS scene for a while']], 'alert'); const scene = select(S.obs.scenes, ''); const secs = num(10, 1);
    const more = el('div', { class: 'grid', hidden: true }, field('Scene', scene), field('For how long (seconds)', secs));
    const opts = el('div', { hidden: true }, field('What it does', what), more);
    on.input.onchange = () => { opts.hidden = !on.input.checked; };
    what.onchange = () => { more.hidden = what.value !== 'scene'; };
    return { on: on.input, read: () => ({ id: w.id, action: what.value, scene: scene.value, seconds: secs.value }), node: el('div', { class: 'reward' }, on.node, opts) };
  });
  bring.rewardsOut.replaceChildren(el('div', {}, ...list.map((x) => x.node)), btn('Use the ticked ones', () => act('rewards-link', { rewards: list.filter((x) => x.on.checked).map((x) => x.read()) }).then((d) => {
    if (!d) return;
    toast(`MARVIN now reacts to ${some(d.added, 'reward')}`); rebuildRewards();
    bring.rewardsOut.replaceChildren(p('Done. You can see them in Commands, under Channel point rewards.', ''));
  }), 'main'));
}

// ---------- shell ----------
const BUILD = { Streams: buildStreams, Moderation: buildModeration, Commands: buildCommands, Overlays: buildOverlays, Setup: buildSetup };
function drawTabs() {
  if (!$('tabs').children.length) $('tabs').append(...TABS.map((x) => { const b = btn(x, () => show(x)); b.dataset.tab = x; return b; }), el('span', { class: 'note', hidden: !S.demo }, 'Demo: made-up chat, nothing reaches Twitch.'));
  const unsaved = dirty();
  for (const b of $('tabs').querySelectorAll('button')) {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    draw(b, unsaved.includes(b.dataset.tab), () => [b.dataset.tab, unsaved.includes(b.dataset.tab) && symbol('wait'), unsaved.includes(b.dataset.tab) && el('span', { class: 'sr' }, ' has unsaved changes')]);
  }
}
function show(t) {
  tab = t;
  const isLive = t === 'Live';
  document.body.classList.toggle('fixed', isLive);
  $('main').classList.toggle('live', isLive);
  if (!isLive && !isDirty(t)) built[t] = BUILD[t]();
  $('main').replaceChildren(isLive ? live.node : built[t]);
  if (isLive) toEnd(); else scrollTo(0, 0);
  update();
}
function update() {
  if (S.config.theme.accent !== update.accent) { update.accent = S.config.theme.accent; paint(update.accent); }
  drawTop(); drawStatus(); drawTabs();
  updateLive();
  if (tab === 'Setup') updateSetup();
  if (tab === 'Streams') updateStreams();
}
connect({
  online(on) { online = on; drawTop(); },
  state(s) { const first = !S; S = s; if (first) { buildLive(); show(s.demo || s.twitch.user ? 'Live' : 'Setup'); } else update(); },
  history(list) { chat = list.slice(); live.feed?.replaceChildren(...chat.map(line)); if (live.feed) { toEnd(); drawHere(); } },
  chat: addLine,
  'chat-remove'(ids) { chat = chat.filter((m) => !ids.includes(m.id)); for (const n of [...live.feed.children]) if (ids.includes(n.dataset.id)) n.remove(); },
  'chat-approve'(m) { const i = chat.findIndex((x) => x.id === m.id); if (i >= 0) chat[i] = m; for (const n of live.feed.children) if (n.dataset.id === m.id) n.replaceWith(line(m)); },
});
