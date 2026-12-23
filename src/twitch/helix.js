/** Thin Twitch API client. Everything acts as the logged-in streamer. */
export class Helix {
  constructor(auth, base = process.env.TWITCH_API_URL || 'https://api.twitch.tv/helix') {
    this.auth = auth;
    this.base = base;
  }
  get me() { return this.auth.user?.id; }

  async call(method, path, { query = {}, body } = {}, retried = false) {
    if (!this.auth.tokens) throw new Error('Not connected to Twitch');
    const used = this.auth.tokens.access;
    const res = await fetch(`${this.base}/${path}?${new URLSearchParams(query)}`, {
      method,
      headers: {
        Authorization: `Bearer ${used}`,
        'Client-Id': this.auth.getClientId(),
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 && !retried) {
      const fresh = this.auth.tokens?.access !== used || (await this.auth.refresh());
      if (fresh) return this.call(method, path, { query, body }, true);
    }
    const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.message || `Twitch error ${res.status}`), { status: res.status });
    return data;
  }

  get modQuery() { return { broadcaster_id: this.me, moderator_id: this.me }; }

  async say(message) {
    const r = await this.call('POST', 'chat/messages', { body: { broadcaster_id: this.me, sender_id: this.me, message: message.slice(0, 500) } });
    const sent = r.data?.[0];
    if (sent && !sent.is_sent) throw new Error(sent.drop_reason?.message ?? 'Twitch dropped the message');
  }
  deleteMessage(message_id) { return this.call('DELETE', 'moderation/chat', { query: { ...this.modQuery, message_id } }); }
  timeout(user_id, duration, reason) { return this.call('POST', 'moderation/bans', { query: this.modQuery, body: { data: { user_id, duration, reason: reason?.slice(0, 500) } } }); }
  ban(user_id, reason) { return this.call('POST', 'moderation/bans', { query: this.modQuery, body: { data: { user_id, reason: reason?.slice(0, 500) } } }); }
  unban(user_id) { return this.call('DELETE', 'moderation/bans', { query: { ...this.modQuery, user_id } }); }
  setShield(is_active) { return this.call('PUT', 'moderation/shield_mode', { query: this.modQuery, body: { is_active } }); }
  async getShield() { return (await this.call('GET', 'moderation/shield_mode', { query: this.modQuery })).data?.[0]?.is_active ?? false; }
  async findUser(login) { return (await this.call('GET', 'users', { query: { login } })).data?.[0]; }
  async channelOf(broadcaster_id) { return (await this.call('GET', 'channels', { query: { broadcaster_id } })).data?.[0]; }
  shoutout(id) { return this.call('POST', 'chat/shoutouts', { query: { from_broadcaster_id: this.me, to_broadcaster_id: id, moderator_id: this.me } }); }
  async stream() { return (await this.call('GET', 'streams', { query: { user_id: this.me } })).data?.[0] ?? null; }
  async followerCount() { return (await this.call('GET', 'channels/followers', { query: { broadcaster_id: this.me, first: 1 } })).total; }
  async subCount() { return (await this.call('GET', 'subscriptions', { query: { broadcaster_id: this.me, first: 1 } })).total; }

  /** Every page of a list, up to 2000 entries. */
  async all(path, query) {
    const out = []; let after;
    do {
      const r = await this.call('GET', path, { query: { ...query, first: 100, ...(after && { after }) } });
      out.push(...r.data ?? []);
      after = r.data?.length ? r.pagination?.cursor : undefined;
    } while (after && out.length < 2000);
    return out;
  }
  blockedTerms() { return this.all('moderation/blocked_terms', this.modQuery); }
  /** Rewards on the channel. `mine` marks the ones this app made, which are the only ones it may refund. */
  async rewards() {
    const get = async (only) => (await this.call('GET', 'channel_points/custom_rewards', { query: { broadcaster_id: this.me, only_manageable_rewards: only } })).data ?? [];
    const [all, own] = await Promise.all([get(false), get(true)]);
    const ids = new Set(own.map((r) => r.id));
    return all.map((r) => ({ id: r.id, title: r.title, cost: r.cost, refundable: ids.has(r.id) && !r.should_redemptions_skip_queue }));
  }

  async startPoll(title, choices, duration) {
    return (await this.call('POST', 'polls', { body: { broadcaster_id: this.me, title, choices: choices.map((t) => ({ title: t })), duration } })).data[0];
  }
  endPoll(id) { return this.call('PATCH', 'polls', { body: { broadcaster_id: this.me, id, status: 'TERMINATED' } }); }
  async startPrediction(title, outcomes, prediction_window) {
    return (await this.call('POST', 'predictions', { body: { broadcaster_id: this.me, title, outcomes: outcomes.map((t) => ({ title: t })), prediction_window } })).data[0];
  }
  endPrediction(id, status, winning_outcome_id) {
    return this.call('PATCH', 'predictions', { body: { broadcaster_id: this.me, id, status, ...(winning_outcome_id && { winning_outcome_id }) } });
  }
  async createReward(title, cost) {
    return (await this.call('POST', 'channel_points/custom_rewards', { query: { broadcaster_id: this.me }, body: { title, cost } })).data[0];
  }
  deleteReward(id) { return this.call('DELETE', 'channel_points/custom_rewards', { query: { broadcaster_id: this.me, id } }); }
  finishRedemption(id, reward_id, status) {
    return this.call('PATCH', 'channel_points/custom_rewards/redemptions', { query: { broadcaster_id: this.me, id, reward_id }, body: { status } });
  }
}
