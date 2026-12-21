import { esc, query } from "./db";
import { normSql } from "./geo";
import { hasHoldingsScreener } from "./views";

export type CompanyRow = {
  benpos_date: string;
  isin: string;
  company_name: string | null;
  behaviour: string | null;
  holder_count: number;
  clean_holder_count: number;
  total_qty: number;
  cdsl_holders: number;
  cdsl_qty: number;
  nsdl_holders: number;
  nsdl_qty: number;
  top10_qty: number;
  top10_pct: number;
  top50_qty: number;
  top50_pct: number;
  top100_qty: number;
  top100_pct: number;
};

export type HolderRow = {
  investor_key: string;
  name: string | null;
  qty: number;
  depo: string;
  identity_confidence: string | null;
};

export type SearchShareholderRow = {
  investor_key: string;
  name: string | null;
  current_companies: number;
  historical_companies: number;
  accounts: number;
  first_seen: string | null;
  last_seen: string | null;
  total_qty: number;
  identity_confidence: string | null;
  key_type: string | null;
};

export type CurrentPortfolioRow = {
  benpos_date: string;
  isin: string;
  company_name: string | null;
  sector: string;
  industry: string;
  depository: string | null;
  total_qty: number;
  accounts: number;
  validation_flags: string | null;
  move_status: string | null;
  delta_qty: number | null;
  delta_pct: number | null;
  accum_streak: number | null;
  reduce_streak: number | null;
};

export type HistoricalPortfolioRow = {
  isin: string;
  company_name: string | null;
  sector: string;
  industry: string;
  active: boolean;
  status: "current" | "exited" | "reentered";
  first_seen: string;
  last_seen: string;
  duration_days: number;
  snapshots_observed: number;
  entry_count: number;
  latest_qty: number;
  accounts: number;
  depository: string | null;
  validation_flags: string | null;
};

export type SectorExposureRow = {
  sector: string;
  company_count: number;
  pct: number;
  industries: string[];
  companies: string[];
};

export type NameVariantRow = {
  name: string;
  observations: number;
  first_seen: string | null;
  last_seen: string | null;
};

export type LinkedIdentityRow = {
  source_key: string;
  match_method: string;
  match_confidence: string;
};

export type AccountRow = {
  suffix: string;
  depository: string | null;
  companies: number;
  total_qty: number;
  first_seen: string | null;
  last_seen: string | null;
  sources: string | null;
};

export type PortfolioMetrics = {
  breadth: number;
  breadth_bucket: string;
  sector_hhi: number;
  concentration_label: string;
  top_sector: string | null;
  top_sector_pct: number;
  accounts: number;
  depositories: number;
};

export const COMPANY_BEHAVIOURS = ["growth", "accumulation", "churn", "stability"] as const;
export type CompanyBehaviour = (typeof COMPANY_BEHAVIOURS)[number];

const SORTS: Record<string, string> = {
  holders: "holder_count",
  qty: "total_qty",
  top10: "top10_pct",
  name: "company_name",
  isin: "isin",
};

export async function listCompanies(opts: {
  q?: string;
  date?: string;
  behaviour?: string | string[];
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ rows: CompanyRow[]; total: number }> {
  const sort = SORTS[opts.sort ?? "holders"] ?? SORTS.holders;
  const dir = opts.dir === "asc" ? "ASC" : "DESC";
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, opts.pageSize ?? 50));
  const allowed = new Set<string>(COMPANY_BEHAVIOURS);
  const rawBehaviour = Array.isArray(opts.behaviour)
    ? opts.behaviour
    : (opts.behaviour ?? "").split(",");
  const selected = Array.from(
    new Set(
      rawBehaviour
        .flatMap((v) => v.split(","))
        .map((v) => v.trim().toLowerCase())
        .filter((v) => allowed.has(v))
    )
  );
  const where: string[] = [
    opts.date
      ? `cs.benpos_date = DATE '${esc(opts.date)}'`
      : `cs.benpos_date = (SELECT MAX(benpos_date) FROM company_stats)`,
  ];
  if (opts.q) {
    const q = esc(opts.q.trim());
    where.push(`(cs.company_name ILIKE '%${q}%' OR cs.isin ILIKE '%${q}%')`);
  }
  if (selected.length) {
    where.push(`cb.behaviour IN (${selected.map((v) => `'${esc(v)}'`).join(", ")})`);
  }
  const w = `WHERE ${where.join(" AND ")}`;
  const from =
    `FROM company_stats cs ` +
    `LEFT JOIN company_behaviour cb ` +
    `ON cb.isin = cs.isin AND cb.benpos_date = cs.benpos_date `;
  // Single scan: COUNT(*) OVER() counts post-GROUP-BY rows, so the total
  // rides along instead of needing a second full aggregation (~2x faster
  // cold, half the pool pressure). Verified identical output vs COUNT query.
  const rows = await query<CompanyRow & { _total?: unknown }>(
    `SELECT cs.*, cb.behaviour, COUNT(*) OVER() AS _total ${from}${w} ` +
      `ORDER BY cs.${sort} ${dir} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`
  );
  let total = rows.length ? Number(rows[0]._total ?? 0) : 0;
  if (!rows.length && page > 1) {
    total =
      (await query<{ n: number }>(`SELECT COUNT(*) AS n ${from}${w}`))[0]?.n ?? 0;
  }
  return {
    rows: rows.map((r) => {
      const row = { ...r };
      delete row._total;
      return row as CompanyRow;
    }),
    total,
  };
}

export async function snapshotDates(): Promise<string[]> {
  const rows = await query<{ benpos_date: string }>(
    "SELECT DISTINCT benpos_date FROM company_stats ORDER BY benpos_date DESC"
  );
  return rows.map((r) => String(r.benpos_date));
}

export async function companyStats(isin: string, date?: string): Promise<CompanyRow | null> {
  const w = date
    ? `isin = '${esc(isin)}' AND benpos_date = DATE '${esc(date)}'`
    : `isin = '${esc(isin)}'`;
  const rows = await query<CompanyRow>(
    `SELECT * FROM company_stats WHERE ${w} ORDER BY benpos_date DESC LIMIT 1`
  );
  return rows[0] ?? null;
}

export async function companyQuality(isin: string, date?: string) {
  const w = date
    ? `WHERE isin = '${esc(isin)}' AND benpos_date = DATE '${esc(date)}'`
    : `WHERE isin = '${esc(isin)}'`;
  const rows = await query<{
    rows: number;
    clean_rows: number;
    flagged_rows: number;
    count_match: boolean | null;
    qty_match: boolean | null;
  }>(
    `SELECT SUM(rows) AS rows, SUM(clean_rows) AS clean_rows, ` +
      `SUM(flagged_rows) AS flagged_rows, ` +
      `MIN(count_match) AS count_match, MIN(qty_match) AS qty_match ` +
      `FROM file_validation ${w}`
  );
  return rows[0] ?? null;
}

export async function caFactor(isin: string, date?: string): Promise<number | null> {
  const w = date
    ? `isin = '${esc(isin)}' AND benpos_date = DATE '${esc(date)}'`
    : `isin = '${esc(isin)}'`;
  const rows = await query<{ ca_factor: number }>(
    `SELECT ca_factor FROM ca_snapshot_factors WHERE ${w} ` +
      `ORDER BY benpos_date DESC LIMIT 1`
  );
  return rows[0]?.ca_factor ?? null;
}

export async function topHolders(
  isin: string,
  date: string,
  limit = 50,
  offset = 0,
  filters: { q?: string; depo?: string; minQty?: number; state?: string } = {}
): Promise<{ rows: HolderRow[]; total: number }> {
  const w = [`isin = '${esc(isin)}'`, `benpos_date = DATE '${esc(date)}'`];
  if (filters.q?.trim()) {
    w.push(`holder1 ILIKE '%${esc(filters.q.trim())}%'`);
  }
  if (filters.depo === "cdsl" || filters.depo === "nsdl") {
    w.push(`depository = '${filters.depo}'`);
  }
  if (filters.state) {
    w.push(`${normSql()} = '${esc(filters.state)}'`);
  }
  const having =
    filters.minQty && filters.minQty > 0 ? `HAVING SUM(total_qty) >= ${Math.floor(filters.minQty)}` : "";
  const where = `WHERE ${w.join(" AND ")}`;
  // Single full GROUP-BY scan with the total attached via window function
  // (window runs after GROUP BY/HAVING, so it counts groups). Previously
  // count + rows = two full scans of up to 303k rows each.
  const rows = await query<HolderRow & { _total?: unknown }>(
    `SELECT investor_key, MAX(holder1) AS name, SUM(total_qty) AS qty, ` +
      `STRING_AGG(DISTINCT depository, '+') AS depo, ` +
      `MAX(identity_confidence) AS identity_confidence, COUNT(*) OVER() AS _total ` +
      `FROM holdings_display ${where} GROUP BY investor_key ${having} ` +
      `ORDER BY qty DESC NULLS LAST, investor_key LIMIT ${limit} OFFSET ${offset}`,
    600_000
  );
  let total = rows.length ? Number(rows[0]._total ?? 0) : 0;
  if (!rows.length && offset > 0) {
    const grouped = `SELECT investor_key FROM holdings_display ${where} GROUP BY investor_key ${having}`;
    total =
      (await query<{ n: number }>(`SELECT COUNT(*) AS n FROM (${grouped})`, 600_000))[0]?.n ?? 0;
  }
  for (const r of rows) delete r._total;
  return { rows, total };
}

const SEARCH_SORTS: Record<string, string> = {
  name: "name",
  current: "current_companies",
  historical: "historical_companies",
  accounts: "accounts",
  qty: "total_qty",
  first_seen: "first_seen",
  last_seen: "last_seen",
};

