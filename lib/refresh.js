'use strict';

const adapters = require('./adapters');
const { mergeAll } = require('./merge');
const nse = require('./adapters/nse');
const { reconcile } = require('./official');
const store = require('./store');
const { validate } = require('./validate');
const { todayIst } = require('./derive');

const IST_FORMAT = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

let inFlight = null;

/**
 * Fetch every source, merge, derive and persist one snapshot.
 * A failed source never empties the chart: if nothing usable comes back the
 * previous snapshot is left untouched and the call rejects.
 */
function refresh(options = {}) {
  if (inFlight && !options.force) return inFlight;
  inFlight = run().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function run() {
  const snapshot = await buildSnapshot(store.readSnapshot());
  validate(snapshot);
  store.writeSnapshot(snapshot);
  return snapshot;
}

// The Vercel schedule has a read-only deployment filesystem. Both publishers
// use this same pipeline, with the last verified snapshot supplied by the caller.
async function buildSnapshot(previous) {
  const startedAt = new Date();
  const results = await Promise.allSettled(adapters.map((adapter) => adapter.load()));

  const sources = [];
  const rows = [];
  results.forEach((result, index) => {
    const adapter = adapters[index];
    if (result.status === 'fulfilled') {
      rows.push(...result.value);
      sources.push({ id: adapter.id, name: adapter.name, url: adapter.url, ok: true, count: result.value.length });
    } else {
      sources.push({
        id: adapter.id,
        name: adapter.name,
        url: adapter.url,
        ok: false,
        count: 0,
        error: result.reason ? String(result.reason.message || result.reason) : 'unknown error',
      });
    }
  });

  const today = todayIst(startedAt);
  const candidates = mergeAll(rows, new Map(), today);
  if (!candidates.length) {
    throw new Error(
      `Refresh produced no IPOs (${sources.filter((s) => s.ok).length}/${sources.length} sources responded); keeping the previous snapshot`
    );
  }

  const { results: official, status } = await nse.load(candidates, startedAt);
  if (status) sources.push(status);
  const { evidence, officialRecords } = reconcile(candidates, previous, official, startedAt);
  const ipos = mergeAll(rows, evidence, today);
  if (!ipos.length) throw new Error('No usable IPOs after verification, keeping the previous snapshot');
  const withGroup = ipos.map((ipo) => ({
    ...ipo,
    group: require('./derive').groupOf(ipo, today),
  }));

  const snapshot = {
    version: 2,
    fetchedAt: startedAt.toISOString(),
    fetchedAtIst: IST_FORMAT.format(startedAt),
    today,
    refreshHours: store.REFRESH_HOURS,
    sources,
    officialRecords,
    counts: {
      total: withGroup.length,
      live: withGroup.filter((i) => i.group === 'live').length,
      upcoming: withGroup.filter((i) => i.group === 'upcoming').length,
      closed: withGroup.filter((i) => i.group === 'closed').length,
      listed: withGroup.filter((i) => i.group === 'listed').length,
    },
    ipos: withGroup,
  };

  return snapshot;
}

module.exports = { refresh, run, buildSnapshot };
