'use strict';

const P = require('./parse');
const D = require('./derive');

const SOURCES = { fivepaisa: '5paisa.com', ipomaster: 'ipomaster.net', alphave: 'alphave.in' };
const priority = Object.keys(SOURCES);
const rank = id => priority.includes(id) ? priority.indexOf(id) : priority.length;
const positive = n => Number.isFinite(n) && n > 0;
const count = n => Number.isSafeInteger(n) && n > 0;
const hundredths = n => Math.round(n * 100) / 100;

function slug(name) {
  return String(name)
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== null && value !== undefined && value !== '') return value;
  }
  return null;
}

function mergeGmp(records) {
  const reported = records
    .map((r) => ({ source: r.sourceName || r.sourceId, gmp: r.gmp }))
    .filter((r) => typeof r.gmp === 'number' && Number.isFinite(r.gmp));

  if (!reported.length) return { gmp: null, sources: [], method: 'none' };

  const method = reported.length > 1 ? 'median' : 'single source';
  return {
    gmp: D.median(reported.map((r) => r.gmp)),
    sources: reported,
    method,
    ignoredZeros: 0,
  };
}

// Each distinct source gets one vote. Input order only breaks ties.
// A date window or price band is one value, never two independent votes.
function choose(records, conflicts, field, read, normalize = value => value) {
  const groups = new Map();
  for (const record of records) {
    const value = read(record);
    if (value == null) continue;
    const key = JSON.stringify(normalize(value));
    if (!groups.has(key)) groups.set(key, { value, sources: [] });
    groups.get(key).sources.push(record.sourceName);
  }
  const choices = [...groups.values()].sort((a, b) => b.sources.length - a.sources.length);
  if (!choices.length) return null;
  if (choices.length > 1) {
    const voters = choices.reduce((sum, choice) => sum + choice.sources.length, 0);
    const method = choices[0].sources.length > voters / 2 ? 'majority' : 'tie';
    conflicts.push({ field, method, choices });
  }
  return choices[0].value;
}

function buildRecord(key, records) {
  const unique = new Map();
  for (const r of records) {
    if (!unique.has(r.sourceId)) {
      unique.set(r.sourceId, { ...r, sourceName: SOURCES[r.sourceId] || r.sourceId });
    }
  }
  const votes = [...unique.values()].sort((a, b) => rank(a.sourceId) - rank(b.sourceId));
  // Preserve Alphave's full company name and the historical quote order.
  const ordered = [...votes].reverse();
  const conflicts = [];
  const vote = (field, read, normalize) => choose(votes, conflicts, field, read, normalize);

  const name = firstDefined(...ordered.map((r) => r.name));
  const type = vote('type', r => ['SME', 'Mainboard'].includes(r.type) ? r.type : null);
  const dates = vote('dates', r => P.validDate(r.openDate) && P.validDate(r.closeDate) &&
    r.openDate <= r.closeDate ? [r.openDate, r.closeDate] : null);
  const [openDate, closeDate] = dates || [null, null];
  const listingDate = vote('listingDate', r => P.validDate(r.listingDate) &&
    r.listingDate > closeDate ? r.listingDate : null);
  const band = vote('priceBand', r => positive(r.priceLower) && positive(r.priceUpper) &&
    r.priceLower <= r.priceUpper ? [r.priceLower, r.priceUpper] : null);
  const priceLower = band?.[0] ?? null;
  const priceUpper = band?.[1] ?? vote('priceUpper', r => r.priceLower == null &&
    positive(r.priceUpper) ? r.priceUpper : null);
  const lotSize = vote('lotSize', r => count(r.lotSize) ? r.lotSize : null);
  const reportedLots = vote('minLots', r => count(r.minLots) && r.lotSize === lotSize ? r.minLots : null);
  const minLots = reportedLots || D.defaultMinLots(type);
  const statedMinimum = vote('retailMin', r => {
    if (!positive(r.statedMinimum) || !lotSize || !priceUpper ||
        r.priceUpper !== priceUpper || r.lotSize !== lotSize) return null;
    const check = D.retailMinimum({ priceUpper, lotSize, minLots, statedMinimum: r.statedMinimum });
    if (check.basis !== 'source' || (reportedLots && reportedLots !== check.lots)) return null;
    return check.amount;
  });
  const sizes = votes.filter(r => positive(r.issueSizeCr));
  const exact = sizes.filter(r => !/[KLM]\s*Cr/i.test(r.issueSizeLabel));
  const issueSizeCr = choose(exact.length ? exact : sizes, conflicts, 'issueSizeCr',
    r => hundredths(r.issueSizeCr));
  const issueSizeLabel = issueSizeCr == null ? null : exact.length
    ? '₹' + issueSizeCr.toLocaleString('en-IN') + ' Cr'
    : sizes.find(r => hundredths(r.issueSizeCr) === issueSizeCr).issueSizeLabel;
  // Compare totals at display precision. Never substitute a retail subscription.
  const subscription = vote('subscription', r =>
    Number.isFinite(r.subscription) && r.subscription >= 0 ? r.subscription : null, hundredths);
  const { gmp, sources: gmpSources, method, ignoredZeros } = mergeGmp(ordered);

  const retail = D.retailMinimum({ priceUpper, lotSize, minLots, statedMinimum });
  const percent = D.gmpPercent(gmp, priceUpper);

  return {
    id: slug(name),
    key,
    name,
    type,
    symbol: firstDefined(...ordered.map((r) => r.symbol)),
    exchange: firstDefined(...ordered.map((r) => r.exchange)),
    priceLower,
    priceUpper,
    lotSize: retail.lotSize || lotSize,
    minLots: retail.lots || minLots,
    issueSizeCr,
    issueSizeLabel,
    subscription,
    openDate,
    closeDate,
    listingDate,
    gmp,
    gmpPercent: percent,
    gmpMethod: method,
    gmpSources,
    gmpIgnoredZeros: ignoredZeros || 0,
    retailMin: retail.amount,
    retailLots: retail.lots,
    retailLotSize: retail.lotSize,
    retailBasis: retail.basis,
    estListing: D.estimatedListing(priceUpper, gmp),
    conflicts,
    sourceUrls: [...new Set(ordered.map((r) => r.url).filter(Boolean))],
  };
}

function mergeAll(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!row || !row.name) continue;
    const key = row.key || P.nameKey(row.name);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  const merged = [];
  for (const [key, records] of groups) {
    const record = buildRecord(key, records);
    if (!record.openDate || !record.closeDate || !record.type) continue;
    merged.push(record);
  }

  return merged.sort((a, b) => {
    const aOpen = a.openDate || '9999-99-99';
    const bOpen = b.openDate || '9999-99-99';
    if (aOpen !== bOpen) return aOpen < bOpen ? -1 : 1;
    return (b.gmpPercent ?? -Infinity) - (a.gmpPercent ?? -Infinity);
  });
}

module.exports = { mergeAll, mergeGmp, buildRecord, slug };