export async function resolveCanonicalKey(key: string): Promise<string> {
  if (!/^ik_[0-9a-f]{16}$/.test(key)) return key;
  const rows = await query<{ canonical_key: string }>(
    `SELECT canonical_key FROM investor_identity_map WHERE source_key = '${esc(key)}' LIMIT 1`
  );
  return rows[0]?.canonical_key ?? key;
}

export async function searchShareholders(
  q: string,
  limit = 50,
  sort = "historical",
  dir = "desc"
): Promise<SearchShareholderRow[]> {
  const needle = esc(q.trim());
  if (needle.length < 2) return [];
  const sortExpr = SEARCH_SORTS[sort] ?? SEARCH_SORTS.historical;
  const d = dir === "asc" ? "ASC" : "DESC";
  return query<SearchShareholderRow>(
    `WITH base AS (` +
      `  SELECT COALESCE(m.canonical_key, h.investor_key) AS investor_key, ` +
      `         h.investor_key AS source_key, h.holder1, h.isin, h.benpos_date, ` +
      `         h.account_id, h.total_qty, ` +
      `         CASE WHEN h.investor_key = COALESCE(m.canonical_key, h.investor_key) ` +
      `              THEN h.holder1 END AS canonical_name, ` +
      `         CASE WHEN h.investor_key = COALESCE(m.canonical_key, h.investor_key) ` +
      `              THEN COALESCE(m.match_confidence, h.identity_confidence) END AS identity_confidence, ` +
      `         CASE WHEN h.investor_key = COALESCE(m.canonical_key, h.investor_key) ` +
      `              THEN h.key_type END AS key_type, ` +
      `         h.identity_confidence AS raw_confidence, h.key_type AS raw_key_type ` +
      `  FROM holdings h LEFT JOIN investor_identity_map m ON m.source_key = h.investor_key` +
      `), latest AS (SELECT MAX(CAST(benpos_date AS DATE)) AS d FROM holdings), ` +
      `matched AS (` +
      `  SELECT DISTINCT investor_key FROM base ` +
      `  WHERE holder1 ILIKE '%${needle}%' OR source_key = '${needle}' OR investor_key = '${needle}'` +
      `), agg AS (` +
      `  SELECT b.investor_key, COALESCE(MAX(b.canonical_name), MAX(b.holder1)) AS name, ` +
      `    COUNT(DISTINCT CASE WHEN CAST(b.benpos_date AS DATE) = (SELECT d FROM latest) THEN b.isin END) AS current_companies, ` +
      `    COUNT(DISTINCT b.isin) AS historical_companies, ` +
      `    COUNT(DISTINCT b.account_id) AS accounts, ` +
      `    MIN(CAST(b.benpos_date AS DATE)) AS first_seen, ` +
      `    MAX(CAST(b.benpos_date AS DATE)) AS last_seen, ` +
      `    SUM(b.total_qty) AS total_qty, ` +
      `    COALESCE(MAX(b.identity_confidence), MAX(b.raw_confidence)) AS identity_confidence, ` +
      `    COALESCE(MAX(b.key_type), MAX(b.raw_key_type)) AS key_type ` +
      `  FROM base b JOIN matched mm ON mm.investor_key = b.investor_key ` +
      `  GROUP BY b.investor_key` +
      `) ` +
      `SELECT * FROM agg ORDER BY ${sortExpr} ${d} NULLS LAST, investor_key ` +
      `LIMIT ${Math.min(200, limit)}`
  );
}

type HistoryRow = HistoricalPortfolioRow & {
  move_status: string | null;
  delta_qty: number | null;
  delta_pct: number | null;
  accum_streak: number | null;
  reduce_streak: number | null;
};

type ProfileIdentity = {
  investor_key: string;
  name: string | null;
  identity_confidence: string | null;
  key_type: string | null;
  first_seen: string | null;
  last_seen: string | null;
  snapshots_observed: number;
  match_method: string;
  depositories: string | null;
  accounts: number;
};

