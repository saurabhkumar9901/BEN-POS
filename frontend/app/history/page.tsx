import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import {
  HISTORY_CHANGES,
  HISTORY_COMPARE_COMPANY_SORTS,
  HISTORY_DIFF_SORTS,
  HISTORY_HOLDER_SORTS,
  HISTORY_INVESTOR_CHANGES,
  HISTORY_INVESTOR_DIFF_SORTS,
  HISTORY_POSITION_SORTS,
  HISTORY_TABS,
  HistoryQueryError,
  historyCompanyHolders,
  historyCompareCompanies,
  historyCompareCompany,
  historyCompareInvestor,
  historyDates,
  historyInvestorPositions,
  historyPatternSearch,
  historyReplayFrame,
  historyTimelineCompany,
  historyTimelineInvestor,
  type HistoryCompareCompaniesResult,
  type HistoryCompareCompanyResult,
  type HistoryCompareInvestorResult,
  type HistoryCompanyHoldersResult,
  type HistoryCompanyTimelineResult,
  type HistoryEntity,
  type HistoryInvestorPositionsResult,
  type HistoryInvestorTimelineResult,
  type HistoryPatternSearchResult,
  type HistoryReplayFrameResult,
  type HistoryTab,
} from "@/lib/history";
import { fmtInt, fmtPct } from "@/lib/format";
import { ConfidenceBadge, DataTable, SectionHeading } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { NetworkPicker } from "@/components/networks/pickers";
import {
  HistoryDateSelect,
  HistoryMetricSelect,
  HistorySeedPicker,
} from "@/components/history/pickers";
import { HistoryLineChart } from "@/components/history/HistoryCharts";
import { ReplayPlayer } from "@/components/history/ReplayPlayer";

type SP = { [k: string]: string | string[] | undefined };

const ISIN_RE = /^INE[A-Z0-9]{9}$/;
const INVESTOR_RE = /^ik_[0-9a-f]{16}$/;

function spGet(sp: SP, k: string): string {
  const v = sp[k];
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

function parsePage(raw: string): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function defaultDirForNameSorts(nameSorts: string[]) {
  return (sort: string): "asc" | "desc" => (nameSorts.includes(sort) ? "asc" : "desc");
}

function pickSort<T extends readonly string[]>(
  rawSort: string,
  rawDir: string,
  allowed: T,
  fallback: T[number],
  defaultDirFor: (sort: string) => "asc" | "desc"
): { sort: T[number]; dir: "asc" | "desc" } {
  const s = rawSort.trim().toLowerCase();
  const sort = (allowed as readonly string[]).includes(s) ? (s as T[number]) : fallback;
  const d = rawDir.trim().toLowerCase();
  const dir = d === "asc" || d === "desc" ? d : defaultDirFor(sort);
  return { sort, dir };
}

/* -------------------------------------------------------------------------- */
/* Formatting helpers                                                         */
/* -------------------------------------------------------------------------- */

function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: digits }).format(v);
}

function fmtSignedNum(v: number | null | undefined, digits = 2, suffix = ""): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${fmtNum(v, digits)}${suffix}`;
}

function fmtSignedInt(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${fmtInt(v)}`;
}

