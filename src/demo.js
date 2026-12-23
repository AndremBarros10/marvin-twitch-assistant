// Demo mode: a pretend Twitch channel, so you can look at everything without connecting an account.
let n = 0;
const id = () => `demo-${++n}`;

export function demoHelix(app) {
  const ok = async () => ({});
  let poll; let prediction;
  const started = new Date(Date.now() - 47 * 60_000).toISOString();
  return {
    me: '1',
    say: async (text) => { setTimeout(() => app.handleEvent('channel.chat.message', chat('You', text, ['broadcaster'], '#ff6a3d')), 60); },
    deleteMessage: async (message_id) => app.handleEvent('channel.chat.message_delete', { message_id }),
    timeout: async (target_user_id) => app.handleEvent('channel.chat.clear_user_messages', { target_user_id }),
    ban: async (target_user_id) => app.handleEvent('channel.chat.clear_user_messages', { target_user_id }),
    unban: ok, setShield: ok, getShield: async () => false, shoutout: ok, deleteReward: ok, finishRedemption: ok,
    findUser: async (login) => ({ id: '9', login, display_name: login }),
    channelOf: async () => ({ game_name: 'Hades II' }),
    stream: async () => ({ started_at: started, viewer_count: 9 + Math.floor(Math.random() * 6) }),
    followerCount: async () => 83, subCount: async () => 6,
    blockedTerms: async () => [{ text: 'spoiler*' }, { text: 'boss name' }, { text: 'secret ending' }, { text: 'for an hour', expires_at: started }],
    rewards: async () => [{ id: 'tw1', title: 'Hydrate', cost: 200, refundable: false }, { id: 'tw2', title: 'Pick my next weapon', cost: 1500, refundable: false }],
    createReward: async (title) => ({ id: id(), title }),
    startPoll: async (title, choices, duration) => {
      poll = { id: id(), title, ends_at: new Date(Date.now() + duration * 1000).toISOString(), choices: choices.map((t) => ({ id: id(), title: t, votes: 0 })) };
      const p = poll;
      const t = setInterval(() => {
        if (poll !== p) return clearInterval(t);
        p.choices[Math.floor(Math.random() * p.choices.length)].votes += 1 + Math.floor(Math.random() * 3);
        if (Date.now() > Date.parse(p.ends_at)) { poll = null; return app.handleEvent('channel.poll.end', p); }
        return app.handleEvent('channel.poll.progress', p);
      }, 1500);
      return p;
    },
    endPoll: async () => { const p = poll; poll = null; await app.handleEvent('channel.poll.end', p); },
    startPrediction: async (title, outcomes) => {
      prediction = { id: id(), title, outcomes: outcomes.map((t, i) => ({ id: id(), title: t, channel_points: 1200 * (i + 1), users: 3 + i })) };
      return prediction;
    },
    endPrediction: async (_, __, winning_outcome_id) => app.handleEvent('channel.prediction.end', { ...prediction, winning_outcome_id }),
  };
}

export const chat = (name, text, badges = [], color = '') => ({
  message_id: id(), chatter_user_id: `u-${name}`, chatter_user_login: name.toLowerCase(), chatter_user_name: name, color,
  badges: badges.map((set_id) => ({ set_id })), message: { text, fragments: [{ type: 'text', text }] },
});

const LINES = [
  ['pixelmoth', 'that dodge was unreal', ['subscriber'], '#e0a030'], ['Juno_K', 'what build is this?', [], '#4fb3a9'],
  ['tacowizard', '!uptime', [], '#c86bd6'], ['ModMara', 'welcome in everyone', ['moderator'], '#6fcf6f'],
  ['best_growth_4u', 'Best viewers and followers on streamgrow dot com', [], ''], ['Juno_K', 'oh nice, the bow one', [], '#4fb3a9'],
  ['randomguy77', 'check my clips at coolclips.xyz', [], '#7da7ff'], ['pixelmoth', '!lurk', ['subscriber'], '#e0a030'],
  ['quietfox', 'first time here, loving it', [], '#ff8fa3'], ['saltshaker', 'uninstall and kys', [], ''],
  ['tacowizard', 'one more run, one more run', [], '#c86bd6'],
];
const EVENTS = [
  ['channel.follow', { user_name: 'quietfox' }],
  ['channel.cheer', { user_name: 'tacowizard', bits: 250, message: 'for the no-hit attempt' }],
  ['channel.subscription.message', { user_name: 'pixelmoth', cumulative_months: 9, message: { text: 'Nine months, still losing to the second boss with you' } }],
  ['channel.raid', { from_broadcaster_user_name: 'NorthernLight', from_broadcaster_user_login: 'northernlight', viewers: 38 }],
];

export function runDemo(app) {
  if (!app.history.streams.length) seed(app.history);
  let i = 0;
  const step = () => {
    app.handleEvent('channel.chat.message', chat(...LINES[i % LINES.length]));
    if (i % 5 === 2) app.handleEvent(...EVENTS[Math.floor(i / 5) % EVENTS.length]);
    i++;
  };
  step();
  return setInterval(step, 2500);
}

/** Three made-up earlier streams, so regulars and summaries have something to show. */
function seed(h) {
  const live = h.current;
  h.current = null;
  const DAY = 86_400_000;
  [[9, ['pixelmoth', 'Juno_K']], [5, ['pixelmoth', 'Juno_K', 'tacowizard']], [2, ['pixelmoth', 'Juno_K', 'ModMara']]].forEach(([ago, names], i) => {
    const at = Date.now() - ago * DAY;
    h.begin(at, at);
    names.forEach((name, n) => { for (let k = 0; k < 14 - n * 4; k++) h.seen({ userId: `u-${name}`, login: name.toLowerCase(), name, roles: {} }, at + k * 60_000); });
    h.audience(6 + i * 2, at + 60_000);
    h.record('follows', ['ember_fox', 'nightowl', 'lumi'][i], at + 60_000);
    h.end(at + (95 + i * 20) * 60_000);
  });
  h.current = live;
}
