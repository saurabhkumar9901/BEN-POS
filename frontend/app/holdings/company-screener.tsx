import Link from "next/link";
import type { ReactNode } from "react";
import { fmtAsOf, fmtCompact, fmtInt, fmtPct } from "@/lib/format";
import {
  SCREENER_PERIODS,
  SCREENER_PRESETS,
  SCREENER_SORTS,
  SCREENER_TOP_N,
  companyScreener,
  resolveScreenerPeriod,
  screenerDates,
  type CompanyScreenerSort,
  type ScreenerFilters,
  type ScreenerPeriodId,
} from "@/lib/screener";
import { DataTable, PageLink, SectionHeading } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";

type SP = { [k: string]: string | string[] | undefined };

function pickString(sp: SP, key: string): string {
  const raw = sp[key];
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v === undefined ? "" : String(v);
}

function pickNum(sp: SP, key: string, fallback?: number): number | undefined {
  const raw = sp[key];
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (v === undefined) return fallback;
  if (String(v).trim() === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1">
      <span className="font-mono text-[8px] font-bold tracking-[0.12em] text-panel uppercase">
        {label}
      </span>
      {children}
    </label>
  );
}

function Delta({ value, suffix = "%" }: { value: number | null; suffix?: string }) {
  if (value === null || !Number.isFinite(value)) return <span className="text-muted">—</span>;
  const tone =
    value > 0 ? "text-[#2c6e49]" : value < 0 ? "text-[#a12917]" : "text-muted";
  return (
    <span className={tone}>
      {value > 0 ? "+" : ""}
      {value.toFixed(1)}
      {suffix}
    </span>
  );
}

