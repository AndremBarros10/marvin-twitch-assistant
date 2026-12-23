// Features that need no network: the app with a recording stand-in for Twitch and OBS.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { App } from '../src/app.js';
import { SCENES } from '../src/obs.js';

function make(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const calls = [];
  const helix = new Proxy({}, { get: (_, name) => async (...args) => {
    calls.push([name, ...args]);
    if (name === 'createReward') return { id: 'rw1' };
    if (name === 'startPrediction') return { id: 'p1', title: args[0], outcomes: args[1].map((title, i) => ({ id: `o${i}`, title })) };
    return {};
  } });
  const obs = Object.assign(new EventEmitter(), { state: { connected: true, scene: 'Game', scenes: ['Game', 'Cam'] }, async switchTo(s) { calls.push(['switchTo', s]); this.state.scene = s; } });
  const app = new App({ dir });
  app.setConfig('persona', { enabled: false }); // persona.test.js covers it
  app.attach({ helix, obs });
  const alerts = [];
  app.on('broadcast', (m) => m.type === 'alert' && alerts.push(m.data));
  return { app, calls, obs, alerts, dir, named: (n) => calls.filter((c) => c[0] === n) };
}
const line = (text) => ({ text, name: 'V', roles: {} });
const redeem = (id = 'rw1') => ({ id: 'red1', user_name: 'Vi', reward: { id, title: 'Cam' } });

test('timed messages wait for live, time and chat activity', async (t) => {
  const { app, named } = make(t);
  app.setConfig('timers', [{ text: 'Follow!', minutes: 10, minLines: 2, enabled: true }]);
  await app.bot.tick(0);
  app.startedAt = 1;
  await app.bot.tick(0);
  await app.bot.tick(11 * 60_000);
  assert.equal(named('say').length, 0, 'quiet chat');
  await app.bot.onMessage(line('a')); await app.bot.onMessage(line('b'));
  await app.bot.tick(12 * 60_000);
  await app.bot.tick(13 * 60_000);
  assert.deepEqual(named('say'), [['say', 'Follow!']]);
});
test('scene reward switches, returns, and refunds when it cannot run', async (t) => {
  const { app, obs, named } = make(t);
  await app.action('reward-create', { title: 'Cam', cost: 50, action: 'scene', scene: 'Cam', seconds: 1 });
  await app.handleEvent('channel.channel_points_custom_reward_redemption.add', redeem());
  assert.equal(obs.state.scene, 'Cam');
  await app.handleEvent('channel.channel_points_custom_reward_redemption.add', redeem());
  assert.deepEqual(named('finishRedemption').map((c) => c[3]), ['FULFILLED', 'CANCELED']);
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(obs.state.scene, 'Game');
  obs.state.scene = SCENES.brb;
  await app.handleEvent('channel.channel_points_custom_reward_redemption.add', redeem());
  assert.equal(named('finishRedemption').at(-1)[3], 'CANCELED');
});
test('alert reward shows an alert; other rewards are ignored', async (t) => {
  const { app, alerts, named } = make(t);
  await app.action('reward-create', { title: 'Hydrate', cost: 50, action: 'alert' });
  await app.handleEvent('channel.channel_points_custom_reward_redemption.add', redeem('someone-elses'));
  await app.handleEvent('channel.channel_points_custom_reward_redemption.add', redeem());
  assert.equal(alerts.length, 1);
  assert.equal(named('finishRedemption').length, 1);
});
test('prediction: start, pay out, cancel', async (t) => {
  const { app, named } = make(t);
  await assert.rejects(app.action('prediction', { title: 'Win?', choices: ['Yes'] }));
  await app.action('prediction', { title: 'Win?', choices: ['Yes', 'No'], seconds: 60 });
  await assert.rejects(app.action('prediction-end', { winner: 'nope' }));
  await app.action('prediction-end', { winner: 'o1' });
  await app.action('prediction-end', {});
  assert.deepEqual(named('endPrediction').map((c) => c.slice(1, 4)), [['p1', 'RESOLVED', 'o1'], ['p1', 'CANCELED', undefined]]);
});
test('Shield Mode, undo, countdown, raid shoutout, saved settings', async (t) => {
  const { app, obs, named, alerts, dir } = make(t);
  await app.action('shield', { on: true });
  assert.deepEqual(named('setShield'), [['setShield', true]]);
  const e = app.addLog({ kind: 'timeout', userId: 'u9' });
  await app.action('undo', { id: e.id });
  assert.deepEqual(named('unban'), [['unban', 'u9']]);
  await assert.rejects(app.action('undo', { id: e.id }));
  obs.emit('scene', SCENES.starting);
  assert.ok(Math.abs(app.countdownEndsAt - Date.now() - 5 * 60_000) < 1000);
  await app.handleEvent('channel.raid', { from_broadcaster_user_name: 'R', from_broadcaster_user_login: 'r', viewers: 5 });
  assert.equal(alerts.at(-1).kind, 'raid');
  assert.equal(named('findUser').length, 1);
  app.setConfig('theme', { accent: '#00ff00', name: 'Me' });
  assert.equal(new App({ dir }).config.data.theme.accent, '#00ff00');
});
test('bits and raid alerts respect their minimum size', async (t) => {
  const { app, alerts, named } = make(t);
  const a = app.config.data.alerts;
  app.setConfig('alerts', { ...a, cheer: { ...a.cheer, minimum: 100 }, raid: { ...a.raid, minimum: 10 } });
  const cheer = (bits) => app.handleEvent('channel.cheer', { user_name: 'Vi', bits, message: 'gg' });
  const raid = (viewers) => app.handleEvent('channel.raid', { from_broadcaster_user_name: 'R', from_broadcaster_user_login: 'r', viewers });
  await cheer(99); await raid(9);
  assert.equal(alerts.length, 0);
  assert.equal(named('say').length, 0, 'no shoutout for a raid below the minimum');
  await cheer(100); await raid(10);
  await app.handleEvent('channel.subscribe', { user_name: 'New', is_gift: false });
  assert.deepEqual(alerts.map((x) => x.text), ['Vi cheered 100 bits!', 'R is raiding with 10 viewers!', 'New subscribed!']);
});
const from = (text, role) => ({ text, name: 'V', roles: role ? { [role]: true } : {} });
function withChannels(app, channels, overrides = {}) {
  const log = [];
  app.helix = {
    findUser: async (login) => { log.push(['find', login]); return channels[login]; },
    channelOf: async (id) => ({ game_name: Object.values(channels).find((c) => c.id === id)?.game ?? '' }),
    say: async (m) => { log.push(['say', m]); },
    shoutout: async (id) => { log.push(['card', id]); },
    ...overrides,
  };
  return { log, said: () => log.filter((l) => l[0] === 'say').map((l) => l[1]) };
}

