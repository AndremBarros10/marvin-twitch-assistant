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
