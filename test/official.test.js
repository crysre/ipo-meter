'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nse = require('../lib/adapters/nse');
const { reconcile } = require('../lib/official');
const { mergeAll } = require('../lib/merge');
const filings = require('../data/official-filings.json');

const now = new Date('2026-12-27T10:00:00Z');
const issue = { key: 'example', name: 'Example Limited', symbol: 'EXAMPLE', type: 'Mainboard',
  openDate: '2026-12-22', closeDate: '2026-12-24', exchange: 'BSE & NSE' };
const total = { category: 'Total', noOfShareOffered: '2.0895523E7', noOfSharesBid: '8.9199684E8',
  noOfTotalMeant: '42.68841894983916' };
const data = { updateTime: 'Updated as on 24-Dec-2026 19:00:00',
  dataList: [{ ...total, category: 'Retail', noOfTotalMeant: '12' }, total] };
const fresh = 'Initial Public offer comprising of Fresh issue aggregating up to Rs. 4,500 million';
const size = fresh + ' and an Offer for sale of up to Rs. 3,000 million (including Anchor allocation portion of 2,32,75,734 units)';

function payload(changes = {}) {
  const rows = { Symbol: issue.symbol, 'Issue Period': '22-Dec-2026 to 24-Dec-2026',
    'Price Range': 'Rs. 144/- to Rs. 145/-', 'Bid Lot': '103 units and in multiples thereof',
    'Issue Size': size, ...changes };
  return { issueInfo: { dataList: [{ title: issue.name, value: '' },
    ...Object.entries(rows).map(([title, value]) => ({ title, value }))] },
  activeCat: data, metaInfo: { listingDate: '2024-02-14' } };
}

function results(body = payload()) {
  return new Map([[issue.key, nse.parse(body, issue, now)]]);
}

test('NSE validates the issuer, symbol and period, and ignores a prior listing date', () => {
  const valid = nse.parse(payload(), issue, now);
  assert.deepEqual(valid.fields, { dates: [issue.openDate, issue.closeDate],
    priceBand: [144, 145], lotSize: 103, issueSizeCr: 750 });
  assert.equal(valid.subscription.value, 42.69);
  for (const change of [{ Symbol: 'OTHER' }, { 'Issue Period': '22-Dec-2025 to 24-Dec-2025' },
    { 'Issue Period': '25-Dec-2026 to 24-Dec-2026' }, { 'Issue Period': '31-Feb-2026 to 01-Mar-2026' }]) {
    assert.equal(nse.parse(payload(change), issue, now), null);
  }
  const other = payload();
  other.issueInfo.dataList[0].title = 'Another Limited';
  assert.equal(nse.parse(other, issue, now), null);
});

test('SME responses without a name need matching dates and an explicit lot', () => {
  const sme = payload({ 'Bid Lot': '', 'Lot Size': '1,600 Equity Shares', 'Price Range': 'Rs.77 to Rs.81 per equity share' });
  sme.issueInfo.dataList[0].title = null;
  const valid = nse.parse(sme, { ...issue, type: 'SME' }, now);
  assert.equal(valid.fields.lotSize, 1600);
  assert.deepEqual(valid.fields.priceBand, [77, 81]);
  assert.match(valid.url, /series=SME/);
  assert.equal(nse.parse(sme, { ...issue, closeDate: '2026-12-25' }, now), null);
});

test('only complete rupee totals are converted to crores, excluding reservations', () => {
  assert.equal(nse.sizeCr(size), 750);
  assert.equal(nse.sizeCr(fresh + '. (Including Employee reservation of Rs. 10 million)'), 450);
  assert.equal(nse.sizeCr(fresh + ' and Offer for Sale of up to 12,736,000 Equity shares'), null);
  assert.equal(nse.sizeCr('Initial Public Offer comprising of Fresh issue of up to 26,01,600 Equity Shares'), null);
  assert.equal(nse.sizeCr(fresh + ' and unparsed terms'), null);
});

