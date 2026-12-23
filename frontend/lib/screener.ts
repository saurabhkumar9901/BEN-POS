import { esc, query } from "./db";

/* -------------------------------------------------------------------------- */
/* Company screener: ownership-characteristic filters over the company universe */
/* -------------------------------------------------------------------------- */

export const SCREENER_PERIODS = ["latest", "1w", "4w", "12w", "26w", "52w", "custom"] as const;
export type ScreenerPeriodId = (typeof SCREENER_PERIODS)[number];

export const SCREENER_TOP_N = [10, 25, 50, 100] as const;

export const SCREENER_SORTS = [
  "holderChg",
  "holders",
  "qty",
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
  "top10",
  "hhi",
  "accumStreak",
  "name",
] as const;
export type CompanyScreenerSort = (typeof SCREENER_SORTS)[number];

export type ScreenerFilters = {
  q: string;
  minHolders?: number;
  maxHolders?: number;
  minQty?: number;
  maxQty?: number;
  minHolderChgPct?: number;
  maxHolderChgPct?: number;
  minAccumulators?: number;
  minAccumulatorPct?: number;
  minReducers?: number;
  minLargeHolderChanges?: number;
  minLargeHolderReductions?: number;
  minLargeHolderExits?: number;
  minExitRate?: number;
  minExitMultiple?: number;
  minDeclineStreak?: number;
  minRetentionRate?: number;
  maxChurnRate?: number;
  maxAbsHolderChgPct?: number;
  maxAbsTop10ChgPp?: number;
  maxTop10ChgPp?: number;
  minActivity?: number;
  minCdslPct?: number;
  maxCdslPct?: number;
  minNsdlPct?: number;
  maxNsdlPct?: number;
  minTopStatePct?: number;
  maxTopStatePct?: number;
  minAnomaly?: boolean;
  minAccumStreak?: number;
  referenceIsin?: string;
  minSharedHoldersWith?: number;
};

export type ScreenerPreset = {
  id: string;
  label: string;
  hint: string;
  sort: CompanyScreenerSort;
  dir: "asc" | "desc";
  filters: ScreenerFilters;
};

export const SCREENER_PRESETS: ScreenerPreset[] = [
  {
    id: "growth",
    label: "Growth",
    hint: "Active holder count rose over the period",
    sort: "holderChg",
    dir: "desc",
    filters: { q: "", minHolderChgPct: 5 },
  },
  {
    id: "decline",
    label: "Decline",
    hint: "Holder count fell over the period",
    sort: "holderChg",
    dir: "asc",
    filters: { q: "", maxHolderChgPct: -5 },
  },
  {
    id: "accumulation",
    label: "Accumulation",
    hint: "Many existing holders increased their positions",
    sort: "accumulators",
    dir: "desc",
    filters: { q: "", minAccumulators: 5, minAccumulatorPct: 10 },
  },
  {
    id: "large-holder",
    label: "Large-holder activity",
    hint: "Top holders changed materially",
    sort: "largeHolder",
    dir: "desc",
    filters: { q: "", minLargeHolderChanges: 1 },
  },
  {
    id: "exit-heavy",
    label: "Exit-heavy",
    hint: "Exit rate high versus the company's own history",
    sort: "exitMultiple",
    dir: "desc",
    filters: { q: "", minExitRate: 10, minExitMultiple: 1.5 },
  },
  {
    id: "stable",
    label: "Stable",
    hint: "High retention, low churn, little concentration drift",
    sort: "retention",
    dir: "desc",
    filters: {
      q: "",
      minRetentionRate: 90,
      maxChurnRate: 10,
      maxAbsHolderChgPct: 5,
    },
  },
  {
    id: "active",
    label: "Most active",
    hint: "Most entries, exits and material holding changes",
    sort: "activity",
    dir: "desc",
    filters: { q: "", minActivity: 10 },
  },
];

export type CompanyScreenerRow = {
  isin: string;
  company_name: string | null;
  holders_from: number | null;
  holders_to: number;
  holder_chg_pct: number | null;
  entries: number | null;
  exits: number | null;
  retained: number | null;
  accumulators: number | null;
  reducers: number | null;
  accumulator_pct: number | null;
  retention_rate: number | null;
  churn_rate: number | null;
  exit_rate: number | null;
  exit_multiple: number | null;
  baseline_pairs: number | null;
  decline_streak: number | null;
  activity: number | null;
  large_holder_changes: number | null;
  large_holder_increases: number | null;
  large_holder_reductions: number | null;
  large_holder_exits: number | null;
  large_holder_qty_delta: number | null;
  top10_pct: number | null;
  top10_chg_pp: number | null;
  top25_pct: number | null;
  top50_pct: number | null;
  top100_pct: number | null;
  hhi: number | null;
  hhi_chg: number | null;
  gini: number | null;
  qty_from: number | null;
  qty_to: number | null;
  qty_chg_pct: number | null;
  cdsl_pct: number | null;
  nsdl_pct: number | null;
  top_state_pct: number | null;
  anomaly: boolean | null;
  accum_streak: number | null;
};

export type CompanyScreenerResult = {
  from: string;
  to: string;
  comparison: boolean;
  rows: CompanyScreenerRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: CompanyScreenerSort;
  dir: "asc" | "desc";
};

export type ResolvedScreenerPeriod = {
  from: string;
  to: string;
  label: string;
  comparison: boolean;
};

const PERIOD_LABELS: Record<Exclude<ScreenerPeriodId, "custom">, string> = {
  latest: "Latest pair",
  "1w": "1 week",
  "4w": "4 weeks",
  "12w": "12 weeks",
  "26w": "26 weeks",
  "52w": "52 weeks",
};

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export async function screenerDates(): Promise<string[]> {
  const rows = await query<{ benpos_date: string }>(
    "SELECT DISTINCT benpos_date FROM company_ownership ORDER BY benpos_date DESC",
    600_000
  );
  return rows.map((r) => String(r.benpos_date));
}

