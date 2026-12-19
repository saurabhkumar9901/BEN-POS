import { esc, query } from "./db";
import {
  COMPANY_SIGNAL_TYPES,
  INVESTOR_SIGNAL_TYPES,
  SIGNAL_TYPE_LABELS,
} from "./signals";

/* -------------------------------------------------------------------------- */
/* Intelligence Feed: weekly importance ranking across the whole universe     */
/* -------------------------------------------------------------------------- */

export const FEED_KINDS = ["all", "company", "investor"] as const;
export type FeedKind = (typeof FEED_KINDS)[number];
export type FeedItemKind = "company" | "investor";

/** Same materiality threshold as Watchlists: |delta_pct| >= 10. */
export const FEED_MATERIAL_CHANGE_PCT = 10;
export const FEED_DEFAULT_PAGE_SIZE = 25;
export const FEED_MAX_PAGE_SIZE = 100;
export const FEED_MAX_SIGNAL_BADGES = 8;

export const FEED_SIGNAL_TYPES = [
  ...COMPANY_SIGNAL_TYPES,
  ...INVESTOR_SIGNAL_TYPES,
] as const;

export const FEED_WEIGHTS = {
  company: {
    signals: 40,
    movement_breadth: 25,
    holder_shift: 15,
    qty_shift: 10,
    concentration_shift: 10,
  },
  investor: {
    signals: 40,
    activity_breadth: 35,
    materiality: 25,
  },
} as const;

export class FeedQueryError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "FeedQueryError";
  }
}

export type FeedPair = {
  from: string;
  to: string;
  gap_days: number;
};

export type FeedFactor = {
  key: string;
  label: string;
  weight_pct: number;
  raw: number;
  weighted: number;
};

export type FeedSignal = {
  signal_type: string;
  label: string;
  severity: string;
  score: number;
  window_weeks: number | null;
  explanation: string;
  isin: string | null;
  company_name: string | null;
};

export type FeedMovement = {
  isin: string;
  company_name: string | null;
  investor_key: string;
  holder: string | null;
  status: string;
  delta_pct: number | null;
  delta_qty_adj: number | null;
};

type FeedItemBase = {
  id: string;
  score: number;
  factors: FeedFactor[];
  signals: FeedSignal[];
  signal_count: number;
  max_severity: string | null;
  material_changes: number;
  activity_count: number;
  notable_movements: FeedMovement[];
};

export type FeedCompanyItem = FeedItemBase & {
  kind: "company";
  isin: string;
  company_name: string | null;
  holders_from: number | null;
  holders_to: number | null;
  holder_delta: number | null;
  qty_from: number | null;
  qty_to: number | null;
  qty_delta: number | null;
  hhi_from: number | null;
  hhi_to: number | null;
  hhi_delta: number | null;
  top10_from: number | null;
  top10_to: number | null;
  top10_delta_pp: number | null;
  entries: number;
  exits: number;
  accumulators: number;
  reducers: number;
  other_changes: number;
};

export type FeedInvestorItem = FeedItemBase & {
  kind: "investor";
  investor_key: string;
  holder: string | null;
  entries: number;
  exits: number;
  increases: number;
  reductions: number;
  max_abs_delta_pct: number;
};

export type FeedItem = FeedCompanyItem | FeedInvestorItem;

export type FeedResult = {
  view: "feed";
  from: string | null;
  to: string | null;
  gap_days: number | null;
  pairs: FeedPair[];
  snapshot_count: number;
  latest_date: string | null;
  limited_history: boolean;
  material_change_pct: number;
  weights: typeof FEED_WEIGHTS;
  filters: {
    kind: FeedKind;
    type: string;
    severity: string;
    q: string;
  };
  page: number;
  pageSize: number;
  total: number;
  top5: FeedItem[];
  rows: FeedItem[];
};

export type FeedOptions = {
  from?: string;
  to?: string;
  kind?: string;
  type?: string;
  severity?: string;
  q?: string;
  page?: number;
  pageSize?: number;
};

