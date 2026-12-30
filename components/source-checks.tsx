import { dateLabel, money, multiple, timeLabel } from "../app/model";
import type { IPO, Check, Listing } from "../app/snapshot";

const labels: Record<string, string> = {
  dates: "Bidding dates", issueSizeCr: "Issue size", listingDate: "Listing date",
  priceBand: "Price band", priceUpper: "Upper price", subscription: "Subscription",
  type: "IPO type", lotSize: "Lot size", minLots: "Minimum lots", retailMin: "Retail minimum",
  exchange: "Exchange", gmp: "GMP",
};
const notes = {
  official: "Official record used", majority: "Majority used",
  secondary: "5paisa and Moneycontrol agree. The other two sources differ.",
  tie: "No majority. Showing the highest-priority source.",
  untimed: "Update times unavailable. Showing the highest-priority source.",
};
const statuses = {
  verified: ["Verified", "text-good"], "cross-checked": ["Cross-checked", "text-brand"],
  unconfirmed: ["Unconfirmed", "text-caution"],
};

export function Badge({ check, label }: { check?: Pick<Check, "status">; label?: string }) {
  if (!check) return null;
  const [title, color] = statuses[check.status];
  return <span className={"text-[11px] font-medium " + color}>{label ?? title}</span>;
}

export function SourceLink({ url, children }: { url: string; children: React.ReactNode }) {
  return /^https:\/\//i.test(url) ? <a href={url} target="_blank" rel="noopener noreferrer">{children}</a> : <>{children}</>;
}

type Value = IPO["conflicts"][number]["choices"][number]["value"];
function format(field: string, value: Value) {
  if (Array.isArray(value)) return value.map(v => field === "dates" ? dateLabel(String(v)) :
    money(typeof v === "number" ? v : null)).join(" – ");
  if (field === "listingDate") return dateLabel(String(value));
  if (field === "subscription") return multiple(Number(value));
  if (field === "issueSizeCr") return money(Number(value)) + " Cr";
  if (field === "priceUpper" || field === "retailMin") return money(Number(value));
  return String(value);
}

export function SourceChecks({ item }: { item: IPO }) {
  const disputes = item.conflicts.filter(c => c.method === "tie" || c.method === "untimed")
    .map(c => (labels[c.field] ?? c.field).toLowerCase());
  return <details className="comparison">
    <summary>Source checks{disputes.length > 0 && " · No consensus on " + disputes.join(", ")}</summary>
    {Object.entries(item.checks).map(([field, check]) => {
      const conflict = item.conflicts.find(c => c.field === field);
      const proof = check.proof;
      return <section className="mt-3" key={field}>
        <strong className="text-ink">{labels[field] ?? field}</strong> <Badge check={check} />
        {proof && <div><SourceLink url={proof.url}>{proof.source}</SourceLink>
          {proof.published ? " · dated " + dateLabel(proof.published) :
            proof.asOf ? " · consolidated total as of " + timeLabel(proof.asOf) :
            proof.checkedAt ? " · checked " + timeLabel(proof.checkedAt) : null}</div>}
        {field === "gmp" ? <div>{item.gmpMethod} · {readings(item)}</div> : conflict ? <>
          <div>{notes[conflict.method]}</div>
          {conflict.choices.map((choice, i) => <div key={i}>{i === 0 && "Shown · "}
            {format(field, choice.value)} · {choice.sources.join(", ")}</div>)}
        </> : !proof && <div>{check.sources.join(", ")}</div>}
      </section>;
    })}
  </details>;
}

export function readings(item: IPO) {
  return item.gmpSources.map(r => r.source + " " + money(r.gmp)).join(" · ");
}

const providers = {
  groww: ["Groww", "https://groww.in/ipo"],
  fivepaisa: ["5paisa", "https://www.5paisa.com/ipo/initial-public-offerings"],
  moneycontrol: ["Moneycontrol", "https://www.moneycontrol.com/ipo/"],
};

export function ListingChecks({ item }: { item: Listing }) {
  const p = item.proof;
  const label = p ? "Exchange verified" : item.status === "unconfirmed" ? "Awaiting verification" : "Cross-checked";
  return <details className="comparison">
    <summary>Source checks <Badge check={item} label={label} /></summary>
    {p && <div className="my-2">
      <strong className="text-ink">{p.exchange} · {p.symbol}</strong> · {p.isin}
      <div><SourceLink url={p.issueUrl}>Final issue price {money(p.issuePrice)}</SourceLink> · checked {timeLabel(p.checkedAt)}</div>
      <div><SourceLink url={p.openUrl}>Opening price {money(p.listingPrice)}</SourceLink> · {dateLabel(p.listingDate)} · {p.exchange === "NSE" ? "ZIP" : "CSV"}</div>
    </div>}
    {item.reports.map(r => {
      const [name, url] = providers[r.sourceId];
      return <div key={r.sourceId}><SourceLink url={url}>{name}</SourceLink> · {money(r.issuePrice)} → {money(r.listingPrice)}
        {(r.issuePrice !== item.issuePrice || r.listingPrice !== item.listingPrice) && " · Different prices"}</div>;
    })}
    <p className="mt-2">Listing gain = (listing price − issue price) ÷ issue price × 100</p>
  </details>;
}
