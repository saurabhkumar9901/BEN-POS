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

export type CurrentPortfolioRow = {
  benpos_date: string;
  isin: string;
  company_name: string | null;
  sector: string;
  depository: string | null;
  total_qty: number;
  validation_flags: string | null;
};

export type HistoricalPortfolioRow = {
  isin: string;
  company_name: string | null;
  sector: string;
  active: boolean;
  status: "current" | "exited" | "reentered";
  first_seen: string;
  last_seen: string;
  duration_days: number;
  snapshots_observed: number;
  latest_qty: number;
  depository: string | null;
  validation_flags: string | null;
};

export type SectorExposureRow = {
  sector: string;
  company_count: number;
  pct: number;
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

export async function searchShareholders(q: string, limit = 50) {
  const needle = esc(q.trim());
  if (needle.length < 2) return [];
  return query<{
    investor_key: string;
    name: string | null;
    n_companies: number;
    total_qty: number;
    identity_confidence: string | null;
  }>(
    `SELECT investor_key, MAX(holder1) AS name, ` +
      `COUNT(DISTINCT isin) AS n_companies, SUM(total_qty) AS total_qty, ` +
      `MAX(identity_confidence) AS identity_confidence ` +
      `FROM holdings_display WHERE holder1 ILIKE '%${needle}%' OR investor_key = '${needle}' ` +
      `GROUP BY investor_key ORDER BY total_qty DESC NULLS LAST LIMIT ${Math.min(200, limit)}`
  );
}

export async function shareholderProfile(key: string) {
  const k = esc(key);
  const [historicalPortfolio, identity] = await Promise.all([
    query<HistoricalPortfolioRow>(
      `WITH me AS (` +
        `  SELECT CAST(benpos_date AS DATE) AS benpos_date, isin, ` +
        `         MAX(company_name) AS company_name, ` +
        `         SUM(total_qty) AS qty, ` +
        `         STRING_AGG(DISTINCT depository, '+') AS depository, ` +
        `         NULLIF(STRING_AGG(DISTINCT NULLIF(validation_flags, ''), ';'), '') AS validation_flags ` +
        `  FROM holdings_display WHERE investor_key = '${k}' ` +
        `  GROUP BY CAST(benpos_date AS DATE), isin` +
        `), latest AS (` +
        `  SELECT MAX(CAST(benpos_date AS DATE)) AS d FROM holdings_display` +
        `), date_seq AS (` +
        `  SELECT benpos_date, ` +
        `         LAG(benpos_date) OVER (ORDER BY benpos_date) AS prev_date ` +
        `  FROM (SELECT DISTINCT CAST(benpos_date AS DATE) AS benpos_date FROM holdings_display)` +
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
        `), agg AS (` +
        `  SELECT m.isin, MAX(m.company_name) AS company_name, ` +
        `         MIN(m.benpos_date) AS first_seen, MAX(m.benpos_date) AS last_seen, ` +
        `         DATE_DIFF('day', MIN(m.benpos_date), MAX(m.benpos_date)) AS duration_days, ` +
        `         COUNT(*) AS snapshots_observed, ` +
        `         ARG_MAX(m.qty, m.benpos_date) AS latest_qty, ` +
        `         ARG_MAX(m.depository, m.benpos_date) AS depository, ` +
        `         ARG_MAX(m.validation_flags, m.benpos_date) AS validation_flags ` +
        `  FROM me m GROUP BY m.isin` +
        `) ` +
        `SELECT a.isin, a.company_name, ` +
        `       COALESCE(NULLIF(TRIM(cm.sector), ''), 'Unclassified') AS sector, ` +
        `       a.last_seen = (SELECT d FROM latest) AS active, ` +
        `       CASE ` +
        `         WHEN COALESCE(r.entry_count, 1) > 1 THEN 'reentered' ` +
        `         WHEN a.last_seen = (SELECT d FROM latest) THEN 'current' ` +
        `         ELSE 'exited' ` +
        `       END AS status, ` +
        `       a.first_seen, a.last_seen, a.duration_days, a.snapshots_observed, ` +
        `       a.latest_qty, a.depository, a.validation_flags ` +
        `FROM agg a ` +
        `LEFT JOIN runs r ON r.isin = a.isin ` +
        `LEFT JOIN company_meta cm ON cm.isin = a.isin ` +
        `ORDER BY (a.last_seen = (SELECT d FROM latest)) DESC, ` +
        `         a.last_seen DESC, a.latest_qty DESC NULLS LAST, a.isin`
    ),
    query<{
      investor_key: string;
      name: string | null;
      identity_confidence: string | null;
      key_type: string | null;
      first_seen: string | null;
      last_seen: string | null;
      snapshots_observed: number;
    }>(
      `SELECT investor_key, MAX(holder1) AS name, ` +
        `MAX(identity_confidence) AS identity_confidence, MAX(key_type) AS key_type, ` +
        `MIN(CAST(benpos_date AS DATE)) AS first_seen, ` +
        `MAX(CAST(benpos_date AS DATE)) AS last_seen, ` +
        `COUNT(DISTINCT benpos_date) AS snapshots_observed ` +
        `FROM holdings_display WHERE investor_key = '${k}' GROUP BY investor_key`
    ),
  ]);
  const currentPortfolio: CurrentPortfolioRow[] = historicalPortfolio
    .filter((r) => r.active)
    .map((r) => ({
      benpos_date: r.last_seen,
      isin: r.isin,
      company_name: r.company_name,
      sector: r.sector,
      depository: r.depository,
      total_qty: r.latest_qty,
      validation_flags: r.validation_flags,
    }));
  const sectorCounts = new Map<string, number>();
  for (const r of currentPortfolio) {
    const sector = r.sector || "Unclassified";
    sectorCounts.set(sector, (sectorCounts.get(sector) ?? 0) + 1);
  }
  const sectorExposure: SectorExposureRow[] = Array.from(
    sectorCounts,
    ([sector, company_count]) => ({
      sector,
      company_count,
      pct: currentPortfolio.length ? (company_count * 100) / currentPortfolio.length : 0,
    })
  ).sort((a, b) => b.company_count - a.company_count || a.sector.localeCompare(b.sector));
  return {
    identity: identity[0] ?? null,
    currentPortfolio,
    historicalPortfolio,
    sectorExposure,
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

export async function positionDetail(
  key: string,
  isin: string,
  date?: string
): Promise<PositionRow[]> {
  const w =
    `investor_key = '${esc(key)}' AND isin = '${esc(isin)}'` +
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
  const w =
    `p.investor_key = '${esc(key)}' AND p.isin = '${esc(isin)}'` +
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
