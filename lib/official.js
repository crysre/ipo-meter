'use strict';

const P = require('./parse');
const { addDays, todayIst } = require('./derive');
const nse = require('./adapters/nse');
const filings = require('../data/official-filings.json');

const positive = n => Number.isFinite(n) && n > 0;
const pair = (v, valid) => Array.isArray(v) && v.length === 2 && v.every(valid) && v[0] <= v[1];
const fixed = {
  dates: v => pair(v, P.validDate),
  priceBand: v => pair(v, positive),
  issueSizeCr: positive,
  lotSize: v => Number.isSafeInteger(v) && v > 0,
};

function sameIssue(ipo, record, dates) {
  return ipo.key === record.key && (!ipo.symbol || ipo.symbol === record.symbol) &&
    fixed.dates(dates) && Math.abs(Date.parse(ipo.openDate) - Date.parse(dates[0])) <= 30 * 86400000;
}

// Persist only fixed terms, each with its own evidence. Missing issues may
// return on the next refresh. The cache can never create a listing by itself.
function reconcile(ipos, previous, results, now, reviewed = filings) {
  const today = todayIst(now);
  const checkedAt = now.toISOString();
  const records = new Map();
  const evidence = new Map();
  for (const record of previous?.officialRecords || []) {
    const dates = record.terms?.dates?.value;
    if (!fixed.dates(dates) || dates[1] < addDays(today, -30)) continue;
    const terms = {};
    for (const [field, valid] of Object.entries(fixed)) {
      const term = record.terms[field];
      if (term?.source === 'NSE' && valid(term.value) && term.url === nse.page(record) &&
          Date.parse(term.checkedAt) <= now.getTime()) terms[field] = term;
    }
    if (terms.dates) records.set(record.key, { ...record, terms });
  }

  for (const ipo of ipos) {
    const old = records.get(ipo.key);
    const matched = old && sameIssue(ipo, old, old.terms.dates.value);
    const terms = matched ? { ...old.terms } : {};
    const fresh = results.get(ipo.key);
    if (fresh) {
      for (const [field, valid] of Object.entries(fixed)) {
        const value = fresh.fields[field];
        if (valid(value)) terms[field] = { value, source: 'NSE', url: fresh.url, checkedAt };
      }
      records.set(ipo.key, { key: ipo.key, symbol: ipo.symbol, type: ipo.type, terms: { ...terms } });
      if (fresh.subscription) {
        terms.subscription = { ...fresh.subscription, source: 'NSE', url: fresh.url, checkedAt };
      }
    }
    // Reviewed filings stay in version control. New amendments take precedence
    // over older documents. Never import a subscription or a GMP from this file.
    for (const filing of reviewed) {
      if (!sameIssue(ipo, filing, filing.fields?.dates) || !P.validDate(filing.published) ||
          filing.published > today || !/^https:\/\//.test(filing.url)) continue;
      for (const [field, valid] of Object.entries(fixed)) {
        const value = filing.fields[field];
        const current = terms[field];
        if (!valid(value) || (current && (current.published || todayIst(new Date(current.checkedAt))) >= filing.published)) continue;
        terms[field] = { value, source: filing.source, url: filing.url, published: filing.published };
      }
    }
    evidence.set(ipo.key, terms);
  }
  return { evidence, officialRecords: [...records.values()] };
}

module.exports = { reconcile, fixed };