export async function CompanyScreener({ sp }: { sp: SP }) {
  const dates = await screenerDates();
  if (!dates.length) {
    return (
      <div className="space-y-4">
        <SectionHeading
          number="03"
          kicker="COMPANY SCREENER"
          title="Screen companies by ownership behaviour."
        />
        <div className="border border-ink bg-panel px-4 py-8 text-center text-muted">
          The company screener needs at least one holdings snapshot. Upload a BENPOS drop to begin.
        </div>
      </div>
    );
  }

  const presetId = pickString(sp, "preset").trim();
  const preset = SCREENER_PRESETS.find((p) => p.id === presetId);
  const pf = preset?.filters;

  const periodRaw = pickString(sp, "period").trim();
  const period: ScreenerPeriodId = (SCREENER_PERIODS as readonly string[]).includes(periodRaw)
    ? (periodRaw as ScreenerPeriodId)
    : "latest";
  const resolved = resolveScreenerPeriod(
    dates,
    period,
    pickString(sp, "from").trim(),
    pickString(sp, "to").trim()
  )!;
  const comparison = resolved.comparison;

  const temporalSorts = [
    "holderChg",
    "entries",
    "exits",
    "accumulators",
    "reducers",
    "activity",
    "exitRate",
    "exitMultiple",
    "declineStreak",
    "retention",
    "churn",
    "largeHolder",
    "accumStreak",
  ];
  const SORT_LABELS: Record<CompanyScreenerSort, string> = {
    holderChg: "Holder Δ",
    holders: "Holders",
    qty: "Qty",
    entries: "Entries",
    exits: "Exits",
    accumulators: "Accum.",
    reducers: "Reducers",
    activity: "Activity",
    exitRate: "Exit rate",
    exitMultiple: "Exit ×base",
    declineStreak: "Streak",
    retention: "Retention",
    churn: "Churn",
    largeHolder: "Large-holder",
    top10: "Top 10",
    hhi: "HHI",
    accumStreak: "Accum streak",
    name: "Name",
  };
  const rawSort = pickString(sp, "sort").trim();
  let sort: CompanyScreenerSort = (SCREENER_SORTS as readonly string[]).includes(rawSort)
    ? (rawSort as CompanyScreenerSort)
    : (preset?.sort ?? "holderChg");
  if (!comparison && temporalSorts.includes(sort)) sort = "holders";
  const rawDir = pickString(sp, "dir").trim().toLowerCase();
  const dir: "asc" | "desc" =
    rawDir === "asc" || rawDir === "desc" ? rawDir : (preset?.dir ?? "desc");

  const topNRaw = pickNum(sp, "topN", 10) ?? 10;
  const topN = (SCREENER_TOP_N as readonly number[]).includes(topNRaw) ? topNRaw : 10;
  const materialPct = Math.min(1000, Math.max(0.01, pickNum(sp, "materialPct", 5) ?? 5));

  const filters: ScreenerFilters = {
    q: pickString(sp, "q").trim(),
    minHolders: pickNum(sp, "minHolders", pf?.minHolders),
    maxHolders: pickNum(sp, "maxHolders", pf?.maxHolders),
    minQty: pickNum(sp, "minQty", pf?.minQty),
    maxQty: pickNum(sp, "maxQty", pf?.maxQty),
    minHolderChgPct: pickNum(sp, "minHolderChgPct", pf?.minHolderChgPct),
    maxHolderChgPct: pickNum(sp, "maxHolderChgPct", pf?.maxHolderChgPct),
    minAccumulators: pickNum(sp, "minAccumulators", pf?.minAccumulators),
    minAccumulatorPct: pickNum(sp, "minAccumulatorPct", pf?.minAccumulatorPct),
    minReducers: pickNum(sp, "minReducers", pf?.minReducers),
    minLargeHolderChanges: pickNum(sp, "minLargeHolderChanges", pf?.minLargeHolderChanges),
    minLargeHolderReductions: pickNum(sp, "minLargeHolderReductions", pf?.minLargeHolderReductions),
    minLargeHolderExits: pickNum(sp, "minLargeHolderExits", pf?.minLargeHolderExits),
    minExitRate: pickNum(sp, "minExitRate", pf?.minExitRate),
    minExitMultiple: pickNum(sp, "minExitMultiple", pf?.minExitMultiple),
    minDeclineStreak: pickNum(sp, "minDeclineStreak", pf?.minDeclineStreak),
    minRetentionRate: pickNum(sp, "minRetentionRate", pf?.minRetentionRate),
    maxChurnRate: pickNum(sp, "maxChurnRate", pf?.maxChurnRate),
    maxAbsHolderChgPct: pickNum(sp, "maxAbsHolderChgPct", pf?.maxAbsHolderChgPct),
    maxAbsTop10ChgPp: pickNum(sp, "maxAbsTop10ChgPp", pf?.maxAbsTop10ChgPp),
    minActivity: pickNum(sp, "minActivity", pf?.minActivity),
  };

  const page = Math.max(1, Math.floor(pickNum(sp, "page", 1) ?? 1));
  const result = await companyScreener({
    from: resolved.from,
    to: resolved.to,
    filters,
    topN,
    materialPct,
    sort,
    dir,
    page,
    pageSize: 50,
  });
  const pages = Math.max(1, Math.ceil(Number(result.total) / 50));

  const base = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (Array.isArray(v)) {
      for (const item of v) if (item !== undefined) base.append(k, item);
    } else if (v !== undefined) {
      base.set(k, v);
    }
  }
  base.set("tab", "companies");

  const pageHref = (p: number) => {
    const pp = new URLSearchParams(base);
    pp.set("page", String(p));
    return `/holdings?${pp.toString()}`;
  };

  const sortHref = (k: CompanyScreenerSort) => {
    const p = new URLSearchParams(base);
    p.set("sort", k);
    p.set("dir", sort === k && dir === "desc" ? "asc" : "desc");
    p.delete("page");
    return `/holdings?${p.toString()}`;
  };

  const presetHref = (id: string) => {
    const p = new URLSearchParams();
    p.set("tab", "companies");
    p.set("preset", id);
    p.set("period", period);
    if (period === "custom") {
      p.set("from", resolved.from);
      p.set("to", resolved.to);
    }
    return `/holdings?${p.toString()}`;
  };

  const temporalClass = comparison ? "" : "opacity-50";

  return (
    <div className="space-y-4">
      <SectionHeading
        number="03"
        kicker="COMPANY SCREENER"
        title="Screen companies by ownership behaviour."
        right={
          <span className="border border-ink bg-lime px-[9px] py-[7px] font-mono text-[10px] font-bold">
            {fmtInt(Number(result.total))} MATCHES
          </span>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[10px] text-muted">PRESETS:</span>
        {SCREENER_PRESETS.map((p) =>
          comparison ? (
            <Link
              key={p.id}
              href={presetHref(p.id)}
              title={p.hint}
              className={`inline-flex h-8 items-center border border-ink px-3 font-mono text-[10px] font-bold uppercase ${
                preset?.id === p.id
                  ? "bg-ink text-lime"
                  : "bg-panel hover:bg-lime hover:text-ink"
              }`}
            >
              {p.label}
            </Link>
          ) : (
            <span
              key={p.id}
              title="Needs at least two snapshots"
              className="inline-flex h-8 cursor-not-allowed items-center border border-ink bg-panel px-3 font-mono text-[10px] font-bold text-muted uppercase opacity-50"
            >
              {p.label}
            </span>
          )
        )}
        <Link
          href="/holdings?tab=companies"
          className="inline-flex h-8 items-center border border-ink bg-panel px-3 font-mono text-[10px] font-bold uppercase hover:bg-orange"
        >
          Clear
        </Link>
      </div>

      <form action="/holdings" method="get" className="space-y-3 border border-ink bg-ink p-[10px]">
        <input type="hidden" name="tab" value="companies" />
        {preset && <input type="hidden" name="preset" value={preset.id} />}
        <input type="hidden" name="sort" value={sort} />
        <input type="hidden" name="dir" value={dir} />

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Field label="Search">
            <Input name="q" defaultValue={filters.q} placeholder="Company or ISIN" />
          </Field>
          <Field label="Period">
            <Select name="period" defaultValue={period}>
              <option value="latest">Latest pair</option>
              <option value="1w">1 week</option>
              <option value="4w">4 weeks</option>
              <option value="12w">12 weeks</option>
              <option value="26w">26 weeks</option>
              <option value="52w">52 weeks</option>
              <option value="custom">Custom</option>
            </Select>
          </Field>
          <Field label="From (custom)">
            <Input type="date" name="from" defaultValue={resolved.from} min={dates[dates.length - 1]} max={resolved.to} />
          </Field>
          <Field label="To (custom)">
            <Input type="date" name="to" defaultValue={resolved.to} min={dates[dates.length - 1]} max={dates[0]} />
          </Field>
          <Field label="Large holder = top N">
            <Select name="topN" defaultValue={String(topN)}>
              {SCREENER_TOP_N.map((n) => (
                <option key={n} value={n}>
                  Top {n}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Material change %">
            <Input name="materialPct" defaultValue={materialPct} inputMode="decimal" />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Field label="Min holders">
            <Input name="minHolders" defaultValue={filters.minHolders ?? ""} inputMode="numeric" />
          </Field>
          <Field label="Max holders">
            <Input name="maxHolders" defaultValue={filters.maxHolders ?? ""} inputMode="numeric" />
          </Field>
          <Field label="Min qty">
            <Input name="minQty" defaultValue={filters.minQty ?? ""} inputMode="numeric" />
          </Field>
          <Field label="Max qty">
            <Input name="maxQty" defaultValue={filters.maxQty ?? ""} inputMode="numeric" />
          </Field>
          <Field label="Min holder change %">
            <Input
              name="minHolderChgPct"
              defaultValue={filters.minHolderChgPct ?? ""}
              inputMode="decimal"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Max holder change %">
            <Input
              name="maxHolderChgPct"
              defaultValue={filters.maxHolderChgPct ?? ""}
              inputMode="decimal"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Min accumulators">
            <Input
              name="minAccumulators"
              defaultValue={filters.minAccumulators ?? ""}
              inputMode="numeric"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Min accumulator %">
            <Input
              name="minAccumulatorPct"
              defaultValue={filters.minAccumulatorPct ?? ""}
              inputMode="decimal"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Min reducers">
            <Input
              name="minReducers"
              defaultValue={filters.minReducers ?? ""}
              inputMode="numeric"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Min large-holder changes">
            <Input
              name="minLargeHolderChanges"
              defaultValue={filters.minLargeHolderChanges ?? ""}
              inputMode="numeric"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Min large-holder reductions">
            <Input
              name="minLargeHolderReductions"
              defaultValue={filters.minLargeHolderReductions ?? ""}
              inputMode="numeric"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Min large-holder exits">
            <Input
              name="minLargeHolderExits"
              defaultValue={filters.minLargeHolderExits ?? ""}
              inputMode="numeric"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Min exit rate %">
            <Input
              name="minExitRate"
              defaultValue={filters.minExitRate ?? ""}
              inputMode="decimal"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Min exit × history">
            <Input
              name="minExitMultiple"
              defaultValue={filters.minExitMultiple ?? ""}
              inputMode="decimal"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Min decline streak">
            <Input
              name="minDeclineStreak"
              defaultValue={filters.minDeclineStreak ?? ""}
              inputMode="numeric"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Min retention %">
            <Input
              name="minRetentionRate"
              defaultValue={filters.minRetentionRate ?? ""}
              inputMode="decimal"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Max churn %">
            <Input
              name="maxChurnRate"
              defaultValue={filters.maxChurnRate ?? ""}
              inputMode="decimal"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Max |holder change| %">
            <Input
              name="maxAbsHolderChgPct"
              defaultValue={filters.maxAbsHolderChgPct ?? ""}
              inputMode="decimal"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Max |top-10 change| pp">
            <Input
              name="maxAbsTop10ChgPp"
              defaultValue={filters.maxAbsTop10ChgPp ?? ""}
              inputMode="decimal"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Min activity">
            <Input
              name="minActivity"
              defaultValue={filters.minActivity ?? ""}
              inputMode="numeric"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Top-10 change ≤ pp">
            <Input
              name="maxTop10ChgPp"
              defaultValue={filters.maxTop10ChgPp ?? ""}
              inputMode="decimal"
              disabled={!comparison}
              className={temporalClass}
            />
          </Field>
          <Field label="Min CDSL %">
            <Input
              name="minCdslPct"
              defaultValue={filters.minCdslPct ?? ""}
              inputMode="decimal"
            />
          </Field>
          <Field label="Max CDSL %">
            <Input
              name="maxCdslPct"
              defaultValue={filters.maxCdslPct ?? ""}
              inputMode="decimal"
            />
          </Field>
          <Field label="Min NSDL %">
            <Input
              name="minNsdlPct"
              defaultValue={filters.minNsdlPct ?? ""}
              inputMode="decimal"
            />
          </Field>
          <Field label="Max NSDL %">
            <Input
              name="maxNsdlPct"
              defaultValue={filters.maxNsdlPct ?? ""}
              inputMode="decimal"
            />
          </Field>
          <Field label="Min top state %">
            <Input
              name="minTopStatePct"
              defaultValue={filters.minTopStatePct ?? ""}
              inputMode="decimal"
            />
          </Field>
          <Field label="Max top state %">
            <Input
              name="maxTopStatePct"
              defaultValue={filters.maxTopStatePct ?? ""}
              inputMode="decimal"
            />
          </Field>
          <Field label="Anomaly detected">
            <input
              name="minAnomaly"
              type="checkbox"
              defaultChecked={filters.minAnomaly === true}
              className="mt-1 h-4 w-4"
            />
          </Field>
          <Field label="Min growth streak">
            <Input
              name="minAccumStreak"
              defaultValue={filters.minAccumStreak ?? ""}
              inputMode="numeric"
            />
          </Field>
          <Field label="Reference company ISIN">
            <Input
              name="referenceIsin"
              defaultValue={filters.referenceIsin ?? ""}
              placeholder="INE..."
            />
          </Field>
          <Field label="Min shared holders with ref">
            <Input
              name="minSharedHoldersWith"
              defaultValue={filters.minSharedHoldersWith ?? ""}
              inputMode="numeric"
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="danger">
            Apply
          </Button>
          <span className="font-mono text-[9px] text-panel">
            FILTERS ARE ANDED · BLANK MEANS NO LIMIT
          </span>
        </div>
      </form>

      {comparison ? (
        <div className="border border-ink bg-panel px-[13px] py-[10px] font-mono text-[9px] text-muted">
          PERIOD {fmtAsOf(resolved.from)} → {fmtAsOf(resolved.to)} ({resolved.label}) · COMPARES
          OBSERVED SNAPSHOTS AT BOTH DATES · LARGE HOLDER = TOP {topN} AT THE FROM DATE · MATERIAL
          CHANGE ≥ {materialPct}% · EXIT × HISTORY USES THE MEDIAN EXIT RATE OF EARLIER OBSERVED
          PAIRS
        </div>
      ) : (
        <div className="border-2 border-ink bg-orange px-[13px] py-[10px] font-mono text-[10px] font-bold">
          ONLY ONE SNAPSHOT IS AVAILABLE ({fmtAsOf(resolved.to)}). GROWTH, DECLINE, ACCUMULATION,
          LARGE-HOLDER, EXIT-HEAVY, STABILITY AND ACTIVITY FILTERS NEED AT LEAST TWO SNAPSHOTS, SO
          THEY ARE DISABLED. SHOWING CURRENT-SNAPSHOT METRICS ONLY.
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-muted">
        <span>SORT:</span>
        {SCREENER_SORTS.filter((s) => comparison || !temporalSorts.includes(s)).map(
          (s) => (
            <span key={s}>
              <Link
                href={sortHref(s)}
                className={`hover:text-ink hover:underline ${sort === s ? "font-bold text-ink" : ""}`}
              >
                {SORT_LABELS[s]}
                {sort === s ? (dir === "desc" ? " ↓" : " ↑") : ""}
              </Link>
            </span>
          )
        )}
      </div>

      {comparison ? (
        <DataTable
          head={[
            "Company",
            "Holders",
            "Δ holders",
            "Entries",
            "Exits",
            "Retention",
            "Accum.",
            "Reducers",
            "Large-holder",
            "Exit rate",
            "Exit ×base",
            "Streak",
            "Activity",
            "Top-10 Δ",
            "HHI",
          ]}
        >
          {result.rows.map((r) => (
            <tr key={r.isin} className="transition-colors hover:bg-[#eeeadf]">
              <td className="px-3 py-[11px]">
                <PageLink href={`/companies/${r.isin}`}>{r.company_name ?? r.isin}</PageLink>
                <span className="ml-2 font-mono text-[9px] text-muted">{r.isin}</span>
              </td>
              <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                {fmtInt(r.holders_from)} → {fmtInt(r.holders_to)}
              </td>
              <td className="px-3 py-[11px] text-right">
                <Delta value={r.holder_chg_pct} />
              </td>
              <td className="px-3 py-[11px] text-right">{fmtInt(r.entries)}</td>
              <td className="px-3 py-[11px] text-right">{fmtInt(r.exits)}</td>
              <td className="px-3 py-[11px] text-right">{fmtPct(r.retention_rate)}</td>
              <td className="px-3 py-[11px] text-right">{fmtInt(r.accumulators)}</td>
              <td className="px-3 py-[11px] text-right">{fmtInt(r.reducers)}</td>
              <td
                className="px-3 py-[11px] text-right"
                title={`increases ${fmtInt(r.large_holder_increases)} · reductions ${fmtInt(
                  r.large_holder_reductions
                )} · exits ${fmtInt(r.large_holder_exits)}`}
              >
                {fmtInt(r.large_holder_changes)}
              </td>
              <td className="px-3 py-[11px] text-right">{fmtPct(r.exit_rate)}</td>
              <td className="px-3 py-[11px] text-right">
                {r.exit_multiple === null ? (
                  <span className="text-muted">—</span>
                ) : (
                  `${r.exit_multiple.toFixed(1)}×`
                )}
              </td>
              <td className="px-3 py-[11px] text-right">{fmtInt(r.decline_streak)}</td>
              <td className="px-3 py-[11px] text-right font-extrabold">{fmtInt(r.activity)}</td>
              <td className="px-3 py-[11px] text-right">
                <Delta value={r.top10_chg_pp} suffix="pp" />
              </td>
              <td className="px-3 py-[11px] text-right font-mono text-[11px]">{fmtInt(r.hhi)}</td>
            </tr>
          ))}
          {result.rows.length === 0 && (
            <tr>
              <td colSpan={15} className="px-3 py-6 text-center text-muted">
                No companies match these filters.
              </td>
            </tr>
          )}
        </DataTable>
      ) : (
        <DataTable
          head={["Company", "Holders", "Total qty", "Top 10", "Top 25", "Top 50", "HHI", "Gini"]}
        >
          {result.rows.map((r) => (
            <tr key={r.isin} className="transition-colors hover:bg-[#eeeadf]">
              <td className="px-3 py-[11px]">
                <PageLink href={`/companies/${r.isin}`}>{r.company_name ?? r.isin}</PageLink>
                <span className="ml-2 font-mono text-[9px] text-muted">{r.isin}</span>
              </td>
              <td className="px-3 py-[11px] text-right font-extrabold">{fmtInt(r.holders_to)}</td>
              <td className="px-3 py-[11px] text-right">{fmtCompact(r.qty_to)}</td>
              <td className="px-3 py-[11px] text-right">{fmtPct(r.top10_pct)}</td>
              <td className="px-3 py-[11px] text-right">{fmtPct(r.top25_pct)}</td>
              <td className="px-3 py-[11px] text-right">{fmtPct(r.top50_pct)}</td>
              <td className="px-3 py-[11px] text-right font-mono text-[11px]">{fmtInt(r.hhi)}</td>
              <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                {r.gini === null ? "—" : r.gini.toFixed(3)}
              </td>
            </tr>
          ))}
          {result.rows.length === 0 && (
            <tr>
              <td colSpan={8} className="px-3 py-6 text-center text-muted">
                No companies match these filters.
              </td>
            </tr>
          )}
        </DataTable>
      )}

      <div className="flex items-center justify-between font-mono text-[11px] text-muted">
        <span>
          PAGE {result.page} OF {pages}
        </span>
        <span className="space-x-2">
          {result.page > 1 && (
            <Link
              href={pageHref(result.page - 1)}
              className="inline-block border border-ink bg-panel px-2 py-1 hover:bg-lime hover:text-ink"
            >
              ← PREV
            </Link>
          )}
          {result.page < pages && (
            <Link
              href={pageHref(result.page + 1)}
              className="inline-block border border-ink bg-panel px-2 py-1 hover:bg-lime hover:text-ink"
            >
              NEXT →
            </Link>
          )}
        </span>
      </div>
    </div>
  );
}
