import { EventEmitter } from 'node:events';
import OBSWebSocket from 'obs-websocket-js';

import { layout, cameraTransform } from './layout.js';

const P = 'MARVIN';
export const SCENES = { starting: `${P} Starting Soon`, live: `${P} Live`, brb: `${P} Be Right Back`, ending: `${P} Ending` };
const OLD = /^SA (Starting Soon|Live|Be Right Back|Ending|Starting Soon screen|Be Right Back screen|Ending screen|Alerts|Chat|Goals|Poll|Latest events)$/;

/** MARVIN overlays you can swap for your own. */
export const ROLES = ['Alerts', 'Chat', 'Goals', 'Poll', 'Latest events'];

const site = (url) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } };
/** Who made a browser source, and what it seems to show. Overlay addresses hold private keys, so the address itself is never passed on. */
export function describe(name, { url = '', is_local_file: file } = {}) {
  const host = file ? '' : site(url);
  const by = (d) => host === d || host.endsWith(`.${d}`);
  const from = file ? 'a file on your PC' : by('streamelements.com') ? 'StreamElements' : by('streamlabs.com') ? 'Streamlabs' : host || 'no address';
  let path = ''; try { path = file ? '' : new URL(url).pathname.split('/').slice(1, 3).join(' '); } catch { /* not an address */ }
  const hint = `${name} ${by('streamlabs.com') ? path : ''}`.toLowerCase();
  const looks = /event.?list|recent|latest/.test(hint) ? 'Latest events' : /alert/.test(hint) ? 'Alerts' : /chat/.test(hint) ? 'Chat' : /goal/.test(hint) ? 'Goals' : /poll/.test(hint) ? 'Poll' : '';
  return { name, from, looks };
}

/** Where an item is on the canvas, whichever corner OBS anchors it by. */
function box({ positionX, positionY, width, height, alignment = 5 }) {
  const x = alignment & 1 ? positionX : alignment & 2 ? positionX - width : positionX - width / 2;
  const y = alignment & 4 ? positionY : alignment & 8 ? positionY - height : positionY - height / 2;
  return { x, y, w: width, h: height };
}
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** OBS connection. Only creates things named "MARVIN ...". Of yours, it moves only the camera you pick, and shows overlays you choose on the live scene. */
export class Obs extends EventEmitter {
  constructor(getConfig, port, getScene = () => ({ camera: {}, live: SCENES.live })) {
    super();
    this.getScene = getScene;
    this.getConfig = getConfig;
    this.port = port;
    this.ownKind = 'browser_source';
    this.state = { connected: false, error: '', scene: '', scenes: [], sources: [], streaming: false };
    this.client = new OBSWebSocket();
    this.client.on('CurrentProgramSceneChanged', ({ sceneName }) => { this.update({ scene: sceneName }); this.emit('scene', sceneName); });
    this.client.on('SceneListChanged', () => this.refresh().catch(() => {}));
    this.client.on('SceneNameChanged', () => this.refresh().catch(() => {}));
    this.client.on('InputNameChanged', ({ oldInputName, inputName }) => this.emit('renamed', oldInputName, inputName));
    for (const e of ['SceneItemCreated', 'SceneItemRemoved', 'InputNameChanged']) this.client.on(e, () => this.refresh().catch(() => {}));
    this.client.on('StreamStateChanged', ({ outputActive, outputState }) => {
      this.update({ streaming: outputActive });
      // Only a real start or stop: OBS also reports brief reconnects here.
      if (outputState === 'OBS_WEBSOCKET_OUTPUT_STARTED') this.emit('stream-start');
      if (outputState === 'OBS_WEBSOCKET_OUTPUT_STOPPED') this.emit('stream-stop');
    });
    this.client.on('ConnectionClosed', (e) => {
      if (this.state.connected) this.update({ connected: false, error: e?.message || 'OBS closed the connection' });
      this.schedule();
    });
  }

  update(patch) { Object.assign(this.state, patch); this.emit('state', this.state); }

  schedule() {
    clearTimeout(this.retry);
    if (this.running && this.getConfig().enabled) this.retry = setTimeout(() => this.connect(), 10_000);
  }

  async start() {
    this.running = true;
    clearTimeout(this.retry);
    await this.client.disconnect().catch(() => {});
    if (!this.getConfig().enabled) return this.update({ connected: false, error: 'Turned off' });
    return this.connect();
  }

  async stop() {
    this.running = false;
    clearTimeout(this.retry);
    await this.client.disconnect().catch(() => {});
  }

