# IPO Chart

One screen for Indian IPO grey-market premium: mainboard and SME, live, upcoming and recently closed, in an iOS-style mobile layout.

The chart never scrapes in the browser. A small Node service rebuilds a snapshot from public IPO sites every 4 hours, stores it as JSON, and the page renders whatever is stored.

```
browser  ──GET /api/ipos──▶  server  ──▶  data/ipos.json
                               │
                               └── every 4h: five feeds ──▶ NSE and filings ──▶ merge ──▶ snapshot
```

## Run it locally

Use Node 22 or newer. The Vercel publisher uses the official Schedules and Functions packages.

```bash
cd ipo-gmp-chart
npm ci
npm run refresh      # build a fresh snapshot from the sources (needs internet)
npm start            # http://localhost:3000
```

`npm start` also starts the background refresher: it checks every 15 minutes and rebuilds the snapshot when it is older than 4 hours.

| Command | What it does |
| --- | --- |
| `npm run refresh` | One fetch + merge + write, then exit. Used by cron and CI. |
| `npm test` | Offline regression tests for parsers, source conflicts, calculations and refresh failures. |
| `npm run verify` | Data checks: the maths, the grouping rules, "never invent a value". |
| `PORT=8080 npm start` | Serve on another port. |

## Deploy it

### Option A - a Node host (Render, Railway, Fly, a VPS)

Any host that runs `node server.js` works. Nothing to build.

- **Render** runs `npm ci --omit=dev --ignore-scripts`, then `node server.js`. Use `/api/health` for health checks. The free plan resets its ephemeral disk to the committed snapshot on deploy.
- **With a persistent disk** (Render paid, Fly volume, VPS): mount it and set `SNAPSHOT_PATH` to a file on it, e.g. `SNAPSHOT_PATH=/var/data/ipos.json`. The snapshot then survives restarts.
- **Docker**: `docker build -t ipo-chart . && docker run -p 3000:3000 ipo-chart`. A `render.yaml` and `Dockerfile` are included.

The in-process scheduler covers the 4-hourly refresh on any always-on host. If the host sleeps (free tiers do), add an external ping or use Option B for the refresh.

### Option B - Vercel and GitHub Actions (production)

