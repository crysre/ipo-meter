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
    <div className="retail">
      <span className="retail-label">Retail min</span> <b>{money(item.retailMin)}</b>
      {item.retailMin && item.retailLots && item.retailLotSize ? <>
        <span>·</span><span>{item.retailLots + (item.retailLots === 1 ? " lot" : " lots") + " × " + integer.format(item.retailLotSize) + unit}</span>
      </> : null}
    </div>
    <div className="details">
      {fields.map(([label, value, check]) => <div className="detail" key={label}>
        <div className="detail-label">{label}</div>
        <div className="detail-value">{value}</div>
        <Badge check={check} />
      </div>)}
    </div>
  </>;
}

export function IpoCard({ item }: { item: IPO }) {
  const pct = item.gmpPercent;
  const tone = pct == null ? " is-missing" : pct < 0 ? " is-negative" : pct === 0 ? " is-zero" : "";
  const width = Math.max(0, Math.min(100, pct ?? 0));
  return <article className="card">
    <div className="card-head">
      <div className="card-ident">
        <div className="card-name">{item.name}</div>
        <div className="card-type">{item.type}</div>
      </div>
      <div className="gmp">
        <div className={"gmp-pct" + tone}>{percent(pct)}</div>
        <div className="gmp-rs">{money(item.gmp)}</div>
        <Badge check={item.checks.gmp} />
      </div>
    </div>
    <div className="gmp-bar" role="presentation">
      <span className={width ? "has-value" : undefined} style={{ "--w": width.toFixed(1) + "%" } as React.CSSProperties} />
    </div>
    <p className="est">Estimated listing <strong>{money(item.estListing)}</strong></p>
    {item.gmpSources.some(r => r.gmp !== item.gmp) && <p className="est">{"GMP median · " + readings(item)}</p>}
    <PriceDetails item={item} />
    <SourceChecks item={item} />
  </article>;
}

export function ListingCard({ item }: { item: Listing }) {
  const delta = Math.round((item.listingPrice - item.issuePrice) * 100) / 100;
  const tone = item.gainPercent > 0 ? "gain" : item.gainPercent < 0 ? "loss" : "flat";
  return <article className="card listing-card">
    <div className="card-head">
      <div className="card-ident">
        <div className="card-name">{item.name}</div>
        <div className="card-type">{[item.type, item.proof?.exchange, dateLabel(item.listingDate)].filter(Boolean).join(" · ")}</div>
      </div>
      <div className={"listing-return " + tone}>
        <strong>{percent(item.gainPercent, 2)}</strong>
        <small>{delta === 0 ? "Flat" : (delta > 0 ? "+" : "") + money(delta)}</small>
      </div>
    </div>
    <dl className="listing-prices">
      <div><dt>Issue price</dt><dd>{money(item.issuePrice)}</dd></div>
      <div><dt>Listing price</dt><dd>{money(item.listingPrice)}</dd></div>
    </dl>
    <ListingChecks item={item} />
  </article>;
}
