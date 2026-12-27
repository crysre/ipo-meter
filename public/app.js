'use strict';

/* IPO Chart - reads the stored snapshot only, never scrapes. */
(function () {
  var REFRESH_HOURS = 4;
  var IST = 'Asia/Kolkata';

  var state = {
    snapshot: null,
    tab: window.location && window.location.hash === '#listing-gains' ? 'listed' : 'live',
    query: '',
    sort: 'gmp',
    busy: false,
  };

  var el = {
    list: document.getElementById('list'),
    empty: document.getElementById('empty'),
    search: document.getElementById('search'),
    sort: document.getElementById('sort'),
    listingSort: document.getElementById('listing-sort'),
    listingNote: document.getElementById('listing-note'),
    liveLabel: document.getElementById('live-label'),
    closingLabel: document.getElementById('closing-label'),
    highLabel: document.getElementById('high-label'),
    refresh: document.getElementById('refresh-btn'),
    theme: document.getElementById('theme-toggle'),
    toast: document.getElementById('toast'),
    updated: document.getElementById('updated'),
    sumLive: document.getElementById('sum-live'),
    sumClosing: document.getElementById('sum-closing'),
    sumClosingNames: document.getElementById('sum-closing-names'),
    sumHigh: document.getElementById('sum-high'),
    sumHighName: document.getElementById('sum-high-name'),
    tabs: Array.prototype.slice.call(document.querySelectorAll('.tab')),
  };

  var inr0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
  var inr2 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /* ------------------------------------------------------------ helpers -- */

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function todayIst() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: IST,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }

  function dateLabel(iso) {
    if (!iso) return 'Not available';
    var parts = String(iso).split('-');
    if (parts.length !== 3) return 'Not available';
    var month = MONTHS[parseInt(parts[1], 10) - 1];
    if (!month) return 'Not available';
    return parseInt(parts[2], 10) + ' ' + month + ' ' + parts[0];
  }

  function shortDate(iso) {
    if (!iso) return null;
    var parts = String(iso).split('-');
    if (parts.length !== 3) return null;
    var month = MONTHS[parseInt(parts[1], 10) - 1];
    if (!month) return null;
    return parseInt(parts[2], 10) + ' ' + month;
  }

  /* Whole rupees when the amount is whole, paise when it is not. */
  function money(amount) {
    if (amount === null || amount === undefined || !isFinite(amount)) return 'Not available';
    var abs = Math.abs(amount);
    var whole = Math.round(abs * 100) % 100 === 0;
    var body = whole ? inr0.format(abs) : abs.toFixed(2);
    return (amount < 0 ? '-₹' : '₹') + body;
  }

  function percentLabel(pct) {
    if (pct === null || pct === undefined || !isFinite(pct)) return null;
    if (Math.round(pct * 10) === 0) return '0%';
    var sign = pct > 0 ? '+' : '';
    return sign + pct.toFixed(1) + '%';
  }

  function priceBand(ipo) {
    if (ipo.priceLower === null && ipo.priceUpper === null) return 'Not available';
    if (ipo.priceLower !== null && ipo.priceUpper !== null && ipo.priceLower !== ipo.priceUpper) {
      return money(ipo.priceLower) + ' – ' + money(ipo.priceUpper);
    }
    var single = ipo.priceUpper !== null ? ipo.priceUpper : ipo.priceLower;
    return single === null ? 'Not available' : money(single);
  }

  function subscriptionLabel(value) {
    if (value === null || value === undefined || !isFinite(value)) return 'Not available';
    return (Math.round(value * 100) / 100).toFixed(2) + '×';
  }

  var fieldLabels = {
    dates: 'Bidding dates', issueSizeCr: 'Issue size', listingDate: 'Listing date',
    priceBand: 'Price band', priceUpper: 'Upper price', subscription: 'Subscription',
    type: 'IPO type', lotSize: 'Lot size', minLots: 'Minimum lots', retailMin: 'Retail minimum',
    exchange: 'Exchange', gmp: 'GMP',
  };

  function sourceValue(field, value) {
    switch (field) {
      case 'dates': return value.map(dateLabel).join(' – ');
      case 'listingDate': return dateLabel(value);
      case 'priceBand': return value.map(money).join(' – ');
      case 'priceUpper':
      case 'retailMin': return money(value);
      case 'issueSizeCr': return money(value) + ' Cr';
      case 'subscription': return subscriptionLabel(value);
      default: return String(value);
    }
  }

  var statuses = { verified: 'Verified', 'cross-checked': 'Cross-checked', unconfirmed: 'Unconfirmed' };

  function badge(check, label) {
    if (!check || !statuses[check.status]) return '';
    return '<span class="confidence ' + esc(check.status) + '">' + esc(label || statuses[check.status]) + '</span>';
  }

  function proofLink(proof) {
    var label = esc(proof.source);
    if (/^https:\/\//.test(proof.url)) {
      label = '<a href="' + esc(proof.url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
    }
    if (proof.published) return label + ' · dated ' + esc(dateLabel(proof.published));
    var when = new Date(proof.asOf || proof.checkedAt).toLocaleString('en-IN', {
      timeZone: IST, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
    return label + (proof.asOf ? ' · consolidated total as of ' : ' · checked ') + esc(when) + ' IST';
  }

  function sourceComparison(ipo) {
    var checks = ipo.checks || {};
    var conflicts = ipo.conflicts || [];
    var disputed = conflicts.filter(function (item) { return item.method === 'tie' || item.method === 'untimed'; });
    var labels = disputed.map(function (item) { return fieldLabels[item.field]; });
    var summary = 'Source checks' + (labels.length ? ' · No consensus on ' + labels.join(', ').toLowerCase() : '');
    var fields = Object.keys(checks);
    if (!fields.length) fields = conflicts.map(function (item) { return item.field; });
    if (!fields.length) return '';
    return '<details class="comparison"><summary>' + esc(summary) + '</summary>' +
      fields.map(function (field) {
        var check = checks[field];
        var item = conflicts.find(function (c) { return c.field === field; });
        var html = '<p><strong>' + esc(fieldLabels[field]) + '</strong> ' + badge(check) + '</p>';
        if (check && check.proof) html += '<div>' + proofLink(check.proof) + '</div>';
        if (field === 'gmp') return html + '<div>' + esc(ipo.gmpMethod) + ' · ' + ipo.gmpSources.map(function (r) {
          return esc(r.source) + ' ' + money(r.gmp);
        }).join(' · ') + '</div>';
        if (!item) return html + (check.proof ? '' : '<div>' + esc(check.sources.join(', ')) + '</div>');
        var notes = { official: 'Official record used', majority: 'Majority used',
          secondary: '5paisa and Moneycontrol agree. The other two sources differ.',
          tie: 'No majority. Showing the highest-priority source.', untimed: 'Update times unavailable. Showing the highest-priority source.' };
        return html + '<div>' + esc(notes[item.method]) + '</div>' + item.choices.map(function (choice, index) {
          return '<div>' + (index === 0 ? 'Shown · ' : '') + esc(sourceValue(field, choice.value)) +
            ' · ' + esc(choice.sources.join(', ')) + '</div>';
        }).join('');
      }).join('') + '</details>';
  }

  /* Same grouping rules as the server: live, upcoming, closed, listed. */
  function groupOf(ipo, today) {
    var open = ipo.openDate || null;
    var close = ipo.closeDate || null;
    var listing = ipo.listingDate || null;
    if (listing && listing < today) return 'listed';
    if (open && open > today) return 'upcoming';
    if (close && close < today) return 'closed';
    if (open && open <= today && (!close || close >= today)) return 'live';
    if (close && close >= today) return 'live';
    return 'closed';
  }

  function activeIpos() {
    if (!state.snapshot) return [];
    var today = todayIst();
    return state.snapshot.ipos
      .map(function (ipo) {
        return Object.assign({}, ipo, { group: groupOf(ipo, today) });
      })
      .filter(function (ipo) {
        return ipo.group !== 'listed';
      });
  }

  function byNullsLast(getValue, direction) {
    return function (a, b) {
      var av = getValue(a);
      var bv = getValue(b);
      var aMissing = av === null || av === undefined || (typeof av === 'number' && !isFinite(av));
      var bMissing = bv === null || bv === undefined || (typeof bv === 'number' && !isFinite(bv));
      if (aMissing && bMissing) return String(a.name).localeCompare(String(b.name));
      if (aMissing) return 1;
      if (bMissing) return -1;
      if (av === bv) return String(a.name).localeCompare(String(b.name));
      return (av < bv ? -1 : 1) * direction;
    };
  }

  function sortIpos(rows) {
    var sorted = rows.slice();
    switch (state.sort) {
      case 'closing':
        return sorted.sort(byNullsLast(function (i) { return i.closeDate; }, 1));
      case 'listing':
        return sorted.sort(byNullsLast(function (i) { return i.listingDate; }, 1));
      case 'subscription':
        return sorted.sort(byNullsLast(function (i) { return i.subscription; }, -1));
      case 'gmp':
      default:
        return sorted.sort(byNullsLast(function (i) { return i.gmpPercent; }, -1));
    }
  }

  /* ------------------------------------------------------------- render -- */

  function renderSummary(rows, today) {
    el.liveLabel.textContent = 'Live';
    el.closingLabel.textContent = 'Closing today';
    el.highLabel.textContent = 'Highest GMP';
    var live = rows.filter(function (i) { return i.group === 'live'; });
    var closing = live.filter(function (i) { return i.closeDate === today; });

    el.sumLive.textContent = String(live.length);

    el.sumClosing.textContent = String(closing.length);
    if (closing.length === 1) {
      el.sumClosingNames.textContent = closing[0].name;
    } else {
      el.sumClosingNames.textContent = closing.length ? '' : 'None';
    }

    var highest = rows.reduce(function (best, ipo) {
      if (ipo.gmpPercent === null || !isFinite(ipo.gmpPercent)) return best;
      if (!best || ipo.gmpPercent > best.gmpPercent) return ipo;
      return best;
    }, null);

    if (highest) {
      el.sumHigh.textContent = percentLabel(highest.gmpPercent);
      el.sumHighName.textContent = highest.name;
    } else {
      el.sumHigh.textContent = 'Not available';
      el.sumHighName.textContent = '';
    }
  }

  function renderTabs(rows, listings) {
    var counts = { live: 0, upcoming: 0, closed: 0, listed: listings.length };
    rows.forEach(function (ipo) {
      if (counts[ipo.group] !== undefined) counts[ipo.group] += 1;
    });

    el.tabs.forEach(function (tab) {
      var key = tab.getAttribute('data-tab');
      var countEl = tab.querySelector('[data-count]');
      if (countEl) countEl.textContent = String(counts[key] || 0);
      var selected = key === state.tab;
      tab.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
  }

  function cardHtml(ipo) {
    var pct = percentLabel(ipo.gmpPercent);
    var pctClass = 'gmp-pct';
    if (ipo.gmpPercent === null || ipo.gmpPercent === undefined) pctClass += ' is-missing';
    else if (Math.round(ipo.gmpPercent * 10) === 0) pctClass += ' is-zero';
    else if (ipo.gmpPercent < 0) pctClass += ' is-negative';

    var pctText = pct === null ? 'Not available' : pct;
    var gmpText = ipo.gmp === null || ipo.gmp === undefined ? 'Not available' : money(ipo.gmp);

    var barWidth = 0;
    if (ipo.gmpPercent !== null && isFinite(ipo.gmpPercent) && ipo.gmpPercent > 0) {
      barWidth = Math.min(100, Math.max(0, ipo.gmpPercent));
    }
    var bar = barWidth > 0
      ? '<span class="has-value" style="--w:' + barWidth.toFixed(1) + '%"></span>'
      : '<span style="--w:0%"></span>';

    var est = ipo.estListing === null || ipo.estListing === undefined
      ? 'Estimated listing <strong>Not available</strong>'
      : 'Estimated listing <strong>' + money(ipo.estListing) + '</strong>';

    var unit = /\binvit\b/i.test(ipo.name) ? ' units' : ' shares';
    var checks = ipo.checks || {};
    var retail;
    if (ipo.retailMin === null || ipo.retailMin === undefined) {
      retail = '<span class="retail-label">Retail min</span> <b>Not available</b>';
    } else {
      retail = '<span class="retail-label">Retail min</span> <b>' + money(ipo.retailMin) + '</b>';
      if (ipo.retailLots && ipo.retailLotSize) {
        retail += '<span>' + '·' + '</span><span>' + esc(ipo.retailLots) + (ipo.retailLots === 1 ? ' lot' : ' lots') +
          ' × ' + inr0.format(ipo.retailLotSize) + unit + '</span>';
      }
    }

    var readings = ipo.gmpSources || [];
    var disagreement = readings.some(function (r) { return r.gmp !== ipo.gmp; });
    var breakdown = disagreement ? '<p class="est">GMP median · ' + readings.map(function (r) {
      return esc(r.source) + ' ' + money(r.gmp);
    }).join(' · ') + '</p>' : '';

    var details = [
      ['Price band', priceBand(ipo), checks.priceBand || checks.priceUpper],
      ['Lot size', ipo.lotSize ? inr0.format(ipo.lotSize) + unit : 'Not available', checks.lotSize],
      ['Issue size', ipo.issueSizeLabel || 'Not available', checks.issueSizeCr],
      ['Subscription', subscriptionLabel(ipo.subscription), checks.subscription],
      ['Open', dateLabel(ipo.openDate), checks.dates],
      ['Close', dateLabel(ipo.closeDate), checks.dates],
      ['Listing', dateLabel(ipo.listingDate), checks.listingDate],
      ['Exchange', ipo.exchange || 'Not available', checks.exchange],
    ].map(function (pair) {
      return '<div class="detail"><div class="detail-label">' + esc(pair[0]) + '</div>' +
        '<div class="detail-value">' + esc(pair[1]) + '</div>' + badge(pair[2]) + '</div>';
    }).join('');

    return '<article class="card">' +
      '<div class="card-head">' +
        '<div class="card-ident">' +
          '<div class="card-name">' + esc(ipo.name) + '</div>' +
          '<div class="card-type">' + esc(ipo.type) + '</div>' +
        '</div>' +
        '<div class="gmp">' +
          '<div class="' + pctClass + '">' + esc(pctText) + '</div>' +
          '<div class="gmp-rs">' + esc(gmpText) + '</div>' + badge(checks.gmp) +
        '</div>' +
      '</div>' +
      '<div class="gmp-bar" role="presentation">' + bar + '</div>' +
      '<p class="est">' + est + '</p>' + breakdown +
      '<div class="retail">' + retail + '</div>' +
      '<div class="details">' + details + '</div>' +
      sourceComparison(ipo) +
    '</article>';
  }

  var listingSources = {
    groww: ['Groww', 'https://groww.in/ipo'],
    fivepaisa: ['5paisa', 'https://www.5paisa.com/ipo/initial-public-offerings'],
    moneycontrol: ['Moneycontrol', 'https://www.moneycontrol.com/ipo/'],
  };

  function gainLabel(value) {
    return (value > 0 ? '+' : '') + value.toFixed(2) + '%';
  }

  function renderListingSummary(listings) {
    el.liveLabel.textContent = 'Gainers';
    el.closingLabel.textContent = 'Decliners';
    el.highLabel.textContent = 'Best debut';
    el.sumLive.textContent = String(listings.filter(function (r) { return r.gainPercent > 0; }).length);
    el.sumClosing.textContent = String(listings.filter(function (r) { return r.gainPercent < 0; }).length);
    el.sumClosingNames.textContent = '';
    var best = listings.reduce(function (winner, r) {
      return !winner || r.gainPercent > winner.gainPercent ? r : winner;
    }, null);
    el.sumHigh.textContent = best ? gainLabel(best.gainPercent) : '—';
    el.sumHighName.textContent = best ? best.name : '';
  }

  function listingCard(item) {
    var gain = item.gainPercent;
    var tone = gain > 0 ? 'gain' : gain < 0 ? 'loss' : 'flat';
    var difference = Math.round((item.listingPrice - item.issuePrice) * 100) / 100;
    var delta = difference === 0 ? 'Flat' : (difference > 0 ? '+' : '') + money(difference);
    var proof = item.proof;
    var label = proof ? 'Exchange verified' : item.status === 'unconfirmed' ? 'Awaiting verification' : 'Cross-checked';
    var venue = proof ? ' · ' + esc(proof.exchange) : '';
    var evidence = '';
    if (proof) {
      evidence = '<p><strong>' + esc(proof.exchange) + ' · ' + esc(proof.symbol) + '</strong> · ' + esc(proof.isin) + '</p>' +
        '<div>' + proofLink({ source: 'Final issue price ' + money(proof.issuePrice), url: proof.issueUrl,
          checkedAt: proof.checkedAt }) + '</div>' +
        '<div>' + proofLink({ source: 'Opening price ' + money(proof.listingPrice), url: proof.openUrl,
          published: proof.listingDate }) + (proof.exchange === 'NSE' ? ' · ZIP' : ' · CSV') + '</div>';
    }
    var reports = item.reports.map(function (r) {
      var source = listingSources[r.sourceId];
      var selected = r.issuePrice === item.issuePrice && r.listingPrice === item.listingPrice;
      return '<div><a target="_blank" rel="noopener noreferrer" href="' + source[1] + '">' + source[0] +
        '</a> · ' + money(r.issuePrice) + ' → ' + money(r.listingPrice) + (selected ? '' : ' · Different prices') + '</div>';
    }).join('');
    return '<article class="card listing-card">' +
      '<div class="card-head"><div class="card-ident">' +
        '<div class="card-name">' + esc(item.name) + '</div>' +
        '<div class="card-type">' + esc(item.type) + venue + ' · ' + esc(dateLabel(item.listingDate)) + '</div>' +
      '</div><div class="listing-return ' + tone + '"><strong>' + gainLabel(gain) + '</strong>' +
        '<small>' + delta + '</small></div></div>' +
      '<dl class="listing-prices"><div><dt>Issue price</dt><dd>' + money(item.issuePrice) + '</dd></div>' +
        '<div><dt>Listing price</dt><dd>' + money(item.listingPrice) + '</dd></div></dl>' +
      '<details class="comparison"><summary>Source checks ' + badge(item, label) + '</summary>' + evidence + reports +
        '<div>Listing gain = (listing price − issue price) ÷ issue price × 100</div></details></article>';
  }

  var EMPTY = {
    live: 'No live IPOs',
    upcoming: 'No upcoming IPOs',
    closed: 'No closed IPOs',
    listed: 'No listing prices available in the past 30 days',
  };

  function render() {
    var rows = activeIpos();
    var today = todayIst();
    var listed = state.tab === 'listed';
    var listings = (state.snapshot.listings || []).filter(function (item) {
      var age = Date.parse(today) - Date.parse(item.listingDate);
      return age >= 0 && age < 30 * 86400000;
    });
    el.sort.hidden = listed;
    el.listingSort.hidden = !listed;
    el.listingNote.hidden = !listed;
    if (listed) renderListingSummary(listings);
    else renderSummary(rows, today);
    renderTabs(rows, listings);

    var inTab = listed ? listings : rows.filter(function (ipo) { return ipo.group === state.tab; });
    var query = state.query.trim().toLowerCase();
    var filtered = query
      ? inTab.filter(function (ipo) { return String(ipo.name).toLowerCase().indexOf(query) !== -1; })
      : inTab;
    var visible = listed ? filtered.slice() : sortIpos(filtered);
    if (listed && el.listingSort.value !== 'recent') {
      var direction = el.listingSort.value === 'lowest' ? 1 : -1;
      visible.sort(function (a, b) { return (a.gainPercent - b.gainPercent) * direction; });
    }

    el.list.innerHTML = visible.map(listed ? listingCard : cardHtml).join('');
    el.list.setAttribute('aria-busy', 'false');

    if (visible.length === 0) {
      el.empty.hidden = false;
      el.empty.textContent = query ? 'No IPOs match your search' : (EMPTY[state.tab] || 'No IPOs');
    } else {
      el.empty.hidden = true;
      el.empty.textContent = '';
    }
  }

  function renderFooter() {
    var s = state.snapshot;
    if (!s) {
      el.updated.textContent = 'No snapshot yet.';
      return;
    }
    var when = s.fetchedAtIst || s.fetchedAt;
    var hours = s.refreshHours || REFRESH_HOURS;
    var stale = Date.now() - Date.parse(s.fetchedAt) > hours * 3600000;
    var partial = (s.sources || []).some(function (source) { return !source.ok || source.partial; });
    el.updated.textContent = 'Last updated ' + when + ' IST · scheduled every ' + hours + ' hours' +
      (stale ? ' · Update overdue' : '') + (partial ? ' · Partial source coverage' : '');
  }

  function toast(message) {
    el.toast.textContent = message;
    el.toast.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () {
      el.toast.hidden = true;
    }, 4000);
  }

  /* --------------------------------------------------------------- data -- */

  function setSnapshot(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.ipos) || (!snapshot.ipos.length && !(snapshot.listings || []).length)) return false;
    if (state.snapshot && Date.parse(snapshot.fetchedAt) <= Date.parse(state.snapshot.fetchedAt)) return true;
    state.snapshot = snapshot;
    renderFooter();
    render();
    return true;
  }

  async function loadSnapshot() {
    var urls = ['api/ipos', 'data/ipos.json'];
    for (var i = 0; i < urls.length; i += 1) {
      try {
        var res = await fetch(urls[i], { cache: 'no-store', headers: { accept: 'application/json' } });
        if (!res.ok) continue;
        var json = await res.json();
        if (setSnapshot(json)) return true;
      } catch (err) {
        /* try the next source */
      }
    }
    if (state.snapshot) return false;
    el.list.setAttribute('aria-busy', 'false');
    el.empty.hidden = false;
    el.empty.textContent = 'Could not load IPO data. Tap Refresh to try again.';
    el.updated.textContent = 'No data loaded.';
    return false;
  }

  async function doRefresh(options) {
    var silent = options && options.silent;
    if (state.busy) return;
    state.busy = true;
    el.refresh.setAttribute('aria-busy', 'true');
    el.refresh.textContent = 'Refreshing…';
    try {
      if (!state.snapshot || state.snapshot.canRefresh !== true) {
        var previous = state.snapshot && state.snapshot.fetchedAt;
        if (!(await loadSnapshot())) throw new Error('Snapshot unavailable');
        if (!silent) toast(previous === state.snapshot.fetchedAt ? 'No newer snapshot available.' : 'Updated');
        return;
      }
      var res = await fetch('api/refresh', { method: 'POST', headers: { accept: 'application/json' } });
      var json = await res.json().catch(function () { return null; });
      if (!res.ok || !json || !json.ok) {
        throw new Error((json && json.error) || 'Refresh failed');
      }
      var fresh = await fetch('api/ipos', { headers: { accept: 'application/json' } });
      var snapshot = await fresh.json();
      if (setSnapshot(snapshot)) {
        if (!silent) toast('Updated');
      } else if (!silent) {
        toast('Refresh returned no data. Showing the last saved snapshot.');
      }
    } catch (err) {
      if (!silent) toast('Could not refresh. Showing the last saved snapshot.');
    } finally {
      state.busy = false;
      el.refresh.removeAttribute('aria-busy');
      el.refresh.textContent = 'Refresh';
    }
  }

  function refreshIfStale() {
    var s = state.snapshot;
    if (!s || !s.fetchedAt) return;
    var now = Date.now();
    var fetched = Date.parse(s.fetchedAt);
    var interval = (s.refreshHours || REFRESH_HOURS) * 3600000;
    var awaitingPublication = s.origin && s.origin !== 'local' && fetched < Math.floor(now / interval) * interval;
    if (awaitingPublication || now - fetched >= interval) {
      doRefresh({ silent: true });
    }
  }

  /* -------------------------------------------------------------- theme -- */

  var MOON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 13.4A8.6 8.6 0 0 1 10.6 3.5a8.6 8.6 0 1 0 9.9 9.9Z"/></svg>';
  var SUN = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.4v2.3M12 19.3v2.3M2.4 12h2.3M19.3 12h2.3M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6"/></svg>';

  function savedTheme() {
    try {
      var value = localStorage.getItem('ipo-chart-theme');
      return value === 'light' || value === 'dark' ? value : null;
    } catch (err) {
      return null;
    }
  }

  function effectiveTheme() {
    var attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'light' || attr === 'dark') return attr;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function paintThemeButton() {
    var theme = effectiveTheme();
    el.theme.innerHTML = theme === 'dark' ? SUN : MOON;
    el.theme.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  }

  function toggleTheme() {
    var next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('ipo-chart-theme', next);
    } catch (err) {
      /* storage may be blocked; the choice still applies for this page */
    }
    paintThemeButton();
  }

  /* --------------------------------------------------------------- wire -- */

  el.tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      state.tab = tab.getAttribute('data-tab');
      if (window.history && (state.tab === 'listed' || window.location.hash === '#listing-gains')) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search +
          (state.tab === 'listed' ? '#listing-gains' : ''));
      }
      render();
    });
  });

  el.search.addEventListener('input', function () {
    state.query = el.search.value;
    render();
  });

  el.sort.addEventListener('change', function () {
    state.sort = el.sort.value;
    render();
  });

  el.listingSort.addEventListener('change', render);

  el.refresh.addEventListener('click', function () {
    doRefresh({ silent: false });
  });

  el.theme.addEventListener('click', toggleTheme);

  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var onSchemeChange = function () {
      if (!savedTheme()) paintThemeButton();
    };
    if (mq.addEventListener) mq.addEventListener('change', onSchemeChange);
    else if (mq.addListener) mq.addListener(onSchemeChange);
  }

  el.sort.value = state.sort;
  paintThemeButton();
  loadSnapshot().then(refreshIfStale);
  var renderedDay = todayIst();
  function checkForUpdates() {
    if (!document.hidden && !state.busy) {
      renderFooter();
      if (state.snapshot && renderedDay !== todayIst()) {
        renderedDay = todayIst();
        render();
      }
      refreshIfStale();
    }
  }
  document.addEventListener('visibilitychange', checkForUpdates);
  setInterval(checkForUpdates, 2 * 60 * 1000);
})();