test('!so: only mods and the streamer, with or without @, any capitals', async (t) => {
  const { app } = make(t);
  const { log, said } = withChannels(app, { ana: { id: '7', login: 'ana', display_name: 'Ana', game: 'Celeste' } });
  for (const role of [undefined, 'sub', 'vip']) await app.bot.onMessage(from('!so ana', role));
  await app.bot.onMessage(from('!so', 'mod'));
  assert.equal(log.length, 0, 'viewers, subs, VIPs and an empty name do nothing');
  await app.bot.onMessage(from('!so @Ana', 'mod'));
  await app.bot.onMessage(from('!SO ana', 'broadcaster'));
  const line = 'Go check out Ana, last seen playing Celeste: https://twitch.tv/ana';
  assert.deepEqual(log, [['find', 'ana'], ['say', line], ['card', '7'], ['find', 'ana'], ['say', line], ['card', '7']]);
  assert.equal(said().length, 2);
});
test('!so: unknown channel, no game, and Twitch refusing', async (t) => {
  const { app } = make(t);
  const channels = { new1: { id: '8', login: 'new1', display_name: 'New1' } };
  const a = withChannels(app, channels, { shoutout: async () => { throw new Error('not live'); } });
  await app.bot.onMessage(from('!so nobody', 'mod'));
  await app.bot.onMessage(from('!so new1', 'mod'));
  assert.deepEqual(a.said(), ["Can't find a channel called nobody", 'Go check out New1: https://twitch.tv/new1']);
  assert.equal(app.log.length, 0, 'a refused shoutout card is not reported as a problem');
  withChannels(app, channels, { findUser: async () => { throw new Error('Twitch is down'); } });
  await app.bot.onMessage(from('!so new1', 'mod'));
  assert.deepEqual([app.log[0].kind, app.log[0].reason], ['error', 'Twitch is down']);
});
test('command cooldowns: shared by viewers, separate per command, skipped for mods', async (t) => {
  const { app } = make(t);
  const { said } = withChannels(app, {});
  const cmd = (name, over) => ({ name, reply: name, level: 'everyone', cooldown: 10, enabled: true, ...over });
  app.setConfig('commands', [cmd('one'), cmd('two'), cmd('free', { cooldown: 0 }), cmd('subs', { level: 'sub' }), cmd('n', { reply: 'n{count}' })]);
  const run = async (text, sec, role) => { const before = said().length; await app.bot.onMessage(from(text, role), sec * 1000); return said().slice(before)[0]; };
  assert.equal(await run('!one', 0), 'one', 'first use, even at time zero');
  assert.equal(await run('!one', 9.9), undefined);
  assert.equal(await run('!two', 9.9), 'two', 'other commands are unaffected');
  assert.equal(await run('!one', 10), 'one', 'an ignored attempt does not extend the wait');
  assert.equal(await run('!one', 12, 'vip'), undefined, 'VIPs wait too');
  assert.equal(await run('!one', 12, 'mod'), 'one');
  assert.equal(await run('!one', 13, 'broadcaster'), 'one');
  assert.equal(await run('!one', 22), undefined, 'a mod using it restarts the wait for viewers');
  assert.equal(await run('!one', 23), 'one');
  assert.deepEqual([await run('!free', 30), await run('!free', 30)], ['free', 'free']);
  assert.equal(await run('!subs', 40), undefined);
  assert.equal(await run('!subs', 41, 'sub'), 'subs', 'a refused viewer does not use up the cooldown');
  assert.deepEqual([await run('!n', 50), await run('!n', 51), await run('!n', 60)], ['n1', undefined, 'n2'], 'ignored attempts are not counted');
  app.startedAt = 0;
  assert.ok(await run('!uptime', 100));
  assert.equal(await run('!uptime', 114), undefined, 'built-in commands wait 15 seconds');
  assert.ok(await run('!uptime', 115));
});
function studio(t, scenes = Object.values(SCENES)) {
  const m = make(t);
  m.obs.state.scenes = ['Game', ...scenes];
  // Like OBS, report every switch.
  m.obs.switchTo = async function (s) { m.calls.push(['switchTo', s]); this.state.scene = s; this.emit('scene', s); };
  m.go = (s) => { m.obs.state.scene = s; m.obs.emit('scene', s); };
  m.switches = () => m.named('switchTo').map((c) => c[1]);
  return m;
}
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));

