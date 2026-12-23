import { EventEmitter } from 'node:events';
import OBSWebSocket from 'obs-websocket-js';

import { layout, cameraTransform } from './layout.js';

const P = 'MARVIN';
export const SCENES = { starting: `${P} Starting Soon`, live: `${P} Live`, brb: `${P} Be Right Back`, ending: `${P} Ending` };
const OLD = /^SA (Starting Soon|Live|Be Right Back|Ending|Starting Soon screen|Be Right Back screen|Ending screen|Alerts|Chat|Goals|Poll|Latest events)$/;

/** OBS connection. Only creates things named "MARVIN ...". The one thing of yours it touches is the camera you pick, which it moves. */
export class Obs extends EventEmitter {
  constructor(getConfig, port, getScene = () => ({ camera: {}, live: SCENES.live })) {
    super();
    this.getScene = getScene;
    this.getConfig = getConfig;
    this.port = port;
    this.state = { connected: false, error: '', scene: '', scenes: [], sources: [], streaming: false };
    this.client = new OBSWebSocket();
    this.client.on('CurrentProgramSceneChanged', ({ sceneName }) => { this.update({ scene: sceneName }); this.emit('scene', sceneName); });
    this.client.on('SceneListChanged', () => this.refresh().catch(() => {}));
    this.client.on('SceneNameChanged', () => this.refresh().catch(() => {}));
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
    const spots = layout(this.getScene().camera);
    for (const [key, o] of Object.entries(spots)) {
      const name = `${P} ${key}`;
      if (await this.place(liveScene, name, o.page, o, baseWidth, baseHeight)) added.push(name);
    }
    // Alerts should also show on the starting and break screens.
    for (const s of [SCENES.starting, SCENES.brb]) await this.place(s, `${P} Alerts`, 'alerts', layout().Alerts, baseWidth, baseHeight);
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
