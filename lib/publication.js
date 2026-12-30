'use strict';

const store = require('./store');
const { validate } = require('./validate');
const { buildSnapshot } = require('./refresh');
const { archiveSnapshot, newestSnapshot } = require('./archive');

const INTERVAL = 4 * 60 * 60 * 1000;
const CACHE_KEY = 'crysre/ipo-meter/snapshot-v2';
const windowStart = time => Math.floor(Number(time) / INTERVAL) * INTERVAL;
const timestamp = snapshot => Date.parse(snapshot?.fetchedAt) || 0;

function runtimeCache() {
  return require('@vercel/functions').getCache();
}

// Explicit cache keys survive a redeploy. Eviction or a cache outage must
// still leave the validated Git snapshot available.
async function latest(disk = store.readSnapshot(), cache, now = Date.now()) {
  try {
    const cached = await (cache || runtimeCache()).get(CACHE_KEY);
    if (timestamp(cached) > timestamp(disk) && timestamp(cached) <= now && cached.version === 2) {
      validate(cached);
      return cached;
    }
  } catch (err) {
    console.error('[snapshot] using Git backup:', err.message);
  }
  return newestSnapshot(disk, now);
}

// Slot boundaries, not elapsed age, keep a delayed start from skipping the
// next four-hour run. Late or duplicate deliveries never overwrite newer data.
async function publish({ scheduledAt }, {
  cache = runtimeCache(), disk = store.readSnapshot(), build = buildSnapshot, now = Date.now,
} = {}) {
  const slot = windowStart(scheduledAt);
  if (!Number.isFinite(slot) || slot > windowStart(now())) throw new Error('Invalid schedule time');
  const previous = await latest(disk, cache, now());
  if (timestamp(previous) >= slot) return { updated: false, fetchedAt: previous.fetchedAt };

  const next = await build(previous);
  const checks = validate(next);
  if (timestamp(next) < slot || timestamp(next) > now()) throw new Error('Invalid refresh timestamp');
  const current = await latest(disk, cache, now());
  if (timestamp(current) >= timestamp(next)) return { updated: false, fetchedAt: current.fetchedAt };
  await cache.set(CACHE_KEY, next, { ttl: 7 * 24 * 3600, name: 'IPO snapshot' });
  if (timestamp(await cache.get(CACHE_KEY)) < timestamp(next)) throw new Error('Snapshot write not confirmed');
  await archiveSnapshot(next);
  return { updated: true, fetchedAt: next.fetchedAt, checks, counts: next.counts,
    feeds: next.sources.map(s => [s.id, s.count, s.ok]) };
}

// Save the same validated publication in Git. If Vercel missed this window,
// GitHub fetches independently and the normal deployment restores the API.
async function backup({ previous, request = fetch, now = Date.now } = {}) {
  const slot = windowStart(now());
  if (timestamp(previous) >= slot && timestamp(previous) <= now()) return { action: 'skip' };
  try {
    const response = await request('https://ipo-meter.vercel.app/api/ipos', {
      signal: AbortSignal.timeout(12000), redirect: 'error', cache: 'no-store',
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    if (data.version !== 2 || data.refreshHours !== 4 || timestamp(data) < slot || timestamp(data) > now()) {
      throw new Error('No current Vercel snapshot');
    }
    // Never commit request-specific metadata such as ageSeconds.
    const fields = ['version', 'fetchedAt', 'fetchedAtIst', 'today', 'refreshHours', 'sources',
      'officialRecords', 'counts', 'ipos'];
    const snapshot = Object.fromEntries(fields.map(key => [key, data[key]]));
    if (data.listings !== undefined) snapshot.listings = data.listings;
    validate(snapshot);
    return { action: 'mirror', snapshot };
  } catch (err) {
    return { action: 'rebuild', reason: err.message };
  }
}

module.exports = { latest, publish, backup, windowStart, timestamp, INTERVAL };