export async function shareholderProfile(key: string) {
  const canonical = await resolveCanonicalKey(key);
  const ck = esc(canonical);
  const sources = await query<LinkedIdentityRow>(
    `SELECT source_key, match_method, match_confidence ` +
      `FROM investor_identity_map WHERE canonical_key = '${ck}' ` +
      `ORDER BY (source_key = '${ck}') DESC, source_key`
  );
  if (!sources.length) {
    return {
      identity: null as ProfileIdentity | null,
      currentPortfolio: [] as CurrentPortfolioRow[],
      historicalPortfolio: [] as HistoricalPortfolioRow[],
      sectorExposure: [] as SectorExposureRow[],
      nameVariants: [] as NameVariantRow[],
      linkedIdentities: [] as LinkedIdentityRow[],
      accounts: [] as AccountRow[],
      metrics: {
        breadth: 0,
        breadth_bucket: "—",
        sector_hhi: 0,
        concentration_label: "—",
        top_sector: null,
        top_sector_pct: 0,
        accounts: 0,
        depositories: 0,
      },
      resolved_from: key !== canonical ? key : null,
    };
  }
  const sourceIn = sources.map((s) => `'${esc(s.source_key)}'`).join(", ");
  const linkedIdentities = sources
    .filter((s) => s.source_key !== canonical)
    .map((s) => ({
      source_key: s.source_key,
      match_method: s.match_method,
      match_confidence: s.match_confidence,
    }));
  const selfMethod =
    sources.find((s) => s.source_key === canonical)?.match_method ?? "pan";
  const selfConfidence =
    sources.find((s) => s.source_key === canonical)?.match_confidence ?? null;

  const [historyRows, identityRows, nameVariants, accounts] = await Promise.all([
    query<HistoryRow>(
      `WITH src AS (SELECT DISTINCT investor_key FROM holdings WHERE investor_key IN (${sourceIn})), ` +
        `me AS (` +
        `  SELECT CAST(h.benpos_date AS DATE) AS benpos_date, h.isin, ` +
        `         MAX(h.company_name) AS company_name, ` +
        `         SUM(h.total_qty) AS qty, ` +
        `         COUNT(DISTINCT h.account_id) AS accounts, ` +
        `         STRING_AGG(DISTINCT h.depository, '+') AS depository, ` +
        `         NULLIF(STRING_AGG(DISTINCT NULLIF(h.validation_flags, ''), ';'), '') AS validation_flags ` +
        `  FROM holdings h WHERE h.investor_key IN (SELECT investor_key FROM src) ` +
        `  GROUP BY CAST(h.benpos_date AS DATE), h.isin` +
        `), latest AS (` +
        `  SELECT MAX(CAST(benpos_date AS DATE)) AS d FROM holdings` +
        `), date_seq AS (` +
        `  SELECT benpos_date, ` +
        `         LAG(benpos_date) OVER (ORDER BY benpos_date) AS prev_date ` +
        `  FROM (SELECT DISTINCT CAST(benpos_date AS DATE) AS benpos_date FROM holdings)` +
        `), presence AS (` +
        `  SELECT DISTINCT isin, benpos_date FROM me` +
        `), runs AS (` +
        `  SELECT p.isin, ` +
        `         SUM(CASE WHEN ds.prev_date IS NULL OR NOT EXISTS (` +
        `           SELECT 1 FROM presence p2 ` +
        `           WHERE p2.isin = p.isin AND p2.benpos_date = ds.prev_date` +
        `         ) THEN 1 ELSE 0 END) AS entry_count ` +
        `  FROM presence p JOIN date_seq ds ON ds.benpos_date = p.benpos_date ` +
        `  GROUP BY p.isin` +
        `), moves AS (` +
        `  SELECT CAST(s.benpos_date AS DATE) AS benpos_date, s.isin, ` +
        `         MAX(s.status_default) AS status_default, ` +
        `         MAX(s.delta_qty_adj) AS delta_qty, ` +
        `         MAX(s.delta_pct) AS delta_pct, ` +
        `         MAX(s.accum_streak) AS accum_streak, ` +
        `         MAX(s.reduce_streak) AS reduce_streak ` +
        `  FROM holdings_snapshot s WHERE s.investor_key IN (SELECT investor_key FROM src) ` +
        `  GROUP BY CAST(s.benpos_date AS DATE), s.isin` +
        `), agg AS (` +
        `  SELECT m.isin, MAX(m.company_name) AS company_name, ` +
        `         MIN(m.benpos_date) AS first_seen, MAX(m.benpos_date) AS last_seen, ` +
        `         DATE_DIFF('day', MIN(m.benpos_date), MAX(m.benpos_date)) AS duration_days, ` +
        `         COUNT(*) AS snapshots_observed, ` +
        `         ARG_MAX(m.qty, m.benpos_date) AS latest_qty, ` +
        `         ARG_MAX(m.accounts, m.benpos_date) AS accounts, ` +
        `         ARG_MAX(m.depository, m.benpos_date) AS depository, ` +
        `         ARG_MAX(m.validation_flags, m.benpos_date) AS validation_flags ` +
        `  FROM me m GROUP BY m.isin` +
        `) ` +
        `SELECT a.isin, a.company_name, ` +
        `       COALESCE(NULLIF(TRIM(cm.sector), ''), 'Unclassified') AS sector, ` +
        `       COALESCE(NULLIF(TRIM(cm.industry), ''), 'Unclassified') AS industry, ` +
        `       a.last_seen = (SELECT d FROM latest) AS active, ` +
        `       CASE ` +
        `         WHEN COALESCE(r.entry_count, 1) > 1 THEN 'reentered' ` +
        `         WHEN a.last_seen = (SELECT d FROM latest) THEN 'current' ` +
        `         ELSE 'exited' ` +
        `       END AS status, ` +
        `       a.first_seen, a.last_seen, a.duration_days, a.snapshots_observed, ` +
        `       CAST(COALESCE(r.entry_count, 1) AS BIGINT) AS entry_count, ` +
        `       a.latest_qty, a.accounts, a.depository, a.validation_flags, ` +
        `       mv.status_default AS move_status, mv.delta_qty, mv.delta_pct, ` +
        `       mv.accum_streak, mv.reduce_streak ` +
        `FROM agg a ` +
        `LEFT JOIN runs r ON r.isin = a.isin ` +
        `LEFT JOIN moves mv ON mv.isin = a.isin AND mv.benpos_date = a.last_seen ` +
        `LEFT JOIN company_meta cm ON cm.isin = a.isin ` +
        `ORDER BY (a.last_seen = (SELECT d FROM latest)) DESC, ` +
        `         a.last_seen DESC, a.latest_qty DESC NULLS LAST, a.isin`
    ),
    query<Omit<ProfileIdentity, "investor_key" | "match_method">>(
      `SELECT COALESCE(MAX(CASE WHEN h.investor_key = '${ck}' THEN h.holder1 END), MAX(h.holder1)) AS name, ` +
        `       MAX(h.identity_confidence) AS identity_confidence, ` +
        `       COALESCE(MAX(CASE WHEN h.investor_key = '${ck}' THEN h.key_type END), MAX(h.key_type)) AS key_type, ` +
        `       MIN(CAST(h.benpos_date AS DATE)) AS first_seen, ` +
        `       MAX(CAST(h.benpos_date AS DATE)) AS last_seen, ` +
        `       COUNT(DISTINCT h.benpos_date) AS snapshots_observed, ` +
        `       STRING_AGG(DISTINCT h.depository, '+' ORDER BY h.depository) AS depositories, ` +
        `       COUNT(DISTINCT h.account_id) AS accounts ` +
        `FROM holdings h WHERE h.investor_key IN (${sourceIn})`
    ),
    query<NameVariantRow>(
      `SELECT RTRIM(holder1, '. ') AS name, COUNT(*) AS observations, ` +
        `       MIN(CAST(benpos_date AS DATE)) AS first_seen, ` +
        `       MAX(CAST(benpos_date AS DATE)) AS last_seen ` +
        `FROM holdings WHERE investor_key IN (${sourceIn}) ` +
        `GROUP BY RTRIM(holder1, '. ') ` +
        `ORDER BY observations DESC, name LIMIT 50`
    ),
    query<AccountRow>(
      `WITH acc AS (` +
        `  SELECT account_id, ` +
        `         STRING_AGG(DISTINCT depository, '+' ORDER BY depository) AS depository, ` +
        `         COUNT(DISTINCT isin) AS companies, ` +
        `         CAST(SUM(total_qty) AS BIGINT) AS total_qty, ` +
        `         MIN(CAST(benpos_date AS DATE)) AS first_seen, ` +
        `         MAX(CAST(benpos_date AS DATE)) AS last_seen, ` +
        `         STRING_AGG(DISTINCT source_file, ' · ' ORDER BY source_file) AS sources ` +
        `  FROM holdings WHERE investor_key IN (${sourceIn}) ` +
        `    AND account_id IS NOT NULL AND TRIM(account_id) <> '' ` +
        `  GROUP BY account_id` +
        `) ` +
        `SELECT RIGHT(account_id, 4) AS suffix, depository, companies, total_qty, ` +
        `       first_seen, last_seen, sources ` +
        `FROM acc ORDER BY total_qty DESC NULLS LAST, suffix`
    ),
  ]);

  const historicalPortfolio: HistoricalPortfolioRow[] = historyRows.map((r) => ({
    isin: r.isin,
    company_name: r.company_name,
    sector: r.sector,
    industry: r.industry,
    active: r.active,
    status: r.status,
    first_seen: r.first_seen,
    last_seen: r.last_seen,
    duration_days: r.duration_days,
    snapshots_observed: r.snapshots_observed,
    entry_count: Number(r.entry_count ?? 1),
    latest_qty: r.latest_qty,
    accounts: Number(r.accounts ?? 0),
    depository: r.depository,
    validation_flags: r.validation_flags,
  }));
  const currentPortfolio: CurrentPortfolioRow[] = historyRows
    .filter((r) => r.active)
    .map((r) => ({
      benpos_date: r.last_seen,
      isin: r.isin,
      company_name: r.company_name,
      sector: r.sector,
      industry: r.industry,
      depository: r.depository,
      total_qty: r.latest_qty,
      accounts: Number(r.accounts ?? 0),
      validation_flags: r.validation_flags,
      move_status: r.move_status,
      delta_qty: r.delta_qty === null ? null : Number(r.delta_qty),
      delta_pct: r.delta_pct === null ? null : Number(r.delta_pct),
      accum_streak: r.accum_streak === null ? null : Number(r.accum_streak),
      reduce_streak: r.reduce_streak === null ? null : Number(r.reduce_streak),
    }));

  const sectorMap = new Map<
    string,
    { count: number; industries: Set<string>; companies: string[] }
  >();
  for (const r of currentPortfolio) {
    const sector = r.sector || "Unclassified";
    const industry = r.industry || "Unclassified";
    const entry = sectorMap.get(sector) ?? {
      count: 0,
      industries: new Set<string>(),
      companies: [],
    };
    entry.count += 1;
    entry.industries.add(industry);
    entry.companies.push(r.company_name ?? r.isin);
    sectorMap.set(sector, entry);
  }
  const sectorExposure: SectorExposureRow[] = Array.from(sectorMap, ([sector, v]) => ({
    sector,
    company_count: v.count,
    pct: currentPortfolio.length ? (v.count * 100) / currentPortfolio.length : 0,
    industries: Array.from(v.industries).sort((a, b) => a.localeCompare(b)),
    companies: v.companies.sort((a, b) => a.localeCompare(b)),
  })).sort((a, b) => b.company_count - a.company_count || a.sector.localeCompare(b.sector));

  const breadth = currentPortfolio.length;
  const sectorHhi = breadth
    ? sectorExposure.reduce((sum, s) => sum + (s.company_count / breadth) ** 2, 0)
    : 0;
  const top = sectorExposure[0] ?? null;
  const identityRow = identityRows[0];
  const identity: ProfileIdentity = {
    investor_key: canonical,
    name: identityRow?.name ?? null,
    identity_confidence: selfConfidence ?? identityRow?.identity_confidence ?? null,
    key_type: identityRow?.key_type ?? null,
    first_seen: identityRow?.first_seen ?? null,
    last_seen: identityRow?.last_seen ?? null,
    snapshots_observed: identityRow?.snapshots_observed ?? 0,
    match_method: selfMethod,
    depositories: identityRow?.depositories ?? null,
    accounts: identityRow?.accounts ?? 0,
  };

  return {
    identity,
    currentPortfolio,
    historicalPortfolio,
    sectorExposure,
    nameVariants,
    linkedIdentities,
    accounts,
    metrics: {
      breadth,
      breadth_bucket:
        breadth === 0 ? "—" : breadth === 1 ? "1" : breadth <= 5 ? "2–5" : breadth <= 20 ? "6–20" : "20+",
      sector_hhi: Number(sectorHhi.toFixed(4)),
      concentration_label:
        breadth === 0
          ? "—"
          : sectorHhi >= 0.5
            ? "Concentrated"
            : sectorHhi >= 0.25
              ? "Moderate"
              : "Diversified",
      top_sector: top?.sector ?? null,
      top_sector_pct: top?.pct ?? 0,
      accounts: accounts.length,
      depositories: identityRow?.depositories
        ? identityRow.depositories.split("+").filter(Boolean).length
        : 0,
    },
    resolved_from: key !== canonical ? key : null,
  };
}

export type LeaderRow = {
  investor_key: string;
  name: string | null;
  n_companies: number;
  n_positions: number;
  total_qty: number;
  identity_confidence: string | null;
};

export async function leaders(minCompanies = 2, limit = 100): Promise<LeaderRow[]> {
  // Heaviest query on the homepage: full GROUP BY over holdings_display
  // (589k rows + parquet JOIN). Long TTL + single-flight dedup in cached()
  // make repeat page loads free; ingest busts the generation.
  return query<LeaderRow>(
    `SELECT investor_key, MAX(holder1) AS name, COUNT(DISTINCT isin) AS n_companies, ` +
      `COUNT(*) AS n_positions, ` +
      `SUM(total_qty) AS total_qty, MAX(identity_confidence) AS identity_confidence ` +
      `FROM holdings_display GROUP BY investor_key ` +
      `HAVING COUNT(DISTINCT isin) >= ${Math.max(1, minCompanies)} ` +
      `ORDER BY n_companies DESC, total_qty DESC NULLS LAST, investor_key LIMIT ${Math.min(500, limit)}`,
    1_800_000
  );
}

export type HoldingRow = {
  investor_key: string;
  holder: string | null;
  isin: string;
  company_name: string | null;
  sector: string;
  depository: string;
  accounts: number;
  total_qty: number;
  states: string;
  validation_flags: string | null;
  companies_held: number;
  identity_confidence: string | null;
  key_type: string | null;
};

export type HoldingsFilter = {
  q?: string;
  isin?: string[];
  sector?: string[];
  depo?: string[];
  state?: string[];
  minQty?: number;
  maxQty?: number;
  flags?: string[];
  clean?: boolean;
  confidence?: string[];
  keyType?: string[];
  minCompanies?: number;
  maxCompanies?: number;
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
};

export const HOLDING_FLAGS = [
  "BAD_WIDTH",
  "DUP_ACCOUNT",
  "BAD_PAN",
  "BAD_EMAIL",
  "BAD_MOBILE",
  "BAD_PIN",
  "ZERO_QTY",
  "PLEDGED_ONLY",
] as const;

const HOLD_SORTS: Record<string, string> = {
  qty: "total_qty",
  holder: "holder",
  company: "company_name",
  accounts: "accounts",
  breadth: "companies_held",
};