/* -------------------------------------------------------------------------- */
/* Pure scoring helpers (exported for deterministic verification)             */
/* -------------------------------------------------------------------------- */

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function clamp100(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function severityRank(severity: string): number {
  if (severity === "high") return 3;
  if (severity === "medium") return 2;
  return 1;
}

export function feedSignalScore(signals: Pick<FeedSignal, "severity">[]): number {
  if (!signals.length) return 0;
  const maxRank = Math.max(...signals.map((s) => severityRank(s.severity)));
  const base = maxRank === 3 ? 100 : maxRank === 2 ? 70 : 40;
  return Math.min(100, base + 10 * (signals.length - 1));
}

function buildFactors(
  defs: { key: string; label: string; weight_pct: number; raw: number }[]
): { score: number; factors: FeedFactor[] } {
  const factors = defs.map((d) => {
    const raw = round2(clamp100(d.raw));
    return {
      key: d.key,
      label: d.label,
      weight_pct: d.weight_pct,
      raw,
      weighted: round2((raw * d.weight_pct) / 100),
    };
  });
  const score = round2(factors.reduce((sum, f) => sum + f.weighted, 0));
  return { score, factors };
}

export type CompanyScoreInput = {
  signals: Pick<FeedSignal, "severity">[];
  entries: number;
  exits: number;
  other_changes: number;
  material_changes: number;
  holders_from: number | null;
  holder_delta: number | null;
  qty_from: number | null;
  qty_delta: number | null;
  hhi_delta: number | null;
  top10_delta_pp: number | null;
};

export function companyFactorBreakdown(input: CompanyScoreInput): {
  score: number;
  factors: FeedFactor[];
} {
  const signalsRaw = feedSignalScore(input.signals);
  const movementRaw = clamp100(
    25 * input.material_changes +
      10 * (input.entries + input.exits) +
      5 * input.other_changes
  );
  const holderRaw =
    input.holder_delta === null
      ? 0
      : clamp100(
          (Math.abs(input.holder_delta) / Math.max(1, input.holders_from ?? 0)) *
            100 *
            5
        );
  const qtyRaw =
    input.qty_delta === null
      ? 0
      : clamp100(
          (Math.abs(input.qty_delta) / Math.max(1, input.qty_from ?? 0)) * 100 * 2
        );
  const concentrationRaw = clamp100(
    (Math.abs(input.hhi_delta ?? 0) / 100 + Math.abs(input.top10_delta_pp ?? 0)) *
      5
  );
  return buildFactors([
    {
      key: "signals",
      label: "Signals",
      weight_pct: FEED_WEIGHTS.company.signals,
      raw: signalsRaw,
    },
    {
      key: "movement_breadth",
      label: "Movement breadth",
      weight_pct: FEED_WEIGHTS.company.movement_breadth,
      raw: movementRaw,
    },
    {
      key: "holder_shift",
      label: "Holder base shift",
      weight_pct: FEED_WEIGHTS.company.holder_shift,
      raw: holderRaw,
    },
    {
      key: "qty_shift",
      label: "Quantity shift",
      weight_pct: FEED_WEIGHTS.company.qty_shift,
      raw: qtyRaw,
    },
    {
      key: "concentration_shift",
      label: "Concentration shift",
      weight_pct: FEED_WEIGHTS.company.concentration_shift,
      raw: concentrationRaw,
    },
  ]);
}

export type InvestorScoreInput = {
  signals: Pick<FeedSignal, "severity">[];
  entries: number;
  exits: number;
  increases: number;
  reductions: number;
  material_changes: number;
  max_abs_delta_pct: number;
};

export function investorFactorBreakdown(input: InvestorScoreInput): {
  score: number;
  factors: FeedFactor[];
} {
  const signalsRaw = feedSignalScore(input.signals);
  const activityRaw = clamp100(
    15 * (input.entries + input.exits) + 8 * (input.increases + input.reductions)
  );
  const materialityRaw = clamp100(
    25 * input.material_changes + Math.min(100, input.max_abs_delta_pct)
  );
  return buildFactors([
    {
      key: "signals",
      label: "Signals",
      weight_pct: FEED_WEIGHTS.investor.signals,
      raw: signalsRaw,
    },
    {
      key: "activity_breadth",
      label: "Activity breadth",
      weight_pct: FEED_WEIGHTS.investor.activity_breadth,
      raw: activityRaw,
    },
    {
      key: "materiality",
      label: "Materiality",
      weight_pct: FEED_WEIGHTS.investor.materiality,
      raw: materialityRaw,
    },
  ]);
}

/* -------------------------------------------------------------------------- */
/* Parsing / formatting helpers                                               */
/* -------------------------------------------------------------------------- */

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  );
}

