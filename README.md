# IPO Chart

One screen for Indian IPO grey-market premium: mainboard and SME, live, upcoming and recently closed, in an iOS-style mobile layout.

The chart never scrapes in the browser. A small Node service rebuilds a snapshot from public IPO sites every 4 hours, stores it as JSON, and the page renders whatever is stored.

```
browser  ──GET /api/ipos──▶  server  ──▶  data/ipos.json
                               │
                               └── every 4h: four feeds ──▶ NSE and filings ──▶ merge ──▶ snapshot
```

## Run it locally

Needs Node 18 or newer. There are no dependencies to install.

```bash
cd ipo-gmp-chart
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

- **Render**: point a Web Service at the repo. Build command empty, start command `node server.js`, health check `/api/health`. The free plan has an ephemeral disk, so the snapshot resets to the committed copy on deploy; the scheduler rebuilds it within 15 minutes, or immediately with the Refresh button.
- **With a persistent disk** (Render paid, Fly volume, VPS): mount it and set `SNAPSHOT_PATH` to a file on it, e.g. `SNAPSHOT_PATH=/var/data/ipos.json`. The snapshot then survives restarts.
- **Docker**: `docker build -t ipo-chart . && docker run -p 3000:3000 ipo-chart`. A `render.yaml` and `Dockerfile` are included.

The in-process scheduler covers the 4-hourly refresh on any always-on host. If the host sleeps (free tiers do), add an external ping or use Option B for the refresh.

### Option B - static hosting plus a scheduled job

The page also renders from a static JSON file, so it can live on Netlify, Vercel, Cloudflare Pages or GitHub Pages with no server at all:

1. Publish the `public/` folder as the site root.
2. Keep the refresh on a schedule with `.github/workflows/refresh.yml` (included): it runs `node scripts/refresh.js` every 4 hours, checks the result, and commits `data/ipos.json` plus its mirror at `public/data/ipos.json`. The static host redeploys on the commit.

The page tries `api/ipos` first and falls back to `data/ipos.json`, so the same folder works either way. On Vercel and static hosts, Refresh checks for a newly published snapshot. GitHub Actions runs on code pushes and at minute 17 every four hours UTC. Scheduled runs can be delayed.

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
| [NSE](https://www.nseindia.in/market-data/all-upcoming-issues-ipo) | Issue periods, price bands, lots, explicitly denominated issue amounts and timestamped consolidated bid totals for matching symbols |
| [Reviewed filings](data/official-filings.json) | Official documents checked manually, including the Utazzo prospectus. Each entry links to the original document. |

The adapters read public pages in parallel. 5paisa embeds issue records in its page data. The adapter reads the upcoming, open and awaiting-listing records as JSON and converts rupees to crores. It skips drafts and historical results. A retail subscription multiple cannot substitute for the total.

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
- **Groups**, by date in Asia/Kolkata: *live* = opens on or before today and closes on or after today; *upcoming* = opens after today; *closed* = closed before today and not yet listed. Already listed IPOs are dropped.

## Failure behaviour

- The snapshot records any source failure in `sources`. The remaining sources can still update the chart.
- If no source returns anything usable, the refresh is rejected and the previous snapshot is left untouched, so the page never goes empty. `data/ipos.prev.json` keeps the last good copy.
- The page checks for stale data on open and every 15 minutes while visible. It flags overdue data and source failures.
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
lib/adapters/nse.js            NSE issue terms and consolidated subscriptions
lib/official.js                verified terms, filings and saved evidence
lib/adapters/index.js          registered adapters
lib/merge.js                   one record per company, median GMP, derived numbers
lib/derive.js                  GMP %, retail minimum, estimated listing, grouping
lib/refresh.js                 the pipeline: fetch, merge, derive, write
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
.github/workflows/refresh.yml  scheduled refresh for a static deploy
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