function fmtSignedPct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: digits,
  }).format(v)}%`;
}

function fmtRatioPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return fmtPct(v * 100);
}

function fmtMaybeInt(v: number | null | undefined): string {
  return v === null || v === undefined ? "—" : fmtInt(v);
}

function fmtMaybeNum(v: number | null | undefined, digits = 1): string {
  return v === null || v === undefined ? "—" : fmtNum(v, digits);
}

/* -------------------------------------------------------------------------- */
/* Shared UI                                                                  */
/* -------------------------------------------------------------------------- */

function Note({ children }: { children: ReactNode }) {
  return (
    <div className="border border-ink bg-[#fff4d6] px-[13px] py-[10px] font-mono text-[9px] leading-relaxed text-muted">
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
    <div className="border border-ink bg-panel p-6 font-mono text-[11px] leading-relaxed text-muted">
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

function MiniStat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="border border-line bg-white p-2">
      <span className="block font-mono text-[8px] font-bold tracking-[0.1em] text-muted uppercase">
        {label}
      </span>
      <span className="mt-0.5 block text-[13px] font-bold break-words">{value}</span>
      {sub && <span className="mt-0.5 block font-mono text-[9px] text-muted">{sub}</span>}
    </div>
  );
}

function ChangeBadge({ change, direction }: { change?: string | null; direction?: string | null }) {
  const label = direction ?? change ?? "—";
  const cls =
    label === "entered" || label === "increased"
      ? "border-[#2c6e49] bg-[#dff3e4] text-[#1c4a30]"
      : label === "exited" || label === "decreased"
        ? "border-[#a12917] bg-[#ffe1db] text-[#7a1c0f]"
        : "border-[#8a8d85] bg-[#eeeadf] text-[#5f625b]";
  return (
    <span className={`inline-flex border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase ${cls}`}>
      {label}
    </span>
  );
}

function SortLink({
  k,
  label,
  base,
  active,
  dir,
  defaultDirFor,
}: {
  k: string;
  label: string;
  base: URLSearchParams;
  active: string;
  dir: string;
  defaultDirFor: (sort: string) => "asc" | "desc";
}) {
  const p = new URLSearchParams(base);
  p.set("sort", k);
  const nextDir = active === k ? (dir === "asc" ? "desc" : "asc") : defaultDirFor(k);
  p.set("dir", nextDir);
  p.delete("page");
  const arrow = active === k ? (dir === "desc" ? " ↓" : " ↑") : "";
  return (
    <Link href={`/history?${p.toString()}`} className="hover:text-ink hover:underline">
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
    return `/history?${q.toString()}`;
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

const tabClass = (active: boolean) =>
  `inline-flex h-9 items-center border-2 border-ink px-4 font-mono text-[11px] font-extrabold tracking-wider uppercase ${
    active ? "bg-ink text-lime" : "bg-panel hover:bg-lime hover:text-ink"
  }`;
const entityClass = (active: boolean) =>
  `inline-flex h-8 items-center border border-ink px-3 font-mono text-[10px] font-bold tracking-wider uppercase ${
    active ? "bg-ink text-lime" : "bg-panel hover:bg-lime hover:text-ink"
  }`;
const clearClass =
  "inline-flex h-9 items-center border-2 border-panel px-4 font-mono text-[11px] font-extrabold tracking-wider text-panel uppercase hover:bg-panel hover:text-ink";

/* -------------------------------------------------------------------------- */
/* Timeline tab                                                               */
/* -------------------------------------------------------------------------- */

const COMPANY_METRICS = [
  { value: "holders", label: "Active holders", key: "active_holder_count", unit: "", decimals: 0 },
  { value: "qty", label: "Total qty (CA-adj)", key: "total_qty_adj", unit: "", decimals: 0 },
  { value: "hhi", label: "HHI", key: "hhi", unit: "", decimals: 1 },
  { value: "top10", label: "Top-10 share", key: "top10_pct", unit: "%", decimals: 1 },
  { value: "entries", label: "Prior entries", key: "prior_entries", unit: "", decimals: 0 },
  { value: "exits", label: "Prior exits", key: "prior_exits", unit: "", decimals: 0 },
  { value: "churn", label: "Churn rate", key: "churn_pct", unit: "%", decimals: 1 },
] as const;

const INVESTOR_METRICS = [
  { value: "companies", label: "Active companies", key: "active_companies", unit: "", decimals: 0 },
  { value: "qty", label: "Total qty", key: "total_qty", unit: "", decimals: 0 },
  { value: "entries", label: "Entries", key: "entries", unit: "", decimals: 0 },
  { value: "exits", label: "Exits", key: "exits", unit: "", decimals: 0 },
  { value: "activity", label: "Activity count", key: "activity_count", unit: "", decimals: 0 },
] as const;

function timelineChartRows(
  result: HistoryCompanyTimelineResult | HistoryInvestorTimelineResult,
  metricKey: string
): { date: string; value: number | null }[] {
  if (result.view === "timeline-company") {
    return result.points.map((p) => {
      if (metricKey === "churn_pct") {
        return { date: p.benpos_date, value: p.churn_rate === null ? null : p.churn_rate * 100 };
      }
      const v = (p as unknown as Record<string, unknown>)[metricKey];
      return { date: p.benpos_date, value: typeof v === "number" ? v : null };
    });
  }
  return result.points.map((p) => {
    const v = (p as unknown as Record<string, unknown>)[metricKey];
    return { date: p.benpos_date, value: typeof v === "number" ? v : null };
  });
}

async function TimelineTab({ sp, dates }: { sp: SP; dates: string[] }) {
  const entityRaw = spGet(sp, "entity").trim().toLowerCase();
  const entity: HistoryEntity = entityRaw === "investor" ? "investor" : "company";
  const latest = dates[0];
  const requestedDate = spGet(sp, "date").trim();
  const date = dates.includes(requestedDate) ? requestedDate : latest;
  const rawCompany = spGet(sp, "company").trim().toUpperCase();
  const company = ISIN_RE.test(rawCompany) ? rawCompany : "";
  const rawInvestor = spGet(sp, "investor").trim().toLowerCase();
  const investor = INVESTOR_RE.test(rawInvestor) ? rawInvestor : "";
  const q = spGet(sp, "q").trim();
  const page = parsePage(spGet(sp, "page"));

  const metricOptions = entity === "company" ? COMPANY_METRICS : INVESTOR_METRICS;
  const rawMetric = spGet(sp, "metric").trim().toLowerCase();
  const metric =
    (metricOptions as readonly { value: string }[]).some((m) => m.value === rawMetric)
      ? rawMetric
      : entity === "company"
        ? "holders"
        : "companies";
  const metricDef = metricOptions.find((m) => m.value === metric) ?? metricOptions[0];

  const allowedSort = entity === "company" ? HISTORY_HOLDER_SORTS : HISTORY_POSITION_SORTS;
  const fallbackSort = entity === "company" ? "qty" : "qty";
  const nameSorts = entity === "company" ? ["holder"] : ["company"];
  const defaultDirFor = defaultDirForNameSorts(nameSorts);
  const { sort, dir } = pickSort(
    spGet(sp, "sort"),
    spGet(sp, "dir"),
    allowedSort,
    fallbackSort,
    defaultDirFor
  );

  const entityParams = new URLSearchParams();
  entityParams.set("tab", "timeline");
  entityParams.set("date", date);
  if (metric) entityParams.set("metric", metric);
  const companyHref = `/history?${new URLSearchParams({
    tab: "timeline",
    entity: "company",
    date,
  }).toString()}`;
  const investorHref = `/history?${new URLSearchParams({
    tab: "timeline",
    entity: "investor",
    date,
  }).toString()}`;

  const state = new URLSearchParams();
  state.set("tab", "timeline");
  state.set("entity", entity);
  state.set("date", date);
  state.set("metric", metric);
  if (entity === "company" && company) state.set("company", company);
  if (entity === "investor" && investor) state.set("investor", investor);
  if (q) state.set("q", q);
  if (sort !== fallbackSort) state.set("sort", sort);
  if (dir !== defaultDirFor(sort)) state.set("dir", dir);
  if (page > 1) state.set("page", String(page));

  const pickerForm = (
    <form action="/history" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
      <input type="hidden" name="tab" value="timeline" />
      <input type="hidden" name="entity" value={entity} />
      <input type="hidden" name="date" value={date} />
      {metric !== (entity === "company" ? "holders" : "companies") && (
        <input type="hidden" name="metric" value={metric} />
      )}
      <div className="flex flex-wrap items-end gap-2">
        {entity === "company" ? (
          <NetworkPicker
            kind="company"
            name="company"
            label="Company"
            date={latest}
            defaultValue={company}
            defaultLabel={company}
          />
        ) : (
          <NetworkPicker
            kind="investor"
            name="investor"
            label="Investor"
            date={latest}
            defaultValue={investor}
            defaultLabel={investor}
          />
        )}
        <Button type="submit" variant="danger">
          Load timeline
        </Button>
        <Link
          href={`/history?${new URLSearchParams({ tab: "timeline", entity, date }).toString()}`}
          className={clearClass}
        >
          Clear
        </Link>
      </div>
    </form>
  );

  if (entity === "company" && !company) {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={companyHref} className={entityClass(true)}>
            Company timeline
          </Link>
          <Link href={investorHref} className={entityClass(false)}>
            Investor timeline
          </Link>
        </div>
        {pickerForm}
        <EmptyBox>
          Choose a company to view its observed timeline, metrics, and selected-date holder list.
          No company is selected silently.
        </EmptyBox>
      </div>
    );
  }
  if (entity === "investor" && !investor) {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={companyHref} className={entityClass(false)}>
            Company timeline
          </Link>
          <Link href={investorHref} className={entityClass(true)}>
            Investor timeline
          </Link>
        </div>
        {pickerForm}
        <EmptyBox>
          Choose an investor to view their observed portfolio timeline, activity, and
          selected-date positions. No investor is selected silently.
        </EmptyBox>
      </div>
    );
  }

  let timeline: HistoryCompanyTimelineResult | HistoryInvestorTimelineResult | null = null;
  let lookup: HistoryCompanyHoldersResult | HistoryInvestorPositionsResult | null = null;
  let error: string | null = null;
  try {
    if (entity === "company") {
      timeline = await historyTimelineCompany({ company });
      lookup = await historyCompanyHolders({
        date,
        company,
        q: q || undefined,
        sort,
        dir,
        page,
        pageSize: 50,
      });
    } else {
      timeline = await historyTimelineInvestor({ investor });
      lookup = await historyInvestorPositions({
        date,
        investor,
        q: q || undefined,
        sort,
        dir,
        page,
        pageSize: 50,
      });
    }
  } catch (err) {
    if (err instanceof HistoryQueryError) error = err.message;
    else throw err;
  }

  const chartRows = timeline ? timelineChartRows(timeline, metricDef.key) : [];
  const singleNote =
    timeline && timeline.snapshotCount <= 1
      ? `History limited to ${timeline.snapshotCount} observed snapshot${
          timeline.snapshotCount === 1 ? "" : "s"
        }. Multi-date trends activate as more snapshots are ingested.`
      : timeline && timeline.observedCount <= 1
        ? `History limited to ${timeline.observedCount} observed snapshot${
            timeline.observedCount === 1 ? "" : "s"
          } for this ${entity}; the dataset has ${timeline.snapshotCount} observed snapshots.`
        : null;

  const lookupBase = new URLSearchParams(state);
  lookupBase.delete("page");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={companyHref} className={entityClass(entity === "company")}>
          Company timeline
        </Link>
        <Link href={investorHref} className={entityClass(entity === "investor")}>
          Investor timeline
        </Link>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="font-mono text-[9px] text-muted">SELECTED DATE</span>
          <HistoryDateSelect dates={dates} value={date} query={state.toString()} />
          <span className="font-mono text-[9px] text-muted">CHART METRIC</span>
          <HistoryMetricSelect
            value={metric}
            options={metricOptions.map((m) => ({ value: m.value, label: m.label }))}
            query={state.toString()}
          />
        </div>
      </div>
      {pickerForm}
      {error ? (
        <ErrorBox>{error}</ErrorBox>
      ) : timeline ? (
        <>
          {singleNote && <Note>{singleNote}</Note>}
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[16px] font-bold">
              {entity === "company"
                ? `${(timeline as HistoryCompanyTimelineResult).company?.company_name ?? company}`
                : `${(timeline as HistoryInvestorTimelineResult).investor?.holder ?? investor}`}{" "}
              <span className="font-mono text-[10px] font-normal text-muted">
                {entity === "company" ? company : investor}
              </span>
            </h3>
            <span className="font-mono text-[9px] text-muted">
              {entity === "company"
                ? `${timeline.observedCount} company observation${
                    timeline.observedCount === 1 ? "" : "s"
                  } · ${timeline.snapshotCount} snapshot${timeline.snapshotCount === 1 ? "" : "s"}`
                : `${timeline.observedCount} observed date${timeline.observedCount === 1 ? "" : "s"}`}
            </span>
          </div>

          {timeline.points.length === 0 ? (
            <EmptyBox>
              No observed timeline for this {entity}. Choose another {entity} or snapshot date.
            </EmptyBox>
          ) : (
            <>
              <div className="border border-ink bg-panel p-3">
                <div className="mb-1 flex items-center justify-between font-mono text-[9px] text-muted">
                  <span>{metricDef.label.toUpperCase()} OVER OBSERVED DATES</span>
                  <span>{fmtInt(timeline.points.length)} POINT{timeline.points.length === 1 ? "" : "S"}</span>
                </div>
                <HistoryLineChart
                  rows={chartRows}
                  label={metricDef.label}
                  unit={metricDef.unit}
                  decimals={metricDef.decimals}
                />
              </div>

              {entity === "company" ? (
                <DataTable
                  head={[
                    "Observed date",
                    "Active holders",
                    "Total qty (CA-adj)",
                    "HHI",
                    "Top-10 %",
                    "Prior entries",
                    "Prior exits",
                    "Churn",
                  ]}
                >
                  {(timeline as HistoryCompanyTimelineResult).points.map((p) => (
                    <tr key={p.benpos_date} className="transition-colors hover:bg-[#eeeadf]">
                      <td className="px-3 py-[11px] font-mono text-[11px]">{p.benpos_date}</td>
                      <td className="px-3 py-[11px] text-right font-bold">{fmtInt(p.active_holder_count)}</td>
                      <td className="px-3 py-[11px] text-right">{fmtInt(p.total_qty_adj)}</td>
                      <td className="px-3 py-[11px] text-right">{fmtMaybeNum(p.hhi, 1)}</td>
                      <td className="px-3 py-[11px] text-right">{p.top10_pct === null ? "—" : fmtPct(p.top10_pct)}</td>
                      <td className="px-3 py-[11px] text-right">{fmtMaybeInt(p.prior_entries)}</td>
                      <td className="px-3 py-[11px] text-right">{fmtMaybeInt(p.prior_exits)}</td>
                      <td className="px-3 py-[11px] text-right">{fmtRatioPct(p.churn_rate)}</td>
                    </tr>
                  ))}
                </DataTable>
              ) : (
                <DataTable
                  head={[
                    "Observed date",
                    "Active companies",
                    "Total qty",
                    "Entries",
                    "Exits",
                    "Activity count",
                  ]}
                >
                  {(timeline as HistoryInvestorTimelineResult).points.map((p) => (
                    <tr key={p.benpos_date} className="transition-colors hover:bg-[#eeeadf]">
                      <td className="px-3 py-[11px] font-mono text-[11px]">{p.benpos_date}</td>
                      <td className="px-3 py-[11px] text-right font-bold">{fmtInt(p.active_companies)}</td>
                      <td className="px-3 py-[11px] text-right">{fmtInt(p.total_qty)}</td>
                      <td className="px-3 py-[11px] text-right">{fmtMaybeInt(p.entries)}</td>
                      <td className="px-3 py-[11px] text-right">{fmtMaybeInt(p.exits)}</td>
                      <td className="px-3 py-[11px] text-right">{fmtMaybeInt(p.activity_count)}</td>
                    </tr>
                  ))}
                </DataTable>
              )}
            </>
          )}

          <div className="space-y-2 border border-ink bg-panel p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-[14px] font-bold">
                  {entity === "company" ? "Selected-date holder lookup" : "Selected-date position lookup"}
                </h4>
                <p className="font-mono text-[9px] text-muted">
                  {date} · active {entity === "company" ? "holders" : "positions"} only
                </p>
              </div>
              <form action="/history" method="get" className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="tab" value="timeline" />
                <input type="hidden" name="entity" value={entity} />
                <input type="hidden" name="date" value={date} />
                <input type="hidden" name="metric" value={metric} />
                {entity === "company" ? (
                  <input type="hidden" name="company" value={company} />
                ) : (
                  <input type="hidden" name="investor" value={investor} />
                )}
                <Field label="Search">
                  <Input
                    name="q"
                    defaultValue={q}
                    placeholder={entity === "company" ? "Holder or key" : "Company or ISIN"}
                    className="w-[190px]"
                  />
                </Field>
                <Field label="Sort">
                  <Select name="sort" defaultValue={sort} className="w-[120px]">
                    {(allowedSort as readonly string[]).map((s) => (
                      <option key={s} value={s}>
                        {s === "holder" ? "Holder" : s === "company" ? "Company" : s === "share" ? "Share" : "Qty"}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Dir">
                  <Select name="dir" defaultValue={dir} className="w-[90px]">
                    <option value="desc">Desc</option>
                    <option value="asc">Asc</option>
                  </Select>
                </Field>
                <Button type="submit" variant="danger">
                  Apply
                </Button>
                <Link
                  href={`/history?${new URLSearchParams({
                    tab: "timeline",
                    entity,
                    ...(entity === "company" ? { company } : { investor }),
                    date,
                    metric,
                  }).toString()}`}
                  className="inline-flex h-9 items-center border-2 border-panel px-3 font-mono text-[10px] font-extrabold tracking-wider text-panel uppercase hover:bg-panel hover:text-ink"
                >
                  Clear
                </Link>
              </form>
            </div>

            {lookup && entity === "company" ? (
              <>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[9px] text-muted">
                  <span>ACTIVE HOLDERS {fmtInt((lookup as HistoryCompanyHoldersResult).active_holder_count)}</span>
                  <span>TOTAL QTY {fmtInt((lookup as HistoryCompanyHoldersResult).total_qty_adj)}</span>
                  <span>SHARE = QTY / ACTIVE TOTAL</span>
                </div>
                {lookup.rows.length === 0 ? (
                  <EmptyBox>No active holders match the current search.</EmptyBox>
                ) : (
                  <DataTable
                    head={["#", "Holder", "Investor key", "Qty (CA-adj)", "Share", "Depository", "Confidence"]}
                  >
                    {(lookup as HistoryCompanyHoldersResult).rows.map((r, i) => (
                      <tr key={r.investor_key} className="transition-colors hover:bg-[#eeeadf]">
                        <td className="px-3 py-[11px] font-mono text-[10px] text-muted">
                          {(lookup.page - 1) * lookup.pageSize + i + 1}
                        </td>
                        <td className="max-w-[260px] px-3 py-[11px]">
                          <Link
                            href={`/shareholders/${r.investor_key}`}
                            className="font-medium text-[#2849c5] hover:underline"
                          >
                            {r.holder ?? r.investor_key}
                          </Link>
                        </td>
                        <td className="px-3 py-[11px] font-mono text-[9px] text-muted">{r.investor_key}</td>
                        <td className="px-3 py-[11px] text-right font-bold">{fmtInt(r.qty_adj)}</td>
                        <td className="px-3 py-[11px] text-right">{fmtPct(r.share_pct)}</td>
                        <td className="px-3 py-[11px] font-mono text-[10px]">{r.depository ?? "—"}</td>
                        <td className="px-3 py-[11px]">
                          <ConfidenceBadge level={r.identity_confidence} />
                        </td>
                      </tr>
                    ))}
                  </DataTable>
                )}
                <Pagination
                  base={lookupBase}
                  page={lookup.page}
                  pageSize={lookup.pageSize}
                  total={lookup.total}
                />
              </>
            ) : lookup && entity === "investor" ? (
              <>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[9px] text-muted">
                  <span>ACTIVE POSITIONS {fmtInt((lookup as HistoryInvestorPositionsResult).position_count)}</span>
                  <span>PORTFOLIO QTY {fmtInt((lookup as HistoryInvestorPositionsResult).total_qty)}</span>
                  <span>SHARE = QTY / PORTFOLIO TOTAL</span>
                </div>
                {lookup.rows.length === 0 ? (
                  <EmptyBox>No active positions match the current search.</EmptyBox>
                ) : (
                  <DataTable
                    head={["#", "Company", "ISIN", "Qty (CA-adj)", "Share of portfolio", "Depository"]}
                  >
                    {(lookup as HistoryInvestorPositionsResult).rows.map((r, i) => (
                      <tr key={r.isin} className="transition-colors hover:bg-[#eeeadf]">
                        <td className="px-3 py-[11px] font-mono text-[10px] text-muted">
                          {(lookup.page - 1) * lookup.pageSize + i + 1}
                        </td>
                        <td className="px-3 py-[11px]">
                          <Link
                            href={`/companies/${r.isin}?date=${date}`}
                            className="font-medium text-[#2849c5] hover:underline"
                          >
                            {r.company_name ?? r.isin}
                          </Link>
                        </td>
                        <td className="px-3 py-[11px] font-mono text-[9px] text-muted">{r.isin}</td>
                        <td className="px-3 py-[11px] text-right font-bold">{fmtInt(r.qty_adj)}</td>
                        <td className="px-3 py-[11px] text-right">{fmtPct(r.share_pct)}</td>
                        <td className="px-3 py-[11px] font-mono text-[10px]">{r.depository ?? "—"}</td>
                      </tr>
                    ))}
                  </DataTable>
                )}
                <Pagination
                  base={lookupBase}
                  page={lookup.page}
                  pageSize={lookup.pageSize}
                  total={lookup.total}
                />
              </>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Compare tab                                                                */
/* -------------------------------------------------------------------------- */

async function CompareCompanyUniverse({
  sp,
  from,
  to,
}: {
  sp: SP;
  from: string;
  to: string;
}) {
  const q = spGet(sp, "q").trim();
  const page = parsePage(spGet(sp, "page"));
  const defaultDirFor = defaultDirForNameSorts(["company"]);
  const { sort, dir } = pickSort(
    spGet(sp, "sort"),
    spGet(sp, "dir"),
    HISTORY_COMPARE_COMPANY_SORTS,
    "qty",
    defaultDirFor
  );
  const base = new URLSearchParams();
  base.set("tab", "compare");
  base.set("entity", "company");
  base.set("from", from);
  base.set("to", to);
  if (q) base.set("q", q);
  if (sort !== "qty") base.set("sort", sort);
  if (dir !== defaultDirFor(sort)) base.set("dir", dir);
  if (page > 1) base.set("page", String(page));
  const sortBase = new URLSearchParams(base);
  sortBase.delete("page");

  const result: HistoryCompareCompaniesResult = await historyCompareCompanies({
    from,
    to,
    q: q || undefined,
    sort,
    dir,
    page,
    pageSize: 50,
  });
  const cov = result.coverage;
  const coverageNote = cov
    ? `${fmtInt(cov.companies_both)} compan${cov.companies_both === 1 ? "y" : "ies"} observed on both dates. ` +
      `${fmtInt(cov.only_from_count)} observed only on ${from} and ${fmtInt(cov.only_to_count)} only on ${to} — excluded from computed deltas and not treated as zero.` +
      (cov.only_from.length
        ? ` Only ${from}: ${cov.only_from
            .slice(0, 6)
            .map((c) => c.company_name ?? c.isin)
            .join(", ")}${cov.only_from_count > 6 ? ` +${cov.only_from_count - 6} more` : ""}.`
        : "") +
      (cov.only_to.length
        ? ` Only ${to}: ${cov.only_to
            .slice(0, 6)
            .map((c) => c.company_name ?? c.isin)
            .join(", ")
          }${cov.only_to_count > 6 ? ` +${cov.only_to_count - 6} more` : ""}.`
        : "")
    : "";

  return (
    <div className="space-y-3">
      {result.reason ? (
        <EmptyBox>{result.reason}</EmptyBox>
      ) : (
        <>
          {coverageNote && <Note>{coverageNote}</Note>}
          <form action="/history" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
            <input type="hidden" name="tab" value="compare" />
            <input type="hidden" name="entity" value="company" />
            <input type="hidden" name="from" value={from} />
            <input type="hidden" name="to" value={to} />
            {sort !== "qty" && <input type="hidden" name="sort" value={sort} />}
            {dir !== defaultDirFor(sort) && <input type="hidden" name="dir" value={dir} />}
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Search">
                <Input name="q" defaultValue={q} placeholder="Company or ISIN" className="w-[240px]" />
              </Field>
              <Button type="submit" variant="danger">
                Apply
              </Button>
              <Link
                href={`/history?${new URLSearchParams({
                  tab: "compare",
                  entity: "company",
                  from,
                  to,
                }).toString()}`}
                className={clearClass}
              >
                Clear
              </Link>
            </div>
          </form>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10px] text-muted">
            <span>SORT</span>
            <span>
              <SortLink k="company" label="Company" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="holder" label="Holder Δ%" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="qty" label="Qty Δ%" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="hhi" label="HHI Δ" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="top10" label="Top-10 Δ pp" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="entries" label="Entries" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="exits" label="Exits" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="churn" label="Churn" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="retention" label="Retention" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            {q && <span>· q={q}</span>}
          </div>
          {result.rows.length === 0 ? (
            <EmptyBox>
              No companies observed on both dates match the current search.
            </EmptyBox>
          ) : (
            <DataTable
              head={[
                "Company",
                "Holders",
                "Qty (CA-adj)",
                "HHI",
                "Top-10 %",
                "Entries",
                "Exits",
                "Churn",
                "Retention",
                "",
              ]}
            >
              {result.rows.map((r) => {
                const drill = new URLSearchParams({
                  tab: "compare",
                  entity: "company",
                  from,
                  to,
                  company: r.isin,
                });
                return (
                  <tr key={r.isin} className="transition-colors hover:bg-[#eeeadf]">
                    <td className="max-w-[220px] px-3 py-[11px]">
                      <Link
                        href={`/companies/${r.isin}?date=${to}`}
                        className="font-medium text-[#2849c5] hover:underline"
                      >
                        {r.company_name ?? r.isin}
                      </Link>
                      <span className="block font-mono text-[9px] text-muted">{r.isin}</span>
                    </td>
                    <td className="px-3 py-[11px] text-right">
                      <span className="font-mono text-[10px] text-muted">
                        {fmtInt(r.holders_from)} → {fmtInt(r.holders_to)}
                      </span>
                      <span className="block text-[11px] font-bold">
                        {fmtSignedInt(r.holder_delta)}{" "}
                        <span className="font-mono text-[9px] font-normal text-muted">
                          ({fmtSignedPct(r.holder_delta_pct)})
                        </span>
                      </span>
                    </td>
                    <td className="px-3 py-[11px] text-right">
                      <span className="font-mono text-[10px] text-muted">
                        {fmtInt(r.qty_from)} → {fmtInt(r.qty_to)}
                      </span>
                      <span className="block text-[11px] font-bold">
                        {fmtSignedInt(r.qty_delta)}{" "}
                        <span className="font-mono text-[9px] font-normal text-muted">
                          ({fmtSignedPct(r.qty_delta_pct)})
                        </span>
                      </span>
                    </td>
                    <td className="px-3 py-[11px] text-right">
                      <span className="font-mono text-[10px] text-muted">
                        {fmtMaybeNum(r.hhi_from, 1)} → {fmtMaybeNum(r.hhi_to, 1)}
                      </span>
                      <span className="block text-[11px] font-bold">
                        {fmtSignedNum(r.hhi_delta, 1)}
                      </span>
                    </td>
                    <td className="px-3 py-[11px] text-right">
                      <span className="font-mono text-[10px] text-muted">
                        {r.top10_from === null ? "—" : fmtPct(r.top10_from)} →{" "}
                        {r.top10_to === null ? "—" : fmtPct(r.top10_to)}
                      </span>
                      <span className="block text-[11px] font-bold">
                        {fmtSignedNum(r.top10_delta_pp, 1, " pp")}
                      </span>
                    </td>
                    <td className="px-3 py-[11px] text-right font-bold">{fmtInt(r.entries)}</td>
                    <td className="px-3 py-[11px] text-right font-bold">{fmtInt(r.exits)}</td>
                    <td className="px-3 py-[11px] text-right">{fmtRatioPct(r.churn_rate)}</td>
                    <td className="px-3 py-[11px] text-right">{fmtRatioPct(r.retention_rate)}</td>
                    <td className="px-3 py-[11px] text-right">
                      <Link
                        href={`/history?${drill.toString()}`}
                        className="inline-flex h-7 items-center border border-ink bg-panel px-2 font-mono text-[9px] font-bold uppercase hover:bg-lime"
                      >
                        Holders diff →
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </DataTable>
          )}
          <Pagination
            base={base}
            page={result.page}
            pageSize={result.pageSize}
            total={result.total}
          />
        </>
      )}
    </div>
  );
}

async function CompareCompanyDrilldown({
  sp,
  from,
  to,
  company,
}: {
  sp: SP;
  from: string;
  to: string;
  company: string;
}) {
  const q = spGet(sp, "q").trim();
  const page = parsePage(spGet(sp, "page"));
  const rawChange = spGet(sp, "change").trim().toLowerCase();
  const change =
    rawChange && (HISTORY_CHANGES as readonly string[]).includes(rawChange) ? rawChange : "";
  const defaultDirFor = defaultDirForNameSorts(["holder", "change"]);
  const { sort, dir } = pickSort(
    spGet(sp, "sort"),
    spGet(sp, "dir"),
    HISTORY_DIFF_SORTS,
    "delta",
    defaultDirFor
  );
  const base = new URLSearchParams();
  base.set("tab", "compare");
  base.set("entity", "company");
  base.set("from", from);
  base.set("to", to);
  base.set("company", company);
  if (q) base.set("q", q);
  if (change) base.set("change", change);
  if (sort !== "delta") base.set("sort", sort);
  if (dir !== defaultDirFor(sort)) base.set("dir", dir);
  if (page > 1) base.set("page", String(page));
  const sortBase = new URLSearchParams(base);
  sortBase.delete("page");

  const result: HistoryCompareCompanyResult = await historyCompareCompany({
    from,
    to,
    company,
    q: q || undefined,
    change: change || undefined,
    sort,
    dir,
    page,
    pageSize: 50,
  });
  const backHref = `/history?${new URLSearchParams({
    tab: "compare",
    entity: "company",
    from,
    to,
  }).toString()}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href={backHref} className="font-mono text-[10px] text-muted hover:text-ink hover:underline">
            ← ALL COMPANIES
          </Link>
          <h3 className="mt-1 text-[16px] font-bold">
            {result.company?.company_name ?? company}{" "}
            <span className="font-mono text-[10px] font-normal text-muted">{company}</span>
          </h3>
          <p className="font-mono text-[9px] text-muted">
            {from} → {to} · active holder-set diff
          </p>
        </div>
        <Link
          href={`/companies/${company}?date=${to}`}
          className="inline-flex h-8 items-center border border-ink bg-panel px-3 font-mono text-[10px] font-bold uppercase hover:bg-lime"
        >
          Company profile →
        </Link>
      </div>

      {result.reason && <Note>{result.reason}</Note>}
      {!result.present_from && (
        <Note>
          Not observed on {from}. Holders active on {to} are shown as entered; deltas are not
          computed as zero.
        </Note>
      )}
      {!result.present_to && (
        <Note>
          Not observed on {to}. Holders active on {from} are shown as exited; deltas are not
          computed as zero.
        </Note>
      )}

      {result.summary && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <MiniStat
            label="Holders"
            value={`${fmtInt(result.summary.holders_from)} → ${fmtInt(result.summary.holders_to)}`}
            sub={`${fmtSignedInt(result.summary.holder_delta)} (${fmtSignedPct(result.summary.holder_delta_pct)})`}
          />
          <MiniStat
            label="Qty (CA-adj)"
            value={`${fmtInt(result.summary.qty_from)} → ${fmtInt(result.summary.qty_to)}`}
            sub={`${fmtSignedInt(result.summary.qty_delta)} (${fmtSignedPct(result.summary.qty_delta_pct)})`}
          />
          <MiniStat
            label="Entries / exits / continued"
            value={`${fmtInt(result.summary.entries)} / ${fmtInt(result.summary.exits)} / ${fmtInt(result.summary.continued)}`}
            sub={`inc ${fmtInt(result.summary.increased)} · dec ${fmtInt(result.summary.decreased)} · unch ${fmtInt(result.summary.unchanged)}`}
          />
          <MiniStat
            label="Churn / retention"
            value={`${fmtRatioPct(result.summary.churn_rate)} / ${fmtRatioPct(result.summary.retention_rate)}`}
            sub={`HHI Δ ${fmtSignedNum(result.summary.hhi_delta, 1)} · Top-10 Δ ${fmtSignedNum(result.summary.top10_delta_pp, 1, " pp")}`}
          />
        </div>
      )}

      <form action="/history" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
        <input type="hidden" name="tab" value="compare" />
        <input type="hidden" name="entity" value="company" />
        <input type="hidden" name="from" value={from} />
        <input type="hidden" name="to" value={to} />
        <input type="hidden" name="company" value={company} />
        {sort !== "delta" && <input type="hidden" name="sort" value={sort} />}
        {dir !== defaultDirFor(sort) && <input type="hidden" name="dir" value={dir} />}
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Search">
            <Input name="q" defaultValue={q} placeholder="Holder or key" className="w-[220px]" />
          </Field>
          <Field label="Change">
            <Select name="change" defaultValue={change || "all"} className="w-[140px]">
              <option value="all">All changes</option>
              {HISTORY_CHANGES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" variant="danger">
            Apply
          </Button>
          <Link
            href={`/history?${new URLSearchParams({
              tab: "compare",
              entity: "company",
              from,
              to,
              company,
            }).toString()}`}
            className={clearClass}
          >
            Clear
          </Link>
        </div>
      </form>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10px] text-muted">
        <span>SORT</span>
        <span>
          <SortLink k="holder" label="Holder" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="qty_from" label="Qty from" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="qty_to" label="Qty to" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="delta" label="Δ qty" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="change" label="Change" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        {change && <span>· change={change}</span>}
      </div>

      {result.rows.length === 0 ? (
        <EmptyBox>
          {result.comparable
            ? "No holders match the current filter."
            : `No active holder observations on either date for this company.`}
        </EmptyBox>
      ) : (
        <DataTable head={["Holder", "Investor key", "Qty from", "Qty to", "Δ qty", "Δ %", "Change"]}>
          {result.rows.map((r) => (
            <tr key={r.investor_key} className="transition-colors hover:bg-[#eeeadf]">
              <td className="max-w-[240px] px-3 py-[11px]">
                <Link
                  href={`/shareholders/${r.investor_key}`}
                  className="font-medium text-[#2849c5] hover:underline"
                >
                  {r.holder ?? r.investor_key}
                </Link>
              </td>
              <td className="px-3 py-[11px] font-mono text-[9px] text-muted">{r.investor_key}</td>
              <td className="px-3 py-[11px] text-right">{fmtMaybeInt(r.qty_from)}</td>
              <td className="px-3 py-[11px] text-right">{fmtMaybeInt(r.qty_to)}</td>
              <td className="px-3 py-[11px] text-right font-bold">{fmtSignedInt(r.qty_delta)}</td>
              <td className="px-3 py-[11px] text-right">{fmtSignedPct(r.delta_pct)}</td>
              <td className="px-3 py-[11px]">
                <ChangeBadge change={r.change} />
              </td>
            </tr>
          ))}
        </DataTable>
      )}
      <Pagination
        base={base}
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
      />
    </div>
  );
}

