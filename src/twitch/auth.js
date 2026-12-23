import { EventEmitter } from 'node:events';

export const SCOPES = [
  'user:read:chat', 'user:write:chat',
  'moderator:manage:chat_messages', 'moderator:manage:banned_users',
  'moderator:manage:shield_mode', 'moderator:manage:shoutouts',
  'moderator:read:followers', 'channel:read:subscriptions', 'bits:read',
  'channel:manage:polls', 'channel:manage:predictions', 'channel:manage:redemptions',
  'moderator:read:blocked_terms', // only for copying your blocked words; everything else works without it
];

/** Twitch device-code login: no client secret, no redirect URL. Emits 'login', 'logout', 'device'. */
export class TwitchAuth extends EventEmitter {
  constructor({ store, getClientId, base = process.env.TWITCH_AUTH_URL || 'https://id.twitch.tv/oauth2' }) {
    super();
    Object.assign(this, { store, getClientId, base });
    this.tokens = store.read(null);
    this.user = null;
    this.attempt = 0;
  }

  async post(path, params) {
    const res = await fetch(`${this.base}/${path}`, { method: 'POST', body: new URLSearchParams(params), signal: AbortSignal.timeout(15_000) });
    return { status: res.status, ok: res.ok, body: await res.json().catch(() => ({})) };
  }

  /** Reuse the saved login. Returns true if it's still good. */
  async resume() {
    if (!this.tokens) return false;
    return (await this.validate()) || ((await this.refresh()) && this.validate());
  }

  async validate() {
    const res = await fetch(`${this.base}/validate`, { headers: { Authorization: `OAuth ${this.tokens.access}` }, signal: AbortSignal.timeout(15_000) });
    if (res.status === 401) return false;
    if (!res.ok) throw new Error(`Twitch login check failed (${res.status})`);
    const b = await res.json();
    this.user = { id: b.user_id, login: b.login };
    this.missingScopes = SCOPES.filter((s) => !b.scopes?.includes(s));
    return true;
  }

  async startLogin() {
    const client_id = this.getClientId();
    if (!client_id) throw new Error('Add your Twitch client ID first');
    const attempt = ++this.attempt;
    const { ok, body } = await this.post('device', { client_id, scopes: SCOPES.join(' ') });
    if (!ok) throw new Error(`Twitch refused the login request: ${body.message ?? 'check the client ID'}`);
    this.poll(attempt, client_id, body).catch((e) => this.emit('device', { error: e.message }));
    return { code: body.user_code, url: body.verification_uri };
  }

  async poll(attempt, client_id, d) {
    const until = Date.now() + d.expires_in * 1000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, (d.interval ?? 5) * 1000));
      if (attempt !== this.attempt) return;
      let res;
      try {
        res = await this.post('token', {
          client_id, scopes: SCOPES.join(' '), device_code: d.device_code,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        });
      } catch { continue; } // network blip; keep polling
      if (res.ok) {
        this.save(res.body);
        await this.validate();
        this.emit('login', this.user);
        return;
      }
      if (res.status < 500 && !/pending|slow/i.test(res.body.message ?? '')) throw new Error(`Login failed: ${res.body.message ?? res.status}`);
    }
    throw new Error('The login code expired. Start again.');
  }

  save(b) {
    this.tokens = { access: b.access_token, refresh: b.refresh_token };
    this.store.write(this.tokens);
  }

  /** One refresh at a time: Twitch refresh tokens for this login type only work once. */
  refresh() {
    this.refreshing ??= this.doRefresh().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  async doRefresh() {
    if (!this.tokens) return false;
    const { ok, status, body } = await this.post('token', {
      client_id: this.getClientId(), grant_type: 'refresh_token', refresh_token: this.tokens.refresh,
    });
    if (ok) { this.save(body); return true; }
    if (status >= 500 || status === 429) throw new Error(`Twitch login service error (${status})`);
    this.logout('Your Twitch login expired. Connect again.');
    return false;
  }

  logout(reason = '') {
    this.attempt++;
    this.tokens = null;
    this.user = null;
    this.store.remove();
    this.emit('logout', reason);
  }
}
