import { EventEmitter } from 'node:events';
import WebSocket from 'ws';

const subscriptions = (id) => {
  const b = { broadcaster_user_id: id };
  return [
    ['channel.chat.message', '1', { ...b, user_id: id }],
    ['channel.chat.message_delete', '1', { ...b, user_id: id }],
    ['channel.chat.clear_user_messages', '1', { ...b, user_id: id }],
    ['channel.chat.clear', '1', { ...b, user_id: id }],
    ['stream.online', '1', b], ['stream.offline', '1', b],
    ['channel.follow', '2', { ...b, moderator_user_id: id }],
    ['channel.raid', '1', { to_broadcaster_user_id: id }],
    ['channel.subscribe', '1', b], ['channel.subscription.message', '1', b], ['channel.subscription.gift', '1', b],
    ['channel.cheer', '1', b],
    ['channel.channel_points_custom_reward_redemption.add', '1', b],
    ['channel.poll.begin', '1', b], ['channel.poll.progress', '1', b], ['channel.poll.end', '1', b],
    ['channel.prediction.begin', '1', b], ['channel.prediction.progress', '1', b], ['channel.prediction.lock', '1', b], ['channel.prediction.end', '1', b],
  ];
};

/** Live event feed. Emits 'event' (type, event), 'status' (state, detail). Reconnects by itself. */
export class EventSub extends EventEmitter {
  constructor(helix, url = process.env.TWITCH_EVENTSUB_URL || 'wss://eventsub.wss.twitch.tv/ws') {
    super();
    Object.assign(this, { helix, url });
    this.seen = new Set();
    this.failures = 0;
    this.running = false;
  }

  start() {
    this.stop();
    this.running = true;
    this.failures = 0;
    this.open(this.url, false);
  }

  stop() {
    this.running = false;
    clearTimeout(this.retry);
    clearTimeout(this.watchdog);
    const ws = this.ws;
    this.ws = null;
    ws?.terminate();
  }

  open(url, handover) {
    const old = this.ws;
    const ws = new WebSocket(url, { handshakeTimeout: 10_000 });
    if (!handover) { this.ws = ws; this.emit('status', 'connecting'); }
    ws.on('error', () => {}); // 'close' always follows
    ws.on('close', (code) => {
      if (handover && this.ws !== ws && this.running) { old?.terminate(); return; }
      if (this.ws === ws && this.running) this.reconnect(ws.why ?? `connection closed (${code})`);
    });
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (m.metadata?.message_type === 'session_welcome') {
        if (!this.running) return ws.terminate();
        this.ws = ws;
        this.keepalive = (m.payload.session.keepalive_timeout_seconds ?? 10) * 1000 + 5000;
        // On a Twitch-requested handover the subscriptions move across by themselves.
        if (handover) old?.close();
        else this.subscribe(m.payload.session.id, ws);
      }
      if (ws === this.ws || handover) this.kick(ws);
      this.handle(m);
    });
  }

  kick(ws) {
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => { if (this.ws === ws) ws.terminate(); }, this.keepalive ?? 15_000);
  }

  reconnect(detail) {
    clearTimeout(this.watchdog);
    clearTimeout(this.retry);
    this.ws = null;
    this.emit('status', 'reconnecting', detail);
    const wait = Math.min(60_000, 1000 * 2 ** this.failures++);
    this.retry = setTimeout(() => this.open(this.url, false), wait);
  }

  handle(m) {
    const { message_type: type, message_id: id, subscription_type } = m.metadata ?? {};
    if (type === 'session_reconnect') return this.open(m.payload.session.reconnect_url, true);
    if (type === 'revocation') return this.emit('status', 'warning', `Twitch stopped sending ${m.payload.subscription.type}: ${m.payload.subscription.status}`);
    if (type !== 'notification' || this.seen.has(id)) return; // Twitch may deliver twice
    this.seen.add(id);
    if (this.seen.size > 2000) this.seen.delete(this.seen.values().next().value);
    this.emit('event', subscription_type, m.payload.event);
  }

  async subscribe(session_id, ws) {
    const results = await Promise.allSettled(subscriptions(this.helix.me).map(([type, version, condition]) =>
      this.helix.call('POST', 'eventsub/subscriptions', { body: { type, version, condition, transport: { method: 'websocket', session_id } } })
        .catch((e) => { throw Object.assign(e, { type }); })));
    if (this.ws !== ws) return;
    const failed = results.filter((r) => r.status === 'rejected').map((r) => r.reason);
    // Without the chat feed moderation is blind, so never report that as connected.
    if (failed.some((e) => e.type === 'channel.chat.message')) {
      ws.why = `Chat feed failed: ${failed.find((e) => e.type === 'channel.chat.message').message}`;
      ws.terminate();
      return;
    }
    this.failures = 0;
    this.emit('status', 'connected', failed.length ? `Unavailable on this channel: ${failed.map((e) => e.type).join(', ')}` : '');
  }
}
