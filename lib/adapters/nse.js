'use strict';

const { fetchText } = require('../fetchHtml');
const P = require('../parse');
const { todayIst } = require('../derive');

const origin = 'https://www.nseindia.in';
const hosts = [origin, 'https://www.nseindia.com'];
const source = { id: 'nse', name: 'NSE', url: origin + '/market-data/all-upcoming-issues-ipo' };
const symbolPattern = /^[A-Z0-9][A-Z0-9&-]{0,24}$/;

function series(ipo) {
  if (/\binvit\b/i.test(ipo.name) || ipo.key.endsWith('invit')) return 'INVIT';
  return ipo.type === 'SME' ? 'SME' : 'EQ';
}

function page(ipo) {
  return origin + '/market-data/issue-information?series=' + series(ipo) +
    '&symbol=' + encodeURIComponent(ipo.symbol);
}

function date(text) {
  const m = /^(\d{1,2})(?:st|nd|rd|th)?[- ]([a-z]+)[- ](\d{4})$/i.exec(text);
  if (!m) return null;
  const value = P.isoDate(m[3], P.monthNumber(m[2]), Number(m[1]));
  return P.validDate(value) ? value : null;
}

function timestamp(text) {
  const m = /^Updated as on (.+?) (?:at )?(\d\d?):(\d\d)(?::(\d\d))?(?: hrs)?$/i.exec(text);
  if (!m || !date(m[1]) || +m[2] > 23 || +m[3] > 59 || +(m[4] || 0) > 59) return null;
  return date(m[1]) + 'T' + m[2].padStart(2, '0') + ':' + m[3] + ':' + (m[4] || '00') + '+05:30';
}

// Only the consolidated Total is comparable. bidDetails is NSE-only, and
// category rows, indicative demand and placeholder 0/0 values are unsuitable.
function consolidated(data, symbol, [open, close], now) {
  if (!Array.isArray(data?.dataList) || (data.symbol && data.symbol !== symbol)) return null;
  const asOf = timestamp(data.updateTime);
  if (!asOf || Date.parse(asOf) > now.getTime()) return null;
  const day = asOf.slice(0, 10);
  if (day < open || day > close) return null;
  const closing = day === close && asOf.slice(11, 16) >= '17:00';
  if (!closing && (day !== todayIst(now) || now - Date.parse(asOf) > 3600000)) return null;

  const totals = data.dataList.filter(row => row?.category === 'Total');
  if (totals.length !== 1) return null;
  const number = v => /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(v) ? Number(v) : NaN;
  const offered = number(totals[0].noOfShareOffered);
  const bids = number(totals[0].noOfSharesBid);
  const value = number(totals[0].noOfTotalMeant);
  if (!Number.isSafeInteger(offered) || offered <= 0 || !Number.isSafeInteger(bids) || bids < 0 ||
      !Number.isFinite(value) || Math.abs(bids / offered - value) > 0.005) return null;
  return { value: Math.round(value * 100) / 100, asOf, basis: 'consolidated', offered, bids };
}

// Require an explicit amount for every component. Share counts, anchor
// allocations and reservations are not additional amounts in crores.
function sizeCr(text) {
  const description = text.replace(/"/g, '').replace(/\s*\(including [^()]*\)\s*\.?$/i, '')
    .replace(/\.$/, '').trim();
  const m = /^initial public offer(?:ing)? comprising of (.+)$/i.exec(description);
  if (!m) return null;
  const parts = m[1].split(/ and (?:an )?/i);
  const amounts = new Map();
  for (const part of parts) {
    const component = /^(fresh issue|offer for sale) (?:aggregating |of )?up to Rs\. ?([\d,]+(?:\.\d+)?) million$/i.exec(part);
    if (!component) return null;
    const kind = component[1].toLowerCase();
    const amount = Number(component[2].replace(/,/g, ''));
    if (amounts.has(kind) || !(amount > 0 && Number.isFinite(amount))) return null;
    amounts.set(kind, amount);
  }
  return Math.round([...amounts.values()].reduce((sum, x) => sum + x, 0) * 10) / 100;
}

function parse(payload, ipo, now) {
  const rows = payload?.issueInfo?.dataList;
  if (!Array.isArray(rows)) return null;
  const get = title => P.text(rows.find(row => row?.title === title)?.value);
  if (!symbolPattern.test(ipo.symbol) || get('Symbol') !== ipo.symbol || !P.validDate(ipo.openDate)) return null;
  // Some SME responses omit the company heading. In that case require the
  // exact issue period as well as the symbol.
  const heading = rows[0]?.title;
  if (heading && P.nameKey(heading) !== ipo.key) return null;
  const dates = get('Issue Period').split(/ to /i).map(date);
  if (dates.length !== 2 || !dates.every(Boolean) || dates[0] > dates[1] ||
      Math.abs(Date.parse(dates[0]) - Date.parse(ipo.openDate)) > 30 * 86400000 ||
      (!heading && (dates[0] !== ipo.openDate || dates[1] !== ipo.closeDate))) return null;

  const fields = { dates };
  const price = get('Price Range').replace(/\/-/g, '').replace(/,/g, '');
  const band = /^Rs\. *(\d+(?:\.\d+)?) to Rs\. *(\d+(?:\.\d+)?)(?: per equity shares?)?$/i.exec(price);
  if (band && +band[1] > 0 && +band[2] >= +band[1] && Number.isFinite(+band[2])) {
    fields.priceBand = [+band[1], +band[2]];
  }
  const lot = /^([\d,]+) (?:equity shares?|units?)(?: and in multiples thereof)?$/i.exec(get('Bid Lot') || get('Lot Size'));
  const size = lot && Number(lot[1].replace(/,/g, ''));
  if (Number.isSafeInteger(size) && size > 0) fields.lotSize = size;
  const issueSizeCr = sizeCr(get('Issue Size'));
  if (issueSizeCr) fields.issueSizeCr = issueSizeCr;
  return {
    fields, url: page(ipo),
    subscription: consolidated(payload.activeCat, ipo.symbol, dates, now),
  };
}

async function load(ipos, now, request = fetchText) {
  const queue = ipos.filter(ipo => symbolPattern.test(ipo.symbol) &&
    (!ipo.exchange || /\bNSE\b/i.test(ipo.exchange)));
  const attempted = queue.length;
  const results = new Map();
  let errors = 0;
  async function worker() {
    while (queue.length) {
      const ipo = queue.shift();
      const path = '/api/ipo-detail?symbol=' + encodeURIComponent(ipo.symbol) + '&series=' + series(ipo);
      // Both hosts publish the same exchange feed. Failover never adds a vote.
      for (const host of hosts) {
        try {
          const data = JSON.parse(await request(host + path, { timeoutMs: 9000, redirects: 0 }));
          const result = parse(data, ipo, now);
          if (result) results.set(ipo.key, result);
          break;
        } catch {
          if (host === hosts.at(-1)) errors++;
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, attempted) }, worker));
  return { results, status: attempted ? { ...source, attempted, count: results.size,
    ok: results.size > 0, errors, partial: results.size < attempted } : null };
}

module.exports = { load, parse, page, consolidated, sizeCr };
