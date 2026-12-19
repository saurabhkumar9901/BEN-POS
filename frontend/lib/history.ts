import { esc, query } from "./db";
import {
  NETWORK_CLUSTER_MAX_EDGES,
  NETWORK_CLUSTER_MAX_NODES,
  networkCompanyClusters,
  networkShareholderClusters,
} from "./networks";

/* -------------------------------------------------------------------------- */
/* History: timelines, any-date comparison, pattern search, network replay    */
/* -------------------------------------------------------------------------- */

export const HISTORY_TABS = ["timeline", "compare", "replay", "pattern"] as const;
export type HistoryTab = (typeof HISTORY_TABS)[number];

export const HISTORY_ENTITIES = ["company", "investor"] as const;
export type HistoryEntity = (typeof HISTORY_ENTITIES)[number];

export const HISTORY_VIEWS = [
  "dates",
  "timeline-company",
  "timeline-investor",
  "company-holders",
  "investor-positions",
  "compare-companies",
  "compare-company",
  "compare-investor",
  "pattern-search",
  "replay-frame",
] as const;
export type HistoryView = (typeof HISTORY_VIEWS)[number];

export const HISTORY_HOLDER_SORTS = ["qty", "share", "holder"] as const;
export const HISTORY_POSITION_SORTS = ["qty", "share", "company"] as const;
export const HISTORY_COMPARE_COMPANY_SORTS = [
  "company",
  "holder",
  "qty",
  "hhi",
  "top10",
  "entries",
  "exits",
  "churn",
  "retention",
] as const;
export const HISTORY_DIFF_SORTS = ["holder", "qty_from", "qty_to", "delta", "change"] as const;
export const HISTORY_INVESTOR_DIFF_SORTS = [
  "company",
  "qty_from",
  "qty_to",
  "delta",
  "change",
] as const;

export const HISTORY_CHANGES = ["entered", "exited", "continued"] as const;
export const HISTORY_INVESTOR_CHANGES = [
  "entered",
  "exited",
  "continued",
  "increased",
  "decreased",
  "unchanged",
] as const;

export class HistoryQueryError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "HistoryQueryError";
  }
}

/* -------------------------------------------------------------------------- */
/* Validation / formatting helpers                                            */
/* -------------------------------------------------------------------------- */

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
  if (!/^INE[A-Z0-9]{9}$/.test(v)) throw new HistoryQueryError("invalid ISIN");
  return v;
}

