import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { History } from '../src/history.js';
import { App } from '../src/app.js';
import { LINES } from '../src/persona.js';

const DAY = 86_400_000; const MIN = 60_000; const T = Date.parse('2026-01-01T20:00:00Z');
const folder = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-')); t.after(() => fs.rmSync(d, { recursive: true })); return d; };
const who = (name, roles = {}) => ({ userId: `id-${name}`, login: name.toLowerCase(), name, roles });

test('people go from new, to returning, to regular, once per stream', (t) => {
  const h = new History(path.join(folder(t), 'h.json'));
  const got = [];
  for (let i = 0; i < 4; i++) {
    const at = T + i * 7 * DAY;
    h.begin(at, at);
    got.push(h.seen(who('Ana'), at + MIN));
    assert.equal(h.seen(who('Ana'), at + 2 * MIN).first, false);
    h.end(at + 60 * MIN);
  }
  assert.deepEqual(got.map((g) => [g.status, g.streams, g.days, g.first]), [['new', 1, 0, true], ['returning', 2, 7, true], ['regular', 3, 7, true], ['regular', 4, 7, true]]);
  assert.equal(h.report().regulars[0].messages, 8);
});
test('last seen counts calendar days, not 24-hour blocks', (t) => {
  const h = new History(path.join(folder(t), 'h.json'));
  const night = new Date(2026, 0, 10, 23).getTime(); const morning = new Date(2026, 0, 12, 9).getTime();
  h.begin(night, night); h.seen(who('Ana'), night); h.end(night + MIN);
  h.begin(morning, morning);
  assert.equal(h.seen(who('Ana'), morning).days, 2);
});
test('you, known bots and offline chat are not counted', (t) => {
  const h = new History(path.join(folder(t), 'h.json'));
  assert.equal(h.seen(who('Ana'), T), null);
  h.begin(T, T);
  assert.equal(h.seen(who('Me', { broadcaster: true }), T), null);
  assert.equal(h.seen(who('Nightbot'), T), null);
  assert.equal(h.summary(h.current).chatters, 0);
});
test('a dropped stream continues; a later one is separate; odd start times are the same stream', (t) => {
  const h = new History(path.join(folder(t), 'h.json'));
  h.begin(T, T); h.seen(who('Ana'), T + MIN);
  h.begin(T + 400, T + 2 * MIN);
  assert.equal(h.streams.length, 0);
  h.end(T + 30 * MIN); h.begin(T + 35 * MIN, T + 35 * MIN);
  assert.equal(h.seen(who('Ana'), T + 36 * MIN).streams, 1, 'still the same stream for Ana');
  h.end(T + 60 * MIN);
  assert.equal(h.streams.length, 1);
  assert.equal(h.summary(h.streams[0]).minutes, 60);
  h.begin(T + 120 * MIN, T + 120 * MIN);
  assert.equal(h.seen(who('Ana'), T + 121 * MIN).streams, 2);
});
test('survives a restart mid-stream, and closes a stream that ended while off', (t) => {
  const f = path.join(folder(t), 'h.json');
  const a = new History(f); a.begin(T, T); a.seen(who('Ana'), T + 10 * MIN); a.save();
  const b = new History(f); b.begin(T, T + 12 * MIN); b.seen(who('Ana'), T + 13 * MIN);
  assert.equal(b.summary(b.current).messages, 2); b.save();
  const c = new History(f); c.closeStale();
  assert.equal(c.summary(c.streams[0]).minutes, 13);
  const d = new History(f); assert.equal(d.streams.length, 1); assert.equal(d.current, null);
});
test('forgetting a viewer removes their name everywhere, and a year away does too', (t) => {
  const f = path.join(folder(t), 'h.json');
  const h = new History(f);
  h.begin(T, T); h.seen(who('Ana'), T); h.seen(who('Bo'), T); h.moderated({ kind: 'delete', userId: 'id-Ana', user: 'Ana', text: 'Ana was here' }, T); h.record('follows', 'Ana', T); h.record('raids', 'Ana (7)', T); h.end(T + MIN);
  assert.equal(h.forget('nobody'), false);
  assert.equal(h.forget('@ana'), true);
  assert.ok(!fs.readFileSync(f, 'utf8').includes('Ana'));
  assert.equal(h.summary(h.streams[0]).chatters, 2, 'the totals stay right');
  assert.equal(h.summary(h.streams[0]).follows.length, 1);
  h.begin(T + 400 * DAY, T + 400 * DAY); h.end(T + 400 * DAY + MIN);
  assert.equal(h.viewers.size, 0);
});
test('the app fills the summary from real events, and greets regulars by name when chatty', async (t) => {
  const app = new App({ dir: folder(t) });
  const said = [];
  app.attach({ helix: { say: async (m) => { said.push(m); }, deleteMessage: async () => {}, timeout: async () => {}, findUser: async () => null, stream: async () => ({ viewer_count: 12 }), followerCount: async () => 5, subCount: async () => 1 } });
  app.setConfig('persona', { ...app.config.data.persona, chattiness: 'chatty' });
  const now = Date.now();
  for (const d of [9, 6, 3]) { app.history.begin(now - d * DAY, now - d * DAY); app.history.seen(who('Ana'), now - d * DAY); app.history.end(now - d * DAY + 60 * MIN); }
  await app.handleEvent('stream.online', { started_at: new Date(now).toISOString() });
  let n = 0;
  const chat = (name, text) => app.handleEvent('channel.chat.message', { message_id: `m${++n}`, chatter_user_id: `id-${name}`, chatter_user_login: name.toLowerCase(), chatter_user_name: name, color: '', badges: [], message: { text } });
  await chat('Ana', 'hello'); await chat('Bo', 'hi'); await chat('Spam', 'evil.xyz'); await chat('Odd', 'kys');
  await app.handleEvent('channel.follow', { user_name: 'Bo' });
  await app.handleEvent('channel.subscribe', { user_name: 'Cy', is_gift: false }); await app.handleEvent('channel.subscribe', { user_name: 'Di', is_gift: true });
  await app.handleEvent('channel.subscription.gift', { user_name: 'Cy', total: 5 });
  await app.handleEvent('channel.cheer', { user_name: 'Bo', bits: 150, message: '' });
  await app.handleEvent('channel.raid', { from_broadcaster_user_name: 'Eli', from_broadcaster_user_login: 'eli', viewers: 7 });
  await app.refreshTotals();
  const s = app.publicState().stream;
  assert.deepEqual([s.chatters, s.newcomers, s.regulars, s.messages, s.peak], [2, 1, 1, 2, 12], 'moderated people are not counted');
  assert.deepEqual([s.follows, s.subs, s.gifts, s.bits, s.raids], [['Bo'], ['Cy'], 5, 150, ['Eli (7)']]);
  assert.deepEqual(s.moderation, { delete: 1, timeout: 0, ban: 0, review: 1 });
  assert.ok(said.some((m) => LINES.en.regular.some((l) => m.endsWith(l.replace('{user}', 'Ana').replace('{amount}', '4')))), said.join('\n'));
  await app.handleEvent('stream.offline', {});
  const r = await app.action('history');
  assert.equal(r.streams.length, 4); assert.equal(r.streams[0].actions.length, 1); assert.equal(app.publicState().stream, null);
});
test('who is here lists the newest arrival first, with real numeric Twitch ids', (t) => {
  const h = new History(path.join(folder(t), 'h.json'));
  h.begin(T, T);
  ['900', '5', '70'].forEach((id, i) => h.seen({ userId: id, login: `v${id}`, name: `v${id}`, roles: {} }, T + i * MIN));
  h.seen({ userId: '900', login: 'v900', name: 'v900', roles: {} }, T + 9 * MIN);
  assert.deepEqual(h.here().map((p) => p.id), ['70', '5', '900']);
});
