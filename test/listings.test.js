'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildListings, gainPercent } = require('../lib/listings');
const { buildSnapshot } = require('../lib/refresh');
const { validate } = require('../lib/validate');
const { addDays, todayIst } = require('../lib/derive');
const { backup } = require('../lib/publication');
const adapters = require('../lib/adapters');
const groww = require('../lib/adapters/groww');
const fivepaisa = require('../lib/adapters/fivepaisa');
const moneycontrol = require('../lib/adapters/moneycontrol');

const today = '2026-12-24';
const row = { kind: 'listing', sourceId: 'groww', name: 'Example India', symbol: 'EXM',
  listingDate: today, issuePrice: 268, listingPrice: 240, type: 'Mainboard' };
const nextPage = pageProps => '<script id="__NEXT_DATA__" type="application/json">' +
  JSON.stringify({ props: { pageProps } }) + '</script>';

test('gain is calculated from issue and opening prices with two decimal places and correct sign', () => {
  assert.equal(gainPercent(425, 509), 19.76);
  assert.equal(gainPercent(268, 240), -10.45);
  assert.equal(gainPercent(130, 129.8), -0.15);
  assert.equal(gainPercent(100, 100.08), 0.08);
  assert.equal(gainPercent(118, 118), 0);
  assert.equal(gainPercent(32, 31.96), -0.13);
  for (const invalid of [undefined, null, 0, -5, '240', NaN, Infinity, 0.001]) {
    assert.equal(gainPercent(268, invalid), null);
    assert.equal(gainPercent(invalid, 240), null);
  }
});

test('Groww requires listed status and converts midnight timestamps to the correct Indian date', () => {
  const data = { companyName: row.name, symbol: row.symbol, listingTimestamp: Date.parse('2026-12-23T18:30:00Z'),
    isListed: true, isSme: false, issuePrice: 268, listingPrice: 240, listingReturn: 999 };
  const rows = groww.parse(nextPage({ closedDataList: [data, null, { ...data, isListed: false },
    { ...data, listingTimestamp: null }, { ...data, companyName: 'Missing price', listingPrice: null }] }));
  const results = buildListings(rows, [], today);
  assert.equal(results.length, 1);
  assert.equal(results[0].listingDate, today);
  assert.equal(results[0].gainPercent, -10.45);
  assert.deepEqual(groww.parse('<script id="__NEXT_DATA__">invalid</script>'), []);
});

test('5paisa and Moneycontrol use listing open, never close, LTP, GMP or the provider percentage', () => {
  const entry = { company_name: 'Example Ltd', issue_price: 268, listing_date: '24 Dec 26',
    listing_open_price: 240, listing_close_price: 242, current_price: 258, listing_gainP: 99, is_sme: false };
  const payload = ['$', '$Lc3', null, { apiData: { items: [{ recently_listed: [entry] }] } }];
  const html = '<script>self.__next_f.push(' + JSON.stringify([1, JSON.stringify(payload)]) + ')</script>';
  const money = moneycontrol.parse(nextPage({ ipoData: { listedIpo: [
    { ...entry, ipo_type: 'Mainline', listing_date: today, dt_open: 240, dt_close: 242, last_price: 258 },
  ] } }));
  const [listing] = buildListings([...fivepaisa.parse(html), ...money], [], today);
  assert.equal(listing.status, 'cross-checked');
  assert.equal(listing.listingPrice, 240);
  assert.equal(listing.gainPercent, -10.45);
  assert.deepEqual(listing.reports.map(r => r.sourceId), ['fivepaisa', 'moneycontrol']);
});

test('duplicates, conflicting data and majority reports are resolved as whole price pairs', () => {
  const second = { ...row, sourceId: 'fivepaisa', name: 'Example', issuePrice: 200, listingPrice: 260 };
  const third = { ...second, sourceId: 'moneycontrol' };
  const [conflict] = buildListings([second, second, row], [], today);
  assert.equal(conflict.reports.length, 2);
  assert.equal(conflict.status, 'unconfirmed');
  assert.equal(conflict.gainPercent, -10.45);
  const [majority] = buildListings([third, row, second], [], today);
  assert.equal(majority.status, 'cross-checked');
  assert.equal(majority.gainPercent, 30);
  assert.deepEqual([majority.issuePrice, majority.listingPrice], [200, 260]);
});

test('the 30-day history survives outages, accepts corrections and excludes future and expired debuts', () => {
  const initial = buildListings([row, { ...row, listingDate: addDays(today, 1) },
    { ...row, listingDate: addDays(today, -29) }, { ...row, listingDate: addDays(today, -30) }], [], today);
  assert.deepEqual(initial.map(i => i.listingDate), [today, addDays(today, -29)]);
  assert.deepEqual(buildListings([], initial, today), initial);
  const revised = buildListings([{ ...row, listingPrice: 268 }], initial, addDays(today, 1));
  assert.equal(revised.length, 1);
  assert.equal(revised[0].gainPercent, 0);
  assert.deepEqual(buildListings([], revised, addDays(today, 30)), []);
});

test('listing-day results leave Closed, persist in the GitHub backup and fail validation on incorrect returns', async t => {
  const date = todayIst();
  const pending = { name: row.name, sourceId: 'alphave', symbol: row.symbol, type: row.type,
    openDate: addDays(date, -6), closeDate: addDays(date, -4), listingDate: date };
  const feeds = { alphave: [pending, { ...pending, name: 'Other issuer', symbol: 'OTHER' }], groww: [] };
  for (const adapter of adapters) t.mock.method(adapter, 'load', async () => feeds[adapter.id] || []);
  t.mock.method(require('../lib/adapters/nse'), 'load', async () => ({ results: new Map() }));
  t.mock.method(require('../lib/adapters/exchange'), 'verify', async items => items);
  const before = await buildSnapshot(null);
  assert.equal(before.counts.closed, 2);
  feeds.groww.push({ ...row, listingDate: date });
  const after = await buildSnapshot(before);
  assert.equal(after.counts.closed, 1);
  assert.equal(after.counts.listed, 1);
  assert.equal(after.counts.total, 2);
  assert.equal(after.ipos[0].name, 'Other issuer');
  assert.doesNotThrow(() => validate(after));
  const saved = await backup({ previous: null, request: async () => Response.json(after),
    now: () => Date.parse(after.fetchedAt) });
  assert.equal(saved.action, 'mirror');
  assert.deepEqual(saved.snapshot.listings, after.listings);
  feeds.alphave = [];
  await assert.rejects(buildSnapshot(before), /keeping the previous snapshot/);
  const onlyListed = await buildSnapshot({ ...before, ipos: [before.ipos.find(i => i.symbol === 'EXM')] });
  assert.equal(onlyListed.ipos.length, 0);
  assert.equal(onlyListed.counts.listed, 1);
  assert.doesNotThrow(() => validate(onlyListed));
  after.listings[0].gainPercent = 99;
  assert.throws(() => validate(after), /listing gains/);
});
