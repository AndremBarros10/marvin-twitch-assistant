// Bringing in what you already have: OBS overlays, Twitch blocked words and Twitch rewards.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { App } from '../src/app.js';
import { Moderator } from '../src/moderation.js';
import { Helix } from '../src/twitch/helix.js';
import { DEFAULTS } from '../src/config.js';
import { Obs, SCENES, describe } from '../src/obs.js';

const LIVE = SCENES.live;
const SECRET = 'https://streamelements.com/overlay/64f0/SECRETKEY';
const at = (x, y, width, height, alignment = 5) => ({ positionX: x, positionY: y, width, height, alignment, boundsType: 'OBS_BOUNDS_NONE', boundsWidth: 0, boundsHeight: 0, sourceWidth: width, sourceHeight: height });

/** A small pretend OBS that behaves like the real one for the calls we use. */
function fakeObs({ camera = { position: 'none' } } = {}) {
  const inputs = {}; const scenes = {}; const groups = {}; const log = []; let id = 0;
  const add = (scene, sourceName, t = at(0, 0, 100, 100), more = {}) => (scenes[scene] ??= []).push({ sourceName, sceneItemId: ++id, sceneItemEnabled: true, sceneItemTransform: t, sourceType: 'OBS_SOURCE_TYPE_INPUT', isGroup: null, ...more });
  let own = {};
  const obs = new Obs(() => ({}), 4747, () => ({ camera, live: LIVE, own }));
  const find = (a) => scenes[a.sceneName].find((i) => i.sceneItemId === a.sceneItemId);
  const api = {
    GetInputKindList: () => ({ inputKinds: ['browser_source'] }),
    GetVideoSettings: () => ({ baseWidth: 1920, baseHeight: 1080 }),
    GetSceneList: () => ({ scenes: Object.keys(scenes).map((sceneName) => ({ sceneName })), currentProgramSceneName: LIVE }),
    GetInputList: () => ({ inputs: Object.keys(inputs).map((inputName) => ({ inputName })) }),
    GetInputSettings: (a) => ({ inputSettings: inputs[a.inputName] }),
    SetInputSettings: (a) => { Object.assign(inputs[a.inputName], a.inputSettings); },
    GetSceneItemList: (a) => ({ sceneItems: structuredClone(scenes[a.sceneName]) }),
    GetGroupSceneItemList: (a) => ({ sceneItems: structuredClone(groups[a.sceneName]) }),
    CreateScene: (a) => { scenes[a.sceneName] = []; },
    CreateInput: (a) => { inputs[a.inputName] = { ...a.inputSettings }; add(a.sceneName, a.inputName, at(0, 0, a.inputSettings.width, a.inputSettings.height)); return { sceneItemId: id }; },
    CreateSceneItem: (a) => { const like = Object.values(scenes).flat().find((i) => i.sourceName === a.sourceName)?.sceneItemTransform; add(a.sceneName, a.sourceName, at(0, 0, like?.width ?? 100, like?.height ?? 100)); return { sceneItemId: id }; },
    SetSceneItemEnabled: (a) => { find(a).sceneItemEnabled = a.sceneItemEnabled; },
    SetSceneItemTransform: (a) => {
      if (a.sceneItemTransform.boundsWidth === 0) throw new Error('boundsWidth is below the minimum of 1');
      Object.assign(find(a).sceneItemTransform, a.sceneItemTransform);
    },
  };
  obs.client = { call: async (name, a) => { if (!/^Get/.test(name)) log.push([name, a]); assert.ok(api[name], name); return api[name](a) ?? {}; } };
  obs.state.connected = true;
  const item = (scene, name) => scenes[scene].find((i) => i.sourceName === name);
  return { obs, inputs, scenes, groups, log, add, item, use: async (next) => { const before = own; const notes = await obs.useOwn({ ...next }, before); own = next; return notes; } };
}

test('recognises overlay sources without ever passing on their private address', async () => {
  assert.deepEqual(describe('My chat', { url: SECRET }), { name: 'My chat', from: 'StreamElements', looks: 'Chat' });
  assert.equal(describe('Box', { url: 'https://streamlabs.com/alert-box/v3/TOKEN' }).looks, 'Alerts');
  assert.equal(describe('Box', { url: 'https://streamlabs.com/widgets/event-list/v1/TOKEN' }).looks, 'Latest events');
  assert.equal(describe('x', { url: 'https://notstreamlabs.com/a' }).from, 'notstreamlabs.com');
  assert.equal(describe('x', { is_local_file: true, local_file: 'C:/Users/me/a.html' }).from, 'a file on your PC');
  const f = fakeObs();
  f.scenes.Game = []; f.inputs.Mine = { url: SECRET }; f.inputs['By hand'] = { url: 'http://localhost:4747/overlay/chat' }; f.inputs['MARVIN Chat'] = { url: 'http://localhost:4747/overlay/chat' };
  f.scenes.Game.push({ sourceName: 'Folder', isGroup: true, sceneItemId: 90 }); f.groups.Folder = [{ sourceName: 'Mine', sceneItemId: 1 }];
  f.obs.state.scenes = ['Game'];
  const found = await f.obs.look();
  assert.deepEqual(found, [{ name: 'Mine', from: 'StreamElements', looks: '', scenes: ['Game'] }]);
  assert.ok(!JSON.stringify(found).includes('SECRET'));
  assert.deepEqual(f.log, [], 'looking changes nothing');
});