  async connect() {
    clearTimeout(this.retry);
    const { url, password } = this.getConfig();
    try {
      await this.client.connect(url, password || undefined);
      await this.renameOld();
      await this.refresh();
      const { outputActive } = await this.client.call('GetStreamStatus');
      this.update({ connected: true, error: '', streaming: outputActive });
    } catch (e) {
      const error = /auth/i.test(e.message) || e.code === 4009
        ? 'OBS rejected the password'
        : 'OBS not reachable. Is it open, with its WebSocket server turned on?';
      if (this.state.error !== error || this.state.connected) this.update({ connected: false, error });
      this.schedule();
    }
  }

  /** Earlier versions used "SA" names. Rename those in place, so nothing you arranged is lost. */
  async renameOld() {
    const scenes = (await this.client.call('GetSceneList')).scenes.map((x) => x.sceneName);
    const inputs = (await this.client.call('GetInputList')).inputs.map((x) => x.inputName);
    const taken = new Set([...scenes, ...inputs]);
    for (const name of taken) {
      const next = name.replace(/^SA /, `${P} `);
      if (!OLD.test(name) || taken.has(next)) continue;
      if (scenes.includes(name)) await this.client.call('SetSceneName', { sceneName: name, newSceneName: next });
      else await this.client.call('SetInputName', { inputName: name, newInputName: next });
    }
  }

  async refresh() {
    const r = await this.client.call('GetSceneList');
    const scenes = r.scenes.map((s) => s.sceneName).reverse();
    const { live } = this.getScene();
    const items = scenes.includes(live) ? (await this.client.call('GetSceneItemList', { sceneName: live })).sceneItems : [];
    // Sources of yours on the live scene: the ones that could be a camera.
    const sources = items.map((i) => i.sourceName).filter((n) => !n.startsWith(`${P} `)).reverse();
    this.update({ scenes, sources, scene: r.currentProgramSceneName });
  }

  async switchTo(sceneName) {
    if (!this.state.connected) throw new Error('OBS is not connected');
    await this.client.call('SetCurrentProgramScene', { sceneName });
  }

  /** Create missing MARVIN scenes, and put the overlays on `liveScene` (an existing scene, or "MARVIN Live"). Safe to run again. */
  async setup(liveScene = SCENES.live) {
    if (!this.state.connected) throw new Error('OBS is not connected');
    const { inputKinds } = await this.client.call('GetInputKindList', { unversioned: true });
    if (!inputKinds.includes('browser_source')) throw new Error('This OBS install has no Browser source. Install OBS from obsproject.com, which includes it.');
    const { baseWidth, baseHeight } = await this.client.call('GetVideoSettings');
    const have = new Set((await this.client.call('GetSceneList')).scenes.map((s) => s.sceneName));
    const added = [];
    if (liveScene !== SCENES.live && !have.has(liveScene)) throw new Error(`OBS has no scene called "${liveScene}"`);
    const { own = {}, camera } = this.getScene();
    await this.checkOwn(own);

    const wanted = [SCENES.starting, SCENES.brb, SCENES.ending, ...(liveScene === SCENES.live ? [SCENES.live] : [])];
    for (const sceneName of wanted) {
      if (have.has(sceneName)) continue;
      await this.client.call('CreateScene', { sceneName });
      added.push(sceneName);
    }
    for (const kind of ['starting', 'brb', 'ending']) {
      const name = `${SCENES[kind]} screen`;
      if (await this.place(SCENES[kind], name, `scene?type=${kind}`, { w: 1920, h: 1080, x: 0, y: 0 }, baseWidth, baseHeight)) added.push(name);
    }
    const spots = layout(camera);
    for (const [key, o] of Object.entries(spots)) {
      if (own[key]) continue;
      const name = `${P} ${key}`;
      if (await this.place(liveScene, name, o.page, o, baseWidth, baseHeight)) added.push(name);
    }
    // Alerts should also show on the starting and break screens.
    for (const s of [SCENES.starting, SCENES.brb]) await this.place(s, `${P} Alerts`, 'alerts', layout().Alerts, baseWidth, baseHeight);
    await this.useOwn(own, own, liveScene);
    await this.refresh();
    return added;
  }

  async place(sceneName, inputName, page, o, W, H) {
    const { sceneItems } = await this.client.call('GetSceneItemList', { sceneName });
    if (sceneItems.some((i) => i.sourceName === inputName)) return false;
    const { inputs } = await this.client.call('GetInputList');
    let sceneItemId;
    if (inputs.some((i) => i.inputName === inputName)) {
      ({ sceneItemId } = await this.client.call('CreateSceneItem', { sceneName, sourceName: inputName }));
    } else {
      ({ sceneItemId } = await this.client.call('CreateInput', {
        sceneName, inputName, inputKind: 'browser_source',
        inputSettings: { url: `http://localhost:${this.port}/overlay/${page}`, width: o.w, height: o.h, css: '' },
      }));
    }
    await this.client.call('SetSceneItemTransform', { sceneName, sceneItemId, sceneItemTransform: spot(o, W, H) });
    return true;
  }

