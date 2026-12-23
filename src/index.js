import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { App } from './app.js';
import { JsonFile } from './config.js';
import { createServer } from './server.js';
import { TwitchAuth } from './twitch/auth.js';
import { Helix } from './twitch/helix.js';
import { EventSub } from './twitch/eventsub.js';
import { Obs } from './obs.js';
import { demoHelix, runDemo } from './demo.js';

const demo = process.argv.includes('--demo');
const port = Number(process.env.PORT) || 4747;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = process.env.DATA_DIR || path.join(root, demo ? 'data-demo' : 'data');

const app = new App({ dir, demo });
const server = createServer(app, port);

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. MARVIN may already be running: http://localhost:${port}` : e);
  process.exit(1);
});
server.listen(port, '127.0.0.1', async () => {
  console.log(`MARVIN ${demo ? '(demo) ' : ''}is running. Dashboard: http://localhost:${port}`);
  await (demo ? startDemo() : startLive());
});

// Keep the stream history when the window is closed.
process.on('exit', () => { try { app.history.save(); } catch { /* disk full or locked */ } });
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(0));

// A bad moment mid-stream shouldn't take moderation down with it.
process.on('unhandledRejection', (e) => {
  console.error('[error]', e);
  app.addLog({ kind: 'error', text: 'Something went wrong', reason: String(e?.message ?? e) });
});

async function startDemo() {
  app.attach({ helix: demoHelix(app) });
  app.twitch = { status: 'connected', detail: '', user: 'demo_channel' };
  await app.onConnected();
  runDemo(app);
}

async function startLive() {
  const auth = new TwitchAuth({ store: new JsonFile(path.join(dir, 'twitch-login.json')), getClientId: () => app.config.data.twitch.clientId });
  const helix = new Helix(auth);
  const eventsub = new EventSub(helix);
  const obs = new Obs(() => app.config.data.obs, port, () => ({ camera: app.config.data.camera, live: app.liveScene, own: app.config.data.ownOverlays }));
  app.attach({ helix, auth, eventsub, obs });

  eventsub.on('event', (type, e) => app.handleEvent(type, e).catch((err) => app.addLog({ kind: 'error', text: type, reason: err.message })));
  eventsub.on('status', (status, detail) => {
    app.setTwitch(status, detail);
    if (status === 'connected') app.onConnected();
  });
  auth.on('login', () => eventsub.start());
  auth.on('logout', (reason) => { eventsub.stop(); app.setTwitch('offline', reason); });
  auth.on('device', ({ error }) => {
    // Asking for an extra permission while connected: if that fails, the login you had still works.
    if (auth.tokens) app.addLog({ kind: 'error', text: 'Extra Twitch permission', reason: error });
    else app.setTwitch('offline', error);
  });

  obs.start();
  const connect = async () => {
    try {
      if (await auth.resume()) eventsub.start();
    } catch (e) {
      app.setTwitch('reconnecting', `Could not reach Twitch: ${e.message}`);
      setTimeout(connect, 15_000);
    }
  };
  await connect();

  setInterval(() => { app.bot.tick(); app.persona.tick(); }, 5000);
  setInterval(() => { if (app.twitch.status === 'connected') app.refreshTotals(); }, 120_000);
  // Twitch asks apps to re-check the login every hour.
  setInterval(() => { if (auth.tokens) auth.resume().catch(() => {}); }, 3_600_000);
}
