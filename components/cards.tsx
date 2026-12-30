import { dateLabel, money, percent, multiple, integer, unavailable } from "../app/model";
import type { IPO, Listing, Check } from "../app/snapshot";
import { Badge, SourceChecks, ListingChecks, readings } from "./source-checks";

function PriceDetails({ item }: { item: IPO }) {
  const { priceLower: low, priceUpper: high, checks } = item;
  const band = low != null && high != null && low !== high ? money(low) + " – " + money(high) : money(high ?? low);
  const unit = /\binvit\b/i.test(item.name) ? " units" : " shares";
  const fields: [string, string, Check?][] = [
    ["Price band", band, checks.priceBand || checks.priceUpper],
    ["Lot size", item.lotSize ? integer.format(item.lotSize) + unit : unavailable, checks.lotSize],
    ["Issue size", item.issueSizeLabel || unavailable, checks.issueSizeCr],
    ["Subscription", multiple(item.subscription), checks.subscription],
    ["Open", dateLabel(item.openDate), checks.dates], ["Close", dateLabel(item.closeDate), checks.dates],
    ["Listing", dateLabel(item.listingDate), checks.listingDate], ["Exchange", item.exchange || unavailable, checks.exchange],
  ];
  return <>
    <p className="my-4 rounded-xl bg-paper px-3 py-2.5 text-xs leading-relaxed text-muted">
      Retail min <strong className="text-ink">{money(item.retailMin)}</strong>
      {item.retailMin && item.retailLots && item.retailLotSize
        ? " · " + item.retailLots + (item.retailLots === 1 ? " lot" : " lots") + " × " + integer.format(item.retailLotSize) + unit : null}
    </p>
    <dl className="grid grid-cols-2 gap-3 min-[470px]:grid-cols-4">
      {fields.map(([label, value, check]) => <div key={label} className="min-w-0">
        <dt className="text-xs text-muted">{label}</dt>
        <dd className="detail-value">{value}</dd>
        {check && <dd><Badge check={check} /></dd>}
      </div>)}
    </dl>
  </>;
}

export function IpoCard({ item }: { item: IPO }) {
  const pct = item.gmpPercent;
  const tone = pct == null ? "text-sm text-muted" : pct < 0 ? "text-loss" : pct > 0 ? "text-brand" : "text-ink";
  return <article className="panel p-4 sm:p-5">
    <div className="flex items-start justify-between gap-3">
      <div><h2 className="wrap-anywhere text-lg leading-tight font-bold">{item.name}</h2>
        <p className="mt-1 text-xs text-muted">{item.type}{item.symbol && " · " + item.symbol}</p></div>
      <div className="shrink-0 text-right">
        <strong className={"block text-2xl leading-none " + tone}>{percent(pct)}</strong>
        <p className="mt-1 text-xs text-muted">GMP {money(item.gmp)}</p><Badge check={item.checks.gmp} />
      </div>
    </div>
    <div className="my-3 h-1.5 overflow-hidden rounded-full bg-paper" aria-hidden>
      <div className="h-full rounded-full bg-brand" style={{ width: Math.max(0, Math.min(100, pct ?? 0)) + "%" }} />
    </div>
    <p className="text-sm text-muted">Estimated listing <strong className="text-ink">{money(item.estListing)}</strong></p>
    {item.gmpSources.some(r => r.gmp !== item.gmp) && <p className="mt-1 text-xs text-muted">GMP median · {readings(item)}</p>}
    <PriceDetails item={item} />
    <SourceChecks item={item} />
  </article>;
}

export function ListingCard({ item }: { item: Listing }) {
  const delta = Math.round((item.listingPrice - item.issuePrice) * 100) / 100;
  return <article className="panel p-4 sm:p-5">
    <div className="flex items-start justify-between gap-3">
      <div><h2 className="wrap-anywhere text-lg font-semibold">{item.name}</h2>
        <p className="mt-1 text-xs text-muted">{[item.type, item.proof?.exchange, dateLabel(item.listingDate)].filter(Boolean).join(" · ")}</p>
      </div>
      <div className={"shrink-0 text-right " + (delta > 0 ? "text-good" : delta < 0 ? "text-loss" : "text-ink")}>
        <strong className="text-xl">{percent(item.gainPercent, 2)}</strong>
        <p className="text-xs">{delta === 0 ? "Flat" : (delta > 0 ? "+" : "") + money(delta)}</p>
      </div>
    </div>
    <dl className="mt-4 flex gap-8 text-xs text-muted">
      <div><dt>Issue price</dt><dd className="detail-value">{money(item.issuePrice)}</dd></div>
      <div><dt>Listing price</dt><dd className="detail-value">{money(item.listingPrice)}</dd></div>
    </dl>
    <ListingChecks item={item} />
  </article>;
}
