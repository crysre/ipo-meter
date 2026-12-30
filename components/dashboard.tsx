"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { ChartColumn, Moon, RefreshCw, Search, Sun, TrendingUp } from "lucide-react";
import { groups, matches, percent, sortIpos, sortListings, sorts, listingSorts, today } from "../app/model";
import type { Group } from "../app/snapshot";
import { useSnapshot } from "../app/use-snapshot";
import { IpoCard, ListingCard } from "./cards";
import { Button } from "./ui/button";

const Distribution = dynamic(() => import("./distribution"), { ssr: false });
const names = { upcoming: "Upcoming", live: "Live", closed: "Closed", listed: "Listing gains" };
const empty = {
  upcoming: "No upcoming IPOs right now", live: "No IPOs are open today",
  closed: "No IPOs are awaiting listing", listed: "No listings in the last 30 days",
};

function ThemeButton() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    function update() {
      let saved: string | null = null;
      try { saved = localStorage.getItem("ipo-chart-theme"); } catch { /* restricted storage */ }
      const active = saved === "dark" || (saved !== "light" && media.matches);
      document.documentElement.dataset.theme = active ? "dark" : "light";
      setDark(active);
    }
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  function toggle() {
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    setDark(!dark);
    try { localStorage.setItem("ipo-chart-theme", next); } catch { /* private browsing */ }
  }
  return <Button variant="outline" className="size-11 px-0" onClick={toggle} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}>
    {dark ? <Sun size={19}/> : <Moon size={19}/>}
  </Button>;
}

function Summary({ data, listed, day }: { data: ReturnType<typeof groups>; listed: boolean; day: string }) {
  const closing = data.live.filter(item => item.closeDate === day);
  const high = [...data.live, ...data.closed, ...data.upcoming]
    .filter(item => item.gmpPercent != null).sort((a,b) => b.gmpPercent! - a.gmpPercent!)[0];
  const best = sortListings(data.listed, "highest")[0];
  const stats = listed ? [
    ["Gainers", data.listed.filter(item => item.gainPercent > 0).length],
    ["Decliners", data.listed.filter(item => item.gainPercent < 0).length],
    ["Best debut", best ? percent(best.gainPercent, 2) : "—", best?.name],
  ] : [
    ["Live", data.live.length], ["Closing today", closing.length, closing.length === 1 ? closing[0].name : null],
    ["Highest GMP", high ? percent(high.gmpPercent) : "—", high?.name],
  ];
  return <dl className="panel grid grid-cols-[1fr_1.2fr_1.6fr] divide-x divide-line py-4">
    {stats.map(([label, value, note]) => <div className="min-w-0 px-3 sm:px-6" key={label}>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 text-xl leading-tight font-bold tracking-tight sm:text-2xl">{value}</dd>
      {note && <dd className="mt-1 truncate text-xs text-muted" title={String(note)}>{note}</dd>}
    </div>)}
  </dl>;
}

function Footer() {
  return <footer className="mt-8 space-y-2 border-t border-line pt-5 text-xs leading-relaxed text-muted">
    <p>GMP is an unofficial grey-market quote. It changes throughout the day and does not guarantee a listing price. This chart is for information only.</p>
    <p>We compare <a href="https://www.alphave.in/ipo">Alphave</a>, <a href="https://ipomaster.net/">IPO Master</a>, <a href="https://www.5paisa.com/ipo/initial-public-offerings">5paisa</a>, <a href="https://www.moneycontrol.com/ipo/">Moneycontrol</a> and <a href="https://groww.in/ipo">Groww</a>. GMP uses the median. Expand Source checks for competing prices and official documents.</p>
    <details><summary className="font-semibold">How verification works</summary>
      <p className="mt-2">Verified IPO terms come from <a href="https://www.nseindia.in/market-data/all-upcoming-issues-ipo">NSE</a> or a reviewed filing. A majority earns Cross-checked, as does a match between 5paisa and Moneycontrol when the other two disagree. Ties favour 5paisa, Moneycontrol, IPO Master and Alphave, in that order.</p>
      <p>Unconfirmed figures lack a second source, consensus or comparable timestamps. Exchange verified means the exchange confirmed the final issue price and opening price. Otherwise two matching provider pairs earn Cross-checked. We retry incomplete listing checks every four hours.</p>
    </details>
  </footer>;
}