/**
 * Resolve the requested period against observed snapshot dates. The nearest
 * observed date on or before the target is used, so a "4 week" request never
 * silently compares against a date that does not exist.
 */
export function resolveScreenerPeriod(
  dates: string[],
  period: string,
  from?: string,
  to?: string
): ResolvedScreenerPeriod | null {
  if (!dates.length) return null;
  const sorted = Array.from(new Set(dates)).sort().reverse();
  const requestedTo =
    period === "custom" && to && sorted.includes(to) ? to : sorted[0];
  const upTo = sorted.filter((d) => d <= requestedTo);
  const earliest = upTo.length ? upTo[upTo.length - 1] : requestedTo;

  if (period === "custom") {
    const requestedFrom = from && sorted.includes(from) ? from : "";
    const resolvedFrom = requestedFrom && requestedFrom < requestedTo ? requestedFrom : earliest;
    return {
      from: resolvedFrom,
      to: requestedTo,
      label: "Custom",
      comparison: resolvedFrom < requestedTo,
    };
  }

  const id: Exclude<ScreenerPeriodId, "custom"> =
    (SCREENER_PERIODS as readonly string[]).includes(period) && period !== "custom"
      ? (period as Exclude<ScreenerPeriodId, "custom">)
      : "latest";

  if (id === "latest") {
    const previous = upTo.find((d) => d < requestedTo) ?? requestedTo;
    return {
      from: previous,
      to: requestedTo,
      label: PERIOD_LABELS.latest,
      comparison: previous < requestedTo,
    };
  }

  const weeks = Number(id.slice(0, -1));
  const target = shiftDate(requestedTo, -weeks * 7);
  const matched = upTo.find((d) => d <= target) ?? earliest;
  return {
    from: matched,
    to: requestedTo,
    label: PERIOD_LABELS[id],
    comparison: matched < requestedTo,
  };
}

/* -------------------------------------------------------------------------- */
/* SQL                                                                        */
/* -------------------------------------------------------------------------- */

const SORT_SQL: Record<CompanyScreenerSort, string> = {
  holderChg: "m.holder_chg_pct",
  holders: "m.holders_to",
  qty: "m.qty_to",
  entries: "m.entries",
  exits: "m.exits",
  accumulators: "m.accumulators",
  reducers: "m.reducers",
  activity: "m.activity",
  exitRate: "m.exit_rate",
  exitMultiple: "m.exit_multiple",
  declineStreak: "m.decline_streak",
  retention: "m.retention_rate",
  churn: "m.churn_rate",
  largeHolder: "m.large_holder_changes",
  top10: "m.top10_pct",
  hhi: "m.hhi",
  accumStreak: "m.accum_streak",
  name: "m.company_name",
};

const COMPARISON_SORTS = new Set<CompanyScreenerSort>([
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
]);

