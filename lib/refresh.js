'use strict';

const adapters = require('./adapters');
const { mergeAll } = require('./merge');
const store = require('./store');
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

  const ipos = mergeAll(rows);
  if (!ipos.length) {
    throw new Error(
      `Refresh produced no IPOs (${sources.filter((s) => s.ok).length}/${sources.length} sources responded); keeping the previous snapshot`
    );
  }

  const today = todayIst(startedAt);
  const withGroup = ipos.map((ipo) => ({
    ...ipo,
    group: require('./derive').groupOf(ipo, today),
  }));

  const snapshot = {
    version: 1,
    fetchedAt: startedAt.toISOString(),
    fetchedAtIst: IST_FORMAT.format(startedAt),
    today,
    refreshHours: store.REFRESH_HOURS,
    sources,
    counts: {
      total: withGroup.length,
      live: withGroup.filter((i) => i.group === 'live').length,
      upcoming: withGroup.filter((i) => i.group === 'upcoming').length,
      closed: withGroup.filter((i) => i.group === 'closed').length,
      listed: withGroup.filter((i) => i.group === 'listed').length,
    },
    ipos: withGroup,
  };

  store.writeSnapshot(snapshot);
  return snapshot;
}

module.exports = { refresh, run };