test('starting the stream opens on Starting Soon, then goes live when the countdown ends', async (t) => {
  const { app, obs, switches } = studio(t);
  obs.emit('stream-start'); await settle();
  assert.deepEqual(switches(), [SCENES.starting]);
  assert.ok(app.countdownEndsAt > Date.now() + 290_000);
  app.setCountdown(Date.now() + 40); await settle(90);
  assert.deepEqual(switches(), [SCENES.starting, SCENES.live]);
  assert.equal(app.log[0].kind, 'scene');
});
test('the countdown uses your own live scene, and starting again on Starting Soon resets it', async (t) => {
  const { app, obs, go, switches } = studio(t);
  app.setConfig('scenes', { ...app.config.data.scenes, liveScene: 'Game' });
  go(SCENES.starting);
  app.setCountdown(Date.now() + 5000);
  obs.emit('stream-start'); await settle();
  assert.ok(app.countdownEndsAt > Date.now() + 290_000);
  assert.deepEqual(switches(), []);
  app.setCountdown(Date.now() + 20); await settle(60);
  assert.deepEqual(switches(), ['Game']);
});
test('no automatic switch when you moved on, asked to wait, added time, or turned it off', async (t) => {
  const { app, go, switches } = studio(t);
  go(SCENES.starting); go(SCENES.brb);
  app.setCountdown(Date.now() + 10); await settle(50);
  go(SCENES.starting);
  await app.action('countdown-wait', { wait: true });
  app.setCountdown(Date.now() + 10); await settle(50);
  go(SCENES.starting);
  app.setCountdown(Date.now() + 20); await app.action('countdown-add'); await settle(60);
  assert.ok(app.countdownEndsAt > Date.now() + 110_000);
  app.setConfig('scenes', { ...app.config.data.scenes, autoLive: false });
  app.setCountdown(Date.now() + 10); await settle(50);
  assert.deepEqual(switches(), []);
});
test('stream start does not switch after a dropped stream, when turned off, or without the scene', async (t) => {
  const a = studio(t);
  a.go('Game'); a.obs.emit('stream-stop'); a.obs.emit('stream-start'); await settle();
  assert.deepEqual(a.switches(), []);
  await a.app.onStreamStart(Date.now() + 601_000);
  assert.deepEqual(a.switches(), [SCENES.starting], 'a later stream starts normally');
  const b = studio(t);
  b.app.setConfig('scenes', { ...b.app.config.data.scenes, autoStarting: false });
  b.obs.emit('stream-start'); await settle();
  assert.deepEqual(b.switches(), []);
  const c = studio(t, []);
  c.obs.emit('stream-start'); await settle();
  assert.deepEqual(c.switches(), []);
});