test('your overlay replaces the MARVIN one, which comes back when you undo it', async () => {
  const f = fakeObs();
  await f.obs.setup();
  f.inputs['SL alerts'] = { url: 'https://streamlabs.com/alert-box/v3/x' };
  f.add('Game', 'SL alerts', at(700, 500, 400, 200));
  await f.obs.refresh();
  assert.deepEqual(await f.use({ Alerts: 'SL alerts' }), []);
  assert.equal(f.item(LIVE, 'MARVIN Alerts').sceneItemEnabled, false);
  assert.equal(f.inputs['MARVIN Alerts'].shutdown, true, 'so it cannot play a second sound');
  assert.equal(f.item(SCENES.brb, 'MARVIN Alerts').sceneItemEnabled, true, 'break screens keep his');
  assert.deepEqual([f.item(LIVE, 'SL alerts').sceneItemTransform.positionX, f.item('Game', 'SL alerts').sceneItemTransform.positionX], [700, 700]);
  assert.equal(f.item(LIVE, 'MARVIN Chat').sceneItemEnabled, true);
  const n = f.scenes[LIVE].length;
  await f.use({ Alerts: 'SL alerts' });
  assert.equal(f.scenes[LIVE].length, n, 'nothing added twice');
  const notes = await f.use({});
  assert.equal(f.item(LIVE, 'MARVIN Alerts').sceneItemEnabled, true);
  assert.equal(f.inputs['MARVIN Alerts'].shutdown, false);
  assert.equal(f.item(LIVE, 'SL alerts').sceneItemEnabled, true, 'yours is never hidden');
  assert.match(notes.join(), /still on/);
});

test('setup skips overlays you replaced, and a removed source stops it before anything changes', async () => {
  const f = fakeObs();
  f.scenes[LIVE] = []; f.scenes.Game = []; f.inputs.Mine = { url: SECRET }; f.add('Game', 'Mine', at(0, 0, 1920, 1080));
  await f.obs.refresh();
  assert.match((await f.use({ Chat: 'Mine', Goals: 'Mine' })).join(), /fills the screen/);
  await f.obs.setup();
  assert.ok(!f.item(LIVE, 'MARVIN Chat') && !f.item(LIVE, 'MARVIN Goals') && f.item(LIVE, 'MARVIN Alerts'));
  assert.equal(f.scenes[LIVE].filter((i) => i.sourceName === 'Mine').length, 1);
  delete f.inputs.Mine; f.log.length = 0;
  await assert.rejects(f.obs.setup(), /not in OBS any more/);
  await assert.rejects(f.use({ Chat: 'Mine' }), /not in OBS any more/);
  assert.deepEqual(f.log, []);
  await f.use({});
  assert.ok(f.item(LIVE, 'MARVIN Chat'), 'going back adds the one setup skipped');
});

test('warns about overlap and hidden sources; finds sources inside nested scenes', async () => {
  const f = fakeObs();
  await f.obs.setup();
  f.inputs.Box = { url: SECRET }; f.inputs.Deep = { url: SECRET }; f.scenes.Extras = [];
  f.add('Extras', 'Deep'); f.add(LIVE, 'Extras', at(0, 0, 1920, 1080), { sourceType: 'OBS_SOURCE_TYPE_SCENE' }); f.add('Extras', LIVE, at(0, 0, 1, 1), { sourceType: 'OBS_SOURCE_TYPE_SCENE' });
  f.add(LIVE, 'Box', at(470, 230, 440, 200, 10)); // anchored bottom right: covers 30-470 by 30-230, on the goals
  await f.obs.refresh();
  assert.match((await f.use({ Alerts: 'Box', Chat: 'Deep' })).join(), /"Box" overlaps MARVIN Goals\./);
  assert.ok(!f.item(LIVE, 'Deep'), 'already there through the nested scene');
  f.item(LIVE, 'Box').sceneItemEnabled = false;
  assert.match((await f.use({ Alerts: 'Box' })).join(), /"Box" is hidden/);
});

function make(t, helix, obs = Object.assign(new EventEmitter(), { state: { connected: true, scene: 'Game', scenes: ['Game', 'Cam'] }, switchTo: async () => { throw new Error('OBS is not connected'); } })) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const app = new App({ dir });
  app.attach({ helix, obs, auth: { missingScopes: [] } });
  app.setConfig('persona', { enabled: false });
  return { app, obs, dir };
}