1. [Vercel Schedules](https://vercel.com/docs/schedules) invokes a private function at 00:00, 04:00, 08:00, 12:00, 16:00 and 20:00 UTC. These windows start at 01:30, 05:30, 09:30, 13:30, 17:30 and 21:30 IST. Vercel can start jobs within a [15-minute window on Hobby](https://vercel.com/docs/schedules/limits). Allow additional time to fetch and check data.
2. At minutes 20 and 40 the same job checks for a missed update. A snapshot already fetched in that four-hour window makes the check a no-op. Runs use fixed UTC boundaries so a late start cannot delay the next scheduled window.
3. The function runs the same checks as `npm run verify` before writing to [Runtime Cache](https://vercel.com/docs/runtime-cache). Keep the API and publisher in the same function region. The API uses the newer valid copy from the cache or the deployed Git snapshot. A cache miss or eviction falls back to Git.
4. GitHub Actions requests a backup check at minute 43 of every hour. If Git already has this window, it skips the update. Otherwise it verifies and commits the current Vercel snapshot or rebuilds directly from the feeds if necessary. Code pushes and manual runs always rebuild. The data commit deploys to Vercel without triggering another Actions run.
5. Check `/api/health` for the served timestamp, origin, freshness and next nominal window. The page checks for a due update every two minutes while visible and when returning to the tab. Refresh also checks immediately. The public endpoint never starts a production scrape.

The browser tries `api/ipos` first and falls back to `data/ipos.json` for static hosting. For a different project, change the production URL used by `backup` in `lib/publication.js` or run the normal `node scripts/refresh.js` directly in Actions.

### Option C - VPS with systemd and cron

```ini
# /etc/systemd/system/ipo-chart.service
[Unit]
Description=IPO Chart
After=network.target

[Service]
WorkingDirectory=/srv/ipo-gmp-chart
ExecStart=/usr/bin/node server.js
Environment=PORT=3000
Restart=always

[Install]
WantedBy=multi-user.target
```

```cron
0 */4 * * * cd /srv/ipo-gmp-chart && /usr/bin/node scripts/refresh.js >> /var/log/ipo-refresh.log 2>&1
```

## API keys

**None.** Every source is a public page; there is no account, token or paid plan anywhere in the pipeline. If a source ever blocks the fetcher, the fix is a different source adapter, not a key.

## Where the data comes from

| Source | Used for |
| --- | --- |
| [alphave.in/ipo](https://www.alphave.in/ipo) | Bidding dates, listing date, price band, lot basis, subscription, and one GMP reading per IPO |
| [ipomaster.net](https://ipomaster.net/) | A second GMP reading, exchange, bidding dates, lot and price information, issue size and subscription |
| [5paisa](https://www.5paisa.com/ipo/initial-public-offerings) | Bidding dates and issue size, plus listing date, price band, lot information and total subscription where available |
| [Moneycontrol](https://www.moneycontrol.com/ipo/) | Upcoming and open terms, closed totals and listing information. Closed rows require a matching issue type and listing date from another feed. |
| [Groww](https://groww.in/ipo) | Listed IPOs with reported final issue price, listing-day opening price and listing date |
| [NSE](https://www.nseindia.in/market-data/all-upcoming-issues-ipo) | Issue periods, price bands, lots, explicitly denominated issue amounts and timestamped consolidated bid totals for matching symbols |
| [Reviewed filings](data/official-filings.json) | Official documents checked manually, including the Utazzo prospectus. Each entry links to the original document. |

The adapters read public pages in parallel. 5paisa embeds issue records in its page data. The adapter reads the upcoming, open and awaiting-listing records as JSON and converts rupees to crores. It skips drafts. A retail subscription multiple cannot substitute for the total.

### Listing gains

The [Listing gains tab](https://ipo-meter.vercel.app/#listing-gains) covers the last 30 calendar days in India. Every refresh reads Groww's listed records, 5paisa's recently listed table and Moneycontrol's listing opens. Each result needs a date and a positive pair of actual prices. The return is `(listing open − final issue price) / final issue price × 100`, rounded to two decimal places. Current trading prices, closing prices and GMP estimates are excluded.

**Exchange verified** means two official records support the final issue price and opening price. Expand **Source checks** on a card to see the exchange, ISIN, source links and third-party reports.

- For NSE listings, including dual listings, the [past issues API](https://www.nseindia.in/api/public-past-issues) supplies the final issue price. The [mainboard](https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv) and [Emerge](https://nsearchives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv) security lists identify the ISIN and confirm the listing date.
- For BSE SME debuts, the verifier finds the [final listing notice](https://www.bsesme.com/NoticesnCirculars/Notices.aspx) and extracts the effective date, ticker, scrip code, ISIN and explicit public issue price from its PDF. Preliminary notices and price bands cannot verify a listing.
- The daily exchange trading report (bhavcopy) must match that security, exchange and date with positive volume and a valid opening price. The two exchanges can open at different prices. The selected exchange's pair takes priority over third-party votes, and the return is recalculated.

While waiting for a report, two matching provider pairs earn **Cross-checked**. Ties use Groww, then 5paisa, then Moneycontrol and remain **Awaiting verification**. Each four-hour refresh retries incomplete results and downloads each required trading report once per exchange and date. The `listings` array preserves provider reports separately from the cached exchange `proof`. Both publishers validate the evidence and returns, retaining confirmed prices through outages until the listing ages out of the 30-day history.

### Resolving disagreements

- **Verified** means the selected value has NSE or reviewed filing evidence. Official terms override feed votes. The NSE parser checks the symbol, issuer and issue period. When the issuer heading is absent it requires an exact period match. Issue size requires explicit rupee amounts for every component.
- **Cross-checked** requires a majority of at least two comparable reports. In a 2–1–1 split, agreement between 5paisa and Moneycontrol also qualifies. The card identifies this rule and shows all alternatives. Neither feed can grant official verification.
- **Unconfirmed** covers single reports, unresolved conflicts (including 2–2 splits) and untimed live subscriptions. Equal votes favour 5paisa, Moneycontrol, IPO Master and Alphave in that order. Each source gets one vote. Bidding windows and price ranges are indivisible pairs. Listing must follow closing.
- For subscriptions, accept the consolidated NSE total only when bid and offered quantities support the reported ratio. Live updates must be within the last hour on the current IST date. Closing totals must be timestamped at or after 17:00 IST on the final day. Discard future, mismatched and retail-only figures. Untimed feed totals may corroborate each other only after closing.
- Prefer full crore amounts over abbreviated values such as `₹3.59K Cr`. Compare issue sizes and total subscriptions to two decimal places. Compute derived figures after resolving prices and lot sizes.
- Expand **Source checks** to see each field's status, evidence and competing reports. The API exposes `checks` by field and a `conflicts` array with the selected choice first.
- GMP uses the median of all numeric readings, including discounts and explicit zeros. Missing readings are excluded. The chart shows individual values when sources disagree.

Missing quotes and lot sizes remain `null` and display as "Not available".

### Official updates and outages

The snapshot's `officialRecords` keeps each verified NSE term and its last observation time across refreshes. A matching new exchange response can amend individual terms. Missing fields keep their previous evidence. A record needs a matching company key, compatible symbol and opening date within 30 days. Records expire 30 days after closing and cannot create listings. Subscription and GMP are always refreshed separately.

For issuers outside the NSE feed, add a reviewed document to `data/official-filings.json` with the company key, symbol, source, HTTPS link, publication date, bidding window and any other verified terms. Use an additional dated entry for an amendment. Only the newest applicable evidence for each field is used. There is no automatic BSE or SEBI document crawler.

### Numbers the app computes itself

- **GMP percent** = GMP rupees ÷ upper price band × 100, to one decimal. A source's own percentage is never used or stored.
- **Estimated listing price** = upper price band + GMP rupees.
- **Retail minimum** = upper band × lot size × minimum retail lots (1 lot mainboard, 2 lots SME), or the minimum the source states when it states one. If the lot size is unknown, the retail minimum is "Not available".
- **Groups** follow Asia/Kolkata dates. IPOs leave Closed when the listing result arrives or the listing date passes. Only reported debuts appear in Listing gains.

## Failure behaviour

- The snapshot records any source failure in `sources`. The remaining sources can still update the chart.
- If no source returns anything usable, the refresh is rejected and the previous snapshot is left untouched, so the page never goes empty. `data/ipos.prev.json` keeps the last good copy.
- The page flags overdue data and source failures. When both publishers fail, the previous snapshot keeps its real timestamp.
- Refreshing never resets the selected tab.

## Files

```
server.js                      HTTP server: static files, /api/*, starts the scheduler
lib/fetchHtml.js               dependency-free HTTPS GET with redirects and timeouts
lib/parse.js                   HTML-to-text and number/date helpers
lib/adapters/alphave.js        alphave.in adapter
lib/adapters/ipomaster.js      ipomaster.net adapter
lib/adapters/fivepaisa.js      5paisa public issue data
lib/adapters/moneycontrol.js   Moneycontrol listing and subscription tables
lib/adapters/groww.js          Groww listing prices and dates
lib/adapters/exchange.js       NSE and BSE listing verification
lib/listing-proof.js           exchange document URLs and evidence checks
lib/listings.js                price comparisons, listing returns and rolling history
lib/adapters/nse.js            NSE issue terms and consolidated subscriptions
lib/official.js                verified terms, filings and saved evidence
lib/adapters/index.js          registered adapters
lib/merge.js                   one record per company, median GMP, derived numbers
lib/derive.js                  GMP %, retail minimum, estimated listing, grouping
lib/refresh.js                 the pipeline: fetch, merge, derive, write
lib/publication.js             scheduled publication, cache lookup and Git backup
lib/validate.js                checks shared by both publishers and the verification CLI
api/scheduled-refresh.js       private Vercel schedule handler
vercel.json                    schedule and private trigger settings
lib/store.js                   snapshot read/write, atomic replace, staleness
lib/scheduler.js               4-hourly background refresh
scripts/refresh.js             one-shot refresh for cron and CI
test/verify.js                 data checks
public/index.html              the page
public/styles.css              all styling; every colour is a CSS variable
public/app.js                  rendering, tabs, search, sort, theme
public/data/ipos.json          mirror of the snapshot for static hosting
data/ipos.json                 the snapshot
data/ipos.prev.json            previous good snapshot (written from the second refresh on)
Dockerfile, render.yaml        container and one-click host config
.github/workflows/refresh.yml  backup, recovery, code push and manual refresh
```

## Endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /api/ipos` | The stored snapshot, plus `stale` and `ageSeconds`. |
| `POST /api/refresh` | Fetch now. `200 {ok:true,...}`, or `502 {ok:false,error}` with the old snapshot kept. |
| `GET /api/health` | Snapshot presence, age and staleness. |
| `GET /data/ipos.json` | The snapshot as a plain file. |

## Notes and limits

- The public pages and exchange feed can change format or become unavailable. The footer flags partial coverage. The other adapters can still refresh the snapshot.
- GMP is an unofficial, unregulated grey-market quote. The page says so in the footer and gives no buy or sell view anywhere.
- Subscription and GMP move during bidding hours. The chart shows what the sources said at the last refresh, and the footer states when that was.
