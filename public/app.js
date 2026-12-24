'use strict';

/* IPO Chart - reads the stored snapshot only, never scrapes. */
(function () {
  var REFRESH_HOURS = 4;
  var IST = 'Asia/Kolkata';

  var state = {
    snapshot: null,
    tab: 'live',
    query: '',
    sort: 'gmp',
    busy: false,
  };

  var el = {
    list: document.getElementById('list'),
    empty: document.getElementById('empty'),
    search: document.getElementById('search'),
    sort: document.getElementById('sort'),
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
      return '₹' + inr0.format(ipo.priceLower) + ' – ₹' + inr0.format(ipo.priceUpper);
    }
    var single = ipo.priceUpper !== null ? ipo.priceUpper : ipo.priceLower;
    return single === null ? 'Not available' : '₹' + inr0.format(single);
  }

  function subscriptionLabel(value) {
    if (value === null || value === undefined || !isFinite(value)) return 'Not available';
    return (Math.round(value * 100) / 100).toFixed(2) + '×';
  }

  var fieldLabels = {
    dates: 'Bidding dates', issueSizeCr: 'Issue size', listingDate: 'Listing date',
    priceBand: 'Price band', priceUpper: 'Upper price', subscription: 'Subscription',
    type: 'IPO type', lotSize: 'Lot size', minLots: 'Minimum lots', retailMin: 'Retail minimum',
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

  function sourceComparison(conflicts) {
    if (!conflicts || !conflicts.length) return '';
    var tied = conflicts.some(function (item) { return item.method === 'tie'; });
    var summary = tied ? 'No consensus' : 'Compare sources';
    var labels = conflicts.map(function (item) { return fieldLabels[item.field]; });
    return '<details class="comparison"><summary>' + summary + ' · ' + esc(labels.join(', ')) + '</summary>' +
      conflicts.map(function (item) {
        var note = item.method === 'tie' ? 'No majority. Verify with the issuer.' : 'Majority used';
        return '<p><strong>' + esc(fieldLabels[item.field]) + '</strong> · ' + note + '</p>' +
          item.choices.map(function (choice, index) {
            return '<div>' + (index === 0 ? 'Shown · ' : '') + esc(sourceValue(item.field, choice.value)) +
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

  function renderTabs(rows) {
    var counts = { live: 0, upcoming: 0, closed: 0 };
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

    var retail;
    if (ipo.retailMin === null || ipo.retailMin === undefined) {
      retail = '<span class="retail-label">Retail min</span> <b>Not available</b>';
    } else {
      retail = '<span class="retail-label">Retail min</span> <b>' + money(ipo.retailMin) + '</b>';
      if (ipo.retailLots && ipo.retailLotSize) {
        retail += '<span>' + '·' + '</span><span>' + esc(ipo.retailLots) + (ipo.retailLots === 1 ? ' lot' : ' lots') +
          ' × ' + inr0.format(ipo.retailLotSize) + ' shares</span>';
      }
    }

    var readings = ipo.gmpSources || [];
    var disagreement = readings.some(function (r) { return r.gmp !== ipo.gmp; });
    var breakdown = disagreement ? '<p class="est">GMP median · ' + readings.map(function (r) {
      return esc(r.source) + ' ' + money(r.gmp);
    }).join(' · ') + '</p>' : '';

    var details = [
      ['Price band', priceBand(ipo)],
      ['Lot size', ipo.lotSize ? inr0.format(ipo.lotSize) + ' shares' : 'Not available'],
      ['Issue size', ipo.issueSizeLabel ? ipo.issueSizeLabel : 'Not available'],
      ['Subscription', subscriptionLabel(ipo.subscription)],
      ['Open', dateLabel(ipo.openDate)],
      ['Close', dateLabel(ipo.closeDate)],
      ['Listing', dateLabel(ipo.listingDate)],
      ['Exchange', ipo.exchange ? ipo.exchange : 'Not available'],
    ].map(function (pair) {
      return '<div class="detail"><div class="detail-label">' + esc(pair[0]) + '</div>' +
        '<div class="detail-value">' + esc(pair[1]) + '</div></div>';
    }).join('');

    return '<article class="card">' +
      '<div class="card-head">' +
        '<div class="card-ident">' +
          '<div class="card-name">' + esc(ipo.name) + '</div>' +
          '<div class="card-type">' + esc(ipo.type) + '</div>' +
        '</div>' +
        '<div class="gmp">' +
          '<div class="' + pctClass + '">' + esc(pctText) + '</div>' +
          '<div class="gmp-rs">' + esc(gmpText) + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="gmp-bar" role="presentation">' + bar + '</div>' +
      '<p class="est">' + est + '</p>' + breakdown +
      '<div class="retail">' + retail + '</div>' +
      '<div class="details">' + details + '</div>' +
      sourceComparison(ipo.conflicts) +
    '</article>';
  }

  var EMPTY = {
    live: 'No live IPOs',
    upcoming: 'No upcoming IPOs',
    closed: 'No closed IPOs',
  };

  function render() {
    var rows = activeIpos();
    var today = todayIst();
    renderSummary(rows, today);
    renderTabs(rows);

    var inTab = rows.filter(function (ipo) { return ipo.group === state.tab; });
    var query = state.query.trim().toLowerCase();
    var filtered = query
      ? inTab.filter(function (ipo) { return String(ipo.name).toLowerCase().indexOf(query) !== -1; })
      : inTab;
    var visible = sortIpos(filtered);

    el.list.innerHTML = visible.map(cardHtml).join('');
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
    var partial = (s.sources || []).some(function (source) { return !source.ok; });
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
    if (!snapshot || !Array.isArray(snapshot.ipos) || !snapshot.ipos.length) return false;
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
    var age = Date.now() - Date.parse(s.fetchedAt);
    if (isFinite(age) && age > (s.refreshHours || REFRESH_HOURS) * 60 * 60 * 1000) {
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
  setInterval(function () {
    if (!document.hidden && !state.busy) {
      renderFooter();
      if (state.snapshot) render();
      refreshIfStale();
    }
  }, 15 * 60 * 1000);
})();
