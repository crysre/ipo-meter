'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parse } = require('../lib/adapters/fivepaisa');
const { mergeAll } = require('../lib/merge');
const { groupOf } = require('../lib/derive');
const moneycontrol = require('../lib/adapters/moneycontrol');

// Minimal public page payload split mid-record as it can be on the wire.
function page(item) {
  const component = ['$', '$Lc3', null, { apiData: { items: [item] } }];
  const stream = 'prefix87:' + JSON.stringify(component) + '\n';
  return [stream.slice(0, 92), stream.slice(92)].map(chunk =>
    '<script>self.__next_f.push(' + JSON.stringify([1, chunk]) + ')</script>').join('');
}

const upcoming = {
  company_name: 'Utazzo Services', bid_start_date: '28 Dec, 2026', bid_end_date: '30 Dec, 2026',
  price_range_min: 63, price_range_max: 63, lot_size: 2000, issue_size: 174900000, is_sme: true,
  retail_data: { application_lot_size_min: 2 }, retail: 0,
};
const closed = {
  company_name: 'Supreet Chemicals', open_date: '2026-12-22', close_date: '2026-12-24',
  listing_date: '2026-12-30', issue_size: 4000000000, is_sme: false, total_subscription: 42.69,
  retail: 18.94,
};
const broker = parse(page({
  upcoming_open: [upcoming, { ...upcoming, company_name: 'Oswal Cables', is_sme: false,
    price_range_min: 100, price_range_max: 106, lot_size: 141, issue_size: 4350000000,
    retail_data: { application_lot_size_min: 1 } }],
  listing_soon: [closed], recently_listed: [closed], draft_issues: [upcoming],
}));

test('broker adapter reads both schemas, ignores other lists and never treats retail as total', () => {
  assert.equal(broker.length, 3);
  assert.equal(broker[0].issueSizeCr, 17.49);
  assert.equal(broker[0].subscription, null);
  assert.equal(broker[0].gmp, null);
  assert.equal(broker[2].subscription, 42.69);
  assert.equal(broker[2].listingDate, '2026-12-30');
});

test('malformed payloads, invalid dates and reversed windows cannot vote', () => {
  assert.deepEqual(parse('<script>self.__next_f.push(invalid)</script>'), []);
  assert.deepEqual(parse(page({ upcoming_open: [
    { ...upcoming, bid_start_date: '31 Feb, 2026' },
    { ...upcoming, bid_start_date: '31 Dec, 2026' }, null,
  ] })), []);
});

test('Utazzo uses the corroborated window, changes tabs on IST boundaries and has two retail lots', () => {
  const [utazzo] = mergeAll([
    { name: 'Utazzo Services', sourceId: 'alphave', type: 'SME', openDate: '2026-12-24',
      closeDate: '2026-12-24', listingDate: '2027-01-04' },
    { name: 'Utazzo Services Limited', sourceId: 'ipomaster', type: 'SME',
      openDate: '2026-12-28', closeDate: '2026-12-30', gmp: 0 },
    broker[0],
  ]);
  assert.equal(utazzo.openDate, '2026-12-28');
  assert.equal(utazzo.closeDate, '2026-12-30');
  assert.equal(utazzo.listingDate, '2027-01-04');
  assert.equal(utazzo.retailMin, 252000);
  assert.equal(groupOf(utazzo, '2026-12-25'), 'upcoming');
  assert.equal(groupOf(utazzo, '2026-12-30'), 'live');
  assert.equal(groupOf(utazzo, '2026-12-31'), 'closed');
  assert.equal(utazzo.conflicts[0].method, 'majority');
});

for (const [source, wrong, expected] of [[broker[1], 453, 435], [broker[2], 423.88, 400]]) {
  test(source.name + ' uses corroborated issue size in both label and value', () => {
    const alpha = { sourceId: 'alphave', name: source.name + ' Limited', issueSizeCr: wrong };
    const master = { sourceId: 'ipomaster', name: source.name, issueSizeCr: expected };
    const [ipo] = mergeAll([alpha, master, source]);
    assert.equal(ipo.issueSizeCr, expected);
    assert.equal(ipo.issueSizeLabel, '₹' + expected + ' Cr');
    const [conflict] = ipo.conflicts;
    assert.equal(conflict.method, 'majority');
    assert.deepEqual(conflict.choices[0].sources, ['5paisa.com', 'ipomaster.net']);
    assert.equal(conflict.choices[1].value, wrong);
    assert.deepEqual(mergeAll([source, master, alpha]), [ipo]);
  });
}

function row(sourceId, fields = {}) {
  return { sourceId, name: 'Example', type: 'Mainboard',
    openDate: '2026-12-28', closeDate: '2026-12-30', ...fields };
}

test('a majority overrides the broker, duplicates get no extra votes and GMP remains a median', () => {
  const outlier = row('fivepaisa', { issueSizeCr: 99, priceLower: 110, priceUpper: 120, lotSize: 400 });
  const quote = { issueSizeCr: 90, priceLower: 90, priceUpper: 100, lotSize: 100 };
  const a = row('alphave', { ...quote, gmp: -6 });
  const b = row('ipomaster', { ...quote, gmp: 10 });
  const [ipo] = mergeAll([outlier, a, b, a, outlier, outlier]);
  assert.equal(ipo.issueSizeCr, 90);
  assert.deepEqual([ipo.priceLower, ipo.priceUpper, ipo.lotSize], [90, 100, 100]);
  assert.equal(ipo.retailMin, 10000);
  assert.equal(ipo.gmp, 2);
  assert.equal(ipo.gmpPercent, 2);
  assert.equal(ipo.estListing, 102);
  assert(ipo.conflicts.every(c => c.method === 'majority'));
});

