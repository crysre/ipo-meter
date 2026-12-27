'use strict';

const { fetchText } = require('../fetchHtml');
const { validDate } = require('../parse');

const source = { id: 'moneycontrol', name: 'Moneycontrol', url: 'https://www.moneycontrol.com/ipo/' };

function parse(html) {
  const script = /<script\b[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!script) return [];
  let data;
  try {
    data = JSON.parse(script[1])?.props?.pageProps?.ipoData;
  } catch {
    return [];
  }
  const rows = [];
  for (const list of ['open_Upcoming', 'closedIpo']) {
    if (!Array.isArray(data?.[list])) continue;
    const closedListing = list === 'closedIpo';
    for (const i of data[list]) {
      if (typeof i?.company_name !== 'string' || !i.company_name.trim()) continue;
      const type = i.ipo_type === 'SME' ? 'SME' : i.ipo_type === 'Mainline' ? 'Mainboard' : null;
      if (!type) continue;
      // Closed rows omit bidding dates. Require another feed to establish the
      // same listing date and issue type before using these figures.
      const listingDate = validDate(i.listing_date) ? i.listing_date : null;
      if (closedListing && !listingDate) continue;
      if (!closedListing && (!validDate(i.open_date) || !validDate(i.close_date) ||
          i.open_date > i.close_date)) continue;
      const issueSizeCr = Number.isFinite(i.issue_size) && i.issue_size > 0 ?
        Math.round(i.issue_size / 100000) / 100 : null;
      rows.push({
        sourceId: source.id, url: source.url, name: i.company_name.trim(), type, listingDate, closedListing,
        openDate: closedListing ? null : i.open_date, closeDate: closedListing ? null : i.close_date,
        priceLower: closedListing ? null : i.from_issue_price,
        priceUpper: closedListing ? null : i.to_issue_price,
        issueSizeCr, lotSize: i.lot_size,
        subscription: Number.isFinite(i.total_subs) && i.total_subs >= 0 ? i.total_subs : null,
        subscriptionBasis: 'total',
      });
    }
  }
  if (Array.isArray(data?.listedIpo)) {
    for (const i of data.listedIpo) {
      if (!Number.isFinite(i?.dt_open) || !['SME', 'Mainline'].includes(i.ipo_type)) continue;
      rows.push({
        kind: 'listing', sourceId: source.id, name: i.company_name,
        type: i.ipo_type === 'SME' ? 'SME' : 'Mainboard', listingDate: i.listing_date,
        issuePrice: i.issue_price, listingPrice: i.dt_open,
      });
    }
  }
  return rows;
}

async function load() {
  const rows = parse(await fetchText(source.url));
  if (!rows.length) throw new Error('Moneycontrol returned no usable IPOs');
  return rows;
}

module.exports = { ...source, parse, load };
