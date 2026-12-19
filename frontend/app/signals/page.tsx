import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { fmtCompact, fmtInt } from "@/lib/format";
import {
  COMPANY_SIGNAL_TYPES,
  INVESTOR_SIGNAL_TYPES,
  SIGNAL_SORTS,
  SIGNAL_STREAKS,
  SIGNAL_TYPE_DESCRIPTIONS,
  SIGNAL_TYPE_LABELS,
  SIGNAL_WINDOWS,
  SignalsQueryError,
  signalsClusterMembers,
  signalsDates,
  signalsList,
  type CompanySignalRow,
  type InvestorSignalRow,
  type SignalDetails,
  type SignalMemberRow,
  type SignalSort,
  type SignalTab,
} from "@/lib/signals";
import { DataTable, SectionHeading } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SignalsDateSelect } from "@/components/signals/pickers";

type SP = { [k: string]: string | string[] | undefined };

const SEV_CLASS: Record<string, string> = {
  high: "border-[#a12917] bg-[#ffe1db] text-[#7a1c0f]",
  medium: "border-[#b54008] bg-[#ffe9d6] text-[#8a3006]",
  low: "border-[#8a8d85] bg-[#eeeadf] text-[#5f625b]",
};

const METRIC_LABELS: Record<string, string> = {
  holder_chg_pct: "Holder count change",
  qty_chg_pct: "Total quantity change",
  hhi_chg: "HHI change",
  top10_chg_pp: "Top-10 share change",
  prior_entries: "Prior entries",
  prior_exits: "Prior exits",
  overlap_entrants: "Overlapping entrants",
  activity_count: "Portfolio activity",
  accum_streak: "Accumulation streak",
  reduce_streak: "Reduction streak",
};

function parseNum(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const t = raw.trim();
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: digits }).format(v);
}

function fmtQty(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(v);
}

