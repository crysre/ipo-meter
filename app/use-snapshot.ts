"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { snapshotSchema, type Snapshot } from "./snapshot";
import { shouldRefresh } from "./model";

const key = ["ipo-snapshot"] as const;
export async function readSnapshot(previous?: Snapshot, signal?: AbortSignal) {
  for (const path of ["/api/ipos", "/data/ipos.json"]) {
    try {
      const timeout = AbortSignal.timeout(15000);
      const response = await fetch(path, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, cache: "no-store" });
      if (!response.ok) continue;
      const data = snapshotSchema.parse(await response.json());
      if (previous && Date.parse(previous.fetchedAt) >= Date.parse(data.fetchedAt)) return previous;
      return data;
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  throw new Error("Could not load IPO data. Try Refresh.");
}

export function useSnapshot() {
  const client = useQueryClient();
  const [now, setNow] = useState(0);
  const [message, setMessage] = useState("");
  const [publishing, setPublishing] = useState(false);
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => readSnapshot(client.getQueryData<Snapshot>(key), signal),
    retry: false, refetchOnWindowFocus: false, staleTime: Infinity,
  });
  useEffect(() => {
    function tick() {
      if (document.hidden) return;
      const time = Date.now();
      setNow(time);
      if (!publishing && (!data || shouldRefresh(data, time))) void refetch({ cancelRefetch: false });
    }
    setNow(Date.now());
    const id = setInterval(tick, 120000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [data, publishing, refetch]);

  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(""), 4000);
    return () => clearTimeout(id);
  }, [message]);

  async function refresh() {
    if (publishing || isFetching) return;
    setPublishing(true);
    try {
      if (data?.canRefresh) {
        const result = await fetch("/api/refresh", { method: "POST" });
        if (!result.ok || !(await result.json()).ok) throw new Error();
      }
      const result = await refetch({ throwOnError: true });
      setNow(Date.now());
      setMessage(data?.fetchedAt === result.data?.fetchedAt ? "No newer snapshot available." : "Updated");
    } catch {
      setMessage(data ? "Refresh failed. Showing the last saved snapshot." : "Unable to load IPO data.");
    } finally {
      setPublishing(false);
    }
  }
  return { data, now, message, refresh, busy: publishing || isFetching, isError };
}
