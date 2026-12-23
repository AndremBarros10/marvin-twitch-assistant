import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { App } from '../src/app.js';
import { LINES, SIGNATURE } from '../src/persona.js';
import { Moderator } from '../src/moderation.js';

function make(t, persona = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const app = new App({ dir });
  const said = []; const shown = []; const calls = [];
  app.attach({ helix: { say: async (m) => { said.push(m); }, timeout: async () => { calls.push('timeout'); }, deleteMessage: async () => { calls.push('delete'); } } });
  app.on('broadcast', (m) => m.type === 'marvin' && shown.push(m.data));
  app.setConfig('persona', { ...app.config.data.persona, ...persona });
  let n = 0;
  const chat = (text, name = 'Vi', badges = []) => app.handleEvent('channel.chat.message', { message_id: `m${++n}`, chatter_user_id: name, chatter_user_login: name.toLowerCase(), chatter_user_name: name, color: '', badges: badges.map((set_id) => ({ set_id })), message: { text } });
  return { app, said, shown, calls, chat };
}
const msg = (text, name = 'Vi', roles = {}) => ({ text, name, userId: name, roles });

test('both languages have every line, with the same facts and nothing the filter would block', () => {
  assert.deepEqual(Object.keys(LINES.pt), Object.keys(LINES.en));
  const mod = new Moderator(() => new App({ dir: os.tmpdir() + '/none' }).config.data.moderation);
  const need = { uptime: ['uptime'], saved: ['name'], resub: ['user', 'amount'], gift: ['user', 'amount'], cheer: ['user', 'amount'], raid: ['user'], sub: ['user'], follow: ['user'], hello: ['user'], regular: ['user', 'amount'] };
  for (const set of Object.values(LINES)) for (const [key, lines] of Object.entries(set)) {
    assert.ok(lines.length >= 2);
    for (const l of lines) {
      for (const v of need[key] ?? []) assert.ok(l.includes(`{${v}}`), `${key}: ${l}`);
      assert.ok(l.length < 110 && mod.isClean(l), l);
    }
  }
});
test('answers when spoken to, signed, without repeating or looping', async (t) => {
  const { app, said, shown, chat } = make(t, { chattiness: 'quiet' });
  await chat('Marvin, will I win?');
  assert.equal(said.length, 1);
  assert.ok(LINES.en.answer.includes(said[0].replace(`${SIGNATURE} `, '')) && said[0].startsWith(SIGNATURE));
  assert.equal(shown.length, 1);
  await chat('!marvin again?', 'Streamer', ['broadcaster']);
  assert.equal(said.length, 1, 'everyone waits 10 seconds');
  app.sent = []; // even if Twitch changed the text on the way back
  await chat(said[0], 'Streamer', ['broadcaster']);
  assert.equal(said.length, 1);
  for (const x of ['starvin marvin', 'marvins game', 'I like marvin']) await app.persona.onMessage(msg(x), Date.now() + 60_000);
  assert.equal(said.length, 1, 'only when addressed');
  const seen = []; for (let i = 0; i < 30; i++) seen.push(app.persona.line('answer'));
  assert.ok(seen.every((l, i) => l !== seen[i - 1]));
});
test('reacts to events once per burst; follows and test alerts stay out of chat', async (t) => {
  const { app, said, shown } = make(t);
  const go = (kind, at, isTest) => app.persona.event(kind, { user: 'Ana', amount: '5' }, isTest, at);
  await go('gift', 0); await go('sub', 1000); await go('sub', 7999);
  assert.equal(said.length, 1); assert.match(said[0], /Ana.*5|5.*Ana/);
  await go('follow', 10_000); await go('raid', 20_000, true);
  assert.equal(said.length, 1); assert.equal(shown.length, 3);
  await app.handleEvent('channel.cheer', { user_name: 'Bo', bits: 100, message: '' });
  assert.equal(said.length, 2, 'wired to real alerts');
  app.persona.lastEvent = -Infinity;
  await app.action('test-alert', { kind: 'sub' });
  assert.equal(said.length, 2);
});
test('never comments on moderated messages', async (t) => {
  const { said, shown, calls, chat } = make(t, { chattiness: 'chatty' });
  await chat('Marvin, look at evil.xyz'); await chat('marvin f4ggot'); await chat('marvin kys');
  assert.deepEqual([said.length, shown.length, calls], [0, 0, ['delete', 'timeout']]);
});
test('greetings and quiet moments: only chatty, only live, and spaced out', async (t) => {
  const { app, said } = make(t, { chattiness: 'chatty', lines: ['Mine'] });
  const min = 60_000; const p = app.persona;
  await p.onMessage(msg('hi', 'A'), 0); await p.tick(60 * min);
  assert.equal(said.length, 0, 'offline');
  app.startedAt = 1; p.startStream(0);
  await p.onMessage(msg('hi', 'A'), 0); await p.onMessage(msg('hi', 'B'), min); await p.onMessage(msg('hi', 'A'), 3 * min); await p.onMessage(msg('!lurk', 'C'), 3 * min); await p.onMessage(msg('hey', 'Me', { broadcaster: true }), 3 * min);
  assert.equal(said.length, 1); assert.match(said[0], /A/);
  await p.tick(10 * min); await p.tick(21 * min); await p.tick(30 * min); await p.tick(40 * min);
  assert.equal(said.length, 2, 'at most one per 20 minutes'); await p.tick(42 * min);
  assert.equal(said.length, 3);
  assert.ok([...Array(60)].some(() => p.line('quiet', {}, [...LINES.en.quiet, 'Mine']) === 'Mine'));
  app.setConfig('persona', { ...app.config.data.persona, chattiness: 'normal' });
  await p.tick(200 * min); await p.onMessage(msg('hi', 'Z'), 200 * min);
  assert.equal(said.length, 3);
});
test('Portuguese, and off means plain replies and silence', async (t) => {
  const { app, said, shown, chat } = make(t, { language: 'pt' });
  await chat('!uptime');
  assert.ok(LINES.pt.offline.includes(said[0].replace(`${SIGNATURE} `, '')));
  app.setConfig('persona', { ...app.config.data.persona, enabled: false });
  await chat('!uptime', 'Mo', ['moderator']); await chat('marvin?');
  await app.handleEvent('channel.subscribe', { user_name: 'X', is_gift: false });
  assert.deepEqual([said.slice(1), shown.length], [['The stream is offline'], 1]);
});
