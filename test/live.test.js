// Runs the real program against a pretend Twitch: login, chat, moderation, reconnects.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = 4811; const MOCK = 4812;
const calls = []; const sockets = []; let token = 'tok1'; let mid = 0; let refreshes = 0; let pendingPolls = 1;
const wait = async (fn, what, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 30)); } throw new Error(`Timed out: ${what}`); };

const mock = http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const u = new URL(req.url, 'http://x');
  const reply = (s, b) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(s === 204 ? undefined : JSON.stringify(b)); };
  if (u.pathname === '/auth/device') return reply(200, { device_code: 'dc', user_code: 'ABCD', verification_uri: 'https://www.twitch.tv/activate', interval: 0.05, expires_in: 60 });
  if (u.pathname === '/auth/token') {
    const p = new URLSearchParams(raw);
    if (p.get('grant_type') === 'refresh_token') { refreshes++; token = 'tok2'; return reply(200, { access_token: token, refresh_token: 'r2' }); }
    if (pendingPolls-- > 0) return reply(400, { status: 400, message: 'authorization_pending' });
    return reply(200, { access_token: token, refresh_token: 'r1' });
  }
  if (u.pathname === '/auth/validate') return reply(200, { user_id: '100', login: 'streamer', scopes: [] });
  if (req.headers.authorization !== `Bearer ${token}`) return reply(401, { message: 'Invalid OAuth token' });
  const c = { method: req.method, path: u.pathname.replace('/helix/', ''), query: Object.fromEntries(u.searchParams), body: raw ? JSON.parse(raw) : null };
  calls.push(c);
  if (c.path === 'moderation/chat') return reply(204);
  if (c.path === 'chat/messages') { setTimeout(() => say('Streamer', c.body.message, ['broadcaster']), 5); return reply(200, { data: [{ message_id: 'x', is_sent: true }] }); }
  if (c.path === 'streams') return reply(200, { data: [{ started_at: new Date(Date.now() - 65 * 60000).toISOString() }] });
  if (c.path === 'channels/followers') return reply(200, { total: 50, data: [] });
  if (c.path === 'subscriptions') return reply(403, { message: 'not affiliate' });
  return reply(200, { data: [] });
});
const wss = new WebSocketServer({ server: mock });
wss.on('connection', (ws) => { sockets.push(ws); ws.send(JSON.stringify({ metadata: { message_type: 'session_welcome', message_id: `w${sockets.length}` }, payload: { session: { id: `s${sockets.length}`, keepalive_timeout_seconds: 10 } } })); });
const event = (type, e, id = `m${++mid}`) => sockets.at(-1).send(JSON.stringify({ metadata: { message_type: 'notification', message_id: id, subscription_type: type }, payload: { event: e } }));
const say = (name, text, badges = [], id) => event('channel.chat.message', { message_id: `c-${name}-${++mid}`, chatter_user_id: `id-${name}`, chatter_user_login: name.toLowerCase(), chatter_user_name: name, color: '', badges: badges.map((set_id) => ({ set_id })), message: { text, fragments: [{ type: 'text', text }] } }, id);
const find = (p, f = () => true) => calls.filter((c) => c.path === p && f(c));
const post = (p, body, headers = {}) => new Promise((resolve, reject) => {
  const r = http.request({ port: PORT, host: '127.0.0.1', path: `/api/${p}`, method: 'POST', headers: { Host: `localhost:${PORT}`, 'Content-Type': 'application/json', ...headers } }, async (res) => { let b = ''; for await (const c of res) b += c; resolve({ status: res.statusCode, body: JSON.parse(b) }); });
  r.on('error', reject); r.end(JSON.stringify(body));
});

