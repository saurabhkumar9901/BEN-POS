import { esc, query } from "./db";

/* -------------------------------------------------------------------------- */
/* Ownership: concentration, stability, retention, churn, composition          */
/* -------------------------------------------------------------------------- */

export const OWNERSHIP_CONFIDENCE = ["high", "medium", "low"] as const;
export const OWNERSHIP_KEY_TYPES = ["pan", "acct", "name"] as const;
export const OWNERSHIP_WINDOWS = [1, 4, 12, 26, 52] as const;
export const OWNERSHIP_RETENTION_HORIZONS = [4, 12, 26, 52] as const;

export const OWNERSHIP_TABS = ["universe", "company"] as const;
export type OwnershipTab = (typeof OWNERSHIP_TABS)[number];

export const OWNERSHIP_VIEWS = ["universe", "company", "company-search"] as const;
export type OwnershipView = (typeof OWNERSHIP_VIEWS)[number];

export const OWNERSHIP_TRENDS = ["broadening", "consolidation", "neutral"] as const;
export type OwnershipTrendLabel = (typeof OWNERSHIP_TRENDS)[number];

export const OWNERSHIP_UNIVERSE_SORTS = [
  "hhi",
  "gini",
  "holders",
  "qty",
  "top10",
  "top25",
  "top50",
  "top100",
  "longTerm",
  "churn",
  "holderChg",
  "top10Chg",
  "top25Chg",
  "top50Chg",
  "top100Chg",
  "name",
  "isin",
] as const;
export type OwnershipUniverseSort = (typeof OWNERSHIP_UNIVERSE_SORTS)[number];

export class OwnershipQueryError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "OwnershipQueryError";
  }
}

export type OwnershipFilters = {
  confidence?: string[];
  keyType?: string[];
};

type CleanFilters = { confidence: string[]; keyType: string[] };

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