function dayGap(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const a = Date.UTC(fy, fm - 1, fd);
  const b = Date.UTC(ty, tm - 1, td);
  return Math.round((b - a) / 86_400_000);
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

function asNullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value);
  return s === "" ? null : s;
}

function diffNullable(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null;
  return a - b;
}

function sortSignals(signals: FeedSignal[]): FeedSignal[] {
  return [...signals].sort(
    (a, b) =>
      severityRank(b.severity) - severityRank(a.severity) ||
      b.score - a.score ||
      a.label.localeCompare(b.label) ||
      (a.company_name ?? "").localeCompare(b.company_name ?? "") ||
      (a.isin ?? "").localeCompare(b.isin ?? "")
  );
}

function maxSeverity(signals: FeedSignal[]): string | null {
  if (!signals.length) return null;
  let best = signals[0].severity;
  for (const s of signals) {
    if (severityRank(s.severity) > severityRank(best)) best = s.severity;
  }
  return best;
}

function buildPairs(datesDesc: string[]): FeedPair[] {
  const asc = [...datesDesc].sort();
  const pairs: FeedPair[] = [];
  for (let i = asc.length - 1; i >= 1; i--) {
    const from = asc[i - 1];
    const to = asc[i];
    pairs.push({ from, to, gap_days: dayGap(from, to) });
  }
  return pairs;
}

async function feedDates(): Promise<string[]> {
  const rows = await query<{ benpos_date: string }>(
    "SELECT DISTINCT benpos_date FROM holdings_snapshot ORDER BY benpos_date DESC",
    600_000
  );
  return rows.map((r) => String(r.benpos_date));
}

function resolveFeedPair(
  datesDesc: string[],
  pairs: FeedPair[],
  fromRaw?: string,
  toRaw?: string
): FeedPair | null {
  const from = (fromRaw ?? "").trim();
  const to = (toRaw ?? "").trim();
  if (!from && !to) return pairs[0] ?? null;
  if (!from || !to) throw new FeedQueryError("from and to must be provided together");
  if (!isIsoDate(from)) throw new FeedQueryError("invalid from date");
  if (!isIsoDate(to)) throw new FeedQueryError("invalid to date");
  if (!datesDesc.includes(from)) {
    throw new FeedQueryError("from date is not in snapshot history");
  }
  if (!datesDesc.includes(to)) {
    throw new FeedQueryError("to date is not in snapshot history");
  }
  if (from >= to) throw new FeedQueryError("from must be before to");
  const pair = pairs.find((p) => p.from === from && p.to === to);
  if (!pair) {
    throw new FeedQueryError("from and to must be consecutive observed snapshots");
  }
  return pair;
}

function cleanOptions(opts: FeedOptions) {
  const rawKind = (opts.kind ?? "all").trim().toLowerCase();
  if (!(FEED_KINDS as readonly string[]).includes(rawKind)) {
    throw new FeedQueryError(`kind must be one of: ${FEED_KINDS.join(", ")}`);
  }
  const kind = rawKind as FeedKind;

  const rawType = (opts.type ?? "").trim().toLowerCase();
  let type = "";
  if (rawType && rawType !== "all") {
    if (!(FEED_SIGNAL_TYPES as readonly string[]).includes(rawType)) {
      throw new FeedQueryError(
        `type must be one of: ${FEED_SIGNAL_TYPES.join(", ")}`
      );
    }
    type = rawType;
  }

  const rawSeverity = (opts.severity ?? "").trim().toLowerCase();
  let severity = "";
  if (rawSeverity && rawSeverity !== "all") {
    if (!["high", "medium", "low"].includes(rawSeverity)) {
      throw new FeedQueryError("severity must be one of: high, medium, low");
    }
    severity = rawSeverity;
  }

  const page = opts.page ?? 1;
  if (!Number.isInteger(page) || page < 1) {
    throw new FeedQueryError("page must be an integer >= 1");
  }
  const pageSize = opts.pageSize ?? FEED_DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > FEED_MAX_PAGE_SIZE) {
    throw new FeedQueryError(
      `pageSize must be an integer between 1 and ${FEED_MAX_PAGE_SIZE}`
    );
  }
  return { kind, type, severity, q: (opts.q ?? "").trim(), page, pageSize };
}

/* -------------------------------------------------------------------------- */
/* Database rows                                                              */
/* -------------------------------------------------------------------------- */