test('two-source disagreement during a broker outage is explicit and order-independent', () => {
  const a = row('alphave', { openDate: '2026-12-24', closeDate: '2026-12-24', issueSizeCr: 453 });
  const b = row('ipomaster', { issueSizeCr: 435 });
  const [ipo] = mergeAll([a, b]);
  assert.deepEqual(mergeAll([b, a]), [ipo]);
  assert.equal(ipo.issueSizeCr, 435);
  assert.deepEqual([ipo.openDate, ipo.closeDate], [b.openDate, b.closeDate]);
  assert.deepEqual(ipo.conflicts.map(c => c.method), ['tie', 'tie']);
});

test('three-way splits report a tie and never splice bidding dates', () => {
  const [ipo] = mergeAll([
    row('alphave', { openDate: '2026-12-27' }),
    row('ipomaster', { closeDate: '2026-12-31' }),
    row('fivepaisa', { openDate: '2026-12-29', closeDate: '2027-01-01' }),
  ]);
  assert.deepEqual([ipo.openDate, ipo.closeDate], ['2026-12-29', '2027-01-01']);
  assert.equal(ipo.conflicts[0].method, 'tie');
  assert.equal(ipo.conflicts[0].choices.length, 3);
});

test('invalid or incomplete ranges cannot form an IPO and listing must follow closing', () => {
  const a = row('alphave', { openDate: null });
  const b = row('ipomaster', { closeDate: null });
  assert.deepEqual(mergeAll([a, b]), []);
  const [ipo] = mergeAll([a, b, row('fivepaisa', { listingDate: '2026-12-29' })]);
  assert.equal(ipo.listingDate, null);
});

test('exact amounts beat shorthand, and subscription precision does not create false splits', () => {
  const [ipo] = mergeAll([
    row('alphave', { issueSizeLabel: '₹1.2K Cr', issueSizeCr: 1200, subscription: 42.688 }),
    row('ipomaster', { issueSizeLabel: '₹1,202.50 Cr', issueSizeCr: 1202.5 }),
    row('fivepaisa', { subscription: 42.69 }),
  ]);
  assert.equal(ipo.issueSizeCr, 1202.5);
  assert.deepEqual(ipo.conflicts, []);
});

test('equivalent InvIT names do not duplicate a listing', () => {
  const rows = mergeAll([row('alphave', { name: 'Example InvIT Trust' }), row('fivepaisa', { name: 'Example Invit' })]);
  assert.equal(rows.length, 1);
});

function moneyPage(ipoData) {
  return '<script id="__NEXT_DATA__" type="application/json">' +
    JSON.stringify({ props: { pageProps: { ipoData } } }) + '</script>';
}

const closedEntry = { company_name: 'Example Limited', ipo_type: 'Mainline', listing_date: '2027-01-04',
  total_subs: 9.44, retail: 10.62, issue_size: 187440000, lot_size: 1600 };
const [moneyRow] = moneycontrol.parse(moneyPage({ closedIpo: [closedEntry] }));

test('Moneycontrol reads only IPO tables and never infers a band, bid period or total from retail', () => {
  assert.deepEqual(moneycontrol.parse('<script id="__NEXT_DATA__">invalid</script>'), []);
  assert.equal(moneyRow.issueSizeCr, 18.74);
  assert.equal(moneyRow.openDate, null);
  assert.equal(moneyRow.priceUpper, null);
  assert.equal(moneyRow.subscription, 9.44);
  const upcoming = { ...closedEntry, open_date: '2026-12-28', close_date: '2026-12-30',
    total_subs: null, from_issue_price: 100, to_issue_price: 106 };
  const feeds = moneycontrol.parse(moneyPage({ listedIpo: [closedEntry], closedIpo: [null, { ...closedEntry, listing_date: null }],
    open_Upcoming: [upcoming, { ...upcoming, close_date: '2026-12-01' }] }));
  assert.equal(feeds.length, 1);
  assert.equal(feeds[0].subscription, null);
  assert.equal(feeds[0].priceUpper, 106);
  assert.equal(feeds[0].closeDate, '2026-12-30');
});

test('a closed report without a matching type and listing date cannot vote or create an IPO', () => {
  assert.deepEqual(mergeAll([moneyRow]), []);
  for (const fields of [{ listingDate: '2027-01-05' }, { type: 'SME', listingDate: moneyRow.listingDate }]) {
    const [ipo] = mergeAll([row('alphave', fields), moneyRow], new Map(), '2027-01-01');
    assert.equal(ipo.subscription, null);
    assert.equal(ipo.issueSizeCr, null);
  }
});

test('5paisa and Moneycontrol corroborate a split report without disguising a 2-2 tie or feed loss', () => {
  const reports = [row('fivepaisa', { listingDate: moneyRow.listingDate, subscription: 9.44 }),
    row('ipomaster', { subscription: 10.17 }), row('alphave', { subscription: 9.425 })];
  const read = rows => mergeAll(rows, new Map(), '2026-12-31')[0];
  const agreed = read([...reports, moneyRow, moneyRow]);
  assert.equal(agreed.subscription, 9.44);
  assert.equal(agreed.checks.subscription.status, 'cross-checked');
  assert.equal(agreed.conflicts[0].method, 'secondary');
  assert.deepEqual(agreed.conflicts[0].choices.map(c => c.sources.length), [2, 1, 1]);
  assert.equal(read(reports).checks.subscription.status, 'unconfirmed');
  const split = read([reports[0], reports[1], { ...reports[2], subscription: 10.17 }, moneyRow]);
  assert.equal(split.conflicts[0].method, 'tie');
  assert.equal(split.checks.subscription.status, 'unconfirmed');
});
