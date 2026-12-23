import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Config, JsonFile } from './config.js';
import { Moderator, bare } from './moderation.js';
import { ChatBot } from './chatbot.js';
import { Persona } from './persona.js';
import { History } from './history.js';
import { SCENES, ROLES } from './obs.js';

const text = (v, what, max = 100) => {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${what} is missing`);
  if (v.trim().length > max) throw new Error(`${what} can be at most ${max} characters`);
  return v.trim();
};
const push = (list, item, max) => { list.unshift(item); list.length = Math.min(list.length, max); };

/** Ties everything together. Emits 'broadcast' ({type, data}) for the dashboard and overlays. */
export class App extends EventEmitter {
  constructor({ dir, demo = false }) {
    super();
    this.demo = demo;
    this.config = new Config(dir);
    this.countStore = new JsonFile(path.join(dir, 'counts.json'));
    this.counts = this.countStore.read({});
    this.moderator = new Moderator(() => this.config.data.moderation);
    this.bot = new ChatBot(this);
    this.persona = new Persona(this);
    this.history = new History(path.join(dir, 'history.json'));
    this.startedAt = null;
    this.twitch = { status: 'offline', detail: '', user: null };
    this.totals = { followers: null, subs: null };
    this.latest = { follow: '', sub: '', cheer: '', raid: '' };
    this.chat = [];
    this.review = [];
    this.log = [];
    this.poll = null;
    this.prediction = null;
    this.shield = false;
    this.countdownEndsAt = null;
    this.sent = [];
  }

  attach({ helix, auth, eventsub, obs }) {
    Object.assign(this, { helix, auth, eventsub, obs });
    obs?.on('state', () => this.changed());
    obs?.on('scene', (name) => { if (name === SCENES.starting) this.startCountdown(); });
    obs?.on('renamed', (from, to) => {
      const own = this.config.data.ownOverlays;
      if (Object.values(own).includes(from)) this.setConfig('ownOverlays', Object.fromEntries(Object.entries(own).map(([k, v]) => [k, v === from ? to : v])));
    });
    obs?.on('stream-start', () => this.onStreamStart());
    obs?.on('stream-stop', () => { this.stoppedAt = Date.now(); });
  }

  get canReadTerms() { return this.demo || this.auth?.missingScopes?.includes('moderator:read:blocked_terms') === false; }
  get liveScene() { return this.config.data.scenes.liveScene || SCENES.live; }

  /** You pressed Start Streaming: open on Starting Soon, with the full countdown. */
  async onStreamStart(now = Date.now()) {
    const { scene, scenes } = this.obs.state;
    if (scene === SCENES.starting) return this.startCountdown();
    // A restart soon after stopping is most likely a dropped stream, so stay where you were.
    const dropped = this.stoppedAt && now - this.stoppedAt < 600_000;
    if (!this.config.data.scenes.autoStarting || dropped || !scenes.includes(SCENES.starting)) return undefined;
    return this.autoSwitch(SCENES.starting, 'The stream started');
  }

  async autoSwitch(scene, why) {
    try {
      await this.obs.switchTo(scene);
      this.addLog({ kind: 'scene', text: `Switched to ${scene}`, reason: why });
    } catch (e) { this.addLog({ kind: 'error', text: `Could not switch to ${scene}`, reason: e.message }); }
  }

  // ---------- state ----------
  broadcast(type, data) { this.emit('broadcast', { type, data }); }

  /** Coalesce bursts of changes into one push. */
  changed() {
    if (this.pending) return;
    this.pending = setTimeout(() => { this.pending = null; this.broadcast('state', this.publicState()); }, 50);
  }

  /** Everything the pages need. Never includes tokens or the OBS password. */
  publicState() {
    const { obs, ...rest } = this.config.data;
    return {
      demo: this.demo,
      config: { ...rest, obs: { url: obs.url, enabled: obs.enabled, hasPassword: Boolean(obs.password) } },
      twitch: this.twitch,
      canReadTerms: this.canReadTerms,
      obs: this.obs?.state ?? { connected: false, scenes: [], error: 'Not used in demo mode' },
      sceneNames: SCENES,
      startedAt: this.startedAt,
      totals: this.totals,
      latest: this.latest,
      review: this.review,
      log: this.log,
      poll: this.poll,
      prediction: this.prediction,
      shield: this.shield,
      countdownEndsAt: this.countdownEndsAt,
      stream: this.history.summary(this.history.current),
      here: this.history.here(),
      goLiveAfter: Boolean(this.goLiveAfter),
      liveScene: this.liveScene,
    };
  }

  setConfig(section, value) {
    if (section === 'obs' && !value?.password) value = { ...value, password: this.config.data.obs.password };
    const saved = this.config.set(section, value);
    if (section === 'obs') this.obs?.start();
    this.changed();
    return saved;
  }

  setTwitch(status, detail = '') {
    this.twitch = { status, detail, user: this.auth?.user?.login ?? this.twitch.user };
    if (status === 'offline') this.twitch.user = null;
    this.changed();
  }

  bumpCount(name) {
    this.counts[name] = (Number(this.counts[name]) || 0) + 1;
    this.countStore.write(this.counts);
    return this.counts[name];
  }

  addLog(entry) {
    const e = { id: randomUUID(), at: Date.now(), ...entry };
    push(this.log, e, 200);
    this.history.moderated(e);
    this.changed();
    return e;
  }

  startCountdown(minutes = this.config.data.scenes.starting.minutes) {
    this.goLiveAfter = true;
    this.setCountdown(Date.now() + minutes * 60_000);
  }

  setCountdown(endsAt) {
    this.countdownEndsAt = endsAt;
    clearTimeout(this.countdownTimer);
    this.countdownTimer = setTimeout(() => this.onCountdownEnd(), Math.max(0, endsAt - Date.now()));
    this.countdownTimer.unref();
    this.changed();
  }

  /** Go live, unless you've already moved to another scene, turned this off, or asked to wait. */
  async onCountdownEnd() {
    if (!this.goLiveAfter || !this.config.data.scenes.autoLive || this.obs?.state.scene !== SCENES.starting) return;
    await this.autoSwitch(this.liveScene, 'The countdown ended');
  }

  // ---------- Twitch ----------
  async onConnected() {
    const [stream, shield] = await Promise.allSettled([this.helix.stream(), this.helix.getShield()]);
    if (stream.status === 'fulfilled') {
      this.startedAt = stream.value ? Date.parse(stream.value.started_at) : null;
      if (this.startedAt) this.history.begin(this.startedAt);
      else this.history.closeStale();
    }
    if (shield.status === 'fulfilled') this.shield = shield.value;
    await this.refreshTotals();
  }

  async refreshTotals() {
    const [f, s, live] = await Promise.allSettled([this.helix.followerCount(), this.helix.subCount(), this.startedAt ? this.helix.stream() : null]);
    if (live.status === 'fulfilled' && live.value) this.history.audience(live.value.viewer_count);
    if (f.status === 'fulfilled') this.totals.followers = f.value;
    if (s.status === 'fulfilled') this.totals.subs = s.value; // stays null when the channel has no subs yet
    this.changed();
  }

  async say(message) {
    if (!message.trim()) return;
    const mark = { text: message.trim(), at: Date.now() };
    this.sent.push(mark);
    try { await this.helix.say(message); } catch (e) {
      this.sent = this.sent.filter((m) => m !== mark);
      this.addLog({ kind: 'error', text: `Could not send a chat message: ${e.message}` });
    }
  }

  /** The bot talks as the streamer, so its own lines come back through chat. Don't react to them. */
  isOwnLine(msg) {
    this.sent = this.sent.filter((m) => Date.now() - m.at < 30_000);
    if (!msg.roles.broadcaster) return false;
    const i = this.sent.findIndex((m) => m.text === msg.text.trim());
    if (i < 0) return false;
    this.sent.splice(i, 1);
    return true;
  }

  async handleEvent(type, e) {
    switch (type) {
      case 'channel.chat.message': return this.onChat(e);
      case 'channel.chat.message_delete': return this.removeChat((m) => m.id === e.message_id);
      case 'channel.chat.clear_user_messages': return this.removeChat((m) => m.userId === e.target_user_id);
      case 'channel.chat.clear': return this.removeChat(() => true);
      case 'stream.online':
        this.startedAt = Date.parse(e.started_at);
        this.history.begin(this.startedAt);
        this.persona.startStream(Date.now());
        this.changed();
        return this.config.data.persona.chattiness === 'quiet' ? undefined : this.persona.speak('live');
      case 'stream.offline': this.startedAt = null; this.history.end(); return this.changed();
      case 'channel.follow':
        if (this.totals.followers !== null) this.totals.followers++;
        this.latest.follow = e.user_name;
        this.history.record('follows', e.user_name);
        return this.alert('follow', { user: e.user_name });
      case 'channel.subscribe':
        if (this.totals.subs !== null) this.totals.subs++;
        this.latest.sub = e.user_name;
        if (!e.is_gift) this.history.record('subs', e.user_name);
        // Gifted subs get one alert for the gifter instead of one per person.
        return e.is_gift ? this.changed() : this.alert('sub', { user: e.user_name });
      case 'channel.subscription.message':
        this.latest.sub = e.user_name;
        this.history.record('resubs', e.user_name);
        return this.alert('resub', { user: e.user_name, amount: e.cumulative_months, message: e.message?.text });
      case 'channel.subscription.gift':
        this.history.record('gifts', e.total);
        return this.alert('gift', { user: e.is_anonymous ? 'Anonymous' : e.user_name, amount: e.total });
      case 'channel.cheer':
        this.history.record('bits', e.bits);
        this.latest.cheer = `${e.is_anonymous ? 'Anonymous' : e.user_name} (${e.bits})`;
        return this.alert('cheer', { user: e.is_anonymous ? 'Anonymous' : e.user_name, amount: e.bits, message: e.message });
      case 'channel.raid':
        this.history.record('raids', `${e.from_broadcaster_user_name} (${e.viewers})`);
        this.latest.raid = `${e.from_broadcaster_user_name} (${e.viewers})`;
        this.alert('raid', { user: e.from_broadcaster_user_name, amount: e.viewers });
        if (this.config.data.scenes.autoShoutoutRaids && e.viewers >= this.config.data.alerts.raid.minimum) await this.shoutout(e.from_broadcaster_user_login);
        return undefined;
      case 'channel.channel_points_custom_reward_redemption.add': return this.onRedemption(e);
      case 'channel.poll.begin': case 'channel.poll.progress': case 'channel.poll.end':
        return this.setPoll({ id: e.id, title: e.title, endsAt: Date.parse(e.ends_at ?? e.ended_at), done: type.endsWith('end'), choices: e.choices.map((c) => ({ id: c.id, title: c.title, votes: c.votes ?? 0 })) });
      case 'channel.prediction.begin': case 'channel.prediction.progress': case 'channel.prediction.lock': case 'channel.prediction.end':
        return this.setPrediction({ id: e.id, title: e.title, locked: /lock|end/.test(type), done: type.endsWith('end'), winner: e.winning_outcome_id ?? null, outcomes: e.outcomes.map((o) => ({ id: o.id, title: o.title, points: o.channel_points ?? 0, users: o.users ?? 0 })) });
      default: return undefined;
    }
  }

  setPoll(p) {
    this.poll = p;
    this.changed();
    if (p.done) setTimeout(() => { if (this.poll?.id === p.id) { this.poll = null; this.changed(); } }, 15_000).unref();
  }
  setPrediction(p) {
    this.prediction = p;
    this.changed();
    if (p.done) setTimeout(() => { if (this.prediction?.id === p.id) { this.prediction = null; this.changed(); } }, 15_000).unref();
  }

  // ---------- chat ----------
  async onChat(e) {
    const has = (id) => (e.badges ?? []).some((b) => b.set_id === id);
    const msg = {
      id: e.message_id, userId: e.chatter_user_id, login: e.chatter_user_login, name: e.chatter_user_name,
      color: /^#[0-9a-f]{6}$/i.test(e.color) ? e.color : '',
      text: e.message.text,
      parts: (e.message.fragments ?? []).map((f) => (f.type === 'emote' ? { emote: f.emote.id, text: f.text } : { text: f.text })),
      roles: { broadcaster: has('broadcaster'), mod: has('moderator') || has('lead_moderator'), vip: has('vip'), sub: has('subscriber') || has('founder') },
      at: Date.now(),
    };
    const own = this.isOwnLine(msg);
    const verdict = own ? { action: 'allow' } : this.moderator.evaluate(msg);

    // Anything not plainly fine stays off the stream overlay until you approve it.
    msg.verdict = verdict.action;
    // Only people whose messages were fine count towards becoming a regular.
    if (verdict.action === 'allow' && !own) msg.viewer = this.history.seen(msg);
    if (msg.viewer?.first) this.changed();
    this.chat.push(msg);
    if (this.chat.length > 150) this.chat.shift();
    this.broadcast('chat', msg);

    if (verdict.action === 'allow') {
      if (own || (await this.persona.onMessage(msg))) return undefined;
      return this.bot.onMessage(msg);
    }
    return this.enforce(msg, verdict);
  }

  async enforce(msg, v) {
    const entry = { user: msg.name, userId: msg.userId, login: msg.login, text: msg.text, reason: v.reason, rule: v.rule, messageId: msg.id };
    if (v.action === 'review' || v.suggestBan) {
      this.history.moderated({ kind: 'review' });
      push(this.review, { id: randomUUID(), at: Date.now(), ...entry, already: v.action === 'timeout' ? `Timed out for ${v.seconds}s` : '' }, 100);
      this.changed();
    }
    if (v.action === 'review') return;
    try {
      if (v.action === 'timeout') await this.helix.timeout(msg.userId, v.seconds, v.reason); // also clears their messages
      else await this.helix.deleteMessage(msg.id);
      this.addLog({ kind: v.action, seconds: v.seconds, ...entry });
    } catch (err) {
      this.addLog({ kind: 'error', ...entry, reason: `Tried to ${v.action} but Twitch said: ${err.message}` });
    }
  }

  removeChat(match) {
    const ids = this.chat.filter(match).map((m) => m.id);
    this.chat = this.chat.filter((m) => !ids.includes(m.id));
    if (ids.length) this.broadcast('chat-remove', ids);
  }

  // ---------- alerts ----------
  alert(kind, { user = '', amount = 0, message = '', reward = '' }, test = false) {
    this.changed();
    const a = this.config.data.alerts[kind];
    if (!a.enabled || (a.minimum && amount < a.minimum)) return;
    const vars = { user, amount: Number(amount).toLocaleString('en-US'), reward };
    const line = a.text.replace(/\{(user|amount|reward)\}/g, (_, k) => vars[k]);
    // Viewer-written text goes on screen, so it has to pass the same rules as chat.
    const safe = message && this.moderator.isClean(message) ? message.slice(0, 200) : '';
    this.broadcast('alert', { id: randomUUID(), kind, text: line, user, message: safe, at: Date.now() });
    this.persona.event(kind, { user, amount: vars.amount }, test).catch(() => {});
  }

  async onRedemption(e) {
    const mine = this.config.data.rewards.find((r) => r.id === e.reward.id);
    if (!mine) return;
    let status = 'FULFILLED'; let problem = '';
    try {
      if (mine.action === 'scene') await this.sceneFor(mine.scene, mine.seconds);
      else this.alert('reward', { user: e.user_name, reward: e.reward.title });
    } catch (err) {
      status = 'CANCELED'; // gives the viewer their points back
      problem = err.message;
      if (mine.refundable) this.addLog({ kind: 'error', user: e.user_name, text: e.reward.title, reason: `Reward refunded: ${problem}` });
    }
    if (!mine.refundable) { // made on Twitch, so only you can refund or complete it there
      if (status === 'CANCELED') this.addLog({ kind: 'error', user: e.user_name, text: e.reward.title, reason: `Reward did not run: ${problem}. Refund it on Twitch if you want to.` });
      return;
    }
    await this.helix.finishRedemption(e.id, e.reward.id, status).catch((err) => this.addLog({ kind: 'error', text: e.reward.title, reason: err.message }));
  }

  /** Show a scene for a while, then go back, unless you've switched away yourself. */
  async sceneFor(scene, seconds) {
    if (!this.obs) throw new Error('OBS is not connected');
    if (this.sceneBusy) throw new Error('another scene reward is running');
    const back = this.obs.state.scene;
    if (back === scene) throw new Error('that scene is already showing');
    if (Object.values(SCENES).filter((s) => s !== SCENES.live).includes(back)) throw new Error('the stream is on a break screen');
    this.sceneBusy = true;
    try { await this.obs.switchTo(scene); } catch (e) { this.sceneBusy = false; throw e; }
    setTimeout(() => {
      this.sceneBusy = false;
      if (this.obs.state.scene === scene) this.obs.switchTo(back).catch(() => {});
    }, seconds * 1000);
  }

  async shoutout(login) {
    try {
      const user = await this.helix.findUser(login);
      if (!user) return await this.say(`Can't find a channel called ${login}`);
      const ch = await this.helix.channelOf(user.id);
      await this.say(`Go check out ${user.display_name}${ch?.game_name ? `, last seen playing ${ch.game_name}` : ''}: https://twitch.tv/${user.login}`);
      // Twitch's own shoutout card only works while live and has a cooldown, so failure is fine.
      await this.helix.shoutout(user.id).catch(() => {});
    } catch (e) { this.addLog({ kind: 'error', text: `Shoutout for ${login}`, reason: e.message }); }
    return undefined;
  }

  // ---------- dashboard actions ----------
  async action(name, a = {}) {
    const fn = Object.hasOwn(ACTIONS, name) && ACTIONS[name];
    if (!fn) throw new Error('Unknown action');
    const result = await fn(this, a);
    if (name !== 'history') this.changed();
    return result ?? {};
  }
}