export function Dashboard() {
  const { data, now, busy, refresh, message, isError } = useSnapshot();
  const [tab, setTab] = useState<Group>("live");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<keyof typeof sorts>("gmpPercent");
  const [listingSort, setListingSort] = useState<keyof typeof listingSorts>("recent");
  const [chart, setChart] = useState(false);
  useEffect(() => {
    function syncHash() { setTab(location.hash === "#listing-gains" ? "listed" : "live"); }
    syncHash();
    window.addEventListener("hashchange", syncHash);
    return () => window.removeEventListener("hashchange", syncHash);
  }, []);
  function select(group: Group) {
    setTab(group);
    history.replaceState(history.state, "", location.pathname + location.search + (group === "listed" ? "#listing-gains" : ""));
  }
  const day = today(now);
  const grouped = data && now ? groups(data, day) : null;
  const listed = tab === "listed";
  const active = grouped && tab !== "listed" ? sortIpos(grouped[tab].filter(matches(query)), sort) : [];
  const listings = grouped && listed ? sortListings(grouped.listed.filter(matches(query)), listingSort) : [];
  const options = listed ? listingSorts : sorts;
  return <main className="mx-auto max-w-3xl space-y-4 px-3 pt-6 pb-12 sm:px-6 sm:pt-10">
    <header className="flex items-center gap-2">
      <h1 className="mr-auto flex items-center gap-2 text-2xl font-bold tracking-tight sm:text-3xl">
        <span className="hidden rounded-xl bg-blue-700 p-2 text-white min-[380px]:block"><TrendingUp size={22}/></span>IPO Meter
      </h1>
      <ThemeButton />
      <Button onClick={refresh} disabled={busy} aria-busy={busy} className="px-3">
        <RefreshCw className={busy ? "motion-safe:animate-spin" : ""} size={15}/>Refresh
      </Button>
    </header>
    {data && grouped ? <>
      <p className="text-xs text-muted" id="updated">Last updated {data.fetchedAtIst} IST · Every {data.refreshHours} hours
        {now - Date.parse(data.fetchedAt) > data.refreshHours * 3600000 && " · Update overdue"}
        {data.sources.some(s => !s.ok || s.partial) && " · Partial source coverage"}
        {isError && " · Showing saved data"}</p>
      <Summary data={grouped} listed={listed} day={day}/>
      <div role="group" aria-label="IPO groups" className="grid grid-cols-2 gap-1 rounded-2xl bg-paper p-1 min-[565px]:grid-cols-4">
        {(Object.keys(names) as Group[]).map(group =>
          <Button key={group} variant="tab" className="px-1 text-[13px]" aria-pressed={group === tab}
            onClick={() => select(group)}>{names[group]} ({grouped[group].length})</Button>)}
      </div>
      <div className="flex gap-2">
        <label className="relative min-w-0 grow">
          <Search size={16} className="absolute top-3.5 left-3 text-muted" aria-hidden/>
          <input type="search" className="field w-full pl-9" placeholder="Search company" aria-label="Search by company name"
            value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <select className="field max-w-[46%]" aria-label={listed ? "Sort listings" : "Sort by"}
          value={listed ? listingSort : sort} onChange={event => listed
            ? setListingSort(event.target.value as keyof typeof listingSorts)
            : setSort(event.target.value as keyof typeof sorts)}>
          {Object.entries(options).map(([field, label]) => <option key={field} value={field}>{label}</option>)}
        </select>
        {listed && <Button variant="outline" aria-label="Show gain distribution" aria-pressed={chart}
          className="size-11 px-0 aria-pressed:text-brand" onClick={() => setChart(!chart)}><ChartColumn size={19}/></Button>}
      </div>
      {listed && <p className="text-xs leading-relaxed text-muted">Last 30 days · Final issue price to opening price. We use NSE for dual listings and BSE for BSE-only listings. Reports may arrive after market close.</p>}
      {listed && chart && listings.length > 0 && <Distribution items={listings}/>}
      <section className="space-y-3" aria-live="polite" aria-busy={busy} aria-label={names[tab]}>
        {active.map(item => <IpoCard key={item.key + item.openDate} item={item} />)}
        {listings.map(item => <ListingCard key={item.key + item.listingDate} item={item} />)}
        {!active.length && !listings.length && <p className="panel py-9 text-center text-muted">{query.trim() ? "No IPOs match your search" : empty[tab]}</p>}
      </section>
    </> : <p role="status" className="panel p-6 text-center">{isError ? "Could not load IPO data. Try Refresh." : "Loading IPOs…"}</p>}
    <Footer />
    {message && <p className="panel fixed bottom-5 left-1/2 z-10 -translate-x-1/2 px-4 py-3 text-center" role="status">{message}</p>}
  </main>;
}
