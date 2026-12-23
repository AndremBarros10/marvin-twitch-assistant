import fs from 'node:fs';
import path from 'node:path';
import { POSITIONS, SIZES } from './layout.js';

export const DEFAULTS = {
  twitch: { clientId: '' },
  obs: { url: 'ws://127.0.0.1:4455', password: '', enabled: true },
  theme: { accent: '#ff6a3d', name: '', opacity: 0.85, chatFade: 60 },
  persona: { enabled: true, chattiness: 'normal', language: 'en', idle: true, lines: [] },
  camera: { position: 'none', size: 'medium', source: '' },
  moderation: {
    enabled: true,
    exemptVips: true,
    blockedTerms: [],
    watchTerms: [
      'kys', 'kill yourself',
      'mata-te', 'mata te', 'vai te matar', 'vai-te matar', 'vai se matar', 'se mata logo',
      'seu macaco', 'sua macaca', 'volta para a tua terra', 'volta pra tua terra', 'volta pra sua terra',
      'retardado', 'retardada', 'mongoloide', 'sapatão',
    ],
    slurFilter: true,
    scamFilter: true,
    linkFilter: true,
    allowedDomains: ['twitch.tv', 'youtube.com', 'youtu.be'],
    repeatFilter: true,
    repeatCount: 3,
    floodFilter: true,
    floodCount: 7,
    capsFilter: false,
    mentionLimit: 5,
    severeTimeout: 600,
    spamTimeout: 60,
    strikesBeforeTimeout: 3,
    permitSeconds: 60,
  },
  commands: [
    { name: 'discord', reply: 'Join the Discord: (edit this in the dashboard)', level: 'everyone', cooldown: 15, enabled: false },
    { name: 'lurk', reply: '{user} is lurking. Thanks for hanging out!', level: 'everyone', cooldown: 5, enabled: true },
    { name: 'deaths', reply: 'Death count: {count}', level: 'mod', cooldown: 3, enabled: true },
  ],
  timers: [
    { text: 'Enjoying the stream? A follow helps a lot!', minutes: 20, minLines: 10, enabled: false },
  ],
  goals: [
    { metric: 'followers', label: 'Follower goal', target: 100, enabled: true },
    { metric: 'subs', label: 'Sub goal', target: 10, enabled: true },
  ],
  alerts: {
    volume: 0.5,
    seconds: 6,
    follow: { enabled: true, text: '{user} just followed!' },
    sub: { enabled: true, text: '{user} subscribed!' },
    resub: { enabled: true, text: '{user} resubscribed for {amount} months!' },
    gift: { enabled: true, text: '{user} gifted {amount} subs!' },
    cheer: { enabled: true, text: '{user} cheered {amount} bits!', minimum: 1 },
    raid: { enabled: true, text: '{user} is raiding with {amount} viewers!', minimum: 1 },
    reward: { enabled: true, text: '{user} redeemed {reward}' },
  },
  scenes: {
    starting: { title: 'Starting soon', subtitle: 'Grab a drink, we go live shortly', minutes: 5 },
    brb: { title: 'Be right back', subtitle: 'Short break, stay around' },
    ending: { title: 'Thanks for watching', subtitle: 'See you next stream' },
    autoShoutoutRaids: true,
    liveScene: '', // blank means MARVIN's own live scene
    autoStarting: true,
    autoLive: true,
  },
  rewards: [],
  // Your own OBS sources to use instead of MARVIN's overlays. Blank means MARVIN's.
  ownOverlays: { Alerts: '', Chat: '', Goals: '', Poll: '', 'Latest events': '' },
};

const ITEM = {
  commands: { name: '', reply: '', level: 'everyone', cooldown: 10, enabled: true },
  timers: { text: '', minutes: 20, minLines: 5, enabled: true },
  goals: { metric: 'followers', label: '', target: 100, enabled: true },
  rewards: { id: '', title: '', cost: 100, action: 'alert', scene: '', seconds: 10, linked: false, refundable: true },
};
const ENUMS = {
  level: ['everyone', 'sub', 'vip', 'mod', 'broadcaster'],
  metric: ['followers', 'subs'],
  action: ['alert', 'scene'],
  chattiness: ['quiet', 'normal', 'chatty'],
  language: ['en', 'pt'],
  position: POSITIONS,
  size: Object.keys(SIZES),
};
const MIN = {
  target: 1, minutes: 1, cost: 1, seconds: 1, repeatCount: 2, floodCount: 3,
  severeTimeout: 1, spamTimeout: 1, strikesBeforeTimeout: 1, permitSeconds: 5, mentionLimit: 1,
};
const MAX = { volume: 1, opacity: 1, severeTimeout: 1209600, spamTimeout: 1209600, seconds: 600 };

/** Fit untrusted or old data to the shape of `shape`; anything invalid falls back to the default. */
export function coerce(shape, input, key = '') {
  if (Array.isArray(shape)) {
    if (!Array.isArray(input)) return structuredClone(shape);
    if (ITEM[key]) return input.slice(0, 200).map((x) => coerce(ITEM[key], x));
    return [...new Set(input.filter((x) => typeof x === 'string').map((x) => x.trim().slice(0, 200)).filter(Boolean))].slice(0, 2000);
  }
  if (shape && typeof shape === 'object') {
    const src = input && typeof input === 'object' ? input : {};
    return Object.fromEntries(Object.keys(shape).map((k) => [k, coerce(shape[k], src[k], k)]));
  }
  if (typeof shape === 'number') {
    if (input === null || input === '' || !Number.isFinite(Number(input))) return shape;
    return Math.min(MAX[key] ?? 1e9, Math.max(MIN[key] ?? 0, Number(input)));
  }
  if (typeof shape === 'boolean') return typeof input === 'boolean' ? input : shape;
  if (typeof input !== 'string') return shape;
  const s = input.trim().slice(0, 450);
  if (ENUMS[key] && !ENUMS[key].includes(s)) return shape;
  if (key === 'accent' && !/^#[0-9a-f]{6}$/i.test(s)) return shape;
  return s;
}

/** Tiny JSON file store. Writes to a temp file first so a crash can't corrupt settings. */
export class JsonFile {
  constructor(file, mode = 0o600) { this.file = file; this.mode = mode; }
  read(fallback) {
    let text;
    try { text = fs.readFileSync(this.file, 'utf8'); } catch { return fallback; }
    try { return JSON.parse(text); } catch {
      fs.copyFileSync(this.file, `${this.file}.broken`);
      console.warn(`[config] ${this.file} was unreadable; using defaults. The old file was kept as ${this.file}.broken`);
      return fallback;
    }
  }
  write(data) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: this.mode });
    fs.renameSync(tmp, this.file);
  }
  remove() { fs.rmSync(this.file, { force: true }); }
}

export class Config {
  constructor(dir) {
    this.store = new JsonFile(path.join(dir, 'config.json'));
    this.data = coerce(DEFAULTS, this.store.read({}));
  }
  set(section, value) {
    if (!Object.hasOwn(DEFAULTS, section)) throw new Error(`Unknown settings section: ${section}`);
    const next = coerce(DEFAULTS[section], value, section);
    if (section === 'commands') {
      for (const c of next) c.name = c.name.replace(/^!+/, '').toLowerCase().replace(/\s+/g, '');
      const names = next.map((c) => c.name);
      if (names.some((n) => !n)) throw new Error('Every command needs a name');
      if (new Set(names).size !== names.length) throw new Error('Two commands have the same name');
    }
    this.data[section] = next;
    this.store.write(this.data);
    return next;
  }
}
