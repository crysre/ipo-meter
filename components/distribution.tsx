"use client";

import { BarChart, Bar, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Listing } from "../app/snapshot";

export default function Distribution({ items }: { items: Listing[] }) {
  const bins = [
    { label: "< −10%", count: 0, fill: "var(--loss)" },
    { label: "−10 to <0", count: 0, fill: "var(--loss)" },
    { label: "Flat", count: 0, fill: "var(--muted)" },
    { label: ">0 to 10", count: 0, fill: "var(--good)" },
    { label: ">10%", count: 0, fill: "var(--good)" },
  ];
  for (const { gainPercent: gain } of items) {
    bins[gain < -10 ? 0 : gain < 0 ? 1 : gain === 0 ? 2 : gain <= 10 ? 3 : 4].count++;
  }
  return <figure className="panel p-4 text-muted">
    <figcaption className="mb-4 text-sm font-medium text-ink">Listing gains (%) · {items.length} companies</figcaption>
    <ResponsiveContainer width="100%" height={190}>
      <BarChart data={bins} margin={{ top: 10, right: 0, left: -32, bottom: 0 }}>
        <CartesianGrid stroke="var(--line)" vertical={false}/>
        <XAxis dataKey="label" tick={{ fontSize: 10, fill: "var(--muted)" }} interval={0} axisLine={false} tickLine={false}/>
        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--muted)" }} axisLine={false} tickLine={false}/>
        <Tooltip cursor={{ fill: "var(--paper)" }} contentStyle={{ background: "var(--panel)", borderColor: "var(--line)" }}/>
        <Bar dataKey="count" name="Listings" radius={[5,5,0,0]} maxBarSize={54} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
    <ul className="sr-only">{bins.map(bin => <li key={bin.label}>{bin.label} · {bin.count}</li>)}</ul>
  </figure>;
}