type CompanyOwnershipRow = {
  isin: string;
  company_name: string | null;
  holders_from: number | null;
  holders_to: number | null;
  qty_from: number | null;
  qty_to: number | null;
  hhi_from: number | null;
  hhi_to: number | null;
  top10_from: number | null;
  top10_to: number | null;
};

type CompanyMovementAgg = {
  isin: string;
  company_name: string | null;
  total_changes: number;
  entries: number;
  exits: number;
  accumulators: number;
  reducers: number;
  material_changes: number;
};

type InvestorMovementAgg = {
  investor_key: string;
  holder: string | null;
  total_changes: number;
  entries: number;
  exits: number;
  increases: number;
  reductions: number;
  material_changes: number;
  max_abs_delta_pct: number;
};

type RawCompanySignal = {
  isin: string;
  company_name: string | null;
  signal_type: string;
  severity: string;
  score: number;
  window_weeks: number | null;
  explanation: string;
};

type RawInvestorSignal = {
  investor_key: string;
  holder: string | null;
  signal_type: string;
  severity: string;
  score: number;
  window_weeks: number | null;
  isin: string | null;
  company_name: string | null;
  explanation: string;
};

async function fetchCompanyOwnership(
  from: string,
  to: string
): Promise<CompanyOwnershipRow[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT t.isin,
            COALESCE(t.company_name, f.company_name) AS company_name,
            f.active_holder_count AS holders_from,
            t.active_holder_count AS holders_to,
            f.total_qty_adj AS qty_from,
            t.total_qty_adj AS qty_to,
            f.hhi AS hhi_from,
            t.hhi AS hhi_to,
            f.top10_pct AS top10_from,
            t.top10_pct AS top10_to
     FROM company_ownership t
     JOIN company_ownership f ON f.isin = t.isin
     WHERE t.benpos_date = DATE '${esc(to)}'
       AND f.benpos_date = DATE '${esc(from)}'`,
    600_000
  );
  return rows.map((r) => ({
    isin: String(r.isin),
    company_name: asNullableString(r.company_name),
    holders_from: asNullableNumber(r.holders_from),
    holders_to: asNullableNumber(r.holders_to),
    qty_from: asNullableNumber(r.qty_from),
    qty_to: asNullableNumber(r.qty_to),
    hhi_from: asNullableNumber(r.hhi_from),
    hhi_to: asNullableNumber(r.hhi_to),
    top10_from: asNullableNumber(r.top10_from),
    top10_to: asNullableNumber(r.top10_to),
  }));
}

async function fetchCompanyMovementAgg(
  from: string,
  to: string
): Promise<CompanyMovementAgg[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT isin,
            MAX(company_name) AS company_name,
            CAST(COUNT(*) AS BIGINT) AS total_changes,
            CAST(COUNT(*) FILTER (WHERE status IN ('NEW', 'REENTERED')) AS BIGINT) AS entries,
            CAST(COUNT(*) FILTER (WHERE status = 'EXIT') AS BIGINT) AS exits,
            CAST(COUNT(*) FILTER (WHERE status = 'ACCUMULATION') AS BIGINT) AS accumulators,
            CAST(COUNT(*) FILTER (WHERE status = 'REDUCTION') AS BIGINT) AS reducers,
            CAST(COUNT(*) FILTER (
              WHERE status IN ('ACCUMULATION', 'REDUCTION')
                AND delta_pct IS NOT NULL
                AND ABS(delta_pct) >= ${FEED_MATERIAL_CHANGE_PCT}
            ) AS BIGINT) AS material_changes
     FROM holdings_movements
     WHERE from_date = DATE '${esc(from)}'
       AND to_date = DATE '${esc(to)}'
       AND status <> 'UNCHANGED'
     GROUP BY isin`,
    600_000
  );
  return rows.map((r) => ({
    isin: String(r.isin),
    company_name: asNullableString(r.company_name),
    total_changes: asNumber(r.total_changes),
    entries: asNumber(r.entries),
    exits: asNumber(r.exits),
    accumulators: asNumber(r.accumulators),
    reducers: asNumber(r.reducers),
    material_changes: asNumber(r.material_changes),
  }));
}

