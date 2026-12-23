// Remembers who chats and what happened in each stream. Kept in one file on this PC.
import { randomUUID } from 'node:crypto';
import { JsonFile } from './config.js';

export const REGULAR_AFTER = 3; // streams
const SAME_STREAM = 60_000; // Twitch's two sources round the start time differently
const DROPPED = 600_000; // back within 10 minutes: the same stream
const FORGET_AFTER = 365 * 86_400_000;
const BOTS = new Set(['nightbot', 'streamelements', 'streamlabs', 'moobot', 'fossabot', 'sery_bot', 'wizebot', 'soundalerts', 'streamcord', 'kofistreambot', 'pokemoncommunitygame']);
const FORGOTTEN = '(forgotten)';
/** Calendar days between two moments, so last night is "yesterday". */
const daysBetween = (a, b) => Math.max(0, Math.round((new Date(b).setHours(0, 0, 0, 0) - new Date(a).setHours(0, 0, 0, 0)) / 86_400_000));
const cap = (list, item, max = 100) => { list.push(item); if (list.length > max) list.shift(); };

export class History {
  constructor(file) {
    this.store = new JsonFile(file);
    const d = this.store.read({});
    this.viewers = new Map(Object.entries(d.viewers ?? {}));
    this.streams = Array.isArray(d.streams) ? d.streams : [];
    this.current = d.current ?? null;
  }

  save() {
    clearTimeout(this.timer);
    this.timer = null;
    this.store.write({ viewers: Object.fromEntries(this.viewers), streams: this.streams, current: this.current });
  }
  touch(now) {
    if (this.current) this.current.lastAt = Math.max(this.current.lastAt, now);
    this.timer ??= setTimeout(() => this.save(), 15_000).unref();
  }

  begin(startedAt, now = Date.now()) {
    if (this.current?.starts.some((s) => Math.abs(s - startedAt) < SAME_STREAM)) return;
    if (this.current) this.end(this.current.lastAt); // the end was missed
    const last = this.streams[0];
    if (last && startedAt - last.endedAt < DROPPED && startedAt > last.startedAt) {
      this.current = this.streams.shift();
      this.current.starts.push(startedAt);
      delete this.current.endedAt;
    } else {
      this.current = {
        id: startedAt, startedAt, starts: [startedAt], lastAt: startedAt, messages: 0, people: {},
        follows: [], subs: [], resubs: [], gifts: 0, bits: 0, raids: [],
        viewers: { peak: 0, sum: 0, samples: 0 }, moderation: { delete: 0, timeout: 0, ban: 0, review: 0 }, actions: [],
      };
    }
    this.touch(now);
    this.save();
  }

  end(at = Date.now()) {
    if (!this.current) return;
    this.current.endedAt = Math.max(at, this.current.startedAt);
    this.streams.unshift(this.current);
    this.streams.length = Math.min(this.streams.length, 200);
    this.current = null;
    for (const [id, v] of this.viewers) if (at - v.last > FORGET_AFTER) this.viewers.delete(id);
    this.save();
  }

  /** Twitch says you're not live, but a stream was still open: it ended while MARVIN was off. */
  closeStale() { if (this.current) this.end(this.current.lastAt); }

  /** Count a chat message. Returns { status: 'new'|'returning'|'regular', streams, days } or null when not counting. */
  seen(msg, now = Date.now()) {
    const c = this.current;
    if (!c || msg.roles?.broadcaster || BOTS.has(msg.login?.toLowerCase())) return null;
    const v = this.viewers.get(msg.userId) ?? { first: now, last: now, streams: 0, messages: 0 };
    this.viewers.set(msg.userId, v);
    c.messages++;
    v.messages++;
    v.name = msg.name;
    let p = Object.hasOwn(c.people, msg.userId) ? c.people[msg.userId] : null;
    if (!p) {
      v.streams++;
      p = {
        name: msg.name, at: now, messages: 0, streams: v.streams, days: v.streams > 1 ? daysBetween(v.last, now) : 0,
        status: v.streams === 1 ? 'new' : v.streams >= REGULAR_AFTER ? 'regular' : 'returning',
      };
      c.people[msg.userId] = p;
    }
    p.messages++;
    v.last = now;
    this.touch(now);
    return { status: p.status, streams: p.streams, days: p.days, first: p.messages === 1 };
  }

