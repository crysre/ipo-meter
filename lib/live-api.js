'use strict';

const { latest, INTERVAL, windowStart } = require('./publication');
const { ageMs, isStale } = require('./store');
const { fromArchive } = require('./archive');
const disk = require('../data/ipos.json');

// The Vercel deployment builds API functions separately from the local server.
// Import the backup explicitly so it is always present in both function bundles.
function liveApi(health) {
  return async function readSnapshot(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return res.status(405).json({ error: 'Read-only endpoint' });
    }
    const snapshot = await latest(disk);
    const origin = snapshot === disk ? 'github' : fromArchive(snapshot) ? 'postgres' : 'vercel';
    const stale = isStale(snapshot);
    if (health) {
      return res.status(200).json({
        ok: !stale, origin, hasSnapshot: true, fetchedAt: snapshot.fetchedAt, stale,
        refreshHours: snapshot.refreshHours, nextScheduledAt: new Date(windowStart(Date.now()) + INTERVAL).toISOString(),
      });
    }
    return res.status(200).json({ ...snapshot, origin, stale, canRefresh: false,
      ageSeconds: Math.round(ageMs(snapshot) / 1000) });
  };
}

module.exports = { liveApi };
