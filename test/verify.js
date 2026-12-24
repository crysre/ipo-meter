#!/usr/bin/env node
'use strict';

/**
 * Data checks for the stored snapshot: the maths, the grouping rules and the
 * "never invent a value" rule. Run with `npm run verify`.
 */
const assert = require('assert');
const store = require('../lib/store');
const { validDate, parseCrores } = require('../lib/parse');
const { groupOf, todayIst } = require('../lib/derive');

const snapshot = store.readSnapshot();
if (!snapshot) {
  console.error('No snapshot at ' + store.SNAPSHOT_PATH + '. Run `npm run refresh` first.');
  process.exit(1);
}

const today = todayIst(new Date(snapshot.fetchedAt));
assert.strictEqual(snapshot.today, today, 'snapshot date must match fetch time in IST');
const ipos = snapshot.ipos;
let checks = 0;

function ok(label, fn) {
  try {
    fn();
    checks += 1;
  } catch (err) {
    console.error('FAIL ' + label + ': ' + err.message);
    process.exitCode = 1;
  }
}

ok('snapshot has IPOs', () => assert(ipos.length >= 1));

ok('every IPO has a name and a type', () => {
  for (const ipo of ipos) {
    assert(ipo.name && ipo.name.length > 2, 'missing name');
    assert(['Mainboard', 'SME'].includes(ipo.type), `bad type for ${ipo.name}`);
  }
});

ok('every IPO has an open and a close date', () => {
  for (const ipo of ipos) {
    assert(validDate(ipo.openDate) && validDate(ipo.closeDate), ipo.name);
    assert(ipo.openDate <= ipo.closeDate, ipo.name);
    if (ipo.listingDate) assert(validDate(ipo.listingDate) && ipo.closeDate < ipo.listingDate, ipo.name);
  }
});

ok('issue size labels match the stored crore amounts', () => {
  for (const ipo of ipos) {
    assert.strictEqual(parseCrores(ipo.issueSizeLabel), ipo.issueSizeCr, ipo.name);
    if (ipo.issueSizeCr !== null) assert(ipo.issueSizeCr > 0, ipo.name);
  }
});

ok('source conflicts show distinct voters and the selected value', () => {
  const sources = snapshot.sources.filter(s => s.ok).map(s => s.name);
  for (const ipo of ipos) {
    for (const { field, method, choices } of ipo.conflicts) {
      assert(choices.length > 1, ipo.name);
      const names = choices.flatMap(choice => choice.sources);
      assert.strictEqual(new Set(names).size, names.length, ipo.name);
      assert(names.every(name => sources.includes(name)), ipo.name);
      const votes = choices[0].sources.length;
      assert(choices.every(c => c.sources.length > 0 && c.sources.length <= votes), ipo.name);
      assert.strictEqual(method, votes * 2 > names.length ? 'majority' : 'tie', ipo.name);
      const value = field === 'dates' ? [ipo.openDate, ipo.closeDate] :
        field === 'priceBand' ? [ipo.priceLower, ipo.priceUpper] : ipo[field];
      assert.deepStrictEqual(value, choices[0].value, ipo.name + ': ' + field);
    }
  }
});

ok('GMP percent is GMP / upper band, one decimal', () => {
  for (const ipo of ipos) {
    if (ipo.gmp === null || !ipo.priceUpper) continue;
    const expected = Math.round((ipo.gmp / ipo.priceUpper) * 1000) / 10;
    assert.strictEqual(ipo.gmpPercent, expected, `${ipo.name}: ${ipo.gmpPercent} != ${expected}`);
  }
});

ok('estimated listing price is upper band + GMP', () => {
  for (const ipo of ipos) {
    if (ipo.gmp === null || !ipo.priceUpper) continue;
    const expected = Math.round((ipo.priceUpper + ipo.gmp) * 100) / 100;
    assert.strictEqual(ipo.estListing, expected, `${ipo.name}: ${ipo.estListing} != ${expected}`);
  }
});

ok('retail minimum is upper band x lot size x lots when computed', () => {
  for (const ipo of ipos) {
    if (ipo.retailBasis !== 'computed') continue;
    const expected = Math.round(ipo.priceUpper * 100) * ipo.retailLotSize * ipo.retailLots / 100;
    assert.strictEqual(ipo.retailMin, expected, `${ipo.name}: ${ipo.retailMin} != ${expected}`);
  }
});

