// Opens the real pages in Chromium. Skipped when Playwright isn't installed, since streamers don't need it:
//   npm install --no-save playwright && npx playwright install chromium
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { App } from '../src/app.js';
import { createServer } from '../src/server.js';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* skipped below */ }
const PORT = 4813;
const URL_ = `http://localhost:${PORT}`;

test('pages in a real browser', { skip: !chromium && 'Playwright is not installed' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-'));
  const app = new App({ dir });
  app.attach({ helix: {} });
  app.twitch = { status: 'connected', detail: '', user: 'streamer' };
  const server = createServer(app, PORT);
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const browser = await chromium.launch();
  const context = await browser.newContext();
  await context.route((u) => u.hostname !== 'localhost', (r) => r.abort()); // no outside requests
  t.after(async () => { await browser.close(); server.stop(); fs.rmSync(dir, { recursive: true }); });
  const open = async (p) => { const page = await context.newPage(); await page.goto(URL_ + p); await page.waitForTimeout(150); return page; };

  await t.test('alerts show one at a time, in order', async () => {
    app.setConfig('alerts', { ...app.config.data.alerts, seconds: 1, volume: 0 });
    const page = await open('/overlay/alerts');
    await page.evaluate(() => {
      window.seen = []; window.most = 0;
      new MutationObserver(() => {
        const all = [...document.querySelectorAll('.alert')];
        window.most = Math.max(window.most, all.length);
        for (const a of all) if (!a.dataset.seen) { a.dataset.seen = 1; window.seen.push([a.querySelector('.line').textContent, performance.now()]); }
      }).observe(document.getElementById('root'), { childList: true });
    });
    for (const user of ['A', 'B', 'C']) app.alert('follow', { user });
    await page.waitForFunction(() => window.seen.length === 3 && !document.querySelector('.alert'), null, { timeout: 10_000 });
    const { seen, most } = await page.evaluate(() => ({ seen: window.seen, most: window.most }));
    assert.equal(most, 1);
    assert.deepEqual(seen.map((s) => s[0]), ['A just followed!', 'B just followed!', 'C just followed!']);
    assert.ok(seen[1][1] - seen[0][1] >= 1000 && seen[2][1] - seen[1][1] >= 1000, 'each keeps its full time');
    await page.close();
  });

  await t.test('code typed by viewers is shown as text and never runs', async () => {
    const bad = '<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>';
    app.setConfig('alerts', { ...app.config.data.alerts, seconds: 30 });
    app.setConfig('goals', [{ metric: 'followers', label: bad, target: 10, enabled: true }]);
    app.totals.followers = 5;
    const pages = Object.fromEntries(await Promise.all(['/', '/overlay/chat', '/overlay/alerts', '/overlay/goals', '/overlay/poll', '/overlay/events', '/overlay/marvin', '/overlay/scene?type=brb'].map(async (p) => [p, await open(p)])));
    const chat = (text, id, fragments) => app.handleEvent('channel.chat.message', { message_id: id, chatter_user_id: id, chatter_user_login: 'x', chatter_user_name: bad, color: 'red;background:url(x)', badges: [], message: { text, fragments } });
    await chat(bad, 'm1', [{ type: 'text', text: bad }]);
    await chat('Kappa', 'm2', [{ type: 'emote', text: bad, emote: { id: '25" onerror="window.hacked=1' } }]);
    await chat(`kys ${bad}`, 'm3', [{ type: 'text', text: `kys ${bad}` }]); // goes to the review list
    app.alert('cheer', { user: bad, amount: 5, message: bad });
    await new Promise((r) => setTimeout(r, 400));
    app.persona.show('sub', bad);
    app.latest.follow = bad;
    app.setConfig('scenes', { ...app.config.data.scenes, brb: { title: bad, subtitle: bad } });
    app.setPoll({ id: 'p', title: bad, endsAt: Date.now() + 60_000, done: false, choices: [{ id: 'c', title: bad, votes: 1 }] });
    await new Promise((r) => setTimeout(r, 700));
    for (const [name, page] of Object.entries(pages)) {
      const r = await page.evaluate(() => ({ hacked: window.hacked, text: document.body.textContent, injected: document.querySelectorAll('main script, main [onerror]').length }));
      assert.equal(r.hacked, undefined, `${name} ran viewer code`);
      assert.equal(r.injected, 0, `${name} contains injected elements`);
      assert.ok(r.text.includes(bad), `${name} should show the text as typed`);
    }
    assert.equal(await pages['/overlay/chat'].locator('p').count(), 2, 'the reviewed message stays off the overlay');
    assert.match(await pages['/overlay/chat'].locator('img.emote').getAttribute('src'), /^https:\/\/static-cdn\.jtvnw\.net\/emoticons\/v2\/25%22/);
  });

  await t.test('overlays keep everything inside their boxes', async () => {
    const LONG = 'WWWaximilianVonLongname25';
    app.setConfig('goals', [1, 2, 3, 4].map((n) => ({ metric: 'followers', label: `Goal ${n}`, target: 100, enabled: true })));
    app.setConfig('scenes', { ...app.config.data.scenes, brb: { title: 'Be right back', subtitle: 'Soon' }, ending: { title: 'Bye', subtitle: 'See you' } });
    app.latest = { follow: LONG, sub: LONG, cheer: `${LONG} (100)`, raid: 'NorthernLight (38)' };
    app.setPoll({ id: 'full', title: 'A question that is quite long and needs two lines?', endsAt: Date.now() + 60_000, done: false, choices: Array.from({ length: 10 }, (_, i) => ({ id: `${i}`, title: `Choice ${i}`, votes: i })) });
    const at = async (p, width, height) => { const page = await open(p); await page.setViewportSize({ width, height }); await page.reload(); await page.waitForTimeout(400); return page; };
    const alerts = await at('/overlay/alerts', 900, 320);
    app.alert('resub', { user: LONG, amount: 27, message: 'word '.repeat(40) });
    await alerts.waitForTimeout(1200);
    const box = await alerts.locator('.words').boundingBox();
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 900 && box.y + box.height <= 320, JSON.stringify(box));
    assert.ok(await alerts.evaluate(() => { const n = document.querySelector('.first'); return n.scrollWidth <= n.parentNode.clientWidth; }), 'a long name fits on its line');
    const poll = await at('/overlay/poll', 440, 380);
    const last = await poll.locator('.choice').last().boundingBox();
    assert.ok(last.y + last.height <= 380, 'the tenth outcome is on screen');
    const events = await at('/overlay/events', 900, 60);
    assert.equal(await events.locator('.page.on').count(), 1);
    assert.ok(await events.locator('.page').count() > 1, 'names that do not fit together take turns');
    assert.ok(await events.evaluate(() => [...document.querySelectorAll('.strip')].every((n) => n.scrollWidth <= n.clientWidth)), 'no name is cut off');
    assert.equal(await (await at('/overlay/goals', 440, 200)).locator('.page').count(), 2, 'a fourth goal waits its turn');
    // The size this overlay had in earlier versions, which stays until the layout is applied again.
    const marvin = await at('/overlay/marvin', 480, 150);
    app.persona.show('gift', `${LONG} gifted 50 subs. That is longer than most of my software updates, and I need a moment.`);
    await marvin.waitForTimeout(600);
    assert.ok(await marvin.evaluate(() => { const n = document.querySelector('.bubble'); const r = n.getBoundingClientRect(); return n.scrollHeight <= n.clientHeight + 1 && r.right <= 480 && r.bottom <= 150; }), 'the whole line fits');
    for (const type of ['brb', 'ending']) assert.doesNotMatch(await (await at(`/overlay/scene?type=${type}`, 1920, 1080)).textContent('#root'), /false|null|undefined/);
  });

  await t.test('decisions: rows stay put, a ban needs two presses, and it can be undone', async () => {
    const calls = [];
    app.helix = { deleteMessage: async () => {}, ban: async (id) => calls.push(`ban ${id}`), unban: async (id) => calls.push(`unban ${id}`), timeout: async () => {} };
    app.review = [];
    const page = await open('/');
    const say = (id) => app.handleEvent('channel.chat.message', { message_id: id, chatter_user_id: id, chatter_user_login: id, chatter_user_name: id, badges: [], message: { text: 'kys', fragments: [] } });
    await say('first');
    const ban = page.locator('.case', { hasText: 'first' }).locator('.btns button').last();
    const before = await ban.boundingBox();
    await say('second');
    await page.locator('.case').nth(1).waitFor();
    assert.deepEqual(await ban.boundingBox(), before, 'a new message does not move the buttons');
    assert.match(await page.textContent('#headline'), /2 messages need your decision/);
    await ban.dblclick();
    assert.deepEqual(calls, [], 'a double-click is not a decision');
    assert.equal(await ban.textContent(), 'Confirm ban');
    await page.waitForTimeout(450);
    await ban.click();
    await page.locator('#toast-undo').click();
    await page.waitForTimeout(200);
    assert.deepEqual(calls, ['ban first', 'unban first']);
    assert.equal(await page.locator('.case').count(), 1);
    await page.close();
  });

  await t.test('paying out a prediction needs two presses, and new votes do not reset it', async () => {
    const paid = [];
    app.helix = { endPrediction: async (...a) => paid.push(a) };
    const set = (points) => app.setPrediction({ id: 'q', title: 'Win?', locked: false, done: false, winner: null, outcomes: [{ id: 'a', title: 'Yes', points }, { id: 'b', title: 'No', points: 5 }] });
    set(1);
    const page = await open('/');
    await page.waitForTimeout(400);
    const row = page.locator('.tallied[data-id=a]');
    await row.locator('button').click();
    set(20);
    await page.waitForTimeout(450);
    assert.match(await row.textContent(), /20 points/);
    assert.deepEqual(paid, []);
    await row.locator('button').click();
    await page.waitForTimeout(150);
    assert.deepEqual(paid, [['q', 'RESOLVED', 'a']]);
    app.prediction = null;
    await page.close();
  });

  await t.test('settings: saving changes nothing by itself, and unsaved changes survive another tab', async () => {
    app.setConfig('goals', [{ metric: 'followers', label: 'Goal', target: 10, enabled: true }]);
    const page = await open('/');
    const before = structuredClone(app.config.data);
    for (const tab of ['Moderation', 'Commands', 'Overlays']) {
      await page.click(`[data-tab=${tab}]`);
      for (const b of await page.locator('.savebar button').all()) if (await b.textContent() !== 'Apply to OBS') { await b.click(); await page.waitForTimeout(60); }
      assert.doesNotMatch(await page.textContent('main'), /\bfalse\b|\bnull\b|undefined|NaN/);
    }
    assert.deepEqual(app.config.data, before);
    await page.fill('#s-look input[type=color]', '#2244cc');
    await page.click('[data-tab=Live]');
    await page.click('[data-tab=Overlays]');
    assert.equal(await page.inputValue('#s-look input[type=color]'), '#2244cc');
    assert.equal(app.config.data.theme.accent, before.theme.accent);
    await page.locator('#s-look .savebar button').click();
    await page.waitForTimeout(150);
    assert.equal(app.config.data.theme.accent, '#2244cc');
    assert.equal(await page.locator('.dirty').count(), 0);
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent')), '#2244cc');
    await page.close();
  });

  await t.test('Setup brings in your overlays, words and rewards', async () => {
    const sent = [];
    const bad = '<img src=x onerror="window.hacked=1">';
    app.auth = { missingScopes: [], user: { login: 'streamer' } };
    app.helix = { blockedTerms: async () => [{ text: 'spoil*' }, { text: bad }], rewards: async () => [{ id: 'tw', title: bad, cost: 200, refundable: false }] };
    const before = app.obs;
    app.obs = { state: { connected: true, scene: 'Game', scenes: ['Game'], sources: [], error: '' }, refresh: async () => {}, look: async () => [{ name: 'SE all in one', from: 'StreamElements', looks: '', scenes: ['Game'] }, { name: 'Chat box', from: 'Streamlabs', looks: 'Chat', scenes: [] }], useOwn: async (n) => { sent.push(n); return ['Look at this.']; } };
    const page = await open('/');
    await page.locator('#tabs button', { hasText: 'Setup' }).click();
    await page.getByRole('button', { name: 'Look in OBS' }).click();
    assert.equal(await page.locator('.bring label', { hasText: /^Chat/ }).locator('select').inputValue(), 'Chat box', 'suggests the obvious one');
    await page.locator('.bring label', { hasText: /^Goals/ }).locator('select').selectOption('SE all in one');
    await page.getByRole('button', { name: 'Use these' }).click();
    await page.getByText('Look at this.').waitFor();
    assert.deepEqual(sent, [{ Alerts: '', Chat: 'Chat box', Goals: 'SE all in one', Poll: '', 'Latest events': '' }]);
    await page.getByRole('button', { name: 'Look for blocked words' }).click();
    await page.getByRole('button', { name: 'Copy 2 words to MARVIN' }).click();
    await page.locator('#toast-undo').click();
    await page.waitForTimeout(150);
    assert.ok(!app.config.data.moderation.blockedTerms.includes('spoil*'), 'undo takes them out again');
    await page.getByRole('button', { name: 'Look for rewards' }).click();
    await page.locator('.reward input[type=checkbox]').check();
    await page.getByRole('button', { name: 'Use the ticked ones' }).click();
    await page.waitForTimeout(150);
    assert.equal(app.config.data.rewards[0].linked, true);
    app.auth.missingScopes = ['moderator:read:blocked_terms']; app.changed();
    await page.getByRole('button', { name: 'Allow on Twitch' }).waitFor();
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    app.obs = before; app.setConfig('rewards', []); app.setConfig('ownOverlays', {});
    await page.close();
  });
});
