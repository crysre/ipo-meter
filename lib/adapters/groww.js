'use strict';

const { fetchText } = require('../fetchHtml');
const { todayIst } = require('../derive');

const source = { id: 'groww', name: 'Groww', url: 'https://groww.in/ipo' };

function parse(html) {
  const script = /<script\b[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!script) return [];
  let rows;
  try {
    rows = JSON.parse(script[1])?.props?.pageProps?.closedDataList;
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const listings = [];
  for (const row of rows) {
    // This feed also contains issues that have closed but have not opened for trading.
    if (row?.isListed !== true || typeof row.isSme !== 'boolean' ||
        !Number.isSafeInteger(row.listingTimestamp) || !Number.isFinite(new Date(row.listingTimestamp).getTime()) ||
        typeof row.companyName !== 'string' || !row.companyName.trim()) continue;
    listings.push({
      kind: 'listing', sourceId: source.id, name: row.companyName.trim(), symbol: row.symbol,
      type: row.isSme ? 'SME' : 'Mainboard', listingDate: todayIst(new Date(row.listingTimestamp)),
      issuePrice: row.issuePrice, listingPrice: row.listingPrice,
    });
  }
  return listings;
}

async function load() {
  const rows = parse(await fetchText(source.url));
  if (!rows.length) throw new Error('Groww returned no listings');
  return rows;
}

module.exports = { ...source, parse, load };