ok('a source-stated retail minimum is consistent with the lot size', () => {
  for (const ipo of ipos) {
    if (ipo.retailBasis !== 'source') continue;
    assert(ipo.retailLotSize > 0 && Number.isInteger(ipo.retailLotSize));
    assert(ipo.retailLots > 0 && Number.isInteger(ipo.retailLots));
    assert.strictEqual(ipo.retailMin, Math.round(ipo.priceUpper * 100) * ipo.retailLotSize * ipo.retailLots / 100, `${ipo.name}: lot basis does not multiply out`);
  }
});

ok('no lot size is guessed: missing means null', () => {
  for (const ipo of ipos) {
    if (ipo.lotSize === null) {
      assert(ipo.retailMin === null, `${ipo.name}: retail minimum without a lot size`);
    }
  }
});

ok('groups follow the Asia/Kolkata date rules', () => {
  for (const ipo of ipos) {
    assert.strictEqual(ipo.group, groupOf(ipo, today), `${ipo.name}: group mismatch`);
  }
});

ok('group counts add up', () => {
  const counts = { live: 0, upcoming: 0, closed: 0, listed: 0 };
  ipos.forEach((ipo) => {
    counts[ipo.group] += 1;
  });
  assert.strictEqual(snapshot.counts.total, ipos.length);
  assert.strictEqual(counts.live + counts.upcoming + counts.closed + counts.listed, ipos.length);
  for (const key of Object.keys(counts)) {
    assert.strictEqual(snapshot.counts[key], counts[key], `${key} count mismatch`);
  }
});

ok('a live IPO is open today and not yet closed', () => {
  for (const ipo of ipos.filter((i) => i.group === 'live')) {
    assert(ipo.openDate <= today, `${ipo.name}: live but opens ${ipo.openDate}`);
    assert(ipo.closeDate >= today, `${ipo.name}: live but closed ${ipo.closeDate}`);
  }
});

ok('an upcoming IPO opens after today', () => {
  for (const ipo of ipos.filter((i) => i.group === 'upcoming')) {
    assert(ipo.openDate > today, `${ipo.name}: upcoming but opens ${ipo.openDate}`);
  }
});

ok('a closed IPO closed before today and has not listed', () => {
  for (const ipo of ipos.filter((i) => i.group === 'closed')) {
    assert(ipo.closeDate < today, `${ipo.name}: closed but closes ${ipo.closeDate}`);
    assert(!ipo.listingDate || ipo.listingDate >= today, `${ipo.name}: already listed`);
  }
});

ok('GMP readings come from successful sources', () => {
  const successful = new Set(snapshot.sources.filter(s => s.ok && s.count > 0).map(s => s.name));
  assert(successful.size > 0);
  for (const ipo of ipos) {
    for (const reading of ipo.gmpSources) assert(successful.has(reading.source), ipo.name);
  }
});

ok('each source appears once per IPO', () => {
  for (const ipo of ipos) {
    const names = ipo.gmpSources.map((s) => s.source);
    assert.strictEqual(new Set(names).size, names.length, `${ipo.name}: duplicate GMP source`);
  }
});

ok('the stored GMP is the median of the reported readings', () => {
  for (const ipo of ipos) {
    const values = ipo.gmpSources.map((s) => s.gmp).filter((v) => typeof v === 'number');
    if (!values.length) {
      assert.strictEqual(ipo.gmp, null);
      continue;
    }
    const usable = values.sort((a, b) => a - b);
    const mid = Math.floor(usable.length / 2);
    const expected = usable.length % 2 ? usable[mid] : (usable[mid - 1] + usable[mid]) / 2;
    assert.strictEqual(ipo.gmp, Math.round(expected * 100) / 100, `${ipo.name}: GMP ${ipo.gmp} != median ${expected}`);
  }
});

ok('only GMP rupees are stored, never a source percentage', () => {
  for (const ipo of ipos) {
    for (const source of ipo.gmpSources) {
      assert.strictEqual(typeof source.gmp, 'number', `${ipo.name}: GMP source value is not a number`);
    }
  }
});

if (!process.exitCode) {
  console.log(`All ${checks} checks passed for ${ipos.length} IPOs ` +
    `(live ${snapshot.counts.live}, upcoming ${snapshot.counts.upcoming}, closed ${snapshot.counts.closed}).`);
}