test('live run', async (t) => {
  await new Promise((r) => mock.listen(MOCK, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-'));
  const child = spawn(process.execPath, ['src/index.js'], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, PORT, DATA_DIR: dir, TWITCH_AUTH_URL: `http://127.0.0.1:${MOCK}/auth`, TWITCH_API_URL: `http://127.0.0.1:${MOCK}/helix`, TWITCH_EVENTSUB_URL: `ws://127.0.0.1:${MOCK}/ws` } });
  t.after(() => { child.kill(); wss.clients.forEach((c) => c.terminate()); mock.close(); fs.rmSync(dir, { recursive: true }); });
  await new Promise((r) => child.stdout.once('data', r));
  let state; const alerts = [];
  const ui = new WebSocket(`ws://localhost:${PORT}`);
  ui.on('message', (r) => { const m = JSON.parse(r); if (m.type === 'state') state = m.data; if (m.type === 'alert') alerts.push(m.data); });
  await wait(() => state, 'dashboard state');

  await t.test('device login connects and subscribes', async () => {
    assert.equal((await post('action/login', {})).status, 400);
    await post('config/persona', { enabled: false });
    await post('config/twitch', { clientId: 'cid' });
    assert.equal((await post('action/login', {})).body.code, 'ABCD');
    await wait(() => state.twitch.status === 'connected', 'connected');
    assert.equal(find('eventsub/subscriptions').length, 20);
    await wait(() => state.totals.followers === 50, 'followers');
    assert.equal(state.totals.subs, null);
  });
  await t.test('link is deleted, slur is timed out and queued for a ban', async () => {
    say('Linker', 'go to evil.xyz');
    await wait(() => find('moderation/chat').length === 1, 'delete');
    say('Hater', 'f4ggot');
    const b = await wait(() => find('moderation/bans')[0], 'timeout');
    assert.deepEqual([b.body.data.user_id, b.body.data.duration], ['id-Hater', 600]);
    await wait(() => state.review.length === 1, 'review');
    assert.equal(find('moderation/bans', (c) => !c.body.data.duration).length, 0, 'never bans by itself');
    await post('action/review', { id: state.review[0].id, decision: 'ban' });
    assert.equal(find('moderation/bans', (c) => c.method === 'POST' && !c.body.data.duration).length, 1);
  });
  await t.test('commands work, and the bot ignores its own lines', async () => {
    say('Viewer', '!uptime');
    await wait(() => find('chat/messages', (c) => c.body.message === 'Live for 1h 5m').length, 'uptime');
    await post('config/commands', [{ name: '!Echo', reply: '!echo {args}', level: 'everyone', cooldown: 0, enabled: true }]);
    say('Viewer', '!echo hi {uptime}');
    await wait(() => find('chat/messages', (c) => c.body.message === '!echo hi {uptime}').length, 'echo');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(find('chat/messages', (c) => c.body.message.startsWith('!echo')).length, 1, 'no loop');
    say('Viewer', '!cmd set hacked yes');
    say('Mod', '!cmd set rules Be nice', ['moderator']);
    await wait(() => state.config.commands.some((c) => c.name === 'rules'), 'mod adds a command');
    assert.ok(!state.config.commands.some((c) => c.name === 'hacked'));
  });
  await t.test('alerts: duplicates dropped, gifts not doubled, bad sub message hidden', async () => {
    event('channel.follow', { user_name: 'Ann' }, 'same'); event('channel.follow', { user_name: 'Ann' }, 'same');
    event('channel.subscribe', { user_name: 'Bo', is_gift: true });
    event('channel.subscription.gift', { user_name: 'Cy', total: 5 });
    event('channel.subscription.message', { user_name: 'Di', cumulative_months: 3, message: { text: 'visit evil.xyz' } });
    await wait(() => alerts.length >= 3, 'alerts');
    assert.deepEqual(alerts.map((a) => [a.text, a.message]), [['Ann just followed!', ''], ['Cy gifted 5 subs!', ''], ['Di resubscribed for 3 months!', '']]);
  });
  await t.test('expired token is refreshed once for parallel calls', async () => {
    token = 'expired-elsewhere';
    say('L1', 'one evil.xyz'); say('L2', 'two evil.xyz'); say('L3', 'three evil.xyz');
    await wait(() => find('moderation/chat').length === 4, 'deletes after refresh');
    assert.equal(refreshes, 1);
  });
  await t.test('survives a requested handover and a dropped connection', async () => {
    const subs = find('eventsub/subscriptions').length; const old = sockets.at(-1);
    old.send(JSON.stringify({ metadata: { message_type: 'session_reconnect', message_id: 'rc' }, payload: { session: { reconnect_url: `ws://127.0.0.1:${MOCK}/ws2` } } }));
    await wait(() => sockets.length === 2 && old.readyState === 3, 'handover');
    assert.equal(find('eventsub/subscriptions').length, subs);
    say('L4', 'four evil.xyz');
    await wait(() => find('moderation/chat').length === 5, 'delete after handover');
    sockets.at(-1).terminate();
    await wait(() => sockets.length === 3 && find('eventsub/subscriptions').length === subs + 20 && state.twitch.status === 'connected', 'reconnect');
    say('L5', 'five evil.xyz');
    await wait(() => find('moderation/chat').length === 6, 'delete after reconnect');
  });
  await t.test('other websites cannot use the control server, and secrets stay private', async () => {
    assert.equal((await post('action/shield', { on: true }, { Origin: 'https://evil.com' })).status, 403);
    assert.equal((await post('action/shield', { on: true }, { Host: `evil.com:${PORT}` })).status, 403);
    assert.equal((await post('action/constructor', {})).status, 400);
    const ws = new WebSocket(`ws://localhost:${PORT}`, { origin: 'https://evil.com' });
    await new Promise((r) => ws.on('error', r));
    await post('config/obs', { url: 'ws://127.0.0.1:1', password: 'hunter2', enabled: false });
    await wait(() => state.config.obs.hasPassword, 'password saved');
    assert.ok(!/hunter2|tok\d|"r\d"/.test(JSON.stringify(state)));
  });
});
