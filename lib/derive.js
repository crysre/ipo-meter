'use strict';

/**
 * All derived numbers live here, so the API, the server and the tests
 * share one implementation.
 */

const IST = 'Asia/Kolkata';

/** Today's date in Asia/Kolkata as YYYY-MM-DD. */
function todayIst(now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(now); // en-CA gives YYYY-MM-DD
}

/** GMP rupees divided by the upper price band, one decimal. Never a source's percentage. */
function gmpPercent(gmp, upper) {
  if (gmp === null || gmp === undefined || !upper) return null;
  const pct = (Number(gmp) / Number(upper)) * 100;
  if (!Number.isFinite(pct)) return null;
  return Math.round(pct * 10) / 10;
}

function median(values) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) return null;
  const mid = Math.floor(nums.length / 2);
  const value = nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
  return Math.round(value * 100) / 100;
}

/**
 * Retail minimum investment = upper band x lot size x minimum retail lots.
 * A source-stated minimum wins when it is present and consistent with the lot size.
 */
function retailMinimum({ priceUpper, lotSize, minLots, statedMinimum }) {
  const lots = Number.isFinite(minLots) && minLots > 0 ? minLots : null;
  const size = Number.isFinite(lotSize) && lotSize > 0 ? lotSize : null;

  if (statedMinimum && priceUpper) {
    const impliedShares = Math.round(statedMinimum / priceUpper);
    const impliedLots = size ? Math.round(impliedShares / size) : null;
    const consistent = size ? Math.abs(impliedShares - (impliedLots || 0) * size) <= 1 : false;
    if (consistent) {
      return { amount: statedMinimum, lots: impliedLots, lotSize: size, basis: 'source' };
    }
    // Stated minimum that does not fit the lot size: trust the arithmetic we can verify.
    if (size && lots) {
      return { amount: Math.round(priceUpper * size * lots), lots, lotSize: size, basis: 'computed' };
    }
    return { amount: statedMinimum, lots: null, lotSize: size, basis: 'source' };
  }

  if (!priceUpper || !size) return { amount: null, lots: null, lotSize: size, basis: 'unavailable' };
  const useLots = lots || 1;
  return {
    amount: Math.round(priceUpper * size * useLots),
    lots: useLots,
    lotSize: size,
    basis: 'computed',
  };
}

/** Estimated listing price = upper price band + GMP rupees. */
function estimatedListing(priceUpper, gmp) {
  if (!priceUpper || gmp === null || gmp === undefined) return null;
  const value = Number(priceUpper) + Number(gmp);
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * live:     open date on or before today, close date on or after today
 * upcoming: open date after today
 * closed:   close date before today, including awaiting allotment or listing
 * listed:   already listed - hidden from the chart
 */
function groupOf(ipo, today = todayIst()) {
  const open = ipo.openDate || null;
  const close = ipo.closeDate || null;
  const listing = ipo.listingDate || null;

  if (listing && listing < today) return 'listed';
  if (open && open > today) return 'upcoming';
  if (close && close < today) return 'closed';
  if (open && open <= today && (!close || close >= today)) return 'live';
  if (close && close >= today) return 'live';
  return 'closed';
}

/** Mainboard minimum retail lots = 1, SME = 2, unless a source states the minimum. */
function defaultMinLots(type) {
  return String(type || '').toLowerCase() === 'sme' ? 2 : 1;
}

module.exports = {
  IST,
  todayIst,
  gmpPercent,
  median,
  retailMinimum,
  estimatedListing,
  addDays,
  groupOf,
  defaultMinLots,
};
