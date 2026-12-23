import { EventEmitter } from 'node:events';
import OBSWebSocket from 'obs-websocket-js';

export const SCENES = { starting: 'SA Starting Soon', live: 'SA Live', brb: 'SA Be Right Back', ending: 'SA Ending' };

// Laid out for 1920x1080 and scaled to the real canvas.
const OVERLAYS = {
  'SA Alerts': { page: 'alerts', w: 900, h: 320, x: 510, y: 60 },
  'SA Chat': { page: 'chat', w: 440, h: 620, x: 1450, y: 330 },
  'SA Goals': { page: 'goals', w: 440, h: 200, x: 30, y: 30 },
  'SA Poll': { page: 'poll', w: 440, h: 380, x: 30, y: 260 },
  'SA Latest events': { page: 'events', w: 900, h: 60, x: 30, y: 990 },
};

/** OBS connection. Only ever creates things named "SA ..."; never edits or removes your own. */
export class Obs extends EventEmitter {
  constructor(getConfig, port) {
    super();
    this.getConfig = getConfig;
    this.port = port;
    this.state = { connected: false, error: '', scene: '', scenes: [], streaming: false };
    this.client = new OBSWebSocket();
    this.client.on('CurrentProgramSceneChanged', ({ sceneName }) => { this.update({ scene: sceneName }); this.emit('scene', sceneName); });
    this.client.on('SceneListChanged', () => this.refresh().catch(() => {}));
    this.client.on('SceneNameChanged', () => this.refresh().catch(() => {}));
    this.client.on('StreamStateChanged', ({ outputActive }) => this.update({ streaming: outputActive }));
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

  async refresh() {
    const r = await this.client.call('GetSceneList');
    this.update({ scenes: r.scenes.map((s) => s.sceneName).reverse(), scene: r.currentProgramSceneName });
  }

  async switchTo(sceneName) {
    if (!this.state.connected) throw new Error('OBS is not connected');
    await this.client.call('SetCurrentProgramScene', { sceneName });
  }

  /** Create missing SA scenes, and put the overlays on `liveScene` (an existing scene, or "SA Live"). Safe to run again. */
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
    for (const [name, o] of Object.entries(OVERLAYS)) {
      if (await this.place(liveScene, name, o.page, o, baseWidth, baseHeight)) added.push(name);
    }
    // Alerts should also show on the starting and break screens.
    for (const s of [SCENES.starting, SCENES.brb]) await this.place(s, 'SA Alerts', 'alerts', OVERLAYS['SA Alerts'], baseWidth, baseHeight);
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
    await this.client.call('SetSceneItemTransform', {
      sceneName, sceneItemId,
      sceneItemTransform: { positionX: (o.x * W) / 1920, positionY: (o.y * H) / 1080, scaleX: W / 1920, scaleY: H / 1080 },
    });
    return true;
  }
}
