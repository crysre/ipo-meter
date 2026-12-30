#!/usr/bin/env node
'use strict';

/**
 * One refresh, then exit. Used by the 4-hourly cron / GitHub Action.
 * Exit code 0 on success, 1 when the snapshot could not be rebuilt
 * (the previous snapshot is left in place).
 */
const store = require('../lib/store');
const { refresh } = require('../lib/refresh');
const { backup } = require('../lib/publication');
const { archiveSnapshot } = require('../lib/archive');

(async () => {
  const started = Date.now();
  try {
    let snapshot;
    if (process.argv.includes('--backup')) {
      const result = await backup({ previous: store.readSnapshot() });
      console.log('[backup]', result.action, result.reason || '');
      if (result.action === 'skip') return;
      if (result.action === 'mirror') {
        snapshot = result.snapshot;
        store.writeSnapshot(snapshot);
        await archiveSnapshot(snapshot);
      }
    }
    if (!snapshot) snapshot = await refresh();
    const failed = snapshot.sources.filter((s) => !s.ok);
    console.log('[refresh] published listing results', snapshot.listings?.length || 0);
    for (const exchange of ['NSE', 'BSE']) {
      const verified = snapshot.listings?.filter(item => item.proof?.exchange === exchange) || [];
      console.log('[refresh]', exchange, 'verified', verified.length,
        'including cached', verified.filter(item => item.proof.checkedAt !== snapshot.fetchedAt).length);
    }
    console.log(`[refresh] ${snapshot.ipos.length} IPOs in ${Date.now() - started}ms`);
    console.log(`[refresh] live ${snapshot.counts.live} · upcoming ${snapshot.counts.upcoming} · closed ${snapshot.counts.closed}`);
    for (const source of snapshot.sources) {
      console.log(`[refresh] ${source.ok ? 'ok  ' : 'FAIL'} ${source.name} (${source.count})${source.error ? ` - ${source.error}` : ''}`);
    }
    console.log(`[refresh] wrote ${store.SNAPSHOT_PATH}`);
    if (failed.length === snapshot.sources.length) process.exit(1);
    process.exit(0);
  } catch (err) {
    console.error(`[refresh] failed: ${err.message}`);
    const previous = store.readSnapshot();
    if (previous) {
      console.error(`[refresh] kept previous snapshot from ${previous.fetchedAtIst || previous.fetchedAt}`);
    }
    process.exit(1);
  }
})();