async function fetchInvestorMovementAgg(
  from: string,
  to: string
): Promise<InvestorMovementAgg[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT investor_key,
            MAX(holder) AS holder,
            CAST(COUNT(*) AS BIGINT) AS total_changes,
            CAST(COUNT(*) FILTER (WHERE status IN ('NEW', 'REENTERED')) AS BIGINT) AS entries,
            CAST(COUNT(*) FILTER (WHERE status = 'EXIT') AS BIGINT) AS exits,
            CAST(COUNT(*) FILTER (WHERE status = 'ACCUMULATION') AS BIGINT) AS increases,
            CAST(COUNT(*) FILTER (WHERE status = 'REDUCTION') AS BIGINT) AS reductions,
            CAST(COUNT(*) FILTER (
              WHERE status IN ('ACCUMULATION', 'REDUCTION')
                AND delta_pct IS NOT NULL
                AND ABS(delta_pct) >= ${FEED_MATERIAL_CHANGE_PCT}
            ) AS BIGINT) AS material_changes,
            MAX(ABS(delta_pct)) AS max_abs_delta_pct
     FROM holdings_movements
     WHERE from_date = DATE '${esc(from)}'
       AND to_date = DATE '${esc(to)}'
       AND status <> 'UNCHANGED'
     GROUP BY investor_key`,
    600_000
  );
  return rows.map((r) => ({
    investor_key: String(r.investor_key),
    holder: asNullableString(r.holder),
    total_changes: asNumber(r.total_changes),
    entries: asNumber(r.entries),
    exits: asNumber(r.exits),
    increases: asNumber(r.increases),
    reductions: asNumber(r.reductions),
    material_changes: asNumber(r.material_changes),
    max_abs_delta_pct: asNullableNumber(r.max_abs_delta_pct) ?? 0,
  }));
}

async function fetchCompanySignals(to: string): Promise<RawCompanySignal[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT isin, company_name, signal_type, severity, score, window_weeks, explanation
     FROM company_signals
     WHERE benpos_date = DATE '${esc(to)}'
       AND (
         (signal_type = 'company_anomaly' AND window_weeks = 12)
         OR (signal_type = 'unusual_entry_cluster' AND window_weeks = 12)
         OR (signal_type = 'unusual_exit_cluster' AND window_weeks = 12)
         OR (signal_type = 'emerging_ownership_cluster' AND window_weeks = 4)
       )`,
    600_000
  );
  return rows.map((r) => ({
    isin: String(r.isin),
    company_name: asNullableString(r.company_name),
    signal_type: String(r.signal_type),
    severity: String(r.severity),
    score: asNumber(r.score),
    window_weeks: asNullableNumber(r.window_weeks),
    explanation: String(r.explanation ?? ""),
  }));
}

