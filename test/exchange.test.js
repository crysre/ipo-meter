'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { verify, masters, opening, bseIssue, nseIssue, unzip } = require('../lib/adapters/exchange');
const { pastIssues, notices, openUrl } = require('../lib/listing-proof');
const { buildListings } = require('../lib/listings');
const { validate } = require('../lib/validate');
const { backup } = require('../lib/publication');

const date = '2026-12-22';
const now = new Date(date + 'T14:00:00Z');
const fixture = name => readFileSync(join(__dirname, 'fixtures', name));
const row = { kind: 'listing', sourceId: 'groww', type: 'Mainboard', symbol: 'DEMO',
  name: 'Example', listingDate: date, issuePrice: 125, listingPrice: 129 };
const second = { ...row, symbol: 'TRIAL', name: 'Trial' };
const sme = { ...row, type: 'SME', symbol: 'SAMPLE', name: 'Sample Paper' };
const issue = { symbol: row.symbol, company: 'Example Ltd', securityType: 'Equity',
  issuePrice: '  130', priceRange: 'Rs. 118 to Rs. 140', listingDate: '22-DEC-2026' };
const notice = 'https://www.bseindia.com/downloads/UploadDocs/Notices/20261221-40/20261221-40.pdf';
const anchor = '<a href="' + notice + '" target="_blank">Listing of Equity Shares of Sample Paper Ltd</a>';
const bseCsv = 'TradDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,OpnPric,ClsPric,PrvsClsgPric,TtlTradgVol\n' +
  '2026-12-22,CM,BSE,STK,545001,INE000C01013,SAMPLE,MT,100.08,101,0,1500\n' +
  '2026-12-22,CM,BSE,STK,545002,INE000A01011,DEMO,B,129,140,0,800\n';

function feeds() {
  return new Map([
    [pastIssues, JSON.stringify([issue, { ...issue, company: 'Trial Ltd', symbol: 'TRIAL', issuePrice: '100' }])],
    [masters.Mainboard, 'SYMBOL,NAME OF COMPANY, DATE OF LISTING, ISIN NUMBER\n' +
      'DEMO,Example Ltd,22-DEC-2026,INE000A01011\nTRIAL,Trial Ltd,22-DEC-2026,INE000B01012\n'],
    [masters.SME, 'SYMBOL,NAME_OF_COMPANY,DATE_OF_LISTING,ISIN_NUMBER,\n'],
    [openUrl('NSE', date), fixture('nse-listings.zip')],
    [openUrl('BSE', date), bseCsv],
    [notices, anchor + anchor + anchor.replace('www.bseindia.com', 'example.org') +
      anchor.replaceAll('20261221', '20250201')],
    [notice, fixture('bse-notice.pdf')],
  ]);
}

function reader(files, calls = []) {
  return { request: async url => {
    calls.push(url);
    if (!files.has(url)) throw new Error('missing archive');
    return Buffer.from(files.get(url));
  } };
}

test('exchange prices override a vendor majority, use NSE on dual listings and fetch one file per date and venue', async () => {
  const items = buildListings([row, { ...row, sourceId: 'moneycontrol' }, second, sme], [], date);
  const calls = [];
  const verified = await verify(items, now, reader(feeds(), calls));
  assert.equal(items[0].status, 'cross-checked');
  assert.deepEqual(verified.map(x => [x.symbol, x.proof.exchange, x.issuePrice, x.listingPrice, x.gainPercent]), [
    ['DEMO', 'NSE', 130, 129.8, -0.15], ['SAMPLE', 'BSE', 100, 100.08, 0.08], ['TRIAL', 'NSE', 100, 125, 25],
  ]);
  assert.equal(verified[0].reports.length, 2);
  assert.equal(verified[1].proof.issueUrl, notice);
  assert.ok(verified.every(x => x.status === 'verified' && x.proof.openUrl === openUrl(x.proof.exchange, date)));
  assert.deepEqual(calls.sort(), [...feeds().keys()].sort());
});

test('NSE Emerge requires matching issue and master records, with an explicit final issue price', () => {
  const [item] = buildListings([sme], [], date);
  const entry = { ...issue, company: sme.name, symbol: sme.symbol, securityType: 'SME' };
  const master = { SYMBOL: sme.symbol, DATE_OF_LISTING: '22-Dec-26', NAME_OF_COMPANY: sme.name, ISIN_NUMBER: 'INE000C01013' };
  const found = nseIssue(item, [entry], [master]);
  assert.equal(found.isin, master.ISIN_NUMBER);
  assert.equal(found.issuePrice, 130);
  for (const change of [{ issuePrice: '-' }, { issuePrice: '120-130' }, { issuePrice: 0 },
    { company: 'Other' }, { securityType: 'Equity' }, { symbol: 'WRONG' }, { listingDate: '23-DEC-2026' }]) {
    assert.equal(nseIssue(item, [{ ...entry, ...change }], [master]), null);
  }
  assert.equal(nseIssue(item, [entry, entry], [master]), null);
  assert.equal(nseIssue(item, [entry], [{ ...master, DATE_OF_LISTING: '22-Dec-25' }]), null);
});

