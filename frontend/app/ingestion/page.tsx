"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fmtInt } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SectionHeading } from "@/components/ui";
import type { ArchiveRow, ArchiveView } from "@/lib/archive";

type Job = { state: string; step?: string; exitCode?: number };

const STATE_TONE: Record<string, string> = {
  running: "bg-blue text-white",
  done: "bg-lime text-ink",
  failed: "bg-pink text-ink",
  needs_restart: "bg-orange text-ink",
};

function kb(bytes: number): string {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function shortDate(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function RowState({ row }: { row: ArchiveRow }) {
  if (row.notLocal) return <Badge variant="pink">not local</Badge>;
  if (row.ingested) return <Badge variant="lime">ingested</Badge>;
  return <Badge variant="orange">pending</Badge>;
}

function Stat({ label, value, tone = "" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="bg-panel px-4 py-3">
      <div className="font-mono text-[9px] font-bold tracking-[0.16em] text-muted uppercase">
        {label}
      </div>
      <div className={`mt-1 font-mono text-[20px] font-extrabold ${tone}`}>{value}</div>
    </div>
  );
}

function ArchiveTable({ rows, empty }: { rows: ArchiveRow[]; empty: string }) {
  if (rows.length === 0) {
    return <p className="font-mono text-[11px] text-muted">{empty}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse font-mono text-[11px]">
        <thead>
          <tr className="border-b border-ink text-left text-[9px] uppercase tracking-wider text-muted">
            <th className="py-2 pr-3 font-bold">File</th>
            <th className="py-2 pr-3 text-right font-bold">Size</th>
            <th className="py-2 pr-3 font-bold">In archive</th>
            <th className="py-2 pr-3 font-bold">Ingested</th>
            <th className="py-2 pr-3 text-right font-bold">Rows</th>
            <th className="py-2 pr-3 text-right font-bold">Flagged</th>
            <th className="py-2 pr-3 font-bold">Date</th>
            <th className="py-2 pr-3 font-bold">ISIN</th>
            <th className="py-2 pr-3 font-bold">Depo</th>
            <th className="py-2 font-bold">State</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-b border-line align-top">
              <td className="max-w-[280px] truncate py-2 pr-3" title={row.rel}>
                {row.name}
              </td>
              <td className="py-2 pr-3 text-right text-muted">{kb(row.size)}</td>
              <td className="py-2 pr-3 text-muted">{shortDate(row.lastModified)}</td>
              <td className="py-2 pr-3 text-muted">
                {row.ingested ? shortDate(row.processedAt) : "—"}
              </td>
              <td className="py-2 pr-3 text-right">{row.rows === null ? "—" : fmtInt(row.rows)}</td>
              <td className="py-2 pr-3 text-right">
                {row.flagged === null ? "—" : fmtInt(row.flagged)}
              </td>
              <td className="py-2 pr-3">{row.benposDate || "—"}</td>
              <td className="py-2 pr-3">{row.isin || "—"}</td>
              <td className="py-2 pr-3 uppercase">{row.depository || "—"}</td>
              <td className="py-2">
                <RowState row={row} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function IngestionPage() {
  const [view, setView] = useState<ArchiveView | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [log, setLog] = useState("");
  const logRef = useRef<HTMLPreElement>(null);

  const load = useCallback(async (fresh = false) => {
    try {
      const r = await fetch(`/api/ingestion/archive${fresh ? "?refresh=1" : ""}`, {
        cache: "no-store",
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setView((await r.json()) as ArchiveView);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Async IIFE: the effect only schedules work, so nothing sets state
    // synchronously during mount (react-hooks/set-state-in-effect).
    (async () => {
      await load();
    })();
  }, [load]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [log]);

  useEffect(() => {
    if (!jobId) return;
    let stop = false;
    const poll = async () => {
      const r = await fetch(`/api/ingestion/ingest?job=${jobId}`, { cache: "no-store" });
      if (!r.ok || stop) return;
      const data = await r.json();
      setJob(data.status);
      setLog(data.tail ?? "");
      if (data.status?.state === "running") {
        setTimeout(poll, 2000);
      } else {
        setBusy(false);
        void load(true);
      }
    };
    void poll();
    return () => {
      stop = true;
    };
  }, [jobId, load]);

  async function run() {
    setBusy(true);
    setLog("");
    setJob({ state: "running", step: "ingest" });
    const r = await fetch("/api/ingestion/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ step: "ingest", force }),
    });
    if (!r.ok) {
      setBusy(false);
      setLog("Failed to start job.");
      return;
    }
    setJobId((await r.json()).jobId);
  }

  const totals = view?.totals;

  return (
    <div className="space-y-4 pt-6">
      <SectionHeading
        number="00"
        kicker="INGESTION"
        title="Feed the desk."
        right={<Badge variant="ink">{view ? `${view.bucket}` : "ARCHIVE"}</Badge>}
      />

      {error && (
        <Card className="border-orange">
          <CardHeader>
            <CardTitle>Archive unavailable</CardTitle>
            <Badge variant="orange">retry</Badge>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-[11px] break-all">{error}</p>
          </CardContent>
        </Card>
      )}

      {view && !view.ok && (
        <Card className="border-orange">
          <CardHeader>
            <CardTitle>Archive unavailable</CardTitle>
            <Badge variant="orange">{view.bucket}</Badge>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="font-mono text-[11px] break-all">{view.error}</p>
            <p className="font-mono text-[10px]/[1.5] text-muted">
              Ingesting from data/ still works — only the S3 listing failed. Check the read-only
              key in frontend/.env.local.
            </p>
          </CardContent>
        </Card>
      )}

      {totals && (
        <div className="grid grid-cols-2 gap-px border border-ink bg-ink md:grid-cols-4">
          <Stat label="In archive" value={fmtInt(totals.objects)} />
          <Stat label="Ingested" value={fmtInt(totals.ingested)} />
          <Stat label="Pending upload" value={fmtInt(totals.pending)} tone="text-orange" />
          <Stat label="Not local" value={fmtInt(totals.notLocal)} tone="text-pink" />
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>01 · BENPOS drops</CardTitle>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[9px] text-muted">
              {view ? view.prefix : "—"} · {loading ? "reading…" : `${kb(totals?.bytes ?? 0)}`}
            </span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setLoading(true);
                void load(true);
              }}
              disabled={loading}
            >
              Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <ArchiveTable
            rows={view?.drops ?? []}
            empty={
              view && !view.ok
                ? "Archive listing unavailable."
                : loading
                  ? "Reading archive…"
                  : "No BENPOS drops in the archive yet. The uploader adds them every 15 minutes."
            }
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>02 · Corporate actions</CardTitle>
          <span className="font-mono text-[9px] text-muted">
            {view ? `${view.prefix}ca/` : "—"} · newest .csv is used
          </span>
        </CardHeader>
        <CardContent>
          <ArchiveTable
            rows={view?.ca ?? []}
            empty={
              view && !view.ok ? "Archive listing unavailable." : "No CA csv archived yet."
            }
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>03 · Ingest</CardTitle>
          <span className="font-mono text-[9px] text-muted">
            process → parquet · build-db only when a drop was added
          </span>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex cursor-pointer items-center gap-2 border border-ink bg-panel px-3 py-[7px] font-mono text-[10px] font-bold">
              <input
                type="checkbox"
                checked={force}
                onChange={(e) => setForce(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#11120f]"
              />
              FORCE REPROCESS
            </label>
            <Button onClick={run} disabled={busy}>
              {busy ? "Working…" : "Ingest now"}
            </Button>
          </div>
          <p className="font-mono text-[9px]/[1.5] text-muted">
            Scheduled every 15 minutes from Task Scheduler; this button forces one run now.
            Objects in the bucket with no file on this desk stay marked{" "}
            <span className="font-bold">not local</span> — they are never pulled automatically.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Job console</CardTitle>
          {job && (
            <span
              className={`border border-ink px-2 py-1 font-mono text-[10px] font-extrabold uppercase ${
                STATE_TONE[job.state] ?? "bg-panel"
              }`}
            >
              {job.step ?? ""} · {job.state}
              {job.exitCode !== undefined ? ` (${job.exitCode})` : ""}
            </span>
          )}
        </CardHeader>
        <CardContent>
          <pre
            ref={logRef}
            className="max-h-80 overflow-y-auto border border-ink bg-ink p-3 font-mono text-[11px]/[1.5] whitespace-pre-wrap text-[#d6d8d0]"
          >
            {log || "No job yet. Ingest now runs process, then rebuilds the db only if a drop was added."}
          </pre>
          {job?.state === "needs_restart" && (
            <p className="mt-2 border border-ink bg-orange p-2 font-mono text-[10px] font-bold">
              DB STAYED LOCKED AFTER RETRIES — CLOSE ANY OTHER PROGRAM HOLDING benpos.duckdb, THEN
              CLICK INGEST NOW AGAIN.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
