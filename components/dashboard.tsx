"use client";

import { useEffect, useState } from "react";
import { groups, matches, percent, sortIpos, sortListings, sorts, listingSorts, today } from "../app/model";
import type { Group } from "../app/snapshot";
import { useSnapshot } from "../app/use-snapshot";
import { IpoCard, ListingCard } from "./cards";

const names = { upcoming: "Upcoming", live: "Live", closed: "Closed", listed: "Listing gains" };
const empty = {
  upcoming: "No upcoming IPOs", live: "No live IPOs", closed: "No closed IPOs",
  listed: "No listing prices available in the past 30 days",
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
  return <button type="button" className="icon-btn" onClick={toggle} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}>
    {dark ? <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.4v2.3M12 19.3v2.3M2.4 12h2.3M19.3 12h2.3M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6"/></svg> :
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20.5 13.4A8.6 8.6 0 0 1 10.6 3.5a8.6 8.6 0 1 0 9.9 9.9Z"/></svg>}
  </button>;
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
    ["Live", data.live.length], ["Closing today", closing.length, closing.length === 1 ? closing[0].name : closing.length ? "" : "None"],
    ["Highest GMP", high ? percent(high.gmpPercent) : "Not available", high?.name],
  ];
  return <section className="summary" aria-label="Summary">
    {stats.map(([label, value, note], index) => <div className="sum-card" key={label}>
      <div className="sum-label">{label}</div>
      <div className="sum-value">{value}</div>
      {index > 0 && <div className="sum-sub">{note}</div>}
    </div>)}
  </section>;
}

function Footer({ updated }: { updated: string }) {
  return <footer className="footer">
    <p id="updated">{updated}</p>
    <p>GMP is an unofficial, unregulated grey-market quote reported by third parties. It is not a price, a prediction or investment advice, and it changes through the day. This page is information only: it is not a recommendation to buy or sell.</p>
    <p className="sources">Sources include <a href="https://www.alphave.in/ipo" target="_blank" rel="noopener">Alphave</a>, <a href="https://ipomaster.net" target="_blank" rel="noopener">IPO Master</a>, <a href="https://www.5paisa.com/ipo/initial-public-offerings" target="_blank" rel="noopener">5paisa</a> and <a href="https://groww.in/ipo" target="_blank" rel="noopener">Groww</a>.</p>
    <p>Verified figures come from <a href="https://www.nseindia.in/market-data/all-upcoming-issues-ipo" target="_blank" rel="noopener">NSE</a> or a reviewed filing. Cross-checked means multiple sources agree by majority, or 5paisa and <a href="https://www.moneycontrol.com/ipo/" target="_blank" rel="noopener">Moneycontrol</a> agree while the other two differ. Unconfirmed figures lack agreement, comparable update times or a second source.</p>
    <p>For IPO terms, ties favour 5paisa, then Moneycontrol, IPO Master and Alphave. GMP uses the median of reported quotes. Expand “Source checks” to see the evidence.</p>
    <p>In Listing gains, “Exchange verified” means the exchange confirmed both prices. “Cross-checked” means at least two providers agree on the pair. Other results await verification. We retry missing reports every four hours.</p>
  </footer>;
}

export function Dashboard() {
  const { data, now, busy, refresh, message, isError } = useSnapshot();
  const [tab, setTab] = useState<Group>("live");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<keyof typeof sorts>("gmpPercent");
  const [listingSort, setListingSort] = useState<keyof typeof listingSorts>("recent");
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
  const updated = data ? "Last updated " + data.fetchedAtIst + " IST · scheduled every " + data.refreshHours + " hours" +
    (now - Date.parse(data.fetchedAt) > data.refreshHours * 3600000 ? " · Update overdue" : "") +
    (data.sources.some(s => !s.ok || s.partial) ? " · Partial source coverage" : "") +
    (isError ? " · Showing saved data" : "") : isError ? "No data loaded." : "Loading…";

  return <main className="wrap">
    <header className="topbar">
      <h1 className="title">IPO Chart</h1>
      <div className="topbar-actions">
        <ThemeButton />
        <button type="button" className="pill-btn" onClick={refresh} aria-busy={busy} disabled={busy}>
          {busy && data ? "Refreshing…" : "Refresh"}
        </button>
      </div>
    </header>
    {data && grouped ? <>
      <Summary data={grouped} listed={listed} day={day}/>
      <div role="group" aria-label="IPO groups" className="tabs">
        {(Object.keys(names) as Group[]).map(group =>
          <button key={group} type="button" className="tab" aria-pressed={group === tab}
            onClick={() => select(group)}>{names[group] + " ("}<span data-count={group}>{grouped[group].length}</span>)</button>)}
      </div>
      <div className="controls">
        <input type="search" className="search" placeholder="Search company" aria-label="Search by company name"
          autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} />
        <select className="sort" aria-label={listed ? "Sort listings" : "Sort by"}
          value={listed ? listingSort : sort} onChange={event => listed
            ? setListingSort(event.target.value as keyof typeof listingSorts)
            : setSort(event.target.value as keyof typeof sorts)}>
          {Object.entries(options).map(([field, label]) => <option key={field} value={field}>{label}</option>)}
        </select>
      </div>
      {listed && <p id="listing-note">Last 30 days · Gain or loss from the final issue price to the opening price. We use NSE for dual listings and BSE for BSE-only listings. Exchange reports may arrive after market close.</p>}
      <section className="list" aria-live="polite" aria-busy={busy} aria-label={names[tab]}>
        {active.map(item => <IpoCard key={item.key + item.openDate} item={item} />)}
        {listings.map(item => <ListingCard key={item.key + item.listingDate} item={item} />)}
      </section>
      {!active.length && !listings.length && <p className="empty">{query.trim() ? "No IPOs match your search" : empty[tab]}</p>}
    </> : isError && <p className="empty">Could not load IPO data. Tap Refresh to try again.</p>}
    <Footer updated={updated} />
    {message && <div className="toast" role="status">{message}</div>}
  </main>;
}
