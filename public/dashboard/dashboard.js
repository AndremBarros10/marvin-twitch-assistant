import { connect, el, messageParts, readable } from '/live.js';

const $ = (id) => document.getElementById(id);
let S = null;
let tab = 'Live';
let chat = [];
let device = null;
const TABS = ['Live', 'Streams', 'Moderation', 'Commands', 'Overlays', 'Setup'];

let toastTimer;
function toast(msg, err) {
  $('toast').textContent = msg;
  $('toast').className = err ? 'show err' : 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').className = ''; }, err ? 5000 : 2200);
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

const btn = (label, onclick, cls = '') => el('button', { type: 'button', class: cls, onclick }, label);
const panel = (title, ...kids) => el('section', {}, title && el('h2', {}, title), ...kids);
const field = (label, input) => el('label', {}, el('span', {}, label), input);
const check = (label, checked) => { const input = el('input', { type: 'checkbox', checked }); return { input, node: el('label', { class: 'check' }, input, el('span', {}, label)) }; };
const num = (value, min = 0, extra = {}) => el('input', { type: 'number', value, min, ...extra });
const select = (options, value) => el('select', { value }, ...options.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return el('option', { value: v, selected: v === value }, t); }));
const time = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// ---------- Live ----------
const live = {};
function buildLive() {
  live.feed = el('div', { class: 'feed', tabIndex: 0, 'aria-label': 'Chat' });
  const say = el('input', { placeholder: 'Send a message as you', maxLength: 500, 'aria-label': 'Message' });
  live.review = el('div', { class: 'scroll' });
  live.log = el('div', { class: 'scroll' });
  live.scenes = el('div', { class: 'btns' });
  live.shield = el('div');
  live.here = el('div', { class: 'scroll' });
  live.vote = el('div');
  const title = el('input', { placeholder: 'Question', maxLength: 60, 'aria-label': 'Question' });
  const choices = el('textarea', { placeholder: 'One choice per line', 'aria-label': 'Choices' });
  const secs = num(60, 15);
  const start = (kind) => act(kind, { title: title.value, choices: choices.value.split('\n'), seconds: secs.value }, 'Started').then((r) => { if (r) { title.value = ''; choices.value = ''; } });
  live.form = el('div', {}, field('Question', title), field('Choices', choices), field('Open for (seconds)', secs), el('div', { class: 'btns' }, btn('Start poll', () => start('poll')), btn('Start prediction', () => start('prediction'))));
  live.node = el('div', { class: 'live' },
    panel('Chat', live.feed, el('form', { class: 'say', onsubmit: (e) => { e.preventDefault(); if (say.value.trim()) act('say', { text: say.value }).then((r) => { if (r) say.value = ''; }); } }, say, el('button', {}, 'Send'))),
    el('div', { class: 'col' }, panel('Needs your decision', live.review), panel('What MARVIN did', live.log)),
    el('div', { class: 'col' }, panel('Scenes', live.scenes), panel('Who is here', live.here), panel('Raid or hate attack', live.shield), panel('Poll or prediction', live.vote, live.form)));
  live.feed.replaceChildren(...chat.map(line));
}
const ago = (d) => (d < 1 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`);
const viewerTag = (v) => (v.status === 'new' ? 'first time here' : `${v.streams} streams, last seen ${ago(v.days)}`);
const line = (m) => el('div', { 'data-id': m.id, class: m.verdict === 'allow' ? '' : 'held' }, el('b', { style: { color: readable(m.color) } }, m.name), m.viewer?.first && el('i', { class: `tag ${m.viewer.status}` }, viewerTag(m.viewer)), ' ', ...messageParts(m), m.verdict !== 'allow' && el('i', {}, ' (held off stream)'));
function addLine(m) {
  chat.push(m);
  if (chat.length > 150) chat.shift();
  if (!live.feed) return;
  const atEnd = live.feed.scrollHeight - live.feed.scrollTop - live.feed.clientHeight < 60;
  live.feed.append(line(m));
  while (live.feed.children.length > 150) live.feed.firstChild.remove();
  if (atEnd) live.feed.scrollTop = live.feed.scrollHeight;
}
/** Redraw only when the data changed, so buttons don't vanish mid-click. */
function draw(node, data, make) {
  const key = JSON.stringify(data);
  if (node.dataset.key === key) return;
  node.dataset.key = key;
  node.replaceChildren(...[make()].flat().filter(Boolean));
}
const DID = { delete: 'Deleted', timeout: 'Timed out', ban: 'Banned', allow: 'Allowed', error: 'Problem', shield: '', scene: '' };
function updateLive() {
  draw(live.review, S.review, () => (S.review.length ? S.review.map((r) => {
    const decide = (decision, done) => () => act('review', { id: r.id, decision }, done);
    return el('div', { class: 'item' }, el('p', {}, el('b', {}, r.user), ' ', r.text), el('p', { class: 'dim' }, r.reason, r.already && `. ${r.already}.`),
      el('div', { class: 'btns' }, btn(r.already ? 'Undo timeout' : 'Allow', decide('allow', 'Allowed')), !r.already && btn('Delete', decide('delete', 'Deleted')), !r.already && btn('Time out', decide('timeout', 'Timed out')), btn('Ban', decide('ban', 'Banned'), 'bad')));
  }) : el('p', { class: 'dim' }, 'Nothing waiting. Unclear messages and suggested bans show up here.')));
  draw(live.log, S.log, () => (S.log.length ? S.log.slice(0, 60).map((e) => el('div', { class: 'item' },
    el('p', {}, el('span', { class: 'dim' }, `${time(e.at)} `), `${DID[e.kind] ?? ''} `, e.user && el('b', {}, e.user), ' ', e.text), (e.reason || e.seconds) && el('p', { class: 'dim' }, [e.reason, e.seconds && `${e.seconds}s`, e.byYou && 'by you', e.undone && 'undone'].filter(Boolean).join(', ')),
    ['timeout', 'ban'].includes(e.kind) && !e.undone && btn('Undo', () => act('undo', { id: e.id }, 'Undone')))) : el('p', { class: 'dim' }, 'No actions yet.')));
  const starting = S.obs.scene === S.sceneNames.starting && S.countdownEndsAt > Date.now();
  draw(live.scenes, [S.obs, S.countdownEndsAt, S.goLiveAfter, S.config.scenes.autoLive, starting], () => (S.obs.connected
    ? [starting && S.config.scenes.autoLive && el('p', {}, S.goLiveAfter ? `Going to ${S.liveScene} at ${new Date(S.countdownEndsAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}. Your camera will be on air.` : 'Staying here when the countdown ends.'),
      starting && btn('Add 2 minutes', () => act('countdown-add', {}, 'Added 2 minutes')),
      starting && S.config.scenes.autoLive && btn(S.goLiveAfter ? "Don't switch" : 'Switch after all', () => act('countdown-wait', { wait: S.goLiveAfter })),
      ...S.obs.scenes.map((s) => btn(s, () => act('obs-scene', { scene: s }), s === S.obs.scene ? 'main' : '')), btn('Restart countdown', () => act('countdown', {}, 'Countdown restarted'))]
    : el('p', { class: 'dim' }, S.obs.error || 'OBS is not connected')));
  draw(live.here, [S.here, Boolean(S.stream)], () => {
    if (!S.stream) return el('p', { class: 'dim' }, 'Fills up with the people chatting while you are live.');
    if (!S.here.length) return el('p', { class: 'dim' }, 'Nobody has chatted yet.');
    const group = (status, title) => { const l = S.here.filter((p) => p.status === status); return l.length ? [el('h3', {}, `${title} (${l.length})`), ...l.map((p) => el('p', {}, el('b', {}, p.name), p.status !== 'new' && el('span', { class: 'dim' }, ` ${viewerTag(p)}`)))] : []; };
    return [...group('new', 'First time here'), ...group('returning', 'Came back'), ...group('regular', 'Regulars')];
  });
  draw(live.shield, S.shield, () => [el('p', { class: 'dim' }, 'Shield Mode locks chat down using the rules you set in Twitch.'), btn(S.shield ? 'Turn Shield Mode off' : 'Turn Shield Mode on', () => act('shield', { on: !S.shield }), S.shield ? 'main' : 'bad')]);
  const running = (S.poll && !S.poll.done) || (S.prediction && !S.prediction.done);
  live.form.hidden = Boolean(running);
  draw(live.vote, [S.poll, S.prediction], () => [
    S.poll && el('div', { class: 'item' }, el('p', {}, el('b', {}, S.poll.title)), ...S.poll.choices.map((c) => el('p', {}, `${c.title}: ${c.votes}`)), !S.poll.done && btn('End poll', () => act('poll-end', {}, 'Poll ended'))),
    S.prediction && el('div', { class: 'item' }, el('p', {}, el('b', {}, S.prediction.title)), ...S.prediction.outcomes.map((o) => el('p', {}, `${o.title}: ${o.points} points `, !S.prediction.done && btn('This won', () => act('prediction-end', { winner: o.id }, 'Paid out')))), !S.prediction.done && btn('Cancel and refund', () => act('prediction-end', {}, 'Refunded'))),
  ]);
}

// ---------- settings ----------
function buildModeration() {
  const m = S.config.moderation;
  const c = Object.fromEntries([['enabled', 'Moderate chat'], ['exemptVips', 'Let VIPs post links and skip spam checks'], ['slurFilter', 'Slurs'], ['scamFilter', 'Scams and viewer-bot adverts'], ['linkFilter', 'Links that are not on your allowed list'], ['repeatFilter', 'Repeated messages'], ['floodFilter', 'Sending messages too fast'], ['capsFilter', 'Mostly capitals']].map(([k, l]) => [k, check(l, m[k])]));
  const n = Object.fromEntries([['repeatCount', 'Same message within 30s'], ['floodCount', 'Messages within 10s'], ['mentionLimit', 'Most people tagged at once'], ['strikesBeforeTimeout', 'Deleted messages before a timeout'], ['spamTimeout', 'Spam timeout (seconds)'], ['severeTimeout', 'Slur and scam timeout (seconds)'], ['permitSeconds', '!permit lasts (seconds)']].map(([k, l]) => [k, { input: num(m[k], 1), label: l }]));
  const t = Object.fromEntries([['blockedTerms', 'Always delete these words, one per line'], ['watchTerms', 'Ask me about these words'], ['allowedDomains', 'Allowed sites']].map(([k, l]) => [k, { input: el('textarea', { value: m[k].join('\n') }), label: l }]));
  return el('div', { class: 'wide' }, panel('Chat moderation', c.enabled.node, c.exemptVips.node, el('p', { class: 'dim' }, 'You and your mods are never moderated. MARVIN deletes and times out by itself, and leaves bans to you.'),
    el('h3', {}, 'What to catch'), ...['slurFilter', 'scamFilter', 'linkFilter', 'repeatFilter', 'floodFilter', 'capsFilter'].map((k) => c[k].node),
    el('p', { class: 'dim' }, 'The built-in slur list is short and covers English and Portuguese. Add more words below, and keep Twitch AutoMod on as a second layer.'),
    el('h3', {}, 'Words and sites'), ...Object.values(t).map((x) => field(x.label, x.input)),
    el('h3', {}, 'Limits'), el('div', { class: 'grid' }, ...Object.values(n).map((x) => field(x.label, x.input))),
    btn('Save moderation', () => save('moderation', { ...Object.fromEntries(Object.entries(c).map(([k, x]) => [k, x.input.checked])), ...Object.fromEntries(Object.entries(n).map(([k, x]) => [k, x.input.value])), ...Object.fromEntries(Object.entries(t).map(([k, x]) => [k, x.input.value.split('\n')])) }), 'main')));
}

/** Editable rows for a list setting. cols: [key, heading, makeInput] */
function rows(section, cols, blank, items = S.config[section]) {
  const box = el('div');
  const add = (item) => {
    const on = el('input', { type: 'checkbox', checked: item.enabled, 'aria-label': 'On' });
    const inputs = cols.map(([k, h, make]) => { const i = make(item[k]); i.setAttribute('aria-label', h); return [k, i]; });
    const row = el('div', { class: `edit ${section}` }, on, ...inputs.map(([, i]) => i), btn('Remove', () => row.remove()));
    row.read = () => ({ enabled: on.checked, ...Object.fromEntries(inputs.map(([k, i]) => [k, i.value])) });
    box.append(row);
  };
  items.forEach(add);
  return el('div', {}, el('div', { class: `edit head ${section}` }, el('span'), ...cols.map(([, h]) => el('span', {}, h))), box,
    el('div', { class: 'btns' }, btn('Add', () => add(blank)), btn('Save', () => save(section, [...box.children].map((r) => r.read())), 'main')));
}
const txt = (value) => el('input', { value, maxLength: 450 });

function buildPersona() {
  const p = S.config.persona;
  const on = check('Give MARVIN a personality', p.enabled); const idle = check('Keep the character on screen between lines', p.idle);
  const much = select([['quiet', 'Quiet: only answers when spoken to'], ['normal', 'Normal: also reacts to subs, gifts, bits and raids'], ['chatty', 'Chatty: also greets viewers and fills silences']], p.chattiness);
  const lang = select([['en', 'English'], ['pt', 'Português']], p.language);
  const lines = el('textarea', { value: p.lines.join('\n') });
  return panel('Personality', el('p', { class: 'dim' }, 'Viewers can type !marvin, or start a message with "Marvin". His lines appear in chat signed [MARVIN], since they are posted from your account.'),
    on.node, idle.node, el('div', { class: 'grid' }, field('How talkative', much), field('Language', lang)), field('Your own lines for quiet moments, one per line (Chatty only)', lines),
    btn('Save personality', () => save('persona', { enabled: on.input.checked, idle: idle.input.checked, chattiness: much.value, language: lang.value, lines: lines.value.split('\n') }), 'main'));
}

function buildCommands() {
  return el('div', { class: 'wide' }, buildPersona(),
    panel('Commands', el('p', { class: 'dim' }, 'Replies can use {user}, {args}, {uptime} and {count}. Always on: !commands, !uptime, and for mods !so, !permit and !cmd set/del.'),
      rows('commands', [['name', 'Name', txt], ['reply', 'Reply', txt], ['level', 'Who can use it', (v) => select(['everyone', ['sub', 'subs'], ['vip', 'VIPs'], ['mod', 'mods'], ['broadcaster', 'only me']], v)], ['cooldown', 'Wait (s)', (v) => num(v)]], { name: '', reply: '', level: 'everyone', cooldown: 10, enabled: true })),
    panel('Timed messages', el('p', { class: 'dim' }, 'Posted only while you are live, and only after enough new chat lines.'),
      rows('timers', [['text', 'Message', txt], ['minutes', 'Minutes', (v) => num(v, 1)], ['minLines', 'Chat lines', (v) => num(v)]], { text: '', minutes: 20, minLines: 5, enabled: true })),
    buildRewards());
}
function buildRewards() {
  const title = el('input', { maxLength: 45 }); const cost = num(100, 1); const secs = num(10, 1);
  const what = select([['alert', 'Show an alert'], ['scene', 'Switch OBS scene for a while']], 'alert');
  const scene = select(S.obs.scenes, '');
  const extra = el('div', { class: 'grid', hidden: true }, field('Scene', scene), field('For how long (seconds)', secs));
  what.onchange = () => { extra.hidden = what.value !== 'scene'; };
  return panel('Channel point rewards', el('p', { class: 'dim' }, 'Twitch has opened channel points to more streamers, but may still require Affiliate or Partner for rewards made by apps. Twitch only lets MARVIN run rewards it created, so make them here.'),
    ...S.config.rewards.map((r) => el('div', { class: 'item' }, `${r.title} (${r.cost} points): ${r.action === 'scene' ? `shows ${r.scene} for ${r.seconds}s` : 'shows an alert'} `, btn('Delete', () => act('reward-delete', { id: r.id }, 'Deleted').then(reloadSoon)))),
    el('div', { class: 'grid' }, field('Name', title), field('Cost', cost), field('What it does', what)), extra,
    btn('Create reward', () => act('reward-create', { title: title.value, cost: cost.value, action: what.value, scene: scene.value, seconds: secs.value }, 'Reward created').then((r) => r && reloadSoon()), 'main'));
}
const reloadSoon = () => setTimeout(() => show(tab), 200);

function buildOverlays() {
  const { theme, alerts, scenes } = S.config;
  const accent = el('input', { type: 'color', value: theme.accent }); const name = txt(theme.name);
  const opacity = el('input', { type: 'range', min: 0.3, max: 1, step: 0.05, value: theme.opacity }); const fade = num(theme.chatFade);
  const LABEL = { follow: 'Follow', sub: 'New sub', resub: 'Resub', gift: 'Gifted subs', cheer: 'Bits', raid: 'Raid', reward: 'Reward' };
  const a = Object.entries(LABEL).map(([k, l]) => { const on = el('input', { type: 'checkbox', checked: alerts[k].enabled, 'aria-label': `${l} on` }); const t = txt(alerts[k].text); t.setAttribute('aria-label', `${l} text`); return { k, on, t, node: el('div', { class: 'edit alerts' }, on, el('span', {}, l), t, btn('Test', () => act('test-alert', { kind: k }, 'Sent to the alert overlay'))) }; });
  const volume = el('input', { type: 'range', min: 0, max: 1, step: 0.05, value: alerts.volume }); const seconds = num(alerts.seconds, 1);
  const cheerMin = num(alerts.cheer.minimum, 1); const raidMin = num(alerts.raid.minimum, 1);
  const s = [['starting', 'Starting soon'], ['brb', 'Break'], ['ending', 'Ending']].map(([k, l]) => ({ k, l, title: txt(scenes[k].title), subtitle: txt(scenes[k].subtitle) }));
  const minutes = num(scenes.starting.minutes, 1); const so = check('Shout out raiders automatically', scenes.autoShoutoutRaids);
  const first = check('When I press Start Streaming, open on Starting Soon', scenes.autoStarting); const go = check('When the countdown ends, switch to my live scene', scenes.autoLive);
  const urls = [['Alerts', 'alerts', '900 x 320'], ['Chat', 'chat', '440 x 620'], ['Goals', 'goals', '440 x 200'], ['Poll and prediction', 'poll', '440 x 380'], ['Latest events', 'events', '900 x 60'], ['Camera frame', 'camera', '640 x 404'], ['MARVIN character', 'marvin', '480 x 150'], ['Starting soon', 'scene?type=starting', '1920 x 1080'], ['Break', 'scene?type=brb', '1920 x 1080'], ['Ending', 'scene?type=ending', '1920 x 1080']];
  return el('div', { class: 'wide' },
    panel('Look', el('div', { class: 'grid' }, field('Accent colour', accent), field('Name on the scenes and camera (blank uses your channel name)', name), field('How solid the boxes are', opacity), field('Fade chat after (seconds, 0 keeps it)', fade)), btn('Save look', () => save('theme', { accent: accent.value, name: name.value, opacity: opacity.value, chatFade: fade.value }), 'main')),
    buildCamera(),
    panel('Alerts', el('p', { class: 'dim' }, 'Text can use {user}, {amount} and {reward}. Save before testing changes.'), ...a.map((x) => x.node),
      el('div', { class: 'grid' }, field('Volume', volume), field('Seconds on screen', seconds), field('Smallest cheer (bits)', cheerMin), field('Smallest raid (viewers)', raidMin)),
      btn('Save alerts', () => save('alerts', { volume: volume.value, seconds: seconds.value, ...Object.fromEntries(a.map((x) => [x.k, { enabled: x.on.checked, text: x.t.value, ...(x.k === 'cheer' && { minimum: cheerMin.value }), ...(x.k === 'raid' && { minimum: raidMin.value }) }])) }), 'main')),
    panel('Goals', rows('goals', [['metric', 'Counts', (v) => select([['followers', 'Followers'], ['subs', 'Subs']], v)], ['label', 'Label', txt], ['target', 'Target', (v) => num(v, 1)]], { metric: 'followers', label: 'Follower goal', target: 100, enabled: true })),
    panel('Scenes', ...s.map((x) => el('div', { class: 'grid' }, field(`${x.l} title`, x.title), field(`${x.l} subtitle`, x.subtitle))), field('Countdown (minutes)', minutes), first.node, go.node, so.node,
      btn('Save scenes', () => save('scenes', { ...Object.fromEntries(s.map((x) => [x.k, { title: x.title.value, subtitle: x.subtitle.value, ...(x.k === 'starting' && { minutes: minutes.value }) }])), autoShoutoutRaids: so.input.checked, autoStarting: first.input.checked, autoLive: go.input.checked, liveScene: scenes.liveScene }), 'main')),
    panel('Overlay addresses', el('p', { class: 'dim' }, 'Setup can add these to OBS for you. To add one by hand, use a Browser source with this address and size.'),
      ...urls.map(([l, p, size]) => el('div', { class: 'item' }, `${l}, ${size} `, el('code', {}, `${location.origin}/overlay/${p}`), ' ', btn('Copy', () => navigator.clipboard.writeText(`${location.origin}/overlay/${p}`).then(() => toast('Copied')))))));
}

function buildCamera() {
  const c = S.config.camera;
  const position = select([['none', 'No camera'], ['bottom-left', 'Bottom left'], ['bottom-right', 'Bottom right'], ['bottom-center', 'Bottom centre'], ['top-left', 'Top left'], ['top-right', 'Top right']], c.position);
  const size = select([['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], c.size);
  const names = [...new Set([...S.obs.sources ?? [], c.source].filter(Boolean))];
  const source = select([['', 'Just add the frame'], ...names.map((n) => [n, n])], c.source);
  return panel('Camera', el('p', { class: 'dim' }, `Puts a frame on ${S.liveScene} and moves the other overlays out of its way. If you pick your camera, it is cropped to 16:9 and moved behind the frame. Nothing else of yours moves.`),
    el('div', { class: 'grid' }, field('Position', position), field('Size', size), field('Camera source in OBS', source)),
    btn('Apply to OBS', () => act('arrange', { position: position.value, size: size.value, source: source.value }, 'Layout applied'), 'main'));
}

const setup = {};
const long = (min) => (min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${min % 60}m`);
const some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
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
const factList = (s) => el('dl', {}, ...facts(s).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
const day = (t) => new Date(t).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
function buildStreams() {
  streams.now = el('div');
  const box = el('div', { class: 'wide' }, streams.now, el('p', { class: 'dim' }, 'Loading...'));
  act('history').then((h) => {
    if (!h) return;
    box.replaceChildren(streams.now,
      panel('Past streams', !h.streams.length && el('p', { class: 'dim' }, 'Your first summary appears here when you end a stream.'), ...h.streams.map((s, i) => el('details', { open: i === 0 && !S.stream }, el('summary', {}, el('b', {}, day(s.startedAt)), el('span', { class: 'dim' }, ` ${long(s.minutes)}, ${some(s.chatters, 'chatter')}, ${some(s.follows.length, 'new follower')}`)), factList(s),
        s.actions.length ? el('details', {}, el('summary', {}, 'What MARVIN and you moderated'), ...s.actions.map((a) => el('p', {}, el('span', { class: 'dim' }, `${time(a.at)} `), `${DID[a.kind]} `, el('b', {}, a.user), ` ${a.text} `, el('span', { class: 'dim' }, a.reason ?? '')))) : null,
        btn('Copy summary', () => navigator.clipboard.writeText([`Stream summary, ${day(s.startedAt)}`, ...facts(s).filter(([k]) => k !== 'Moderation').map(([k, v]) => `${k}: ${v}`)].join('\n')).then(() => toast('Copied')))))),
      panel('Your regulars', el('p', { class: 'dim' }, `People who chatted in at least 3 streams. MARVIN has met ${some(h.known, 'person', 'people')} since he started counting, and forgets anyone away for a year. This stays on your PC.`),
        el('form', { class: 'person', onsubmit: (e) => { e.preventDefault(); const name = e.target.elements.who.value.trim(); if (name) act('forget', { id: name }, `Forgot ${name}`).then((r) => r && reloadSoon()); } }, el('input', { name: 'who', placeholder: 'Forget anyone by name', 'aria-label': 'Name to forget' }), el('button', {}, 'Forget')),
        ...h.regulars.map((v) => el('div', { class: 'item person' }, el('span', {}, el('b', {}, v.name), el('span', { class: 'dim' }, ` ${v.streams} streams, ${some(v.messages, 'message')}, last seen ${ago(v.days)}`)), btn('Forget', () => act('forget', { id: v.id }, `Forgot ${v.name}`).then((r) => r && reloadSoon()))))));
  });
  return box;
}
const streams = {};
const updateStreams = () => draw(streams.now, S.stream, () => S.stream && panel('This stream so far', factList(S.stream)));

function buildSetup() {
  setup.twitch = el('div'); setup.obs = el('div');
  const id = txt(S.config.twitch.clientId);
  const url = txt(S.config.obs.url); const pass = el('input', { type: 'password', autocomplete: 'off', placeholder: S.config.obs.hasPassword ? 'Saved. Type to replace it.' : '' });
  setup.node = el('div', { class: 'wide' },
    panel('1. Twitch', el('p', {}, 'Create an app at ', el('a', { href: 'https://dev.twitch.tv/console/apps/create', target: '_blank', rel: 'noopener' }, 'dev.twitch.tv'), '. The name must be unique, for example marvin-yourchannel. Use ', el('code', {}, 'https://localhost'), ' as the redirect URL, and set the client type to Public. Then paste its client ID here. You do not need a client secret.'),
      field('Client ID', id), el('div', { class: 'btns' }, btn('Save and connect', async () => { if (await save('twitch', { clientId: id.value }, '')) { device = await act('login'); updateSetup(); } }, 'main')), setup.twitch),
    panel('2. OBS', el('p', {}, 'In OBS, open Tools, then WebSocket Server Settings. Tick Enable WebSocket server, then Show Connect Info to see the password.'),
      el('div', { class: 'grid' }, field('Address', url), field('Password', pass)), btn('Save and connect', () => save('obs', { url: url.value, password: pass.value, enabled: true }), 'main'), setup.obs));
  return setup.node;
}
function updateSetup() {
  if (S.twitch.status === 'connected') device = null;
  draw(setup.twitch, [S.twitch, device], () => [
    device && el('div', { class: 'item' }, el('p', {}, 'Open ', el('a', { href: device.url, target: '_blank', rel: 'noopener' }, 'Twitch activation'), ' and check that the code matches:'), el('p', { class: 'code' }, device.code), el('p', { class: 'dim' }, 'Keep this off stream. This page updates by itself once you approve.')),
    el('p', {}, S.twitch.user ? `Connected as ${S.twitch.user}. ` : 'Not connected. ', el('span', { class: 'dim' }, S.twitch.detail)), S.twitch.user && btn('Disconnect', () => act('logout'))]);
  draw(setup.obs, [S.obs.connected, S.obs.error, S.obs.scenes], () => {
    if (!S.obs.connected) return el('p', { class: 'dim' }, S.obs.error);
    const pick = select([['', 'Make a new scene called MARVIN Live'], ...S.obs.scenes.filter((s) => !Object.values(S.sceneNames).includes(s)).map((s) => [s, `Add to my scene: ${s}`])], '');
    return [el('h3', {}, 'Build the scenes'), el('p', { class: 'dim' }, 'Adds Starting Soon, Be Right Back and Ending scenes, plus the overlays on your live scene. Nothing you already have is changed or removed.'), field('Where should the live overlays go?', pick),
      btn('Set up OBS', () => act('obs-setup', { scene: pick.value }).then((r) => r && toast(r.added.length ? `Added ${r.added.length} items to OBS` : 'Everything was already there')), 'main')];
  });
}

// ---------- shell ----------
const BUILD = { Streams: buildStreams, Moderation: buildModeration, Commands: buildCommands, Overlays: buildOverlays, Setup: buildSetup };
function show(t) {
  tab = t;
  $('tabs').replaceChildren(...TABS.map((x) => { const b = btn(x, () => show(x)); b.setAttribute('aria-current', x === tab); return b; }));
  if (t === 'Live') { $('main').replaceChildren(live.node); live.feed.scrollTop = live.feed.scrollHeight; } else $('main').replaceChildren(BUILD[t]());
  update();
}
function update() {
  $('who').textContent = S.twitch.user ?? '';
  const tw = S.twitch.status;
  $('status').replaceChildren(el('span', { class: `dot ${tw === 'connected' ? 'ok' : tw === 'offline' ? '' : 'wait'}` }, `Twitch ${tw === 'offline' ? 'not connected' : tw}`), el('span', { class: `dot ${S.obs.connected ? 'ok' : ''}` }, S.obs.connected ? 'OBS connected' : 'OBS not connected'), el('span', {}, S.startedAt ? `Live since ${time(S.startedAt)}` : 'Not live'));
  $('banner').hidden = !S.demo;
  $('banner').textContent = 'Demo mode: chat and events are made up, and nothing reaches Twitch.';
  updateLive();
  if (tab === 'Setup') updateSetup();
  if (tab === 'Streams') updateStreams();
}
connect({
  online(on) { if (!on && S) { $('banner').hidden = false; $('banner').textContent = 'Lost contact with MARVIN. Is it still running?'; } },
  state(s) { const first = !S; S = s; if (first) { buildLive(); show(s.demo || s.twitch.user ? 'Live' : 'Setup'); } else update(); },
  history(list) { chat = list.slice(); live.feed?.replaceChildren(...chat.map(line)); if (live.feed) live.feed.scrollTop = live.feed.scrollHeight; },
  chat: addLine,
  'chat-remove'(ids) { chat = chat.filter((m) => !ids.includes(m.id)); for (const n of [...live.feed.children]) if (ids.includes(n.dataset.id)) n.remove(); },
  'chat-approve'(m) { const i = chat.findIndex((x) => x.id === m.id); if (i >= 0) chat[i] = m; for (const n of live.feed.children) if (n.dataset.id === m.id) n.replaceWith(line(m)); },
});