async function CompareInvestorDiff({
  sp,
  dates,
  from,
  to,
}: {
  sp: SP;
  dates: string[];
  from: string;
  to: string;
}) {
  const latest = dates[0];
  const rawInvestor = spGet(sp, "investor").trim().toLowerCase();
  const investor = INVESTOR_RE.test(rawInvestor) ? rawInvestor : "";
  const q = spGet(sp, "q").trim();
  const page = parsePage(spGet(sp, "page"));
  const rawChange = spGet(sp, "change").trim().toLowerCase();
  const change =
    rawChange && (HISTORY_INVESTOR_CHANGES as readonly string[]).includes(rawChange)
      ? rawChange
      : "";
  const defaultDirFor = defaultDirForNameSorts(["company", "change"]);
  const { sort, dir } = pickSort(
    spGet(sp, "sort"),
    spGet(sp, "dir"),
    HISTORY_INVESTOR_DIFF_SORTS,
    "delta",
    defaultDirFor
  );

  const base = new URLSearchParams();
  base.set("tab", "compare");
  base.set("entity", "investor");
  base.set("from", from);
  base.set("to", to);
  if (investor) base.set("investor", investor);
  if (q) base.set("q", q);
  if (change) base.set("change", change);
  if (sort !== "delta") base.set("sort", sort);
  if (dir !== defaultDirFor(sort)) base.set("dir", dir);
  if (page > 1) base.set("page", String(page));
  const sortBase = new URLSearchParams(base);
  sortBase.delete("page");

  const form = (
    <form action="/history" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
      <input type="hidden" name="tab" value="compare" />
      <input type="hidden" name="entity" value="investor" />
      <input type="hidden" name="from" value={from} />
      <input type="hidden" name="to" value={to} />
      {q && <input type="hidden" name="q" value={q} />}
      {change && <input type="hidden" name="change" value={change} />}
      <div className="flex flex-wrap items-end gap-2">
        <NetworkPicker
          kind="investor"
          name="investor"
          label="Investor"
          date={latest}
          defaultValue={investor}
          defaultLabel={investor}
        />
        <Button type="submit" variant="danger">
          Load portfolio diff
        </Button>
        <Link
          href={`/history?${new URLSearchParams({
            tab: "compare",
            entity: "investor",
            from,
            to,
          }).toString()}`}
          className={clearClass}
        >
          Clear
        </Link>
      </div>
    </form>
  );

  if (!investor) {
    return (
      <div className="space-y-3">
        {form}
        <EmptyBox>
          Choose an investor to compare their portfolio between {from} and {to}. No investor is
          selected silently.
        </EmptyBox>
      </div>
    );
  }

  let result: HistoryCompareInvestorResult | null = null;
  let error: string | null = null;
  try {
    result = await historyCompareInvestor({
      from,
      to,
      investor,
      q: q || undefined,
      change: change || undefined,
      sort,
      dir,
      page,
      pageSize: 50,
    });
  } catch (err) {
    if (err instanceof HistoryQueryError) error = err.message;
    else throw err;
  }

  return (
    <div className="space-y-3">
      {form}
      {error ? (
        <ErrorBox>{error}</ErrorBox>
      ) : result ? (
        result.reason ? (
          <EmptyBox>{result.reason}</EmptyBox>
        ) : (
          <>
            <div>
              <h3 className="text-[16px] font-bold">
                {result.investor?.holder ?? investor}{" "}
                <span className="font-mono text-[10px] font-normal text-muted">{investor}</span>
              </h3>
              <p className="font-mono text-[9px] text-muted">
                {from} → {to} · active portfolio diff
              </p>
            </div>
            {result.summary && (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <MiniStat
                  label="Companies held"
                  value={`${fmtInt(result.summary.companies_from)} → ${fmtInt(result.summary.companies_to)}`}
                  sub={`entered ${fmtInt(result.summary.entries)} · exited ${fmtInt(result.summary.exits)}`}
                />
                <MiniStat
                  label="Continued"
                  value={fmtInt(result.summary.continued)}
                  sub={`inc ${fmtInt(result.summary.increased)} · dec ${fmtInt(result.summary.decreased)} · unch ${fmtInt(result.summary.unchanged)}`}
                />
                <MiniStat
                  label="Portfolio qty"
                  value={`${fmtInt(result.summary.qty_from)} → ${fmtInt(result.summary.qty_to)}`}
                  sub={`${fmtSignedInt(result.summary.qty_delta)} (${fmtSignedPct(
                    result.summary.qty_from > 0
                      ? (result.summary.qty_delta * 100) / result.summary.qty_from
                      : null
                  )})`}
                />
                <MiniStat
                  label="Filter"
                  value={change ? change : "All changes"}
                  sub={`${fmtInt(result.total)} matching position${result.total === 1 ? "" : "s"}`}
                />
              </div>
            )}
            <form action="/history" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
              <input type="hidden" name="tab" value="compare" />
              <input type="hidden" name="entity" value="investor" />
              <input type="hidden" name="from" value={from} />
              <input type="hidden" name="to" value={to} />
              <input type="hidden" name="investor" value={investor} />
              {sort !== "delta" && <input type="hidden" name="sort" value={sort} />}
              {dir !== defaultDirFor(sort) && <input type="hidden" name="dir" value={dir} />}
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Search">
                  <Input name="q" defaultValue={q} placeholder="Company or ISIN" className="w-[220px]" />
                </Field>
                <Field label="Change">
                  <Select name="change" defaultValue={change || "all"} className="w-[140px]">
                    <option value="all">All changes</option>
                    {HISTORY_INVESTOR_CHANGES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Button type="submit" variant="danger">
                  Apply
                </Button>
                <Link
                  href={`/history?${new URLSearchParams({
                    tab: "compare",
                    entity: "investor",
                    from,
                    to,
                    investor,
                  }).toString()}`}
                  className={clearClass}
                >
                  Clear
                </Link>
              </div>
            </form>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10px] text-muted">
              <span>SORT</span>
              <span>
                <SortLink k="company" label="Company" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
              </span>
              <span>
                <SortLink k="qty_from" label="Qty from" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
              </span>
              <span>
                <SortLink k="qty_to" label="Qty to" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
              </span>
              <span>
                <SortLink k="delta" label="Δ qty" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
              </span>
              <span>
                <SortLink k="change" label="Change" base={sortBase} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
              </span>
              {q && <span>· q={q}</span>}
              {change && <span>· change={change}</span>}
            </div>
            {result.rows.length === 0 ? (
              <EmptyBox>No portfolio positions match the current filter.</EmptyBox>
            ) : (
              <DataTable
                head={["Company", "ISIN", "Qty from", "Qty to", "Δ qty", "Δ %", "Change", "Direction"]}
              >
                {result.rows.map((r) => (
                  <tr key={r.isin} className="transition-colors hover:bg-[#eeeadf]">
                    <td className="max-w-[240px] px-3 py-[11px]">
                      <Link
                        href={`/companies/${r.isin}?date=${to}`}
                        className="font-medium text-[#2849c5] hover:underline"
                      >
                        {r.company_name ?? r.isin}
                      </Link>
                    </td>
                    <td className="px-3 py-[11px] font-mono text-[9px] text-muted">{r.isin}</td>
                    <td className="px-3 py-[11px] text-right">{fmtMaybeInt(r.qty_from)}</td>
                    <td className="px-3 py-[11px] text-right">{fmtMaybeInt(r.qty_to)}</td>
                    <td className="px-3 py-[11px] text-right font-bold">{fmtSignedInt(r.qty_delta)}</td>
                    <td className="px-3 py-[11px] text-right">{fmtSignedPct(r.delta_pct)}</td>
                    <td className="px-3 py-[11px]">
                      <ChangeBadge change={r.change} />
                    </td>
                    <td className="px-3 py-[11px]">
                      {r.direction ? <ChangeBadge direction={r.direction} /> : <span className="text-muted">—</span>}
                    </td>
                  </tr>
                ))}
              </DataTable>
            )}
            <Pagination
              base={base}
              page={result.page}
              pageSize={result.pageSize}
              total={result.total}
            />
          </>
        )
      ) : null}
    </div>
  );
}