export async function companyOptions(): Promise<{ isin: string; company_name: string | null }[]> {
  return query<{ isin: string; company_name: string | null }>(
    `SELECT isin, company_name FROM company_stats ` +
      `WHERE benpos_date = (SELECT MAX(benpos_date) FROM company_stats) ` +
      `ORDER BY company_name NULLS LAST, isin`,
    600_000
  );
}

export async function distinctSectors(): Promise<string[]> {
  const rows = await query<{ sector: string }>(
    `SELECT DISTINCT COALESCE(NULLIF(TRIM(cm.sector), ''), 'Unclassified') AS sector ` +
      `FROM company_stats cs LEFT JOIN company_meta cm ON cm.isin = cs.isin ` +
      `WHERE cs.benpos_date = (SELECT MAX(benpos_date) FROM company_stats) ORDER BY 1`
  );
  return rows.map((r) => String(r.sector));
}

export type OverviewTotals = {
  positions: number;
  identities: number;
  crossCompany: number;
  fullBreadth: number;
  nCompanies: number;
  filesReconciled: number;
  latestDate: string | null;
  cdslPositions: number;
  nsdlPositions: number;
};

export async function overviewTotals(): Promise<OverviewTotals> {
  // Single precomputed row (built by build-db). Falls back to live scans
  // only when the table predates the overview_stats feature.
  try {
    const rows = await query<{
      positions: number;
      identities: number;
      cross_company: number;
      full_breadth: number;
      n_companies: number;
      files_reconciled: number;
      latest_date: string;
      cdsl_positions: number;
      nsdl_positions: number;
    }>("SELECT * FROM overview_stats LIMIT 1");
    if (rows.length) {
      const r = rows[0];
      return {
        positions: Number(r.positions),
        identities: Number(r.identities),
        crossCompany: Number(r.cross_company),
        fullBreadth: Number(r.full_breadth),
        nCompanies: Number(r.n_companies),
        filesReconciled: Number(r.files_reconciled),
        latestDate: String(r.latest_date),
        cdslPositions: Number(r.cdsl_positions),
        nsdlPositions: Number(r.nsdl_positions),
      };
    }
  } catch {
    /* fall through to live computation */
  }
  const [pos, ident, cross, full, comp, files, mix] = await Promise.all([
    query<{ n: number }>("SELECT COUNT(*) AS n FROM holdings_display"),
    query<{ n: number }>("SELECT COUNT(DISTINCT investor_key) AS n FROM holdings_display"),
    query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM (SELECT investor_key FROM holdings_display " +
        "GROUP BY investor_key HAVING COUNT(DISTINCT isin) >= 2)"
    ),
    query<{ n: number; c: number }>(
      "SELECT COUNT(*) AS n, MAX(c) AS c FROM (SELECT investor_key, " +
        "COUNT(DISTINCT isin) AS c FROM holdings_display GROUP BY investor_key) " +
        "WHERE c = (SELECT COUNT(DISTINCT isin) FROM holdings_display)"
    ),
    query<{ n: number; d: string }>(
      "SELECT COUNT(DISTINCT isin) AS n, MAX(benpos_date) AS d FROM holdings_display"
    ),
    query<{ n: number }>("SELECT COUNT(*) AS n FROM manifest"),
    query<{ cdsl: number; nsdl: number }>(
      "SELECT SUM(cdsl_holders) AS cdsl, SUM(nsdl_holders) AS nsdl FROM company_stats"
    ),
  ]);
  return {
    positions: pos[0]?.n ?? 0,
    identities: ident[0]?.n ?? 0,
    crossCompany: cross[0]?.n ?? 0,
    fullBreadth: full[0]?.n ?? 0,
    nCompanies: comp[0]?.n ?? 0,
    filesReconciled: files[0]?.n ?? 0,
    latestDate: comp[0]?.d ? String(comp[0].d) : null,
    cdslPositions: mix[0]?.cdsl ?? 0,
    nsdlPositions: mix[0]?.nsdl ?? 0,
  };
}

/** Deterministic accent per ISIN for company cards. */
const ACCENTS = ["lime", "orange", "blue", "pink"] as const;
export function companyAccent(isin: string): (typeof ACCENTS)[number] {
  let h = 0;
  for (let i = 0; i < isin.length; i++) h = (h * 31 + isin.charCodeAt(i)) >>> 0;
  return ACCENTS[h % ACCENTS.length];
}

export type PositionRow = {
  depository: string;
  total_qty: number;
  free_qty: number | null;
  pledged_qty: number | null;
  nsdl_bucket_sum: number | null;
  account_suffix: string | null;
  pan_reported: boolean | null;
  source_file: string;
  source_row: number;
};

async function sourceKeysFor(canonical: string): Promise<string[]> {
  const rows = await query<{ source_key: string }>(
    `SELECT source_key FROM investor_identity_map WHERE canonical_key = '${esc(canonical)}' ORDER BY source_key`
  );
  return rows.length ? rows.map((r) => r.source_key) : [canonical];
}

/** Literal key list: keeps DuckDB from re-planning the PII view join per subquery (0.08s vs 275s). */
async function sourceKeyLiterals(canonical: string): Promise<string> {
  return (await sourceKeysFor(canonical)).map((k) => `'${esc(k)}'`).join(", ");
}

export async function positionDetail(
  key: string,
  isin: string,
  date?: string
): Promise<PositionRow[]> {
  const canonical = await resolveCanonicalKey(key);
  const keys = await sourceKeyLiterals(canonical);
  const w =
    `investor_key IN (${keys}) AND isin = '${esc(isin)}'` +
    (date ? ` AND benpos_date = DATE '${esc(date)}'` : "");
  return query<PositionRow>(
    `SELECT depository, total_qty, free_qty, pledged_qty, nsdl_bucket_sum, ` +
      `RIGHT(account_no, 4) AS account_suffix, pan_reported, source_file, source_row ` +
      `FROM position_detail WHERE ${w} ORDER BY total_qty DESC NULLS LAST`
  );
}

/** Full unmasked identifiers/profile/bank for one position — only called behind the PII password gate. */
export type PositionPii = {
  source_file: string;
  source_row: number;
  account_no: string | null;
  pan: string | null;
  phone: string | null;
  email: string | null;
  jh_name: string | null;
  dob: string | null;
  acc_status: string | null;
  acc_category: string | null;
  acc_type: string | null;
  acc_subtype: string | null;
  bank_name: string | null;
  micr: string | null;
  ifsc: string | null;
  address_full: string | null;
  pin: string | null;
  has_email: boolean | null;
  has_phone: boolean | null;
  validation_flags: string | null;
};

export async function positionPii(
  key: string,
  isin: string,
  date?: string
): Promise<PositionPii[]> {
  const canonical = await resolveCanonicalKey(key);
  const keys = await sourceKeyLiterals(canonical);
  const w =
    `p.investor_key IN (${keys}) AND p.isin = '${esc(isin)}'` +
    (date ? ` AND p.benpos_date = DATE '${esc(date)}'` : "");
  return query<PositionPii>(
    `SELECT p.source_file, p.source_row, ` +
      `NULLIF(h.account_id, '') AS account_no, ` +
      `NULLIF(h.pan1, '') AS pan, ` +
      `NULLIF(h.mobile, '') AS phone, ` +
      `NULLIF(h.email, '') AS email, ` +
      `p.jh_name, p.dob, p.acc_status, p.acc_category, p.acc_type, p.acc_subtype, ` +
      `p.bank_name, p.micr, p.ifsc, p.address_full, p.pin, ` +
      `p.has_email, p.has_phone, p.validation_flags ` +
      `FROM position_detail p ` +
      `JOIN holdings h USING (source_file, source_row) ` +
      `WHERE ${w} ORDER BY p.total_qty DESC NULLS LAST`
  );
}

export async function distinctStates(): Promise<{ state: string; n: number }[]> {
  // Two-level: group cheap raw codes first, then evaluate the giant norm CASE
  // only over the ~100 distinct codes. GROUP BY directly on the 350-WHEN
  // expression took ~28s on 303k rows; this takes ~0.3s for identical output.
  return query<{ state: string; n: number }>(
    `SELECT ${normSql()} AS state, SUM(n) AS n FROM (` +
      `SELECT depository, state_code, COUNT(*) AS n FROM holdings_display ` +
      `GROUP BY depository, state_code) GROUP BY 1 ORDER BY 2 DESC`,
    1_800_000
  );
}

export async function distinctCompanyStates(
  isin: string,
  date: string
): Promise<{ state: string; n: number }[]> {
  return query<{ state: string; n: number }>(
    `SELECT ${normSql()} AS state, SUM(n) AS n FROM (` +
      `SELECT depository, state_code, COUNT(*) AS n FROM holdings_display ` +
      `WHERE isin = '${esc(isin)}' AND benpos_date = DATE '${esc(date)}' ` +
      `GROUP BY depository, state_code) GROUP BY 1 ORDER BY 2 DESC`,
    600_000
  );
}

