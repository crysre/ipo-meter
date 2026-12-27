'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const P = require('../lib/parse');
const D = require('../lib/derive');
const { mergeGmp, mergeAll } = require('../lib/merge');
const adapters = require('../lib/adapters');
const store = require('../lib/store');
const { run } = require('../lib/refresh');

test('price bands preserve thousands, Indian grouping and fixed prices', () => {
  assert.deepEqual(P.parsePriceBand('₹1,200–1,250'), { lower: 1200, upper: 1250 });
  assert.deepEqual(P.parsePriceBand('₹1,23,456.50'), { lower: 123456.5, upper: 123456.5 });
  assert.deepEqual(P.parsePriceBand('—'), { lower: null, upper: null });
});

test('subscription multiples preserve the entire number', () => {
  assert.equal(P.parseMultiple('1,234.5×'), 1234.5);
  assert.equal(P.parseMultiple('0.252x'), 0.252);
  assert.equal(P.parseMultiple('—'), null);
});

test('discounts retain the sign before and after the currency symbol', () => {
  for (const text of ['−₹6', '₹−6', '-₹6', '&minus;₹6', '&#8722;₹6']) {
    assert.equal(P.parseRupees(P.text(text)), -6);
  }
  assert.equal(P.parseRupees('₹0'), 0);
  assert.equal(P.parseRupees('—'), null);
});

for (const [inputs, expected] of [
  [[10, -6], 2], [[20, 0], 10], [[0, -6], -3], [[0, 0], 0],
  [[null, 20], 20], [[null, null], null], [[10, -6, 0], 0]
]) {
  test('median of ' + JSON.stringify(inputs) + ' is ' + expected, () => {
    const result = mergeGmp(inputs.map((gmp, i) => ({ sourceId: String(i), gmp })));
    assert.equal(result.gmp, expected);
    assert.equal(result.sources.length, inputs.filter(Number.isFinite).length);
  });
}

test('a conflicting quote changes the derived percentage and estimate', () => {
  const base = { name: 'Example Limited', type: 'SME', openDate: '2024-01-01', closeDate: '2024-01-03', priceUpper: 81 };
  const rows = mergeAll([{ ...base, sourceId: 'alphave', gmp: 20 },
    { ...base, sourceId: 'ipomaster', gmp: 0 }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].gmpPercent, 12.3);
  assert.equal(rows[0].estListing, 91);
  assert.equal(rows[0].gmpMethod, 'median');
  assert.equal(rows[0].gmpIgnoredZeros, 0);
});

test('only exact positive whole lots can override the computed minimum', () => {
  const base = { priceUpper: 100, lotSize: 10, minLots: 1 };
  for (const statedMinimum of [900, 999, 1001, -1000, 0]) {
    const result = D.retailMinimum({ ...base, statedMinimum });
    assert.equal(result.amount, 1000);
    assert.equal(result.basis, 'computed');
  }
  assert.equal(D.retailMinimum({ ...base, statedMinimum: 2000 }).lots, 2);
  assert.equal(D.retailMinimum({ ...base, priceUpper: 10.05 }).amount, 100.5);
  assert.equal(D.retailMinimum({ ...base, lotSize: null, statedMinimum: 900 }).amount, null);
});

test('IST changes day at 18:30 UTC, including year boundaries', () => {
  assert.equal(D.todayIst(new Date('2023-12-31T18:29:59Z')), '2023-12-31');
  assert.equal(D.todayIst(new Date('2023-12-31T18:30:00Z')), '2024-01-01');
});

test('one IPO from one source verifies even years after the snapshot date', async t => {
  const row = { name: 'Example Limited', type: 'SME', sourceId: 'alphave', gmp: -6,
    priceUpper: 100, lotSize: 1000, openDate: '2024-01-01', closeDate: '2024-01-03' };
  t.mock.method(adapters[0], 'load', async () => [row]);
  for (const adapter of adapters.slice(1)) t.mock.method(adapter, 'load', async () => { throw Error('offline'); });
  t.mock.method(store, 'readSnapshot', () => null);
  t.mock.method(store, 'writeSnapshot', () => {});
  const snapshot = await run();
  assert.equal(snapshot.sources[1].ok, false);
  assert.equal(snapshot.ipos[0].retailMin, 200000);
  snapshot.fetchedAt = '2023-12-31T18:30:00Z';
  snapshot.today = '2024-01-01';
  snapshot.ipos[0].group = 'live';
  snapshot.counts = { total: 1, live: 1, upcoming: 0, closed: 0, listed: 0 };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipo-check-'));
  const file = path.join(dir, 'ipos.json');
  t.after(() => { fs.unlinkSync(file); fs.rmdirSync(dir); });
  function verify() {
    fs.writeFileSync(file, JSON.stringify(snapshot));
    return spawnSync(process.execPath, [require.resolve('./verify')], {
      env: { ...process.env, SNAPSHOT_PATH: file }, encoding: 'utf8'
    });
  }
  const valid = verify();
  assert.equal(valid.status, 0, valid.stderr);
  snapshot.ipos[0].group = 'closed';
  assert.match(verify().stderr, /group mismatch/);
});

test('a full outage leaves the previous snapshot untouched', async t => {
  for (const adapter of adapters) t.mock.method(adapter, 'load', async () => { throw Error('offline'); });
  const write = t.mock.method(store, 'writeSnapshot', () => {});
  await assert.rejects(run(), /keeping the previous snapshot/);
  assert.equal(write.mock.callCount(), 0);
});