async function fetchInvestorSignals(to: string): Promise<RawInvestorSignal[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT investor_key, holder, signal_type, severity, score, window_weeks,
            isin, company_name, explanation
     FROM investor_signals
     WHERE benpos_date = DATE '${esc(to)}'
       AND (
         (signal_type IN ('persistent_accumulator', 'persistent_reducer')
           AND window_weeks IS NULL
           AND streak_length >= 4)
         OR (signal_type = 'investor_activity_spike' AND window_weeks = 12)
       )`,
    600_000
  );
  return rows.map((r) => ({
    investor_key: String(r.investor_key),
    holder: asNullableString(r.holder),
    signal_type: String(r.signal_type),
    severity: String(r.severity),
    score: asNumber(r.score),
    window_weeks: asNullableNumber(r.window_weeks),
    isin: asNullableString(r.isin),
    company_name: asNullableString(r.company_name),
    explanation: String(r.explanation ?? ""),
  }));
}

function toFeedSignal(
  row: RawCompanySignal | RawInvestorSignal,
  isCompany: boolean
): FeedSignal {
  return {
    signal_type: row.signal_type,
    label: SIGNAL_TYPE_LABELS[row.signal_type] ?? row.signal_type,
    severity: row.severity.trim().toLowerCase() || "low",
    score: row.score,
    window_weeks: row.window_weeks,
    explanation: row.explanation,
    isin: isCompany ? null : (row as RawInvestorSignal).isin,
    company_name: isCompany ? null : (row as RawInvestorSignal).company_name,
  };
}

async function fetchNotableCompanyMovements(
  from: string,
  to: string,
  isins: string[]
): Promise<Map<string, FeedMovement[]>> {
  const map = new Map<string, FeedMovement[]>();
  if (!isins.length) return map;
  const list = isins.map((v) => `'${esc(v)}'`).join(", ");
  const rows = await query<Record<string, unknown>>(
    `WITH ranked AS (
       SELECT isin, company_name, investor_key, holder, status, delta_pct, delta_qty_adj,
              ROW_NUMBER() OVER (
                PARTITION BY isin
                ORDER BY
                  CASE
                    WHEN status IN ('ACCUMULATION', 'REDUCTION')
                      AND delta_pct IS NOT NULL
                      AND ABS(delta_pct) >= ${FEED_MATERIAL_CHANGE_PCT}
                    THEN 0 ELSE 1
                  END,
                  ABS(COALESCE(delta_pct, 0)) DESC,
                  ABS(COALESCE(delta_qty_adj, 0)) DESC,
                  investor_key ASC
              ) AS rn
       FROM holdings_movements
       WHERE from_date = DATE '${esc(from)}'
         AND to_date = DATE '${esc(to)}'
         AND status <> 'UNCHANGED'
         AND isin IN (${list})
     )
     SELECT * FROM ranked WHERE rn <= 3
     ORDER BY isin, rn`,
    600_000
  );
  for (const r of rows) {
    const isin = String(r.isin);
    const arr = map.get(isin) ?? [];
    arr.push({
      isin,
      company_name: asNullableString(r.company_name),
      investor_key: String(r.investor_key),
      holder: asNullableString(r.holder),
      status: String(r.status),
      delta_pct: asNullableNumber(r.delta_pct),
      delta_qty_adj: asNullableNumber(r.delta_qty_adj),
    });
    map.set(isin, arr);
  }
  return map;
}

async function fetchNotableInvestorMovements(
  from: string,
  to: string,
  keys: string[]
): Promise<Map<string, FeedMovement[]>> {
  const map = new Map<string, FeedMovement[]>();
  if (!keys.length) return map;
  const list = keys.map((v) => `'${esc(v)}'`).join(", ");
  const rows = await query<Record<string, unknown>>(
    `WITH ranked AS (
       SELECT isin, company_name, investor_key, holder, status, delta_pct, delta_qty_adj,
              ROW_NUMBER() OVER (
                PARTITION BY investor_key
                ORDER BY
                  CASE
                    WHEN status IN ('ACCUMULATION', 'REDUCTION')
                      AND delta_pct IS NOT NULL
                      AND ABS(delta_pct) >= ${FEED_MATERIAL_CHANGE_PCT}
                    THEN 0 ELSE 1
                  END,
                  ABS(COALESCE(delta_pct, 0)) DESC,
                  ABS(COALESCE(delta_qty_adj, 0)) DESC,
                  isin ASC
              ) AS rn
       FROM holdings_movements
       WHERE from_date = DATE '${esc(from)}'
         AND to_date = DATE '${esc(to)}'
         AND status <> 'UNCHANGED'
         AND investor_key IN (${list})
     )
     SELECT * FROM ranked WHERE rn <= 3
     ORDER BY investor_key, rn`,
    600_000
  );
  for (const r of rows) {
    const key = String(r.investor_key);
    const arr = map.get(key) ?? [];
    arr.push({
      isin: String(r.isin),
      company_name: asNullableString(r.company_name),
      investor_key: key,
      holder: asNullableString(r.holder),
      status: String(r.status),
      delta_pct: asNullableNumber(r.delta_pct),
      delta_qty_adj: asNullableNumber(r.delta_qty_adj),
    });
    map.set(key, arr);
  }
  return map;
}

/* -------------------------------------------------------------------------- */
/* Ranking                                                                    */
/* -------------------------------------------------------------------------- */

function entityLabel(item: FeedItem): string {
  return item.kind === "company"
    ? (item.company_name ?? item.isin)
    : (item.holder ?? item.investor_key);
}

function entityKey(item: FeedItem): string {
  return item.kind === "company" ? item.isin : item.investor_key;
}

function compareFeedItems(a: FeedItem, b: FeedItem): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.signal_count !== a.signal_count) return b.signal_count - a.signal_count;
  if (b.material_changes !== a.material_changes) {
    return b.material_changes - a.material_changes;
  }
  if (b.activity_count !== a.activity_count) {
    return b.activity_count - a.activity_count;
  }
  const byName = entityLabel(a).localeCompare(entityLabel(b), undefined, {
    sensitivity: "base",
  });
  if (byName !== 0) return byName;
  return entityKey(a).localeCompare(entityKey(b));
}

function matchesFilters(
  item: FeedItem,
  filters: { kind: FeedKind; type: string; severity: string; q: string }
): boolean {
  if (filters.kind !== "all" && item.kind !== filters.kind) return false;
  if (
    (filters.type || filters.severity) &&
    !item.signals.some(
      (s) =>
        (!filters.type || s.signal_type === filters.type) &&
        (!filters.severity || s.severity === filters.severity)
    )
  ) {
    return false;
  }
  if (filters.q) {
    const q = filters.q.toLowerCase();
    const haystack =
      item.kind === "company"
        ? [item.isin, item.company_name ?? ""]
        : [item.investor_key, item.holder ?? ""];
    if (!haystack.some((v) => v.toLowerCase().includes(q))) return false;
  }
  return true;
}

function toPublicItem(item: FeedItem, movements: FeedMovement[]): FeedItem {
  return {
    ...item,
    signals: item.signals.slice(0, FEED_MAX_SIGNAL_BADGES),
    notable_movements: movements,
  };
}

export async function feedOverview(opts: FeedOptions = {}): Promise<FeedResult> {
  const filters = cleanOptions(opts);
  const dates = await feedDates();
  const pairs = buildPairs(dates);
  const pair = resolveFeedPair(dates, pairs, opts.from, opts.to);

  const base: FeedResult = {
    view: "feed",
    from: pair?.from ?? null,
    to: pair?.to ?? null,
    gap_days: pair?.gap_days ?? null,
    pairs,
    snapshot_count: dates.length,
    latest_date: dates[0] ?? null,
    limited_history: !pair,
    material_change_pct: FEED_MATERIAL_CHANGE_PCT,
    weights: FEED_WEIGHTS,
    filters: {
      kind: filters.kind,
      type: filters.type,
      severity: filters.severity,
      q: filters.q,
    },
    page: filters.page,
    pageSize: filters.pageSize,
    total: 0,
    top5: [],
    rows: [],
  };
  if (!pair) return base;

  const from = pair.from;
  const to = pair.to;

  const [
    ownershipRows,
    companyMovementRows,
    investorMovementRows,
    companySignalRows,
    investorSignalRows,
  ] = await Promise.all([
    fetchCompanyOwnership(from, to),
    fetchCompanyMovementAgg(from, to),
    fetchInvestorMovementAgg(from, to),
    fetchCompanySignals(to),
    fetchInvestorSignals(to),
  ]);

  const companyMoveMap = new Map(
    companyMovementRows.map((r) => [r.isin, r] as const)
  );
  const companySignalMap = new Map<string, FeedSignal[]>();
  for (const row of companySignalRows) {
    const arr = companySignalMap.get(row.isin) ?? [];
    arr.push(toFeedSignal(row, true));
    companySignalMap.set(row.isin, arr);
  }

  const investorSignalMap = new Map<string, FeedSignal[]>();
  const investorSignalHolder = new Map<string, string | null>();
  for (const row of investorSignalRows) {
    const arr = investorSignalMap.get(row.investor_key) ?? [];
    arr.push(toFeedSignal(row, false));
    investorSignalMap.set(row.investor_key, arr);
    if (!investorSignalHolder.get(row.investor_key) && row.holder) {
      investorSignalHolder.set(row.investor_key, row.holder);
    }
  }

  const items: FeedItem[] = [];

  for (const own of ownershipRows) {
    const move = companyMoveMap.get(own.isin);
    const signals = sortSignals(companySignalMap.get(own.isin) ?? []);
    const entries = move?.entries ?? 0;
    const exits = move?.exits ?? 0;
    const accumulators = move?.accumulators ?? 0;
    const reducers = move?.reducers ?? 0;
    const materialChanges = move?.material_changes ?? 0;
    const otherChanges = Math.max(0, accumulators + reducers - materialChanges);
    const totalChanges = move?.total_changes ?? entries + exits + accumulators + reducers;
    const holderDelta = diffNullable(own.holders_to, own.holders_from);
    const qtyDelta = diffNullable(own.qty_to, own.qty_from);
    const hhiDelta = diffNullable(own.hhi_to, own.hhi_from);
    const top10Delta = diffNullable(own.top10_to, own.top10_from);

    const { score, factors } = companyFactorBreakdown({
      signals,
      entries,
      exits,
      other_changes: otherChanges,
      material_changes: materialChanges,
      holders_from: own.holders_from,
      holder_delta: holderDelta,
      qty_from: own.qty_from,
      qty_delta: qtyDelta,
      hhi_delta: hhiDelta,
      top10_delta_pp: top10Delta,
    });
    if (score <= 0) continue;

    items.push({
      id: `company:${own.isin}`,
      kind: "company",
      isin: own.isin,
      company_name: own.company_name ?? move?.company_name ?? null,
      score,
      factors,
      signals,
      signal_count: signals.length,
      max_severity: maxSeverity(signals),
      material_changes: materialChanges,
      activity_count: totalChanges,
      notable_movements: [],
      holders_from: own.holders_from,
      holders_to: own.holders_to,
      holder_delta: holderDelta,
      qty_from: own.qty_from,
      qty_to: own.qty_to,
      qty_delta: qtyDelta,
      hhi_from: own.hhi_from,
      hhi_to: own.hhi_to,
      hhi_delta: hhiDelta,
      top10_from: own.top10_from,
      top10_to: own.top10_to,
      top10_delta_pp: top10Delta,
      entries,
      exits,
      accumulators,
      reducers,
      other_changes: otherChanges,
    });
  }

  const investorMoveMap = new Map(
    investorMovementRows.map((r) => [r.investor_key, r] as const)
  );
  for (const move of investorMovementRows) {
    const key = move.investor_key;
    const signals = sortSignals(investorSignalMap.get(key) ?? []);
    const { score, factors } = investorFactorBreakdown({
      signals,
      entries: move.entries,
      exits: move.exits,
      increases: move.increases,
      reductions: move.reductions,
      material_changes: move.material_changes,
      max_abs_delta_pct: move.max_abs_delta_pct,
    });
    if (score <= 0) continue;

    items.push({
      id: `investor:${key}`,
      kind: "investor",
      investor_key: key,
      holder: move.holder ?? investorSignalHolder.get(key) ?? null,
      score,
      factors,
      signals,
      signal_count: signals.length,
      max_severity: maxSeverity(signals),
      material_changes: move.material_changes,
      activity_count: move.total_changes,
      notable_movements: [],
      entries: move.entries,
      exits: move.exits,
      increases: move.increases,
      reductions: move.reductions,
      max_abs_delta_pct: move.max_abs_delta_pct,
    });
  }

  for (const [key, rawSignals] of investorSignalMap) {
    if (investorMoveMap.has(key)) continue;
    const signals = sortSignals(rawSignals);
    const { score, factors } = investorFactorBreakdown({
      signals,
      entries: 0,
      exits: 0,
      increases: 0,
      reductions: 0,
      material_changes: 0,
      max_abs_delta_pct: 0,
    });
    if (score <= 0) continue;

    items.push({
      id: `investor:${key}`,
      kind: "investor",
      investor_key: key,
      holder: investorSignalHolder.get(key) ?? null,
      score,
      factors,
      signals,
      signal_count: signals.length,
      max_severity: maxSeverity(signals),
      material_changes: 0,
      activity_count: 0,
      notable_movements: [],
      entries: 0,
      exits: 0,
      increases: 0,
      reductions: 0,
      max_abs_delta_pct: 0,
    });
  }

  const sortedAll = [...items].sort(compareFeedItems);
  const filtered = sortedAll.filter((item) => matchesFilters(item, filters));
  const total = filtered.length;
  const start = (filters.page - 1) * filters.pageSize;
  const pageSlice = filtered.slice(start, start + filters.pageSize);
  const top5Slice = sortedAll.slice(0, 5);

  const companyIsins = Array.from(
    new Set(
      [...top5Slice, ...pageSlice]
        .filter((i): i is FeedCompanyItem => i.kind === "company")
        .map((i) => i.isin)
    )
  );
  const investorKeys = Array.from(
    new Set(
      [...top5Slice, ...pageSlice]
        .filter((i): i is FeedInvestorItem => i.kind === "investor")
        .map((i) => i.investor_key)
    )
  );
  const [companyNotable, investorNotable] = await Promise.all([
    fetchNotableCompanyMovements(from, to, companyIsins),
    fetchNotableInvestorMovements(from, to, investorKeys),
  ]);

  const enrich = (item: FeedItem): FeedItem => {
    const movements =
      item.kind === "company"
        ? (companyNotable.get(item.isin) ?? [])
        : (investorNotable.get(item.investor_key) ?? []);
    return toPublicItem(item, movements);
  };

  return {
    ...base,
    total,
    top5: top5Slice.map(enrich),
    rows: pageSlice.map(enrich),
  };
}
