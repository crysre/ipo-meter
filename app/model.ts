import { groupOf, todayIst } from "../lib/derive";
import type { IPO, Listing, Snapshot } from "./snapshot";

export const today = (now: number) => todayIst(new Date(now));
export const unavailable = "Not available";
export const integer = new Intl.NumberFormat("en-IN");
const decimals = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function money(n: number | null) {
  if (n == null) return unavailable;
  return (n < 0 ? "-₹" : "₹") + (Number.isInteger(n) ? integer : decimals).format(Math.abs(n));
}
export function percent(n: number | null, digits = 1) {
  if (n == null) return unavailable;
  if (!n && digits === 1) return "0%";
  return (n > 0 ? "+" : "") + n.toFixed(digits) + "%";
}
export const multiple = (n: number | null) => n == null ? unavailable : n.toFixed(2) + "×";
const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const timeFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
export const dateLabel = (date: string | null) => date ? dayFormat.format(new Date(date)) : unavailable;
export const timeLabel = (date: string) => timeFormat.format(new Date(date)) + " IST";

export function groups(data: Snapshot, day: string) {
  const active: Record<"live" | "closed" | "upcoming", IPO[]> = { live: [], closed: [], upcoming: [] };
  for (const item of data.ipos) {
    const group = groupOf(item, day);
    if (group !== "listed") active[group].push(item);
  }
  const listed = data.listings.filter(item => {
    const age = Date.parse(day) - Date.parse(item.listingDate);
    return age >= 0 && age < 30 * 86400000;
  });
  return { ...active, listed };
}

export function matches(query: string) {
  const text = query.trim().toLowerCase();
  return ({ name, symbol }: IPO | Listing) =>
    name.toLowerCase().includes(text) || !!symbol?.toLowerCase().includes(text);
}
export const sorts = { gmpPercent: "GMP %", closeDate: "Closing date", listingDate: "Listing date", subscription: "Subscription" };
export const listingSorts = { recent: "Newest first", highest: "Highest gain", lowest: "Lowest gain" };

export function sortIpos(rows: IPO[], field: keyof typeof sorts) {
  const direction = field === "gmpPercent" || field === "subscription" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = a[field], y = b[field];
    if (x === y) return a.name.localeCompare(b.name);
    if (x === null) return 1;
    if (y === null) return -1;
    return (x < y ? -1 : 1) * direction;
  });
}

export function sortListings(rows: Listing[], sort: keyof typeof listingSorts) {
  return [...rows].sort((a, b) => sort === "recent" ? b.listingDate.localeCompare(a.listingDate)
    : (a.gainPercent - b.gainPercent) * (sort === "lowest" ? 1 : -1));
}

export function shouldRefresh(snapshot: Snapshot, now: number) {
  const interval = snapshot.refreshHours * 3600000;
  const fetched = Date.parse(snapshot.fetchedAt);
  const scheduled = snapshot.origin && snapshot.origin !== "local";
  return now - fetched >= interval || Boolean(scheduled && fetched < Math.floor(now / interval) * interval);
}