test('consolidated bid checks reject wrong categories, impossible totals, mixed symbols and stale timestamps', () => {
  const dates = [issue.openDate, issue.closeDate];
  const closing = nse.consolidated({ ...data, updateTime: 'Updated as on 24th December 2026 at 17:00 hrs' },
    issue.symbol, dates, now);
  assert.equal(closing.asOf, '2026-12-24T17:00:00+05:30');
  for (const bad of [{ symbol: 'OTHER' }, { dataList: [total, total] }, { dataList: [data.dataList[0]] },
    { dataList: [{ ...total, noOfShareOffered: '0' }] }, { dataList: [{ ...total, noOfSharesBid: '' }] },
    { dataList: [{ ...total, noOfTotalMeant: '11' }] }, { updateTime: 'Updated as on null' },
    { updateTime: 'Updated as on 23-Dec-2026 19:00:00' }, { updateTime: 'Updated as on 24-Dec-2026 16:59:00' },
    { updateTime: 'Updated as on 25-Dec-2026 19:00:00' }]) {
    assert.equal(nse.consolidated({ ...data, ...bad }, issue.symbol, dates, now), null);
  }
  assert.equal(nse.parse({ ...payload(), activeCat: null, bidDetails: data }, issue, now).subscription, null);
});

test('intraday totals need a recent timestamp in IST, never a future one', () => {
  const at = new Date('2026-12-23T06:00:00Z');
  const read = time => nse.consolidated({ ...data, updateTime: 'Updated as on 23-Dec-2026 ' + time },
    issue.symbol, [issue.openDate, issue.closeDate], at);
  assert.equal(read('11:00:00').value, 42.69);
  assert.equal(read('10:29:59'), null);
  assert.equal(read('11:30:01'), null);
});

test('a verified field beats a unanimous feed error and all derived amounts use corrected inputs', () => {
  const rows = ['fivepaisa', 'ipomaster', 'alphave'].map((sourceId, i) => ({ ...issue, sourceId,
    closeDate: '2026-12-23', listingDate: '2026-12-24', issueSizeCr: 755.21, priceLower: 100,
    priceUpper: 110, lotSize: 200, statedMinimum: 22000, subscription: 45, gmp: [null, 0, 10][i] }));
  const { evidence } = reconcile([issue], null, results(), now);
  const [ipo] = mergeAll(rows, evidence, '2026-12-27');
  assert.equal(ipo.issueSizeCr, 750);
  assert.equal(ipo.issueSizeLabel, '₹750 Cr');
  assert.equal(ipo.closeDate, '2026-12-24');
  assert.equal(ipo.listingDate, null);
  assert.equal(ipo.retailMin, 14935);
  assert.equal(ipo.gmp, 5);
  assert.equal(ipo.estListing, 150);
  assert.equal(ipo.gmpPercent, 3.4);
  assert.equal(ipo.subscription, 42.69);
  assert.equal(ipo.checks.gmp.status, 'unconfirmed');
  assert.equal(ipo.checks.issueSizeCr.status, 'verified');
  assert(ipo.conflicts.every(c => c.method === 'official' && c.choices[0].sources[0] === 'NSE'));
});

test('fixed evidence survives missed refreshes, never freezes GMP or subscriptions and accepts official amendments', () => {
  const first = reconcile([issue], null, results(), now);
  const missing = reconcile([], first, new Map(), now);
  assert.equal(missing.evidence.size, 0);
  const offline = reconcile([issue], missing, new Map(), now);
  const [ipo] = mergeAll([{ ...issue, sourceId: 'alphave', issueSizeCr: 9, subscription: 11, gmp: -5 }], offline.evidence);
  assert.equal(ipo.issueSizeCr, 750);
  assert.equal(ipo.subscription, 11);
  assert.equal(ipo.gmp, -5);
  assert.equal(ipo.checks.subscription.status, 'unconfirmed');
  const update = results(payload({ 'Issue Period': '22-Dec-2026 to 26-Dec-2026', 'Bid Lot': '', 'Issue Size': fresh }));
  const amended = reconcile([issue], offline, update, now).evidence.get(issue.key);
  assert.equal(amended.dates.value[1], '2026-12-26');
  assert.equal(amended.issueSizeCr.value, 450);
  assert.equal(amended.lotSize.value, 103);
  assert.equal(amended.subscription, undefined);
});

