'use strict';

const P = require('./parse');
const D = require('./derive');

const SOURCES = { fivepaisa: '5paisa.com', moneycontrol: 'Moneycontrol', ipomaster: 'ipomaster.net', alphave: 'alphave.in' };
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
function choose(records, conflicts, checks, official, field, read, normalize = value => value, comparable = true) {
  const groups = new Map();
  const proof = official[field];
  function add(value, source) {
    const key = JSON.stringify(normalize(value));
    if (!groups.has(key)) groups.set(key, { value, sources: [] });
    groups.get(key).sources.push(source);
  }
  if (proof) add(proof.value, proof.source);
  for (const record of records) {
    const value = read(record);
    if (value != null) add(value, record.sourceName);
  }
  const choices = [...groups.values()];
  if (!choices.length) return null;
  if (!proof && comparable) choices.sort((a, b) => b.sources.length - a.sources.length);
  const voters = choices.reduce((sum, choice) => sum + choice.sources.length, 0);
  const sources = choices[0].sources;
  const majority = comparable && sources.length > voters / 2;
  // A 2-1-1 split can corroborate a figure when both secondary sources
  // agree. A 2-2 split is still disputed. Never give an extra vote to a feed.
  const corroborated = comparable && !majority && sources.includes(SOURCES.fivepaisa) &&
    sources.includes(SOURCES.moneycontrol) && choices[1]?.sources.length === 1;
  const method = proof ? 'official' : !comparable ? 'untimed' : majority ? 'majority' :
    corroborated ? 'secondary' : 'tie';
  const status = proof ? 'verified' : (majority || corroborated) && sources.length > 1 ? 'cross-checked' : 'unconfirmed';
  checks[field] = { status, sources, ...(proof && { proof }) };
  if (choices.length > 1) conflicts.push({ field, method, choices });
  return choices[0].value;
}

function buildRecord(key, records, official = {}, today) {
  const unique = new Map();
  for (const r of records) {
    if (r.closedListing && !records.some(other => other.sourceId !== r.sourceId && !other.closedListing &&
        other.type === r.type && other.listingDate === r.listingDate &&
        P.validDate(other.closeDate) && other.closeDate < r.listingDate &&
        (!today || other.closeDate < today))) continue;
    if (!unique.has(r.sourceId)) {
      unique.set(r.sourceId, { ...r, sourceName: SOURCES[r.sourceId] || r.sourceId });
    }
  }
  const votes = [...unique.values()].sort((a, b) => rank(a.sourceId) - rank(b.sourceId));
  // Preserve Alphave's full company name and the historical quote order.
  const ordered = [...votes].reverse();
  const conflicts = [];
  const checks = {};
  const vote = (field, read, normalize, eligible = votes, comparable = true) =>
    choose(eligible, conflicts, checks, official, field, read, normalize, comparable);

  const name = firstDefined(...ordered.map((r) => r.name));
  const type = vote('type', r => ['SME', 'Mainboard'].includes(r.type) ? r.type : null);
  const exchange = vote('exchange', r => r.exchange || null,
    value => value.split(/\s*&\s*/).sort().join('&'));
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
  const issueSizeCr = vote('issueSizeCr', r => hundredths(r.issueSizeCr), undefined, exact.length ? exact : sizes);
  const issueSizeLabel = issueSizeCr == null ? null : exact.length || official.issueSizeCr
    ? '₹' + issueSizeCr.toLocaleString('en-IN') + ' Cr'
    : sizes.find(r => hundredths(r.issueSizeCr) === issueSizeCr).issueSizeLabel;
  // Third-party feeds lack intraday timestamps. Never claim agreement between
  // untimed live readings. Only compare totals for the selected issue window.
  const subscription = vote('subscription', r => {
    if (today && today < openDate) return null;
    if (r.subscriptionBasis && r.subscriptionBasis !== 'total') return null;
    if (r.closedListing ? r.listingDate !== listingDate || !today || today <= closeDate :
      r.openDate !== openDate || r.closeDate !== closeDate) return null;
    return Number.isFinite(r.subscription) && r.subscription >= 0 ? r.subscription : null;
  }, hundredths, votes, !today || today > closeDate);
  const { gmp, sources: gmpSources, method, ignoredZeros } = mergeGmp(ordered);
  if (gmpSources.length) {
    const agree = gmpSources.length > 1 && gmpSources.every(r => r.gmp === gmp);
    checks.gmp = { status: agree ? 'cross-checked' : 'unconfirmed', sources: gmpSources.map(r => r.source) };
  }

  const retail = D.retailMinimum({ priceUpper, lotSize, minLots, statedMinimum });
  const percent = D.gmpPercent(gmp, priceUpper);

  return {
    id: slug(name),
    key,
    name,
    type,
    symbol: firstDefined(...ordered.map((r) => r.symbol)),
    exchange,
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
    checks,
    conflicts,
    sourceUrls: [...new Set(ordered.map((r) => r.url).filter(Boolean))],
  };
}

function mergeAll(rows, evidence = new Map(), today) {
  const groups = new Map();
  for (const row of rows) {
    if (!row || !row.name || row.kind === 'listing') continue;
    const key = row.key || P.nameKey(row.name);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  const merged = [];
  for (const [key, records] of groups) {
    const record = buildRecord(key, records, evidence.get(key), today);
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
