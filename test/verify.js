#!/usr/bin/env node
'use strict';

const store = require('../lib/store');
const { validate } = require('../lib/validate');

try {
  const snapshot = store.readSnapshot();
  if (!snapshot) throw new Error('No snapshot at ' + store.SNAPSHOT_PATH + '. Run npm run refresh first.');
  const checks = validate(snapshot);
  const ipos = snapshot.ipos;
  console.log('Listing results checked:', snapshot.listings?.length || 0);
  console.log(`All ${checks} checks passed for ${ipos.length} IPOs ` +
    `(live ${snapshot.counts.live}, upcoming ${snapshot.counts.upcoming}, closed ${snapshot.counts.closed}).`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
