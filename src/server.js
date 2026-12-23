import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const PAGES = { '/': 'dashboard/index.html', '/overlay/alerts': 'overlay/index.html', '/overlay/chat': 'overlay/index.html', '/overlay/goals': 'overlay/index.html', '/overlay/poll': 'overlay/index.html', '/overlay/events': 'overlay/index.html', '/overlay/scene': 'overlay/index.html', '/overlay/camera': 'overlay/index.html', '/overlay/marvin': 'overlay/index.html' };

export function createServer(app, port) {
  // This server can ban people, so other websites open in your browser must not be able to reach it.
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
  const trusted = (req) => hosts.has(req.headers.host) && (!req.headers.origin || hosts.has(req.headers.origin.replace(/^http:\/\//, '')));

  const send = (res, status, body, type = 'application/json') => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };

  const readJson = async (req) => {
    if (!req.headers['content-type']?.startsWith('application/json')) throw new Error('Expected JSON');
    let size = 0;
    const chunks = [];
    for await (const c of req) {
      size += c.length;
      if (size > 1_000_000) throw new Error('Too large');
      chunks.push(c);
    }
    return JSON.parse(Buffer.concat(chunks).toString() || '{}');
  };

  const server = http.createServer(async (req, res) => {
    if (!trusted(req)) return send(res, 403, { error: 'Forbidden' });
    const { pathname } = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'GET') {
        const rel = PAGES[pathname] ?? pathname.slice(1);
        const file = path.join(PUBLIC, path.normalize(rel));
        const type = TYPES[path.extname(file)];
        if (!file.startsWith(PUBLIC + path.sep) || !type) return send(res, 404, { error: 'Not found' });
        const data = await fs.readFile(file).catch(() => null);
        return data ? send(res, 200, data, type) : send(res, 404, { error: 'Not found' });
      }
      const [, api, kind, name] = pathname.split('/');
      if (req.method !== 'POST' || api !== 'api') return send(res, 404, { error: 'Not found' });
      const body = await readJson(req);
      if (kind === 'config') { app.setConfig(name, body); return send(res, 200, {}); }
      if (kind === 'action') return send(res, 200, await app.action(name, body));
      return send(res, 404, { error: 'Not found' });
    } catch (e) { return send(res, 400, { error: e.message }); }
  });

  const wss = new WebSocketServer({ server, verifyClient: ({ req }) => trusted(req) });
  wss.on('error', () => {}); // reported by the http server
  const out = (ws, m) => { if (ws.readyState === ws.OPEN && ws.bufferedAmount < 5_000_000) ws.send(m); };
  wss.on('connection', (ws) => {
    ws.on('error', () => {});
    out(ws, JSON.stringify({ type: 'state', data: app.publicState() }));
    out(ws, JSON.stringify({ type: 'history', data: app.chat }));
  });
  const onBroadcast = (m) => { const s = JSON.stringify(m); for (const ws of wss.clients) out(ws, s); };
  app.on('broadcast', onBroadcast);
  server.on('close', () => app.off('broadcast', onBroadcast));
  server.stop = () => { for (const ws of wss.clients) ws.terminate(); server.close(); };
  return server;
}
