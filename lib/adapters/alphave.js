'use strict';

const { fetchText } = require('../fetchHtml');
const P = require('../parse');

const SOURCE = {
  id: 'alphave',
  name: 'alphave.in',
  url: 'https://www.alphave.in/ipo',
};

/**
 * alphave.in renders one table of every tracked issue (open, upcoming, recently
 * closed). It is the most complete source: bidding dates, listing date, lot
 * basis, price band, GMP with the time it was recorded, and subscription.
 */
async function load() {
  const html = await fetchText(SOURCE.url, { timeoutMs: 25000 });
  const rows = parse(html);
  if (rows.length < 3) throw new Error(`alphave.in parsed only ${rows.length} IPOs`);
  return rows;
}

function cellsOf(row) {
  const cells = [];
  const re = /<td\b[^>]*>([\s\S]*?)<\/td>/g;
  let m;
  while ((m = re.exec(row)) !== null) cells.push(m[1]);
  return cells;
}

function parse(html) {
  const tableStart = html.indexOf('<table class="ia-table">');
  if (tableStart === -1) throw new Error('alphave.in table not found');
  const tbodyStart = html.indexOf('<tbody>', tableStart);
  const tbodyEnd = html.indexOf('</tbody>', tbodyStart);
  if (tbodyStart === -1 || tbodyEnd === -1) throw new Error('alphave.in table body not found');
  const body = html.slice(tbodyStart, tbodyEnd);

  const today = new Date().toISOString().slice(0, 10);
  const out = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/g;
  let m;
  while ((m = rowRe.exec(body)) !== null) {
    const row = m[1];
    const name = P.firstMatchText(row, /<a class="ia-co-link"[^>]*>([\s\S]*?)<\/a>/);
    if (!name) continue;
    const cells = cellsOf(row);
    if (cells.length < 6) continue;

    const typeRaw = P.firstMatchText(row, /<span class="ia-chip[^"]*">([\s\S]*?)<\/span>/);
    const type = /sme/i.test(typeRaw) ? 'SME' : 'Mainboard';

    const symbolRaw = P.firstMatchText(row, /<div class="ia-co-sub">([\s\S]*?)<\/div>/);
    const symbol = symbolRaw.split('\u00b7')[0].trim();

    const datesRaw = P.text(cells[1]);
    const dateTokens = datesRaw.match(/(\d{1,2}\s+[A-Za-z]{3,9})/g) || [];
    const openDate = dateTokens[0] ? P.resolveYear(P.parseDayMonth(dateTokens[0]), today) : null;
    const closeDate = dateTokens[1] ? P.resolveYear(P.parseDayMonth(dateTokens[1]), today) : null;

    const listingRaw = P.text(cells[1]);
    const listingToken = /Lists\s+(\d{1,2}\s+[A-Za-z]{3,9}(?:\s+\d{4})?)/i.exec(listingRaw);
    const listingDate = listingToken
      ? P.resolveYear(P.parseDayMonth(listingToken[1]), today)
      : null;

    const band = P.parsePriceBand(P.firstMatchText(cells[2], /<span class="ia-mono">([\s\S]*?)<\/span>/));
    const minimumCell = P.firstMatchText(cells[3], /<span class="ia-mono">([\s\S]*?)<\/span>/);
    const statedMinimum = minimumCell ? P.parseRupees(minimumCell) : null;
    const lotBasis = P.parseLotBasis(P.firstMatchText(cells[3], /<span class="ia-cell-sub">([\s\S]*?)<\/span>/));

    const sizeCell = P.text(cells[4]);
    const issueSizeLabel = sizeCell && sizeCell !== '\u2014' ? sizeCell : null;
    const issueSizeCr = P.parseCrores(issueSizeLabel);

    const gmpRaw = P.firstMatchText(cells[5], /<span class="ia-gmp-v">([\s\S]*?)<\/span>/);
    const gmp = gmpRaw && gmpRaw !== '\u2014' ? P.parseRupees(gmpRaw) : null;

    const subscription = cells[6]
      ? P.parseMultiple(P.firstMatchText(cells[6], /<span class="ia-sub-x">([\s\S]*?)<\/span>/))
      : null;

    out.push({
      sourceId: SOURCE.id,
      name,
      type,
      symbol: symbol || null,
      priceLower: band.lower,
      priceUpper: band.upper,
      lotSize: lotBasis ? lotBasis.lotSize : null,
      minLots: lotBasis ? lotBasis.lots : null,
      statedMinimum,
      issueSizeCr,
      issueSizeLabel,
      subscription,
      openDate,
      closeDate,
      listingDate,
      gmp,
      exchange: null,
      url: SOURCE.url,
    });
  }
  return out;
}

module.exports = { ...SOURCE, load, parse };
