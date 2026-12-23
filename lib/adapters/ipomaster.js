'use strict';

const { fetchText } = require('../fetchHtml');
const P = require('../parse');

const SOURCE = {
  id: 'ipomaster',
  name: 'ipomaster.net',
  url: 'https://ipomaster.net/',
};

/**
 * ipomaster.net lists mainboard and SME issues in separate tables. It adds the
 * exchange, an exact issue size and its own GMP (used to cross-check
 * alphave.in), and it is the only source that lists some SME issues.
 */
async function load() {
  const html = await fetchText(SOURCE.url, { timeoutMs: 25000 });
  const rows = parse(html);
  if (rows.length < 3) throw new Error(`ipomaster.net parsed only ${rows.length} IPOs`);
  return rows;
}

function parse(html) {
  const today = new Date().toISOString().slice(0, 10);
  const out = [];
  const seen = new Set();
  const tableRe = /<table class="([^"]*)"/g;
  let m;
  while ((m = tableRe.exec(html)) !== null) {
    const start = m.index;
    const end = html.indexOf('</table>', start);
    const tableHtml = html.slice(start, end === -1 ? html.length : end);
    // Only the two issue tables carry a lot size and a minimum investment.
    if (!/Min\. investment/i.test(tableHtml) || !/>\s*Lot\s*</i.test(tableHtml)) continue;

    const before = P.text(html.slice(Math.max(0, start - 4000), start));
    const headingMatches = before.match(/(mainboard|sme)\s+ipos/gi);
    const heading = headingMatches ? headingMatches[headingMatches.length - 1] : '';
    const type = /sme/i.test(heading) ? 'SME' : 'Mainboard';

    for (const row of parseTable(tableHtml, type, today)) {
      if (seen.has(row.key)) continue;
      seen.add(row.key);
      out.push(row);
    }
  }
  return out;
}

function parseTable(tableHtml, type, today) {
  const out = [];
  const chunks = tableHtml.split(/<tr\b/).slice(1);
  for (const chunk of chunks) {
    const nameMatch = /<a href="https:\/\/ipomaster\.net\/ipos?\/[^"]*"[^>]*>([\s\S]*?)<\/a>/.exec(chunk);
    if (!nameMatch) continue;
    const name = P.text(nameMatch[1]);
    if (!name) continue;

    const exchangeRaw = P.firstMatchText(chunk, /<span class="block text-xs text-slate-500">([\s\S]*?)<\/span>/);
    const exchange = exchangeRaw ? exchangeRaw.replace(/\s*&\s*/g, ' & ').trim() : null;

    const cells = [];
    const cellRe = /<td\b[^>]*>([\s\S]*?)<\/td>/g;
    let c;
    while ((c = cellRe.exec(chunk)) !== null) cells.push(c[1]);

    const datesRaw = P.text(cells[0] || '');
    const dateTokens = datesRaw.match(/(\d{1,2}\s+[A-Za-z]{3,9})/g) || [];
    const openDate = dateTokens[0] ? P.resolveYear(P.parseDayMonth(dateTokens[0]), today) : null;
    const closeDate = dateTokens[1] ? P.resolveYear(P.parseDayMonth(dateTokens[1]), today) : null;

    const band = P.parsePriceBand(P.text(cells[1] || ''));
    const lotSize = P.parseRupees(P.text(cells[2] || ''));
    const statedMinimum = P.parseRupees(P.text(cells[3] || ''));
    const gmp = P.parseRupees(P.text(cells[4] || ''));
    const subscription = P.parseMultiple(P.text(cells[5] || ''));
    const issueSizeLabel = P.text(cells[6] || '');
    const issueSizeCr = P.parseCrores(issueSizeLabel);

    out.push({
      key: P.nameKey(name),
      sourceId: SOURCE.id,
      name,
      type,
      symbol: null,
      priceLower: band.lower,
      priceUpper: band.upper,
      lotSize: Number.isFinite(lotSize) && lotSize > 0 ? lotSize : null,
      minLots: null,
      statedMinimum,
      issueSizeCr,
      issueSizeLabel: issueSizeCr ? issueSizeLabel : null,
      subscription,
      openDate,
      closeDate,
      listingDate: null,
      gmp,
      exchange,
      url: SOURCE.url,
    });
  }
  return out;
}

module.exports = { ...SOURCE, load, parse };
