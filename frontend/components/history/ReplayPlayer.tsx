"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { HistoryReplayFrameResult } from "@/lib/history";
import { fmtInt } from "@/lib/format";
import { ReplayGraph } from "./ReplayGraph";

function ChipList({ items, tone = "neutral" }: { items: string[]; tone?: "neutral" | "add" | "remove" }) {
  if (!items.length) return <span className="font-mono text-[10px] text-muted">—</span>;
  const cls =
    tone === "add"
      ? "border-[#2c6e49] bg-[#dff3e4] text-[#1c4a30]"
      : tone === "remove"
        ? "border-[#a12917] bg-[#ffe1db] text-[#7a1c0f]"
        : "border-line bg-white text-ink";
  const shown = items.slice(0, 24);
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((s, i) => (
        <span key={`${s}-${i}`} className={`inline-flex border px-1.5 py-0.5 font-mono text-[9px] ${cls}`}>
          {s}
        </span>
      ))}
      {items.length > shown.length && (
        <span className="font-mono text-[9px] text-muted">+{items.length - shown.length} more</span>
      )}
    </div>
  );
}

function DiffSection({ frame }: { frame: HistoryReplayFrameResult }) {
  if (!frame.diff) {
    return (
      <p className="border border-line bg-white p-2 font-mono text-[10px] text-muted">
        First frame in the selected range; no previous observed date to diff against.
      </p>
    );
  }
  const d = frame.diff;
  const labelById = new Map<string, string>();
  for (const n of [...frame.nodes, ...d.added_nodes, ...d.removed_nodes]) {
    labelById.set(n.id, n.label);
  }
  const edgeLabel = (source: string, target: string) =>
    `${labelById.get(source) ?? source} ↔ ${labelById.get(target) ?? target}`;
  const addedEdgeLabels = d.added_edges.map((e) => edgeLabel(e.source, e.target));
  const removedEdgeLabels = d.removed_edges.map((e) => edgeLabel(e.source, e.target));
  return (
    <div className="space-y-2 border border-ink bg-panel p-3">
      <div className="flex flex-wrap items-center gap-2 font-mono text-[9px] text-muted">
        <span className="border border-ink bg-ink px-1.5 py-0.5 font-bold text-lime">
          VS {d.prev_date}
        </span>
        <span>ADDED NODES {fmtInt(d.added_nodes.length)}</span>
        <span>REMOVED NODES {fmtInt(d.removed_nodes.length)}</span>
        <span>ADDED EDGES {fmtInt(d.added_edges.length)}</span>
        <span>REMOVED EDGES {fmtInt(d.removed_edges.length)}</span>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <div className="border border-line bg-white p-2">
          <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.1em] text-muted uppercase">
            Added members
          </span>
          <ChipList items={d.added_members} tone="add" />
        </div>
        <div className="border border-line bg-white p-2">
          <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.1em] text-muted uppercase">
            Removed members
          </span>
          <ChipList items={d.removed_members} tone="remove" />
        </div>
        <div className="border border-line bg-white p-2">
          <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.1em] text-muted uppercase">
            Added edges
          </span>
          <ChipList items={addedEdgeLabels} tone="add" />
        </div>
        <div className="border border-line bg-white p-2">
          <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.1em] text-muted uppercase">
            Removed edges
          </span>
          <ChipList items={removedEdgeLabels} tone="remove" />
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="border border-line bg-white p-2">
      <span className="block font-mono text-[8px] font-bold tracking-[0.1em] text-muted uppercase">
        {label}
      </span>
      <span className="mt-0.5 block text-[13px] font-bold">{value}</span>
    </div>
  );
}

