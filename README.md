# IPO Chart

One screen for Indian IPO grey-market premium: mainboard and SME, live, upcoming and recently closed, in an iOS-style mobile layout.

The chart never scrapes in the browser. A small Node service rebuilds a snapshot from public IPO sites every 4 hours, stores it as JSON, and the page renders whatever is stored.

```
browser  ──GET /api/ipos──▶  server  ──▶  data/ipos.json
                               │
                               └── every 4h: alphave.in + ipomaster.net ──▶ merge ──▶ snapshot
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
| `npm test` | Offline regression tests for parsers, calculations and refresh failures. |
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
| [ipomaster.net](https://ipomaster.net/) | A second GMP reading, the exchange, an exact issue size, and SME issues alphave does not list |

Both are fetched with a normal browser user agent, parsed by small regex adapters in `lib/adapters/`, and merged in `lib/merge.js`. chittorgarh.com and ipowatch.in are linked in the footer as reference sources but are not parsed: chittorgarh blocks automated fetches, and ipowatch's GMP page returned no usable HTML when this was built.

Merge rules, in order of precedence:

- Dates, lot basis and listing date come from alphave.in, the only source publishing a listing date.
- Exchange comes from ipomaster.net, the only source publishing it.
- Issue size: the exact crore figure wins over a rounded one (`₹3,409.50 Cr` over `₹3.59K Cr`).
- GMP uses the median of all numeric readings, including discounts and explicit zeros. Missing readings are excluded. The chart shows individual values when sources disagree.

Nothing is invented. A field neither source published is stored as `null` and shown as "Not available": NDR InvIT Trust, for example, has no published lot size, so it has no retail minimum.

### Numbers the app computes itself

- **GMP percent** = GMP rupees ÷ upper price band × 100, to one decimal. A source's own percentage is never used or stored.
- **Estimated listing price** = upper price band + GMP rupees.
- **Retail minimum** = upper band × lot size × minimum retail lots (1 lot mainboard, 2 lots SME), or the minimum the source states when it states one. If the lot size is unknown, the retail minimum is "Not available".
- **Groups**, by date in Asia/Kolkata: *live* = opens on or before today and closes on or after today; *upcoming* = opens after today; *closed* = closed before today and not yet listed. Already listed IPOs are dropped.

## Failure behaviour

- A source that fails is recorded in `snapshot.sources` with its error; the other source still updates the chart.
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
lib/adapters/index.js          adapter order (also the field-priority order)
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

- These are third-party public pages, not an API. A redesign on either site can break an adapter. The failure is contained (the other source still runs and the old snapshot keeps serving), and the fix belongs in the matching file in `lib/adapters/`.
- GMP is an unofficial, unregulated grey-market quote. The page says so in the footer and gives no buy or sell view anywhere.
- Subscription and GMP move during bidding hours. The chart shows what the sources said at the last refresh, and the footer states when that was.
