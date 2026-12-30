import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IpoCard, ListingCard } from "../components/cards";
import { groups, matches, percent, shouldRefresh, sortIpos, sortListings, today } from "../app/model";
import { readSnapshot } from "../app/use-snapshot";
import { snapshotSchema, type IPO, type Listing } from "../app/snapshot";
import saved from "../data/ipos.json";

const date = "2026-12-24";
const example: IPO = {
  key: "sample", name: "Example <Limited>", type: "Mainboard", symbol: "DEMO",
  openDate: "2026-12-22", closeDate: date, listingDate: "2026-12-30", exchange: "NSE",
  lotSize: 100, priceLower: 140, priceUpper: 145, issueSizeLabel: "₹755.21 Cr",
  retailLots: 1, retailLotSize: 100, retailMin: 14500, gmp: 3, gmpPercent: 2.1,
  gmpMethod: "median", gmpSources: [{ source: "One", gmp: -4 }, { source: "Two", gmp: 10 }],
  estListing: 148, subscription: 1.2,
  checks: {
    subscription: { status: "verified", sources: ["NSE"], proof: {
      url: "https://www.nseindia.in/example?series=EQ&symbol=DEMO", source: "NSE", asOf: "2026-12-24T14:00:00Z" } },
    dates: { status: "cross-checked", sources: ["One", "Two"] },
    issueSizeCr: { status: "unconfirmed", sources: ["One"] },
  },
  conflicts: [{ field: "issueSizeCr", method: "tie", choices: [
    { sources: ["One"], value: 755.21 }, { sources: ["Two"], value: 750 },
  ] }],
};
const listing: Listing = { key: "sample", name: "A & B", symbol: "DEMO", type: "SME", listingDate: date,
  status: "unconfirmed", issuePrice: 100, listingPrice: 105.9, gainPercent: 5.9,
  reports: [{ sourceId: "groww", issuePrice: 100, listingPrice: 105.9 }] };
const raw = { version: 2, fetchedAt: "2026-12-24T05:00:00Z", fetchedAtIst: "24 Dec", refreshHours: 4,
  sources: [], ipos: [example], listings: [listing], origin: "vercel" };
const snapshot = snapshotSchema.parse(raw);

afterEach(() => vi.unstubAllGlobals());

describe("snapshot contract", () => {
  it("accepts the snapshot actually shipped and rejects false verification", () => {
    expect(snapshotSchema.parse(saved).listings).toHaveLength(saved.listings.length);
    expect(snapshotSchema.safeParse({ ...raw, listings: [{ ...listing, status: "verified" }] }).success).toBe(false);
  });
  it("uses the static backup on invalid API responses and never rolls back to older prices", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json(raw));
    vi.stubGlobal("fetch", request);
    expect(await readSnapshot()).toEqual(snapshot);
    expect(request.mock.calls.map(call => call[0])).toEqual(["/api/ipos", "/data/ipos.json"]);
    request.mockResolvedValueOnce(Response.json({ ...raw, fetchedAt: "2026-12-23T00:00:00Z" }));
    expect(await readSnapshot(snapshot)).toBe(snapshot);
  });
  it("uses Indian date boundaries and the four-hour publication windows", () => {
    expect(today(Date.parse(date + "T18:30:00Z"))).toBe("2026-12-25");
    expect(groups(snapshot, date).live.length).toBe(1);
    expect(groups(snapshot, "2026-12-25").closed.length).toBe(1);
    expect(groups(snapshot, "2026-12-31").closed.length).toBe(0);
    expect(groups(snapshot, "2027-01-23").listed.length).toBe(0);
    expect(shouldRefresh(snapshot, Date.parse(date + "T07:59:00Z"))).toBe(false);
    expect(shouldRefresh(snapshot, Date.parse(date + "T08:00:00Z"))).toBe(true);
  });
  it("supports symbol search, nulls last, positive, negative and flat returns", () => {
    expect(matches("demo")(example)).toBe(true);
    const items = [{ ...example, gmpPercent: null }, example];
    expect(sortIpos(items, "gmpPercent")[0]).toBe(example);
    const listings = [listing, { ...listing, gainPercent: -21 }, { ...listing, gainPercent: 0 }];
    expect(sortListings(listings, "lowest").map(i => percent(i.gainPercent, 2))).toEqual(["-21.00%", "0.00%", "+5.90%"]);
  });
});

it("renders source conflicts and confidence labels and escapes untrusted text and links", () => {
  const html = renderToStaticMarkup(<IpoCard item={example}/>);
  for (const label of ["Example &lt;Limited&gt;", "Verified", "Cross-checked", "Unconfirmed",
    "Shown · ₹755.21 Cr", "₹750 Cr", "consolidated total as of", "GMP median", "&amp;symbol=DEMO",
    "No consensus on issue size", "Estimated listing", "₹14,500"]) expect(html).toContain(label);
  const unsafe = structuredClone(example);
  unsafe.checks.subscription.proof!.url = "javascript:alert(1)";
  expect(renderToStaticMarkup(<IpoCard item={unsafe}/>)).not.toContain("javascript:");
});

it("displays opening prices, gain signs, exchange and evidence on confirmed cards", () => {
  const pending = renderToStaticMarkup(<ListingCard item={listing}/>);
  for (const label of ["A &amp; B", "Listing price", "₹105.90", "+5.90%", "Groww", "Awaiting verification"]) {
    expect(pending).toContain(label);
  }
  expect(pending).not.toContain("Estimated listing");
  const confirmed: Listing = { ...listing, status: "verified", proof: {
    exchange: "BSE", symbol: "DEMO", isin: "INE000C01013", listingDate: date, issuePrice: 100, listingPrice: 105.9,
    checkedAt: raw.fetchedAt, issueUrl: "https://www.bseindia.com/notice.pdf", openUrl: "https://www.bseindia.com/open.CSV",
  }};
  const html = renderToStaticMarkup(<ListingCard item={confirmed}/>);
  for (const label of ["Exchange verified", "SME · BSE", "BSE · DEMO", "Final issue price ₹100", "Opening price ₹105.90",
    confirmed.proof!.issueUrl, confirmed.proof!.openUrl]) expect(html).toContain(label);
});
