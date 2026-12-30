import { z } from "zod";

const day = z.iso.date();
const status = z.enum(["verified", "cross-checked", "unconfirmed"]);
const names = z.array(z.string());
const value = z.union([z.string(), z.number(), z.array(z.union([z.string(), z.number(), z.null()]))]);
const check = z.object({
  sources: names,
  status,
  proof: z.object({
    source: z.string(), url: z.string(), checkedAt: z.string().optional(),
    asOf: z.string().optional(), published: day.optional(),
  }).optional(),
});
const issuer = z.object({
  key: z.string(), name: z.string().min(1), symbol: z.string().nullish(),
  type: z.enum(["SME", "Mainboard"]),
});
const amount = z.number().nullable();
const ipo = issuer.extend({
  openDate: day, closeDate: day, listingDate: day.nullable(), exchange: z.string().nullable(),
  lotSize: amount, priceLower: amount, priceUpper: amount, issueSizeLabel: z.string().nullable(),
  retailLots: amount, retailLotSize: amount, retailMin: amount,
  subscription: amount, gmp: amount, gmpPercent: amount, estListing: amount,
  gmpMethod: z.string().nullish(), gmpSources: z.array(z.object({ source: z.string(), gmp: amount })),
  checks: z.record(z.string(), check),
  conflicts: z.array(z.object({
    field: z.string(), method: z.enum(["majority", "tie", "untimed", "official", "secondary"]),
    choices: z.array(z.object({ value, sources: names })),
  })),
});
const prices = z.object({ issuePrice: z.number().positive(), listingPrice: z.number().positive() });
const listing = issuer.extend({
  ...prices.shape, listingDate: day, status, gainPercent: z.number(),
  reports: z.array(prices.extend({ sourceId: z.enum(["groww", "fivepaisa", "moneycontrol"]) })),
  proof: prices.extend({
    exchange: z.enum(["NSE", "BSE"]), symbol: z.string(), isin: z.string(), listingDate: day,
    issueUrl: z.string(), openUrl: z.string(), checkedAt: z.string(),
  }).optional(),
}).refine(row => {
  const proof = row.proof;
  if (row.status !== "verified") return !proof;
  return proof && proof.symbol === row.symbol && proof.listingDate === row.listingDate &&
    proof.issuePrice === row.issuePrice && proof.listingPrice === row.listingPrice;
}, "Incomplete exchange proof");

export const snapshotSchema = z.object({
  version: z.literal(2),
  fetchedAt: z.iso.datetime(), fetchedAtIst: z.string(), refreshHours: z.number().positive(),
  canRefresh: z.boolean().default(false), origin: z.string().optional(),
  sources: z.array(z.object({ ok: z.boolean(), partial: z.boolean().optional() })),
  ipos: z.array(ipo), listings: z.array(listing).default([]),
}).refine(data => data.ipos.length + data.listings.length > 0, "Empty snapshot");

export type Snapshot = z.infer<typeof snapshotSchema>;
export type IPO = z.infer<typeof ipo>;
export type Listing = z.infer<typeof listing>;
export type Check = z.infer<typeof check>;
export type Group = "upcoming" | "live" | "closed" | "listed";
