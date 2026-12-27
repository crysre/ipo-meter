'use strict';

const assert = require('assert');
const { validDate, parseCrores } = require('./parse');
const { groupOf, todayIst } = require('./derive');
const { fixed } = require('./official');
const nse = require('./adapters/nse');
const filings = require('../data/official-filings.json');
const { buildListings, sameIssue, withProof } = require('./listings');

// The scheduled function and the GitHub backup enforce the same checks before publishing.
function validate(snapshot) {
  const today = todayIst(new Date(snapshot.fetchedAt));
  assert.strictEqual(snapshot.today, today, 'snapshot date must match fetch time in IST');
  const ipos = snapshot.ipos;
  const listings = snapshot.listings ?? [];
  let checks = 0;

  function ok(label, fn) {
    try {
      fn();
      checks += 1;
    } catch (err) {
      throw new Error('FAIL ' + label + ': ' + err.message, { cause: err });
    }
  }

  ok('snapshot has IPOs', () => assert(ipos.length + listings.length >= 1));

  ok('listing gains are unique, recent and reproducible from reported price pairs', () => {
    assert(Array.isArray(listings));
    const reports = [];
    for (const item of listings) {
      assert(!ipos.some(ipo => sameIssue(ipo, item)), item.name);
      for (const report of item.reports) {
        reports.push({ kind: 'listing', name: item.name, type: item.type, symbol: item.symbol,
          listingDate: item.listingDate, ...report });
      }
    }
    const rebuilt = buildListings(reports, [], today).map((item, index) =>
      withProof(item, listings[index]?.proof, snapshot.fetchedAt));
    assert.deepStrictEqual(listings, rebuilt);
  });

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

  function fieldValue(ipo, field) {
    if (field === 'dates') return [ipo.openDate, ipo.closeDate];
    if (field === 'priceBand') return [ipo.priceLower, ipo.priceUpper];
    return ipo[field];
  }

  ok('verified terms have current or saved evidence for this IPO', () => {
    for (const ipo of ipos) {
      for (const [field, check] of Object.entries(ipo.checks)) {
        const label = ipo.name + ' ' + field;
        assert(['verified', 'cross-checked', 'unconfirmed'].includes(check.status), label);
        assert(check.sources.length && new Set(check.sources).size === check.sources.length, label);
        if (check.status === 'cross-checked') assert(check.sources.length >= 2, label);
        if (check.status !== 'verified') {
          assert(!check.proof, label);
          continue;
        }
        const proof = check.proof;
        assert(proof && check.sources[0] === proof.source && /^https:\/\//.test(proof.url), label);
        assert.deepStrictEqual(fieldValue(ipo, field), proof.value, label);
        if (field === 'subscription') {
          assert.strictEqual(proof.source, 'NSE', label);
          assert.strictEqual(proof.url, nse.page(ipo), label);
          assert.strictEqual(proof.basis, 'consolidated', label);
          assert.strictEqual(proof.checkedAt, snapshot.fetchedAt, label);
          assert(proof.offered > 0 && Math.abs(proof.bids / proof.offered - proof.value) <= 0.0051, label);
          assert(proof.asOf.slice(0, 10) >= ipo.openDate && proof.asOf.slice(0, 10) <= ipo.closeDate, label);
          assert(Date.parse(proof.asOf) <= Date.parse(snapshot.fetchedAt), label);
          continue;
        }
        assert(fixed[field]?.(proof.value), label);
        if (proof.source === 'NSE') {
          const record = snapshot.officialRecords.find(r => r.key === ipo.key);
          assert(record && (!ipo.symbol || record.symbol === ipo.symbol), label);
          assert.strictEqual(proof.url, nse.page(record), label);
          assert(Date.parse(proof.checkedAt) <= Date.parse(snapshot.fetchedAt), label);
          assert.deepStrictEqual(record.terms[field], proof, label);
        } else {
          const filing = filings.find(f => f.key === ipo.key && f.url === proof.url &&
            f.source === proof.source && f.published === proof.published);
          assert(filing && (!ipo.symbol || filing.symbol === ipo.symbol), label);
          assert.deepStrictEqual(filing.fields[field], proof.value, label);
        }
      }
      for (const field of ['dates', 'issueSizeCr', 'lotSize', 'listingDate', 'subscription', 'gmp']) {
        if (fieldValue(ipo, field) != null) assert(ipo.checks[field], ipo.name + ' ' + field);
      }
      assert(!ipo.checks.gmp?.proof, ipo.name);
      if (ipo.group === 'upcoming') assert.strictEqual(ipo.subscription, null, ipo.name);
    }
    for (const record of snapshot.officialRecords) {
      for (const [field, proof] of Object.entries(record.terms)) {
        assert(fixed[field]?.(proof.value) && proof.source === 'NSE', record.key);
      }
    }
  });

  ok('source conflicts show distinct voters and the selected value', () => {
    const sources = snapshot.sources.filter(s => s.ok).map(s => s.name);
    for (const ipo of ipos) {
      for (const { field, method, choices } of ipo.conflicts) {
        assert(choices.length > 1, ipo.name);
        const names = choices.flatMap(choice => choice.sources);
        assert.strictEqual(new Set(names).size, names.length, ipo.name);
        const check = ipo.checks[field];
        assert.deepStrictEqual(check.sources, choices[0].sources, ipo.name);
        assert(names.every(name => sources.includes(name) || name === check.proof?.source), ipo.name);
        assert(choices.every(c => c.sources.length > 0), ipo.name);
        if (method === 'official') {
          assert.strictEqual(check.status, 'verified', ipo.name);
        } else if (method === 'secondary') {
          assert.strictEqual(check.status, 'cross-checked', ipo.name);
          assert.deepStrictEqual(choices[0].sources, ['5paisa.com', 'Moneycontrol'], ipo.name);
          assert.deepStrictEqual(choices.map(c => c.sources.length), [2, 1, 1], ipo.name);
        } else if (method === 'untimed') {
          assert.strictEqual(field, 'subscription', ipo.name);
          assert.strictEqual(check.status, 'unconfirmed', ipo.name);
        } else {
          const votes = choices[0].sources.length;
          assert(choices.every(c => c.sources.length <= votes), ipo.name);
          assert.strictEqual(method, votes * 2 > names.length ? 'majority' : 'tie', ipo.name);
          assert.strictEqual(check.status, method === 'majority' ? 'cross-checked' : 'unconfirmed', ipo.name);
        }
        assert.deepStrictEqual(fieldValue(ipo, field), choices[0].value, ipo.name + ': ' + field);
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
    const counts = { live: 0, upcoming: 0, closed: 0, listed: listings.length };
    ipos.forEach((ipo) => {
      counts[ipo.group] += 1;
    });
    assert.strictEqual(snapshot.counts.total, ipos.length + listings.length);
    assert.strictEqual(counts.live + counts.upcoming + counts.closed + counts.listed, snapshot.counts.total);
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
  return checks;
}

module.exports = { validate };