export async function holdingsExplorer(f: HoldingsFilter): Promise<{ rows: HoldingRow[]; total: number }> {
  const selected = (values?: string[]) =>
    Array.from(new Set((values ?? []).map((v) => v.trim()).filter(Boolean)));
  const isins = selected(f.isin);
  const sectors = selected(f.sector);
  const depositories = selected(f.depo).filter((v) => v === "cdsl" || v === "nsdl");
  const states = selected(f.state);
  const flags = selected(f.flags).filter((v) =>
    (HOLDING_FLAGS as readonly string[]).includes(v)
  );
  const confidence = selected(f.confidence).filter((v) =>
    ["high", "medium", "low"].includes(v)
  );
  const keyTypes = selected(f.keyType).filter((v) =>
    ["pan", "acct", "name"].includes(v)
  );

  const where: string[] = [];
  if (f.q?.trim()) {
    const q = esc(f.q.trim());
    where.push(`(holder ILIKE '%${q}%' OR investor_key = '${q}')`);
  }
  if (isins.length) {
    where.push(`isin IN (${isins.map((v) => `'${esc(v)}'`).join(", ")})`);
  }
  if (sectors.length) {
    where.push(`sector IN (${sectors.map((v) => `'${esc(v)}'`).join(", ")})`);
  }
  if (depositories.length) {
    const conds: string[] = [];
    if (depositories.includes("cdsl")) conds.push("has_cdsl = 1");
    if (depositories.includes("nsdl")) conds.push("has_nsdl = 1");
    where.push(`(${conds.join(" OR ")})`);
  }
  if (states.length) where.push("state_match = 1");
  if (f.minQty && f.minQty > 0) where.push(`total_qty >= ${Math.floor(f.minQty)}`);
  if (f.maxQty && f.maxQty > 0) where.push(`total_qty <= ${Math.floor(f.maxQty)}`);
  if (f.clean) {
    where.push("validation_flags IS NULL");
  } else if (flags.length) {
    where.push(
      `list_has_any(string_split(validation_flags, ';'), [${flags
        .map((v) => `'${esc(v)}'`)
        .join(", ")}])`
    );
  }
  if (confidence.length) {
    where.push(
      `identity_confidence IN (${confidence.map((v) => `'${esc(v)}'`).join(", ")})`
    );
  }
  if (keyTypes.length) {
    where.push(`key_type IN (${keyTypes.map((v) => `'${esc(v)}'`).join(", ")})`);
  }
  if (f.minCompanies && f.minCompanies > 0) {
    where.push(`companies_held >= ${Math.floor(f.minCompanies)}`);
  }
  if (f.maxCompanies && f.maxCompanies > 0) {
    where.push(`companies_held <= ${Math.floor(f.maxCompanies)}`);
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const sort = HOLD_SORTS[f.sort ?? "qty"] ?? "total_qty";
  const dir = f.dir === "asc" ? "ASC" : "DESC";
  const pageSize = Math.min(100, Math.max(1, f.pageSize ?? 50));
  const page = Math.max(1, f.page ?? 1);

  // Fast path: build-db precomputes one row per investor_key + isin (latest
  // snapshot) into holdings_screener.parquet. Queries are flat filters over
  // ~580k rows instead of re-aggregating holdings_display on every request.
  if (hasHoldingsScreener()) {
    const fastWhere: string[] = [];
    if (f.q?.trim()) {
      const q = esc(f.q.trim());
      fastWhere.push(`(holder ILIKE '%${q}%' OR investor_key = '${q}')`);
    }
    if (isins.length) {
      fastWhere.push(`isin IN (${isins.map((v) => `'${esc(v)}'`).join(", ")})`);
    }
    if (sectors.length) {
      fastWhere.push(`sector IN (${sectors.map((v) => `'${esc(v)}'`).join(", ")})`);
    }
    if (depositories.length) {
      fastWhere.push(
        `list_has_any(string_split(depository, '+'), [${depositories
          .map((v) => `'${esc(v)}'`)
          .join(", ")}])`
      );
    }
    if (states.length) {
      fastWhere.push(
        `list_has_any(string_split(states, '+'), [${states
          .map((v) => `'${esc(v)}'`)
          .join(", ")}])`
      );
    }
    if (f.minQty && f.minQty > 0) fastWhere.push(`total_qty >= ${Math.floor(f.minQty)}`);
    if (f.maxQty && f.maxQty > 0) fastWhere.push(`total_qty <= ${Math.floor(f.maxQty)}`);
    if (f.clean) {
      fastWhere.push("validation_flags IS NULL");
    } else if (flags.length) {
      fastWhere.push(
        `list_has_any(string_split(validation_flags, ';'), [${flags
          .map((v) => `'${esc(v)}'`)
          .join(", ")}])`
      );
    }
    if (confidence.length) {
      fastWhere.push(
        `identity_confidence IN (${confidence.map((v) => `'${esc(v)}'`).join(", ")})`
      );
    }
    if (keyTypes.length) {
      fastWhere.push(`key_type IN (${keyTypes.map((v) => `'${esc(v)}'`).join(", ")})`);
    }
    if (f.minCompanies && f.minCompanies > 0) {
      fastWhere.push(`companies_held >= ${Math.floor(f.minCompanies)}`);
    }
    if (f.maxCompanies && f.maxCompanies > 0) {
      fastWhere.push(`companies_held <= ${Math.floor(f.maxCompanies)}`);
    }
    const fw = fastWhere.length ? `WHERE ${fastWhere.join(" AND ")}` : "";
    const base =
      `WITH base AS (SELECT s.benpos_date, s.investor_key, s.holder, s.isin, ` +
      `  s.company_name, ` +
      `  COALESCE(NULLIF(TRIM(cm.sector), ''), 'Unclassified') AS sector, ` +
      `  s.depository, s.accounts, s.total_qty, s.states, s.validation_flags, ` +
      `  s.companies_held, s.identity_confidence, s.key_type ` +
      `  FROM holdings_screener s LEFT JOIN company_meta cm ON cm.isin = s.isin ` +
      `  WHERE s.benpos_date = (SELECT MAX(benpos_date) FROM holdings_screener)) `;
    const rows = await query<HoldingRow & { _total?: unknown }>(
      base +
        `SELECT investor_key, holder, isin, company_name, sector, depository, accounts, ` +
        `total_qty, states, validation_flags, companies_held, identity_confidence, key_type, ` +
        `COUNT(*) OVER() AS _total FROM base ${fw} ` +
        `ORDER BY ${sort} ${dir} NULLS LAST, investor_key, isin ` +
        `LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      120_000
    );
    let total = rows.length ? Number(rows[0]._total ?? 0) : 0;
    if (!rows.length && page > 1) {
      total =
        (await query<{ n: number }>(base + `SELECT COUNT(*) AS n FROM base ${fw}`, 120_000))[0]
          ?.n ?? 0;
    }
    const outRows: HoldingRow[] = rows.map((r) => {
      const row = { ...r };
      delete row._total;
      return row;
    });
    return { rows: outRows, total };
  }

  const stateMatch = states.length
    ? `MAX(CASE WHEN state_norm IN (${states
        .map((v) => `'${esc(v)}'`)
        .join(", ")}) THEN 1 ELSE 0 END) AS state_match`
    : `MAX(1) AS state_match`;
  const norm = normSql("state_code", "depository");
  const cte =
    `WITH latest AS (` +
    `  SELECT MAX(CAST(benpos_date AS DATE)) AS d FROM holdings_display` +
    `), base AS (` +
    `  SELECT investor_key, isin, holder1, company_name, depository, total_qty, ` +
    `         identity_confidence, key_type, validation_flags, state_code ` +
    `  FROM holdings_display WHERE CAST(benpos_date AS DATE) = (SELECT d FROM latest)` +
    `), state_map AS (` +
    `  SELECT depository, state_code, ${norm} AS state_norm ` +
    `  FROM (SELECT DISTINCT depository, state_code FROM base)` +
    `), expanded AS (` +
    `  SELECT b.*, sm.state_norm FROM base b ` +
    `  JOIN state_map sm ON sm.depository = b.depository AND sm.state_code = b.state_code` +
    `), agg AS (` +
    `  SELECT investor_key, isin, MAX(holder1) AS holder, MAX(company_name) AS company_name, ` +
    `         STRING_AGG(DISTINCT depository, '+' ORDER BY depository) AS depository, ` +
    `         SUM(total_qty) AS total_qty, COUNT(*) AS accounts, ` +
    `         MAX(identity_confidence) AS identity_confidence, MAX(key_type) AS key_type, ` +
    `         NULLIF(STRING_AGG(DISTINCT NULLIF(validation_flags, ''), ';'), '') AS validation_flags, ` +
    `         STRING_AGG(DISTINCT state_norm, '+' ORDER BY state_norm) AS states, ` +
    `         ${stateMatch}, ` +
    `         MAX(CASE WHEN depository = 'cdsl' THEN 1 ELSE 0 END) AS has_cdsl, ` +
    `         MAX(CASE WHEN depository = 'nsdl' THEN 1 ELSE 0 END) AS has_nsdl ` +
    `  FROM expanded GROUP BY investor_key, isin` +
    `), breadth AS (` +
    `  SELECT investor_key, COUNT(*) AS companies_held FROM agg GROUP BY investor_key` +
    `), enriched AS (` +
    `  SELECT a.*, COALESCE(NULLIF(TRIM(cm.sector), ''), 'Unclassified') AS sector, ` +
    `         b.companies_held ` +
    `  FROM agg a LEFT JOIN company_meta cm ON cm.isin = a.isin ` +
    `  JOIN breadth b ON b.investor_key = a.investor_key` +
    `) `;
  const rows = await query<HoldingRow & { _total?: unknown }>(
    cte +
      `SELECT investor_key, holder, isin, company_name, sector, depository, accounts, ` +
      `total_qty, states, validation_flags, companies_held, identity_confidence, key_type, ` +
      `COUNT(*) OVER() AS _total FROM enriched ${w} ` +
      `ORDER BY ${sort} ${dir} NULLS LAST, investor_key, isin ` +
      `LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    600_000
  );
  let total = rows.length ? Number(rows[0]._total ?? 0) : 0;
  if (!rows.length && page > 1) {
    total =
      (await query<{ n: number }>(cte + `SELECT COUNT(*) AS n FROM enriched ${w}`, 600_000))[0]
        ?.n ?? 0;
  }
  const outRows: HoldingRow[] = rows.map((r) => {
    const row = { ...r };
    delete row._total;
    return row;
  });
  return { rows: outRows, total };
}

/* -------------------------------------------------------------------------- */
/* Movements                                                                  */
/* -------------------------------------------------------------------------- */

export const MOVEMENT_STATUSES = [
  "NEW",
  "REENTERED",
  "EXIT",
  "ACCUMULATION",
  "REDUCTION",
  "UNCHANGED",
] as const;
export type MovementStatus = (typeof MOVEMENT_STATUSES)[number];

export const MOVEMENT_DURATION_BANDS = ["recent", "medium", "long"] as const;
export type MovementDurationBand = (typeof MOVEMENT_DURATION_BANDS)[number];

export type MovementsCoverage = {
  companies_from: number;
  companies_to: number;
  companies_both: number;
};

export type MovementPositionRow = {
  from_date: string;
  to_date: string;
  investor_key: string;
  holder: string | null;
  isin: string;
  company_name: string | null;
  sector: string;
  identity_confidence: string | null;
  key_type: string | null;
  prev_qty_raw: number | null;
  cur_qty_raw: number | null;
  prev_qty_adj: number | null;
  cur_qty_adj: number | null;
  delta_qty_adj: number | null;
  delta_pct: number | null;
  status: MovementStatus;
  duration_days: number | null;
  duration_snapshots: number | null;
  duration_band: MovementDurationBand | null;
  reentry_count: number;
  last_entry_date: string | null;
  last_exit_date: string | null;
  accum_streak: number;
  reduce_streak: number;
};

export type RotationDirection = "exit" | "reduce" | "entry" | "increase";

export type RotationCompany = {
  isin: string;
  company_name: string | null;
  direction: RotationDirection;
};

export type MovementRotationRow = {
  investor_key: string;
  holder: string | null;
  exits: number;
  reductions: number;
  entries: number;
  increases: number;
  activity_count: number;
  companies: RotationCompany[];
};

export type MovementFilter = {
  view?: "positions" | "rotation";
  from?: string;
  to?: string;
  types?: string[];
  q?: string;
  isin?: string[];
  sector?: string[];
  minPct?: number;
  minDelta?: number;
  minDuration?: number;
  maxDuration?: number;
  durationBand?: string[];
  minStreak?: number;
  minReentries?: number;
  confidence?: string[];
  keyType?: string[];
  includeUnchanged?: boolean;
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
};

export type MovementsResult = {
  from: string | null;
  to: string | null;
  rows: (MovementPositionRow | MovementRotationRow)[];
  total: number;
  page: number;
  pageSize: number;
  coverage: MovementsCoverage;
  needsHistory?: boolean;
};

export class MovementQueryError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "MovementQueryError";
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

export async function movementDates(): Promise<string[]> {
  const rows = await query<{ benpos_date: string }>(
    "SELECT DISTINCT benpos_date FROM holdings_snapshot ORDER BY benpos_date DESC",
    600_000
  );
  return rows.map((r) => String(r.benpos_date));
}

const MOVEMENT_SORTS: Record<string, string> = {
  delta: "ABS(delta_qty_adj)",
  pct: "ABS(delta_pct)",
  holder: "holder",
  company: "company_name",
  sector: "sector",
  from: "prev_qty_raw",
  to: "cur_qty_raw",
  status: "status",
  duration: "duration_days",
  accum: "accum_streak",
  reduce: "reduce_streak",
  reentries: "reentry_count",
};

export async function movementsExplorer(f: MovementFilter): Promise<MovementsResult> {
  const view = f.view === "rotation" ? "rotation" : "positions";
  const pageSize = Math.min(100, Math.max(1, f.pageSize ?? 50));
  const page = Math.max(1, f.page ?? 1);

  const dates = await movementDates();
  // Validate any explicitly requested date range before the history gate so
  // malformed requests always get a 400.
  if (f.from || f.to) {
    if (!f.from || !f.to) {
      throw new MovementQueryError("from and to must be provided together");
    }
    if (!isIsoDate(f.from) || !isIsoDate(f.to)) {
      throw new MovementQueryError("invalid date");
    }
    if (f.from >= f.to) {
      throw new MovementQueryError("from must be before to");
    }
  }
  if (dates.length < 2) {
    return {
      from: null,
      to: null,
      rows: [],
      total: 0,
      page,
      pageSize,
      coverage: { companies_from: 0, companies_to: 0, companies_both: 0 },
      needsHistory: true,
    };
  }

  let from: string;
  let to: string;
  if (f.from || f.to) {
    if (!f.from || !f.to) {
      throw new MovementQueryError("from and to must be provided together");
    }
    if (!dates.includes(f.from) || !dates.includes(f.to)) {
      throw new MovementQueryError("date is not in snapshot history");
    }
    from = f.from;
    to = f.to;
  } else {
    from = dates[1];
    to = dates[0];
  }

  const minPct = f.minPct ?? 5;
  const minDelta = f.minDelta ?? 0;
  if (!Number.isFinite(minPct) || minPct < 0) {
    throw new MovementQueryError("minPct must be a non-negative number");
  }
  if (!Number.isFinite(minDelta) || minDelta < 0) {
    throw new MovementQueryError("minDelta must be a non-negative number");
  }
  const minDuration = f.minDuration;
  const maxDuration = f.maxDuration;
  const minReentries = f.minReentries;
  const minStreak = f.minStreak;
  for (const [name, v] of [
    ["minDuration", minDuration],
    ["maxDuration", maxDuration],
    ["minReentries", minReentries],
    ["minStreak", minStreak],
  ] as const) {
    if (v !== undefined && (!Number.isFinite(v) || v < 0)) {
      throw new MovementQueryError(`${name} must be a non-negative number`);
    }
  }

  const selected = (values?: string[]) =>
    Array.from(new Set((values ?? []).map((v) => v.trim()).filter(Boolean)));
  const types = selected(f.types).filter((v) =>
    (MOVEMENT_STATUSES as readonly string[]).includes(v)
  );
  const isins = selected(f.isin);
  const sectors = selected(f.sector);
  const durationBands = selected(f.durationBand).filter((v) =>
    (MOVEMENT_DURATION_BANDS as readonly string[]).includes(v)
  );
  const confidence = selected(f.confidence).filter((v) =>
    ["high", "medium", "low"].includes(v)
  );
  const keyTypes = selected(f.keyType).filter((v) =>
    ["pan", "acct", "name"].includes(v)
  );

  const includeUnchanged = Boolean(f.includeUnchanged);
  const datesAsc = [...dates].sort();
  const consecutive = datesAsc.indexOf(to) === datesAsc.indexOf(from) + 1;
  const customThresholds = minPct !== 5 || minDelta !== 0;
  // Precomputed pairs hold rows changed at the default 5% threshold and
  // default streaks. Custom thresholds reclassify and recompute streaks from
  // snapshot history; looser thresholds or unchanged rows need the exact-date
  // snapshot join.
  const usePrecomputed =
    consecutive &&
    !customThresholds &&
    (view === "rotation" ||
      (!includeUnchanged && !types.includes("UNCHANGED")));

  const fq = esc(from);
  const tq = esc(to);
  const pct = String(minPct);
  const delta = String(minDelta);

  const precomputedCte = `
WITH src AS (
  SELECT m.*, COALESCE(NULLIF(TRIM(cm.sector), ''), 'Unclassified') AS sector
  FROM holdings_movements m
  LEFT JOIN company_meta cm ON cm.isin = m.isin
  WHERE m.from_date = DATE '${fq}' AND m.to_date = DATE '${tq}'
),
reclassified AS (
  SELECT src.*,
         CASE
           WHEN status IN ('NEW', 'REENTERED', 'EXIT') THEN status
           WHEN prev_qty_adj > 0 AND cur_qty_adj > 0 THEN
             CASE
               WHEN cur_qty_adj > prev_qty_adj
                    AND (cur_qty_adj - prev_qty_adj) * 100.0 / prev_qty_adj >= ${pct}
                    AND (cur_qty_adj - prev_qty_adj) >= ${delta} THEN 'ACCUMULATION'
               WHEN cur_qty_adj < prev_qty_adj
                    AND (prev_qty_adj - cur_qty_adj) * 100.0 / prev_qty_adj >= ${pct}
                    AND (prev_qty_adj - cur_qty_adj) >= ${delta} THEN 'REDUCTION'
               ELSE 'UNCHANGED'
             END
           ELSE 'UNCHANGED'
         END AS new_status
  FROM src
),
classified AS (
  SELECT from_date, to_date, investor_key, isin, company_name, holder,
         identity_confidence, key_type, prev_qty_raw, cur_qty_raw,
         prev_qty_adj, cur_qty_adj, new_status AS status,
         CASE
           WHEN new_status IN ('NEW', 'REENTERED') THEN cur_qty_adj
           WHEN new_status = 'EXIT' THEN -COALESCE(prev_qty_adj, 0)
           WHEN prev_qty_adj > 0 AND cur_qty_adj > 0 THEN cur_qty_adj - prev_qty_adj
         END AS delta_qty_adj,
         CASE
           WHEN prev_qty_adj > 0 AND cur_qty_adj > 0
             THEN (cur_qty_adj - prev_qty_adj) * 100.0 / prev_qty_adj
         END AS delta_pct,
         duration_days, duration_snapshots,
         CASE
           WHEN duration_snapshots IS NULL THEN NULL
           WHEN duration_snapshots >= 13 THEN 'long'
           WHEN duration_snapshots >= 5 THEN 'medium'
           ELSE 'recent'
         END AS duration_band,
         COALESCE(reentry_count, 0) AS reentry_count,
         last_entry_date, last_exit_date,
         COALESCE(accum_streak, 0) AS accum_streak,
         COALESCE(reduce_streak, 0) AS reduce_streak,
         sector
  FROM reclassified
)`;

  // Custom thresholds recompute streaks over the full observed snapshot
  // history ending at the pair's to_date. At defaults we reuse the snapshot's
  // precomputed 5%/0 streaks.
  const exactStreakCte = customThresholds
    ? `,
streak_source AS (
  SELECT benpos_date, investor_key, isin, qty_adj, duration_snapshots,
         LAG(qty_adj) OVER w AS prev_qty_adj,
         LAG(duration_snapshots) OVER w AS prev_duration_snapshots
  FROM holdings_snapshot
  WHERE is_active AND benpos_date <= DATE '${tq}'
  WINDOW w AS (PARTITION BY investor_key, isin ORDER BY benpos_date)
),
streak_steps AS (
  SELECT *,
         CASE
           WHEN prev_qty_adj IS NOT NULL
                AND prev_duration_snapshots IS NOT NULL
                AND duration_snapshots = prev_duration_snapshots + 1
                AND prev_qty_adj > 0
             THEN CASE
               WHEN qty_adj > prev_qty_adj
                    AND (qty_adj - prev_qty_adj) * 100.0 / prev_qty_adj >= ${pct}
                    AND (qty_adj - prev_qty_adj) >= ${delta} THEN 'ACCUMULATION'
               WHEN qty_adj < prev_qty_adj
                    AND (prev_qty_adj - qty_adj) * 100.0 / prev_qty_adj >= ${pct}
                    AND (prev_qty_adj - qty_adj) >= ${delta} THEN 'REDUCTION'
               ELSE 'OTHER'
             END
           ELSE 'OTHER'
         END AS step_status
  FROM streak_source
),
streak_lagged AS (
  SELECT *,
         LAG(step_status) OVER (PARTITION BY investor_key, isin ORDER BY benpos_date) AS prev_step_status
  FROM streak_steps
),
streak_grouped AS (
  SELECT *,
         SUM(CASE WHEN step_status IS DISTINCT FROM prev_step_status THEN 1 ELSE 0 END)
           OVER (PARTITION BY investor_key, isin ORDER BY benpos_date) AS grp
  FROM streak_lagged
),
streaks AS (
  SELECT benpos_date, investor_key, isin,
         CASE WHEN step_status = 'ACCUMULATION' THEN
           CAST(COUNT(*) OVER (PARTITION BY investor_key, isin, grp ORDER BY benpos_date) AS BIGINT)
         ELSE CAST(0 AS BIGINT) END AS accum_streak,
         CASE WHEN step_status = 'REDUCTION' THEN
           CAST(COUNT(*) OVER (PARTITION BY investor_key, isin, grp ORDER BY benpos_date) AS BIGINT)
         ELSE CAST(0 AS BIGINT) END AS reduce_streak
  FROM streak_grouped
)`
    : "";

  const exactCte = `
WITH both_companies AS (
  SELECT DISTINCT f.isin
  FROM holdings_snapshot f
  JOIN (SELECT DISTINCT isin FROM holdings_snapshot WHERE benpos_date = DATE '${tq}') t
    ON t.isin = f.isin
  WHERE f.benpos_date = DATE '${fq}'
),
prev AS (
  SELECT s.* FROM holdings_snapshot s
  JOIN both_companies b USING (isin)
  WHERE s.benpos_date = DATE '${fq}'
),
cur AS (
  SELECT s.* FROM holdings_snapshot s
  JOIN both_companies b USING (isin)
  WHERE s.benpos_date = DATE '${tq}'
),
keys AS (
  SELECT isin, investor_key FROM prev
  UNION
  SELECT isin, investor_key FROM cur
)${exactStreakCte},
joined AS (
  SELECT k.isin, k.investor_key,
         p.qty_raw AS prev_qty_raw, p.qty_adj AS prev_qty_adj,
         COALESCE(p.is_active, FALSE) AS prev_active,
         p.duration_days AS prev_duration_days,
         p.duration_snapshots AS prev_duration_snapshots,
         p.reentry_count AS prev_reentry_count,
         p.run_start_date AS prev_run_start_date,
         c.qty_raw AS cur_qty_raw, c.qty_adj AS cur_qty_adj,
         COALESCE(c.is_active, FALSE) AS cur_active,
         c.duration_days AS cur_duration_days,
         c.duration_snapshots AS cur_duration_snapshots,
         c.reentry_count AS cur_reentry_count,
         c.run_start_date AS cur_run_start_date,
         c.last_exit_date AS cur_last_exit_date,
         ${customThresholds ? "st.accum_streak" : "c.accum_streak"} AS cur_accum_streak,
         ${customThresholds ? "st.reduce_streak" : "c.reduce_streak"} AS cur_reduce_streak,
         COALESCE(c.holder, p.holder) AS holder,
         COALESCE(c.company_name, p.company_name) AS company_name,
         COALESCE(c.identity_confidence, p.identity_confidence) AS identity_confidence,
         COALESCE(c.key_type, p.key_type) AS key_type
  FROM keys k
  LEFT JOIN prev p ON p.isin = k.isin AND p.investor_key = k.investor_key
  LEFT JOIN cur c ON c.isin = k.isin AND c.investor_key = k.investor_key${
    customThresholds
      ? `\n  LEFT JOIN streaks st ON st.isin = k.isin AND st.investor_key = k.investor_key AND st.benpos_date = DATE '${tq}'`
      : ""
  }
),
classified_raw AS (
  SELECT DATE '${fq}' AS from_date,
         DATE '${tq}' AS to_date,
         investor_key, isin, company_name, holder, identity_confidence, key_type,
         prev_qty_raw, cur_qty_raw, prev_qty_adj, cur_qty_adj,
         CASE
           WHEN prev_active AND NOT cur_active THEN 'EXIT'
           WHEN NOT prev_active AND cur_active THEN
             CASE WHEN COALESCE(cur_reentry_count, 0) > 0 THEN 'REENTERED' ELSE 'NEW' END
           WHEN prev_active AND cur_active THEN
             CASE
               WHEN cur_qty_adj > prev_qty_adj
                    AND (cur_qty_adj - prev_qty_adj) * 100.0 / NULLIF(prev_qty_adj, 0) >= ${pct}
                    AND (cur_qty_adj - prev_qty_adj) >= ${delta} THEN 'ACCUMULATION'
               WHEN cur_qty_adj < prev_qty_adj
                    AND (prev_qty_adj - cur_qty_adj) * 100.0 / NULLIF(prev_qty_adj, 0) >= ${pct}
                    AND (prev_qty_adj - cur_qty_adj) >= ${delta} THEN 'REDUCTION'
               ELSE 'UNCHANGED'
             END
           ELSE 'UNCHANGED'
         END AS status,
         CASE
           WHEN prev_active AND NOT cur_active THEN -COALESCE(prev_qty_adj, 0)
           WHEN NOT prev_active AND cur_active THEN cur_qty_adj
           WHEN prev_active AND cur_active THEN cur_qty_adj - prev_qty_adj
         END AS delta_qty_adj,
         CASE
           WHEN prev_active AND cur_active AND prev_qty_adj > 0
             THEN (cur_qty_adj - prev_qty_adj) * 100.0 / prev_qty_adj
         END AS delta_pct,
         CASE WHEN prev_active AND NOT cur_active
              THEN prev_duration_days ELSE cur_duration_days END AS duration_days,
         CASE WHEN prev_active AND NOT cur_active
              THEN prev_duration_snapshots ELSE cur_duration_snapshots END AS duration_snapshots,
         COALESCE(CASE WHEN prev_active AND NOT cur_active
                       THEN prev_reentry_count ELSE cur_reentry_count END, 0) AS reentry_count,
         CASE WHEN prev_active AND NOT cur_active
              THEN prev_run_start_date ELSE cur_run_start_date END AS last_entry_date,
         CASE WHEN prev_active AND NOT cur_active
              THEN DATE '${tq}' ELSE cur_last_exit_date END AS last_exit_date,
         CASE WHEN prev_active AND cur_active
                   AND prev_qty_adj > 0 AND cur_qty_adj > prev_qty_adj
                   AND (cur_qty_adj - prev_qty_adj) * 100.0 / prev_qty_adj >= ${pct}
                   AND (cur_qty_adj - prev_qty_adj) >= ${delta}
              THEN COALESCE(cur_accum_streak, 0) ELSE 0 END AS accum_streak,
         CASE WHEN prev_active AND cur_active
                   AND prev_qty_adj > 0 AND cur_qty_adj < prev_qty_adj
                   AND (prev_qty_adj - cur_qty_adj) * 100.0 / prev_qty_adj >= ${pct}
                   AND (prev_qty_adj - cur_qty_adj) >= ${delta}
              THEN COALESCE(cur_reduce_streak, 0) ELSE 0 END AS reduce_streak
  FROM joined
),
classified AS (
  SELECT c.*,
         COALESCE(NULLIF(TRIM(cm.sector), ''), 'Unclassified') AS sector,
         CASE
           WHEN c.duration_snapshots IS NULL THEN NULL
           WHEN c.duration_snapshots >= 13 THEN 'long'
           WHEN c.duration_snapshots >= 5 THEN 'medium'
           ELSE 'recent'
         END AS duration_band
  FROM classified_raw c
  LEFT JOIN company_meta cm ON cm.isin = c.isin
)`;

  const cte = usePrecomputed ? precomputedCte : exactCte;

  const where: string[] = [];
  if (f.q?.trim()) {
    const q = esc(f.q.trim());
    where.push(`(holder ILIKE '%${q}%' OR investor_key = '${q}')`);
  }
  if (isins.length) {
    where.push(`isin IN (${isins.map((v) => `'${esc(v)}'`).join(", ")})`);
  }
  if (sectors.length) {
    where.push(`sector IN (${sectors.map((v) => `'${esc(v)}'`).join(", ")})`);
  }
  if (confidence.length) {
    where.push(
      `identity_confidence IN (${confidence.map((v) => `'${esc(v)}'`).join(", ")})`
    );
  }
  if (keyTypes.length) {
    where.push(`key_type IN (${keyTypes.map((v) => `'${esc(v)}'`).join(", ")})`);
  }
  if (minDuration !== undefined) {
    where.push(`duration_days >= ${Math.floor(minDuration)}`);
  }
  if (maxDuration !== undefined) {
    where.push(`duration_days <= ${Math.floor(maxDuration)}`);
  }
  if (durationBands.length) {
    where.push(
      `duration_band IN (${durationBands.map((v) => `'${esc(v)}'`).join(", ")})`
    );
  }
  if (minReentries !== undefined) {
    where.push(`reentry_count >= ${Math.floor(minReentries)}`);
  }
  // minStreak=1 is the neutral default (all rows); 2+ keeps only rows whose
  // current accumulation or reduction streak is at least that long.
  if (minStreak !== undefined && minStreak > 1) {
    where.push(`GREATEST(accum_streak, reduce_streak) >= ${Math.floor(minStreak)}`);
  }

  const coveragePromise = movementCoverage(from, to);

  if (view === "rotation") {
    const rotWhere = [...where, "status <> 'UNCHANGED'"];
    const w = `WHERE ${rotWhere.join(" AND ")}`;
    const sql =
      cte +
      `,
changed AS (
  SELECT * FROM classified ${w}
),
agg AS (
  SELECT investor_key,
         MAX(holder) AS holder,
         COUNT(*) FILTER (WHERE status = 'EXIT') AS exits,
         COUNT(*) FILTER (WHERE status = 'REDUCTION') AS reductions,
         COUNT(*) FILTER (WHERE status IN ('NEW', 'REENTERED')) AS entries,
         COUNT(*) FILTER (WHERE status = 'ACCUMULATION') AS increases,
         COUNT(*) AS activity_count,
         CAST(TO_JSON(LIST(STRUCT_PACK(
           isin := isin,
           company_name := company_name,
           direction := CASE status
             WHEN 'EXIT' THEN 'exit'
             WHEN 'REDUCTION' THEN 'reduce'
             WHEN 'ACCUMULATION' THEN 'increase'
             ELSE 'entry'
           END
         ))) AS VARCHAR) AS companies
  FROM changed
  GROUP BY investor_key
  HAVING COUNT(*) FILTER (WHERE status IN ('EXIT', 'REDUCTION')) > 0
     AND COUNT(*) FILTER (WHERE status IN ('NEW', 'REENTERED', 'ACCUMULATION')) > 0
)
SELECT *, COUNT(*) OVER() AS _total
FROM agg
ORDER BY activity_count DESC, holder NULLS LAST, investor_key
LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
    const raw = await query<Record<string, unknown> & { _total?: unknown }>(sql, 600_000);
    let total = raw.length ? Number(raw[0]._total ?? 0) : 0;
    if (!raw.length && page > 1) {
      const countSql =
        cte +
        `, changed AS (SELECT * FROM classified ${w}), agg AS (` +
        `SELECT investor_key FROM changed GROUP BY investor_key ` +
        `HAVING COUNT(*) FILTER (WHERE status IN ('EXIT', 'REDUCTION')) > 0 ` +
        `AND COUNT(*) FILTER (WHERE status IN ('NEW', 'REENTERED', 'ACCUMULATION')) > 0) ` +
        `SELECT COUNT(*) AS n FROM agg`;
      total = (await query<{ n: number }>(countSql, 600_000))[0]?.n ?? 0;
    }
    const rows: MovementRotationRow[] = raw.map((r) => {
      const row = { ...r };
      delete row._total;
      let parsed: unknown = row.companies;
      if (typeof parsed === "string") {
        try {
          parsed = JSON.parse(parsed);
        } catch {
          parsed = [];
        }
      }
      const companies: RotationCompany[] = Array.isArray(parsed)
        ? parsed.map((c) => {
            const o = c as Record<string, unknown>;
            const direction = String(o.direction);
            return {
              isin: String(o.isin ?? ""),
              company_name: o.company_name == null ? null : String(o.company_name),
              direction: (
                ["exit", "reduce", "entry", "increase"].includes(direction)
                  ? direction
                  : "entry"
              ) as RotationDirection,
            };
          })
        : [];
      return {
        investor_key: String(row.investor_key),
        holder: row.holder == null ? null : String(row.holder),
        exits: Number(row.exits ?? 0),
        reductions: Number(row.reductions ?? 0),
        entries: Number(row.entries ?? 0),
        increases: Number(row.increases ?? 0),
        activity_count: Number(row.activity_count ?? 0),
        companies,
      };
    });
    const coverage = await coveragePromise;
    return { from, to, rows, total, page, pageSize, coverage };
  }

  if (!includeUnchanged && !types.includes("UNCHANGED")) {
    where.push("status <> 'UNCHANGED'");
  }
  if (types.length) {
    where.push(`status IN (${types.map((v) => `'${esc(v)}'`).join(", ")})`);
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const sort = MOVEMENT_SORTS[f.sort ?? "delta"] ?? MOVEMENT_SORTS.delta;
  const dir = f.dir === "asc" ? "ASC" : "DESC";
  const sql =
    cte +
    `
SELECT from_date, to_date, investor_key, isin, company_name, holder, sector,
       identity_confidence, key_type, prev_qty_raw, cur_qty_raw,
       prev_qty_adj, cur_qty_adj, delta_qty_adj, delta_pct, status,
       duration_days, duration_snapshots, duration_band, reentry_count,
       last_entry_date, last_exit_date, accum_streak, reduce_streak,
       COUNT(*) OVER() AS _total
FROM classified ${w}
ORDER BY ${sort} ${dir} NULLS LAST, investor_key, isin
LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  const raw = await query<Record<string, unknown> & { _total?: unknown }>(sql, 600_000);
  let total = raw.length ? Number(raw[0]._total ?? 0) : 0;
  if (!raw.length && page > 1) {
    total =
      (await query<{ n: number }>(
        cte + `SELECT COUNT(*) AS n FROM classified ${w}`,
        600_000
      ))[0]?.n ?? 0;
  }
  const rows: MovementPositionRow[] = raw.map((r) => {
    const row = { ...r };
    delete row._total;
    return row as unknown as MovementPositionRow;
  });
  const coverage = await coveragePromise;
  return { from, to, rows, total, page, pageSize, coverage };
}

async function movementCoverage(from: string, to: string): Promise<MovementsCoverage> {
  const fq = esc(from);
  const tq = esc(to);
  const rows = await query<{
    companies_from: number;
    companies_to: number;
    companies_both: number;
  }>(
    `SELECT
       COUNT(*) FILTER (WHERE has_from) AS companies_from,
       COUNT(*) FILTER (WHERE has_to) AS companies_to,
       COUNT(*) FILTER (WHERE has_from AND has_to) AS companies_both
     FROM (
       SELECT isin,
              MAX(CASE WHEN benpos_date = DATE '${fq}' THEN 1 ELSE 0 END) AS has_from,
              MAX(CASE WHEN benpos_date = DATE '${tq}' THEN 1 ELSE 0 END) AS has_to
       FROM holdings_snapshot
       WHERE benpos_date IN (DATE '${fq}', DATE '${tq}')
       GROUP BY isin
     ) x`,
    600_000
  );
  const r = rows[0];
  return {
    companies_from: Number(r?.companies_from ?? 0),
    companies_to: Number(r?.companies_to ?? 0),
    companies_both: Number(r?.companies_both ?? 0),
  };
}

export type MovementRun = {
  start_date: string;
  end_date: string;
  snapshots: number;
  gap_dates: string[];
  current: boolean;
};

export type MovementRunsResult = {
  investor_key: string;
  isin: string;
  company_name: string | null;
  runs: MovementRun[];
  reentry_count: number;
};

export async function movementRuns(
  investorKey: string,
  isin: string
): Promise<MovementRunsResult> {
  const keyq = esc(investorKey);
  const isinq = esc(isin);
  const rows = await query<{
    benpos_date: string;
    active: boolean | number;
    company_name: string | null;
  }>(
    `WITH company_dates AS (
       SELECT DISTINCT benpos_date FROM holdings_snapshot WHERE isin = '${isinq}'
     ),
     company AS (
       SELECT MAX(company_name) AS company_name
       FROM holdings_snapshot WHERE isin = '${isinq}'
     )
     SELECT d.benpos_date,
            COALESCE(s.is_active, FALSE) AS active,
            c.company_name AS company_name
     FROM company_dates d
     CROSS JOIN company c
     LEFT JOIN holdings_snapshot s
       ON s.isin = '${isinq}'
      AND s.investor_key = '${keyq}'
      AND s.benpos_date = d.benpos_date
     ORDER BY d.benpos_date`,
    600_000
  );

  const runs: MovementRun[] = [];
  let open: MovementRun | null = null;
  let last: MovementRun | null = null;
  for (const row of rows) {
    const date = String(row.benpos_date).slice(0, 10);
    if (Boolean(row.active)) {
      if (open) {
        open.end_date = date;
        open.snapshots += 1;
      } else {
        open = {
          start_date: date,
          end_date: date,
          snapshots: 1,
          gap_dates: [],
          current: false,
        };
        runs.push(open);
        last = open;
      }
    } else {
      open = null;
      if (last) last.gap_dates.push(date);
    }
  }
  if (open) open.current = true;

  return {
    investor_key: investorKey,
    isin,
    company_name: rows[0]?.company_name == null ? null : String(rows[0].company_name),
    runs,
    reentry_count: Math.max(runs.length - 1, 0),
  };
}
