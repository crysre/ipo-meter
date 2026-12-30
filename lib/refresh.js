'use strict';

const adapters = require('./adapters');
const { mergeAll } = require('./merge');
const nse = require('./adapters/nse');
const exchange = require('./adapters/exchange');
const { reconcile } = require('./official');
const store = require('./store');
const { archiveSnapshot, newestSnapshot } = require('./archive');
const { validate } = require('./validate');
const { todayIst, groupOf } = require('./derive');
const { buildListings, sameIssue } = require('./listings');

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
  const snapshot = await buildSnapshot(await newestSnapshot(store.readSnapshot()));
  validate(snapshot);
  store.writeSnapshot(snapshot);
  await archiveSnapshot(snapshot);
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
  const reported = buildListings(rows, previous?.listings, today, startedAt.toISOString());
  // The last pending IPO can leave the active feeds on its first trading day.
  // History alone must never mask an outage while other issues are pending.
  const pending = (previous?.ipos || []).some(ipo => groupOf(ipo, today) !== 'listed' &&
    !reported.some(item => sameIssue(ipo, item)));
  if (!candidates.length && (pending || !buildListings(rows, [], today).length)) {
    throw new Error(
      `Refresh produced no IPOs (${sources.filter((s) => s.ok).length}/${sources.length} sources responded); keeping the previous snapshot`
    );
  }

  const [{ results: official, status }, listings] = await Promise.all([
    nse.load(candidates, startedAt), exchange.verify(reported, startedAt),
  ]);
  if (status) sources.push(status);
  const { evidence, officialRecords } = reconcile(candidates, previous, official, startedAt);
  const ipos = mergeAll(rows, evidence, today);
  const withGroup = ipos
    .filter(ipo => !listings.some(item => sameIssue(ipo, item)))
    .map(ipo => ({ ...ipo, group: groupOf(ipo, today) }))
    .filter(ipo => ipo.group !== 'listed');
  if (!withGroup.length && !listings.length) {
    throw new Error('No usable IPOs after verification, keeping the previous snapshot');
  }

  const snapshot = {
    version: 2,
    fetchedAt: startedAt.toISOString(),
    fetchedAtIst: IST_FORMAT.format(startedAt),
    today,
    refreshHours: store.REFRESH_HOURS,
    sources,
    officialRecords,
    counts: {
      total: withGroup.length + listings.length,
      live: withGroup.filter((i) => i.group === 'live').length,
      upcoming: withGroup.filter((i) => i.group === 'upcoming').length,
      closed: withGroup.filter((i) => i.group === 'closed').length,
      listed: listings.length,
    },
    ipos: withGroup,
    listings,
  };

  return snapshot;
}

module.exports = { refresh, run, buildSnapshot };
