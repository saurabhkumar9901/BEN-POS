"use client";

import { useState, type SyntheticEvent } from "react";

type MovementRun = {
  start_date: string;
  end_date: string;
  snapshots: number;
  gap_dates: string[];
  current: boolean;
};

type RunsResponse = {
  runs: MovementRun[];
  reentry_count: number;
  error?: string;
};

export function RunsDisclosure({
  investorKey,
  isin,
}: {
  investorKey: string;
  isin: string;
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<RunsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (data || loading) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ investor_key: investorKey, isin });
      const res = await fetch(`/api/movements/runs?${qs}`);
      const body = (await res.json()) as RunsResponse;
      if (!res.ok) {
        throw new Error(
          typeof body.error === "string" ? body.error : "Failed to load runs"
        );
      }
      setData(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load runs");
    } finally {
      setLoading(false);
    }
  }

  function onToggle(e: SyntheticEvent<HTMLDetailsElement>) {
    const isOpen = e.currentTarget.open;
    setOpen(isOpen);
    if (isOpen) void load();
  }

  return (
    <details className="mt-1" onToggle={onToggle}>
      <summary className="cursor-pointer font-mono text-[9px] font-bold text-[#2849c5] hover:underline">
        Runs
      </summary>
      {open && (
        <div className="mt-1 w-[230px] border border-ink bg-panel p-2 font-mono text-[9px] leading-[1.45]">
          {loading && <span className="text-muted">Loading observed runs…</span>}
          {!loading && error && <span className="text-[#a12917]">{error}</span>}
          {!loading && !error && data && data.runs.length === 0 && (
            <span className="text-muted">No observed runs.</span>
          )}
          {!loading && !error && data && data.runs.length > 0 && (
            <ol className="space-y-1">
              {data.runs.map((run, i) => (
                <li key={run.start_date}>
                  <span className="font-extrabold">RUN {i + 1}</span>{" "}
                  {run.start_date} → {run.end_date} · {run.snapshots} snapshot
                  {run.snapshots === 1 ? "" : "s"}
                  {run.current ? " · current" : ""}
                  {run.gap_dates.length > 0 && (
                    <span className="block text-muted">
                      GAP: {run.gap_dates.join(", ")}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </details>
  );
}
