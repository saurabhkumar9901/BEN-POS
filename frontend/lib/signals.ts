import { esc, query } from "./db";

/* -------------------------------------------------------------------------- */
/* Signals: explainable unusual ownership activity                            */
/* -------------------------------------------------------------------------- */

export const SIGNAL_TABS = ["companies", "investors"] as const;
export type SignalTab = (typeof SIGNAL_TABS)[number];

export const SIGNAL_VIEWS = ["companies", "investors", "cluster-members"] as const;
export type SignalView = (typeof SIGNAL_VIEWS)[number];

export const COMPANY_SIGNAL_TYPES = [
  "company_anomaly",
  "unusual_entry_cluster",
  "unusual_exit_cluster",
  "emerging_ownership_cluster",
] as const;
export type CompanySignalType = (typeof COMPANY_SIGNAL_TYPES)[number];

export const INVESTOR_SIGNAL_TYPES = [
  "persistent_accumulator",
  "persistent_reducer",
  "investor_activity_spike",
] as const;
export type InvestorSignalType = (typeof INVESTOR_SIGNAL_TYPES)[number];

export const SIGNAL_SEVERITIES = ["high", "medium", "low"] as const;
export type SignalSeverity = (typeof SIGNAL_SEVERITIES)[number];

export const SIGNAL_WINDOWS = [1, 4, 12, 26, 52] as const;
export const SIGNAL_BASELINE_WINDOWS = [12, 26, 52] as const;
export const SIGNAL_CLUSTER_WINDOWS = [1, 4, 12] as const;
export const SIGNAL_STREAKS = [4, 8, 12, 26] as const;

export const SIGNAL_SORTS = ["score", "severity", "entity", "type"] as const;
export type SignalSort = (typeof SIGNAL_SORTS)[number];

export const SIGNAL_TYPE_LABELS: Record<string, string> = {
  company_anomaly: "Company anomaly",
  unusual_entry_cluster: "Unusual entry cluster",
  unusual_exit_cluster: "Unusual exit cluster",
  emerging_ownership_cluster: "Emerging ownership cluster",
  persistent_accumulator: "Persistent accumulator",
  persistent_reducer: "Persistent reducer",
  investor_activity_spike: "Investor activity spike",
};

export const SIGNAL_TYPE_DESCRIPTIONS: Record<string, string> = {
  company_anomaly:
    "Two or more ownership metrics moved unusually (or one moved very unusually) versus the company's own trailing observations.",
  unusual_entry_cluster:
    "Unusually many new or re-entered holders versus the company's trailing observations (at least 10).",
  unusual_exit_cluster:
    "Unusually many exits versus the company's trailing observations (at least 10).",
  emerging_ownership_cluster:
    "At least 3 target-company entrants previously held the same seed company at the baseline date (seed had at least 5 active holders).",
  persistent_accumulator:
    "An investor increased a position for at least 4 consecutive observed periods.",
  persistent_reducer:
    "An investor reduced a position for at least 4 consecutive observed periods.",
  investor_activity_spike:
    "An investor's portfolio activity count (entries + exits + increases + reductions) was unusually high versus their own trailing observed pairs (at least 3 changes).",
};

const DEFAULT_WINDOW: Record<string, number> = {
  company_anomaly: 12,
  unusual_entry_cluster: 12,
  unusual_exit_cluster: 12,
  emerging_ownership_cluster: 4,
  investor_activity_spike: 12,
};

export class SignalsQueryError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "SignalsQueryError";
  }
}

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
  if (!/^INE[A-Z0-9]{9}$/.test(v)) throw new SignalsQueryError("invalid ISIN");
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

