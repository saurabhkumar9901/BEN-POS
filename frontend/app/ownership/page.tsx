import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { fmtCompact, fmtInt, fmtPct } from "@/lib/format";
import {
  OWNERSHIP_CONFIDENCE,
  OWNERSHIP_KEY_TYPES,
  OWNERSHIP_UNIVERSE_SORTS,
  OWNERSHIP_WINDOWS,
  OwnershipQueryError,
  ownershipCompany,
  ownershipDates,
  ownershipUniverse,
  type OwnershipUniverseSort,
} from "@/lib/ownership";
import { DataTable, SectionHeading, StatCard } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { MultiSelect } from "@/components/MultiSelect";
import {
  OwnershipCompanyPicker,
  OwnershipDateSelect,
} from "@/components/ownership/pickers";
import {
  DepoMixHistoryChart,
  LongTermMixChart,
  OwnershipHistoryChart,
} from "@/components/ownership/OwnershipCharts";

type SP = { [k: string]: string | string[] | undefined };

const isIsin = (v: string) => /^INE[A-Z0-9]{9}$/.test(v);

const TREND_CLASS: Record<string, string> = {
  broadening: "border-[#2c6e49] bg-[#dff3e4] text-[#1c4a30]",
  consolidation: "border-[#b54008] bg-[#ffe9d6] text-[#8a3006]",
  neutral: "border-[#8a8d85] bg-[#eeeadf] text-[#5f625b]",
};

function fmtQty(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  if (!Number.isFinite(v)) return "—";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(v);
}

function fmtHhi(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 }).format(v);
}

function fmtGini(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return v.toFixed(4);
}

function fmtSignedPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${fmtPct(v)}`;
}

function fmtSignedPp(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(1)} pp`;
}