async function CompareTab({ sp, dates }: { sp: SP; dates: string[] }) {
  if (dates.length < 2) {
    return (
      <EmptyBox>
        Only {dates.length} observed snapshot ({dates[0] ?? "none"}) is available. Any-date
        comparison requires at least two observed snapshots; History does not interpolate weekly
        gaps or fabricate zero observations.
      </EmptyBox>
    );
  }
  const latest = dates[0];
  const previous = dates[1];
  const rawFrom = spGet(sp, "from").trim();
  const rawTo = spGet(sp, "to").trim();
  let from = dates.includes(rawFrom) ? rawFrom : previous;
  let to = dates.includes(rawTo) ? rawTo : latest;
  if (from >= to) {
    from = previous;
    to = latest;
  }
  const entityRaw = spGet(sp, "entity").trim().toLowerCase();
  const entity: HistoryEntity = entityRaw === "investor" ? "investor" : "company";
  const rawCompany = spGet(sp, "company").trim().toUpperCase();
  const company = ISIN_RE.test(rawCompany) ? rawCompany : "";

  const companyHref = `/history?${new URLSearchParams({
    tab: "compare",
    entity: "company",
    from,
    to,
  }).toString()}`;
  const investorHref = `/history?${new URLSearchParams({
    tab: "compare",
    entity: "investor",
    from,
    to,
  }).toString()}`;

  const dateForm = (
    <form action="/history" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
      <input type="hidden" name="tab" value="compare" />
      <input type="hidden" name="entity" value={entity} />
      {entity === "company" && company && <input type="hidden" name="company" value={company} />}
      <div className="flex flex-wrap items-end gap-2">
        <Field label="From observed date">
          <Select name="from" defaultValue={from} className="w-[150px]">
            {dates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="To observed date">
          <Select name="to" defaultValue={to} className="w-[150px]">
            {dates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" variant="danger">
          Apply dates
        </Button>
        <Link
          href={`/history?${new URLSearchParams({
            tab: "compare",
            entity,
            from: previous,
            to: latest,
          }).toString()}`}
          className={clearClass}
        >
          Reset
        </Link>
      </div>
    </form>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={companyHref} className={entityClass(entity === "company")}>
          Company comparison
        </Link>
        <Link href={investorHref} className={entityClass(entity === "investor")}>
          Investor portfolio diff
        </Link>
        <span className="ml-auto font-mono text-[9px] text-muted">
          {from} → {to} · {dates.length} observed snapshots available
        </span>
      </div>
      {dateForm}
      {entity === "company" ? (
        company ? (
          <CompareCompanyDrilldown sp={sp} from={from} to={to} company={company} />
        ) : (
          <CompareCompanyUniverse sp={sp} from={from} to={to} />
        )
      ) : (
        <CompareInvestorDiff sp={sp} dates={dates} from={from} to={to} />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Replay tab                                                                 */
/* -------------------------------------------------------------------------- */

async function ReplayTab({ sp, dates }: { sp: SP; dates: string[] }) {
  if (dates.length < 2) {
    return (
      <EmptyBox>
        Only {dates.length} observed snapshot ({dates[0] ?? "none"}) is available. Network replay
        requires at least two observed snapshots to step through observed dates; History does not
        interpolate weekly gaps or fabricate frames.
      </EmptyBox>
    );
  }
  const latest = dates[0];
  const earliest = dates[dates.length - 1];
  const rawFrom = spGet(sp, "from").trim();
  const rawTo = spGet(sp, "to").trim();
  let from = dates.includes(rawFrom) ? rawFrom : earliest;
  let to = dates.includes(rawTo) ? rawTo : latest;
  if (from > to) {
    from = earliest;
    to = latest;
  }
  const rangeDates = dates.filter((d) => d >= from && d <= to).sort();
  const seedTypeRaw = spGet(sp, "seedType").trim().toLowerCase();
  const seedType = seedTypeRaw === "investor" ? "investor" : "company";
  const rawSeed = spGet(sp, "seed").trim();
  const seed =
    seedType === "company"
      ? ISIN_RE.test(rawSeed.toUpperCase())
        ? rawSeed.toUpperCase()
        : ""
      : INVESTOR_RE.test(rawSeed.toLowerCase())
        ? rawSeed.toLowerCase()
        : "";
  const rawDate = spGet(sp, "date").trim();
  const date =
    rangeDates.includes(rawDate) && rawDate ? rawDate : rangeDates[0] ?? latest;

  const form = (
    <form action="/history" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
      <input type="hidden" name="tab" value="replay" />
      <div className="flex flex-wrap items-end gap-2">
        <HistorySeedPicker
          date={latest}
          defaultType={seedType}
          defaultValue={seed}
          defaultLabel={seed}
        />
        <Field label="From observed date">
          <Select name="from" defaultValue={from} className="w-[150px]">
            {dates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="To observed date">
          <Select name="to" defaultValue={to} className="w-[150px]">
            {dates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" variant="danger">
          Load replay
        </Button>
        <Link
          href={`/history?${new URLSearchParams({ tab: "replay" }).toString()}`}
          className={clearClass}
        >
          Clear
        </Link>
      </div>
    </form>
  );

  if (!seed) {
    return (
      <div className="space-y-3">
        {form}
        <EmptyBox>
          Choose a company or investor seed and an observed date range to replay bounded network
          frames. No seed is selected silently.
        </EmptyBox>
      </div>
    );
  }

  let frame: HistoryReplayFrameResult | null = null;
  let error: string | null = null;
  try {
    frame = await historyReplayFrame({ seedType, seed, date, from, to });
  } catch (err) {
    if (err instanceof HistoryQueryError) error = err.message;
    else throw err;
  }

  return (
    <div className="space-y-3">
      {form}
      <Note>
        Replay steps through observed dates in the selected range and reuses the Networks bounded
        cluster logic ({fmtInt(50)} nodes / {fmtInt(200)} edges). Each step fetches one frame and
        shows the diff against the previous observed frame.
      </Note>
      {error ? (
        <ErrorBox>{error}</ErrorBox>
      ) : frame ? (
        <ReplayPlayer
          key={`${frame.seedType}:${frame.seed}:${frame.from}:${frame.to}`}
          initial={frame}
        />
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Pattern tab                                                                */
/* -------------------------------------------------------------------------- */

async function PatternTab({ sp, dates }: { sp: SP; dates: string[] }) {
  if (dates.length < 2) {
    return (
      <EmptyBox>
        Only {dates.length} observed snapshot ({dates[0] ?? "none"}) is available. Historical
        pattern search compares company-date change vectors and requires at least two observed
        snapshots; History does not interpolate weekly gaps or fabricate observations.
      </EmptyBox>
    );
  }
  const latest = dates[0];
  const rawDate = spGet(sp, "date").trim();
  const date = dates.includes(rawDate) ? rawDate : latest;
  const rawCompany = spGet(sp, "company").trim().toUpperCase();
  const company = ISIN_RE.test(rawCompany) ? rawCompany : "";

  const form = (
    <form action="/history" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
      <input type="hidden" name="tab" value="pattern" />
      <div className="flex flex-wrap items-end gap-2">
        <NetworkPicker
          kind="company"
          name="company"
          label="Reference company"
          date={latest}
          defaultValue={company}
          defaultLabel={company}
        />
        <Field label="Reference observed date">
          <Select name="date" defaultValue={date} className="w-[150px]">
            {dates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" variant="danger">
          Search patterns
        </Button>
        <Link
          href={`/history?${new URLSearchParams({ tab: "pattern", date }).toString()}`}
          className={clearClass}
        >
          Clear
        </Link>
      </div>
    </form>
  );

  if (!company) {
    return (
      <div className="space-y-3">
        {form}
        <EmptyBox>
          Choose a reference company and stored date. Pattern search ranks other company-date
          change vectors by similarity to the reference change vs its previous observed snapshot.
          No company is selected silently.
        </EmptyBox>
      </div>
    );
  }

  let result: HistoryPatternSearchResult | null = null;
  let error: string | null = null;
  try {
    result = await historyPatternSearch({ company, date });
  } catch (err) {
    if (err instanceof HistoryQueryError) error = err.message;
    else throw err;
  }

  const ref = result?.reference ?? null;
  return (
    <div className="space-y-3">
      {form}
      <Note>
        Change vector: holder count change %, total qty change %, HHI change, top-10 share change
        (pp), entry rate, exit rate. Candidates are all company-date observations with a previous
        snapshot on or before the reference date; the reference company is excluded. Metrics are
        robust-standardized across candidates (median/MAD with floors) and ranked by Euclidean
        distance.
      </Note>
      {error ? (
        <ErrorBox>{error}</ErrorBox>
      ) : result ? (
        <>
          {result.company && (
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-[16px] font-bold">
                {result.company.company_name ?? result.company.isin}{" "}
                <span className="font-mono text-[10px] font-normal text-muted">
                  {result.company.isin}
                </span>
              </h3>
              <span className="font-mono text-[9px] text-muted">
                {result.candidate_count} candidate company-date observations
              </span>
            </div>
          )}
          {ref && (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <MiniStat
                label="Reference observation"
                value={`${ref.benpos_date} ← ${ref.prev_date}`}
                sub={ref.company_name ?? ref.isin}
              />
              <MiniStat
                label="Holder / qty change"
                value={`${fmtSignedPct(ref.holder_change_pct)} / ${fmtSignedPct(ref.qty_change_pct)}`}
                sub={`HHI Δ ${fmtSignedNum(ref.hhi_change, 1)}`}
              />
              <MiniStat
                label="Top-10 change"
                value={fmtSignedNum(ref.top10_change_pp, 1, " pp")}
                sub={`entry ${fmtNum(ref.entry_rate_pct, 1)}% · exit ${fmtNum(ref.exit_rate_pct, 1)}%`}
              />
              <MiniStat
                label="Scales"
                value={result.scales ? "Median / MAD" : "—"}
                sub={
                  result.scales
                    ? `floors: ${fmtNum(5, 0)}% pct · ${fmtNum(25, 0)} HHI · ${fmtNum(2, 0)} pp/rate`
                    : undefined
                }
              />
            </div>
          )}
          {result.reason ? (
            <EmptyBox>{result.reason}</EmptyBox>
          ) : result.rows.length === 0 ? (
            <EmptyBox>No comparable historical observations found.</EmptyBox>
          ) : (
            <DataTable
              head={[
                "#",
                "Similarity",
                "Company",
                "Observation",
                "Holder Δ%",
                "Qty Δ%",
                "HHI Δ",
                "Top-10 Δ pp",
                "Entry rate",
                "Exit rate",
                "",
              ]}
            >
              {result.rows.map((r) => (
                <tr key={`${r.isin}-${r.benpos_date}`} className="transition-colors hover:bg-[#eeeadf]">
                  <td className="px-3 py-[11px] font-mono text-[10px] text-muted">{r.rank}</td>
                  <td className="px-3 py-[11px] text-right font-bold">
                    {fmtPct(r.similarity * 100)}
                  </td>
                  <td className="max-w-[200px] px-3 py-[11px]">
                    <Link
                      href={`/companies/${r.isin}?date=${r.benpos_date}`}
                      className="font-medium text-[#2849c5] hover:underline"
                    >
                      {r.company_name ?? r.isin}
                    </Link>
                    <span className="block font-mono text-[9px] text-muted">{r.isin}</span>
                  </td>
                  <td className="px-3 py-[11px] font-mono text-[10px]">
                    <span className="block">{r.benpos_date}</span>
                    <span className="block text-[9px] text-muted">← {r.prev_date}</span>
                  </td>
                  <td className="px-3 py-[11px] text-right">{fmtSignedPct(r.holder_change_pct)}</td>
                  <td className="px-3 py-[11px] text-right">{fmtSignedPct(r.qty_change_pct)}</td>
                  <td className="px-3 py-[11px] text-right">{fmtSignedNum(r.hhi_change, 1)}</td>
                  <td className="px-3 py-[11px] text-right">{fmtSignedNum(r.top10_change_pp, 1, " pp")}</td>
                  <td className="px-3 py-[11px] text-right">{fmtPct(r.entry_rate_pct)}</td>
                  <td className="px-3 py-[11px] text-right">{fmtPct(r.exit_rate_pct)}</td>
                  <td className="px-3 py-[11px] text-right">
                    <Link
                      href={`/history?${new URLSearchParams({
                        tab: "timeline",
                        entity: "company",
                        company: r.isin,
                        date: r.benpos_date,
                      }).toString()}`}
                      className="inline-flex h-7 items-center border border-ink bg-panel px-2 font-mono text-[9px] font-bold uppercase hover:bg-lime"
                    >
                      Timeline →
                    </Link>
                  </td>
                </tr>
              ))}
            </DataTable>
          )}
        </>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Page                                                                       */
/* -------------------------------------------------------------------------- */

export default function HistoryPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <Suspense fallback={<p className="py-10 font-mono text-sm text-muted">Loading history…</p>}>
      <HistoryContent searchParams={searchParams} />
    </Suspense>
  );
}

async function HistoryContent({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const dates = await historyDates();
  if (!dates.length) {
    return (
      <div className="space-y-4 pt-6">
        <SectionHeading
          number="08"
          kicker="HISTORY"
          title="Compare observed snapshots, search historical patterns, and replay networks."
        />
        <EmptyBox>
          History needs at least one holdings snapshot. Upload a BENPOS drop to begin.
        </EmptyBox>
      </div>
    );
  }
  const rawTab = spGet(sp, "tab").trim().toLowerCase();
  const tab: HistoryTab = (HISTORY_TABS as readonly string[]).includes(rawTab)
    ? (rawTab as HistoryTab)
    : "timeline";

  const tabHref = (t: HistoryTab) => {
    const p = new URLSearchParams();
    p.set("tab", t);
    if (t === "timeline" || t === "compare") {
      const rawEntity = spGet(sp, "entity").trim().toLowerCase();
      p.set("entity", rawEntity === "investor" ? "investor" : "company");
    }
    if (t === "compare" && dates.length >= 2) {
      const rawFrom = spGet(sp, "from").trim();
      const rawTo = spGet(sp, "to").trim();
      let from = dates.includes(rawFrom) ? rawFrom : dates[1];
      let to = dates.includes(rawTo) ? rawTo : dates[0];
      if (from >= to) {
        from = dates[1];
        to = dates[0];
      }
      p.set("from", from);
      p.set("to", to);
    }
    return `/history?${p.toString()}`;
  };

  return (
    <div className="space-y-4 pt-6">
      <SectionHeading
        number="08"
        kicker="HISTORY"
        title="Compare observed snapshots, search historical patterns, and replay networks."
        right={
          <span className="font-mono text-[9px] text-muted">
            {fmtInt(dates.length)} OBSERVED SNAPSHOT{dates.length === 1 ? "" : "S"} · {dates[0]}
          </span>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        {HISTORY_TABS.map((t) => (
          <Link key={t} href={tabHref(t)} className={tabClass(tab === t)}>
            {t === "pattern" ? "Pattern Search" : t}
          </Link>
        ))}
      </div>
      {tab === "timeline" && <TimelineTab sp={sp} dates={dates} />}
      {tab === "compare" && <CompareTab sp={sp} dates={dates} />}
      {tab === "replay" && <ReplayTab sp={sp} dates={dates} />}
      {tab === "pattern" && <PatternTab sp={sp} dates={dates} />}
    </div>
  );
}
