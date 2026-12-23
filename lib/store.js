'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SNAPSHOT_PATH = process.env.SNAPSHOT_PATH
  ? path.resolve(process.env.SNAPSHOT_PATH)
  : path.join(ROOT, 'data', 'ipos.json');

const REFRESH_HOURS = Number(process.env.REFRESH_HOURS || 4);
const MAX_AGE_MS = REFRESH_HOURS * 60 * 60 * 1000;

function readSnapshot() {
  try {
    const raw = fs.readFileSync(SNAPSHOT_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.ipos)) return null;
    return parsed;
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('[store] could not read snapshot:', err.message);
    return null;
  }
}

function writeSnapshot(snapshot) {
  const dir = path.dirname(SNAPSHOT_PATH);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${SNAPSHOT_PATH}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');

  // Keep the previous good snapshot as a fallback.
  try {
    if (fs.existsSync(SNAPSHOT_PATH)) {
      fs.copyFileSync(SNAPSHOT_PATH, path.join(dir, 'ipos.prev.json'));
    }
  } catch (err) {
    console.error('[store] could not back up previous snapshot:', err.message);
  }

  fs.renameSync(tmp, SNAPSHOT_PATH);

  // Mirror into public/ so a static host can serve the same snapshot.
  try {
    const publicCopy = path.join(ROOT, 'public', 'data');
    fs.mkdirSync(publicCopy, { recursive: true });
    fs.writeFileSync(path.join(publicCopy, 'ipos.json'), `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  } catch (err) {
    console.error('[store] could not mirror snapshot into public/:', err.message);
  }

  return snapshot;
}

function ageMs(snapshot) {
  if (!snapshot || !snapshot.fetchedAt) return Infinity;
  const t = Date.parse(snapshot.fetchedAt);
  return Number.isFinite(t) ? Date.now() - t : Infinity;
}

function isStale(snapshot, maxAgeMs = MAX_AGE_MS) {
  return ageMs(snapshot) > maxAgeMs;
}

module.exports = {
  ROOT,
  SNAPSHOT_PATH,
  REFRESH_HOURS,
  MAX_AGE_MS,
  readSnapshot,
  writeSnapshot,
  ageMs,
  isStale,
};