function cleanInvestorKey(value: string): string {
  const v = value.trim().toLowerCase();
  if (!/^ik_[0-9a-f]{16}$/.test(v)) throw new HistoryQueryError("invalid investor key");
  return v;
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

function pageParams(page?: number, pageSize?: number) {
  const p = Math.max(1, Math.floor(Number(page) || 1));
  const ps = Math.min(100, Math.max(1, Math.floor(Number(pageSize) || 50)));
  return { page: p, pageSize: ps, offset: (p - 1) * ps };
}

function cleanSort<T extends readonly string[]>(
  raw: string | undefined,
  allowed: T,
  fallback: T[number],
  name = "sort"
): T[number] {
  const v = (raw ?? "").trim().toLowerCase();
  if (!v) return fallback;
  if (!(allowed as readonly string[]).includes(v)) {
    throw new HistoryQueryError(`${name} must be one of: ${allowed.join(", ")}`);
  }
  return v as T[number];
}

function cleanDir(
  raw: string | undefined,
  sort: string,
  defaultDir: "asc" | "desc"
): "asc" | "desc" {
  const v = (raw ?? "").trim().toLowerCase();
  if (!v) return defaultDir;
  if (v !== "asc" && v !== "desc") throw new HistoryQueryError("dir must be asc or desc");
  return v;
}

/* -------------------------------------------------------------------------- */
/* Observed dates                                                             */
/* -------------------------------------------------------------------------- */

export async function historyDates(): Promise<string[]> {
  const rows = await query<{ benpos_date: string }>(
    "SELECT DISTINCT benpos_date FROM holdings_snapshot ORDER BY benpos_date DESC",
    600_000
  );
  return rows.map((r) => String(r.benpos_date));
}

async function resolveObservedDate(raw?: string): Promise<string> {
  const dates = await historyDates();
  if (!dates.length) throw new HistoryQueryError("no snapshot history");
  if (!raw || !raw.trim()) return dates[0];
  const d = raw.trim();
  if (!isIsoDate(d)) throw new HistoryQueryError("invalid date");
  if (!dates.includes(d)) throw new HistoryQueryError("date is not in snapshot history");
  return d;
}

type DatePair = {
  from: string | null;
  to: string | null;
  dates: string[];
  insufficient: boolean;
};

async function resolveDatePair(fromRaw?: string, toRaw?: string): Promise<DatePair> {
  const dates = await historyDates();
  if (!dates.length) throw new HistoryQueryError("no snapshot history");
  const validate = (raw: string, name: string) => {
    const d = raw.trim();
    if (!isIsoDate(d)) throw new HistoryQueryError(`invalid ${name} date`);
    if (!dates.includes(d)) {
      throw new HistoryQueryError(`${name} date is not in snapshot history`);
    }
    return d;
  };
  const hasFrom = Boolean(fromRaw && fromRaw.trim());
  const hasTo = Boolean(toRaw && toRaw.trim());
  if (!hasFrom && !hasTo) {
    if (dates.length < 2) {
      return { from: null, to: dates[0], dates, insufficient: true };
    }
    return { from: dates[1], to: dates[0], dates, insufficient: false };
  }
  let to: string;
  let from: string | null;
  if (!hasTo) {
    from = validate(fromRaw!, "from");
    to = dates[0];
  } else {
    to = validate(toRaw!, "to");
    if (!hasFrom) {
      const idx = dates.indexOf(to);
      from = idx >= 0 && idx + 1 < dates.length ? dates[idx + 1] : null;
    } else {
      from = validate(fromRaw!, "from");
    }
  }
  if (!from) return { from: null, to, dates, insufficient: true };
  if (from >= to) throw new HistoryQueryError("from must be before to");
  return { from, to, dates, insufficient: false };
}

type ReplayRange = {
  from: string;
  to: string;
  rangeDates: string[]; // ascending
  dates: string[]; // descending, all observed
};

async function resolveReplayRange(fromRaw?: string, toRaw?: string): Promise<ReplayRange> {
  const dates = await historyDates();
  if (!dates.length) throw new HistoryQueryError("no snapshot history");
  const validate = (raw: string, name: string) => {
    const d = raw.trim();
    if (!isIsoDate(d)) throw new HistoryQueryError(`invalid ${name} date`);
    if (!dates.includes(d)) {
      throw new HistoryQueryError(`${name} date is not in snapshot history`);
    }
    return d;
  };
  const from = fromRaw && fromRaw.trim() ? validate(fromRaw, "from") : dates[dates.length - 1];
  const to = toRaw && toRaw.trim() ? validate(toRaw, "to") : dates[0];
  if (from > to) throw new HistoryQueryError("from must be on or before to");
  const rangeDates = dates.filter((d) => d >= from && d <= to).sort();
  return { from, to, rangeDates, dates };
}

/* -------------------------------------------------------------------------- */
/* Depository lookup (holdings_snapshot has no depository column)             */
/* -------------------------------------------------------------------------- */

async function companyDepositories(
  date: string,
  isin: string,
  investorKeys: string[]
): Promise<Map<string, string>> {
  if (!investorKeys.length) return new Map();
  const list = investorKeys.map((k) => `'${esc(k)}'`).join(", ");
  const rows = await query<{ investor_key: string; depository: string | null }>(
    `SELECT investor_key, STRING_AGG(DISTINCT depository, '/') AS depository
     FROM holdings
     WHERE CAST(benpos_date AS DATE) = DATE '${esc(date)}'
       AND isin = '${esc(isin)}'
       AND investor_key IN (${list})
     GROUP BY investor_key`,
    600_000
  );
  return new Map(
    rows
      .filter((r) => r.depository)
      .map((r) => [String(r.investor_key), String(r.depository)])
  );
}

async function investorDepositories(
  date: string,
  investorKey: string,
  isins: string[]
): Promise<Map<string, string>> {
  if (!isins.length) return new Map();
  const list = isins.map((k) => `'${esc(k)}'`).join(", ");
  const rows = await query<{ isin: string; depository: string | null }>(
    `SELECT isin, STRING_AGG(DISTINCT depository, '/') AS depository
     FROM holdings
     WHERE CAST(benpos_date AS DATE) = DATE '${esc(date)}'
       AND investor_key = '${esc(investorKey)}'
       AND isin IN (${list})
     GROUP BY isin`,
    600_000
  );
  return new Map(
    rows
      .filter((r) => r.depository)
      .map((r) => [String(r.isin), String(r.depository)])
  );
}

async function investorIdentity(investorKey: string): Promise<{
  investor_key: string;
  holder: string | null;
  identity_confidence: string | null;
  key_type: string | null;
} | null> {
  const rows = await query<{
    holder: string | null;
    identity_confidence: string | null;
    key_type: string | null;
  }>(
    `SELECT MAX(holder) AS holder,
            MAX(identity_confidence) AS identity_confidence,
            MAX(key_type) AS key_type
     FROM holdings_snapshot
     WHERE investor_key = '${esc(investorKey)}'`,
    600_000
  );
  if (rows.length && (rows[0].holder || rows[0].identity_confidence || rows[0].key_type)) {
    return {
      investor_key: investorKey,
      holder: rows[0].holder,
      identity_confidence: rows[0].identity_confidence,
      key_type: rows[0].key_type,
    };
  }
  const moveRows = await query<{
    holder: string | null;
    identity_confidence: string | null;
    key_type: string | null;
  }>(
    `SELECT MAX(holder) AS holder,
            MAX(identity_confidence) AS identity_confidence,
            MAX(key_type) AS key_type
     FROM holdings_movements
     WHERE investor_key = '${esc(investorKey)}'`,
    600_000
  );
  if (moveRows.length && (moveRows[0].holder || moveRows[0].identity_confidence || moveRows[0].key_type)) {
    return {
      investor_key: investorKey,
      holder: moveRows[0].holder,
      identity_confidence: moveRows[0].identity_confidence,
      key_type: moveRows[0].key_type,
    };
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* dates view                                                                 */
/* -------------------------------------------------------------------------- */

export async function historyDatesView(): Promise<{
  view: "dates";
  dates: string[];
  snapshotCount: number;
  latest: string | null;
  previous: string | null;
  companies: { isin: string; company_name: string | null }[];
}> {
  const dates = await historyDates();
  const companies = await query<{ isin: string; company_name: string | null }>(
    `SELECT isin, MAX(company_name) AS company_name
     FROM company_ownership
     GROUP BY isin
     ORDER BY company_name ASC NULLS LAST, isin ASC`,
    600_000
  );
  return {
    view: "dates",
    dates,
    snapshotCount: dates.length,
    latest: dates[0] ?? null,
    previous: dates[1] ?? null,
    companies: companies.map((c) => ({
      isin: String(c.isin),
      company_name: asNullableString(c.company_name),
    })),
  };
}

/* -------------------------------------------------------------------------- */
/* Timeline: company                                                          */
/* -------------------------------------------------------------------------- */

export type HistoryCompanyTimelinePoint = {
  benpos_date: string;
  active_holder_count: number;
  total_qty_adj: number;
  hhi: number | null;
  top10_pct: number | null;
  prior_entries: number | null;
  prior_exits: number | null;
  churn_rate: number | null;
};

export type HistoryCompanyTimelineResult = {
  view: "timeline-company";
  company: { isin: string; company_name: string | null } | null;
  dates: string[];
  points: HistoryCompanyTimelinePoint[];
  snapshotCount: number;
  observedCount: number;
};

export async function historyTimelineCompany(opts: {
  company: string;
  date?: string;
}): Promise<HistoryCompanyTimelineResult> {
  const isin = cleanIsin(opts.company);
  const globalDates = await historyDates();
  if (opts.date && opts.date.trim()) await resolveObservedDate(opts.date);
  const raw = await query<Record<string, unknown>>(
    `WITH own AS (
       SELECT benpos_date, isin, company_name, active_holder_count, total_qty_adj,
              hhi, top10_pct, prior_entries, prior_exits,
              LAG(active_holder_count) OVER (ORDER BY benpos_date) AS prev_holders
       FROM company_ownership
       WHERE isin = '${esc(isin)}'
     )
     SELECT benpos_date, isin, company_name, active_holder_count, total_qty_adj,
            hhi, top10_pct, prior_entries, prior_exits,
            CASE WHEN prev_holders IS NOT NULL AND prev_holders > 0
                 THEN (COALESCE(prior_entries, 0) + COALESCE(prior_exits, 0)) * 1.0 / prev_holders
                 ELSE NULL END AS churn_rate
     FROM own
     ORDER BY benpos_date ASC`,
    600_000
  );
  const points: HistoryCompanyTimelinePoint[] = raw.map((r) => ({
    benpos_date: String(r.benpos_date),
    active_holder_count: asNumber(r.active_holder_count),
    total_qty_adj: asNumber(r.total_qty_adj),
    hhi: asNullableNumber(r.hhi),
    top10_pct: asNullableNumber(r.top10_pct),
    prior_entries: asNullableNumber(r.prior_entries),
    prior_exits: asNullableNumber(r.prior_exits),
    churn_rate: asNullableNumber(r.churn_rate),
  }));
  const companyName = raw.length ? asNullableString(raw[0].company_name) : null;
  return {
    view: "timeline-company",
    company: raw.length ? { isin, company_name: companyName } : null,
    dates: points.map((p) => p.benpos_date),
    points,
    snapshotCount: globalDates.length,
    observedCount: points.length,
  };
}

/* -------------------------------------------------------------------------- */
/* Timeline: investor                                                         */
/* -------------------------------------------------------------------------- */

export type HistoryInvestorTimelinePoint = {
  benpos_date: string;
  active_companies: number;
  total_qty: number;
  entries: number | null;
  exits: number | null;
  activity_count: number | null;
};

export type HistoryInvestorTimelineResult = {
  view: "timeline-investor";
  investor: {
    investor_key: string;
    holder: string | null;
    identity_confidence: string | null;
    key_type: string | null;
  } | null;
  dates: string[];
  points: HistoryInvestorTimelinePoint[];
  snapshotCount: number;
  observedCount: number;
};

export async function historyTimelineInvestor(opts: {
  investor: string;
  date?: string;
}): Promise<HistoryInvestorTimelineResult> {
  const investorKey = cleanInvestorKey(opts.investor);
  const globalDatesDesc = await historyDates();
  if (opts.date && opts.date.trim()) await resolveObservedDate(opts.date);
  const dates = [...globalDatesDesc].reverse();
  const identity = await investorIdentity(investorKey);
  const snapRows = await query<{
    benpos_date: string;
    active_companies: number;
    total_qty: number;
  }>(
    `SELECT benpos_date,
            COUNT(DISTINCT isin) FILTER (WHERE is_active = TRUE AND qty_adj > 0)::BIGINT AS active_companies,
            COALESCE(SUM(qty_adj) FILTER (WHERE is_active = TRUE AND qty_adj > 0), 0) AS total_qty
     FROM holdings_snapshot
     WHERE investor_key = '${esc(investorKey)}'
     GROUP BY benpos_date`,
    600_000
  );
  const snapByDate = new Map(
    snapRows.map((r) => [
      String(r.benpos_date),
      { active_companies: Number(r.active_companies), total_qty: Number(r.total_qty) },
    ])
  );
  const movementDatesRows = await query<{ to_date: string }>(
    "SELECT DISTINCT to_date FROM holdings_movements ORDER BY to_date ASC",
    600_000
  );
  const movementDates = new Set(movementDatesRows.map((r) => String(r.to_date)));
  const moveRows = await query<{
    to_date: string;
    entries: number;
    exits: number;
    activity_count: number;
  }>(
    `SELECT to_date,
            COUNT(*) FILTER (WHERE status IN ('NEW', 'REENTERED'))::BIGINT AS entries,
            COUNT(*) FILTER (WHERE status = 'EXIT')::BIGINT AS exits,
            COUNT(*)::BIGINT AS activity_count
     FROM holdings_movements
     WHERE investor_key = '${esc(investorKey)}'
     GROUP BY to_date`,
    600_000
  );
  const moveByDate = new Map(
    moveRows.map((r) => [
      String(r.to_date),
      {
        entries: Number(r.entries),
        exits: Number(r.exits),
        activity_count: Number(r.activity_count),
      },
    ])
  );
  const points: HistoryInvestorTimelinePoint[] = dates.map((d) => {
    const snap = snapByDate.get(d);
    const move = moveByDate.get(d);
    const hasMovements = movementDates.has(d);
    return {
      benpos_date: d,
      active_companies: snap?.active_companies ?? 0,
      total_qty: snap?.total_qty ?? 0,
      entries: hasMovements ? (move?.entries ?? 0) : null,
      exits: hasMovements ? (move?.exits ?? 0) : null,
      activity_count: hasMovements ? (move?.activity_count ?? 0) : null,
    };
  });
  return {
    view: "timeline-investor",
    investor: identity,
    dates,
    points,
    snapshotCount: globalDatesDesc.length,
    observedCount: points.length,
  };
}

/* -------------------------------------------------------------------------- */
/* Selected-date lookups                                                      */
/* -------------------------------------------------------------------------- */

export type HistoryCompanyHolderRow = {
  investor_key: string;
  holder: string | null;
  qty_adj: number;
  share_pct: number;
  depository: string | null;
  identity_confidence: string | null;
  key_type: string | null;
};

export type HistoryCompanyHoldersResult = {
  view: "company-holders";
  date: string;
  isin: string;
  company_name: string | null;
  total_qty_adj: number;
  active_holder_count: number;
  rows: HistoryCompanyHolderRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: string;
  dir: "asc" | "desc";
  q: string;
};

export async function historyCompanyHolders(opts: {
  date?: string;
  company: string;
  q?: string;
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
}): Promise<HistoryCompanyHoldersResult> {
  const date = await resolveObservedDate(opts.date);
  const isin = cleanIsin(opts.company);
  const q = (opts.q ?? "").trim();
  const sort = cleanSort(opts.sort, HISTORY_HOLDER_SORTS, "qty");
  const defaultDir = sort === "holder" ? "asc" : "desc";
  const dir = cleanDir(opts.dir, sort, defaultDir);
  const { page, pageSize, offset } = pageParams(opts.page, opts.pageSize);

  const ownRows = await query<{
    company_name: string | null;
    active_holder_count: number;
    total_qty_adj: number;
  }>(
    `SELECT MAX(company_name) AS company_name,
            MAX(active_holder_count) AS active_holder_count,
            MAX(total_qty_adj) AS total_qty_adj
     FROM company_ownership
     WHERE benpos_date = DATE '${esc(date)}' AND isin = '${esc(isin)}'`,
    600_000
  );
  const totalRows = await query<{ active_holder_count: number; total_qty_adj: number }>(
    `SELECT COUNT(*)::BIGINT AS active_holder_count,
            COALESCE(SUM(qty_adj), 0) AS total_qty_adj
     FROM holdings_snapshot
     WHERE benpos_date = DATE '${esc(date)}'
       AND isin = '${esc(isin)}'
       AND is_active = TRUE
       AND qty_adj > 0`,
    600_000
  );
  const totalQty = Number(totalRows[0]?.total_qty_adj ?? 0);
  const activeCount = Number(totalRows[0]?.active_holder_count ?? 0);
  const companyName = asNullableString(ownRows[0]?.company_name);

  const where: string[] = [];
  if (q) {
    where.push(`(holder ILIKE '%${esc(q)}%' OR investor_key ILIKE '%${esc(q)}%')`);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const orderCol = sort === "holder" ? "holder" : "qty_adj";
  const order = `${orderCol} ${dir.toUpperCase()} NULLS LAST, qty_adj DESC, investor_key ASC`;

  const raw = await query<Record<string, unknown>>(
    `WITH holders AS (
       SELECT investor_key,
              MAX(holder) AS holder,
              MAX(identity_confidence) AS identity_confidence,
              MAX(key_type) AS key_type,
              SUM(qty_adj) AS qty_adj
       FROM holdings_snapshot
       WHERE benpos_date = DATE '${esc(date)}'
         AND isin = '${esc(isin)}'
         AND is_active = TRUE
         AND qty_adj > 0
       GROUP BY investor_key
     )
     SELECT *, COUNT(*) OVER() AS _total
     FROM holders
     ${whereSql}
     ORDER BY ${order}
     LIMIT ${pageSize} OFFSET ${offset}`,
    600_000
  );
  let total = raw.length ? asNumber(raw[0]._total) : 0;
  if (!raw.length && page > 1) {
    const countRows = await query<{ n: number }>(
      `WITH holders AS (
         SELECT investor_key, MAX(holder) AS holder, SUM(qty_adj) AS qty_adj
         FROM holdings_snapshot
         WHERE benpos_date = DATE '${esc(date)}'
           AND isin = '${esc(isin)}'
           AND is_active = TRUE
           AND qty_adj > 0
         GROUP BY investor_key
       )
       SELECT COUNT(*)::BIGINT AS n FROM holders ${whereSql}`,
      600_000
    );
    total = Number(countRows[0]?.n ?? 0);
  }
  const keys = raw.map((r) => String(r.investor_key));
  const depoMap = await companyDepositories(date, isin, keys);
  const rows: HistoryCompanyHolderRow[] = raw.map((r) => {
    const key = String(r.investor_key);
    const qty = asNumber(r.qty_adj);
    return {
      investor_key: key,
      holder: asNullableString(r.holder),
      qty_adj: qty,
      share_pct: totalQty > 0 ? (qty * 100) / totalQty : 0,
      depository: depoMap.get(key) ?? null,
      identity_confidence: asNullableString(r.identity_confidence),
      key_type: asNullableString(r.key_type),
    };
  });

  return {
    view: "company-holders",
    date,
    isin,
    company_name: companyName,
    total_qty_adj: totalQty,
    active_holder_count: activeCount,
    rows,
    total,
    page,
    pageSize,
    sort,
    dir,
    q,
  };
}

export type HistoryInvestorPositionRow = {
  isin: string;
  company_name: string | null;
  qty_adj: number;
  share_pct: number;
  depository: string | null;
};

export type HistoryInvestorPositionsResult = {
  view: "investor-positions";
  date: string;
  investor: {
    investor_key: string;
    holder: string | null;
    identity_confidence: string | null;
    key_type: string | null;
  } | null;
  total_qty: number;
  position_count: number;
  rows: HistoryInvestorPositionRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: string;
  dir: "asc" | "desc";
  q: string;
};

export async function historyInvestorPositions(opts: {
  date?: string;
  investor: string;
  q?: string;
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
}): Promise<HistoryInvestorPositionsResult> {
  const date = await resolveObservedDate(opts.date);
  const investorKey = cleanInvestorKey(opts.investor);
  const q = (opts.q ?? "").trim();
  const sort = cleanSort(opts.sort, HISTORY_POSITION_SORTS, "qty");
  const defaultDir = sort === "company" ? "asc" : "desc";
  const dir = cleanDir(opts.dir, sort, defaultDir);
  const { page, pageSize, offset } = pageParams(opts.page, opts.pageSize);

  const identity = await investorIdentity(investorKey);
  const totals = await query<{ position_count: number; total_qty: number }>(
    `SELECT COUNT(DISTINCT isin)::BIGINT AS position_count,
            COALESCE(SUM(qty_adj), 0) AS total_qty
     FROM holdings_snapshot
     WHERE benpos_date = DATE '${esc(date)}'
       AND investor_key = '${esc(investorKey)}'
       AND is_active = TRUE
       AND qty_adj > 0`,
    600_000
  );
  const totalQty = Number(totals[0]?.total_qty ?? 0);
  const positionCount = Number(totals[0]?.position_count ?? 0);

  const where: string[] = [];
  if (q) {
    where.push(`(company_name ILIKE '%${esc(q)}%' OR isin ILIKE '%${esc(q)}%')`);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const orderCol = sort === "company" ? "company_name" : "qty_adj";
  const order = `${orderCol} ${dir.toUpperCase()} NULLS LAST, qty_adj DESC, isin ASC`;

  const raw = await query<Record<string, unknown>>(
    `WITH pos AS (
       SELECT isin,
              MAX(company_name) AS company_name,
              SUM(qty_adj) AS qty_adj
       FROM holdings_snapshot
       WHERE benpos_date = DATE '${esc(date)}'
         AND investor_key = '${esc(investorKey)}'
         AND is_active = TRUE
         AND qty_adj > 0
       GROUP BY isin
     )
     SELECT *, COUNT(*) OVER() AS _total
     FROM pos
     ${whereSql}
     ORDER BY ${order}
     LIMIT ${pageSize} OFFSET ${offset}`,
    600_000
  );
  let total = raw.length ? asNumber(raw[0]._total) : 0;
  if (!raw.length && page > 1) {
    const countRows = await query<{ n: number }>(
      `WITH pos AS (
         SELECT isin, MAX(company_name) AS company_name, SUM(qty_adj) AS qty_adj
         FROM holdings_snapshot
         WHERE benpos_date = DATE '${esc(date)}'
           AND investor_key = '${esc(investorKey)}'
           AND is_active = TRUE
           AND qty_adj > 0
         GROUP BY isin
       )
       SELECT COUNT(*)::BIGINT AS n FROM pos ${whereSql}`,
      600_000
    );
    total = Number(countRows[0]?.n ?? 0);
  }
  const isins = raw.map((r) => String(r.isin));
  const depoMap = await investorDepositories(date, investorKey, isins);
  const rows: HistoryInvestorPositionRow[] = raw.map((r) => {
    const isin = String(r.isin);
    const qty = asNumber(r.qty_adj);
    return {
      isin,
      company_name: asNullableString(r.company_name),
      qty_adj: qty,
      share_pct: totalQty > 0 ? (qty * 100) / totalQty : 0,
      depository: depoMap.get(isin) ?? null,
    };
  });

  return {
    view: "investor-positions",
    date,
    investor: identity,
    total_qty: totalQty,
    position_count: positionCount,
    rows,
    total,
    page,
    pageSize,
    sort,
    dir,
    q,
  };
}

/* -------------------------------------------------------------------------- */
/* Compare: companies universe                                                */
/* -------------------------------------------------------------------------- */

export type HistoryCompareCompanyRow = {
  isin: string;
  company_name: string | null;
  holders_from: number;
  holders_to: number;
  holder_delta: number;
  holder_delta_pct: number | null;
  qty_from: number;
  qty_to: number;
  qty_delta: number;
  qty_delta_pct: number | null;
  hhi_from: number | null;
  hhi_to: number | null;
  hhi_delta: number | null;
  top10_from: number | null;
  top10_to: number | null;
  top10_delta_pp: number | null;
  entries: number;
  exits: number;
  continued: number;
  churn_rate: number | null;
  retention_rate: number | null;
};

export type HistoryCompareCoverage = {
  companies_from: number;
  companies_to: number;
  companies_both: number;
  only_from_count: number;
  only_to_count: number;
  only_from: { isin: string; company_name: string | null }[];
  only_to: { isin: string; company_name: string | null }[];
};

export type HistoryCompareCompaniesResult = {
  view: "compare-companies";
  from: string | null;
  to: string | null;
  snapshotCount: number;
  reason: string | null;
  rows: HistoryCompareCompanyRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: string;
  dir: "asc" | "desc";
  q: string;
  coverage: HistoryCompareCoverage | null;
};

function compareCompaniesCte(from: string, to: string): string {
  return `WITH from_own AS (
    SELECT isin, MAX(company_name) AS company_name,
           MAX(active_holder_count) AS holders_from,
           MAX(total_qty_adj) AS qty_from,
           MAX(hhi) AS hhi_from,
           MAX(top10_pct) AS top10_from
    FROM company_ownership
    WHERE benpos_date = DATE '${esc(from)}'
    GROUP BY isin
  ),
  to_own AS (
    SELECT isin, MAX(company_name) AS company_name,
           MAX(active_holder_count) AS holders_to,
           MAX(total_qty_adj) AS qty_to,
           MAX(hhi) AS hhi_to,
           MAX(top10_pct) AS top10_to
    FROM company_ownership
    WHERE benpos_date = DATE '${esc(to)}'
    GROUP BY isin
  ),
  from_active AS (
    SELECT isin, investor_key
    FROM holdings_snapshot
    WHERE benpos_date = DATE '${esc(from)}' AND is_active = TRUE AND qty_adj > 0
  ),
  to_active AS (
    SELECT isin, investor_key
    FROM holdings_snapshot
    WHERE benpos_date = DATE '${esc(to)}' AND is_active = TRUE AND qty_adj > 0
  ),
  both_active AS (
    SELECT f.isin, COUNT(*)::BIGINT AS continued
    FROM from_active f
    JOIN to_active t ON t.isin = f.isin AND t.investor_key = f.investor_key
    GROUP BY f.isin
  ),
  metrics AS (
    SELECT
      f.isin,
      COALESCE(t.company_name, f.company_name) AS company_name,
      f.holders_from,
      t.holders_to,
      f.qty_from,
      t.qty_to,
      f.hhi_from,
      t.hhi_to,
      f.top10_from,
      t.top10_to,
      COALESCE(b.continued, 0) AS continued,
      (t.holders_to - COALESCE(b.continued, 0)) AS entries,
      (f.holders_from - COALESCE(b.continued, 0)) AS exits
    FROM from_own f
    JOIN to_own t ON t.isin = f.isin
    LEFT JOIN both_active b ON b.isin = f.isin
  ),
  scored AS (
    SELECT *,
      (holders_to - holders_from) AS holder_delta,
      CASE WHEN holders_from > 0
           THEN (holders_to - holders_from) * 100.0 / holders_from ELSE NULL END AS holder_delta_pct,
      (qty_to - qty_from) AS qty_delta,
      CASE WHEN qty_from > 0
           THEN (qty_to - qty_from) * 100.0 / qty_from ELSE NULL END AS qty_delta_pct,
      (hhi_to - hhi_from) AS hhi_delta,
      (top10_to - top10_from) AS top10_delta_pp,
      CASE WHEN holders_from > 0
           THEN (entries + exits) * 1.0 / holders_from ELSE NULL END AS churn_rate,
      CASE WHEN holders_from > 0
           THEN continued * 1.0 / holders_from ELSE NULL END AS retention_rate
    FROM metrics
  )`;
}

const COMPARE_COMPANY_SORT_SQL: Record<string, string> = {
  company: "company_name",
  holder: "holder_delta_pct",
  qty: "qty_delta_pct",
  hhi: "hhi_delta",
  top10: "top10_delta_pp",
  entries: "entries",
  exits: "exits",
  churn: "churn_rate",
  retention: "retention_rate",
};

export async function historyCompareCompanies(opts: {
  from?: string;
  to?: string;
  q?: string;
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
}): Promise<HistoryCompareCompaniesResult> {
  const pair = await resolveDatePair(opts.from, opts.to);
  const q = (opts.q ?? "").trim();
  const sort = cleanSort(opts.sort, HISTORY_COMPARE_COMPANY_SORTS, "qty");
  const defaultDir = sort === "company" ? "asc" : "desc";
  const dir = cleanDir(opts.dir, sort, defaultDir);
  const { page, pageSize, offset } = pageParams(opts.page, opts.pageSize);

  if (pair.insufficient || !pair.from || !pair.to) {
    return {
      view: "compare-companies",
      from: pair.from,
      to: pair.to,
      snapshotCount: pair.dates.length,
      reason:
        pair.dates.length < 2
          ? "At least two observed snapshots are required to compare companies."
          : "No earlier observed snapshot exists before the selected end date.",
      rows: [],
      total: 0,
      page,
      pageSize,
      sort,
      dir,
      q,
      coverage: null,
    };
  }
  const { from, to } = pair;
  const cte = compareCompaniesCte(from, to);
  const where = q
    ? `WHERE (company_name ILIKE '%${esc(q)}%' OR isin ILIKE '%${esc(q)}%')`
    : "";
  const orderCol = COMPARE_COMPANY_SORT_SQL[sort];
  const order = `${orderCol} ${dir.toUpperCase()} NULLS LAST, company_name ASC NULLS LAST, isin ASC`;

  const raw = await query<Record<string, unknown>>(
    `${cte}
     SELECT *, COUNT(*) OVER() AS _total
     FROM scored
     ${where}
     ORDER BY ${order}
     LIMIT ${pageSize} OFFSET ${offset}`,
    600_000
  );
  let total = raw.length ? asNumber(raw[0]._total) : 0;
  if (!raw.length && page > 1) {
    const countRows = await query<{ n: number }>(
      `${cte} SELECT COUNT(*)::BIGINT AS n FROM scored ${where}`,
      600_000
    );
    total = Number(countRows[0]?.n ?? 0);
  }
  const rows: HistoryCompareCompanyRow[] = raw.map((r) => ({
    isin: String(r.isin),
    company_name: asNullableString(r.company_name),
    holders_from: asNumber(r.holders_from),
    holders_to: asNumber(r.holders_to),
    holder_delta: asNumber(r.holder_delta),
    holder_delta_pct: asNullableNumber(r.holder_delta_pct),
    qty_from: asNumber(r.qty_from),
    qty_to: asNumber(r.qty_to),
    qty_delta: asNumber(r.qty_delta),
    qty_delta_pct: asNullableNumber(r.qty_delta_pct),
    hhi_from: asNullableNumber(r.hhi_from),
    hhi_to: asNullableNumber(r.hhi_to),
    hhi_delta: asNullableNumber(r.hhi_delta),
    top10_from: asNullableNumber(r.top10_from),
    top10_to: asNullableNumber(r.top10_to),
    top10_delta_pp: asNullableNumber(r.top10_delta_pp),
    entries: asNumber(r.entries),
    exits: asNumber(r.exits),
    continued: asNumber(r.continued),
    churn_rate: asNullableNumber(r.churn_rate),
    retention_rate: asNullableNumber(r.retention_rate),
  }));

  const coverageCounts = await query<{
    companies_from: number;
    companies_to: number;
    companies_both: number;
  }>(
    `SELECT
       (SELECT COUNT(DISTINCT isin) FROM company_ownership WHERE benpos_date = DATE '${esc(from)}')::BIGINT AS companies_from,
       (SELECT COUNT(DISTINCT isin) FROM company_ownership WHERE benpos_date = DATE '${esc(to)}')::BIGINT AS companies_to,
       (SELECT COUNT(*) FROM (
          SELECT isin FROM company_ownership WHERE benpos_date = DATE '${esc(from)}'
          INTERSECT
          SELECT isin FROM company_ownership WHERE benpos_date = DATE '${esc(to)}'
        ))::BIGINT AS companies_both`,
    600_000
  );
  const onlyRows = await query<{
    side: string;
    isin: string;
    company_name: string | null;
  }>(
    `SELECT 'only_from' AS side, isin, MAX(company_name) AS company_name
     FROM company_ownership
     WHERE benpos_date = DATE '${esc(from)}'
       AND isin NOT IN (SELECT isin FROM company_ownership WHERE benpos_date = DATE '${esc(to)}')
     GROUP BY isin
     UNION ALL
     SELECT 'only_to' AS side, isin, MAX(company_name) AS company_name
     FROM company_ownership
     WHERE benpos_date = DATE '${esc(to)}'
       AND isin NOT IN (SELECT isin FROM company_ownership WHERE benpos_date = DATE '${esc(from)}')
     GROUP BY isin
     ORDER BY side, company_name ASC NULLS LAST, isin ASC`,
    600_000
  );
  const onlyFrom = onlyRows
    .filter((r) => r.side === "only_from")
    .slice(0, 100)
    .map((r) => ({ isin: String(r.isin), company_name: asNullableString(r.company_name) }));
  const onlyTo = onlyRows
    .filter((r) => r.side === "only_to")
    .slice(0, 100)
    .map((r) => ({ isin: String(r.isin), company_name: asNullableString(r.company_name) }));
  const onlyFromCount = onlyRows.filter((r) => r.side === "only_from").length;
  const onlyToCount = onlyRows.filter((r) => r.side === "only_to").length;
  const counts = coverageCounts[0];

  return {
    view: "compare-companies",
    from,
    to,
    snapshotCount: pair.dates.length,
    reason: null,
    rows,
    total,
    page,
    pageSize,
    sort,
    dir,
    q,
    coverage: {
      companies_from: Number(counts?.companies_from ?? 0),
      companies_to: Number(counts?.companies_to ?? 0),
      companies_both: Number(counts?.companies_both ?? 0),
      only_from_count: onlyFromCount,
      only_to_count: onlyToCount,
      only_from: onlyFrom,
      only_to: onlyTo,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Compare: company holder-set drilldown                                      */
/* -------------------------------------------------------------------------- */

export type HistoryCompanyDiffRow = {
  investor_key: string;
  holder: string | null;
  identity_confidence: string | null;
  key_type: string | null;
  qty_from: number | null;
  qty_to: number | null;
  qty_delta: number | null;
  delta_pct: number | null;
  change: "entered" | "exited" | "continued";
};

export type HistoryCompareCompanyResult = {
  view: "compare-company";
  from: string | null;
  to: string | null;
  company: { isin: string; company_name: string | null } | null;
  present_from: boolean;
  present_to: boolean;
  comparable: boolean;
  summary: {
    holders_from: number;
    holders_to: number;
    entries: number;
    exits: number;
    continued: number;
    increased: number;
    decreased: number;
    unchanged: number;
    qty_from: number;
    qty_to: number;
    qty_delta: number;
    holder_delta: number | null;
    holder_delta_pct: number | null;
    qty_delta_pct: number | null;
    hhi_delta: number | null;
    top10_delta_pp: number | null;
    churn_rate: number | null;
    retention_rate: number | null;
  } | null;
  reason: string | null;
  rows: HistoryCompanyDiffRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: string;
  dir: "asc" | "desc";
  q: string;
  change: string;
};

function companyDiffCte(from: string, to: string, isin: string): string {
  return `WITH f AS (
    SELECT investor_key,
           MAX(holder) AS holder,
           MAX(identity_confidence) AS identity_confidence,
           MAX(key_type) AS key_type,
           SUM(qty_adj) AS qty_from
    FROM holdings_snapshot
    WHERE benpos_date = DATE '${esc(from)}'
      AND isin = '${esc(isin)}'
      AND is_active = TRUE
      AND qty_adj > 0
    GROUP BY investor_key
  ),
  t AS (
    SELECT investor_key,
           MAX(holder) AS holder,
           MAX(identity_confidence) AS identity_confidence,
           MAX(key_type) AS key_type,
           SUM(qty_adj) AS qty_to
    FROM holdings_snapshot
    WHERE benpos_date = DATE '${esc(to)}'
      AND isin = '${esc(isin)}'
      AND is_active = TRUE
      AND qty_adj > 0
    GROUP BY investor_key
  ),
  diff AS (
    SELECT
      COALESCE(f.investor_key, t.investor_key) AS investor_key,
      COALESCE(t.holder, f.holder) AS holder,
      COALESCE(t.identity_confidence, f.identity_confidence) AS identity_confidence,
      COALESCE(t.key_type, f.key_type) AS key_type,
      f.qty_from,
      t.qty_to,
      CASE WHEN f.investor_key IS NULL THEN 'entered'
           WHEN t.investor_key IS NULL THEN 'exited'
           ELSE 'continued' END AS change,
      CASE WHEN f.investor_key IS NOT NULL AND t.investor_key IS NOT NULL
           THEN t.qty_to - f.qty_from ELSE NULL END AS qty_delta,
      CASE WHEN f.investor_key IS NOT NULL AND t.investor_key IS NOT NULL AND f.qty_from > 0
           THEN (t.qty_to - f.qty_from) * 100.0 / f.qty_from ELSE NULL END AS delta_pct
    FROM f
    FULL OUTER JOIN t ON t.investor_key = f.investor_key
  )`;
}

const COMPANY_DIFF_SORT_SQL: Record<string, string> = {
  holder: "holder",
  qty_from: "qty_from",
  qty_to: "qty_to",
  delta: "qty_delta",
  change: "change",
};

export async function historyCompareCompany(opts: {
  from?: string;
  to?: string;
  company: string;
  q?: string;
  change?: string;
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
}): Promise<HistoryCompareCompanyResult> {
  const isin = cleanIsin(opts.company);
  const pair = await resolveDatePair(opts.from, opts.to);
  const q = (opts.q ?? "").trim();
  const sort = cleanSort(opts.sort, HISTORY_DIFF_SORTS, "delta");
  const defaultDir = sort === "holder" || sort === "change" ? "asc" : "desc";
  const dir = cleanDir(opts.dir, sort, defaultDir);
  const { page, pageSize, offset } = pageParams(opts.page, opts.pageSize);
  const changeRaw = (opts.change ?? "").trim().toLowerCase();
  if (changeRaw && changeRaw !== "all" && !(HISTORY_CHANGES as readonly string[]).includes(changeRaw)) {
    throw new HistoryQueryError(`change must be one of: ${HISTORY_CHANGES.join(", ")}`);
  }
  const change = changeRaw === "all" ? "" : changeRaw;

  if (pair.insufficient || !pair.from || !pair.to) {
    return {
      view: "compare-company",
      from: pair.from,
      to: pair.to,
      company: { isin, company_name: null },
      present_from: false,
      present_to: false,
      comparable: false,
      summary: null,
      reason:
        pair.dates.length < 2
          ? "At least two observed snapshots are required to compare a company."
          : "No earlier observed snapshot exists before the selected end date.",
      rows: [],
      total: 0,
      page,
      pageSize,
      sort,
      dir,
      q,
      change,
    };
  }
  const { from, to } = pair;
  const ownRows = await query<{
    benpos_date: string;
    company_name: string | null;
    holders: number;
    qty: number;
    hhi: number | null;
    top10: number | null;
  }>(
    `SELECT benpos_date,
            MAX(company_name) AS company_name,
            MAX(active_holder_count) AS holders,
            MAX(total_qty_adj) AS qty,
            MAX(hhi) AS hhi,
            MAX(top10_pct) AS top10
     FROM company_ownership
     WHERE isin = '${esc(isin)}'
       AND benpos_date IN (DATE '${esc(from)}', DATE '${esc(to)}')
     GROUP BY benpos_date`,
    600_000
  );
  const fromRow = ownRows.find((r) => String(r.benpos_date) === from) ?? null;
  const toRow = ownRows.find((r) => String(r.benpos_date) === to) ?? null;
  const presentFrom = Boolean(fromRow);
  const presentTo = Boolean(toRow);
  const companyName = asNullableString(toRow?.company_name ?? fromRow?.company_name ?? null);

  const cte = companyDiffCte(from, to, isin);
  const summaryRows = await query<Record<string, unknown>>(
    `${cte}
     SELECT
       COUNT(*) FILTER (WHERE change IN ('exited', 'continued'))::BIGINT AS holders_from,
       COUNT(*) FILTER (WHERE change IN ('entered', 'continued'))::BIGINT AS holders_to,
       COUNT(*) FILTER (WHERE change = 'entered')::BIGINT AS entries,
       COUNT(*) FILTER (WHERE change = 'exited')::BIGINT AS exits,
       COUNT(*) FILTER (WHERE change = 'continued')::BIGINT AS continued,
       COUNT(*) FILTER (WHERE change = 'continued' AND qty_to > qty_from)::BIGINT AS increased,
       COUNT(*) FILTER (WHERE change = 'continued' AND qty_to < qty_from)::BIGINT AS decreased,
       COUNT(*) FILTER (WHERE change = 'continued' AND qty_to = qty_from)::BIGINT AS unchanged,
       COALESCE(SUM(qty_from), 0) AS qty_from,
       COALESCE(SUM(qty_to), 0) AS qty_to
     FROM diff`,
    600_000
  );
  const s = summaryRows[0] ?? {};
  const holdersFrom = asNumber(s.holders_from);
  const holdersTo = asNumber(s.holders_to);
  const entries = asNumber(s.entries);
  const exits = asNumber(s.exits);
  const continued = asNumber(s.continued);
  const qtyFrom = asNumber(s.qty_from);
  const qtyTo = asNumber(s.qty_to);
  const comparable = presentFrom && presentTo && Boolean(fromRow && toRow);
  const summary = {
    holders_from: holdersFrom,
    holders_to: holdersTo,
    entries,
    exits,
    continued,
    increased: asNumber(s.increased),
    decreased: asNumber(s.decreased),
    unchanged: asNumber(s.unchanged),
    qty_from: qtyFrom,
    qty_to: qtyTo,
    qty_delta: qtyTo - qtyFrom,
    holder_delta: comparable ? holdersTo - holdersFrom : null,
    holder_delta_pct: comparable && holdersFrom > 0 ? ((holdersTo - holdersFrom) * 100) / holdersFrom : null,
    qty_delta_pct: comparable && qtyFrom > 0 ? ((qtyTo - qtyFrom) * 100) / qtyFrom : null,
    hhi_delta:
      comparable && fromRow?.hhi != null && toRow?.hhi != null
        ? Number(toRow.hhi) - Number(fromRow.hhi)
        : null,
    top10_delta_pp:
      comparable && fromRow?.top10 != null && toRow?.top10 != null
        ? Number(toRow.top10) - Number(fromRow.top10)
        : null,
    churn_rate: comparable && holdersFrom > 0 ? (entries + exits) / holdersFrom : null,
    retention_rate: comparable && holdersFrom > 0 ? continued / holdersFrom : null,
  };

  const whereParts: string[] = [];
  if (change) whereParts.push(`change = '${esc(change)}'`);
  if (q) whereParts.push(`(holder ILIKE '%${esc(q)}%' OR investor_key ILIKE '%${esc(q)}%')`);
  const whereSql = whereParts.length ? `WHERE ${whereParts.join(" AND ")}` : "";
  const orderCol = COMPANY_DIFF_SORT_SQL[sort];
  const order = `${orderCol} ${dir.toUpperCase()} NULLS LAST, holder ASC NULLS LAST, investor_key ASC`;

  const raw = await query<Record<string, unknown>>(
    `${cte}
     SELECT *, COUNT(*) OVER() AS _total
     FROM diff
     ${whereSql}
     ORDER BY ${order}
     LIMIT ${pageSize} OFFSET ${offset}`,
    600_000
  );
  let total = raw.length ? asNumber(raw[0]._total) : 0;
  if (!raw.length && page > 1) {
    const countRows = await query<{ n: number }>(
      `${cte} SELECT COUNT(*)::BIGINT AS n FROM diff ${whereSql}`,
      600_000
    );
    total = Number(countRows[0]?.n ?? 0);
  }
  const rows: HistoryCompanyDiffRow[] = raw.map((r) => ({
    investor_key: String(r.investor_key),
    holder: asNullableString(r.holder),
    identity_confidence: asNullableString(r.identity_confidence),
    key_type: asNullableString(r.key_type),
    qty_from: asNullableNumber(r.qty_from),
    qty_to: asNullableNumber(r.qty_to),
    qty_delta: asNullableNumber(r.qty_delta),
    delta_pct: asNullableNumber(r.delta_pct),
    change: String(r.change) as HistoryCompanyDiffRow["change"],
  }));

  return {
    view: "compare-company",
    from,
    to,
    company: { isin, company_name: companyName },
    present_from: presentFrom,
    present_to: presentTo,
    comparable,
    summary,
    reason: comparable
      ? null
      : `Company ${companyName ?? isin} is not observed on both selected dates; deltas are flagged, not computed as zero.`,
    rows,
    total,
    page,
    pageSize,
    sort,
    dir,
    q,
    change,
  };
}

/* -------------------------------------------------------------------------- */
/* Compare: investor portfolio diff                                           */
/* -------------------------------------------------------------------------- */

export type HistoryInvestorDiffRow = {
  isin: string;
  company_name: string | null;
  qty_from: number | null;
  qty_to: number | null;
  qty_delta: number | null;
  delta_pct: number | null;
  change: "entered" | "exited" | "continued";
  direction: "increased" | "decreased" | "unchanged" | null;
};

export type HistoryCompareInvestorResult = {
  view: "compare-investor";
  from: string | null;
  to: string | null;
  investor: {
    investor_key: string;
    holder: string | null;
    identity_confidence: string | null;
    key_type: string | null;
  } | null;
  summary: {
    companies_from: number;
    companies_to: number;
    entries: number;
    exits: number;
    continued: number;
    increased: number;
    decreased: number;
    unchanged: number;
    qty_from: number;
    qty_to: number;
    qty_delta: number;
  } | null;
  reason: string | null;
  rows: HistoryInvestorDiffRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: string;
  dir: "asc" | "desc";
  q: string;
  change: string;
};

function investorDiffCte(from: string, to: string, investorKey: string): string {
  return `WITH f AS (
    SELECT isin,
           MAX(company_name) AS company_name,
           SUM(qty_adj) AS qty_from
    FROM holdings_snapshot
    WHERE benpos_date = DATE '${esc(from)}'
      AND investor_key = '${esc(investorKey)}'
      AND is_active = TRUE
      AND qty_adj > 0
    GROUP BY isin
  ),
  t AS (
    SELECT isin,
           MAX(company_name) AS company_name,
           SUM(qty_adj) AS qty_to
    FROM holdings_snapshot
    WHERE benpos_date = DATE '${esc(to)}'
      AND investor_key = '${esc(investorKey)}'
      AND is_active = TRUE
      AND qty_adj > 0
    GROUP BY isin
  ),
  diff AS (
    SELECT
      COALESCE(f.isin, t.isin) AS isin,
      COALESCE(t.company_name, f.company_name) AS company_name,
      f.qty_from,
      t.qty_to,
      CASE WHEN f.isin IS NULL THEN 'entered'
           WHEN t.isin IS NULL THEN 'exited'
           ELSE 'continued' END AS change,
      CASE WHEN f.isin IS NOT NULL AND t.isin IS NOT NULL THEN
        CASE WHEN t.qty_to > f.qty_from THEN 'increased'
             WHEN t.qty_to < f.qty_from THEN 'decreased'
             ELSE 'unchanged' END
      ELSE NULL END AS direction,
      CASE WHEN f.isin IS NOT NULL AND t.isin IS NOT NULL
           THEN t.qty_to - f.qty_from ELSE NULL END AS qty_delta,
      CASE WHEN f.isin IS NOT NULL AND t.isin IS NOT NULL AND f.qty_from > 0
           THEN (t.qty_to - f.qty_from) * 100.0 / f.qty_from ELSE NULL END AS delta_pct
    FROM f
    FULL OUTER JOIN t ON t.isin = f.isin
  )`;
}

const INVESTOR_DIFF_SORT_SQL: Record<string, string> = {
  company: "company_name",
  qty_from: "qty_from",
  qty_to: "qty_to",
  delta: "qty_delta",
  change: "change",
};

export async function historyCompareInvestor(opts: {
  from?: string;
  to?: string;
  investor: string;
  q?: string;
  change?: string;
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
}): Promise<HistoryCompareInvestorResult> {
  const investorKey = cleanInvestorKey(opts.investor);
  const pair = await resolveDatePair(opts.from, opts.to);
  const q = (opts.q ?? "").trim();
  const sort = cleanSort(opts.sort, HISTORY_INVESTOR_DIFF_SORTS, "delta");
  const defaultDir = sort === "company" || sort === "change" ? "asc" : "desc";
  const dir = cleanDir(opts.dir, sort, defaultDir);
  const { page, pageSize, offset } = pageParams(opts.page, opts.pageSize);
  const changeRaw = (opts.change ?? "").trim().toLowerCase();
  if (
    changeRaw &&
    changeRaw !== "all" &&
    !(HISTORY_INVESTOR_CHANGES as readonly string[]).includes(changeRaw)
  ) {
    throw new HistoryQueryError(
      `change must be one of: ${HISTORY_INVESTOR_CHANGES.join(", ")}`
    );
  }
  const change = changeRaw === "all" ? "" : changeRaw;
  const identity = await investorIdentity(investorKey);

  if (pair.insufficient || !pair.from || !pair.to) {
    return {
      view: "compare-investor",
      from: pair.from,
      to: pair.to,
      investor: identity,
      summary: null,
      reason:
        pair.dates.length < 2
          ? "At least two observed snapshots are required to compare an investor."
          : "No earlier observed snapshot exists before the selected end date.",
      rows: [],
      total: 0,
      page,
      pageSize,
      sort,
      dir,
      q,
      change,
    };
  }
  const { from, to } = pair;
  const cte = investorDiffCte(from, to, investorKey);
  const summaryRows = await query<Record<string, unknown>>(
    `${cte}
     SELECT
       COUNT(*) FILTER (WHERE change IN ('exited', 'continued'))::BIGINT AS companies_from,
       COUNT(*) FILTER (WHERE change IN ('entered', 'continued'))::BIGINT AS companies_to,
       COUNT(*) FILTER (WHERE change = 'entered')::BIGINT AS entries,
       COUNT(*) FILTER (WHERE change = 'exited')::BIGINT AS exits,
       COUNT(*) FILTER (WHERE change = 'continued')::BIGINT AS continued,
       COUNT(*) FILTER (WHERE direction = 'increased')::BIGINT AS increased,
       COUNT(*) FILTER (WHERE direction = 'decreased')::BIGINT AS decreased,
       COUNT(*) FILTER (WHERE direction = 'unchanged')::BIGINT AS unchanged,
       COALESCE(SUM(qty_from), 0) AS qty_from,
       COALESCE(SUM(qty_to), 0) AS qty_to
     FROM diff`,
    600_000
  );
  const s = summaryRows[0] ?? {};
  const qtyFrom = asNumber(s.qty_from);
  const qtyTo = asNumber(s.qty_to);
  const summary = {
    companies_from: asNumber(s.companies_from),
    companies_to: asNumber(s.companies_to),
    entries: asNumber(s.entries),
    exits: asNumber(s.exits),
    continued: asNumber(s.continued),
    increased: asNumber(s.increased),
    decreased: asNumber(s.decreased),
    unchanged: asNumber(s.unchanged),
    qty_from: qtyFrom,
    qty_to: qtyTo,
    qty_delta: qtyTo - qtyFrom,
  };

  const whereParts: string[] = [];
  if (change) {
    if (change === "entered" || change === "exited" || change === "continued") {
      whereParts.push(`change = '${esc(change)}'`);
    } else {
      whereParts.push(`direction = '${esc(change)}'`);
    }
  }
  if (q) whereParts.push(`(company_name ILIKE '%${esc(q)}%' OR isin ILIKE '%${esc(q)}%')`);
  const whereSql = whereParts.length ? `WHERE ${whereParts.join(" AND ")}` : "";
  const orderCol = INVESTOR_DIFF_SORT_SQL[sort];
  const order = `${orderCol} ${dir.toUpperCase()} NULLS LAST, company_name ASC NULLS LAST, isin ASC`;

  const raw = await query<Record<string, unknown>>(
    `${cte}
     SELECT *, COUNT(*) OVER() AS _total
     FROM diff
     ${whereSql}
     ORDER BY ${order}
     LIMIT ${pageSize} OFFSET ${offset}`,
    600_000
  );
  let total = raw.length ? asNumber(raw[0]._total) : 0;
  if (!raw.length && page > 1) {
    const countRows = await query<{ n: number }>(
      `${cte} SELECT COUNT(*)::BIGINT AS n FROM diff ${whereSql}`,
      600_000
    );
    total = Number(countRows[0]?.n ?? 0);
  }
  const rows: HistoryInvestorDiffRow[] = raw.map((r) => ({
    isin: String(r.isin),
    company_name: asNullableString(r.company_name),
    qty_from: asNullableNumber(r.qty_from),
    qty_to: asNullableNumber(r.qty_to),
    qty_delta: asNullableNumber(r.qty_delta),
    delta_pct: asNullableNumber(r.delta_pct),
    change: String(r.change) as HistoryInvestorDiffRow["change"],
    direction: (asNullableString(r.direction) as HistoryInvestorDiffRow["direction"]) ?? null,
  }));

  return {
    view: "compare-investor",
    from,
    to,
    investor: identity,
    summary,
    reason: null,
    rows,
    total,
    page,
    pageSize,
    sort,
    dir,
    q,
    change,
  };
}

/* -------------------------------------------------------------------------- */
/* Pattern search: reference-based nearest neighbour over company-date changes */
/* -------------------------------------------------------------------------- */

export const PATTERN_METRICS = [
  "holder_change_pct",
  "qty_change_pct",
  "hhi_change",
  "top10_change_pp",
  "entry_rate_pct",
  "exit_rate_pct",
] as const;
export type PatternMetric = (typeof PATTERN_METRICS)[number];

const PATTERN_FLOORS: Record<PatternMetric, number> = {
  holder_change_pct: 5,
  qty_change_pct: 5,
  hhi_change: 25,
  top10_change_pp: 2,
  entry_rate_pct: 2,
  exit_rate_pct: 2,
};

type PatternMetrics = Record<PatternMetric, number | null>;

export type HistoryPatternRow = {
  rank: number;
  isin: string;
  company_name: string | null;
  benpos_date: string;
  prev_date: string;
  similarity: number;
  distance: number;
  metrics: Record<PatternMetric, number>;
  holder_change_pct: number;
  qty_change_pct: number;
  hhi_change: number;
  top10_change_pp: number;
  entry_rate_pct: number;
  exit_rate_pct: number;
};

export type HistoryPatternSearchResult = {
  view: "pattern-search";
  date: string;
  company: { isin: string; company_name: string | null } | null;
  reference: {
    isin: string;
    company_name: string | null;
    benpos_date: string;
    prev_date: string;
    metrics: Record<PatternMetric, number>;
    holder_change_pct: number;
    qty_change_pct: number;
    hhi_change: number;
    top10_change_pp: number;
    entry_rate_pct: number;
    exit_rate_pct: number;
  } | null;
  candidate_count: number;
  scales: Record<PatternMetric, { median: number; mad: number; scale: number }> | null;
  rows: HistoryPatternRow[];
  snapshotCount: number;
  reason: string | null;
};

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function rowMetrics(r: Record<string, unknown>): PatternMetrics {
  const prevHolders = asNumber(r.prev_holders);
  const prevQty = asNumber(r.prev_qty);
  const curHolders = asNumber(r.active_holder_count);
  const curQty = asNumber(r.total_qty_adj);
  const curHhi = asNullableNumber(r.hhi);
  const prevHhi = asNullableNumber(r.prev_hhi);
  const curTop10 = asNullableNumber(r.top10_pct);
  const prevTop10 = asNullableNumber(r.prev_top10);
  const entries = asNumber(r.entries);
  const exits = asNumber(r.exits);
  return {
    holder_change_pct: prevHolders > 0 ? ((curHolders - prevHolders) * 100) / prevHolders : null,
    qty_change_pct: prevQty > 0 ? ((curQty - prevQty) * 100) / prevQty : null,
    hhi_change: curHhi !== null && prevHhi !== null ? curHhi - prevHhi : null,
    top10_change_pp: curTop10 !== null && prevTop10 !== null ? curTop10 - prevTop10 : null,
    entry_rate_pct: prevHolders > 0 ? (entries * 100) / prevHolders : null,
    exit_rate_pct: prevHolders > 0 ? (exits * 100) / prevHolders : null,
  };
}

function completeMetrics(m: PatternMetrics): Record<PatternMetric, number> | null {
  const out = {} as Record<PatternMetric, number>;
  for (const key of PATTERN_METRICS) {
    const v = m[key];
    if (v === null || !Number.isFinite(v)) return null;
    out[key] = v;
  }
  return out;
}

export async function historyPatternSearch(opts: {
  company: string;
  date?: string;
}): Promise<HistoryPatternSearchResult> {
  const refIsin = cleanIsin(opts.company);
  const date = await resolveObservedDate(opts.date);
  const dates = await historyDates();
  const empty = (reason: string, companyName: string | null = null): HistoryPatternSearchResult => ({
    view: "pattern-search",
    date,
    company: { isin: refIsin, company_name: companyName },
    reference: null,
    candidate_count: 0,
    scales: null,
    rows: [],
    snapshotCount: dates.length,
    reason,
  });
  if (dates.length < 2) {
    return empty("At least two observed snapshots are required for historical pattern search.");
  }

  const raw = await query<Record<string, unknown>>(
    `WITH own AS (
       SELECT benpos_date, isin, company_name, active_holder_count, total_qty_adj,
              hhi, top10_pct,
              LAG(benpos_date) OVER (PARTITION BY isin ORDER BY benpos_date) AS prev_date,
              LAG(active_holder_count) OVER (PARTITION BY isin ORDER BY benpos_date) AS prev_holders,
              LAG(total_qty_adj) OVER (PARTITION BY isin ORDER BY benpos_date) AS prev_qty,
              LAG(hhi) OVER (PARTITION BY isin ORDER BY benpos_date) AS prev_hhi,
              LAG(top10_pct) OVER (PARTITION BY isin ORDER BY benpos_date) AS prev_top10
       FROM company_ownership
     ),
     pairs AS (
       SELECT * FROM own
       WHERE prev_date IS NOT NULL
         AND benpos_date <= DATE '${esc(date)}'
     ),
     cur_active AS (
       SELECT p.isin, p.benpos_date, h.investor_key
       FROM pairs p
       JOIN holdings_snapshot h
         ON h.isin = p.isin
        AND h.benpos_date = p.benpos_date
        AND h.is_active = TRUE
        AND h.qty_adj > 0
     ),
     prev_active AS (
       SELECT p.isin, p.benpos_date, h.investor_key
       FROM pairs p
       JOIN holdings_snapshot h
         ON h.isin = p.isin
        AND h.benpos_date = p.prev_date
        AND h.is_active = TRUE
        AND h.qty_adj > 0
     ),
     entries AS (
       SELECT c.isin, c.benpos_date, COUNT(*)::BIGINT AS entries
       FROM cur_active c
       WHERE NOT EXISTS (
         SELECT 1 FROM prev_active pv
         WHERE pv.isin = c.isin
           AND pv.benpos_date = c.benpos_date
           AND pv.investor_key = c.investor_key
       )
       GROUP BY c.isin, c.benpos_date
     ),
     exits AS (
       SELECT pv.isin, pv.benpos_date, COUNT(*)::BIGINT AS exits
       FROM prev_active pv
       WHERE NOT EXISTS (
         SELECT 1 FROM cur_active c
         WHERE c.isin = pv.isin
           AND c.benpos_date = pv.benpos_date
           AND c.investor_key = pv.investor_key
       )
       GROUP BY pv.isin, pv.benpos_date
     )
     SELECT p.benpos_date, p.prev_date, p.isin, p.company_name,
            p.active_holder_count, p.prev_holders,
            p.total_qty_adj, p.prev_qty,
            p.hhi, p.prev_hhi, p.top10_pct, p.prev_top10,
            COALESCE(e.entries, 0) AS entries,
            COALESCE(x.exits, 0) AS exits
     FROM pairs p
     LEFT JOIN entries e ON e.isin = p.isin AND e.benpos_date = p.benpos_date
     LEFT JOIN exits x ON x.isin = p.isin AND x.benpos_date = p.benpos_date
     ORDER BY p.benpos_date DESC, p.isin ASC`,
    600_000
  );

  const refRow = raw.find(
    (r) => String(r.isin) === refIsin && String(r.benpos_date) === date
  );
  const refName = refRow ? asNullableString(refRow.company_name) : null;
  if (!refRow) {
    const observed = await query<{ company_name: string | null }>(
      `SELECT company_name FROM company_ownership
       WHERE isin = '${esc(refIsin)}' AND benpos_date = DATE '${esc(date)}'
       LIMIT 1`,
      600_000
    );
    if (observed.length) {
      return empty(
        "Reference company has no previous observed snapshot to compare against.",
        asNullableString(observed[0].company_name)
      );
    }
    return empty("Reference company is not observed on the selected date.", refName);
  }
  const refComplete = completeMetrics(rowMetrics(refRow));
  if (!refComplete) {
    return empty("Reference observation has insufficient prior data for pattern search.", refName);
  }
  const refPrevDate = String(refRow.prev_date);
  const reference = {
    isin: refIsin,
    company_name: refName,
    benpos_date: date,
    prev_date: refPrevDate,
    metrics: refComplete,
    ...refComplete,
  };

  const candidates = raw
    .filter((r) => String(r.isin) !== refIsin)
    .map((r) => ({
      row: r,
      metrics: completeMetrics(rowMetrics(r)),
    }))
    .filter(
      (c): c is { row: Record<string, unknown>; metrics: Record<PatternMetric, number> } =>
        c.metrics !== null
    );

  if (!candidates.length) {
    return {
      ...empty(
        "No other company-date observations with a previous snapshot are available for comparison.",
        refName
      ),
      reference,
    };
  }

  const scales = {} as Record<PatternMetric, { median: number; mad: number; scale: number }>;
  for (const key of PATTERN_METRICS) {
    const vals = candidates.map((c) => c.metrics[key]);
    const med = median(vals);
    const mad = median(vals.map((v) => Math.abs(v - med)));
    const scale = Math.max(1.4826 * mad, PATTERN_FLOORS[key]);
    scales[key] = { median: med, mad, scale };
  }

  const scored = candidates.map((c) => {
    let sq = 0;
    for (const key of PATTERN_METRICS) {
      const z = (c.metrics[key] - refComplete[key]) / scales[key].scale;
      sq += z * z;
    }
    const distance = Math.sqrt(sq);
    return {
      row: c.row,
      metrics: c.metrics,
      distance,
      similarity: Math.exp(-distance / 2),
    };
  });
  scored.sort(
    (a, b) =>
      a.distance - b.distance ||
      String(b.row.benpos_date).localeCompare(String(a.row.benpos_date)) ||
      String(a.row.isin).localeCompare(String(b.row.isin))
  );
  const rows: HistoryPatternRow[] = scored.slice(0, 25).map((s, i) => ({
    rank: i + 1,
    isin: String(s.row.isin),
    company_name: asNullableString(s.row.company_name),
    benpos_date: String(s.row.benpos_date),
    prev_date: String(s.row.prev_date),
    similarity: s.similarity,
    distance: s.distance,
    metrics: s.metrics,
    ...s.metrics,
  }));

  return {
    view: "pattern-search",
    date,
    company: { isin: refIsin, company_name: refName },
    reference,
    candidate_count: candidates.length,
    scales,
    rows,
    snapshotCount: dates.length,
    reason: null,
  };
}

/* -------------------------------------------------------------------------- */
/* Network replay: bounded cluster frame + diff vs previous frame             */
/* -------------------------------------------------------------------------- */

export type HistoryReplayNode = {
  id: string;
  type: "company" | "investor";
  key: string;
  label: string;
  depth: number;
  isin?: string;
  company_name?: string | null;
  holders?: number;
  investor_key?: string;
  holder?: string | null;
  companies_held?: number;
  identity_confidence?: string | null;
  key_type?: string | null;
};

export type HistoryReplayEdge = {
  source: string;
  target: string;
  common: number;
  union: number;
  jaccard: number;
  overlap_share: number;
};

export type HistoryReplayFrameResult = {
  view: "replay-frame";
  seedType: "company" | "investor";
  seed: string;
  seedLabel: string | null;
  from: string | null;
  to: string | null;
  dates: string[]; // observed dates in range, ascending
  date: string | null;
  index: number;
  prevDate: string | null;
  nextDate: string | null;
  seedPresent: boolean;
  nodes: HistoryReplayNode[];
  edges: HistoryReplayEdge[];
  caps: { max_nodes: number; max_edges: number };
  truncated: boolean;
  thresholds: { min_common: number; min_jaccard: number } | { min_shared: number; min_jaccard: number } | null;
  summary: { nodes: number; edges: number; members: string[] };
  diff: {
    prev_date: string;
    added_nodes: HistoryReplayNode[];
    removed_nodes: HistoryReplayNode[];
    added_edges: HistoryReplayEdge[];
    removed_edges: HistoryReplayEdge[];
    added_members: string[];
    removed_members: string[];
  } | null;
  reason: string | null;
};

function companyReplayFrame(
  date: string,
  isin: string,
  cluster: Awaited<ReturnType<typeof networkCompanyClusters>>
): { nodes: HistoryReplayNode[]; edges: HistoryReplayEdge[] } {
  const nodes: HistoryReplayNode[] = cluster.nodes.map((n) => ({
    id: `company:${n.isin}`,
    type: "company",
    key: n.isin,
    label: n.company_name ?? n.isin,
    depth: n.isin === isin ? 0 : 1,
    isin: n.isin,
    company_name: n.company_name,
    holders: n.holders,
  }));
  const edges: HistoryReplayEdge[] = cluster.edges.map((e) => ({
    source: `company:${e.source}`,
    target: `company:${e.target}`,
    common: e.common,
    union: e.union,
    jaccard: e.jaccard,
    overlap_share: e.overlap_share,
  }));
  return { nodes, edges };
}

function investorReplayFrame(
  date: string,
  investorKey: string,
  cluster: Awaited<ReturnType<typeof networkShareholderClusters>>
): { nodes: HistoryReplayNode[]; edges: HistoryReplayEdge[] } {
  const nodes: HistoryReplayNode[] = cluster.nodes.map((n) => ({
    id: `investor:${n.investor_key}`,
    type: "investor",
    key: n.investor_key,
    label: n.holder ?? n.investor_key,
    depth: n.investor_key === investorKey ? 0 : 1,
    investor_key: n.investor_key,
    holder: n.holder,
    companies_held: n.companies_held,
    identity_confidence: n.identity_confidence,
    key_type: n.key_type,
  }));
  const edges: HistoryReplayEdge[] = cluster.edges.map((e) => ({
    source: `investor:${e.source}`,
    target: `investor:${e.target}`,
    common: e.common,
    union: e.union,
    jaccard: e.jaccard,
    overlap_share: e.overlap_share,
  }));
  return { nodes, edges };
}

export async function historyReplayFrame(opts: {
  seedType?: string;
  seed_type?: string;
  seed: string;
  date?: string;
  from?: string;
  to?: string;
}): Promise<HistoryReplayFrameResult> {
  const seedTypeRaw = (opts.seedType ?? opts.seed_type ?? "").trim().toLowerCase();
  if (seedTypeRaw !== "company" && seedTypeRaw !== "investor") {
    throw new HistoryQueryError("seedType must be company or investor");
  }
  const seedType = seedTypeRaw as "company" | "investor";
  const seed = seedType === "company" ? cleanIsin(opts.seed) : cleanInvestorKey(opts.seed);
  const range = await resolveReplayRange(opts.from, opts.to);
  const caps = {
    max_nodes: NETWORK_CLUSTER_MAX_NODES,
    max_edges: NETWORK_CLUSTER_MAX_EDGES,
  };
  const emptyFrame = (
    reason: string,
    date: string | null
  ): HistoryReplayFrameResult => ({
    view: "replay-frame",
    seedType,
    seed,
    seedLabel: null,
    from: range.from,
    to: range.to,
    dates: range.rangeDates,
    date,
    index: date ? range.rangeDates.indexOf(date) : -1,
    prevDate: null,
    nextDate: null,
    seedPresent: false,
    nodes: [],
    edges: [],
    caps,
    truncated: false,
    thresholds: null,
    summary: { nodes: 0, edges: 0, members: [] },
    diff: null,
    reason,
  });
  if (range.dates.length < 2) {
    return emptyFrame(
      "At least two observed snapshots are required for network replay.",
      range.rangeDates[range.rangeDates.length - 1] ?? null
    );
  }
  let date: string;
  if (opts.date && opts.date.trim()) {
    const d = opts.date.trim();
    if (!isIsoDate(d)) throw new HistoryQueryError("invalid date");
    if (!range.dates.includes(d)) {
      throw new HistoryQueryError("date is not in snapshot history");
    }
    if (!range.rangeDates.includes(d)) {
      throw new HistoryQueryError("date is not in the selected replay range");
    }
    date = d;
  } else {
    date = range.rangeDates[0];
  }
  const index = range.rangeDates.indexOf(date);
  const prevDate = index > 0 ? range.rangeDates[index - 1] : null;
  const nextDate = index >= 0 && index + 1 < range.rangeDates.length ? range.rangeDates[index + 1] : null;

  const loadCluster = async (d: string) => {
    if (seedType === "company") {
      const cluster = await networkCompanyClusters({ date: d, company: seed });
      return {
        cluster,
        mapped: companyReplayFrame(d, seed, cluster),
        thresholds: cluster.thresholds,
        seedLabel:
          cluster.seed?.company_name ?? cluster.seed?.isin ?? null,
        seedPresent: cluster.seedPresent,
        truncated: cluster.truncated,
      };
    }
    const cluster = await networkShareholderClusters({ date: d, investor: seed });
    return {
      cluster,
      mapped: investorReplayFrame(d, seed, cluster),
      thresholds: cluster.thresholds,
      seedLabel: cluster.seed?.holder ?? cluster.seed?.investor_key ?? null,
      seedPresent: cluster.seedPresent,
      truncated: cluster.truncated,
    };
  };

  const current = await loadCluster(date);
  const previous = prevDate ? await loadCluster(prevDate) : null;

  let diff: HistoryReplayFrameResult["diff"] = null;
  if (previous && prevDate) {
    const curNodeMap = new Map(current.mapped.nodes.map((n) => [n.id, n]));
    const prevNodeMap = new Map(previous.mapped.nodes.map((n) => [n.id, n]));
    const addedNodes = current.mapped.nodes.filter((n) => !prevNodeMap.has(n.id));
    const removedNodes = previous.mapped.nodes.filter((n) => !curNodeMap.has(n.id));
    const edgeKey = (e: HistoryReplayEdge) => `${e.source}|${e.target}`;
    const curEdgeMap = new Map(current.mapped.edges.map((e) => [edgeKey(e), e]));
    const prevEdgeMap = new Map(previous.mapped.edges.map((e) => [edgeKey(e), e]));
    const addedEdges = current.mapped.edges.filter((e) => !prevEdgeMap.has(edgeKey(e)));
    const removedEdges = previous.mapped.edges.filter((e) => !curEdgeMap.has(edgeKey(e)));
    diff = {
      prev_date: prevDate,
      added_nodes: addedNodes,
      removed_nodes: removedNodes,
      added_edges: addedEdges,
      removed_edges: removedEdges,
      added_members: addedNodes.map((n) => n.label),
      removed_members: removedNodes.map((n) => n.label),
    };
  }

  return {
    view: "replay-frame",
    seedType,
    seed,
    seedLabel: current.seedLabel ?? previous?.seedLabel ?? null,
    from: range.from,
    to: range.to,
    dates: range.rangeDates,
    date,
    index,
    prevDate,
    nextDate,
    seedPresent: current.seedPresent,
    nodes: current.mapped.nodes,
    edges: current.mapped.edges,
    caps,
    truncated: current.truncated,
    thresholds: current.thresholds,
    summary: {
      nodes: current.mapped.nodes.length,
      edges: current.mapped.edges.length,
      members: current.mapped.nodes.map((n) => n.label),
    },
    diff,
    reason: null,
  };
}