function fmtSignedNum(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(digits)}`;
}

function parseNum(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const t = raw.trim();
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

function pickWindow(raw: string, fallback: number): number {
  const n = parseNum(raw);
  if (n !== undefined && (OWNERSHIP_WINDOWS as readonly number[]).includes(n)) return n;
  return fallback;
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

function FilterFields({
  confidence,
  keyType,
}: {
  confidence: string[];
  keyType: string[];
}) {
  return (
    <>
      <MultiSelect
        name="confidence"
        label="Confidence"
        options={[
          { value: "high", label: "High" },
          { value: "medium", label: "Medium" },
          { value: "low", label: "Low" },
        ]}
        defaultValue={confidence}
        placeholder="All active identities"
        className="min-w-[160px]"
      />
      <MultiSelect
        name="keyType"
        label="Key type"
        options={[
          { value: "pan", label: "PAN" },
          { value: "acct", label: "Account" },
          { value: "name", label: "Name" },
        ]}
        defaultValue={keyType}
        placeholder="All key types"
        className="min-w-[150px]"
      />
    </>
  );
}

function SortLink({
  k,
  label,
  base,
  active,
  dir,
}: {
  k: string;
  label: string;
  base: URLSearchParams;
  active: string;
  dir: string;
}) {
  const p = new URLSearchParams(base);
  p.set("sort", k);
  p.set("dir", active === k && dir === "desc" ? "asc" : "desc");
  p.set("page", "1");
  const arrow = active === k ? (dir === "desc" ? " ↓" : " ↑") : "";
  return (
    <Link href={`/ownership?${p.toString()}`} className="hover:text-ink hover:underline">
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
    return `/ownership?${q.toString()}`;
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

function TrendBadge({ trend }: { trend: string | null }) {
  if (!trend) return <span className="font-mono text-[10px] text-muted">—</span>;
  return (
    <span
      className={`inline-flex border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase ${
        TREND_CLASS[trend] ?? TREND_CLASS.neutral
      }`}
    >
      {trend}
    </span>
  );
}

function WindowSelect({
  name,
  label,
  value,
}: {
  name: string;
  label: string;
  value: number;
}) {
  return (
    <Field label={label}>
      <Select name={name} defaultValue={String(value)} className="w-[110px]">
        {OWNERSHIP_WINDOWS.map((w) => (
          <option key={w} value={w}>
            {w}w
          </option>
        ))}
      </Select>
    </Field>
  );
}

export default function OwnershipPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <Suspense fallback={<p className="py-10 font-mono text-sm text-muted">Loading ownership…</p>}>
      <OwnershipContent searchParams={searchParams} />
    </Suspense>
  );
}

async function OwnershipContent({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const get = (k: string) => {
    const v = sp[k];
    return Array.isArray(v) ? v[0] : v ?? "";
  };
  const list = (k: string) =>
    Array.from(
      new Set(
        (Array.isArray(sp[k]) ? sp[k] : sp[k] ? [sp[k]] : [])
          .flatMap((v) => v.split(","))
          .map((v) => v.trim())
          .filter(Boolean)
      )
    );

  const dates = await ownershipDates();
  if (!dates.length) {
    return (
      <div className="space-y-4 pt-6">
        <SectionHeading
          number="06"
          kicker="OWNERSHIP"
          title="Measure concentration, stability and holder composition."
        />
        <EmptyBox>
          Ownership needs at least one holdings snapshot. Upload a BENPOS drop to begin.
        </EmptyBox>
      </div>
    );
  }

  const requestedDate = get("date").trim();
  const date = dates.includes(requestedDate) ? requestedDate : dates[0];
  const window = pickWindow(get("window"), 4);
  const churnWindow = pickWindow(get("churnWindow"), 1);
  const confidence = list("confidence")
    .map((v) => v.toLowerCase())
    .filter((v) => (OWNERSHIP_CONFIDENCE as readonly string[]).includes(v));
  const keyType = list("keyType")
    .map((v) => v.toLowerCase())
    .filter((v) => (OWNERSHIP_KEY_TYPES as readonly string[]).includes(v));

  const rawTab = get("tab").trim().toLowerCase();
  const tab: "universe" | "company" = rawTab === "company" ? "company" : "universe";
  const rawCompany = get("company").trim().toUpperCase();
  const companyInvalid = Boolean(rawCompany && !isIsin(rawCompany));
  const company = isIsin(rawCompany) ? rawCompany : "";

  const currentQuery = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (Array.isArray(v)) {
      for (const item of v) if (item !== undefined) currentQuery.append(k, item);
    } else if (v !== undefined) {
      currentQuery.set(k, v);
    }
  }

  const tabHref = (targetTab: "universe" | "company") => {
    const p = new URLSearchParams(currentQuery);
    p.set("date", date);
    p.set("tab", targetTab);
    if (confidence.length) p.set("confidence", confidence.join(","));
    else p.delete("confidence");
    if (keyType.length) p.set("keyType", keyType.join(","));
    else p.delete("keyType");
    p.delete("page");
    return `/ownership?${p.toString()}`;
  };

  const clearHref = (targetTab: "universe" | "company") => {
    const p = new URLSearchParams();
    p.set("date", date);
    p.set("tab", targetTab);
    return `/ownership?${p.toString()}`;
  };

  const tabClass = (active: boolean) =>
    `inline-flex h-9 items-center border-2 border-ink px-4 font-mono text-[11px] font-extrabold tracking-wider uppercase ${
      active ? "bg-ink text-lime" : "bg-panel hover:bg-lime hover:text-ink"
    }`;
  const clearClass =
    "inline-flex h-9 items-center border-2 border-panel px-4 font-mono text-[11px] font-extrabold tracking-wider text-panel uppercase hover:bg-panel hover:text-ink";

  const filterNotice =
    confidence.length || keyType.length
      ? ` · FILTERS: ${[
          confidence.length ? `confidence=${confidence.join("|")}` : "",
          keyType.length ? `keyType=${keyType.join("|")}` : "",
        ]
          .filter(Boolean)
          .join(" · ")}`
      : "";

  let content: ReactNode = null;

  if (tab === "universe") {
    const rawSort = get("sort").trim();
    const sort: OwnershipUniverseSort = (
      OWNERSHIP_UNIVERSE_SORTS as readonly string[]
    ).includes(rawSort)
      ? (rawSort as OwnershipUniverseSort)
      : "hhi";
    const rawDir = get("dir").trim().toLowerCase();
    const dir =
      rawDir === "asc" || rawDir === "desc"
        ? rawDir
        : sort === "name" || sort === "isin"
          ? "asc"
          : "desc";
    const page = Math.max(1, Math.floor(parseNum(get("page")) ?? 1));
    const q = get("q").trim();
    const rawTrend = get("trend").trim().toLowerCase();
    const trend =
      rawTrend === "broadening" ||
      rawTrend === "consolidation" ||
      rawTrend === "neutral"
        ? rawTrend
        : "all";

    let result: Awaited<ReturnType<typeof ownershipUniverse>> | null = null;
    let error: string | null = null;
    try {
      result = await ownershipUniverse({
        date,
        window,
        churnWindow,
        confidence,
        keyType,
        sort,
        dir,
        page,
        pageSize: 50,
        q: q || undefined,
        trend,
      });
    } catch (err) {
      if (err instanceof OwnershipQueryError) error = err.message;
      else throw err;
    }

    const params = new URLSearchParams();
    params.set("date", date);
    params.set("tab", "universe");
    params.set("window", String(window));
    params.set("churnWindow", String(churnWindow));
    if (confidence.length) params.set("confidence", confidence.join(","));
    if (keyType.length) params.set("keyType", keyType.join(","));
    if (sort !== "hhi") params.set("sort", sort);
    if (dir !== (sort === "name" || sort === "isin" ? "asc" : "desc")) params.set("dir", dir);
    if (q) params.set("q", q);
    if (trend !== "all") params.set("trend", trend);

    const companyHref = (isin: string) => {
      const p = new URLSearchParams();
      p.set("date", date);
      p.set("tab", "company");
      p.set("company", isin);
      p.set("window", String(window));
      p.set("churnWindow", String(churnWindow));
      if (confidence.length) p.set("confidence", confidence.join(","));
      if (keyType.length) p.set("keyType", keyType.join(","));
      return `/ownership?${p.toString()}`;
    };

    const form = (
      <form action="/ownership" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="tab" value="universe" />
        {company && <input type="hidden" name="company" value={company} />}
        {sort !== "hhi" && <input type="hidden" name="sort" value={sort} />}
        <input type="hidden" name="dir" value={dir} />
        <div className="flex flex-wrap items-end gap-2">
          <WindowSelect name="window" label="Trend window" value={window} />
          <WindowSelect name="churnWindow" label="Churn window" value={churnWindow} />
          <FilterFields confidence={confidence} keyType={keyType} />
          <Field label="Trend">
            <Select name="trend" defaultValue={trend} className="w-[160px]">
              <option value="all">All</option>
              <option value="broadening">Broadening</option>
              <option value="consolidation">Consolidation</option>
              <option value="neutral">Neutral</option>
            </Select>
          </Field>
          <Field label="Search">
            <Input name="q" defaultValue={q} placeholder="Company or ISIN" className="w-[200px]" />
          </Field>
          <Button type="submit" variant="danger">
            Apply
          </Button>
          <Link href={clearHref("universe")} className={clearClass}>
            Clear
          </Link>
        </div>
      </form>
    );

    let body: ReactNode;
    if (error) {
      body = <ErrorBox>{error}</ErrorBox>;
    } else if (result) {
      const rows = result.rows;
      body = (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10px] text-muted">
            <span>SORT</span>
            {(
              [
                ["hhi", "HHI"],
                ["gini", "Gini"],
                ["holders", "Holders"],
                ["qty", "Qty"],
                ["top10", "Top-10"],
                ["top25", "Top-25"],
                ["top50", "Top-50"],
                ["top100", "Top-100"],
                ["longTerm", "LT 12w"],
                ["churn", "Churn"],
                ["holderChg", "Holder Δ"],
                ["top10Chg", "Top-10 Δ"],
                ["top25Chg", "Top-25 Δ"],
                ["top50Chg", "Top-50 Δ"],
                ["top100Chg", "Top-100 Δ"],
                ["name", "Company"],
                ["isin", "ISIN"],
              ] as const
            ).map(([k, label]) => (
              <span key={k}>
                <SortLink k={k} label={label} base={params} active={sort} dir={dir} />
              </span>
            ))}
          </div>
          <DataTable
            head={[
              "Company",
              "Holders",
              "Qty (adj)",
              "HHI",
              "Gini",
              "Top-10",
              "Top-25",
              "Top-50",
              "Top-100",
              "LT 12w",
              `Trend (${window}w)`,
              `Churn (${churnWindow}w)`,
              "Retention",
            ]}
          >
            {rows.map((r) => (
              <tr key={r.isin} className="transition-colors hover:bg-[#eeeadf]">
                <td className="max-w-[230px] px-3 py-[11px]">
                  <Link
                    href={companyHref(r.isin)}
                    className="font-medium text-[#2849c5] hover:underline"
                  >
                    {r.company_name ?? r.isin}
                  </Link>
                  <span className="block font-mono text-[9px] text-muted">{r.isin}</span>
                </td>
                <td className="px-3 py-[11px] text-right font-bold">{fmtInt(r.active_holder_count)}</td>
                <td
                  className="px-3 py-[11px] text-right"
                  title={fmtQty(r.total_qty_adj)}
                >
                  {fmtCompact(r.total_qty_adj)}
                </td>
                <td className="px-3 py-[11px] text-right">{fmtHhi(r.hhi)}</td>
                <td className="px-3 py-[11px] text-right">{fmtGini(r.gini)}</td>
                <td className="px-3 py-[11px] text-right">{fmtPct(r.top10_pct)}</td>
                <td className="px-3 py-[11px] text-right">{fmtPct(r.top25_pct)}</td>
                <td className="px-3 py-[11px] text-right">{fmtPct(r.top50_pct)}</td>
                <td className="px-3 py-[11px] text-right">{fmtPct(r.top100_pct)}</td>
                <td className="px-3 py-[11px] text-right">
                  {fmtPct(r.long_term_12_pct)}
                  <span className="block font-mono text-[9px] text-muted">
                    52w {fmtPct(r.long_term_52_pct)}
                  </span>
                </td>
                <td className="px-3 py-[11px]">
                  <TrendBadge trend={r.trend} />
                  {r.base_date && (
                    <span className="mt-1 block font-mono text-[9px] text-muted">
                      vs {r.base_date} · H {fmtSignedPct(r.holder_chg_pct)} · HHI{" "}
                      {fmtSignedNum(r.hhi_chg)}
                      <span className="block">
                        T10 {fmtSignedPp(r.top10_chg_pp)} · T25 {fmtSignedPp(r.top25_chg_pp)} ·
                        T50 {fmtSignedPp(r.top50_chg_pp)} · T100 {fmtSignedPp(r.top100_chg_pp)}
                      </span>
                    </span>
                  )}
                </td>
                <td className="px-3 py-[11px] text-right">
                  {r.churn_rate === null ? (
                    <span className="text-muted">—</span>
                  ) : (
                    <>
                      {fmtPct(r.churn_rate * 100)}
                      <span className="block font-mono text-[9px] text-muted">
                        +{fmtInt(r.entries)} / −{fmtInt(r.exits)}
                      </span>
                    </>
                  )}
                </td>
                <td className="px-3 py-[11px] text-right">
                  {r.retention_rate === null ? "—" : fmtPct(r.retention_rate * 100)}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={13} className="px-3 py-6 text-center text-muted">
                  No companies match the current filters on {date}.
                </td>
              </tr>
            )}
          </DataTable>
          <Pagination
            base={params}
            page={result.page}
            pageSize={result.pageSize}
            total={result.total}
          />
        </>
      );
    }

    content = (
      <>
        {form}
        <Note>
          ACTIVE HOLDERS ONLY (qty_adj &gt; 0) · HHI = SUM(SHARE²) × 10,000 · GINI OVER HOLDER
          QTY_ADJ · TREND {window}W: BROADENING = HOLDER Δ ≥ +5% AND TOP-10 Δ ≤ 0;
          CONSOLIDATION = TOP-10 Δ ≥ +1pp AND HOLDER Δ ≤ +5% · CHURN {churnWindow}W = (ENTRIES +
          EXITS) ÷ STARTING HOLDERS · LT 12w = duration_snapshots ≥ 12 · NEEDS ≥ 2 SNAPSHOTS
          {filterNotice}
        </Note>
        {body}
      </>
    );
  } else {
    let result: Awaited<ReturnType<typeof ownershipCompany>> | null = null;
    let error: string | null = null;
    if (company && !companyInvalid) {
      try {
        result = await ownershipCompany({
          date,
          company,
          window,
          churnWindow,
          confidence,
          keyType,
        });
      } catch (err) {
        if (err instanceof OwnershipQueryError) error = err.message;
        else throw err;
      }
    }

    const pickerQuery = new URLSearchParams(currentQuery);
    pickerQuery.set("date", date);
    pickerQuery.set("tab", "company");
    if (confidence.length) pickerQuery.set("confidence", confidence.join(","));
    else pickerQuery.delete("confidence");
    if (keyType.length) pickerQuery.set("keyType", keyType.join(","));
    else pickerQuery.delete("keyType");
    pickerQuery.set("window", String(window));
    pickerQuery.set("churnWindow", String(churnWindow));
    pickerQuery.delete("page");

    const label = result?.company
      ? `${result.company.company_name ?? result.company.isin} — ${result.company.isin}`
      : company || undefined;

    const form = (
      <form action="/ownership" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="tab" value="company" />
        <div className="flex flex-wrap items-end gap-2">
          <OwnershipCompanyPicker
            key={`company:${date}:${company}:${confidence.join(",")}:${keyType.join(",")}`}
            date={date}
            query={pickerQuery.toString()}
            defaultValue={company}
            defaultLabel={label}
          />
          <WindowSelect name="window" label="Trend window" value={window} />
          <WindowSelect name="churnWindow" label="Churn window" value={churnWindow} />
          <FilterFields confidence={confidence} keyType={keyType} />
          <Button type="submit" variant="danger">
            Load profile
          </Button>
          <Link href={clearHref("company")} className={clearClass}>
            Clear
          </Link>
        </div>
      </form>
    );

    let body: ReactNode;
    if (companyInvalid) {
      body = <ErrorBox>Enter a valid 12-character ISIN for the company.</ErrorBox>;
    } else if (!company) {
      body = (
        <EmptyBox>
          Select a company to begin. Search by company name or enter an ISIN above.
        </EmptyBox>
      );
    } else if (error) {
      body = <ErrorBox>{error}</ErrorBox>;
    } else if (result && !result.seedPresent) {
      body = (
        <EmptyBox>
          Company {company} is not present on {date} under the current filters. Try another
          snapshot date or clear filters.
        </EmptyBox>
      );
    } else if (result && result.metrics) {
      const m = result.metrics;
      const hist = result.history;
      const histAsc = hist;
      const histDesc = [...hist].reverse();
      const hasTwoSnapshots = hist.length >= 2;
      const trend = result.trends;
      const churn = result.churn;
      const retention = result.retention;
      const depo = result.depository_history;
      const depoChange = result.depository_change;
      const recentHistory = histDesc.slice(0, 26);
      const recentDepo = [...depo].reverse().slice(0, 26);
      const cohortRows = retention.cohorts.slice(0, 12);

      body = (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-[clamp(24px,3vw,36px)] leading-none font-bold tracking-[-0.035em]">
                {result.company?.company_name ?? company}{" "}
                <span className="font-mono text-sm font-normal text-muted">{company}</span>
              </h2>
              <p className="mt-2 font-mono text-[10px] text-muted">
                SNAPSHOT {date} · {fmtInt(hist.length)} OBSERVED SNAPSHOT
                {hist.length === 1 ? "" : "S"} · ACTIVE HOLDERS ONLY (qty_adj &gt; 0)
                {filterNotice}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/companies/${company}?date=${date}`}
                className="inline-flex h-9 items-center border-2 border-ink bg-panel px-3 font-mono text-[10px] font-extrabold uppercase hover:bg-lime"
              >
                Company page →
              </Link>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <StatCard
              label="Active holders"
              value={fmtInt(m.active_holder_count)}
              sub="qty_adj > 0"
            />
            <StatCard
              label="Total qty (adj)"
              value={fmtCompact(m.total_qty_adj)}
              sub={fmtQty(m.total_qty_adj)}
            />
            <StatCard
              label="HHI (0–10,000)"
              value={fmtHhi(m.hhi)}
              sub="SUM(share²) × 10,000"
            />
            <StatCard label="Gini (0–1)" value={fmtGini(m.gini)} sub="0 equal · 1 concentrated" />
            <StatCard
              label="Top-10 share"
              value={fmtPct(m.top10_pct)}
              sub={`Top-25 ${fmtPct(m.top25_pct)}`}
            />
            <StatCard
              label="Top-25 share"
              value={fmtPct(m.top25_pct)}
              sub={`Top-50 ${fmtPct(m.top50_pct)} · Top-100 ${fmtPct(m.top100_pct)}`}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <StatCard
              label="LT 12w holders"
              value={fmtPct(m.long_term_12_pct)}
              sub={`qty share ${fmtPct(m.long_term_12_qty_pct)}`}
            />
            <StatCard
              label="LT 52w holders"
              value={fmtPct(m.long_term_52_pct)}
              sub={`qty share ${fmtPct(m.long_term_52_qty_pct)}`}
            />
            <StatCard
              label={`Trend (${window}w)`}
              value={trend.classification ? trend.classification : "—"}
              sub={trend.base_date ? `base ${trend.base_date}` : "requires history"}
            />
            <StatCard
              label={`Churn (${churnWindow}w)`}
              value={churn.churn_rate === null ? "—" : fmtPct(churn.churn_rate * 100)}
              sub={
                churn.base_date
                  ? `+${fmtInt(churn.entries)} entries / −${fmtInt(churn.exits)} exits`
                  : "requires history"
              }
            />
            <StatCard
              label={`Retention (${churnWindow}w)`}
              value={churn.retention_rate === null ? "—" : fmtPct(churn.retention_rate * 100)}
              sub="1 − exits ÷ starting"
            />
            <StatCard
              label="Observed snapshots"
              value={fmtInt(hist.length)}
              sub={`first ${retention.first_observed_date ?? "—"}`}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="space-y-3 border border-ink bg-panel p-4">
              <h3 className="font-mono text-[10px] font-extrabold tracking-[0.12em] text-muted uppercase">
                Concentration &amp; holder-quantity percentiles
              </h3>
              <DataTable head={["Band", "Quantity (adj)", "Share of total"]}>
                {(
                  [
                    ["Top 10", m.top10_qty, m.top10_pct],
                    ["Top 25", m.top25_qty, m.top25_pct],
                    ["Top 50", m.top50_qty, m.top50_pct],
                    ["Top 100", m.top100_qty, m.top100_pct],
                  ] as const
                ).map(([labelN, qty, p]) => (
                  <tr key={labelN}>
                    <td className="px-3 py-[9px] font-bold">{labelN}</td>
                    <td className="px-3 py-[9px] text-right">{fmtQty(qty)}</td>
                    <td className="px-3 py-[9px] text-right">{fmtPct(p)}</td>
                  </tr>
                ))}
              </DataTable>
              <DataTable head={["Percentile", "p10", "p25", "p50", "p75", "p90", "p95", "p99"]}>
                <tr>
                  <td className="px-3 py-[9px] font-bold">Holder qty_adj</td>
                  <td className="px-3 py-[9px] text-right">{fmtQty(m.p10_qty)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtQty(m.p25_qty)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtQty(m.p50_qty)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtQty(m.p75_qty)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtQty(m.p90_qty)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtQty(m.p95_qty)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtQty(m.p99_qty)}</td>
                </tr>
              </DataTable>
              <Note>
                ACTIVE HOLDERS (is_active AND qty_adj &gt; 0) · TOP-N BY qty_adj · PERCENTILES ARE
                CONTINUOUS QUANTILES · DIFFERS SLIGHTLY FROM COMPANY_STATS TOP-N WHICH USES RAW
                TOTAL_QTY.
              </Note>
            </section>

            <section className="space-y-3 border border-ink bg-panel p-4">
              <h3 className="font-mono text-[10px] font-extrabold tracking-[0.12em] text-muted uppercase">
                Long-term holder mix (observed snapshots)
              </h3>
              <LongTermMixChart rows={result.long_term_bands} />
              <DataTable head={["Holding duration", "Holders", "Holder share", "Qty (adj)", "Qty share"]}>
                {result.long_term_bands.map((b) => (
                  <tr key={b.band}>
                    <td className="px-3 py-[9px] font-bold">{b.band}</td>
                    <td className="px-3 py-[9px] text-right">{fmtInt(b.holders)}</td>
                    <td className="px-3 py-[9px] text-right">{fmtPct(b.holder_pct)}</td>
                    <td className="px-3 py-[9px] text-right">{fmtQty(b.qty)}</td>
                    <td className="px-3 py-[9px] text-right">{fmtPct(b.qty_pct)}</td>
                  </tr>
                ))}
              </DataTable>
              <Note>
                DURATION_SNAPSHOTS ≥ 12 / 26 / 52 OBSERVED WEEKLY SNAPSHOTS · BANDS &lt;4w, 4–12w,
                12–26w, 26–52w, ≥52w · NO COMPOSITE STABILITY SCORE.
              </Note>
            </section>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="space-y-3 border border-ink bg-panel p-4">
              <h3 className="font-mono text-[10px] font-extrabold tracking-[0.12em] text-muted uppercase">
                Broadening / consolidation ({window}w)
              </h3>
              {!hasTwoSnapshots ? (
                <EmptyBox>Requires at least 2 snapshots.</EmptyBox>
              ) : !trend.base_date ? (
                <EmptyBox>
                  No observed snapshot at or before {window} weeks prior to {date}. Choose a
                  shorter window.
                </EmptyBox>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <TrendBadge trend={trend.classification} />
                    <span className="font-mono text-[10px] text-muted">
                      CURRENT {date} VS BASE {trend.base_date}
                    </span>
                  </div>
                  <DataTable
                    head={[
                      "Metric",
                      `Base (${trend.base_date})`,
                      `Current (${date})`,
                      "Change",
                    ]}
                  >
                    <tr>
                      <td className="px-3 py-[9px] font-bold">Active holders</td>
                      <td className="px-3 py-[9px] text-right">{fmtInt(trend.base_holders)}</td>
                      <td className="px-3 py-[9px] text-right">{fmtInt(m.active_holder_count)}</td>
                      <td className="px-3 py-[9px] text-right">
                        {fmtSignedPct(trend.holder_chg_pct)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-[9px] font-bold">Top-10 share</td>
                      <td className="px-3 py-[9px] text-right">{fmtPct(trend.base_top10_pct)}</td>
                      <td className="px-3 py-[9px] text-right">{fmtPct(m.top10_pct)}</td>
                      <td className="px-3 py-[9px] text-right">
                        {fmtSignedPp(trend.top10_chg_pp)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-[9px] font-bold">Top-25 share</td>
                      <td className="px-3 py-[9px] text-right">{fmtPct(trend.base_top25_pct)}</td>
                      <td className="px-3 py-[9px] text-right">{fmtPct(m.top25_pct)}</td>
                      <td className="px-3 py-[9px] text-right">
                        {fmtSignedPp(trend.top25_chg_pp)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-[9px] font-bold">Top-50 share</td>
                      <td className="px-3 py-[9px] text-right">{fmtPct(trend.base_top50_pct)}</td>
                      <td className="px-3 py-[9px] text-right">{fmtPct(m.top50_pct)}</td>
                      <td className="px-3 py-[9px] text-right">
                        {fmtSignedPp(trend.top50_chg_pp)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-[9px] font-bold">Top-100 share</td>
                      <td className="px-3 py-[9px] text-right">{fmtPct(trend.base_top100_pct)}</td>
                      <td className="px-3 py-[9px] text-right">{fmtPct(m.top100_pct)}</td>
                      <td className="px-3 py-[9px] text-right">
                        {fmtSignedPp(trend.top100_chg_pp)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-[9px] font-bold">HHI</td>
                      <td className="px-3 py-[9px] text-right">{fmtHhi(trend.base_hhi)}</td>
                      <td className="px-3 py-[9px] text-right">{fmtHhi(m.hhi)}</td>
                      <td className="px-3 py-[9px] text-right">{fmtSignedNum(trend.hhi_chg)}</td>
                    </tr>
                  </DataTable>
                  <Note>
                    BROADENING: HOLDER Δ ≥ +5% AND TOP-10 Δ ≤ 0pp · CONSOLIDATION: TOP-10 Δ ≥
                    +1pp AND HOLDER Δ ≤ +5% · OTHERWISE NEUTRAL · RAW DELTAS ALWAYS SHOWN.
                  </Note>
                </>
              )}
            </section>

            <section className="space-y-3 border border-ink bg-panel p-4">
              <h3 className="font-mono text-[10px] font-extrabold tracking-[0.12em] text-muted uppercase">
                Churn &amp; retention ({churnWindow}w)
              </h3>
              {!hasTwoSnapshots ? (
                <EmptyBox>Requires at least 2 snapshots.</EmptyBox>
              ) : !churn.base_date ? (
                <EmptyBox>
                  No observed snapshot at or before {churnWindow} weeks prior to {date}. Choose a
                  shorter window.
                </EmptyBox>
              ) : (
                <>
                  <DataTable
                    head={["Starting", "Ending", "Entries", "Exits", "Retained", "Churn", "Retention"]}
                  >
                    <tr>
                      <td className="px-3 py-[9px] text-right">{fmtInt(churn.starting_holders)}</td>
                      <td className="px-3 py-[9px] text-right">{fmtInt(churn.ending_holders)}</td>
                      <td className="px-3 py-[9px] text-right">+{fmtInt(churn.entries)}</td>
                      <td className="px-3 py-[9px] text-right">−{fmtInt(churn.exits)}</td>
                      <td className="px-3 py-[9px] text-right">{fmtInt(churn.retained)}</td>
                      <td className="px-3 py-[9px] text-right">
                        {churn.churn_rate === null ? "—" : fmtPct(churn.churn_rate * 100)}
                      </td>
                      <td className="px-3 py-[9px] text-right">
                        {churn.retention_rate === null ? "—" : fmtPct(churn.retention_rate * 100)}
                      </td>
                    </tr>
                  </DataTable>
                  <Note>
                    BASE {churn.base_date} VS CURRENT {date} · ENDPOINT COMPARISON: ENTRIES =
                    ACTIVE AT END NOT START · EXITS = ACTIVE AT START NOT END · CHURN RATE =
                    (ENTRIES + EXITS) ÷ STARTING · RETENTION = 1 − EXITS ÷ STARTING · ACTIVE =
                    qty_adj &gt; 0.
                  </Note>
                </>
              )}
            </section>
          </div>

          <section className="space-y-3 border border-ink bg-panel p-4">
            <h3 className="font-mono text-[10px] font-extrabold tracking-[0.12em] text-muted uppercase">
              Retention cohorts (4 / 12 / 26 / 52 weeks)
            </h3>
            {!hasTwoSnapshots ? (
              <EmptyBox>Requires at least 2 snapshots.</EmptyBox>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {retention.horizons.map((h) => (
                    <div key={h.horizon_weeks} className="border border-ink bg-white p-3">
                      <div className="font-mono text-[9px] font-bold tracking-[0.12em] text-muted uppercase">
                        {h.horizon_weeks}w retention
                      </div>
                      <div className="mt-2 text-[26px] leading-none font-bold tabular-nums">
                        {h.retention_rate === null ? "—" : fmtPct(h.retention_rate * 100)}
                      </div>
                      <div className="mt-2 font-mono text-[9px] text-muted">
                        {h.entries === null
                          ? "not yet observable"
                          : `${fmtInt(h.retained)} / ${fmtInt(h.entries)} retained`}
                        {h.observable_cohorts > 0
                          ? ` · ${h.observable_cohorts} cohort${h.observable_cohorts === 1 ? "" : "s"}`
                          : ""}
                        {h.check_date ? ` · latest check ${h.check_date}` : ""}
                      </div>
                    </div>
                  ))}
                </div>
                <DataTable
                  head={[
                    "Cohort date",
                    "Entries",
                    "New",
                    "Re-entered",
                    "4w",
                    "12w",
                    "26w",
                    "52w",
                  ]}
                >
                  {cohortRows.map((c) => (
                    <tr key={c.cohort_date}>
                      <td className="px-3 py-[9px] font-bold">{c.cohort_date}</td>
                      <td className="px-3 py-[9px] text-right">{fmtInt(c.entries)}</td>
                      <td className="px-3 py-[9px] text-right">{fmtInt(c.new_entries)}</td>
                      <td className="px-3 py-[9px] text-right">{fmtInt(c.reentered_entries)}</td>
                      {c.horizons.map((h) => (
                        <td key={h.horizon_weeks} className="px-3 py-[9px] text-right">
                          {h.retention_rate === null ? (
                            <span className="text-muted">—</span>
                          ) : (
                            fmtPct(h.retention_rate * 100)
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {cohortRows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-3 py-6 text-center text-muted">
                        No entry cohorts observed yet.
                      </td>
                    </tr>
                  )}
                </DataTable>
                <Note>
                  COHORT AT t = ACTIVE AT t NOT ACTIVE AT PREVIOUS OBSERVED SNAPSHOT (NEW +
                  RE-ENTERED) · RETAINED = STILL ACTIVE IN SAME CONTINUOUS RUN (run_start_date =
                  t) AT FIRST OBSERVED SNAPSHOT ON OR AFTER t + N WEEKS · NULL WHEN HORIZON NOT
                  YET OBSERVABLE · RECENT {cohortRows.length} COHORTS SHOWN.
                </Note>
              </>
            )}
          </section>

          <section className="space-y-3 border border-ink bg-panel p-4">
            <h3 className="font-mono text-[10px] font-extrabold tracking-[0.12em] text-muted uppercase">
              Ownership history
            </h3>
            {hasTwoSnapshots ? (
              <OwnershipHistoryChart
                rows={histAsc.map((h) => ({
                  benpos_date: h.benpos_date,
                  hhi: h.hhi,
                  top10_pct: h.top10_pct,
                }))}
              />
            ) : (
              <EmptyBox>Requires at least 2 snapshots for a history chart.</EmptyBox>
            )}
            <DataTable
              head={[
                "Snapshot",
                "Holders",
                "Qty (adj)",
                "HHI",
                "Gini",
                "Top-10",
                "Top-25",
                "Top-50",
                "Top-100",
                "LT 12w",
                "Prior entries",
                "Prior exits",
              ]}
            >
              {recentHistory.map((h) => (
                <tr key={h.benpos_date}>
                  <td className="px-3 py-[9px] font-bold">{h.benpos_date}</td>
                  <td className="px-3 py-[9px] text-right">{fmtInt(h.active_holder_count)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtCompact(h.total_qty_adj)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtHhi(h.hhi)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtGini(h.gini)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtPct(h.top10_pct)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtPct(h.top25_pct)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtPct(h.top50_pct)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtPct(h.top100_pct)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtPct(h.long_term_12_pct)}</td>
                  <td className="px-3 py-[9px] text-right">
                    {h.prior_entries === null ? "—" : fmtInt(h.prior_entries)}
                  </td>
                  <td className="px-3 py-[9px] text-right">
                    {h.prior_exits === null ? "—" : fmtInt(h.prior_exits)}
                  </td>
                </tr>
              ))}
            </DataTable>
            <Note>
              RECENT {recentHistory.length} OF {fmtInt(hist.length)} OBSERVED SNAPSHOTS · METRICS
              RECOMPUTED UNDER SELECTED FILTERS WHEN FILTERS ARE APPLIED · PRIOR ENTRIES/EXITS
              COMPARE ACTIVE HOLDER SETS WITH THE PRECEDING OBSERVED SNAPSHOT.
            </Note>
          </section>

          <section className="space-y-3 border border-ink bg-panel p-4">
            <h3 className="font-mono text-[10px] font-extrabold tracking-[0.12em] text-muted uppercase">
              Depository mix history
            </h3>
            <Note>
              CHANGE OVER {window}W
              {depoChange.base_date ? ` (BASE ${depoChange.base_date})` : ""}: CDSL QTY{" "}
              {fmtSignedPp(depoChange.cdsl_qty_pp)} · NSDL QTY {fmtSignedPp(depoChange.nsdl_qty_pp)} ·
              CDSL HOLDERS {fmtSignedPp(depoChange.cdsl_holder_pp)} · NSDL HOLDERS{" "}
              {fmtSignedPp(depoChange.nsdl_holder_pp)}
              {!depoChange.base_date ? " · REQUIRES A BASELINE SNAPSHOT AT OR BEFORE TARGET DATE" : ""}
            </Note>
            {depo.length >= 2 ? (
              <DepoMixHistoryChart rows={depo} />
            ) : (
              <EmptyBox>Requires at least 2 snapshots for a depository-mix chart.</EmptyBox>
            )}
            <DataTable
              head={[
                "Snapshot",
                "CDSL holders",
                "CDSL holder %",
                "NSDL holders",
                "NSDL holder %",
                "CDSL qty %",
                "NSDL qty %",
              ]}
            >
              {recentDepo.map((d) => (
                <tr key={d.benpos_date}>
                  <td className="px-3 py-[9px] font-bold">{d.benpos_date}</td>
                  <td className="px-3 py-[9px] text-right">{fmtInt(d.cdsl_holders)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtPct(d.cdsl_holder_pct)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtInt(d.nsdl_holders)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtPct(d.nsdl_holder_pct)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtPct(d.cdsl_qty_pct)}</td>
                  <td className="px-3 py-[9px] text-right">{fmtPct(d.nsdl_qty_pct)}</td>
                </tr>
              ))}
              {recentDepo.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-muted">
                    No depository history available.
                  </td>
                </tr>
              )}
            </DataTable>
            <Note>
              PER-DATE COMPANY_STATS WHEN UNFILTERED (RAW total_qty) · FILTERS RECOMPUTE FROM
              HOLDINGS · SHARES = DEPOSITORY ÷ (CDSL + NSDL) · RECENT {recentDepo.length} OF{" "}
              {fmtInt(depo.length)} SNAPSHOTS.
            </Note>
          </section>
        </>
      );
    } else if (result && !result.metrics) {
      body = (
        <EmptyBox>
          No active holders match the current filters for {company} on {date}.
        </EmptyBox>
      );
    }

    content = (
      <>
        {form}
        {body}
      </>
    );
  }

  return (
    <div className="space-y-4 pt-6">
      <SectionHeading
        number="06"
        kicker="OWNERSHIP"
        title="Measure concentration, stability and holder composition."
        right={
          <div className="flex items-center gap-2">
            <span className="border border-ink bg-lime px-[9px] py-[7px] font-mono text-[10px] font-bold">
              {fmtInt(dates.length)} SNAPSHOT{dates.length === 1 ? "" : "S"}
            </span>
            <OwnershipDateSelect
              dates={dates}
              value={date}
              query={currentQuery.toString()}
            />
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <Link href={tabHref("universe")} className={tabClass(tab === "universe")}>
          Universe
        </Link>
        <Link href={tabHref("company")} className={tabClass(tab === "company")}>
          Company
        </Link>
        <span className="ml-2 font-mono text-[10px] text-muted">
          SNAPSHOT {date} · ACTIVE HOLDERS ONLY (qty_adj &gt; 0) · OBSERVED SNAPSHOTS ONLY
        </span>
      </div>
      {content}
    </div>
  );
}