function cleanIsin(value: string): string {
  const v = value.trim().toUpperCase();
  if (!/^INE[A-Z0-9]{9}$/.test(v)) throw new OwnershipQueryError("invalid ISIN");
  return v;
}

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function asNumber(value: unknown): number {
  if (value === null || value === undefined || value === "") return 0;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function asNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function pct(
  numerator: number | null | undefined,
  denominator: number | null | undefined
): number | null {
  const d = Number(denominator ?? 0);
  if (!Number.isFinite(d) || d <= 0) return null;
  const n = Number(numerator ?? 0);
  if (!Number.isFinite(n)) return null;
  return (n * 100) / d;
}

function normalizeFilters(filters: OwnershipFilters): CleanFilters {
  const confidence = Array.from(
    new Set((filters.confidence ?? []).map((v) => v.trim().toLowerCase()).filter(Boolean))
  );
  const keyType = Array.from(
    new Set((filters.keyType ?? []).map((v) => v.trim().toLowerCase()).filter(Boolean))
  );
  for (const c of confidence) {
    if (!(OWNERSHIP_CONFIDENCE as readonly string[]).includes(c)) {
      throw new OwnershipQueryError(`invalid confidence: ${c}`);
    }
  }
  for (const k of keyType) {
    if (!(OWNERSHIP_KEY_TYPES as readonly string[]).includes(k)) {
      throw new OwnershipQueryError(`invalid key type: ${k}`);
    }
  }
  return { confidence, keyType };
}

function filterSql(filters: CleanFilters, alias = ""): string {
  const p = alias ? `${alias}.` : "";
  const parts: string[] = [];
  if (filters.confidence.length) {
    parts.push(
      `${p}identity_confidence IN (${filters.confidence.map((v) => `'${esc(v)}'`).join(", ")})`
    );
  }
  if (filters.keyType.length) {
    parts.push(
      `${p}key_type IN (${filters.keyType.map((v) => `'${esc(v)}'`).join(", ")})`
    );
  }
  return parts.length ? ` AND ${parts.join(" AND ")}` : "";
}

function hasFilters(filters: CleanFilters): boolean {
  return filters.confidence.length > 0 || filters.keyType.length > 0;
}

function cleanWindow(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (
    !Number.isInteger(n) ||
    !(OWNERSHIP_WINDOWS as readonly number[]).includes(n)
  ) {
    throw new OwnershipQueryError(
      `${name} must be one of: ${OWNERSHIP_WINDOWS.join(", ")}`
    );
  }
  return n;
}

function pageParams(page?: number, pageSize?: number) {
  const p = Math.max(1, Math.floor(Number(page) || 1));
  const ps = Math.min(100, Math.max(1, Math.floor(Number(pageSize) || 50)));
  return { page: p, pageSize: ps, offset: (p - 1) * ps };
}

const UNIVERSE_SORTS: Record<OwnershipUniverseSort, string> = {
  hhi: "hhi",
  gini: "gini",
  holders: "active_holder_count",
  qty: "total_qty_adj",
  top10: "top10_pct",
  top25: "top25_pct",
  top50: "top50_pct",
  top100: "top100_pct",
  longTerm: "long_term_12_pct",
  churn: "churn_rate",
  holderChg: "holder_chg_pct",
  top10Chg: "top10_chg_pp",
  top25Chg: "top25_chg_pp",
  top50Chg: "top50_chg_pp",
  top100Chg: "top100_chg_pp",
  name: "company_name",
  isin: "isin",
};

export async function ownershipDates(): Promise<string[]> {
  const rows = await query<{ benpos_date: string }>(
    "SELECT DISTINCT benpos_date FROM company_ownership ORDER BY benpos_date DESC",
    600_000
  );
  return rows.map((r) => String(r.benpos_date));
}

async function resolveOwnershipDate(date?: string): Promise<string> {
  const dates = await ownershipDates();
  if (!dates.length) throw new OwnershipQueryError("no snapshot history");
  if (!date) return dates[0];
  const d = date.trim();
  if (!isIsoDate(d)) throw new OwnershipQueryError("invalid date");
  if (!dates.includes(d)) throw new OwnershipQueryError("date is not in snapshot history");
  return d;
}

export type OwnershipCompanyRef = {
  isin: string;
  company_name: string | null;
  active_holder_count: number;
};

export type RawOwnershipMetrics = {
  company_name: string | null;
  active_holder_count: number;
  total_qty_adj: number;
  top10_qty: number;
  top10_pct: number;
  top25_qty: number;
  top25_pct: number;
  top50_qty: number;
  top50_pct: number;
  top100_qty: number;
  top100_pct: number;
  hhi: number;
  gini: number;
  p10_qty: number;
  p25_qty: number;
  p50_qty: number;
  p75_qty: number;
  p90_qty: number;
  p95_qty: number;
  p99_qty: number;
  lt4_holders: number;
  lt4_qty: number;
  lt12_holders: number;
  lt12_qty: number;
  lt26_holders: number;
  lt26_qty: number;
  lt52_holders: number;
  lt52_qty: number;
};

export type OwnershipMetrics = RawOwnershipMetrics & {
  long_term_4_pct: number | null;
  long_term_4_qty_pct: number | null;
  long_term_12_pct: number | null;
  long_term_12_qty_pct: number | null;
  long_term_26_pct: number | null;
  long_term_26_qty_pct: number | null;
  long_term_52_pct: number | null;
  long_term_52_qty_pct: number | null;
};

function zeroRawMetrics(companyName: string | null = null): RawOwnershipMetrics {
  return {
    company_name: companyName,
    active_holder_count: 0,
    total_qty_adj: 0,
    top10_qty: 0,
    top10_pct: 0,
    top25_qty: 0,
    top25_pct: 0,
    top50_qty: 0,
    top50_pct: 0,
    top100_qty: 0,
    top100_pct: 0,
    hhi: 0,
    gini: 0,
    p10_qty: 0,
    p25_qty: 0,
    p50_qty: 0,
    p75_qty: 0,
    p90_qty: 0,
    p95_qty: 0,
    p99_qty: 0,
    lt4_holders: 0,
    lt4_qty: 0,
    lt12_holders: 0,
    lt12_qty: 0,
    lt26_holders: 0,
    lt26_qty: 0,
    lt52_holders: 0,
    lt52_qty: 0,
  };
}

function metricsFromRow(row: Record<string, unknown>): RawOwnershipMetrics {
  return {
    company_name:
      row.company_name === null || row.company_name === undefined
        ? null
        : String(row.company_name),
    active_holder_count: asNumber(row.active_holder_count),
    total_qty_adj: asNumber(row.total_qty_adj),
    top10_qty: asNumber(row.top10_qty),
    top10_pct: asNumber(row.top10_pct),
    top25_qty: asNumber(row.top25_qty),
    top25_pct: asNumber(row.top25_pct),
    top50_qty: asNumber(row.top50_qty),
    top50_pct: asNumber(row.top50_pct),
    top100_qty: asNumber(row.top100_qty),
    top100_pct: asNumber(row.top100_pct),
    hhi: asNumber(row.hhi),
    gini: asNumber(row.gini),
    p10_qty: asNumber(row.p10_qty),
    p25_qty: asNumber(row.p25_qty),
    p50_qty: asNumber(row.p50_qty),
    p75_qty: asNumber(row.p75_qty),
    p90_qty: asNumber(row.p90_qty),
    p95_qty: asNumber(row.p95_qty),
    p99_qty: asNumber(row.p99_qty),
    lt4_holders: asNumber(row.lt4_holders),
    lt4_qty: asNumber(row.lt4_qty),
    lt12_holders: asNumber(row.lt12_holders),
    lt12_qty: asNumber(row.lt12_qty),
    lt26_holders: asNumber(row.lt26_holders),
    lt26_qty: asNumber(row.lt26_qty),
    lt52_holders: asNumber(row.lt52_holders),
    lt52_qty: asNumber(row.lt52_qty),
  };
}

function enrichMetrics(raw: RawOwnershipMetrics): OwnershipMetrics {
  return {
    ...raw,
    long_term_4_pct: pct(raw.lt4_holders, raw.active_holder_count),
    long_term_4_qty_pct: pct(raw.lt4_qty, raw.total_qty_adj),
    long_term_12_pct: pct(raw.lt12_holders, raw.active_holder_count),
    long_term_12_qty_pct: pct(raw.lt12_qty, raw.total_qty_adj),
    long_term_26_pct: pct(raw.lt26_holders, raw.active_holder_count),
    long_term_26_qty_pct: pct(raw.lt26_qty, raw.total_qty_adj),
    long_term_52_pct: pct(raw.lt52_holders, raw.active_holder_count),
    long_term_52_qty_pct: pct(raw.lt52_qty, raw.total_qty_adj),
  };
}

/* -------------------------------------------------------------------------- */
/* SQL building blocks                                                        */
/* -------------------------------------------------------------------------- */

function rankedCte(name: string, sourceSql: string, partitionCols: string): string {
  return `${name} AS (
    SELECT *,
      ROW_NUMBER() OVER (PARTITION BY ${partitionCols} ORDER BY qty_adj DESC, investor_key) AS rn_desc,
      ROW_NUMBER() OVER (PARTITION BY ${partitionCols} ORDER BY qty_adj ASC, investor_key) AS rn_asc,
      COUNT(*) OVER (PARTITION BY ${partitionCols}) AS n,
      SUM(qty_adj) OVER (PARTITION BY ${partitionCols}) AS total_qty
    FROM (${sourceSql}) src
  )`;
}

function metricsAggSql(groupCols: string, fromName: string): string {
  return `SELECT ${groupCols},
    MAX(company_name) AS company_name,
    CAST(COUNT(*) AS BIGINT) AS active_holder_count,
    CAST(MAX(total_qty) AS DOUBLE) AS total_qty_adj,
    CAST(SUM(CASE WHEN rn_desc <= 10 THEN qty_adj ELSE 0 END) AS DOUBLE) AS top10_qty,
    CAST(SUM(CASE WHEN rn_desc <= 10 THEN qty_adj ELSE 0 END) * 100.0
         / NULLIF(MAX(total_qty), 0) AS DOUBLE) AS top10_pct,
    CAST(SUM(CASE WHEN rn_desc <= 25 THEN qty_adj ELSE 0 END) AS DOUBLE) AS top25_qty,
    CAST(SUM(CASE WHEN rn_desc <= 25 THEN qty_adj ELSE 0 END) * 100.0
         / NULLIF(MAX(total_qty), 0) AS DOUBLE) AS top25_pct,
    CAST(SUM(CASE WHEN rn_desc <= 50 THEN qty_adj ELSE 0 END) AS DOUBLE) AS top50_qty,
    CAST(SUM(CASE WHEN rn_desc <= 50 THEN qty_adj ELSE 0 END) * 100.0
         / NULLIF(MAX(total_qty), 0) AS DOUBLE) AS top50_pct,
    CAST(SUM(CASE WHEN rn_desc <= 100 THEN qty_adj ELSE 0 END) AS DOUBLE) AS top100_qty,
    CAST(SUM(CASE WHEN rn_desc <= 100 THEN qty_adj ELSE 0 END) * 100.0
         / NULLIF(MAX(total_qty), 0) AS DOUBLE) AS top100_pct,
    CAST(SUM(qty_adj * qty_adj) * 10000.0
         / NULLIF(MAX(total_qty) * MAX(total_qty), 0) AS DOUBLE) AS hhi,
    CAST(CASE
      WHEN MAX(n) <= 1 OR MAX(total_qty) <= 0 THEN 0
      ELSE (2.0 * SUM(rn_asc * qty_adj) / (MAX(n) * MAX(total_qty)))
           - (MAX(n) + 1.0) / MAX(n)
    END AS DOUBLE) AS gini,
    CAST(quantile_cont(qty_adj, 0.10) AS DOUBLE) AS p10_qty,
    CAST(quantile_cont(qty_adj, 0.25) AS DOUBLE) AS p25_qty,
    CAST(quantile_cont(qty_adj, 0.50) AS DOUBLE) AS p50_qty,
    CAST(quantile_cont(qty_adj, 0.75) AS DOUBLE) AS p75_qty,
    CAST(quantile_cont(qty_adj, 0.90) AS DOUBLE) AS p90_qty,
    CAST(quantile_cont(qty_adj, 0.95) AS DOUBLE) AS p95_qty,
    CAST(quantile_cont(qty_adj, 0.99) AS DOUBLE) AS p99_qty,
    CAST(SUM(CASE WHEN duration_snapshots >= 4 THEN 1 ELSE 0 END) AS BIGINT) AS lt4_holders,
    CAST(SUM(CASE WHEN duration_snapshots >= 4 THEN qty_adj ELSE 0 END) AS DOUBLE) AS lt4_qty,
    CAST(SUM(CASE WHEN duration_snapshots >= 12 THEN 1 ELSE 0 END) AS BIGINT) AS lt12_holders,
    CAST(SUM(CASE WHEN duration_snapshots >= 12 THEN qty_adj ELSE 0 END) AS DOUBLE) AS lt12_qty,
    CAST(SUM(CASE WHEN duration_snapshots >= 26 THEN 1 ELSE 0 END) AS BIGINT) AS lt26_holders,
    CAST(SUM(CASE WHEN duration_snapshots >= 26 THEN qty_adj ELSE 0 END) AS DOUBLE) AS lt26_qty,
    CAST(SUM(CASE WHEN duration_snapshots >= 52 THEN 1 ELSE 0 END) AS BIGINT) AS lt52_holders,
    CAST(SUM(CASE WHEN duration_snapshots >= 52 THEN qty_adj ELSE 0 END) AS DOUBLE) AS lt52_qty
  FROM ${fromName}
  GROUP BY ${groupCols}`;
}

function filteredMetricsCte(
  cteName: string,
  where: string,
  filters: CleanFilters,
  groupCols: string,
  partitionCols: string
): string {
  const ranked = `${cteName}_ranked`;
  return `
  ${cteName}_src AS (
    SELECT h.benpos_date, h.isin, h.company_name, h.investor_key, h.qty_adj, h.duration_snapshots
    FROM holdings_snapshot h
    WHERE h.is_active = TRUE AND h.qty_adj > 0 AND ${where}${filterSql(filters, "h")}
  ),
  ${rankedCte(ranked, `SELECT * FROM ${cteName}_src`, partitionCols)},
  ${cteName} AS (${metricsAggSql(groupCols, ranked)})`;
}

/* -------------------------------------------------------------------------- */
/* Universe                                                                   */
/* -------------------------------------------------------------------------- */

export type OwnershipUniverseRow = OwnershipMetrics & {
  isin: string;
  base_date: string | null;
  holder_chg_pct: number | null;
  top10_chg_pp: number | null;
  top25_chg_pp: number | null;
  top50_chg_pp: number | null;
  top100_chg_pp: number | null;
  hhi_chg: number | null;
  trend: OwnershipTrendLabel | null;
  churn_base_date: string | null;
  starting_holders: number | null;
  ending_holders: number | null;
  entries: number | null;
  exits: number | null;
  retained: number | null;
  churn_rate: number | null;
  retention_rate: number | null;
};

export type OwnershipUniverseResult = {
  date: string;
  view: "universe";
  rows: OwnershipUniverseRow[];
  total: number;
  page: number;
  pageSize: number;
  window: number;
  churnWindow: number;
  sort: OwnershipUniverseSort;
  dir: "asc" | "desc";
  q: string;
  trend: string;
  filters: { confidence: string[]; keyType: string[] };
};

function universeParts(opts: {
  date: string;
  window: number;
  churnWindow: number;
  filters: CleanFilters;
  q?: string;
  trend?: string;
}) {
  const { date, window, churnWindow, filters } = opts;
  const filtered = hasFilters(filters);
  const trendTarget = shiftDate(date, -window * 7);
  const churnTarget = shiftDate(date, -churnWindow * 7);

  const currentCte = filtered
    ? filteredMetricsCte(
        "current_metrics",
        `h.benpos_date = DATE '${esc(date)}'`,
        filters,
        "isin",
        "isin"
      )
    : `current_metrics AS (
        SELECT * FROM company_ownership WHERE benpos_date = DATE '${esc(date)}'
      )`;

  const baseCte = filtered
    ? `base_metrics_src AS (
        SELECT h.benpos_date, h.isin, h.company_name, h.investor_key, h.qty_adj, h.duration_snapshots
        FROM trend_dates td
        JOIN holdings_snapshot h ON h.isin = td.isin AND h.benpos_date = td.base_date
        WHERE h.is_active = TRUE AND h.qty_adj > 0${filterSql(filters, "h")}
      ),
      ${rankedCte("base_ranked", "SELECT * FROM base_metrics_src", "isin")},
      base_metrics AS (
        SELECT isin,
          CAST(COUNT(*) AS BIGINT) AS base_holders,
          CAST(MAX(total_qty) AS DOUBLE) AS base_qty,
          CAST(SUM(CASE WHEN rn_desc <= 10 THEN qty_adj ELSE 0 END) * 100.0
               / NULLIF(MAX(total_qty), 0) AS DOUBLE) AS base_top10_pct,
          CAST(SUM(CASE WHEN rn_desc <= 25 THEN qty_adj ELSE 0 END) * 100.0
               / NULLIF(MAX(total_qty), 0) AS DOUBLE) AS base_top25_pct,
          CAST(SUM(CASE WHEN rn_desc <= 50 THEN qty_adj ELSE 0 END) * 100.0
               / NULLIF(MAX(total_qty), 0) AS DOUBLE) AS base_top50_pct,
          CAST(SUM(CASE WHEN rn_desc <= 100 THEN qty_adj ELSE 0 END) * 100.0
               / NULLIF(MAX(total_qty), 0) AS DOUBLE) AS base_top100_pct,
          CAST(SUM(qty_adj * qty_adj) * 10000.0
               / NULLIF(MAX(total_qty) * MAX(total_qty), 0) AS DOUBLE) AS base_hhi
        FROM base_ranked
        GROUP BY isin
      )`
    : `base_metrics AS (
        SELECT co.isin,
          CAST(co.active_holder_count AS BIGINT) AS base_holders,
          CAST(co.total_qty_adj AS DOUBLE) AS base_qty,
          CAST(co.top10_pct AS DOUBLE) AS base_top10_pct,
          CAST(co.top25_pct AS DOUBLE) AS base_top25_pct,
          CAST(co.top50_pct AS DOUBLE) AS base_top50_pct,
          CAST(co.top100_pct AS DOUBLE) AS base_top100_pct,
          CAST(co.hhi AS DOUBLE) AS base_hhi
        FROM trend_dates td
        JOIN company_ownership co ON co.isin = td.isin AND co.benpos_date = td.base_date
      )`;

  const ctes = `
    trend_dates AS (
      SELECT isin, MAX(benpos_date) AS base_date
      FROM company_ownership
      WHERE benpos_date <= DATE '${esc(trendTarget)}'
      GROUP BY isin
    ),
    churn_dates AS (
      SELECT isin, MAX(benpos_date) AS churn_base_date
      FROM company_ownership
      WHERE benpos_date <= DATE '${esc(churnTarget)}'
      GROUP BY isin
    ),
    ${currentCte},
    ${baseCte},
    churn_base_active AS (
      SELECT cd.isin, h.investor_key
      FROM churn_dates cd
      JOIN holdings_snapshot h
        ON h.isin = cd.isin AND h.benpos_date = cd.churn_base_date
      WHERE h.is_active = TRUE AND h.qty_adj > 0${filterSql(filters, "h")}
    ),
    churn_end_active AS (
      SELECT cd.isin, h.investor_key
      FROM churn_dates cd
      JOIN holdings_snapshot h
        ON h.isin = cd.isin AND h.benpos_date = DATE '${esc(date)}'
      WHERE h.is_active = TRUE AND h.qty_adj > 0${filterSql(filters, "h")}
    ),
    churn_start AS (
      SELECT isin, CAST(COUNT(*) AS BIGINT) AS starting_holders
      FROM churn_base_active
      GROUP BY isin
    ),
    churn_end AS (
      SELECT isin, CAST(COUNT(*) AS BIGINT) AS ending_holders
      FROM churn_end_active
      GROUP BY isin
    ),
    churn_both AS (
      SELECT b.isin, CAST(COUNT(*) AS BIGINT) AS retained
      FROM churn_base_active b
      JOIN churn_end_active e
        ON e.isin = b.isin AND e.investor_key = b.investor_key
      GROUP BY b.isin
    ),
    joined AS (
      SELECT
        cm.isin,
        cm.company_name,
        cm.active_holder_count,
        cm.total_qty_adj,
        cm.top10_qty, cm.top10_pct,
        cm.top25_qty, cm.top25_pct,
        cm.top50_qty, cm.top50_pct,
        cm.top100_qty, cm.top100_pct,
        cm.hhi, cm.gini,
        cm.p10_qty, cm.p25_qty, cm.p50_qty, cm.p75_qty,
        cm.p90_qty, cm.p95_qty, cm.p99_qty,
        cm.lt4_holders, cm.lt4_qty,
        cm.lt12_holders, cm.lt12_qty,
        cm.lt26_holders, cm.lt26_qty,
        cm.lt52_holders, cm.lt52_qty,
        td.base_date,
        bm.base_holders,
        bm.base_top10_pct,
        bm.base_top25_pct,
        bm.base_top50_pct,
        bm.base_top100_pct,
        bm.base_hhi,
        cd.churn_base_date,
        cs.starting_holders,
        ce.ending_holders,
        COALESCE(cb.retained, 0) AS retained_present
      FROM current_metrics cm
      LEFT JOIN trend_dates td ON td.isin = cm.isin
      LEFT JOIN base_metrics bm ON bm.isin = cm.isin
      LEFT JOIN churn_dates cd ON cd.isin = cm.isin
      LEFT JOIN churn_start cs ON cs.isin = cm.isin
      LEFT JOIN churn_end ce ON ce.isin = cm.isin
      LEFT JOIN churn_both cb ON cb.isin = cm.isin
    ),
    combined AS (
      SELECT
        isin,
        company_name,
        active_holder_count,
        total_qty_adj,
        top10_qty, top10_pct,
        top25_qty, top25_pct,
        top50_qty, top50_pct,
        top100_qty, top100_pct,
        hhi, gini,
        p10_qty, p25_qty, p50_qty, p75_qty,
        p90_qty, p95_qty, p99_qty,
        lt4_holders, lt4_qty,
        lt12_holders, lt12_qty,
        lt26_holders, lt26_qty,
        lt52_holders, lt52_qty,
        CAST(CASE WHEN active_holder_count > 0
          THEN lt12_holders * 100.0 / active_holder_count
          ELSE NULL END AS DOUBLE) AS long_term_12_pct,
        base_date,
        CAST(CASE WHEN base_holders > 0
          THEN (active_holder_count - base_holders) * 100.0 / base_holders
          ELSE NULL END AS DOUBLE) AS holder_chg_pct,
        CAST(CASE WHEN base_holders > 0
          THEN top10_pct - base_top10_pct
          ELSE NULL END AS DOUBLE) AS top10_chg_pp,
        CAST(CASE WHEN base_holders > 0
          THEN top25_pct - base_top25_pct
          ELSE NULL END AS DOUBLE) AS top25_chg_pp,
        CAST(CASE WHEN base_holders > 0
          THEN top50_pct - base_top50_pct
          ELSE NULL END AS DOUBLE) AS top50_chg_pp,
        CAST(CASE WHEN base_holders > 0
          THEN top100_pct - base_top100_pct
          ELSE NULL END AS DOUBLE) AS top100_chg_pp,
        CAST(CASE WHEN base_holders > 0
          THEN hhi - base_hhi
          ELSE NULL END AS DOUBLE) AS hhi_chg,
        CASE
          WHEN base_holders IS NULL OR base_holders <= 0 THEN NULL
          WHEN (active_holder_count - base_holders) * 100.0 / base_holders >= 5
               AND top10_pct - base_top10_pct <= 0 THEN 'broadening'
          WHEN top10_pct - base_top10_pct >= 1
               AND (active_holder_count - base_holders) * 100.0 / base_holders <= 5
            THEN 'consolidation'
          ELSE 'neutral'
        END AS trend,
        churn_base_date,
        CAST(starting_holders AS BIGINT) AS starting_holders,
        CAST(ending_holders AS BIGINT) AS ending_holders,
        CAST(CASE WHEN starting_holders IS NOT NULL AND ending_holders IS NOT NULL
          THEN ending_holders - retained_present ELSE NULL END AS BIGINT) AS entries,
        CAST(CASE WHEN starting_holders IS NOT NULL AND ending_holders IS NOT NULL
          THEN starting_holders - retained_present ELSE NULL END AS BIGINT) AS exits,
        CAST(CASE WHEN starting_holders IS NOT NULL AND ending_holders IS NOT NULL
          THEN retained_present ELSE NULL END AS BIGINT) AS retained,
        CAST(CASE WHEN starting_holders > 0 AND ending_holders IS NOT NULL
          THEN ((ending_holders - retained_present) + (starting_holders - retained_present)) * 1.0
               / starting_holders
          ELSE NULL END AS DOUBLE) AS churn_rate,
        CAST(CASE WHEN starting_holders > 0 AND ending_holders IS NOT NULL
          THEN retained_present * 1.0 / starting_holders
          ELSE NULL END AS DOUBLE) AS retention_rate
      FROM joined
    )`;

  const whereParts = ["1 = 1"];
  const q = (opts.q ?? "").trim();
  if (q) {
    whereParts.push(`(company_name ILIKE '%${esc(q)}%' OR isin ILIKE '%${esc(q)}%')`);
  }
  if (opts.trend && opts.trend !== "all") {
    whereParts.push(`trend = '${esc(opts.trend)}'`);
  }
  return { ctes, where: whereParts.join(" AND ") };
}

export async function ownershipUniverse(opts: {
  date?: string;
  window?: number;
  churnWindow?: number;
  confidence?: string[];
  keyType?: string[];
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
  q?: string;
  trend?: string;
}): Promise<OwnershipUniverseResult> {
  const date = await resolveOwnershipDate(opts.date);
  const filters = normalizeFilters({ confidence: opts.confidence, keyType: opts.keyType });
  const window = cleanWindow(opts.window, 4, "window");
  const churnWindow = cleanWindow(opts.churnWindow, 1, "churnWindow");
  const { page, pageSize, offset } = pageParams(opts.page, opts.pageSize);

  let sortKey: OwnershipUniverseSort = "hhi";
  if (opts.sort !== undefined && opts.sort !== "") {
    if (!(OWNERSHIP_UNIVERSE_SORTS as readonly string[]).includes(opts.sort)) {
      throw new OwnershipQueryError(
        `sort must be one of: ${OWNERSHIP_UNIVERSE_SORTS.join(", ")}`
      );
    }
    sortKey = opts.sort as OwnershipUniverseSort;
  }
  const sortExpr = UNIVERSE_SORTS[sortKey];
  const defaultDir = sortKey === "name" || sortKey === "isin" ? "asc" : "desc";
  let dir: "asc" | "desc" = defaultDir;
  if (opts.dir !== undefined && opts.dir !== "") {
    const d = opts.dir.trim().toLowerCase();
    if (d !== "asc" && d !== "desc") {
      throw new OwnershipQueryError("dir must be asc or desc");
    }
    dir = d;
  }
  const trend = (opts.trend ?? "all").trim().toLowerCase();
  if (trend !== "all" && !(OWNERSHIP_TRENDS as readonly string[]).includes(trend)) {
    throw new OwnershipQueryError(
      "trend must be broadening, consolidation, neutral, or all"
    );
  }
  const q = (opts.q ?? "").trim();

  const { ctes, where } = universeParts({
    date,
    window,
    churnWindow,
    filters,
    q,
    trend,
  });
  const tiebreak =
    sortKey === "name"
      ? "isin ASC"
      : sortKey === "isin"
        ? "company_name ASC NULLS LAST"
        : "active_holder_count DESC NULLS LAST, company_name ASC NULLS LAST, isin ASC";
  const raw = await query<Record<string, unknown>>(
    `WITH ${ctes}
     SELECT *, COUNT(*) OVER() AS _total
     FROM combined
     WHERE ${where}
     ORDER BY ${sortExpr} ${dir.toUpperCase()} NULLS LAST, ${tiebreak}
     LIMIT ${pageSize} OFFSET ${offset}`,
    600_000
  );

  let total = raw.length ? asNumber(raw[0]._total) : 0;
  if (!raw.length && page > 1) {
    const countRows = await query<{ total: number }>(
      `WITH ${ctes} SELECT CAST(COUNT(*) AS BIGINT) AS total FROM combined WHERE ${where}`,
      600_000
    );
    total = countRows.length ? asNumber(countRows[0].total) : 0;
  }

  const rows: OwnershipUniverseRow[] = raw.map((r) => {
    const metrics = enrichMetrics(metricsFromRow(r));
    return {
      isin: String(r.isin),
      ...metrics,
      base_date:
        r.base_date === null || r.base_date === undefined ? null : String(r.base_date),
      holder_chg_pct: asNullableNumber(r.holder_chg_pct),
      top10_chg_pp: asNullableNumber(r.top10_chg_pp),
      top25_chg_pp: asNullableNumber(r.top25_chg_pp),
      top50_chg_pp: asNullableNumber(r.top50_chg_pp),
      top100_chg_pp: asNullableNumber(r.top100_chg_pp),
      hhi_chg: asNullableNumber(r.hhi_chg),
      trend:
        r.trend === null || r.trend === undefined
          ? null
          : (String(r.trend) as OwnershipTrendLabel),
      churn_base_date:
        r.churn_base_date === null || r.churn_base_date === undefined
          ? null
          : String(r.churn_base_date),
      starting_holders: asNullableNumber(r.starting_holders),
      ending_holders: asNullableNumber(r.ending_holders),
      entries: asNullableNumber(r.entries),
      exits: asNullableNumber(r.exits),
      retained: asNullableNumber(r.retained),
      churn_rate: asNullableNumber(r.churn_rate),
      retention_rate: asNullableNumber(r.retention_rate),
    };
  });

  return {
    date,
    view: "universe",
    rows,
    total,
    page,
    pageSize,
    window,
    churnWindow,
    sort: sortKey,
    dir,
    q,
    trend,
    filters,
  };
}

/* -------------------------------------------------------------------------- */
/* Company profile                                                            */
/* -------------------------------------------------------------------------- */

export type OwnershipHistoryRow = OwnershipMetrics & {
  benpos_date: string;
  prior_entries: number | null;
  prior_exits: number | null;
};

export type OwnershipDepositoryRow = {
  benpos_date: string;
  cdsl_holders: number;
  nsdl_holders: number;
  cdsl_qty: number;
  nsdl_qty: number;
  cdsl_holder_pct: number | null;
  nsdl_holder_pct: number | null;
  cdsl_qty_pct: number | null;
  nsdl_qty_pct: number | null;
};

export type OwnershipDepositoryChange = {
  window_weeks: number;
  base_date: string | null;
  cdsl_holder_pp: number | null;
  nsdl_holder_pp: number | null;
  cdsl_qty_pp: number | null;
  nsdl_qty_pp: number | null;
};

export type OwnershipTrend = {
  window_weeks: number;
  base_date: string | null;
  base_holders: number | null;
  base_top10_pct: number | null;
  base_top25_pct: number | null;
  base_top50_pct: number | null;
  base_top100_pct: number | null;
  base_hhi: number | null;
  holder_chg_pct: number | null;
  top10_chg_pp: number | null;
  top25_chg_pp: number | null;
  top50_chg_pp: number | null;
  top100_chg_pp: number | null;
  hhi_chg: number | null;
  classification: OwnershipTrendLabel | null;
};

export type OwnershipChurn = {
  window_weeks: number;
  base_date: string | null;
  starting_holders: number | null;
  ending_holders: number | null;
  entries: number | null;
  exits: number | null;
  retained: number | null;
  churn_rate: number | null;
  retention_rate: number | null;
};

export type OwnershipRetentionHorizon = {
  horizon_weeks: number;
  check_date: string | null;
  entries: number | null;
  retained: number | null;
  retention_rate: number | null;
  observable_cohorts: number;
};

export type OwnershipRetentionCohort = {
  cohort_date: string;
  entries: number;
  new_entries: number;
  reentered_entries: number;
  horizons: {
    horizon_weeks: number;
    check_date: string | null;
    retained: number | null;
    retention_rate: number | null;
  }[];
};

export type OwnershipRetention = {
  first_observed_date: string | null;
  horizons: OwnershipRetentionHorizon[];
  cohorts: OwnershipRetentionCohort[];
};

export type OwnershipLongTermBand = {
  band: string;
  holders: number;
  qty: number;
  holder_pct: number | null;
  qty_pct: number | null;
};

export type OwnershipCompanyResult = {
  date: string;
  view: "company";
  company: OwnershipCompanyRef | null;
  seedPresent: boolean;
  metrics: OwnershipMetrics | null;
  history: OwnershipHistoryRow[];
  depository_history: OwnershipDepositoryRow[];
  depository_change: OwnershipDepositoryChange;
  trends: OwnershipTrend;
  churn: OwnershipChurn;
  retention: OwnershipRetention;
  long_term_bands: OwnershipLongTermBand[];
  window: number;
  churnWindow: number;
  filters: { confidence: string[]; keyType: string[] };
};

function computeTrend(
  history: OwnershipHistoryRow[],
  date: string,
  window: number
): OwnershipTrend {
  const target = shiftDate(date, -window * 7);
  let base: OwnershipHistoryRow | null = null;
  for (const row of history) {
    if (row.benpos_date <= target) base = row;
    else break;
  }
  const current = history.length ? history[history.length - 1] : null;
  if (!base || !current) {
    return {
      window_weeks: window,
      base_date: null,
      base_holders: null,
      base_top10_pct: null,
      base_top25_pct: null,
      base_top50_pct: null,
      base_top100_pct: null,
      base_hhi: null,
      holder_chg_pct: null,
      top10_chg_pp: null,
      top25_chg_pp: null,
      top50_chg_pp: null,
      top100_chg_pp: null,
      hhi_chg: null,
      classification: null,
    };
  }
  const holderChg =
    base.active_holder_count > 0
      ? ((current.active_holder_count - base.active_holder_count) * 100) /
        base.active_holder_count
      : null;
  const top10Chg =
    base.active_holder_count > 0 ? current.top10_pct - base.top10_pct : null;
  const top25Chg =
    base.active_holder_count > 0 ? current.top25_pct - base.top25_pct : null;
  const top50Chg =
    base.active_holder_count > 0 ? current.top50_pct - base.top50_pct : null;
  const top100Chg =
    base.active_holder_count > 0 ? current.top100_pct - base.top100_pct : null;
  const hhiChg = base.active_holder_count > 0 ? current.hhi - base.hhi : null;
  let classification: OwnershipTrendLabel | null = null;
  if (holderChg !== null && top10Chg !== null) {
    if (holderChg >= 5 && top10Chg <= 0) classification = "broadening";
    else if (top10Chg >= 1 && holderChg <= 5) classification = "consolidation";
    else classification = "neutral";
  }
  return {
    window_weeks: window,
    base_date: base.benpos_date,
    base_holders: base.active_holder_count,
    base_top10_pct: base.top10_pct,
    base_top25_pct: base.top25_pct,
    base_top50_pct: base.top50_pct,
    base_top100_pct: base.top100_pct,
    base_hhi: base.hhi,
    holder_chg_pct: holderChg,
    top10_chg_pp: top10Chg,
    top25_chg_pp: top25Chg,
    top50_chg_pp: top50Chg,
    top100_chg_pp: top100Chg,
    hhi_chg: hhiChg,
    classification,
  };
}

function buildLongTermBands(metrics: OwnershipMetrics): OwnershipLongTermBand[] {
  const totalHolders = metrics.active_holder_count;
  const totalQty = metrics.total_qty_adj;
  const rows: [string, number, number][] = [
    [
      "<4w",
      Math.max(0, totalHolders - metrics.lt4_holders),
      Math.max(0, totalQty - metrics.lt4_qty),
    ],
    [
      "4–12w",
      Math.max(0, metrics.lt4_holders - metrics.lt12_holders),
      Math.max(0, metrics.lt4_qty - metrics.lt12_qty),
    ],
    [
      "12–26w",
      Math.max(0, metrics.lt12_holders - metrics.lt26_holders),
      Math.max(0, metrics.lt12_qty - metrics.lt26_qty),
    ],
    [
      "26–52w",
      Math.max(0, metrics.lt26_holders - metrics.lt52_holders),
      Math.max(0, metrics.lt26_qty - metrics.lt52_qty),
    ],
    ["≥52w", metrics.lt52_holders, metrics.lt52_qty],
  ];
  return rows.map(([band, holders, qty]) => ({
    band,
    holders,
    qty,
    holder_pct: pct(holders, totalHolders),
    qty_pct: pct(qty, totalQty),
  }));
}

function computeChurn(
  history: OwnershipHistoryRow[],
  date: string,
  churnWindow: number,
  flow: { starting: number; ending: number; retained: number } | null
): OwnershipChurn {
  const target = shiftDate(date, -churnWindow * 7);
  let base: OwnershipHistoryRow | null = null;
  for (const row of history) {
    if (row.benpos_date <= target) base = row;
    else break;
  }
  if (!base || !flow) {
    return {
      window_weeks: churnWindow,
      base_date: base?.benpos_date ?? null,
      starting_holders: null,
      ending_holders: null,
      entries: null,
      exits: null,
      retained: null,
      churn_rate: null,
      retention_rate: null,
    };
  }
  const starting = flow.starting;
  const ending = flow.ending;
  const retained = flow.retained;
  const entries = ending - retained;
  const exits = starting - retained;
  return {
    window_weeks: churnWindow,
    base_date: base.benpos_date,
    starting_holders: starting,
    ending_holders: ending,
    entries,
    exits,
    retained,
    churn_rate: starting > 0 ? (entries + exits) / starting : null,
    retention_rate: starting > 0 ? retained / starting : null,
  };
}

function firstDateOnOrAfter(dates: string[], target: string): string | null {
  for (const d of dates) {
    if (d >= target) return d;
  }
  return null;
}

async function computeRetention(opts: {
  isin: string;
  date: string;
  observedDates: string[];
  filters: CleanFilters;
}): Promise<OwnershipRetention> {
  const { isin, date, observedDates, filters } = opts;
  const dates = observedDates.filter((d) => d <= date).sort();
  const firstObserved = dates.length ? dates[0] : null;
  const horizons: OwnershipRetentionHorizon[] = OWNERSHIP_RETENTION_HORIZONS.map(
    (horizon_weeks) => ({
      horizon_weeks,
      check_date: null,
      entries: null,
      retained: null,
      retention_rate: null,
      observable_cohorts: 0,
    })
  );
  if (dates.length < 2) {
    return { first_observed_date: firstObserved, horizons, cohorts: [] };
  }

  const cohortDates = dates.slice(1);
  const checks: Record<string, string | null> = {};
  const checkDateSet = new Set<string>();
  for (const cohortDate of cohortDates) {
    for (const horizon of OWNERSHIP_RETENTION_HORIZONS) {
      const target = shiftDate(cohortDate, horizon * 7);
      const check = firstDateOnOrAfter(dates, target);
      checks[`${cohortDate}|${horizon}`] = check;
      if (check) checkDateSet.add(check);
    }
  }

  const cohortList = cohortDates.map((d) => `DATE '${esc(d)}'`).join(", ");
  const cohortRows = cohortList
    ? await query<{
        benpos_date: string;
        entries: number;
        new_entries: number;
        reentered_entries: number;
      }>(
        `SELECT CAST(h.benpos_date AS DATE) AS benpos_date,
                CAST(COUNT(*) AS BIGINT) AS entries,
                CAST(COUNT(*) FILTER (WHERE COALESCE(h.reentry_count, 0) = 0) AS BIGINT) AS new_entries,
                CAST(COUNT(*) FILTER (WHERE COALESCE(h.reentry_count, 0) > 0) AS BIGINT) AS reentered_entries
         FROM holdings_snapshot h
         WHERE h.isin = '${esc(isin)}'
           AND h.is_active = TRUE
           AND h.qty_adj > 0
           AND h.run_start_date = h.benpos_date
           AND h.benpos_date IN (${cohortList})${filterSql(filters, "h")}
         GROUP BY 1`,
        600_000
      )
    : [];
  const entryMap = new Map<
    string,
    { entries: number; new_entries: number; reentered_entries: number }
  >();
  for (const row of cohortRows) {
    entryMap.set(String(row.benpos_date), {
      entries: asNumber(row.entries),
      new_entries: asNumber(row.new_entries),
      reentered_entries: asNumber(row.reentered_entries),
    });
  }

  const checkDateList = Array.from(checkDateSet)
    .map((d) => `DATE '${esc(d)}'`)
    .join(", ");
  const retainedRows = checkDateList
    ? await query<{ benpos_date: string; run_start_date: string; n: number }>(
        `SELECT CAST(h.benpos_date AS DATE) AS benpos_date,
                CAST(h.run_start_date AS DATE) AS run_start_date,
                CAST(COUNT(*) AS BIGINT) AS n
         FROM holdings_snapshot h
         WHERE h.isin = '${esc(isin)}'
           AND h.is_active = TRUE
           AND h.qty_adj > 0
           AND h.benpos_date IN (${checkDateList})
           AND h.run_start_date IN (${cohortList})${filterSql(filters, "h")}
         GROUP BY 1, 2`,
        600_000
      )
    : [];
  const retainedMap = new Map<string, number>();
  for (const row of retainedRows) {
    retainedMap.set(
      `${String(row.benpos_date)}|${String(row.run_start_date)}`,
      asNumber(row.n)
    );
  }

  // Cohorts are snapshots with at least one entry (active now, inactive at the
  // previous observed snapshot). Empty snapshots are not cohorts: they would
  // inflate the observable-cohort count without adding any holders.
  const allCohorts: OwnershipRetentionCohort[] = cohortDates
    .filter((d) => (entryMap.get(d)?.entries ?? 0) > 0)
    .map((cohortDate) => {
      const entry = entryMap.get(cohortDate) ?? {
        entries: 0,
        new_entries: 0,
        reentered_entries: 0,
      };
      const rowHorizons = OWNERSHIP_RETENTION_HORIZONS.map((horizon_weeks) => {
        const check = checks[`${cohortDate}|${horizon_weeks}`] ?? null;
        if (!check) {
          return {
            horizon_weeks,
            check_date: null,
            retained: null,
            retention_rate: null,
          };
        }
        const retained = retainedMap.get(`${check}|${cohortDate}`) ?? 0;
        return {
          horizon_weeks,
          check_date: check,
          retained,
          retention_rate: entry.entries > 0 ? retained / entry.entries : null,
        };
      });
      return {
        cohort_date: cohortDate,
        entries: entry.entries,
        new_entries: entry.new_entries,
        reentered_entries: entry.reentered_entries,
        horizons: rowHorizons,
      };
    });

  for (const horizon of horizons) {
    let totalEntries = 0;
    let totalRetained = 0;
    let observable = 0;
    let latestCheck: string | null = null;
    for (const cohort of allCohorts) {
      const h = cohort.horizons.find(
        (x) => x.horizon_weeks === horizon.horizon_weeks
      );
      if (!h || !h.check_date || h.retained === null) continue;
      observable += 1;
      totalEntries += cohort.entries;
      totalRetained += h.retained;
      if (!latestCheck || h.check_date > latestCheck) latestCheck = h.check_date;
    }
    horizon.observable_cohorts = observable;
    horizon.check_date = latestCheck;
    horizon.entries = observable > 0 ? totalEntries : null;
    horizon.retained = observable > 0 ? totalRetained : null;
    horizon.retention_rate =
      observable > 0 && totalEntries > 0 ? totalRetained / totalEntries : null;
  }

  return {
    first_observed_date: firstObserved,
    horizons,
    cohorts: allCohorts.slice(-26).reverse(),
  };
}

function mapDepoRow(row: Record<string, unknown>): OwnershipDepositoryRow {
  const cdslHolders = asNumber(row.cdsl_holders);
  const nsdlHolders = asNumber(row.nsdl_holders);
  const cdslQty = asNumber(row.cdsl_qty);
  const nsdlQty = asNumber(row.nsdl_qty);
  return {
    benpos_date: String(row.benpos_date),
    cdsl_holders: cdslHolders,
    nsdl_holders: nsdlHolders,
    cdsl_qty: cdslQty,
    nsdl_qty: nsdlQty,
    cdsl_holder_pct: pct(cdslHolders, cdslHolders + nsdlHolders),
    nsdl_holder_pct: pct(nsdlHolders, cdslHolders + nsdlHolders),
    cdsl_qty_pct: pct(cdslQty, cdslQty + nsdlQty),
    nsdl_qty_pct: pct(nsdlQty, cdslQty + nsdlQty),
  };
}

function computeDepositoryChange(
  rows: OwnershipDepositoryRow[],
  date: string,
  window: number
): OwnershipDepositoryChange {
  const target = shiftDate(date, -window * 7);
  let base: OwnershipDepositoryRow | null = null;
  for (const row of rows) {
    if (row.benpos_date <= target) base = row;
    else break;
  }
  const current = rows.length ? rows[rows.length - 1] : null;
  const diff = (a: number | null | undefined, b: number | null | undefined) =>
    a === null || a === undefined || b === null || b === undefined ? null : a - b;
  return {
    window_weeks: window,
    base_date: base?.benpos_date ?? null,
    cdsl_holder_pp: base && current ? diff(current.cdsl_holder_pct, base.cdsl_holder_pct) : null,
    nsdl_holder_pp: base && current ? diff(current.nsdl_holder_pct, base.nsdl_holder_pct) : null,
    cdsl_qty_pp: base && current ? diff(current.cdsl_qty_pct, base.cdsl_qty_pct) : null,
    nsdl_qty_pp: base && current ? diff(current.nsdl_qty_pct, base.nsdl_qty_pct) : null,
  };
}

async function companyPriorFlow(opts: {
  isin: string;
  observedDates: string[];
  filters: CleanFilters;
}): Promise<Map<string, { prior_entries: number; prior_exits: number }>> {
  const { isin, observedDates, filters } = opts;
  const out = new Map<string, { prior_entries: number; prior_exits: number }>();
  if (observedDates.length < 2) return out;
  const values = observedDates
    .map((d) => `(DATE '${esc(d)}')`)
    .join(", ");
  const rows = await query<Record<string, unknown>>(
    `WITH obs AS (
       SELECT d, LAG(d) OVER (ORDER BY d) AS prev_d
       FROM (VALUES ${values}) t(d)
     ),
     active AS (
       SELECT CAST(h.benpos_date AS DATE) AS d, h.investor_key
       FROM holdings_snapshot h
       WHERE h.isin = '${esc(isin)}'
         AND h.is_active = TRUE
         AND h.qty_adj > 0${filterSql(filters, "h")}
     ),
     keys AS (
       SELECT o.d AS d, a.investor_key, 1 AS cur_active, 0 AS prev_active
       FROM obs o
       JOIN active a ON a.d = o.d
       WHERE o.prev_d IS NOT NULL
       UNION ALL
       SELECT o.d AS d, a.investor_key, 0 AS cur_active, 1 AS prev_active
       FROM obs o
       JOIN active a ON a.d = o.prev_d
       WHERE o.prev_d IS NOT NULL
     ),
     agg AS (
       SELECT d, investor_key, MAX(cur_active) AS cur_active, MAX(prev_active) AS prev_active
       FROM keys
       GROUP BY 1, 2
     ),
     flow AS (
       SELECT d,
              CAST(COUNT(*) FILTER (WHERE cur_active = 1 AND prev_active = 0) AS BIGINT) AS prior_entries,
              CAST(COUNT(*) FILTER (WHERE cur_active = 0 AND prev_active = 1) AS BIGINT) AS prior_exits
       FROM agg
       GROUP BY 1
     )
     SELECT CAST(d AS DATE) AS benpos_date, prior_entries, prior_exits
     FROM flow`,
    600_000
  );
  for (const row of rows) {
    out.set(String(row.benpos_date), {
      prior_entries: asNumber(row.prior_entries),
      prior_exits: asNumber(row.prior_exits),
    });
  }
  return out;
}

export async function ownershipCompany(opts: {
  date?: string;
  company: string;
  window?: number;
  churnWindow?: number;
  confidence?: string[];
  keyType?: string[];
}): Promise<OwnershipCompanyResult> {
  const date = await resolveOwnershipDate(opts.date);
  const isin = cleanIsin(opts.company);
  const filters = normalizeFilters({ confidence: opts.confidence, keyType: opts.keyType });
  const window = cleanWindow(opts.window, 4, "window");
  const churnWindow = cleanWindow(opts.churnWindow, 1, "churnWindow");
  const filtered = hasFilters(filters);

  const existsRows = await query<{ company_name: string | null }>(
    `SELECT company_name FROM company_ownership
     WHERE benpos_date = DATE '${esc(date)}' AND isin = '${esc(isin)}'
     LIMIT 1`,
    600_000
  );
  if (!existsRows.length) {
    return {
      date,
      view: "company",
      company: null,
      seedPresent: false,
      metrics: null,
      history: [],
      depository_history: [],
      depository_change: computeDepositoryChange([], date, window),
      trends: computeTrend([], date, window),
      churn: computeChurn([], date, churnWindow, null),
      retention: await computeRetention({ isin, date, observedDates: [], filters }),
      long_term_bands: [],
      window,
      churnWindow,
      filters,
    };
  }
  const companyName = existsRows[0].company_name ?? null;

  const dateRows = await query<{ benpos_date: string }>(
    `SELECT CAST(benpos_date AS DATE) AS benpos_date
     FROM company_ownership
     WHERE isin = '${esc(isin)}' AND benpos_date <= DATE '${esc(date)}'
     ORDER BY benpos_date ASC`,
    600_000
  );
  const observedDates = dateRows.map((r) => String(r.benpos_date));

  let history: OwnershipHistoryRow[] = [];
  let metrics: OwnershipMetrics | null = null;

  if (!filtered) {
    const histRows = await query<Record<string, unknown>>(
      `SELECT * FROM company_ownership
       WHERE isin = '${esc(isin)}' AND benpos_date <= DATE '${esc(date)}'
       ORDER BY benpos_date ASC`,
      600_000
    );
    history = histRows.map((r) => ({
      benpos_date: String(r.benpos_date),
      ...enrichMetrics(metricsFromRow(r)),
      prior_entries: asNullableNumber(r.prior_entries),
      prior_exits: asNullableNumber(r.prior_exits),
    }));
    const currentRow = histRows.find((r) => String(r.benpos_date) === date);
    if (currentRow) metrics = enrichMetrics(metricsFromRow(currentRow));
  } else {
    const histRows = await query<Record<string, unknown>>(
      `WITH ${filteredMetricsCte(
        "filtered_metrics",
        `h.isin = '${esc(isin)}' AND h.benpos_date <= DATE '${esc(date)}'`,
        filters,
        "benpos_date, isin",
        "benpos_date, isin"
      )}
       SELECT benpos_date, isin, company_name, active_holder_count, total_qty_adj,
              top10_qty, top10_pct, top25_qty, top25_pct, top50_qty, top50_pct,
              top100_qty, top100_pct, hhi, gini,
              p10_qty, p25_qty, p50_qty, p75_qty, p90_qty, p95_qty, p99_qty,
              lt4_holders, lt4_qty, lt12_holders, lt12_qty,
              lt26_holders, lt26_qty, lt52_holders, lt52_qty
       FROM filtered_metrics
       ORDER BY benpos_date ASC`,
      600_000
    );
    const byDate = new Map<string, RawOwnershipMetrics>();
    for (const row of histRows) {
      byDate.set(String(row.benpos_date), metricsFromRow(row));
    }
    const flowMap = await companyPriorFlow({ isin, observedDates, filters });
    history = observedDates.map((d) => {
      const flow = flowMap.get(d);
      return {
        benpos_date: d,
        ...enrichMetrics(byDate.get(d) ?? zeroRawMetrics(companyName)),
        prior_entries: flow ? flow.prior_entries : null,
        prior_exits: flow ? flow.prior_exits : null,
      };
    });
    const current = history.find((h) => h.benpos_date === date);
    if (current && current.active_holder_count > 0) {
      const { benpos_date: _d, prior_entries: _pe, prior_exits: _px, ...rest } = current;
      void _d;
      void _pe;
      void _px;
      metrics = rest;
    }
  }

  const depoRows = filtered
    ? await query<Record<string, unknown>>(
        `SELECT CAST(h.benpos_date AS DATE) AS benpos_date,
                CAST(COUNT(*) FILTER (WHERE h.depository = 'cdsl') AS BIGINT) AS cdsl_holders,
                CAST(COUNT(*) FILTER (WHERE h.depository = 'nsdl') AS BIGINT) AS nsdl_holders,
                CAST(COALESCE(SUM(CASE WHEN h.depository = 'cdsl' THEN h.total_qty ELSE 0 END), 0) AS DOUBLE) AS cdsl_qty,
                CAST(COALESCE(SUM(CASE WHEN h.depository = 'nsdl' THEN h.total_qty ELSE 0 END), 0) AS DOUBLE) AS nsdl_qty
         FROM holdings h
         WHERE h.isin = '${esc(isin)}'
           AND CAST(h.benpos_date AS DATE) <= DATE '${esc(date)}'
           AND h.total_qty > 0${filterSql(filters, "h")}
         GROUP BY 1
         ORDER BY 1`,
        600_000
      )
    : await query<Record<string, unknown>>(
        `SELECT CAST(benpos_date AS DATE) AS benpos_date,
                cdsl_holders, nsdl_holders, cdsl_qty, nsdl_qty
         FROM company_stats
         WHERE isin = '${esc(isin)}' AND benpos_date <= DATE '${esc(date)}'
         ORDER BY benpos_date ASC`,
        600_000
      );
  let depository_history = depoRows.map(mapDepoRow);
  if (!depository_history.length && !filtered) {
    const fallback = await query<Record<string, unknown>>(
      `SELECT CAST(h.benpos_date AS DATE) AS benpos_date,
              CAST(COUNT(*) FILTER (WHERE h.depository = 'cdsl') AS BIGINT) AS cdsl_holders,
              CAST(COUNT(*) FILTER (WHERE h.depository = 'nsdl') AS BIGINT) AS nsdl_holders,
              CAST(COALESCE(SUM(CASE WHEN h.depository = 'cdsl' THEN h.total_qty ELSE 0 END), 0) AS DOUBLE) AS cdsl_qty,
              CAST(COALESCE(SUM(CASE WHEN h.depository = 'nsdl' THEN h.total_qty ELSE 0 END), 0) AS DOUBLE) AS nsdl_qty
       FROM holdings h
       WHERE h.isin = '${esc(isin)}'
         AND CAST(h.benpos_date AS DATE) <= DATE '${esc(date)}'
         AND h.total_qty > 0
       GROUP BY 1
       ORDER BY 1`,
      600_000
    );
    depository_history = fallback.map(mapDepoRow);
  }

  let flow: { starting: number; ending: number; retained: number } | null = null;
  const churnTarget = shiftDate(date, -churnWindow * 7);
  let churnBase: OwnershipHistoryRow | null = null;
  for (const row of history) {
    if (row.benpos_date <= churnTarget) churnBase = row;
    else break;
  }
  if (churnBase) {
    const flowRows = await query<Record<string, unknown>>(
      `WITH base AS (
         SELECT DISTINCT h.investor_key
         FROM holdings_snapshot h
         WHERE h.isin = '${esc(isin)}'
           AND h.benpos_date = DATE '${esc(churnBase.benpos_date)}'
           AND h.is_active = TRUE
           AND h.qty_adj > 0${filterSql(filters, "h")}
       ),
       ending AS (
         SELECT DISTINCT h.investor_key
         FROM holdings_snapshot h
         WHERE h.isin = '${esc(isin)}'
           AND h.benpos_date = DATE '${esc(date)}'
           AND h.is_active = TRUE
           AND h.qty_adj > 0${filterSql(filters, "h")}
       )
       SELECT
         (SELECT CAST(COUNT(*) AS BIGINT) FROM base) AS starting_holders,
         (SELECT CAST(COUNT(*) AS BIGINT) FROM ending) AS ending_holders,
         (SELECT CAST(COUNT(*) AS BIGINT) FROM base b
          JOIN ending e ON e.investor_key = b.investor_key) AS retained`,
      600_000
    );
    if (flowRows.length) {
      flow = {
        starting: asNumber(flowRows[0].starting_holders),
        ending: asNumber(flowRows[0].ending_holders),
        retained: asNumber(flowRows[0].retained),
      };
    }
  }

  const retention = await computeRetention({
    isin,
    date,
    observedDates,
    filters,
  });

  const refMetrics = metrics ?? zeroRawMetrics(companyName);
  const company: OwnershipCompanyRef = {
    isin,
    company_name: metrics?.company_name ?? companyName,
    active_holder_count: refMetrics.active_holder_count,
  };

  return {
    date,
    view: "company",
    company,
    seedPresent: true,
    metrics,
    history,
    depository_history,
    depository_change: computeDepositoryChange(depository_history, date, window),
    trends: computeTrend(history, date, window),
    churn: computeChurn(history, date, churnWindow, flow),
    retention,
    long_term_bands: metrics ? buildLongTermBands(metrics) : [],
    window,
    churnWindow,
    filters,
  };
}

/* -------------------------------------------------------------------------- */
/* Company search (typeahead)                                                 */
/* -------------------------------------------------------------------------- */

export type OwnershipCompanySearchResult = {
  date: string;
  view: "company-search";
  rows: { isin: string; company_name: string | null; holders: number }[];
};

export async function ownershipCompanySearch(opts: {
  date?: string;
  q?: string;
}): Promise<OwnershipCompanySearchResult> {
  const date = await resolveOwnershipDate(opts.date);
  const term = (opts.q ?? "").trim();
  if (term.length < 2) {
    return { date, view: "company-search", rows: [] };
  }
  const rows = await query<Record<string, unknown>>(
    `SELECT isin, company_name, CAST(active_holder_count AS BIGINT) AS holders
     FROM company_ownership
     WHERE benpos_date = DATE '${esc(date)}'
       AND (company_name ILIKE '%${esc(term)}%' OR isin ILIKE '%${esc(term)}%')
     ORDER BY active_holder_count DESC, company_name ASC NULLS LAST, isin ASC
     LIMIT 20`,
    600_000
  );
  return {
    date,
    view: "company-search",
    rows: rows.map((r) => ({
      isin: String(r.isin),
      company_name:
        r.company_name === null || r.company_name === undefined
          ? null
          : String(r.company_name),
      holders: asNumber(r.holders),
    })),
  };
}