  /** Everything on a scene, including what is inside groups and scenes placed on it. `direct` items sit on the scene itself. */
  async contents(sceneName, direct = true, seen = new Set()) {
    seen.add(sceneName);
    const { sceneItems } = await this.client.call('GetSceneItemList', { sceneName });
    const out = [];
    for (const item of sceneItems) {
      out.push({ ...item, direct });
      if (item.isGroup) out.push(...(await this.client.call('GetGroupSceneItemList', { sceneName: item.sourceName })).sceneItems.map((i) => ({ ...i, direct: false })));
      else if (item.sourceType === 'OBS_SOURCE_TYPE_SCENE' && !seen.has(item.sourceName)) out.push(...await this.contents(item.sourceName, false, seen));
    }
    return out;
  }

  /** Your own browser sources, and the scenes they are on. Changes nothing. */
  async look() {
    if (!this.state.connected) throw new Error('OBS is not connected');
    const { inputs } = await this.client.call('GetInputList', { inputKind: this.ownKind });
    const on = {};
    for (const scene of this.state.scenes) for (const i of await this.contents(scene)) (on[i.sourceName] ??= new Set()).add(scene);
    const out = [];
    for (const { inputName } of inputs) {
      const { inputSettings } = await this.client.call('GetInputSettings', { inputName });
      const ours = inputName.startsWith(`${P} `) || new RegExp(`^http://(localhost|127\\.0\\.0\\.1):${this.port}/`).test(inputSettings.url ?? '');
      if (!ours) out.push({ ...describe(inputName, inputSettings), scenes: [...on[inputName] ?? []] });
    }
    return out;
  }

  async checkOwn(own) {
    const names = ROLES.map((r) => own[r]).filter(Boolean);
    if (!names.length) return;
    const have = new Set((await this.client.call('GetInputList')).inputs.map((i) => i.inputName));
    const gone = names.find((n) => !have.has(n));
    if (gone) throw new Error(`"${gone}" is not in OBS any more. Choose again under "Bring in what you already have".`);
  }

  /**
   * Use your own sources in place of MARVIN's overlays, or go back. MARVIN's are hidden, never deleted, and yours are
   * never moved, changed or hidden. Returns notes about anything worth a look in OBS.
   */
  async useOwn(next, before, live = this.getScene().live) {
    if (!this.state.connected) throw new Error('OBS is not connected');
    const swapped = ROLES.filter((r) => next[r] || before[r]);
    if (!swapped.length) return [];
    await this.checkOwn(next);
    if (!(await this.client.call('GetSceneList')).scenes.some((s) => s.sceneName === live)) throw new Error('Press Set up OBS first');
    const { baseWidth: W, baseHeight: H } = await this.client.call('GetVideoSettings');
    const spots = layout(this.getScene().camera);
    const show = (i, on) => this.client.call('SetSceneItemEnabled', { sceneName: live, sceneItemId: i.sceneItemId, sceneItemEnabled: on });
    let here = await this.contents(live);
    for (const role of swapped) {
      const ours = here.find((i) => i.direct && i.sourceName === `${P} ${role}`);
      if (next[role]) {
        if (!here.some((i) => i.sourceName === next[role])) { await this.bring(next[role], live); here = await this.contents(live); }
        if (ours?.sceneItemEnabled) await show(ours, false);
      } else if (ours) await show(ours, true);
      else await this.place(live, `${P} ${role}`, spots[role].page, spots[role], W, H);
    }
    if (next.Alerts || before.Alerts) await this.closeWhenHidden(`${P} Alerts`, Boolean(next.Alerts));

    here = await this.contents(live);
    const notes = [];
    const ours = here.filter((i) => i.direct && i.sceneItemEnabled && i.sourceName.startsWith(`${P} `));
    for (const name of new Set(ROLES.map((r) => next[r]).filter(Boolean))) {
      const mine = here.find((i) => i.sourceName === name && i.direct);
      if (!mine) continue; // inside a group or another scene, so its place here isn't known
      if (!mine.sceneItemEnabled) { notes.push(`"${name}" is hidden in OBS. Click its eye icon to show it.`); continue; }
      const b = box(mine.sceneItemTransform);
      if (!b.w || !b.h) continue;
      if (b.w > W * 0.7 && b.h > H * 0.7) { notes.push(`"${name}" fills the screen, so MARVIN can't tell what it covers. Check the OBS preview.`); continue; }
      const hit = ours.filter((i) => overlap(b, box(i.sceneItemTransform))).map((i) => i.sourceName);
      if (hit.length) notes.push(`"${name}" overlaps ${hit.join(' and ')}. Move one of them in OBS.`);
    }
    for (const name of new Set(ROLES.map((r) => before[r]).filter(Boolean))) {
      if (!ROLES.some((r) => next[r] === name) && here.some((i) => i.sourceName === name && i.sceneItemEnabled)) notes.push(`"${name}" is still on ${live}. Hide it in OBS if you don't want both.`);
    }
    return notes;
  }