function fmtSignedQty(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${fmtQty(v)}`;
}

function metricLabel(metric: string): string {
  return METRIC_LABELS[metric] ?? metric;
}

function fmtMetric(metric: string, value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (metric === "holder_chg_pct" || metric === "qty_chg_pct") {
    return `${value > 0 ? "+" : ""}${fmtNum(value)}%`;
  }
  if (metric === "top10_chg_pp") {
    return `${value > 0 ? "+" : ""}${fmtNum(value)} pp`;
  }
  if (metric === "hhi_chg") {
    return `${value > 0 ? "+" : ""}${fmtNum(value)}`;
  }
  return fmtInt(value);
}

function windowLabel(type: string, window: number | null | undefined): string {
  if (window === null || window === undefined) return "—";
  if (type === "emerging_ownership_cluster") return `${window}w window`;
  return `trailing ${window} obs`;
}

function thresholdLabel(type: string, threshold: number | null | undefined): string {
  if (threshold === null || threshold === undefined) return "—";
  if (type === "persistent_accumulator" || type === "persistent_reducer") {
    return `${fmtInt(threshold)}+ periods`;
  }
  if (type === "emerging_ownership_cluster") {
    return `≥ ${fmtInt(threshold)} overlapping entrants`;
  }
  if (type === "company_anomaly") return `|z| ≥ ${fmtNum(threshold, 1)}`;
  return `z ≥ ${fmtNum(threshold, 1)}`;
}

function companyBaseline(r: CompanySignalRow): string {
  if (r.signal_type === "emerging_ownership_cluster") {
    return `seed ${r.related_company_name ?? r.related_isin ?? "—"} · ${
      r.baseline_sample_size ?? "—"
    } holders`;
  }
  if (r.baseline_median !== null) {
    return `median ${fmtNum(r.baseline_median)} · scale ${fmtNum(
      r.baseline_scale
    )} · n=${r.baseline_sample_size ?? "—"}`;
  }
  return "—";
}

function investorBaseline(r: InvestorSignalRow): string {
  if (r.streak_length !== null) {
    return `streak ${fmtInt(r.streak_length)} · since ${r.run_start_date ?? "—"}`;
  }
  if (r.baseline_median !== null) {
    return `median ${fmtNum(r.baseline_median)} · scale ${fmtNum(
      r.baseline_scale
    )} · n=${r.baseline_sample_size ?? "—"}`;
  }
  return "—";
}

function detailObject(details: SignalDetails): Record<string, unknown> {
  if (!details || Array.isArray(details)) return {};
  return details;
}

function detailNumber(details: SignalDetails, key: string): number | null {
  const value = detailObject(details)[key];
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function anomalyRows(details: SignalDetails): Record<string, unknown>[] {
  if (!Array.isArray(details)) return [];
  return details.filter(
    (x): x is Record<string, unknown> =>
      Boolean(x) && typeof x === "object" && !Array.isArray(x)
  );
}

function detailNumberFromObject(obj: Record<string, unknown>, key: string): number | null {
  const value = obj[key];
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function detailBoolFromObject(obj: Record<string, unknown>, key: string): boolean | null {
  const value = obj[key];
  return typeof value === "boolean" ? value : null;
}

function boolLabel(v: boolean | null): string {
  if (v === null) return "—";
  return v ? "yes" : "no";
}

function companySelKey(r: CompanySignalRow): string {
  return `${r.signal_type}|${r.isin}|${r.window_weeks ?? ""}`;
}

function investorSelKey(r: InvestorSignalRow): string {
  return `${r.signal_type}|${r.investor_key}|${r.window_weeks ?? ""}|${r.isin ?? ""}`;
}

function SeverityBadge({ severity }: { severity: string }) {
  return (
    <span
      className={`inline-flex border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase ${
        SEV_CLASS[severity] ?? SEV_CLASS.low
      }`}
    >
      {severity}
    </span>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div className="border border-ink bg-[#fff4d6] px-[13px] py-[10px] font-mono text-[9px] text-muted">
      {children}
    </div>
  );
}

function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <div className="border border-ink bg-[#ffe1db] px-[13px] py-[10px] font-mono text-[10px] text-[#7a1c0f]">
      {children}
    </div>
  );
}

function EmptyBox({ children }: { children: ReactNode }) {
  return (
    <div className="border border-ink bg-panel p-6 font-mono text-[11px] text-muted">
      {children}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.12em] text-panel uppercase">
        {label}
      </span>
      {children}
    </label>
  );
}

function SortLink({
  k,
  label,
  base,
  active,
  dir,
}: {
  k: SignalSort;
  label: string;
  base: URLSearchParams;
  active: SignalSort;
  dir: string;
}) {
  const p = new URLSearchParams(base);
  p.set("sort", k);
  const nextDir =
    active === k
      ? dir === "asc"
        ? "desc"
        : "asc"
      : k === "entity" || k === "type"
        ? "asc"
        : "desc";
  p.set("dir", nextDir);
  p.delete("page");
  p.delete("sel");
  const arrow = active === k ? (dir === "desc" ? " ↓" : " ↑") : "";
  return (
    <Link href={`/signals?${p.toString()}`} className="hover:text-ink hover:underline">
      {label}
      {arrow}
    </Link>
  );
}

function Pagination({
  base,
  page,
  pageSize,
  total,
}: {
  base: URLSearchParams;
  page: number;
  pageSize: number;
  total: number;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const href = (p: number) => {
    const q = new URLSearchParams(base);
    q.set("page", String(p));
    q.delete("sel");
    return `/signals?${q.toString()}`;
  };
  const linkClass =
    "inline-flex h-8 items-center border border-ink bg-panel px-3 font-mono text-[10px] font-bold uppercase hover:bg-lime";
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-muted">
      <span>
        Showing {fmtInt(from)}–{fmtInt(to)} of {fmtInt(total)}
        {total > 0 ? ` · page ${page} of ${pages}` : ""}
      </span>
      <div className="flex items-center gap-2">
        {page > 1 ? (
          <Link href={href(page - 1)} className={linkClass}>
            ← Prev
          </Link>
        ) : (
          <span className="inline-flex h-8 items-center border border-line px-3 opacity-50">
            ← Prev
          </span>
        )}
        {page < pages ? (
          <Link href={href(page + 1)} className={linkClass}>
            Next →
          </Link>
        ) : (
          <span className="inline-flex h-8 items-center border border-line px-3 opacity-50">
            Next →
          </span>
        )}
      </div>
    </div>
  );
}

function CompareItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="border border-line bg-white p-2">
      <span className="block font-mono text-[8px] font-bold tracking-[0.1em] text-muted uppercase">
        {label}
      </span>
      <span className="mt-0.5 block text-[12px] font-medium break-words">{children}</span>
    </div>
  );
}

function SignalDetailPanel({
  row,
  kind,
  date,
  members,
  membersError,
  closeHref,
}: {
  row: CompanySignalRow | InvestorSignalRow;
  kind: SignalTab;
  date: string;
  members?: SignalMemberRow[] | null;
  membersError?: string | null;
  closeHref: string;
}) {
  const companyRow = kind === "companies" ? (row as CompanySignalRow) : null;
  const investorRow = kind === "investors" ? (row as InvestorSignalRow) : null;
  const type = row.signal_type;
  const label = SIGNAL_TYPE_LABELS[type] ?? type;
  const isAnomaly = type === "company_anomaly";
  const isFlowCluster =
    type === "unusual_entry_cluster" || type === "unusual_exit_cluster";
  const isEmerging = type === "emerging_ownership_cluster";
  const isPersistent =
    type === "persistent_accumulator" || type === "persistent_reducer";
  const isActivity = type === "investor_activity_spike";

  const anomaly = anomalyRows(row.details);
  const priorMin = detailNumber(row.details, "prior_min");
  const priorMax = detailNumber(row.details, "prior_max");
  const detailZ = detailNumber(row.details, "z");

  return (
    <div className="border-2 border-ink bg-panel p-4 shadow-[4px_4px_0_var(--color-ink)]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <span className="font-mono text-[9px] font-bold text-muted uppercase">
            Selected signal · {row.benpos_date}
          </span>
          <h3 className="mt-0.5 text-[18px] leading-tight font-bold">{label}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <SeverityBadge severity={row.severity} />
            <span className="font-mono text-[10px] text-muted">
              score {isPersistent || isEmerging ? fmtInt(row.score) : fmtNum(row.score)}
            </span>
            <span className="font-mono text-[10px] text-muted">
              {windowLabel(type, row.window_weeks)}
            </span>
          </div>
        </div>
        <Link
          href={closeHref}
          className="inline-flex h-8 items-center border border-ink bg-white px-3 font-mono text-[10px] font-bold uppercase hover:bg-lime"
        >
          Close ×
        </Link>
      </div>

      <p className="mt-3 border border-line bg-white p-2 font-mono text-[10px] leading-relaxed text-ink">
        {row.explanation}
      </p>

      {companyRow && (
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px]">
          <Link
            href={`/companies/${companyRow.isin}?date=${date}`}
            className="font-medium text-[#2849c5] hover:underline"
          >
            {companyRow.company_name ?? companyRow.isin} →
          </Link>
          <span className="font-mono text-[9px] text-muted">{companyRow.isin}</span>
          {companyRow.related_isin && (
            <span className="font-mono text-[10px] text-muted">
              seed:{" "}
              <Link
                href={`/companies/${companyRow.related_isin}?date=${
                  companyRow.baseline_date ?? date
                }`}
                className="font-medium text-[#2849c5] hover:underline"
              >
                {companyRow.related_company_name ?? companyRow.related_isin} →
              </Link>
            </span>
          )}
        </div>
      )}
      {investorRow && (
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px]">
          <Link
            href={`/shareholders/${investorRow.investor_key}`}
            className="font-medium text-[#2849c5] hover:underline"
          >
            {investorRow.holder ?? investorRow.investor_key} →
          </Link>
          {investorRow.isin && (
            <span className="font-mono text-[10px] text-muted">
              company:{" "}
              <Link
                href={`/companies/${investorRow.isin}?date=${date}`}
                className="font-medium text-[#2849c5] hover:underline"
              >
                {investorRow.company_name ?? investorRow.isin} →
              </Link>
            </span>
          )}
        </div>
      )}

      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {companyRow && isAnomaly && (
          <>
            <CompareItem label="Metric">{metricLabel(companyRow.metric_name)}</CompareItem>
            <CompareItem label="Observed">
              {fmtMetric(companyRow.metric_name, companyRow.metric_value)}
            </CompareItem>
            <CompareItem label="Baseline median">
              {fmtNum(companyRow.baseline_median)}
            </CompareItem>
            <CompareItem label="Baseline scale">
              {fmtNum(companyRow.baseline_scale)}
            </CompareItem>
            <CompareItem label="Sample size">
              {fmtInt(companyRow.baseline_sample_size)}
            </CompareItem>
            <CompareItem label="Threshold">
              {thresholdLabel(type, companyRow.threshold)}
            </CompareItem>
            <CompareItem label="Score (max |z|)">{fmtNum(companyRow.score)}</CompareItem>
            <CompareItem label="Window">
              {windowLabel(type, companyRow.window_weeks)}
            </CompareItem>
          </>
        )}
        {companyRow && isFlowCluster && (
          <>
            <CompareItem label="Metric">{metricLabel(companyRow.metric_name)}</CompareItem>
            <CompareItem label="Observed">
              {fmtMetric(companyRow.metric_name, companyRow.metric_value)}
            </CompareItem>
            <CompareItem label="Baseline median">
              {fmtNum(companyRow.baseline_median)}
            </CompareItem>
            <CompareItem label="Baseline scale">
              {fmtNum(companyRow.baseline_scale)}
            </CompareItem>
            <CompareItem label="Sample size">
              {fmtInt(companyRow.baseline_sample_size)}
            </CompareItem>
            <CompareItem label="Prior range">
              {fmtNum(priorMin)} – {fmtNum(priorMax)}
            </CompareItem>
            <CompareItem label="z-score">{fmtNum(detailZ ?? companyRow.score)}</CompareItem>
            <CompareItem label="Threshold">
              {thresholdLabel(type, companyRow.threshold)}
            </CompareItem>
          </>
        )}
        {companyRow && isEmerging && (
          <>
            <CompareItem label="Overlapping entrants">
              {fmtInt(companyRow.metric_value)}
            </CompareItem>
            <CompareItem label="Entrants in window">
              {fmtInt(detailNumber(row.details, "entrant_count"))}
            </CompareItem>
            <CompareItem label="Seed company">
              {companyRow.related_isin ? (
                <Link
                  href={`/companies/${companyRow.related_isin}?date=${
                    companyRow.baseline_date ?? date
                  }`}
                  className="text-[#2849c5] hover:underline"
                >
                  {companyRow.related_company_name ?? companyRow.related_isin}
                </Link>
              ) : (
                "—"
              )}
            </CompareItem>
            <CompareItem label="Baseline date">
              {companyRow.baseline_date ?? "—"}
            </CompareItem>
            <CompareItem label="Seed active holders">
              {fmtInt(companyRow.baseline_sample_size)}
            </CompareItem>
            <CompareItem label="Threshold">
              {thresholdLabel(type, companyRow.threshold)}
            </CompareItem>
            <CompareItem label="Window">
              {windowLabel(type, companyRow.window_weeks)}
            </CompareItem>
            <CompareItem label="Score">{fmtInt(companyRow.score)}</CompareItem>
          </>
        )}
        {investorRow && isPersistent && (
          <>
            <CompareItem label="Streak length">
              {fmtInt(investorRow.streak_length)}
            </CompareItem>
            <CompareItem label="Run start">{investorRow.run_start_date ?? "—"}</CompareItem>
            <CompareItem label="Current qty">
              {fmtQty(investorRow.current_qty)}
            </CompareItem>
            <CompareItem label="Latest delta">
              {fmtSignedQty(investorRow.delta_qty_adj)}
            </CompareItem>
            <CompareItem label="Threshold">
              {thresholdLabel(type, investorRow.threshold)}
            </CompareItem>
            <CompareItem label="Score">{fmtInt(investorRow.score)}</CompareItem>
          </>
        )}
        {investorRow && isActivity && (
          <>
            <CompareItem label="Activity count">
              {fmtInt(investorRow.metric_value)}
            </CompareItem>
            <CompareItem label="Entries">
              {fmtInt(detailNumber(row.details, "entries"))}
            </CompareItem>
            <CompareItem label="Exits">
              {fmtInt(detailNumber(row.details, "exits"))}
            </CompareItem>
            <CompareItem label="Increases">
              {fmtInt(detailNumber(row.details, "increases"))}
            </CompareItem>
            <CompareItem label="Reductions">
              {fmtInt(detailNumber(row.details, "reductions"))}
            </CompareItem>
            <CompareItem label="Baseline median">
              {fmtNum(investorRow.baseline_median)}
            </CompareItem>
            <CompareItem label="Baseline scale">
              {fmtNum(investorRow.baseline_scale)}
            </CompareItem>
            <CompareItem label="Sample size">
              {fmtInt(investorRow.baseline_sample_size)}
            </CompareItem>
            <CompareItem label="Prior range">
              {fmtNum(priorMin)} – {fmtNum(priorMax)}
            </CompareItem>
            <CompareItem label="z-score">
              {fmtNum(detailZ ?? investorRow.score)}
            </CompareItem>
            <CompareItem label="Threshold">
              {thresholdLabel(type, investorRow.threshold)}
            </CompareItem>
            <CompareItem label="Window">
              {windowLabel(type, investorRow.window_weeks)}
            </CompareItem>
          </>
        )}
      </div>

      {companyRow && isAnomaly && anomaly.length > 0 && (
        <div className="mt-3">
          <span className="mb-1 block font-mono text-[9px] font-bold tracking-[0.1em] text-muted uppercase">
            Metric comparison
          </span>
          <div className="overflow-x-auto border border-ink bg-panel">
            <table className="w-full min-w-[680px] border-collapse text-[11px]">
              <thead>
                <tr className="border-b border-ink bg-[#e8e4d9] text-left font-mono text-[8px] font-extrabold tracking-[0.08em] text-muted uppercase">
                  <th className="px-2 py-2">Metric</th>
                  <th className="px-2 py-2">Value</th>
                  <th className="px-2 py-2">z</th>
                  <th className="px-2 py-2">Median</th>
                  <th className="px-2 py-2">Scale</th>
                  <th className="px-2 py-2">n</th>
                  <th className="px-2 py-2">Prior min</th>
                  <th className="px-2 py-2">Prior max</th>
                  <th className="px-2 py-2">Outside</th>
                  <th className="px-2 py-2">Material</th>
                  <th className="px-2 py-2">Qualified</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#dedacf] tabular-nums">
                {anomaly.map((m, i) => {
                  const metric = String(m.metric_name ?? "");
                  return (
                    <tr key={`${metric}-${i}`}>
                      <td className="px-2 py-2 font-medium">{metricLabel(metric)}</td>
                      <td className="px-2 py-2">
                        {fmtMetric(metric, detailNumberFromObject(m, "value"))}
                      </td>
                      <td className="px-2 py-2">{fmtNum(detailNumberFromObject(m, "z"))}</td>
                      <td className="px-2 py-2">
                        {fmtNum(detailNumberFromObject(m, "median"))}
                      </td>
                      <td className="px-2 py-2">
                        {fmtNum(detailNumberFromObject(m, "scale"))}
                      </td>
                      <td className="px-2 py-2">
                        {fmtInt(detailNumberFromObject(m, "sample_size"))}
                      </td>
                      <td className="px-2 py-2">
                        {fmtNum(detailNumberFromObject(m, "prior_min"))}
                      </td>
                      <td className="px-2 py-2">
                        {fmtNum(detailNumberFromObject(m, "prior_max"))}
                      </td>
                      <td className="px-2 py-2">
                        {boolLabel(detailBoolFromObject(m, "outside_range"))}
                      </td>
                      <td className="px-2 py-2">
                        {boolLabel(detailBoolFromObject(m, "materiality_ok"))}
                      </td>
                      <td className="px-2 py-2">
                        {boolLabel(detailBoolFromObject(m, "qualified"))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {companyRow && isEmerging && (
        <div className="mt-3">
          <span className="mb-1 block font-mono text-[9px] font-bold tracking-[0.1em] text-muted uppercase">
            Cluster members
          </span>
          {membersError ? (
            <ErrorBox>{membersError}</ErrorBox>
          ) : members && members.length > 0 ? (
            <div className="overflow-x-auto border border-ink bg-panel">
              <table className="w-full min-w-[560px] border-collapse text-[11px]">
                <thead>
                  <tr className="border-b border-ink bg-[#e8e4d9] text-left font-mono text-[8px] font-extrabold tracking-[0.08em] text-muted uppercase">
                    <th className="px-2 py-2">Investor</th>
                    <th className="px-2 py-2">Investor key</th>
                    <th className="px-2 py-2">Seed company</th>
                    <th className="px-2 py-2">Baseline</th>
                    <th className="px-2 py-2">Seed holders</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#dedacf]">
                  {members.map((m) => (
                    <tr key={`${m.investor_key}-${m.seed_isin}`}>
                      <td className="px-2 py-2">
                        <Link
                          href={`/shareholders/${m.investor_key}`}
                          className="font-medium text-[#2849c5] hover:underline"
                        >
                          {m.holder ?? m.investor_key}
                        </Link>
                      </td>
                      <td className="px-2 py-2 font-mono text-[9px] text-muted">
                        {m.investor_key}
                      </td>
                      <td className="px-2 py-2">
                        <Link
                          href={`/companies/${m.seed_isin}?date=${
                            m.baseline_date ?? date
                          }`}
                          className="text-[#2849c5] hover:underline"
                        >
                          {m.seed_company_name ?? m.seed_isin}
                        </Link>
                      </td>
                      <td className="px-2 py-2">{m.baseline_date ?? "—"}</td>
                      <td className="px-2 py-2">{fmtInt(m.seed_baseline_holders)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="border border-line bg-white p-2 font-mono text-[10px] text-muted">
              No member rows found for this signal.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export default function SignalsPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <Suspense fallback={<p className="py-10 font-mono text-sm text-muted">Loading signals…</p>}>
      <SignalsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function SignalsContent({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const get = (k: string) => {
    const v = sp[k];
    return Array.isArray(v) ? v[0] : v ?? "";
  };

  const dates = await signalsDates();
  if (!dates.length) {
    return (
      <div className="space-y-4 pt-6">
        <SectionHeading
          number="07"
          kicker="SIGNALS"
          title="Surface statistically unusual ownership activity."
        />
        <EmptyBox>
          Signals need at least one holdings snapshot. Upload a BENPOS drop to begin.
        </EmptyBox>
      </div>
    );
  }

  const requestedDate = get("date").trim();
  const date = dates.includes(requestedDate) ? requestedDate : dates[0];
  const rawTab = get("tab").trim().toLowerCase();
  const tab: SignalTab = rawTab === "investors" ? "investors" : "companies";
  const allowedTypes = tab === "companies" ? COMPANY_SIGNAL_TYPES : INVESTOR_SIGNAL_TYPES;
  const rawType = get("type").trim().toLowerCase();
  const type =
    rawType !== "all" && (allowedTypes as readonly string[]).includes(rawType)
      ? rawType
      : "";
  const rawSeverity = get("severity").trim().toLowerCase();
  const severity =
    rawSeverity && (["high", "medium", "low"] as readonly string[]).includes(rawSeverity)
      ? rawSeverity
      : "";
  const rawWindow = parseNum(get("window"));
  const window =
    rawWindow !== undefined && (SIGNAL_WINDOWS as readonly number[]).includes(rawWindow)
      ? rawWindow
      : null;
  const rawStreak = parseNum(get("minStreak"));
  const minStreak =
    rawStreak !== undefined && (SIGNAL_STREAKS as readonly number[]).includes(rawStreak)
      ? rawStreak
      : 4;
  const q = get("q").trim();
  const rawSort = get("sort").trim().toLowerCase();
  const sort: SignalSort = (SIGNAL_SORTS as readonly string[]).includes(rawSort)
    ? (rawSort as SignalSort)
    : "score";
  const defaultDir = sort === "entity" || sort === "type" ? "asc" : "desc";
  const rawDir = get("dir").trim().toLowerCase();
  const dir = rawDir === "asc" || rawDir === "desc" ? rawDir : defaultDir;
  const page = Math.max(1, Math.floor(parseNum(get("page")) ?? 1));
  const sel = get("sel").trim();

  const tabClass = (active: boolean) =>
    `inline-flex h-9 items-center border-2 border-ink px-4 font-mono text-[11px] font-extrabold tracking-wider uppercase ${
      active ? "bg-ink text-lime" : "bg-panel hover:bg-lime hover:text-ink"
    }`;
  const clearClass =
    "inline-flex h-9 items-center border-2 border-panel px-4 font-mono text-[11px] font-extrabold tracking-wider text-panel uppercase hover:bg-panel hover:text-ink";

  const tabHref = (target: SignalTab) => {
    const p = new URLSearchParams();
    p.set("date", date);
    p.set("tab", target);
    if (severity) p.set("severity", severity);
    if (window !== null) p.set("window", String(window));
    if (minStreak !== 4) p.set("minStreak", String(minStreak));
    if (q) p.set("q", q);
    return `/signals?${p.toString()}`;
  };

  const clearHref = (target: SignalTab) => {
    const p = new URLSearchParams();
    p.set("date", date);
    p.set("tab", target);
    return `/signals?${p.toString()}`;
  };

  const baseParams = new URLSearchParams();
  baseParams.set("date", date);
  baseParams.set("tab", tab);
  if (type) baseParams.set("type", type);
  if (severity) baseParams.set("severity", severity);
  if (window !== null) baseParams.set("window", String(window));
  if (minStreak !== 4) baseParams.set("minStreak", String(minStreak));
  if (q) baseParams.set("q", q);
  if (sort !== "score") baseParams.set("sort", sort);
  if (dir !== defaultDir) baseParams.set("dir", dir);

  const dateQuery = new URLSearchParams();
  dateQuery.set("tab", tab);
  if (type) dateQuery.set("type", type);
  if (severity) dateQuery.set("severity", severity);
  if (window !== null) dateQuery.set("window", String(window));
  if (minStreak !== 4) dateQuery.set("minStreak", String(minStreak));
  if (q) dateQuery.set("q", q);
  if (sort !== "score") dateQuery.set("sort", sort);
  if (dir !== defaultDir) dateQuery.set("dir", dir);

  let result: Awaited<ReturnType<typeof signalsList>> | null = null;
  let error: string | null = null;
  try {
    result = await signalsList({
      tab,
      date,
      type: type || undefined,
      severity: severity || undefined,
      window: window === null ? undefined : window,
      minStreak,
      q: q || undefined,
      sort,
      dir,
      page,
      pageSize: 50,
    });
  } catch (err) {
    if (err instanceof SignalsQueryError) error = err.message;
    else throw err;
  }

  const snapshotCount = result?.snapshotCount ?? dates.length;
  const rows = result?.rows ?? [];
  const companyRows = tab === "companies" ? (rows as CompanySignalRow[]) : [];
  const investorRows = tab === "investors" ? (rows as InvestorSignalRow[]) : [];
  const selectedCompany = companyRows.find((r) => companySelKey(r) === sel) ?? null;
  const selectedInvestor = investorRows.find((r) => investorSelKey(r) === sel) ?? null;

  let members: SignalMemberRow[] | null = null;
  let membersError: string | null = null;
  if (selectedCompany && selectedCompany.signal_type === "emerging_ownership_cluster") {
    try {
      const res = await signalsClusterMembers({
        date,
        company: selectedCompany.isin,
        window: selectedCompany.window_weeks ?? 4,
      });
      members = res.rows;
    } catch (err) {
      if (err instanceof SignalsQueryError) membersError = err.message;
      else throw err;
    }
  }

  const closeParams = new URLSearchParams(baseParams);
  if (page > 1) closeParams.set("page", String(page));
  const closeHref = `/signals?${closeParams.toString()}`;

  const detailHref = (key: string) => {
    const p = new URLSearchParams(baseParams);
    if (page > 1) p.set("page", String(page));
    p.set("sel", key);
    return `/signals?${p.toString()}`;
  };

  const filterFields = (
    <>
      <Field label="Signal type">
        <Select name="type" defaultValue={type || "all"} className="w-[210px]">
          <option value="all">All types</option>
          {(allowedTypes as readonly string[]).map((t) => (
            <option key={t} value={t}>
              {SIGNAL_TYPE_LABELS[t] ?? t}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Severity">
        <Select name="severity" defaultValue={severity || "all"} className="w-[120px]">
          <option value="all">All</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </Select>
      </Field>
      <Field label="Window / baseline">
        <Select
          name="window"
          defaultValue={window === null ? "" : String(window)}
          className="w-[130px]"
        >
          <option value="">Default</option>
          {SIGNAL_WINDOWS.map((w) => (
            <option key={w} value={w}>
              {w}w
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Min streak">
        <Select name="minStreak" defaultValue={String(minStreak)} className="w-[110px]">
          {SIGNAL_STREAKS.map((s) => (
            <option key={s} value={s}>
              {s}+
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Search">
        <Input
          name="q"
          defaultValue={q}
          placeholder={tab === "companies" ? "Company or ISIN" : "Investor, company or ISIN"}
          className="w-[220px]"
        />
      </Field>
    </>
  );

  const form = (
    <form action="/signals" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
      <input type="hidden" name="date" value={date} />
      <input type="hidden" name="tab" value={tab} />
      {sort !== "score" && <input type="hidden" name="sort" value={sort} />}
      {dir !== defaultDir && <input type="hidden" name="dir" value={dir} />}
      <div className="flex flex-wrap items-end gap-2">
        {filterFields}
        <Button type="submit" variant="danger">
          Apply
        </Button>
        <Link href={clearHref(tab)} className={clearClass}>
          Clear
        </Link>
      </div>
    </form>
  );

  const activeFilterText = [
    type ? `type=${type}` : "",
    severity ? `severity=${severity}` : "",
    window !== null ? `window=${window}w` : "",
    minStreak !== 4 ? `minStreak=${minStreak}` : "",
    q ? `q=${q}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  let body: ReactNode;
  if (error) {
    body = <ErrorBox>{error}</ErrorBox>;
  } else if (result) {
    const selectedRow = tab === "companies" ? selectedCompany : selectedInvestor;
    const selectedKey = selectedCompany
      ? companySelKey(selectedCompany)
      : selectedInvestor
        ? investorSelKey(selectedInvestor)
        : "";
    const sortLabels: [SignalSort, string][] = [
      ["score", "Score"],
      ["severity", "Severity"],
      ["entity", tab === "companies" ? "Company" : "Investor"],
      ["type", "Type"],
    ];

    body = (
      <>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10px] text-muted">
          <span>SORT</span>
          {sortLabels.map(([k, label]) => (
            <span key={k}>
              <SortLink k={k} label={label} base={baseParams} active={sort} dir={dir} />
            </span>
          ))}
          {activeFilterText && <span>· FILTERS: {activeFilterText}</span>}
        </div>

        {selectedRow && (
          <SignalDetailPanel
            row={selectedRow}
            kind={tab}
            date={date}
            members={members}
            membersError={membersError}
            closeHref={closeHref}
          />
        )}

        {result.total === 0 ? (
          <EmptyBox>
            {snapshotCount < 2 ? (
              <>
                Only one observed snapshot ({date}) is available. Signals compare each entity
                against its own trailing observations (minimum 8) and persistent streaks need
                4 consecutive observed periods, so no signals can be triggered yet.
              </>
            ) : (
              <>
                No signals match the current filters. Statistical baselines need at least 8
                prior observations; persistent streaks need 4 consecutive observed periods.
                This dataset has {snapshotCount} observed snapshots. Try clearing filters or
                choosing a wider window.
              </>
            )}
          </EmptyBox>
        ) : tab === "companies" ? (
          <DataTable
            head={[
              "Company",
              "Signal",
              "Severity",
              "Score",
              "Window",
              "Observed",
              "Baseline",
              "Trigger",
              "",
            ]}
          >
            {companyRows.map((r) => {
              const key = companySelKey(r);
              const selected = key === selectedKey;
              return (
                <tr
                  key={`${key}|${r.benpos_date}`}
                  className={`transition-colors hover:bg-[#eeeadf] ${
                    selected ? "bg-[#fff4d6]" : ""
                  }`}
                >
                  <td className="max-w-[220px] px-3 py-[11px]">
                    <Link
                      href={`/companies/${r.isin}?date=${date}`}
                      className="font-medium text-[#2849c5] hover:underline"
                    >
                      {r.company_name ?? r.isin}
                    </Link>
                    <span className="block font-mono text-[9px] text-muted">{r.isin}</span>
                  </td>
                  <td className="max-w-[190px] px-3 py-[11px]">
                    <span
                      className="font-medium"
                      title={SIGNAL_TYPE_DESCRIPTIONS[r.signal_type]}
                    >
                      {SIGNAL_TYPE_LABELS[r.signal_type] ?? r.signal_type}
                    </span>
                  </td>
                  <td className="px-3 py-[11px]">
                    <SeverityBadge severity={r.severity} />
                  </td>
                  <td className="px-3 py-[11px] text-right">
                    {r.signal_type === "emerging_ownership_cluster"
                      ? fmtInt(r.score)
                      : fmtNum(r.score)}
                  </td>
                  <td className="px-3 py-[11px] font-mono text-[10px]">
                    {windowLabel(r.signal_type, r.window_weeks)}
                  </td>
                  <td className="px-3 py-[11px]">
                    <span className="block font-mono text-[9px] text-muted">
                      {metricLabel(r.metric_name)}
                    </span>
                    <span className="font-bold">
                      {fmtMetric(r.metric_name, r.metric_value)}
                    </span>
                  </td>
                  <td className="max-w-[260px] px-3 py-[11px] font-mono text-[9px] text-muted">
                    {companyBaseline(r)}
                  </td>
                  <td className="px-3 py-[11px] font-mono text-[10px]">
                    {thresholdLabel(r.signal_type, r.threshold)}
                  </td>
                  <td className="px-3 py-[11px] text-right">
                    <Link
                      href={detailHref(key)}
                      className="inline-flex h-7 items-center border border-ink bg-panel px-2 font-mono text-[9px] font-bold uppercase hover:bg-lime"
                    >
                      Details
                    </Link>
                  </td>
                </tr>
              );
            })}
          </DataTable>
        ) : (
          <DataTable
            head={[
              "Investor",
              "Signal",
              "Severity",
              "Score",
              "Window",
              "Position / Company",
              "Observed",
              "Baseline",
              "Trigger",
              "",
            ]}
          >
            {investorRows.map((r) => {
              const key = investorSelKey(r);
              const selected = key === selectedKey;
              return (
                <tr
                  key={`${key}|${r.benpos_date}`}
                  className={`transition-colors hover:bg-[#eeeadf] ${
                    selected ? "bg-[#fff4d6]" : ""
                  }`}
                >
                  <td className="max-w-[220px] px-3 py-[11px]">
                    <Link
                      href={`/shareholders/${r.investor_key}`}
                      className="font-medium text-[#2849c5] hover:underline"
                    >
                      {r.holder ?? r.investor_key}
                    </Link>
                    <span className="block font-mono text-[9px] text-muted">
                      {r.investor_key}
                    </span>
                  </td>
                  <td className="max-w-[190px] px-3 py-[11px]">
                    <span
                      className="font-medium"
                      title={SIGNAL_TYPE_DESCRIPTIONS[r.signal_type]}
                    >
                      {SIGNAL_TYPE_LABELS[r.signal_type] ?? r.signal_type}
                    </span>
                  </td>
                  <td className="px-3 py-[11px]">
                    <SeverityBadge severity={r.severity} />
                  </td>
                  <td className="px-3 py-[11px] text-right">
                    {r.signal_type === "investor_activity_spike"
                      ? fmtNum(r.score)
                      : fmtInt(r.score)}
                  </td>
                  <td className="px-3 py-[11px] font-mono text-[10px]">
                    {windowLabel(r.signal_type, r.window_weeks)}
                  </td>
                  <td className="max-w-[200px] px-3 py-[11px]">
                    {r.isin ? (
                      <>
                        <Link
                          href={`/companies/${r.isin}?date=${date}`}
                          className="font-medium text-[#2849c5] hover:underline"
                        >
                          {r.company_name ?? r.isin}
                        </Link>
                        <span className="block font-mono text-[9px] text-muted">
                          {r.isin}
                        </span>
                      </>
                    ) : (
                      <span className="font-mono text-[10px] text-muted">
                        Portfolio activity
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-[11px]">
                    {r.streak_length !== null ? (
                      <>
                        <span className="block font-mono text-[9px] text-muted">
                          Streak · current qty
                        </span>
                        <span className="font-bold">
                          {fmtInt(r.streak_length)} · {fmtCompact(r.current_qty)}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="block font-mono text-[9px] text-muted">
                          {metricLabel(r.metric_name)}
                        </span>
                        <span className="font-bold">
                          {fmtMetric(r.metric_name, r.metric_value)}
                        </span>
                      </>
                    )}
                  </td>
                  <td className="max-w-[260px] px-3 py-[11px] font-mono text-[9px] text-muted">
                    {investorBaseline(r)}
                  </td>
                  <td className="px-3 py-[11px] font-mono text-[10px]">
                    {thresholdLabel(r.signal_type, r.threshold)}
                  </td>
                  <td className="px-3 py-[11px] text-right">
                    <Link
                      href={detailHref(key)}
                      className="inline-flex h-7 items-center border border-ink bg-panel px-2 font-mono text-[9px] font-bold uppercase hover:bg-lime"
                    >
                      Details
                    </Link>
                  </td>
                </tr>
              );
            })}
          </DataTable>
        )}

        <Pagination
          base={baseParams}
          page={result.page}
          pageSize={result.pageSize}
          total={result.total}
        />
      </>
    );
  }

  return (
    <div className="space-y-4 pt-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SectionHeading
          number="07"
          kicker="SIGNALS"
          title="Surface statistically unusual ownership activity."
        />
        <SignalsDateSelect
          dates={dates}
          value={date}
          query={dateQuery.toString()}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Link href={tabHref("companies")} className={tabClass(tab === "companies")}>
          Companies
        </Link>
        <Link href={tabHref("investors")} className={tabClass(tab === "investors")}>
          Investors
        </Link>
        <span className="ml-auto font-mono text-[10px] text-muted">
          Observed snapshots: {fmtInt(snapshotCount)}
        </span>
      </div>

      <Note>
        Signals are unusual relative to each entity&apos;s own observed history, not proven
        statistical significance. Baselines use active CA-adjusted holders only. Company and
        investor baselines compare with trailing observed snapshots (default 12; presets
        12/26/52; minimum 8); emerging ownership clusters default to a 4-week window (presets
        1/4/12); persistent streaks default to 4 observed periods (presets 4/8/12/26).
      </Note>

      {form}
      {body}
    </div>
  );
}