  record(kind, value, now = Date.now()) {
    const c = this.current;
    if (!c) return;
    if (kind === 'bits' || kind === 'gifts') c[kind] += Number(value) || 0;
    else cap(c[kind], value);
    this.touch(now);
  }
  audience(count, now = Date.now()) {
    if (!this.current || !Number.isFinite(count)) return;
    const v = this.current.viewers;
    v.peak = Math.max(v.peak, count); v.sum += count; v.samples++;
    this.touch(now);
  }
  moderated(e, now = Date.now()) {
    const c = this.current;
    if (!c || !Object.hasOwn(c.moderation, e.kind)) return;
    c.moderation[e.kind]++;
    if (e.kind !== 'review') cap(c.actions, { at: now, kind: e.kind, userId: e.userId, user: e.user, text: e.text, reason: e.reason });
    this.touch(now);
  }

  /** Remove a viewer by id or name. Totals stay right; who they were is gone. Returns false when unknown. */
  forget(who) {
    const want = String(who).trim().replace(/^@/, '').toLowerCase();
    const all = [this.current, ...this.streams].filter(Boolean);
    const ids = new Set(); const names = new Set([want]);
    const note = (id, name) => { if (id === who || name?.toLowerCase() === want) { ids.add(id); if (name) names.add(name.toLowerCase()); } };
    for (const [id, v] of this.viewers) note(id, v.name);
    for (const s of all) { for (const [id, p] of Object.entries(s.people)) note(id, p.name); for (const a of s.actions) note(a.userId, a.user); }
    let found = ids.size > 0;
    for (const id of ids) this.viewers.delete(id);
    const hide = (n) => { if (!names.has(n.replace(/ \(\d+\)$/, '').toLowerCase())) return n; found = true; return FORGOTTEN; };
    for (const s of all) {
      s.people = Object.fromEntries(Object.entries(s.people).map(([id, p]) => (ids.has(id) ? [`gone-${randomUUID()}`, { ...p, name: FORGOTTEN }] : [id, p])));
      for (const k of ['follows', 'subs', 'resubs', 'raids']) s[k] = s[k].map(hide);
      for (const a of s.actions) if (ids.has(a.userId)) Object.assign(a, { user: FORGOTTEN, text: '', userId: '' });
    }
    this.save();
    return found;
  }

  summary(s, now = Date.now()) {
    if (!s) return null;
    const people = Object.entries(s.people).map(([id, p]) => ({ id, ...p }));
    const count = (st) => people.filter((p) => p.status === st).length;
    return {
      id: s.id, startedAt: s.startedAt, endedAt: s.endedAt ?? null, minutes: Math.floor(((s.endedAt ?? now) - s.startedAt) / 60_000),
      messages: s.messages, chatters: people.length, newcomers: count('new'), returning: count('returning'), regulars: count('regular'),
      peak: s.viewers.peak, average: s.viewers.samples ? Math.round(s.viewers.sum / s.viewers.samples) : 0,
      follows: s.follows, subs: s.subs, resubs: s.resubs, gifts: s.gifts, bits: s.bits, raids: s.raids, moderation: s.moderation,
      top: people.filter((p) => p.name !== FORGOTTEN).sort((a, b) => b.messages - a.messages).slice(0, 10),
    };
  }

  /** Newest arrivals first. */
  here() { return this.current ? Object.entries(this.current.people).filter(([, p]) => p.name !== FORGOTTEN).sort(([, a], [, b]) => (b.at ?? 0) - (a.at ?? 0)).map(([id, { name, status, streams, days }]) => ({ id, name, status, streams, days })).slice(0, 60) : []; }

  report() {
    return {
      streams: this.streams.slice(0, 50).map((s) => ({ ...this.summary(s), actions: s.actions })),
      regulars: [...this.viewers].filter(([, v]) => v.streams >= REGULAR_AFTER).map(([id, v]) => ({ id, ...v, days: daysBetween(v.last, Date.now()) })).sort((a, b) => b.streams - a.streams || b.messages - a.messages).slice(0, 100),
      known: this.viewers.size,
    };
  }
}