function finite(value: number | undefined): number | null {
  if (value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function numClause(parts: string[], expr: string, op: string, value: number | undefined): void {
  const n = finite(value);
  if (n !== null) parts.push(`${expr} ${op} ${n}`);
}

function whereSql(filters: ScreenerFilters, comparison: boolean): string {
  const parts: string[] = [];
  const q = filters.q.trim();
  if (q) {
    const needle = `%${esc(q.toLowerCase())}%`;
    parts.push(
      `(LOWER(COALESCE(m.company_name, '')) LIKE '${needle}' OR LOWER(m.isin) LIKE '${needle}')`
    );
  }

  numClause(parts, "m.holders_to", ">=", filters.minHolders);
  numClause(parts, "m.holders_to", "<=", filters.maxHolders);
  numClause(parts, "m.qty_to", ">=", filters.minQty);
  numClause(parts, "m.qty_to", "<=", filters.maxQty);

  if (comparison) {
    numClause(parts, "m.holder_chg_pct", ">=", filters.minHolderChgPct);
    numClause(parts, "m.holder_chg_pct", "<=", filters.maxHolderChgPct);
    numClause(parts, "m.accumulators", ">=", filters.minAccumulators);
    numClause(parts, "m.accumulator_pct", ">=", filters.minAccumulatorPct);
    numClause(parts, "m.reducers", ">=", filters.minReducers);
    numClause(parts, "m.large_holder_changes", ">=", filters.minLargeHolderChanges);
    numClause(parts, "m.large_holder_reductions", ">=", filters.minLargeHolderReductions);
    numClause(parts, "m.large_holder_exits", ">=", filters.minLargeHolderExits);
    numClause(parts, "m.exit_rate", ">=", filters.minExitRate);
    numClause(parts, "m.exit_multiple", ">=", filters.minExitMultiple);
    numClause(parts, "m.decline_streak", ">=", filters.minDeclineStreak);
    numClause(parts, "m.retention_rate", ">=", filters.minRetentionRate);
    numClause(parts, "m.churn_rate", "<=", filters.maxChurnRate);
    numClause(parts, "ABS(m.holder_chg_pct)", "<=", filters.maxAbsHolderChgPct);
    numClause(parts, "ABS(m.top10_chg_pp)", "<=", filters.maxAbsTop10ChgPp);
    numClause(parts, "m.activity", ">=", filters.minActivity);
    numClause(parts, "m.top10_chg_pp", "<=", filters.maxTop10ChgPp);
  }

  if (!comparison) {
    numClause(parts, "m.cdsl_pct", ">=", filters.minCdslPct);
    numClause(parts, "m.cdsl_pct", "<=", filters.maxCdslPct);
    numClause(parts, "m.nsdl_pct", ">=", filters.minNsdlPct);
    numClause(parts, "m.nsdl_pct", "<=", filters.maxNsdlPct);
    numClause(parts, "m.top_state_pct", ">=", filters.minTopStatePct);
    numClause(parts, "m.top_state_pct", "<=", filters.maxTopStatePct);
    numClause(parts, "m.accum_streak", ">=", filters.minAccumStreak);
    if (filters.minAnomaly) parts.push("m.anomaly = TRUE");
    if (filters.referenceIsin) {
      parts.push(`m.isin <> '${esc(filters.referenceIsin)}'`);
    }
    if (filters.minSharedHoldersWith !== undefined && filters.referenceIsin) {
      parts.push(`m.shared_holders_with >= ${Math.floor(filters.minSharedHoldersWith)}`);
    }
  }

  return parts.length ? `WHERE ${parts.join(" AND ")}` : "";
}

function comparisonCtes(
  from: string,
  to: string,
  material: number,
  topN: number,
  referenceIsin?: string
): string {
  return `
  from_snap AS (
    SELECT isin, investor_key, qty_adj
    FROM holdings_snapshot
    WHERE benpos_date = DATE '${esc(from)}' AND is_active = TRUE AND qty_adj > 0
  ),
  to_snap AS (
    SELECT isin, investor_key, qty_adj
    FROM holdings_snapshot
    WHERE benpos_date = DATE '${esc(to)}' AND is_active = TRUE AND qty_adj > 0
  ),
  pair AS (
    SELECT COALESCE(f.isin, t.isin) AS isin,
           COALESCE(f.investor_key, t.investor_key) AS investor_key,
           f.qty_adj AS from_qty,
           t.qty_adj AS to_qty
    FROM from_snap f
    FULL OUTER JOIN to_snap t
      ON f.isin = t.isin AND f.investor_key = t.investor_key
  ),
  pair_metrics AS (
    SELECT isin,
      CAST(COUNT(*) FILTER (WHERE from_qty IS NOT NULL) AS BIGINT) AS holders_from,
      CAST(COUNT(*) FILTER (WHERE to_qty IS NOT NULL) AS BIGINT) AS holders_to,
      CAST(COUNT(*) FILTER (WHERE from_qty IS NULL) AS BIGINT) AS entries,
      CAST(COUNT(*) FILTER (WHERE from_qty IS NOT NULL AND to_qty IS NULL) AS BIGINT) AS exits,
      CAST(COUNT(*) FILTER (WHERE from_qty IS NOT NULL AND to_qty IS NOT NULL) AS BIGINT) AS retained,
      CAST(COUNT(*) FILTER (
        WHERE from_qty IS NOT NULL AND to_qty IS NOT NULL
          AND (to_qty - from_qty) * 100.0 / from_qty >= ${material}
      ) AS BIGINT) AS accumulators,
      CAST(COUNT(*) FILTER (
        WHERE from_qty IS NOT NULL AND to_qty IS NOT NULL
          AND (to_qty - from_qty) * 100.0 / from_qty <= -${material}
      ) AS BIGINT) AS reducers,
      CAST(SUM(from_qty) FILTER (WHERE from_qty IS NOT NULL) AS DOUBLE) AS qty_from,
      CAST(SUM(to_qty) FILTER (WHERE to_qty IS NOT NULL) AS DOUBLE) AS qty_to
    FROM pair
    GROUP BY isin
  ),
  ranked AS (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY isin ORDER BY from_qty DESC, investor_key) AS rn
    FROM pair
    WHERE from_qty IS NOT NULL
  ),
  large_holders AS (
    SELECT isin,
      CAST(COUNT(*) FILTER (WHERE to_qty IS NULL) AS BIGINT) AS lh_exits,
      CAST(COUNT(*) FILTER (
        WHERE to_qty IS NOT NULL AND (to_qty - from_qty) * 100.0 / from_qty >= ${material}
      ) AS BIGINT) AS lh_increases,
      CAST(COUNT(*) FILTER (
        WHERE to_qty IS NOT NULL AND (to_qty - from_qty) * 100.0 / from_qty <= -${material}
      ) AS BIGINT) AS lh_reductions,
      CAST(SUM(COALESCE(to_qty, 0) - from_qty) AS DOUBLE) AS lh_qty_delta
    FROM ranked
    WHERE rn <= ${topN}
    GROUP BY isin
  ),
  current AS (
    SELECT * FROM company_ownership
    WHERE benpos_date = DATE '${esc(to)}' AND active_holder_count > 0
  ),
  base AS (
    SELECT * FROM company_ownership
    WHERE benpos_date = DATE '${esc(from)}' AND active_holder_count > 0
  ),
  company_dates AS (
    SELECT isin, benpos_date,
      LEAD(benpos_date) OVER (PARTITION BY isin ORDER BY benpos_date) AS next_date
    FROM (
      SELECT DISTINCT isin, benpos_date
      FROM holdings_snapshot
      WHERE benpos_date <= DATE '${esc(from)}'
    ) d
  ),
  hist_snap AS (
    SELECT isin, benpos_date, investor_key,
      LEAD(benpos_date) OVER (PARTITION BY isin, investor_key ORDER BY benpos_date) AS next_date
    FROM holdings_snapshot
    WHERE is_active = TRUE AND qty_adj > 0 AND benpos_date <= DATE '${esc(from)}'
  ),
  prior_pairs AS (
    SELECT cd.isin,
      CAST(COUNT(*) AS BIGINT) AS holders_from,
      CAST(COUNT(*) FILTER (WHERE h.next_date IS NULL OR h.next_date > cd.next_date) AS BIGINT) AS exits
    FROM company_dates cd
    JOIN hist_snap h ON h.isin = cd.isin AND h.benpos_date = cd.benpos_date
    WHERE cd.next_date IS NOT NULL AND cd.next_date <= DATE '${esc(from)}'
    GROUP BY cd.isin, cd.benpos_date, cd.next_date
  ),
  exit_baseline AS (
    SELECT isin,
      CAST(MEDIAN(exits * 100.0 / NULLIF(holders_from, 0)) AS DOUBLE) AS median_exit_rate,
      CAST(COUNT(*) AS BIGINT) AS baseline_pairs
    FROM prior_pairs
    GROUP BY isin
  ),
  decline_marks AS (
    SELECT isin, benpos_date, active_holder_count,
      LAG(active_holder_count) OVER (PARTITION BY isin ORDER BY benpos_date) AS prev_holders
    FROM company_ownership
    WHERE benpos_date <= DATE '${esc(to)}'
  ),
  decline_seq AS (
    SELECT isin, active_holder_count, prev_holders,
      ROW_NUMBER() OVER (PARTITION BY isin ORDER BY benpos_date DESC) AS rn
    FROM decline_marks
  ),
  decline_streak AS (
    SELECT isin, CAST(COALESCE(MIN(rn) - 1, MAX(rn)) AS BIGINT) AS decline_streak
    FROM decline_seq
    WHERE prev_holders IS NULL OR active_holder_count >= prev_holders
    GROUP BY isin
  ),
  company_stats_to AS (
    SELECT isin,
      CAST(cdsl_holders AS DOUBLE) / NULLIF(holder_count, 0) AS cdsl_pct,
      CAST(nsdl_holders AS DOUBLE) / NULLIF(holder_count, 0) AS nsdl_pct
    FROM company_stats
    WHERE benpos_date = DATE '${esc(to)}'
  ),
  geo_state AS (
    SELECT s.isin, unnest(string_split(s.states, '+')) AS state_norm
    FROM holdings_screener s
    WHERE s.benpos_date = (SELECT MAX(benpos_date) FROM holdings_screener)
  ),
  geo_agg AS (
    SELECT isin, state_norm, COUNT(*) AS state_cnt
    FROM geo_state
    GROUP BY isin, state_norm
  ),
  geo_total AS (
    SELECT isin, COUNT(*) AS total_holders
    FROM holdings_screener
    WHERE benpos_date = (SELECT MAX(benpos_date) FROM holdings_screener)
    GROUP BY isin
  ),
  geo_concentration AS (
    SELECT g.isin,
      CAST(MAX(g.state_cnt * 100.0 / NULLIF(t.total_holders, 0)) AS DOUBLE) AS top_state_pct
    FROM geo_agg g
    JOIN geo_total t ON t.isin = g.isin
    GROUP BY g.isin
  ),
  company_anomaly_to AS (
    SELECT isin, TRUE AS anomaly
    FROM company_signals
    WHERE benpos_date = DATE '${esc(to)}' AND signal_type = 'company_anomaly'
  ),
  accum_streak_cte AS (
    SELECT isin,
      CAST(COALESCE(MIN(rn) - 1, MAX(rn)) AS BIGINT) AS accum_streak
    FROM decline_seq
    WHERE prev_holders IS NULL OR active_holder_count > prev_holders
    GROUP BY isin
  ),
  ${referenceIsin ? `shared_holders_cte AS (
    SELECT b.isin,
      CAST(COUNT(*) AS BIGINT) AS shared_holders_with
    FROM holdings_snapshot b
    WHERE b.benpos_date = DATE '${esc(to)}' AND b.is_active = TRUE AND b.qty_adj > 0
      AND EXISTS (
        SELECT 1 FROM holdings_snapshot r
        WHERE r.benpos_date = DATE '${esc(to)}' AND r.is_active = TRUE AND r.qty_adj > 0
          AND r.isin = '${esc(referenceIsin)}' AND r.investor_key = b.investor_key
      )
    GROUP BY b.isin
  ),` : ``}
  `;
}

function comparisonMetrics(referenceIsin?: string): string {
  return `
  metrics AS (
    SELECT
      b.isin,
      COALESCE(c.company_name, b.company_name) AS company_name,
      CAST(COALESCE(c.active_holder_count, 0) AS BIGINT) AS holders_to,
      CAST(b.active_holder_count AS BIGINT) AS holders_from,
      CAST(
        (COALESCE(c.active_holder_count, 0) - b.active_holder_count) * 100.0
        / NULLIF(b.active_holder_count, 0) AS DOUBLE
      ) AS holder_chg_pct,
      p.entries,
      p.exits,
      p.retained,
      p.accumulators,
      p.reducers,
      CAST(p.accumulators * 100.0 / NULLIF(b.active_holder_count, 0) AS DOUBLE) AS accumulator_pct,
      CAST(p.retained * 100.0 / NULLIF(b.active_holder_count, 0) AS DOUBLE) AS retention_rate,
      CAST(p.exits * 100.0 / NULLIF(b.active_holder_count, 0) AS DOUBLE) AS churn_rate,
      CAST(p.exits * 100.0 / NULLIF(b.active_holder_count, 0) AS DOUBLE) AS exit_rate,
      CAST(
        (p.exits * 100.0 / NULLIF(b.active_holder_count, 0))
        / NULLIF(eb.median_exit_rate, 0) AS DOUBLE
      ) AS exit_multiple,
      COALESCE(eb.baseline_pairs, 0) AS baseline_pairs,
      CAST(
        CASE
          WHEN c.active_holder_count IS NULL THEN COALESCE(ds.decline_streak, 0) + 1
          ELSE COALESCE(ds.decline_streak, 0)
        END AS BIGINT
      ) AS decline_streak,
      CAST(
        COALESCE(p.entries, 0) + COALESCE(p.exits, 0)
        + COALESCE(p.accumulators, 0) + COALESCE(p.reducers, 0) AS BIGINT
      ) AS activity,
      CAST(COALESCE(l.lh_exits, 0) + COALESCE(l.lh_increases, 0)
        + COALESCE(l.lh_reductions, 0) AS BIGINT) AS large_holder_changes,
      COALESCE(l.lh_increases, 0) AS large_holder_increases,
      COALESCE(l.lh_reductions, 0) AS large_holder_reductions,
      COALESCE(l.lh_exits, 0) AS large_holder_exits,
      CAST(l.lh_qty_delta AS DOUBLE) AS large_holder_qty_delta,
      CAST(COALESCE(c.total_qty_adj, 0) AS DOUBLE) AS qty_to,
      CAST(p.qty_from AS DOUBLE) AS qty_from,
      CAST(
        (COALESCE(c.total_qty_adj, 0) - p.qty_from) * 100.0 / NULLIF(p.qty_from, 0) AS DOUBLE
      ) AS qty_chg_pct,
      CAST(COALESCE(c.top10_pct, 0) AS DOUBLE) AS top10_pct,
      CAST(COALESCE(c.top10_pct, 0) - b.top10_pct AS DOUBLE) AS top10_chg_pp,
      CAST(COALESCE(c.top25_pct, 0) AS DOUBLE) AS top25_pct,
      CAST(COALESCE(c.top50_pct, 0) AS DOUBLE) AS top50_pct,
      CAST(COALESCE(c.top100_pct, 0) AS DOUBLE) AS top100_pct,
      CAST(COALESCE(c.hhi, 0) AS DOUBLE) AS hhi,
      CAST(COALESCE(c.hhi, 0) - b.hhi AS DOUBLE) AS hhi_chg,
      CAST(COALESCE(c.gini, 0) AS DOUBLE) AS gini,
      CAST(COALESCE(cs.cdsl_pct, 0) AS DOUBLE) AS cdsl_pct,
      CAST(COALESCE(cs.nsdl_pct, 0) AS DOUBLE) AS nsdl_pct,
      CAST(COALESCE(gc.top_state_pct, 0) AS DOUBLE) AS top_state_pct,
      CAST(COALESCE(ca.anomaly, FALSE) AS BOOLEAN) AS anomaly,
      CAST(COALESCE(as_.accum_streak, 0) AS BIGINT) AS accum_streak,
      CAST(COALESCE(sh.shared_holders_with, 0) AS BIGINT) AS shared_holders_with
    FROM base b
    LEFT JOIN current c ON c.isin = b.isin
    LEFT JOIN pair_metrics p ON p.isin = b.isin
    LEFT JOIN large_holders l ON l.isin = b.isin
    LEFT JOIN exit_baseline eb ON eb.isin = b.isin
    LEFT JOIN decline_streak ds ON ds.isin = b.isin
    LEFT JOIN company_stats_to cs ON cs.isin = b.isin
    LEFT JOIN geo_concentration gc ON gc.isin = b.isin
    LEFT JOIN company_anomaly_to ca ON ca.isin = b.isin
    LEFT JOIN accum_streak_cte as_ ON as_.isin = b.isin
    ${referenceIsin ? `LEFT JOIN shared_holders_cte sh ON sh.isin = b.isin` : ``}
  )`;
}

function staticMetrics(to: string, referenceIsin?: string): string {
  return `
  current AS (
    SELECT * FROM company_ownership
    WHERE benpos_date = DATE '${esc(to)}' AND active_holder_count > 0
  ),
  company_stats_to AS (
    SELECT isin,
      CAST(cdsl_holders AS DOUBLE) / NULLIF(holder_count, 0) AS cdsl_pct,
      CAST(nsdl_holders AS DOUBLE) / NULLIF(holder_count, 0) AS nsdl_pct
    FROM company_stats
    WHERE benpos_date = DATE '${esc(to)}'
  ),
  geo_state AS (
    SELECT s.isin, unnest(string_split(s.states, '+')) AS state_norm
    FROM holdings_screener s
    WHERE s.benpos_date = (SELECT MAX(benpos_date) FROM holdings_screener)
  ),
  geo_agg AS (
    SELECT isin, state_norm, COUNT(*) AS state_cnt
    FROM geo_state
    GROUP BY isin, state_norm
  ),
  geo_total AS (
    SELECT isin, COUNT(*) AS total_holders
    FROM holdings_screener
    WHERE benpos_date = (SELECT MAX(benpos_date) FROM holdings_screener)
    GROUP BY isin
  ),
  geo_concentration AS (
    SELECT g.isin,
      CAST(MAX(g.state_cnt * 100.0 / NULLIF(t.total_holders, 0)) AS DOUBLE) AS top_state_pct
    FROM geo_agg g
    JOIN geo_total t ON t.isin = g.isin
    GROUP BY g.isin
  ),
  company_anomaly_to AS (
    SELECT isin, TRUE AS anomaly
    FROM company_signals
    WHERE benpos_date = DATE '${esc(to)}' AND signal_type = 'company_anomaly'
  ),
  accum_streak_cte AS (
    SELECT isin,
      CAST(COALESCE(MIN(rn) - 1, MAX(rn)) AS BIGINT) AS accum_streak
    FROM (
      SELECT isin, benpos_date, active_holder_count,
        LAG(active_holder_count) OVER (PARTITION BY isin ORDER BY benpos_date) AS prev_holders,
        ROW_NUMBER() OVER (PARTITION BY isin ORDER BY benpos_date DESC) AS rn
      FROM company_ownership
      WHERE benpos_date <= DATE '${esc(to)}'
    ) d
    WHERE prev_holders IS NULL OR active_holder_count > prev_holders
    GROUP BY isin
  ),
  ${referenceIsin ? `shared_holders_cte AS (
    SELECT b.isin,
      CAST(COUNT(*) AS BIGINT) AS shared_holders_with
    FROM holdings_snapshot b
    WHERE b.benpos_date = DATE '${esc(to)}' AND b.is_active = TRUE AND b.qty_adj > 0
      AND EXISTS (
        SELECT 1 FROM holdings_snapshot r
        WHERE r.benpos_date = DATE '${esc(to)}' AND r.is_active = TRUE AND r.qty_adj > 0
          AND r.isin = '${esc(referenceIsin)}' AND r.investor_key = b.investor_key
      )
    GROUP BY b.isin
  ),` : ``}
  metrics AS (
    SELECT
      c.isin,
      c.company_name,
      CAST(c.active_holder_count AS BIGINT) AS holders_to,
      CAST(NULL AS BIGINT) AS holders_from,
      CAST(NULL AS DOUBLE) AS holder_chg_pct,
      CAST(NULL AS BIGINT) AS entries,
      CAST(NULL AS BIGINT) AS exits,
      CAST(NULL AS BIGINT) AS retained,
      CAST(NULL AS BIGINT) AS accumulators,
      CAST(NULL AS BIGINT) AS reducers,
      CAST(NULL AS DOUBLE) AS accumulator_pct,
      CAST(NULL AS DOUBLE) AS retention_rate,
      CAST(NULL AS DOUBLE) AS churn_rate,
      CAST(NULL AS DOUBLE) AS exit_rate,
      CAST(NULL AS DOUBLE) AS exit_multiple,
      CAST(0 AS BIGINT) AS baseline_pairs,
      CAST(NULL AS BIGINT) AS decline_streak,
      CAST(NULL AS BIGINT) AS activity,
      CAST(NULL AS BIGINT) AS large_holder_changes,
      CAST(NULL AS BIGINT) AS large_holder_increases,
      CAST(NULL AS BIGINT) AS large_holder_reductions,
      CAST(NULL AS BIGINT) AS large_holder_exits,
      CAST(NULL AS DOUBLE) AS large_holder_qty_delta,
      CAST(c.total_qty_adj AS DOUBLE) AS qty_to,
      CAST(NULL AS DOUBLE) AS qty_from,
      CAST(NULL AS DOUBLE) AS qty_chg_pct,
      CAST(c.top10_pct AS DOUBLE) AS top10_pct,
      CAST(NULL AS DOUBLE) AS top10_chg_pp,
      CAST(c.top25_pct AS DOUBLE) AS top25_pct,
      CAST(c.top50_pct AS DOUBLE) AS top50_pct,
      CAST(c.top100_pct AS DOUBLE) AS top100_pct,
      CAST(c.hhi AS DOUBLE) AS hhi,
      CAST(NULL AS DOUBLE) AS hhi_chg,
      CAST(c.gini AS DOUBLE) AS gini,
      CAST(COALESCE(cs.cdsl_pct, 0) AS DOUBLE) AS cdsl_pct,
      CAST(COALESCE(cs.nsdl_pct, 0) AS DOUBLE) AS nsdl_pct,
      CAST(COALESCE(gc.top_state_pct, 0) AS DOUBLE) AS top_state_pct,
      CAST(COALESCE(ca.anomaly, FALSE) AS BOOLEAN) AS anomaly,
      CAST(COALESCE(as_.accum_streak, 0) AS BIGINT) AS accum_streak,
      CAST(COALESCE(sh.shared_holders_with, 0) AS BIGINT) AS shared_holders_with
    FROM current c
    LEFT JOIN company_stats_to cs ON cs.isin = c.isin
    LEFT JOIN geo_concentration gc ON gc.isin = c.isin
    LEFT JOIN company_anomaly_to ca ON ca.isin = c.isin
    LEFT JOIN accum_streak_cte as_ ON as_.isin = c.isin
    ${referenceIsin ? `LEFT JOIN shared_holders_cte sh ON sh.isin = c.isin` : ``}
  )`;
}

function buildScreenerSql(opts: {
  from: string;
  to: string;
  comparison: boolean;
  filters: ScreenerFilters;
  topN: number;
  materialPct: number;
  sort: CompanyScreenerSort;
  dir: "asc" | "desc";
  page: number;
  pageSize: number;
}): string {
  const material = Math.max(0.01, Number(opts.materialPct) || 5);
  const topN = (SCREENER_TOP_N as readonly number[]).includes(opts.topN) ? opts.topN : 10;
  const sort = !opts.comparison && COMPARISON_SORTS.has(opts.sort) ? "holders" : opts.sort;
  const dir = opts.dir === "asc" ? "ASC" : "DESC";
  const offset = (opts.page - 1) * opts.pageSize;
  const ctes = opts.comparison
    ? comparisonCtes(opts.from, opts.to, material, topN, opts.filters.referenceIsin) + "," + comparisonMetrics(opts.filters.referenceIsin)
    : staticMetrics(opts.to, opts.filters.referenceIsin);
  const where = whereSql(opts.filters, opts.comparison);

  return `
WITH ${ctes}
SELECT m.*, CAST(COUNT(*) OVER () AS BIGINT) AS total_count
FROM metrics m
${where}
ORDER BY ${SORT_SQL[sort]} ${dir} NULLS LAST, m.isin
LIMIT ${opts.pageSize} OFFSET ${offset}`;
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

function rowFrom(raw: Record<string, unknown>): CompanyScreenerRow {
  return {
    isin: String(raw.isin ?? ""),
    company_name:
      raw.company_name === null || raw.company_name === undefined
        ? null
        : String(raw.company_name),
    holders_from: asNullableNumber(raw.holders_from),
    holders_to: asNumber(raw.holders_to),
    holder_chg_pct: asNullableNumber(raw.holder_chg_pct),
    entries: asNullableNumber(raw.entries),
    exits: asNullableNumber(raw.exits),
    retained: asNullableNumber(raw.retained),
    accumulators: asNullableNumber(raw.accumulators),
    reducers: asNullableNumber(raw.reducers),
    accumulator_pct: asNullableNumber(raw.accumulator_pct),
    retention_rate: asNullableNumber(raw.retention_rate),
    churn_rate: asNullableNumber(raw.churn_rate),
    exit_rate: asNullableNumber(raw.exit_rate),
    exit_multiple: asNullableNumber(raw.exit_multiple),
    baseline_pairs: asNullableNumber(raw.baseline_pairs),
    decline_streak: asNullableNumber(raw.decline_streak),
    activity: asNullableNumber(raw.activity),
    large_holder_changes: asNullableNumber(raw.large_holder_changes),
    large_holder_increases: asNullableNumber(raw.large_holder_increases),
    large_holder_reductions: asNullableNumber(raw.large_holder_reductions),
    large_holder_exits: asNullableNumber(raw.large_holder_exits),
    large_holder_qty_delta: asNullableNumber(raw.large_holder_qty_delta),
    top10_pct: asNullableNumber(raw.top10_pct),
    top10_chg_pp: asNullableNumber(raw.top10_chg_pp),
    top25_pct: asNullableNumber(raw.top25_pct),
    top50_pct: asNullableNumber(raw.top50_pct),
    top100_pct: asNullableNumber(raw.top100_pct),
    hhi: asNullableNumber(raw.hhi),
    hhi_chg: asNullableNumber(raw.hhi_chg),
    gini: asNullableNumber(raw.gini),
    qty_from: asNullableNumber(raw.qty_from),
    qty_to: asNullableNumber(raw.qty_to),
    qty_chg_pct: asNullableNumber(raw.qty_chg_pct),
    cdsl_pct: asNullableNumber(raw.cdsl_pct),
    nsdl_pct: asNullableNumber(raw.nsdl_pct),
    top_state_pct: asNullableNumber(raw.top_state_pct),
    anomaly: raw.anomaly === null || raw.anomaly === undefined ? null : Boolean(raw.anomaly),
    accum_streak: asNullableNumber(raw.accum_streak),
  };
}

export async function companyScreener(opts: {
  from: string;
  to: string;
  filters: ScreenerFilters;
  topN?: number;
  materialPct?: number;
  sort?: CompanyScreenerSort;
  dir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
}): Promise<CompanyScreenerResult> {
  const comparison = isIsoDate(opts.from) && isIsoDate(opts.to) && opts.from < opts.to;
  const sort: CompanyScreenerSort = (SCREENER_SORTS as readonly string[]).includes(
    opts.sort ?? ""
  )
    ? (opts.sort as CompanyScreenerSort)
    : "holderChg";
  const dir: "asc" | "desc" = opts.dir === "asc" ? "asc" : "desc";
  const page = Math.max(1, Math.floor(Number(opts.page) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(opts.pageSize) || 50)));

  const rows = await query<Record<string, unknown>>(
    buildScreenerSql({
      from: opts.from,
      to: opts.to,
      comparison,
      filters: opts.filters,
      topN: opts.topN ?? 10,
      materialPct: opts.materialPct ?? 5,
      sort,
      dir,
      page,
      pageSize,
    })
  );

  const total = rows.length ? asNumber(rows[0].total_count) : 0;
  return {
    from: opts.from,
    to: opts.to,
    comparison,
    rows: rows.map(rowFrom),
    total,
    page,
    pageSize,
    sort: !comparison && COMPARISON_SORTS.has(sort) ? "holders" : sort,
    dir,
  };
}

/* -------------------------------------------------------------------------- */
/* Shareholder screener: investor-characteristic filters over the investor universe */
/* -------------------------------------------------------------------------- */

export type ShareholderScreenerFilters = {
  q: string;
  isin?: string[];
  sector?: string[];
  depository?: string[];
  state?: string[];
  minCompanies?: number;
  maxCompanies?: number;
  minHistoricalCompanies?: number;
  firstSeenFrom?: string;
  firstSeenTo?: string;
  lastSeenFrom?: string;
  lastSeenTo?: string;
  minAccumStreak?: number;
  minDurationDays?: number;
  minTotalQty?: number;
  maxTotalQty?: number;
  confidence?: string[];
  keyType?: string[];
  sort?: string;
  dir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

export type ShareholderScreenerRow = {
  investor_key: string;
  holder: string | null;
  companies_held: number;
  historical_companies: number | null;
  total_qty: number;
  top_sector: string | null;
  depository: string | null;
  states: string | null;
  first_seen: string | null;
  last_seen: string | null;
  accum_streak: number | null;
  min_duration_days: number | null;
  identity_confidence: string | null;
  key_type: string | null;
};

export type ShareholderScreenerResult = {
  date: string;
  rows: ShareholderScreenerRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: string;
  dir: "asc" | "desc";
};

function shareholderWhereSql(filters: ShareholderScreenerFilters): string {
  const parts: string[] = [];
  const q = filters.q.trim();
  if (q) {
    const needle = `%${esc(q.toLowerCase())}%`;
    parts.push(
      `(LOWER(COALESCE(i.holder, '')) LIKE '${needle}' OR LOWER(i.investor_key) LIKE '${needle}')`
    );
  }
  if (filters.isin?.length) {
    const list = filters.isin.map((v) => `'${esc(v)}'`).join(", ");
    parts.push(`i.isin IN (${list})`);
  }
  if (filters.sector?.length) {
    const list = filters.sector.map((v) => `'${esc(v)}'`).join(", ");
    parts.push(`EXISTS (SELECT 1 FROM company_meta cm WHERE cm.isin = i.isin AND COALESCE(NULLIF(TRIM(cm.sector), ''), 'Unclassified') IN (${list}))`);
  }
  if (filters.depository?.length) {
    const list = filters.depository.map((v) => `'${esc(v)}'`).join(", ");
    parts.push(`i.depository IN (${list})`);
  }
  if (filters.state?.length) {
    const list = filters.state.map((v) => `'${esc(v)}'`).join(", ");
    parts.push(`EXISTS (SELECT 1 FROM string_split(i.states, '+') s WHERE s.value IN (${list}))`);
  }
  numClause(parts, "i.companies_held", ">=", filters.minCompanies);
  numClause(parts, "i.companies_held", "<=", filters.maxCompanies);
  numClause(parts, "i.total_qty", ">=", filters.minTotalQty);
  numClause(parts, "i.total_qty", "<=", filters.maxTotalQty);
  numClause(parts, "i.min_duration_days", ">=", filters.minDurationDays);
  numClause(parts, "i.accum_streak", ">=", filters.minAccumStreak);

  return parts.length ? `WHERE ${parts.join(" AND ")}` : "";
}

export async function shareholderScreener(opts: {
  filters: ShareholderScreenerFilters;
  topN?: number;
  page?: number;
  pageSize?: number;
}): Promise<ShareholderScreenerResult> {
  const page = Math.max(1, Math.floor(Number(opts.page) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(opts.pageSize) || 50)));
  const offset = (page - 1) * pageSize;
  const sort =
    opts.filters.sort === "asc" || opts.filters.sort === "desc"
      ? opts.filters.sort
      : "companies_held";
  const dirAscDesc = opts.filters.dir === "asc" ? "asc" : "desc";
  const dirSql = dirAscDesc === "asc" ? "ASC" : "DESC";

  const dateRows = await query<{ d: string }>(
    "SELECT MAX(benpos_date) AS d FROM holdings_screener",
    600_000
  );
  const date = dateRows[0]?.d ?? "";

  const where = shareholderWhereSql(opts.filters);

  const sql = `
  WITH latest AS (
    SELECT MAX(benpos_date) AS d FROM holdings_screener
  ),
  base AS (
    SELECT investor_key, isin, holder, company_name, depository, accounts, total_qty,
           states, validation_flags, companies_held, identity_confidence, key_type
    FROM holdings_screener
    WHERE benpos_date = (SELECT d FROM latest)
  ),
  investor_agg AS (
    SELECT investor_key,
      MAX(holder) AS holder,
      COUNT(DISTINCT isin) AS companies_held,
      CAST(SUM(total_qty) AS DOUBLE) AS total_qty,
      MAX(identity_confidence) AS identity_confidence,
      MAX(key_type) AS key_type,
      STRING_AGG(DISTINCT depository, '+') AS depositories,
      STRING_AGG(DISTINCT states, '+') AS states
    FROM base
    GROUP BY investor_key
  ),
  investor_sector AS (
    SELECT b.investor_key,
      COALESCE(NULLIF(TRIM(cm.sector), ''), 'Unclassified') AS sector,
      COUNT(*) AS sector_companies
    FROM base b
    LEFT JOIN company_meta cm ON cm.isin = b.isin
    GROUP BY b.investor_key, cm.sector
  ),
  top_sector AS (
    SELECT investor_key, sector
    FROM (
      SELECT investor_key, sector,
        ROW_NUMBER() OVER (PARTITION BY investor_key ORDER BY sector_companies DESC, sector) AS rn
      FROM investor_sector
    )
    WHERE rn = 1
  ),
  history AS (
    SELECT investor_key,
      MIN(benpos_date) AS first_seen,
      MAX(benpos_date) AS last_seen,
      COUNT(DISTINCT isin) AS historical_companies,
      CAST(MIN(duration_days) AS BIGINT) AS min_duration_days,
      MAX(accum_streak) AS accum_streak
    FROM holdings_snapshot
    WHERE is_active = TRUE AND qty_adj > 0
    GROUP BY investor_key
  )
  SELECT ia.investor_key,
         ia.holder,
         ia.companies_held,
         h.historical_companies,
         ia.total_qty,
         ts.sector AS top_sector,
         ia.depositories AS depository,
         ia.states,
         h.first_seen,
         h.last_seen,
         h.accum_streak,
         h.min_duration_days,
         ia.identity_confidence,
         ia.key_type,
         COUNT(*) OVER() AS _total
  FROM investor_agg ia
  LEFT JOIN history h ON h.investor_key = ia.investor_key
  LEFT JOIN top_sector ts ON ts.investor_key = ia.investor_key
  ${where}
  ORDER BY
    CASE WHEN '${sort}' = 'companies_held' THEN ia.companies_held END ${dirSql},
    CASE WHEN '${sort}' = 'total_qty' THEN ia.total_qty END ${dirSql},
    CASE WHEN '${sort}' = 'holder' THEN ia.holder END ${dirSql},
    CASE WHEN '${sort}' = 'first_seen' THEN h.first_seen END ${dirSql},
    CASE WHEN '${sort}' = 'last_seen' THEN h.last_seen END ${dirSql},
    ia.investor_key ${dirAscDesc === "asc" ? "ASC" : "DESC"}
  LIMIT ${pageSize} OFFSET ${offset}
  `;

  const rows = await query<Record<string, unknown> & { _total?: unknown }>(sql, 600_000);
  let total = rows.length ? Number(rows[0]._total ?? 0) : 0;
  if (!rows.length && page > 1) {
    const countRows = await query<{ n: number }>(
      `WITH latest AS (SELECT MAX(benpos_date) AS d FROM holdings_screener),
       base AS (SELECT investor_key FROM holdings_screener WHERE benpos_date = (SELECT d FROM latest)),
       investor_agg AS (SELECT investor_key FROM base GROUP BY investor_key)
       SELECT COUNT(*) AS n FROM investor_agg ia ${where}`,
      600_000
    );
    total = countRows[0]?.n ?? 0;
  }

  return {
    date,
    rows: rows.map((r) => ({
      investor_key: String(r.investor_key ?? ""),
      holder: r.holder === null || r.holder === undefined ? null : String(r.holder),
      companies_held: asNumber(r.companies_held),
      historical_companies: asNullableNumber(r.historical_companies),
      total_qty: asNumber(r.total_qty),
      top_sector: r.top_sector === null || r.top_sector === undefined ? null : String(r.top_sector),
      depository: r.depository === null || r.depository === undefined ? null : String(r.depository),
      states: r.states === null || r.states === undefined ? null : String(r.states),
      first_seen: r.first_seen === null || r.first_seen === undefined ? null : String(r.first_seen),
      last_seen: r.last_seen === null || r.last_seen === undefined ? null : String(r.last_seen),
      accum_streak: asNullableNumber(r.accum_streak),
      min_duration_days: asNullableNumber(r.min_duration_days),
      identity_confidence: r.identity_confidence === null || r.identity_confidence === undefined ? null : String(r.identity_confidence),
      key_type: r.key_type === null || r.key_type === undefined ? null : String(r.key_type),
    })),
    total,
    page,
    pageSize,
    sort,
    dir: dirAscDesc,
  };
}