test('a different symbol, another offering, invalid cached terms and expired records cannot inherit verification', () => {
  const first = reconcile([issue], null, results(), now);
  for (const change of [{ symbol: 'OTHER' }, { openDate: '2027-12-22' }]) {
    assert.deepEqual(reconcile([{ ...issue, ...change }], first, new Map(), now).evidence.get(issue.key), {});
  }
  first.officialRecords[0].terms.lotSize.value = -1;
  assert.equal(reconcile([issue], first, new Map(), now).evidence.get(issue.key).lotSize, undefined);
  assert.equal(reconcile([], first, new Map(), new Date('2027-02-01')).officialRecords.length, 0);
});

test('reviewed issuer filings fix Utazzo, and later amendments win regardless of input order', () => {
  const row = { key: 'utazzoservices', name: 'Utazzo Services', symbol: 'UTAZZO', type: 'SME',
    openDate: '2026-12-24', closeDate: '2026-12-24', sourceId: 'alphave' };
  const { evidence } = reconcile([row], null, new Map(), now);
  const [ipo] = mergeAll([row], evidence);
  assert.deepEqual([ipo.openDate, ipo.closeDate], ['2026-12-28', '2026-12-30']);
  assert.equal(ipo.checks.dates.proof.source, 'Issuer prospectus');
  const amendment = { ...filings[0], published: '2026-12-26',
    fields: { dates: ['2026-12-29', '2026-12-31'], gmp: 35, subscription: 1 } };
  const terms = reconcile([row], null, new Map(), now, [amendment, ...filings]).evidence.get(row.key);
  assert.deepEqual(terms.dates.value, amendment.fields.dates);
  assert.equal(terms.gmp, undefined);
  assert.equal(terms.subscription, undefined);
});

test('subscription comparison separates dates, retail, live and closed totals at display precision', () => {
  const rows = [{ ...issue, sourceId: 'fivepaisa', subscription: 9.44 },
    { ...issue, sourceId: 'ipomaster', subscription: 9.425 },
    { ...issue, sourceId: 'alphave', subscription: 9.43 }];
  const read = (date, reports = rows) => mergeAll(reports, new Map(), date)[0];
  assert.equal(read('2026-12-20').subscription, null);
  const live = read('2026-12-23');
  assert.equal(live.subscription, 9.44);
  assert.equal(live.checks.subscription.status, 'unconfirmed');
  assert.equal(live.conflicts[0].method, 'untimed');
  assert.equal(read('2026-12-25').checks.subscription.status, 'cross-checked');
  const isolated = read('2026-12-25', [rows[0], { ...rows[1], subscriptionBasis: 'retail' },
    { ...rows[2], openDate: '2026-12-20' }]);
  assert.equal(isolated.subscription, 9.44);
  assert.equal(isolated.checks.subscription.status, 'unconfirmed');
  assert.equal(isolated.conflicts.some(c => c.field === 'subscription'), false);
});

test('an NSE outage is isolated per issue and BSE-only issues are never requested', async () => {
  const requested = [];
  const { status, results } = await nse.load([issue, { ...issue, key: 'other', symbol: 'OTHER' },
    { ...issue, symbol: 'BSEONLY', exchange: 'BSE' }, { ...issue, symbol: 'bad&query=x' }], now, async url => {
    requested.push(url);
    if (url.includes('OTHER')) throw Error('offline');
    return JSON.stringify(payload());
  });
  assert.equal(requested.length, 3);
  assert(!requested.some(url => /BSEONLY|bad/.test(url)));
  assert.equal(status.partial, true);
  assert.equal(status.errors, 1);
  assert.equal(results.size, 1);
});

test('NSE failover still supplies a single official record', async () => {
  const { results, status } = await nse.load([issue], now, async url => {
    if (url.startsWith('https://www.nseindia.in/')) throw Error('offline');
    assert.match(url, /^https:\/\/www\.nseindia\.com\/api\/ipo-detail/);
    return JSON.stringify(payload());
  });
  assert.equal(status.count, 1);
  assert.equal(status.partial, false);
  assert.equal(results.size, 1);
});

