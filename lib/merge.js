'use strict';

const P = require('./parse');
const D = require('./derive');

/**
 * One record per company, merged from every source that returned it.
 *
 * Field priority is deliberate and documented in the README:
 *  - dates, lot basis and listing date: alphave.in (the only source with a listing date)
 *  - exchange: ipomaster.net (the only source that publishes it)
 *  - issue size: the exact crore figure over a rounded one
 *  - GMP: the median of the sources that reported it; a lone Rs 0 next to a
 *    reported premium is read as "this source reports no premium", not a vote for zero
 */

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

  const positive = reported.filter((r) => r.gmp > 0);
  const usable = positive.length ? positive : reported;
  const method = usable.length > 1 ? 'median' : 'single source';
  return {
    gmp: D.median(usable.map((r) => r.gmp)),
    sources: reported,
    method,
    ignoredZeros: reported.length - usable.length,
  };
}

function pickIssueSize(records) {
  const exact = records.find((r) => r.issueSizeCr && r.issueSizeLabel && !/[KL]\s*Cr/i.test(r.issueSizeLabel));
  if (exact) return { cr: exact.issueSizeCr, label: exact.issueSizeLabel };
  const any = records.find((r) => r.issueSizeCr && r.issueSizeLabel);
  if (any) return { cr: any.issueSizeCr, label: any.issueSizeLabel };
  return { cr: null, label: null };
}

function buildRecord(key, records) {
  const bySource = (id) => records.find((r) => r.sourceId === id) || null;
  const alpha = bySource('alphave');
  const ipoMaster = bySource('ipomaster');
  const ordered = [];
  for (const record of [alpha, ipoMaster, ...records]) {
    if (record && !ordered.includes(record)) ordered.push(record);
  }

  const name = firstDefined(...ordered.map((r) => r.name));
  const type = firstDefined(...ordered.map((r) => r.type)) || 'Mainboard';
  const priceLower = firstDefined(...ordered.map((r) => r.priceLower));
  const priceUpper = firstDefined(...ordered.map((r) => r.priceUpper));
  const lotSize = firstDefined(...ordered.map((r) => r.lotSize));
  const minLots = firstDefined(...ordered.map((r) => r.minLots)) || D.defaultMinLots(type);
  const statedMinimum = firstDefined(...ordered.map((r) => r.statedMinimum));
  const size = pickIssueSize(ordered);
  const { gmp, sources: gmpSources, method, ignoredZeros } = mergeGmp(
    ordered.map((r) => ({ ...r, sourceName: r.sourceId === 'alphave' ? 'alphave.in' : r.sourceId === 'ipomaster' ? 'ipomaster.net' : r.sourceId }))
  );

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
    issueSizeCr: size.cr,
    issueSizeLabel: size.label,
    subscription: firstDefined(...ordered.map((r) => r.subscription)),
    openDate: firstDefined(...ordered.map((r) => r.openDate)),
    closeDate: firstDefined(...ordered.map((r) => r.closeDate)),
    listingDate: firstDefined(...ordered.map((r) => r.listingDate)),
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
    sourceUrls: [...new Set(ordered.map((r) => r.url))],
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
    if (!record.openDate && !record.closeDate) continue;
    merged.push(record);
  }

  return merged.sort((a, b) => {
    const aOpen = a.openDate || '9999-99-99';
    const bOpen = b.openDate || '9999-99-99';
    if (aOpen !== bOpen) return aOpen < bOpen ? -1 : 1;
    return (b.gmpPercent || -1) - (a.gmpPercent || -1);
  });
}

module.exports = { mergeAll, mergeGmp, buildRecord, slug };
