'use strict';

const { nameKey, validDate } = require('./parse');
const { addDays } = require('./derive');

const priority = ['groww', 'fivepaisa', 'moneycontrol'];
const DAYS = 30;

function paise(value) {
  if (!Number.isFinite(value) || value <= 0) return null;
  const n = Math.round(value * 100);
  return n > 0 && Number.isSafeInteger(n) && Math.abs(n / 100 - value) < 1e-8 ? n : null;
}

// Calculate from the actual issue and opening prices. Closing prices, current
// quotes, price bands and GMP estimates never enter this calculation.
function gainPercent(issuePrice, listingPrice) {
  const issue = paise(issuePrice);
  const open = paise(listingPrice);
  if (!issue || !open) return null;
  const points = Math.round(Math.abs(open - issue) * 10000 / issue);
  return points ? Math.sign(open - issue) * points / 100 : 0;
}

function sameIssue(a, b) {
  return a.listingDate === b.listingDate &&
    (a.key === b.key || Boolean(a.symbol && a.symbol === b.symbol));
}

function buildListings(rows, previous, today) {
  const start = addDays(today, 1 - DAYS);
  const inWindow = date => validDate(date) && date >= start && date <= today;
  const groups = [];
  // Prefer the full listing feed on ties. Only matching price pairs can
  // corroborate a result, and a source cannot count twice.
  for (const sourceId of priority) {
    for (const row of rows) {
      if (row.kind !== 'listing' || row.sourceId !== sourceId || !inWindow(row.listingDate) ||
          typeof row.name !== 'string' || !nameKey(row.name) || !['Mainboard', 'SME'].includes(row.type) ||
          gainPercent(row.issuePrice, row.listingPrice) === null) continue;
      const key = nameKey(row.name);
      const symbol = typeof row.symbol === 'string' ? row.symbol.trim().toUpperCase() : null;
      const identity = { key, symbol, listingDate: row.listingDate };
      let group = groups.find(g => sameIssue(g, identity));
      if (!group) {
        group = { ...identity, name: row.name.trim(), type: row.type, reports: [] };
        groups.push(group);
      }
      if (group.reports.some(r => r.sourceId === sourceId)) continue;
      group.reports.push({ sourceId, issuePrice: row.issuePrice, listingPrice: row.listingPrice });
    }
  }
  for (const group of groups) {
    const { reports } = group;
    const votes = r => reports.filter(other => other.issuePrice === r.issuePrice &&
      other.listingPrice === r.listingPrice).length;
    const best = reports.reduce((a, b) => votes(b) > votes(a) ? b : a);
    group.issuePrice = best.issuePrice;
    group.listingPrice = best.listingPrice;
    group.gainPercent = gainPercent(best.issuePrice, best.listingPrice);
    group.status = votes(best) >= 2 ? 'cross-checked' : 'unconfirmed';
  }
  // Keep previously reported debuts when a feed drops a row or goes offline.
  // Fresh reports replace history and never vote against a cached copy.
  for (const old of previous || []) {
    if (inWindow(old.listingDate) && !groups.some(g => sameIssue(g, old))) groups.push(old);
  }
  return groups.sort((a, b) => b.listingDate.localeCompare(a.listingDate) || a.name.localeCompare(b.name));
}

module.exports = { buildListings, sameIssue, gainPercent, DAYS, priority };