export function ReplayPlayer({ initial }: { initial: HistoryReplayFrameResult }) {
  const [frame, setFrame] = useState<HistoryReplayFrameResult>(initial);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const requestSeq = useRef(0);

  const seedType = frame.seedType;
  const seed = frame.seed;
  const from = frame.from;
  const to = frame.to;

  const goTo = useCallback(
    async (date: string) => {
      const seq = ++requestSeq.current;
      setLoading(true);
      setError(null);
      try {
        const sp = new URLSearchParams({
          view: "replay-frame",
          seedType,
          seed,
          date,
        });
        if (from) sp.set("from", from);
        if (to) sp.set("to", to);
        const res = await fetch(`/api/history?${sp}`);
        const data = (await res.json()) as HistoryReplayFrameResult & { error?: string };
        if (!res.ok) throw new Error(data.error || "Failed to load replay frame");
        if (seq !== requestSeq.current) return;
        setFrame(data);
        if (data.reason || data.index < 0 || data.index >= data.dates.length - 1) {
          setPlaying(false);
        }
        if (typeof window !== "undefined") {
          const url = new URL(window.location.href);
          url.searchParams.set("tab", "replay");
          url.searchParams.set("seedType", data.seedType);
          url.searchParams.set("seed", data.seed);
          if (data.from) url.searchParams.set("from", data.from);
          if (data.to) url.searchParams.set("to", data.to);
          if (data.date) url.searchParams.set("date", data.date);
          window.history.replaceState(
            null,
            "",
            `${url.pathname}?${url.searchParams.toString()}`
          );
        }
      } catch (err) {
        if (seq === requestSeq.current) {
          setError(err instanceof Error ? err.message : "Failed to load replay frame");
          setPlaying(false);
        }
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [seedType, seed, from, to]
  );

  useEffect(() => {
    if (!playing) return;
    if (frame.reason || frame.index < 0 || frame.index >= frame.dates.length - 1) {
      return;
    }
    const next = frame.dates[frame.index + 1];
    const timer = setTimeout(() => {
      void goTo(next);
    }, 1000);
    return () => clearTimeout(timer);
  }, [playing, frame.index, frame.dates, frame.reason, goTo]);

  const togglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (frame.reason || frame.dates.length < 2) return;
    if (frame.index >= frame.dates.length - 1) {
      void (async () => {
        await goTo(frame.dates[0]);
        setPlaying(true);
      })();
      return;
    }
    setPlaying(true);
  };

  const seedId = `${frame.seedType}:${frame.seed}`;
  const seedHref =
    frame.seedType === "company"
      ? `/companies/${frame.seed}${frame.date ? `?date=${frame.date}` : ""}`
      : `/shareholders/${frame.seed}`;

  const canStep = !loading && !frame.reason && frame.dates.length > 1;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2 border border-ink bg-ink p-[10px]">
        <button
          type="button"
          onClick={() => frame.prevDate && void goTo(frame.prevDate)}
          disabled={!canStep || !frame.prevDate}
          className="inline-flex h-9 cursor-pointer items-center border-2 border-panel bg-panel px-3 font-mono text-[10px] font-extrabold tracking-wider text-ink uppercase hover:bg-lime disabled:cursor-not-allowed disabled:opacity-40"
        >
          ← Prev
        </button>
        <button
          type="button"
          onClick={togglePlay}
          disabled={!canStep}
          className="inline-flex h-9 cursor-pointer items-center border-2 border-ink bg-lime px-3 font-mono text-[10px] font-extrabold tracking-wider text-ink uppercase disabled:cursor-not-allowed disabled:opacity-40"
        >
          {playing ? "❚❚ Pause" : "▶ Play"}
        </button>
        <button
          type="button"
          onClick={() => frame.nextDate && void goTo(frame.nextDate)}
          disabled={!canStep || !frame.nextDate}
          className="inline-flex h-9 cursor-pointer items-center border-2 border-panel bg-panel px-3 font-mono text-[10px] font-extrabold tracking-wider text-ink uppercase hover:bg-lime disabled:cursor-not-allowed disabled:opacity-40"
        >
          Next →
        </button>
        <label className="block">
          <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.12em] text-panel uppercase">
            Frame date
          </span>
          <select
            value={frame.date ?? ""}
            onChange={(e) => void goTo(e.target.value)}
            disabled={!canStep}
            aria-label="Replay frame date"
            className="h-9 cursor-pointer appearance-none border border-ink bg-white pr-7 pl-3 text-[12px] outline-none disabled:cursor-not-allowed disabled:opacity-50"
          >
            {frame.dates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <div className="ml-auto font-mono text-[10px] text-panel">
          {frame.dates.length > 0
            ? `FRAME ${Math.max(1, frame.index + 1)} / ${frame.dates.length}`
            : "NO FRAMES"}
          {loading && <span className="ml-2 text-lime">LOADING…</span>}
        </div>
      </div>

      {error && (
        <div className="border border-ink bg-[#ffe1db] px-[13px] py-[10px] font-mono text-[10px] text-[#7a1c0f]">
          {error}
        </div>
      )}

      {frame.reason ? (
        <div className="border border-ink bg-panel p-6 font-mono text-[11px] text-muted">
          {frame.reason}
        </div>
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label="Frame date"
              value={
                <span className="flex flex-wrap items-center gap-2">
                  <span>{frame.date ?? "—"}</span>
                  {frame.seedLabel && (
                    <Link href={seedHref} className="text-[12px] font-medium text-[#2849c5] hover:underline">
                      {frame.seedLabel} →
                    </Link>
                  )}
                </span>
              }
            />
            <Stat label="Nodes / edges" value={`${fmtInt(frame.summary.nodes)} / ${fmtInt(frame.summary.edges)}`} />
            <Stat label="Cluster members" value={fmtInt(frame.summary.members.length)} />
            <Stat
              label="Seed status"
              value={
                frame.seedPresent ? (
                  <span className="font-mono text-[11px] text-[#1c4a30]">Observed</span>
                ) : (
                  <span className="font-mono text-[11px] text-[#7a1c0f]">Not observed on date</span>
                )
              }
            />
          </div>

          {!frame.seedPresent && (
            <p className="border border-ink bg-[#fff4d6] px-[13px] py-[10px] font-mono text-[10px] text-muted">
              Seed {frame.seedLabel ?? frame.seed} is not observed on {frame.date}; this frame has
              no cluster members. The diff below still shows what disappeared from the previous
              observed frame.
            </p>
          )}

          <ReplayGraph
            nodes={frame.nodes}
            edges={frame.edges}
            seedId={seedId}
            caps={frame.caps}
            truncated={frame.truncated}
          />

          <div className="border border-ink bg-panel p-3">
            <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.1em] text-muted uppercase">
              Cluster members · {frame.date ?? "—"}
            </span>
            <ChipList items={frame.summary.members} />
          </div>

          <DiffSection frame={frame} />
        </>
      )}
    </div>
  );
}