const SAMPLE = {
  follow: { user: 'TestViewer' }, sub: { user: 'TestViewer' },
  resub: { user: 'TestViewer', amount: 7, message: 'Seven months already!' },
  gift: { user: 'TestViewer', amount: 5 }, cheer: { user: 'TestViewer', amount: 500, message: 'Great play' },
  raid: { user: 'FriendlyStreamer', amount: 42 }, reward: { user: 'TestViewer', reward: 'Hydrate' },
};

const wordList = (v) => (Array.isArray(v) ? v : []).filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim());
const twitchRewards = (app) => app.helix.rewards().catch((e) => {
  throw e.status === 403 ? new Error('Twitch says this channel has no channel points yet') : e;
});

const ACTIONS = {
  login: (app) => { if (app.demo) throw new Error('Demo mode does not connect to Twitch'); return app.auth.startLogin(); },
  logout: (app) => app.auth?.logout(),
  say: (app, a) => app.helix.say(text(a.text, 'Message', 500)),
  'test-alert': (app, a) => {
    if (!Object.hasOwn(SAMPLE, a.kind)) throw new Error('Unknown alert');
    if (!app.config.data.alerts[a.kind].enabled) throw new Error('That alert is turned off');
    app.alert(a.kind, SAMPLE[a.kind], true);
  },
  countdown: (app, a) => app.startCountdown(Math.min(180, Math.max(1, Number(a.minutes) || app.config.data.scenes.starting.minutes))),
  history: (app) => app.history.report(),
  forget: (app, a) => { if (!app.history.forget(text(a.id, 'Viewer'))) throw new Error(`MARVIN has nothing saved about ${a.id}`); },
  'countdown-add': (app) => app.setCountdown(Math.max(Date.now(), app.countdownEndsAt ?? 0) + 120_000),
  'countdown-wait': (app, a) => { app.goLiveAfter = !a.wait; },
  arrange: async (app, a) => {
    if (!app.obs) throw new Error('Demo mode does not connect to OBS');
    app.setConfig('camera', a);
    await app.obs.arrange();
  },
  shield: async (app, a) => {
    await app.helix.setShield(Boolean(a.on));
    app.shield = Boolean(a.on);
    app.addLog({ kind: 'shield', text: `Shield Mode ${a.on ? 'on' : 'off'}` });
  },
  review: async (app, a) => {
    const item = app.review.find((r) => r.id === a.id);
    if (!item) throw new Error('That item was already handled');
    const seconds = app.config.data.moderation.severeTimeout;
    if (a.decision === 'ban') await app.helix.ban(item.userId, item.reason);
    else if (a.decision === 'timeout') await app.helix.timeout(item.userId, seconds, item.reason);
    else if (a.decision === 'delete') await app.helix.deleteMessage(item.messageId);
    else if (a.decision !== 'allow') throw new Error('Unknown decision');
    app.review = app.review.filter((r) => r !== item);
    if (a.decision === 'allow') {
      if (item.already) await app.helix.unban(item.userId);
      const held = app.chat.find((m) => m.id === item.messageId);
      if (held) { held.verdict = 'allow'; app.broadcast('chat-approve', held); }
    }
    app.addLog({ ...item, id: randomUUID(), at: Date.now(), kind: a.decision, seconds: a.decision === 'timeout' ? seconds : undefined, byYou: true });
  },
  undo: async (app, a) => {
    const e = app.log.find((x) => x.id === a.id);
    if (!e || !['timeout', 'ban'].includes(e.kind) || e.undone) throw new Error('Nothing to undo');
    await app.helix.unban(e.userId);
    e.undone = true;
  },
  'obs-connect': (app) => app.obs?.start(),
  'obs-setup': async (app, a) => {
    if (!app.obs) throw new Error('Demo mode does not connect to OBS');
    const added = await app.obs.setup(a.scene || undefined);
    app.setConfig('scenes', { ...app.config.data.scenes, liveScene: a.scene || '' });
    await app.obs.refresh();
    return { added };
  },
  // ---- bringing in what you already have: the "look" ones change nothing ----
  'terms-look': async (app) => {
    if (!app.canReadTerms) throw new Error('MARVIN needs your permission to read them first');
    const have = new Set(app.config.data.moderation.blockedTerms.map((t) => t.toLowerCase()));
    const out = { add: [], already: 0, temporary: 0, unusable: [] };
    for (const t of await app.helix.blockedTerms()) {
      const word = String(t.text ?? '').trim();
      if (t.expires_at) out.temporary++;
      else if (have.has(word.toLowerCase())) out.already++;
      // Too short, too long, or a * in the middle, which MARVIN can't match the way Twitch does.
      else if (bare(word).length < 2 || word.length > 200 || bare(word).includes('*')) out.unusable.push(word);
      else { have.add(word.toLowerCase()); out.add.push(word); }
    }
    return out;
  },
  'terms-add': (app, a) => {
    const m = app.config.data.moderation;
    const add = wordList(a.terms).filter((t) => !m.blockedTerms.includes(t));
    if (m.blockedTerms.length + add.length > 2000) throw new Error('That is more than the 2000 words MARVIN can hold');
    app.setConfig('moderation', { ...m, blockedTerms: [...m.blockedTerms, ...add] });
    return { added: add };
  },
  'terms-remove': (app, a) => {
    const m = app.config.data.moderation; const drop = new Set(wordList(a.terms));
    app.setConfig('moderation', { ...m, blockedTerms: m.blockedTerms.filter((t) => !drop.has(t)) });
  },
  'rewards-look': async (app) => ({ rewards: (await twitchRewards(app)).filter((r) => !app.config.data.rewards.some((x) => x.id === r.id)) }),
  'rewards-link': async (app, a) => {
    const found = await twitchRewards(app);
    const have = app.config.data.rewards;
    const add = (Array.isArray(a.rewards) ? a.rewards : []).filter((w) => !have.some((r) => r.id === w?.id)).map((w) => {
      const r = found.find((x) => x.id === w?.id);
      if (!r) throw new Error('That reward is no longer on Twitch');
      if (w.action === 'scene') text(w.scene, `Scene for ${r.title}`, 200);
      return { ...r, action: w.action, scene: w.scene ?? '', seconds: w.seconds, linked: true };
    });
    if (!add.length) throw new Error('Tick at least one reward');
    if (have.length + add.length > 200) throw new Error('That is more than the 200 rewards MARVIN can hold');
    app.setConfig('rewards', [...have, ...add]);
    return { added: add.length };
  },
  'obs-look': async (app) => { if (!app.obs) throw new Error('Demo mode does not connect to OBS'); return { sources: await app.obs.look() }; },
  'obs-own': async (app, a) => {
    if (!app.obs) throw new Error('Demo mode does not connect to OBS');
    const next = Object.fromEntries(ROLES.map((r) => [r, typeof a[r] === 'string' ? a[r] : '']));
    const notes = await app.obs.useOwn(next, app.config.data.ownOverlays);
    app.setConfig('ownOverlays', next);
    await app.obs.refresh();
    return { notes };
  },
  'obs-scene': (app, a) => { if (!app.obs) throw new Error('Demo mode does not connect to OBS'); return app.obs.switchTo(text(a.scene, 'Scene', 200)); },
  poll: async (app, a) => {
    const choices = (a.choices ?? []).filter((c) => c?.trim()).map((c) => text(c, 'Choice', 25));
    if (choices.length < 2 || choices.length > 5) throw new Error('A poll needs 2 to 5 choices');
    const p = await app.helix.startPoll(text(a.title, 'Question', 60), choices, Math.min(1800, Math.max(15, Number(a.seconds) || 60)));
    await app.handleEvent('channel.poll.begin', p);
  },
  'poll-end': (app) => { if (!app.poll) throw new Error('No poll is running'); return app.helix.endPoll(app.poll.id).then(() => {}); },
  prediction: async (app, a) => {
    const outcomes = (a.choices ?? []).filter((c) => c?.trim()).map((c) => text(c, 'Outcome', 25));
    if (outcomes.length < 2 || outcomes.length > 10) throw new Error('A prediction needs 2 to 10 outcomes');
    const p = await app.helix.startPrediction(text(a.title, 'Question', 45), outcomes, Math.min(1800, Math.max(30, Number(a.seconds) || 120)));
    await app.handleEvent('channel.prediction.begin', p);
  },
  'prediction-end': (app, a) => {
    if (!app.prediction) throw new Error('No prediction is running');
    if (a.winner && !app.prediction.outcomes.some((o) => o.id === a.winner)) throw new Error('Unknown outcome');
    return app.helix.endPrediction(app.prediction.id, a.winner ? 'RESOLVED' : 'CANCELED', a.winner).then(() => {});
  },
  'reward-create': async (app, a) => {
    const title = text(a.title, 'Reward name', 45);
    const cost = Math.max(1, Math.floor(Number(a.cost) || 100));
    if (a.action === 'scene') text(a.scene, 'Scene', 200);
    const r = await app.helix.createReward(title, cost);
    app.setConfig('rewards', [...app.config.data.rewards, { id: r.id, title, cost, action: a.action, scene: a.scene ?? '', seconds: a.seconds }]);
  },
  'reward-delete': async (app, a) => {
    // One you made on Twitch stays there. MARVIN only stops reacting to it.
    if (!app.config.data.rewards.find((r) => r.id === a.id)?.linked) await app.helix.deleteReward(a.id).catch((e) => { if (e.status !== 404) throw e; });
    app.setConfig('rewards', app.config.data.rewards.filter((r) => r.id !== a.id));
  },
};