  /** Show one of your sources on another scene too, in the same place and size as where it already is. */
  async bring(sourceName, sceneName) {
    let from;
    for (const scene of this.state.scenes) {
      from = (await this.client.call('GetSceneItemList', { sceneName: scene })).sceneItems.find((i) => i.sourceName === sourceName);
      if (from) break;
    }
    const { sceneItemId } = await this.client.call('CreateSceneItem', { sceneName, sourceName });
    if (!from) return;
    const { width, height, sourceWidth, sourceHeight, boundsWidth, boundsHeight, ...t } = from.sceneItemTransform;
    // OBS refuses bounds of 0, which is what it reports when there are none.
    const bounds = t.boundsType && t.boundsType !== 'OBS_BOUNDS_NONE' ? { boundsWidth, boundsHeight } : {};
    await this.client.call('SetSceneItemTransform', { sceneName, sceneItemId, sceneItemTransform: { ...t, ...bounds } });
  }

  /** A hidden browser source keeps running, and could still play its sound. Closing it while hidden prevents a double alert. */
  async closeWhenHidden(inputName, on) {
    const { inputs } = await this.client.call('GetInputList');
    if (inputs.some((i) => i.inputName === inputName)) await this.client.call('SetInputSettings', { inputName, inputSettings: { shutdown: on }, overlay: true });
  }

  /** Move the overlays, the camera frame and (if you picked one) your camera into the chosen layout. */
  async arrange() {
    if (!this.state.connected) throw new Error('OBS is not connected');
    const { camera, live: sceneName } = this.getScene();
    if (!this.state.scenes.includes(sceneName)) throw new Error('Press Set up OBS in the Setup tab first');
    const { baseWidth: W, baseHeight: H } = await this.client.call('GetVideoSettings');
    const spots = layout(camera);
    const list = async () => (await this.client.call('GetSceneItemList', { sceneName })).sceneItems;
    let items = await list();
    const find = (n) => items.find((i) => i.sourceName === n);
    const frame = spots['Camera frame'];

    // Work out the camera first, so a problem there leaves everything where it was.
    let cam;
    if (frame && camera.source) {
      const item = find(camera.source);
      if (!item) throw new Error(`"${camera.source}" is not in the scene ${sceneName}`);
      cam = { sceneItemId: item.sceneItemId, sceneItemTransform: cameraTransform(item.sceneItemTransform, frame, W, H) };
    }
    const frameName = `${P} Camera frame`;
    if (frame) {
      await this.place(sceneName, frameName, frame.page, frame, W, H);
      items = await list();
    }
    const old = find(frameName);
    if (old) await this.client.call('SetSceneItemEnabled', { sceneName, sceneItemId: old.sceneItemId, sceneItemEnabled: Boolean(frame) });
    for (const [key, o] of Object.entries(spots)) {
      const item = find(`${P} ${key}`);
      if (!item) continue;
      await this.client.call('SetSceneItemTransform', { sceneName, sceneItemId: item.sceneItemId, sceneItemTransform: spot(o, W, H) });
      // Overlays added by an earlier version can still have that version's size.
      const { inputSettings: was } = await this.client.call('GetInputSettings', { inputName: item.sourceName });
      if (was.width !== o.w || was.height !== o.h) await this.client.call('SetInputSettings', { inputName: item.sourceName, inputSettings: { width: o.w, height: o.h }, overlay: true });
    }
    if (cam) await this.client.call('SetSceneItemTransform', { sceneName, ...cam });
    if (frame) await this.client.call('SetSceneItemIndex', { sceneName, sceneItemId: old.sceneItemId, sceneItemIndex: items.length - 1 });
  }
}

const spot = (o, W, H) => ({ positionX: (o.x * W) / 1920, positionY: (o.y * H) / 1080, scaleX: ((o.scale ?? 1) * W) / 1920, scaleY: ((o.scale ?? 1) * H) / 1080 });
