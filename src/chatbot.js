const RANK = { everyone: 0, sub: 1, vip: 2, mod: 3, broadcaster: 4 };

export const rankOf = (roles) => (roles.broadcaster ? 4 : roles.mod ? 3 : roles.vip ? 2 : roles.sub ? 1 : 0);

export function formatUptime(startedAt, now = Date.now()) {
  if (!startedAt) return 'offline';
  const min = Math.max(0, Math.floor((now - startedAt) / 60_000));
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${min % 60}m`;
}

/** Chat commands and timed messages. `app` provides say(), config, counts, startedAt and the Twitch client. */
export class ChatBot {
  constructor(app) {
    this.app = app;
    this.lastUsed = new Map();
    this.lines = 0;
    this.timerState = new Map();
  }

  async onMessage(msg, now = Date.now()) {
    this.lines++;
    if (!msg.text.startsWith('!')) return;
    const [head, ...rest] = msg.text.slice(1).trim().split(/\s+/);
    const name = head.toLowerCase();
    const rank = rankOf(msg.roles);
    if (await this.builtin(name, rest, msg, rank, now)) return;

    const cmd = this.app.config.data.commands.find((c) => c.name === name && c.enabled);
    if (!cmd || rank < RANK[cmd.level] || !this.ready(name, cmd.cooldown, rank, now)) return;
    let { reply } = cmd;
    if (reply.includes('{count}')) reply = reply.replaceAll('{count}', String(this.app.bumpCount(name)));
    const vars = { user: msg.name, args: rest.join(' '), uptime: formatUptime(this.app.startedAt, now) };
    // One pass, so text a viewer types can't bring in more placeholders.
    await this.app.say(reply.replace(/\{(user|args|uptime)\}/g, (_, k) => vars[k]).replace(/^[/.]+/, ''));
  }

  ready(name, cooldown, rank, now) {
    if (rank < RANK.mod && now - (this.lastUsed.get(name) ?? -Infinity) < cooldown * 1000) return false;
    this.lastUsed.set(name, now);
    return true;
  }

  async builtin(name, args, msg, rank, now) {
    const { app } = this;
    const target = args[0]?.replace(/^@/, '').toLowerCase();
    if (name === 'commands') {
      if (this.ready(name, 15, rank, now)) {
        const list = app.config.data.commands.filter((c) => c.enabled && RANK[c.level] <= rank).map((c) => `!${c.name}`);
        await app.say(`Commands: ${['!uptime', ...list].join(' ')}`);
      }
    } else if (name === 'uptime') {
      if (this.ready(name, 15, rank, now)) {
        const uptime = formatUptime(app.startedAt, now);
        await (app.startedAt ? app.persona.speak('uptime', { uptime }, `Live for ${uptime}`) : app.persona.speak('offline', {}, 'The stream is offline'));
      }
    } else if (rank >= RANK.mod && name === 'permit' && target) {
      app.moderator.permit(target, now);
      await app.say(`@${target} can post one link in the next ${app.config.data.moderation.permitSeconds} seconds`);
    } else if (rank >= RANK.mod && name === 'so' && target) {
      await app.shoutout(target);
    } else if (rank >= RANK.mod && name === 'cmd') {
      await this.editCommand(args);
    } else return false;
    return true;
  }

  async editCommand([op, rawName, ...text]) {
    const { app } = this;
    const name = rawName?.replace(/^!+/, '').toLowerCase();
    const list = app.config.data.commands;
    const existing = list.find((c) => c.name === name);
    if (op === 'set' && name && text.length) {
      const reply = text.join(' ');
      const next = existing
        ? list.map((c) => (c === existing ? { ...c, reply, enabled: true } : c))
        : [...list, { name, reply, level: 'everyone', cooldown: 10, enabled: true }];
      app.setConfig('commands', next);
      await app.persona.speak('saved', { name }, `Saved !${name}`);
    } else if (op === 'del' && existing) {
      app.setConfig('commands', list.filter((c) => c !== existing));
      await app.say(`Removed !${name}`);
    } else {
      await app.say('Use !cmd set <name> <reply> or !cmd del <name>');
    }
  }

  /** Called every few seconds. Posts at most one timed message per call, and only while live and chat is active. */
  async tick(now = Date.now()) {
    if (!this.app.startedAt) { this.timerState.clear(); return; }
    let due = null;
    for (const t of this.app.config.data.timers) {
      if (!t.enabled || !t.text) continue;
      const s = this.timerState.get(t.text) ?? { at: now, lines: this.lines };
      this.timerState.set(t.text, s);
      if (!due && now - s.at >= t.minutes * 60_000 && this.lines - s.lines >= t.minLines) due = { t, s };
    }
    if (!due) return;
    due.s.at = now;
    due.s.lines = this.lines;
    await this.app.say(due.t.text);
  }
}