test('BSE ignores preliminary notices, ambiguous prices, different issuers and incorrect effective dates', () => {
  const [item] = buildListings([sme], [], date);
  const doc = 'Segment SME effective from Tuesday, December 22, 2026, the Equity Shares of Sample Paper Limited ' +
    'shall be listed. Scrip ID on BOLT System SAMPLE Abbreviated Name SAMPLE Scrip Code 545001 ISIN No. INE000C01013 ' +
    'Issue Price for the current public issue Rs. 100/- per share';
  assert.equal(bseIssue(item, doc, notice).issuePrice, 100);
  for (const invalid of ['Listing details shall be informed separately', doc + doc, doc.replace('100', '90 to 100'),
    doc.replace('Sample Paper', 'Unrelated'), doc.replace('SAMPLE', 'WRONG'), doc.replace('22,', '23,')]) {
    assert.equal(bseIssue(item, invalid, notice), null);
  }
});

test('the official open needs an exact traded security, exchange and date with positive volume', () => {
  const [item] = buildListings([sme], [], date);
  const info = { exchange: 'BSE', isin: 'INE000C01013', scripCode: '545001', issuePrice: 100, issueUrl: notice };
  const trade = { TradDt: date, Sgmt: 'CM', Src: 'BSE', FinInstrmTp: 'STK', TckrSymb: 'SAMPLE',
    SctySrs: 'MT', FinInstrmId: '545001', ISIN: info.isin, TtlTradgVol: '10', OpnPric: '98.30', ClsPric: '101' };
  const check = trades => opening(item, info, trades, now.toISOString());
  assert.equal(check([trade]).gainPercent, -1.7);
  assert.equal(check([trade, trade]), item);
  for (const change of [{ Src: 'NSE' }, { TckrSymb: 'OTHER' }, { FinInstrmId: '545002' }, { ISIN: 'INE000D01011' },
    { TradDt: '2026-12-23' }, { SctySrs: 'B' }, { TtlTradgVol: '0' }, { OpnPric: '' }, { OpnPric: '0' }]) {
    assert.equal(check([{ ...trade, ...change }]), item);
  }
});

test('partial outages keep vendor results, retry on the next run and reuse verified history without network calls', async t => {
  t.mock.method(console, 'warn', () => {});
  const files = feeds();
  files.delete(openUrl('NSE', date));
  const partial = await verify(buildListings([row, sme], [], date), now, reader(files));
  assert.deepEqual(partial.map(i => i.status), ['unconfirmed', 'verified']);
  const later = new Date(now.getTime() + 4 * 3600000);
  const calls = [];
  const next = await verify(buildListings([row], partial, date, later.toISOString()), later, reader(feeds(), calls));
  assert.deepEqual(next.map(i => i.status), ['verified', 'verified']);
  assert.ok(!calls.includes(notices));
  assert.equal(next[1].proof.checkedAt, now.toISOString());
  const cached = buildListings([{ ...row, listingPrice: 160 }, sme], next, date, later.toISOString());
  assert.equal(cached[0].listingPrice, 129.8);
  assert.equal(cached[0].reports[0].listingPrice, 160);
  const unused = [];
  await verify(cached, later, reader(new Map(), unused));
  assert.equal(unused.length, 0);
  const [different] = buildListings([{ ...row, symbol: 'NEW' }], next, date, later.toISOString());
  assert.equal(different.proof, undefined);
  assert.deepEqual(buildListings([], cached, '2027-01-21', later.toISOString()), []);
});

test('malformed, mislabeled and missing files cannot promote a vendor report', async t => {
  t.mock.method(console, 'warn', () => {});
  await assert.rejects(unzip(fixture('nse-listings.zip'), openUrl('NSE', '2026-12-23')));
  const items = buildListings([row, { ...row, sourceId: 'fivepaisa' }, sme], [], date);
  const files = feeds();
  files.set(openUrl('NSE', date), 'broken zip');
  files.set(notice, '<html>blocked</html>');
  assert.deepEqual(await verify(items, now, reader(files)), items);
  assert.deepEqual(await verify(items, now, reader(new Map())), items);
});

test('Git backup validates exchange proof, recalculated prices and gains while rejecting altered evidence', async () => {
  const listings = await verify(buildListings([row, sme], [], date), now, reader(feeds()));
  const snapshot = { version: 2, refreshHours: 4, fetchedAt: now.toISOString(), today: date, ipos: [], listings,
    officialRecords: [], sources: [{ ok: true, name: 'Groww', count: 2 }],
    counts: { total: 2, live: 0, upcoming: 0, closed: 0, listed: 2 } };
  const saved = await backup({ previous: null, now: () => +now, request: async () => Response.json(snapshot) });
  assert.equal(saved.action, 'mirror');
  assert.deepEqual(saved.snapshot.listings, listings);
  for (const change of [{ symbol: 'WRONG' }, { key: 'other' }, { listingDate: '2026-12-21' }, { checkedAt: '2030-01-01' },
    { issueUrl: 'https://example.org/' }, { openUrl: openUrl('BSE', date) }, { exchange: 'BSE' },
    { issuePrice: 110 }, { listingPrice: 124 }, { volume: 0 }, { series: 'ST' }, { isin: '' }]) {
    const broken = structuredClone(snapshot);
    Object.assign(broken.listings[0].proof, change);
    assert.throws(() => validate(broken), /listing gains/);
  }
  delete listings[1].proof;
  assert.throws(() => validate(snapshot), /listing gains/);
});