test('blocked words: looks first, copies only what works, and can be undone', async (t) => {
  const { app } = make(t, { blockedTerms: async () => ['Spoiler*', 'spoiler*', 'old', 'f*ck', 'a', '***', 'x'.repeat(300)].map((text) => ({ text })).concat({ text: 'brief', expires_at: '2030-01-01T00:00:00Z' }) });
  app.setConfig('moderation', { ...app.config.data.moderation, blockedTerms: ['Old'] });
  const r = await app.action('terms-look');
  assert.deepEqual([r.add, r.already, r.temporary, r.unusable.length], [['Spoiler*'], 2, 1, 4]);
  assert.deepEqual(app.config.data.moderation.blockedTerms, ['Old']);
  assert.deepEqual(await app.action('terms-add', { terms: r.add }), { added: ['Spoiler*'] });
  assert.equal(app.moderator.isClean('no spoilerish talk'), false);
  await app.action('terms-remove', { terms: ['Spoiler*'] });
  assert.deepEqual(app.config.data.moderation.blockedTerms, ['Old']);
  app.auth.missingScopes = ['moderator:read:blocked_terms'];
  assert.equal(app.publicState().canReadTerms, false);
  await assert.rejects(app.action('terms-look'), /permission/);
});

test('a * at the start or end matches inside words; a lone * matches nothing', () => {
  const hit = (term, text) => !new Moderator(() => ({ ...DEFAULTS.moderation, blockedTerms: [term] })).isClean(text);
  assert.deepEqual([hit('spoil*', 'spoilers here'), hit('spoil', 'spoilers here'), hit('spoil*', 'unspoiled'), hit('*spoil*', 'unspoiled'), hit('*boss', 'bigboss'), hit('*boss', 'bossy')], [true, false, false, true, true, false]);
  for (const t of ['*', '**', ' * ']) assert.equal(hit(t, 'hello * there'), false);
});

test('Twitch lists are read to the last page, and refundable rewards are told apart', async () => {
  const h = new Helix({ user: { id: '1' }, tokens: { access: 'x' }, getClientId: () => 'c' });
  const asked = [];
  h.call = async (m, p, { query }) => {
    asked.push(query);
    if (p === 'moderation/blocked_terms') return query.after ? { data: [{ text: 'b' }], pagination: {} } : { data: [{ text: 'a' }], pagination: { cursor: 'n' } };
    return { data: query.only_manageable_rewards ? [{ id: '1' }, { id: '3', should_redemptions_skip_queue: true }] : [{ id: '1', title: 'A', cost: 5 }, { id: '2', title: 'B', cost: 6 }, { id: '3', title: 'C', cost: 7, should_redemptions_skip_queue: true }] };
  };
  assert.deepEqual((await h.blockedTerms()).map((x) => x.text), ['a', 'b']);
  assert.deepEqual(asked[0], { broadcaster_id: '1', moderator_id: '1', first: 100 });
  assert.deepEqual((await h.rewards()).map((r) => [r.id, r.refundable]), [['1', true], ['2', false], ['3', false]]);
});

test('rewards made on Twitch run, are never refunded or deleted there, and failures are logged', async (t) => {
  const calls = [];
  const { app } = make(t, { rewards: async () => [{ id: 'tw', title: 'Hydrate', cost: 200, refundable: false }, { id: 'tw2', title: 'Cam', cost: 5, refundable: false }], finishRedemption: async () => calls.push('finish'), deleteReward: async () => calls.push('delete') });
  await assert.rejects(app.action('rewards-link', { rewards: [] }), /Tick/);
  await assert.rejects(app.action('rewards-link', { rewards: [{ id: 'nope' }] }), /no longer/);
  await app.action('rewards-link', { rewards: [{ id: 'tw', action: 'alert' }, { id: 'tw2', action: 'scene', scene: 'Cam', seconds: 5 }] });
  assert.deepEqual((await app.action('rewards-look')).rewards, []);
  const alerts = []; app.on('broadcast', (m) => m.type === 'alert' && alerts.push(m.data.text));
  await app.onRedemption({ id: 'r', user_name: 'Vi', reward: { id: 'tw', title: 'Hydrate' } });
  await app.onRedemption({ id: 'r', user_name: 'Vi', reward: { id: 'tw2', title: 'Cam' } });
  assert.deepEqual(alerts, ['Vi redeemed Hydrate']);
  assert.match(app.log.at(-1).reason + app.log[0].reason, /did not run: OBS is not connected\. Refund it on Twitch/);
  await app.action('reward-delete', { id: 'tw' });
  assert.deepEqual([calls, app.config.data.rewards.length], [[], 1]);
});

test('your choice is saved only if OBS accepted it, and follows a rename in OBS', async (t) => {
  const { app, obs } = make(t, {});
  obs.refresh = async () => {}; obs.useOwn = async () => { throw new Error('no'); };
  await assert.rejects(app.action('obs-own', { Chat: 'Mine' }));
  assert.equal(app.config.data.ownOverlays.Chat, '');
  obs.useOwn = async () => ['note'];
  assert.deepEqual(await app.action('obs-own', { Chat: 'Mine', Other: 'x', Goals: 5 }), { notes: ['note'] });
  obs.emit('renamed', 'Mine', 'My chat');
  assert.deepEqual(app.config.data.ownOverlays, { Alerts: '', Chat: 'My chat', Goals: '', Poll: '', 'Latest events': '' });
});
