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
});
