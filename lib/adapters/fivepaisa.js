'use strict';

const { fetchText } = require('../fetchHtml');
const P = require('../parse');

const SOURCE = {
  id: 'fivepaisa',
  name: '5paisa.com',
  url: 'https://www.5paisa.com/ipo/initial-public-offerings',
};

// The visible table omits the closing date for upcoming issues. Read the
// public page's serialized table data, never execute downloaded scripts.
function issueLists(html) {
  const chunks = [];
  const issues = [];
  const listed = [];
  const scripts = /<script\b[^>]*>\s*self\.__next_f\.push\(([\s\S]*?)\);?\s*<\/script>/gi;
  for (const match of html.matchAll(scripts)) {
    try {
      const chunk = JSON.parse(match[1]);
      if (chunk?.[0] === 1 && typeof chunk[1] === 'string') chunks.push(chunk[1]);
    } catch { /* Unrelated script. */ }
  }
  // A component may span scripts and follow a length-prefixed text record.
  for (const line of chunks.join('').split('\n')) {
    const marker = line.indexOf('"apiData":');
    if (marker < 0 || !/"(upcoming_open|listing_soon|recently_listed)":/.test(line)) continue;
    const start = line.lastIndexOf('["$",', marker);
    if (start < 0) continue;
    let data;
    try {
      data = JSON.parse(line.slice(start))[3]?.apiData;
    } catch { continue; }
    if (!Array.isArray(data?.items)) continue;
    for (const item of data.items) {
      for (const list of [item?.upcoming_open, item?.listing_soon]) {
        if (Array.isArray(list)) issues.push(...list);
      }
      if (Array.isArray(item?.recently_listed)) listed.push(...item.recently_listed);
    }
  }
  return { issues, listed };
}

function date(value) {
  if (P.validDate(value)) return value;
  const parts = /^(\d{1,2}) ([a-z]{3}),? (\d{4})$/i.exec(value);
  if (!parts) return null;
  const iso = P.isoDate(parts[3], P.monthNumber(parts[2]), Number(parts[1]));
  return P.validDate(iso) ? iso : null;
}

function parse(html) {
  const rows = [];
  const { issues, listed } = issueLists(html);
  for (const issue of issues) {
    if (typeof issue?.company_name !== 'string' || !issue.company_name.trim()) continue;
    const openDate = date(issue.bid_start_date || issue.open_date);
    const closeDate = date(issue.bid_end_date || issue.close_date);
    if (!openDate || !closeDate || openDate > closeDate) continue;
    const size = issue.issue_size;
    const issueSizeCr = Number.isFinite(size) && size > 0 ? Math.round(size / 100000) / 100 : null;
    const lots = issue.retail_data?.application_lot_size_min;
    rows.push({
      sourceId: SOURCE.id,
      url: SOURCE.url,
      name: issue.company_name.trim(),
      type: typeof issue.is_sme === 'boolean' ? (issue.is_sme ? 'SME' : 'Mainboard') : null,
      openDate,
      closeDate,
      listingDate: date(issue.listing_date),
      issueSizeCr,
      issueSizeLabel: issueSizeCr ? '₹' + issueSizeCr.toLocaleString('en-IN') + ' Cr' : null,
      priceLower: issue.price_range_min ?? null,
      priceUpper: issue.price_range_max ?? null,
      lotSize: issue.lot_size ?? null,
      minLots: lots ?? null,
      exchange: typeof issue.exchange_flags === 'string' ? issue.exchange_flags.replace(' and ', ' & ') : null,
      // A retail-only multiple is not the total subscription. No GMP is published here.
      subscription: issue.total_subscription ?? null,
      gmp: null,
    });
  }
  for (const issue of listed) {
    if (!Number.isFinite(issue?.listing_open_price) || typeof issue.is_sme !== 'boolean') continue;
    const label = String(issue.listing_date || '').replace(/^(\d{1,2} [a-z]{3}) (\d{2})$/i, '$1 20$2');
    rows.push({
      kind: 'listing', sourceId: SOURCE.id, name: issue.company_name, symbol: issue.stock_code,
      type: issue.is_sme ? 'SME' : 'Mainboard', listingDate: date(label),
      issuePrice: issue.issue_price, listingPrice: issue.listing_open_price,
    });
  }
  return rows;
}

async function load() {
  const rows = parse(await fetchText(SOURCE.url, { timeoutMs: 25000 }));
  if (!rows.length) throw new Error('5paisa.com returned no usable IPOs');
  return rows;
}

module.exports = { ...SOURCE, load, parse };