test('the card renders field labels, competing reports and escaped evidence in an expandable section', async () => {
  const { readFileSync } = require('node:fs');
  const vm = require('node:vm');
  const rows = ['fivepaisa', 'alphave'].map((sourceId, i) => ({ ...issue, sourceId,
    name: 'Example <Limited>', gmp: i ? -4 : 10, issueSizeCr: i ? 750 : 755.21 }));
  const { evidence } = reconcile([issue], null, results(), now);
  const [ipo] = mergeAll(rows, evidence, '2026-12-27');
  const snapshot = { ipos: [ipo], fetchedAt: now.toISOString(), fetchedAtIst: '27 Dec 2026' };
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { setAttribute() {}, getAttribute() {}, addEventListener() {} });
    return elements.get(id);
  };
  const tab = { getAttribute: () => 'closed', querySelector: () => null,
    setAttribute() {}, addEventListener: (_, fn) => { tab.click = fn; } };
  const document = { getElementById: element, documentElement: element('root'), querySelectorAll: () => [tab],
    addEventListener() {} };
  const context = {
    window: {}, document, setInterval() {},
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [now.getTime()])); } static now() { return now.getTime(); } },
    fetch: async () => ({ ok: true, json: async () => snapshot }),
  };
  vm.runInNewContext(readFileSync(require.resolve('../public/app'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  tab.click();
  const html = element('list').innerHTML;
  assert.match(html, /Example &lt;Limited&gt;/);
  assert.match(html, /<details class="comparison"><summary>Source checks/);
  for (const label of ['Verified', 'Cross-checked', 'Unconfirmed', '₹755.21 Cr', 'Shown · ₹750 Cr',
    'consolidated total as of', 'https://www.nseindia.in/', '&amp;symbol=EXAMPLE']) assert(html.includes(label), label);
  ipo.checks.dates.proof.url = 'javascript:alert(1)';
  tab.click();
  assert(!element('list').innerHTML.includes('javascript:'));

  const { buildListings } = require('../lib/listings');
  snapshot.listings = buildListings([['A & B', 105.9], ['Loss', 79], ['Flat', 100]].map(([name, listingPrice]) =>
    ({ kind: 'listing', name, sourceId: 'groww', type: 'SME', listingDate: '2026-12-24',
      issuePrice: 100, listingPrice })), [], '2026-12-27');
  tab.getAttribute = () => 'listed';
  element('listing-sort').value = 'lowest';
  tab.click();
  const result = element('list').innerHTML;
  for (const label of ['A &amp; B', 'Listing price', '₹105.90', '+5.90%', '-21.00%', '0.00%', 'Flat', 'Groww']) {
    assert(result.includes(label), label);
  }
  assert(result.indexOf('-21.00%') < result.indexOf('+5.90%'));
  assert(!result.includes('Estimated listing'));
  assert.equal(element('sum-live').textContent, '1');
  assert.equal(element('sum-closing').textContent, '1');
  assert.equal(element('sum-high').textContent, '+5.90%');
  assert.equal(element('sort').hidden, true);
  assert(result.includes('Awaiting verification'));
  const item = snapshot.listings.find(i => i.name === 'A & B');
  item.status = 'verified';
  item.proof = { exchange: 'BSE', symbol: 'A&B', isin: 'INE000C01013', listingDate: item.listingDate,
    issuePrice: 100, listingPrice: 105.9, checkedAt: now.toISOString(),
    issueUrl: 'https://www.bseindia.com/notice.pdf', openUrl: 'https://www.bseindia.com/open.CSV' };
  tab.click();
  for (const label of ['Exchange verified', 'SME · BSE', 'BSE · A&amp;B', 'Final issue price ₹100',
    'Opening price ₹105.90', item.proof.issueUrl, item.proof.openUrl]) assert(element('list').innerHTML.includes(label), label);
  tab.getAttribute = () => 'closed';
  tab.click();
  assert.equal(element('sort').hidden, false);
  assert.equal(element('live-label').textContent, 'Live');
});