function parseDetails(value: unknown): SignalDetails {
  if (value === null || value === undefined || value === "") return null;
  if (Array.isArray(value)) return value;
  if (typeof value === "object") return value as Record<string, unknown>;
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object") {
        return parsed as SignalDetails;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export async function signalsDates(): Promise<string[]> {
  const rows = await query<{ benpos_date: string }>(
    "SELECT DISTINCT benpos_date FROM company_ownership ORDER BY benpos_date DESC",
    600_000
  );
  return rows.map((r) => String(r.benpos_date));
}

async function resolveSignalDate(date?: string): Promise<string> {
  const dates = await signalsDates();
  if (!dates.length) throw new SignalsQueryError("no snapshot history");
  if (!date) return dates[0];
  const d = date.trim();
  if (!isIsoDate(d)) throw new SignalsQueryError("invalid date");
  if (!dates.includes(d)) throw new SignalsQueryError("date is not in snapshot history");
  return d;
}

function cleanType(tab: SignalTab, raw?: string): string {
  const v = (raw ?? "").trim().toLowerCase();
  if (!v || v === "all") return "";
  const allowed = tab === "companies" ? COMPANY_SIGNAL_TYPES : INVESTOR_SIGNAL_TYPES;
  if (!(allowed as readonly string[]).includes(v)) {
    throw new SignalsQueryError(`type must be one of: ${allowed.join(", ")}`);
  }
  return v;
}

function cleanSeverity(raw?: string): string {
  const v = (raw ?? "").trim().toLowerCase();
  if (!v || v === "all") return "";
  if (!(SIGNAL_SEVERITIES as readonly string[]).includes(v)) {
    throw new SignalsQueryError(`severity must be one of: ${SIGNAL_SEVERITIES.join(", ")}`);
  }
  return v;
}

function cleanWindow(raw?: string | number): number | null {
  if (raw === undefined || raw === null) return null;
  const t = String(raw).trim().toLowerCase();
  if (!t || t === "all" || t === "default") return null;
  const n = Number(t);
  if (!Number.isInteger(n) || !(SIGNAL_WINDOWS as readonly number[]).includes(n)) {
    throw new SignalsQueryError(`window must be one of: ${SIGNAL_WINDOWS.join(", ")}`);
  }
  return n;
}

function cleanMinStreak(raw?: string | number): number {
  if (raw === undefined || raw === null || String(raw).trim() === "") return 4;
  const n = Number(raw);
  if (!Number.isInteger(n) || !(SIGNAL_STREAKS as readonly number[]).includes(n)) {
    throw new SignalsQueryError(`minStreak must be one of: ${SIGNAL_STREAKS.join(", ")}`);
  }
  return n;
}

function cleanSort(raw?: string): SignalSort {
  const v = (raw ?? "").trim().toLowerCase();
  if (!v) return "score";
  if (!(SIGNAL_SORTS as readonly string[]).includes(v)) {
    throw new SignalsQueryError(`sort must be one of: ${SIGNAL_SORTS.join(", ")}`);
  }
  return v as SignalSort;
}

function cleanDir(raw: string | undefined, sort: SignalSort): "asc" | "desc" {
  const v = (raw ?? "").trim().toLowerCase();
  if (!v) return sort === "entity" || sort === "type" ? "asc" : "desc";
  if (v !== "asc" && v !== "desc") {
    throw new SignalsQueryError("dir must be asc or desc");
  }
  return v;
}

function pageParams(page?: number, pageSize?: number) {
  const p = Math.max(1, Math.floor(Number(page) || 1));
  const ps = Math.min(100, Math.max(1, Math.floor(Number(pageSize) || 50)));
  return { page: p, pageSize: ps, offset: (p - 1) * ps };
}

const SEVERITY_RANK = "CASE severity WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END";

function companyOrder(sort: SignalSort, dir: "asc" | "desc"): string {
  const d = dir.toUpperCase();
  switch (sort) {
    case "severity":
      return `${SEVERITY_RANK} ${d}, score DESC NULLS LAST, company_name ASC NULLS LAST, isin ASC, signal_type ASC`;
    case "entity":
      return `company_name ${d} NULLS LAST, isin ASC, score DESC NULLS LAST, signal_type ASC`;
    case "type":
      return `signal_type ${d}, score DESC NULLS LAST, company_name ASC NULLS LAST, isin ASC`;
    default:
      return `score ${d} NULLS LAST, ${SEVERITY_RANK} DESC, company_name ASC NULLS LAST, isin ASC, signal_type ASC`;
  }
}

function investorOrder(sort: SignalSort, dir: "asc" | "desc"): string {
  const d = dir.toUpperCase();
  switch (sort) {
    case "severity":
      return `${SEVERITY_RANK} ${d}, score DESC NULLS LAST, holder ASC NULLS LAST, investor_key ASC, signal_type ASC`;
    case "entity":
      return `holder ${d} NULLS LAST, investor_key ASC, score DESC NULLS LAST, signal_type ASC`;
    case "type":
      return `signal_type ${d}, score DESC NULLS LAST, holder ASC NULLS LAST, investor_key ASC`;
    default:
      return `score ${d} NULLS LAST, ${SEVERITY_RANK} DESC, holder ASC NULLS LAST, investor_key ASC, signal_type ASC, isin ASC NULLS LAST`;
  }
}

/* -------------------------------------------------------------------------- */
/* Row types                                                                  */
/* -------------------------------------------------------------------------- */

export type SignalDetails = Record<string, unknown> | unknown[] | null;

export type CompanySignalRow = {
  benpos_date: string;
  isin: string;
  company_name: string | null;
  signal_type: string;
  severity: SignalSeverity;
  score: number;
  window_weeks: number | null;
  metric_name: string;
  metric_value: number | null;
  baseline_median: number | null;
  baseline_scale: number | null;
  baseline_sample_size: number | null;
  threshold: number | null;
  baseline_date: string | null;
  related_isin: string | null;
  related_company_name: string | null;
  details: SignalDetails;
  explanation: string;
};

export type InvestorSignalRow = {
  benpos_date: string;
  investor_key: string;
  holder: string | null;
  signal_type: string;
  severity: SignalSeverity;
  score: number;
  window_weeks: number | null;
  metric_name: string;
  metric_value: number | null;
  baseline_median: number | null;
  baseline_scale: number | null;
  baseline_sample_size: number | null;
  threshold: number | null;
  isin: string | null;
  company_name: string | null;
  streak_length: number | null;
  run_start_date: string | null;
  current_qty: number | null;
  delta_qty_adj: number | null;
  details: SignalDetails;
  explanation: string;
};

export type SignalMemberRow = {
  benpos_date: string;
  isin: string;
  company_name: string | null;
  signal_type: string;
  window_weeks: number | null;
  baseline_date: string | null;
  investor_key: string;
  holder: string | null;
  seed_isin: string;
  seed_company_name: string | null;
  seed_baseline_holders: number | null;
};

export type SignalsListResult = {
  date: string;
  view: SignalTab;
  rows: CompanySignalRow[] | InvestorSignalRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: SignalSort;
  dir: "asc" | "desc";
  type: string;
  severity: string;
  window: number | null;
  minStreak: number;
  q: string;
  snapshotCount: number;
};

export type SignalsClusterMembersResult = {
  date: string;
  view: "cluster-members";
  isin: string;
  company_name: string | null;
  window: number;
  rows: SignalMemberRow[];
};

/* -------------------------------------------------------------------------- */
/* List query                                                                 */
/* -------------------------------------------------------------------------- */

function mapCompanyRow(r: Record<string, unknown>): CompanySignalRow {
  return {
    benpos_date: String(r.benpos_date),
    isin: String(r.isin),
    company_name: asNullableString(r.company_name),
    signal_type: String(r.signal_type),
    severity: String(r.severity) as SignalSeverity,
    score: asNumber(r.score),
    window_weeks: asNullableNumber(r.window_weeks),
    metric_name: String(r.metric_name),
    metric_value: asNullableNumber(r.metric_value),
    baseline_median: asNullableNumber(r.baseline_median),
    baseline_scale: asNullableNumber(r.baseline_scale),
    baseline_sample_size: asNullableNumber(r.baseline_sample_size),
    threshold: asNullableNumber(r.threshold),
    baseline_date: asNullableString(r.baseline_date),
    related_isin: asNullableString(r.related_isin),
    related_company_name: asNullableString(r.related_company_name),
    details: parseDetails(r.details),
    explanation: String(r.explanation ?? ""),
  };
}

function mapInvestorRow(r: Record<string, unknown>): InvestorSignalRow {
  return {
    benpos_date: String(r.benpos_date),
    investor_key: String(r.investor_key),
    holder: asNullableString(r.holder),
    signal_type: String(r.signal_type),
    severity: String(r.severity) as SignalSeverity,
    score: asNumber(r.score),
    window_weeks: asNullableNumber(r.window_weeks),
    metric_name: String(r.metric_name),
    metric_value: asNullableNumber(r.metric_value),
    baseline_median: asNullableNumber(r.baseline_median),
    baseline_scale: asNullableNumber(r.baseline_scale),
    baseline_sample_size: asNullableNumber(r.baseline_sample_size),
    threshold: asNullableNumber(r.threshold),
    isin: asNullableString(r.isin),
    company_name: asNullableString(r.company_name),
    streak_length: asNullableNumber(r.streak_length),
    run_start_date: asNullableString(r.run_start_date),
    current_qty: asNullableNumber(r.current_qty),
    delta_qty_adj: asNullableNumber(r.delta_qty_adj),
    details: parseDetails(r.details),
    explanation: String(r.explanation ?? ""),
  };
}

export async function signalsList(opts: {
  tab?: string;
  date?: string;
  type?: string;
  severity?: string;
  window?: string | number;
  minStreak?: string | number;
  q?: string;
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
}): Promise<SignalsListResult> {
  const rawTab = (opts.tab ?? "companies").trim().toLowerCase();
  if (!(SIGNAL_TABS as readonly string[]).includes(rawTab)) {
    throw new SignalsQueryError(`tab must be one of: ${SIGNAL_TABS.join(", ")}`);
  }
  const tab = rawTab as SignalTab;
  const date = await resolveSignalDate(opts.date);
  const dates = await signalsDates();
  const type = cleanType(tab, opts.type);
  const severity = cleanSeverity(opts.severity);
  const window = cleanWindow(opts.window);
  const minStreak = cleanMinStreak(opts.minStreak);
  const sort = cleanSort(opts.sort);
  const dir = cleanDir(opts.dir, sort);
  const q = (opts.q ?? "").trim();
  const { page, pageSize, offset } = pageParams(opts.page, opts.pageSize);

  const where: string[] = [`benpos_date = DATE '${esc(date)}'`];
  if (tab === "companies") {
    if (window === null) {
      const parts = Object.entries(DEFAULT_WINDOW).map(
        ([t, w]) => `(signal_type = '${esc(t)}' AND window_weeks = ${w})`
      );
      where.push(`(${parts.join(" OR ")})`);
    } else {
      where.push(`window_weeks = ${window}`);
    }
    if (type) where.push(`signal_type = '${esc(type)}'`);
    if (severity) where.push(`severity = '${esc(severity)}'`);
    if (q) {
      where.push(`(company_name ILIKE '%${esc(q)}%' OR isin ILIKE '%${esc(q)}%')`);
    }
  } else {
    if (window === null) {
      where.push(
        `((signal_type IN ('persistent_accumulator', 'persistent_reducer') AND window_weeks IS NULL) OR (signal_type = 'investor_activity_spike' AND window_weeks = 12))`
      );
    } else {
      where.push(`window_weeks = ${window}`);
    }
    if (type) where.push(`signal_type = '${esc(type)}'`);
    if (severity) where.push(`severity = '${esc(severity)}'`);
    where.push(
      `(signal_type NOT IN ('persistent_accumulator', 'persistent_reducer') OR streak_length >= ${minStreak})`
    );
    if (q) {
      where.push(
        `(holder ILIKE '%${esc(q)}%' OR investor_key ILIKE '%${esc(q)}%' OR company_name ILIKE '%${esc(q)}%' OR isin ILIKE '%${esc(q)}%')`
      );
    }
  }

  const table = tab === "companies" ? "company_signals" : "investor_signals";
  const order = tab === "companies" ? companyOrder(sort, dir) : investorOrder(sort, dir);
  const whereSql = where.join(" AND ");

  const raw = await query<Record<string, unknown>>(
    `SELECT *, COUNT(*) OVER() AS _total
     FROM ${table}
     WHERE ${whereSql}
     ORDER BY ${order}
     LIMIT ${pageSize} OFFSET ${offset}`,
    600_000
  );

  let total = raw.length ? asNumber(raw[0]._total) : 0;
  if (!raw.length && page > 1) {
    const countRows = await query<{ total: number }>(
      `SELECT CAST(COUNT(*) AS BIGINT) AS total FROM ${table} WHERE ${whereSql}`,
      600_000
    );
    total = countRows.length ? asNumber(countRows[0].total) : 0;
  }

  const rows =
    tab === "companies"
      ? raw.map(mapCompanyRow)
      : raw.map(mapInvestorRow);

  return {
    date,
    view: tab,
    rows,
    total,
    page,
    pageSize,
    sort,
    dir,
    type,
    severity,
    window,
    minStreak,
    q,
    snapshotCount: dates.length,
  };
}

/* -------------------------------------------------------------------------- */
/* Cluster members (detail panel for emerging ownership clusters)             */
/* -------------------------------------------------------------------------- */

export async function signalsClusterMembers(opts: {
  date?: string;
  company: string;
  window?: string | number;
}): Promise<SignalsClusterMembersResult> {
  const date = await resolveSignalDate(opts.date);
  const isin = cleanIsin(opts.company);
  let window = 4;
  if (opts.window !== undefined && opts.window !== null && String(opts.window).trim() !== "") {
    const n = Number(opts.window);
    if (!Number.isInteger(n) || !(SIGNAL_CLUSTER_WINDOWS as readonly number[]).includes(n)) {
      throw new SignalsQueryError(
        `window must be one of: ${SIGNAL_CLUSTER_WINDOWS.join(", ")}`
      );
    }
    window = n;
  }

  const raw = await query<Record<string, unknown>>(
    `SELECT benpos_date, isin, company_name, signal_type, window_weeks,
            baseline_date, investor_key, holder, seed_isin, seed_company_name,
            seed_baseline_holders
     FROM signal_members
     WHERE benpos_date = DATE '${esc(date)}'
       AND isin = '${esc(isin)}'
       AND signal_type = 'emerging_ownership_cluster'
       AND window_weeks = ${window}
     ORDER BY holder ASC NULLS LAST, investor_key ASC`,
    600_000
  );

  const rows: SignalMemberRow[] = raw.map((r) => ({
    benpos_date: String(r.benpos_date),
    isin: String(r.isin),
    company_name: asNullableString(r.company_name),
    signal_type: String(r.signal_type),
    window_weeks: asNullableNumber(r.window_weeks),
    baseline_date: asNullableString(r.baseline_date),
    investor_key: String(r.investor_key),
    holder: asNullableString(r.holder),
    seed_isin: String(r.seed_isin),
    seed_company_name: asNullableString(r.seed_company_name),
    seed_baseline_holders: asNullableNumber(r.seed_baseline_holders),
  }));

  return {
    date,
    view: "cluster-members",
    isin,
    company_name: rows.length ? rows[0].company_name : null,
    window,
    rows,
  };
}
