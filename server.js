'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const store = require('./lib/store');
const { refresh } = require('./lib/refresh');
const { startScheduler } = require('./lib/scheduler');
const { latest, windowStart, INTERVAL } = require('./lib/publication');

const canRefresh = !process.env.VERCEL;
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function sendFile(res, filePath, cacheControl) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'content-length': data.length,
      'cache-control': cacheControl,
    });
    res.end(data);
  });
}

async function currentSnapshot() {
  const disk = store.readSnapshot();
  if (canRefresh) return { snapshot: disk, origin: 'local' };
  const snapshot = await latest(disk);
  return { snapshot, origin: snapshot === disk ? 'github' : 'vercel' };
}

async function snapshotOrEmpty(res) {
  const { snapshot, origin } = await currentSnapshot();
  if (!snapshot) {
    sendJson(res, 503, { error: 'No snapshot yet. Run `npm run refresh` or POST /api/refresh.' });
    return;
  }
  const age = store.ageMs(snapshot);
  sendJson(res, 200, { ...snapshot, canRefresh, origin, stale: age > store.MAX_AGE_MS, ageSeconds: Math.round(age / 1000) });
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === '/api/ipos' && req.method === 'GET') {
    return snapshotOrEmpty(res);
  }

  if (pathname === '/api/refresh') {
    if (!canRefresh) return sendJson(res, 405, { ok: false, error: 'Only scheduled jobs publish snapshots' });
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST', 'content-type': 'text/plain; charset=utf-8' });
      res.end('Method not allowed');
      return;
    }
    try {
      const snapshot = await refresh();
      return sendJson(res, 200, {
        ok: true,
        fetchedAt: snapshot.fetchedAt,
        fetchedAtIst: snapshot.fetchedAtIst,
        count: snapshot.ipos.length,
        counts: snapshot.counts,
        sources: snapshot.sources,
      });
    } catch (err) {
      const previous = store.readSnapshot();
      return sendJson(res, 502, {
        ok: false,
        error: err.message,
        keptPreviousSnapshot: Boolean(previous),
        previousFetchedAt: previous ? previous.fetchedAt : null,
      });
    }
  }

  if (pathname === '/api/health' && req.method === 'GET') {
    const { snapshot, origin } = await currentSnapshot();
    return sendJson(res, 200, {
      ok: Boolean(snapshot) && !store.isStale(snapshot),
      origin,
      ...(!canRefresh && { nextScheduledAt: new Date(windowStart(Date.now()) + INTERVAL).toISOString() }),
      hasSnapshot: Boolean(snapshot),
      fetchedAt: snapshot ? snapshot.fetchedAt : null,
      stale: snapshot ? store.isStale(snapshot) : true,
      refreshHours: store.REFRESH_HOURS,
    });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed');
    return;
  }

  // The stored snapshot is also served as a plain file so a static host can
  // render the chart without any server-side code.
  if (pathname === '/data/ipos.json') {
    if (!canRefresh) {
      const { snapshot } = await currentSnapshot();
      if (snapshot) return sendJson(res, 200, snapshot);
    }
    return sendFile(res, store.SNAPSHOT_PATH, 'no-store');
  }

  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, relative);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== PUBLIC_DIR) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  const cacheControl = /\.(css|js|svg|png|ico)$/.test(resolved) ? 'public, max-age=300' : 'no-cache';
  return sendFile(res, resolved, cacheControl);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error('[server]', err);
    if (!res.headersSent) sendJson(res, 500, { error: 'Internal error' });
    else res.end();
  });
});

server.listen(PORT, () => {
  console.log(`IPO Chart running on http://localhost:${PORT}`);
  console.log(`Snapshot: ${store.SNAPSHOT_PATH}`);
  if (canRefresh) startScheduler();
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
