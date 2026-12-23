import { esc, query } from "./db";

/* -------------------------------------------------------------------------- */
/* Networks: cross-company shareholder overlap and investor-company graph      */
/* -------------------------------------------------------------------------- */

export const NETWORK_CONFIDENCE = ["high", "medium", "low"] as const;
export const NETWORK_KEY_TYPES = ["pan", "acct", "name"] as const;

export const NETWORK_TABS = ["companies", "investors", "graph"] as const;
export type NetworkTab = (typeof NETWORK_TABS)[number];

export const NETWORK_VIEWS = [
  "overlap",
  "similar",
  "common",
  "company-clusters",
  "breadth",
  "investor-similar",
  "shareholder-clusters",
  "graph",
  "graph-expand",
  "company-search",
  "investor-search",
] as const;
export type NetworkView = (typeof NETWORK_VIEWS)[number];

export class NetworkQueryError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "NetworkQueryError";
  }
}

export type NetworkFilters = {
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
  if (!/^INE[A-Z0-9]{9}$/.test(v)) throw new NetworkQueryError("invalid ISIN");
  return v;
}

function cleanInvestorKey(value: string): string {
  const v = value.trim().toLowerCase();
  if (!/^ik_[0-9a-f]{16}$/.test(v)) throw new NetworkQueryError("invalid investor key");
  return v;
}

function ratio(numerator: number, denominator: number): number {
  if (!denominator) return 0;
  return Math.round((numerator / denominator) * 1e6) / 1e6;
}

function numValue(value: number | undefined, fallback: number): number {
  if (value === undefined || value === null || Number.isNaN(value)) return fallback;
  return value;
}

function intAtLeast(value: number | undefined, fallback: number, min: number, name: string): number {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min) {
    throw new NetworkQueryError(`${name} must be an integer >= ${min}`);
  }
  return n;
}

function pctValue(value: number | undefined, fallback: number, name: string): number {
  const n = numValue(value, fallback);
  if (!Number.isFinite(n) || n < 0 || n > 1) {
    throw new NetworkQueryError(`${name} must be between 0 and 1`);
  }
  return n;
}

function pageParams(page?: number, pageSize?: number) {
  const p = Math.max(1, Math.floor(Number(page) || 1));
  const ps = Math.min(100, Math.max(1, Math.floor(Number(pageSize) || 50)));
  return { page: p, pageSize: ps, offset: (p - 1) * ps };
}

function orderDir(sortKey: string, dir: string | undefined, nameKey: string): "asc" | "desc" {
  if (dir === "asc" || dir === "desc") return dir;
  return sortKey === nameKey ? "asc" : "desc";
}

function normalizeFilters(filters: NetworkFilters): CleanFilters {
  const confidence = Array.from(new Set((filters.confidence ?? []).map((v) => v.trim().toLowerCase()).filter(Boolean)));
  const keyType = Array.from(new Set((filters.keyType ?? []).map((v) => v.trim().toLowerCase()).filter(Boolean)));
  for (const c of confidence) {
    if (!(NETWORK_CONFIDENCE as readonly string[]).includes(c)) {
      throw new NetworkQueryError(`invalid confidence: ${c}`);
    }
  }
  for (const k of keyType) {
    if (!(NETWORK_KEY_TYPES as readonly string[]).includes(k)) {
      throw new NetworkQueryError(`invalid key type: ${k}`);
    }
  }
  return { confidence, keyType };
}

function filterSql(filters: CleanFilters, alias = ""): string {
  const p = alias ? `${alias}.` : "";
  const parts: string[] = [];
  if (filters.confidence.length) {
    parts.push(`${p}identity_confidence IN (${filters.confidence.map((v) => `'${esc(v)}'`).join(", ")})`);
  }
  if (filters.keyType.length) {
    parts.push(`${p}key_type IN (${filters.keyType.map((v) => `'${esc(v)}'`).join(", ")})`);
  }
  return parts.length ? ` AND ${parts.join(" AND ")}` : "";
}

function baseCte(date: string, filters: CleanFilters): string {
  return `WITH base AS (
    SELECT investor_key, isin, company_name, holder, identity_confidence, key_type, qty_adj
    FROM holdings_snapshot
    WHERE benpos_date = DATE '${esc(date)}'
      AND is_active = TRUE${filterSql(filters)}
  )`;
}

export async function networkDates(): Promise<string[]> {
  const rows = await query<{ benpos_date: string }>(
    "SELECT DISTINCT benpos_date FROM holdings_snapshot ORDER BY benpos_date DESC",
    600_000
  );
  return rows.map((r) => String(r.benpos_date));
}

async function resolveNetworkDate(date?: string): Promise<string> {
  const dates = await networkDates();
  if (!dates.length) throw new NetworkQueryError("no snapshot history");
  if (!date) return dates[0];
  const d = date.trim();
  if (!isIsoDate(d)) throw new NetworkQueryError("invalid date");
  if (!dates.includes(d)) throw new NetworkQueryError("date is not in snapshot history");
  return d;
}

export type NetworkCompanyRef = {
  isin: string;
  company_name: string | null;
  holders: number;
};

export type NetworkInvestorRef = {
  investor_key: string;
  holder: string | null;
  companies_held: number;
  identity_confidence: string | null;
  key_type: string | null;
};

export type NetworkOverlapMetrics = {
  holders_a: number;
  holders_b: number;
  common: number;
  union: number;
  jaccard: number;
  overlap_share: number;
};

export type NetworkCompanyOverlapResult = {
  date: string;
  company: NetworkCompanyRef | null;
  compare: NetworkCompanyRef | null;
  seedPresent: boolean;
  metrics: NetworkOverlapMetrics | null;
};

export type NetworkSimilarCompanyRow = {
  isin: string;
  company_name: string | null;
  holders: number;
  common: number;
  union: number;
  jaccard: number;
  overlap_share: number;
};

export type NetworkSimilarCompaniesResult = {
  date: string;
  company: NetworkCompanyRef | null;
  seedPresent: boolean;
  rows: NetworkSimilarCompanyRow[];
  total: number;
  page: number;
  pageSize: number;
};

export type NetworkBreadthRow = {
  investor_key: string;
  holder: string | null;
  companies_held: number;
  total_qty: number;
  identity_confidence: string | null;
  key_type: string | null;
};

export type NetworkBreadthResult = {
  date: string;
  rows: NetworkBreadthRow[];
  total: number;
  page: number;
  pageSize: number;
};

async function companyRefs(
  date: string,
  isins: string[],
  filters: CleanFilters
): Promise<Map<string, NetworkCompanyRef>> {
  if (!isins.length) return new Map();
  const list = isins.map((v) => `'${esc(v)}'`).join(", ");
  const rows = await query<NetworkCompanyRef>(
    `${baseCte(date, filters)}
     SELECT isin, MAX(company_name) AS company_name, COUNT(*)::BIGINT AS holders
     FROM base
     WHERE isin IN (${list})
     GROUP BY isin`,
    600_000
  );
  return new Map(rows.map((r) => [r.isin, { ...r, holders: Number(r.holders) }]));
}

async function investorRef(
  date: string,
  investorKey: string,
  filters: CleanFilters
): Promise<NetworkInvestorRef | null> {
  const rows = await query<NetworkInvestorRef>(
    `${baseCte(date, filters)}
     SELECT investor_key,
            MAX(holder) AS holder,
            MAX(identity_confidence) AS identity_confidence,
            MAX(key_type) AS key_type,
            COUNT(DISTINCT isin)::BIGINT AS companies_held
     FROM base
     WHERE investor_key = '${esc(investorKey)}'
     GROUP BY investor_key`,
    600_000
  );
  return rows[0] ? { ...rows[0], companies_held: Number(rows[0].companies_held) } : null;
}

export async function networkCompanySearch(opts: {
  date?: string;
  q?: string;
  confidence?: string[];
  keyType?: string[];
}): Promise<{ date: string; rows: NetworkCompanyRef[] }> {
  const date = await resolveNetworkDate(opts.date);
  const filters = normalizeFilters(opts);
  const q = (opts.q ?? "").trim();
  if (q.length < 2) return { date, rows: [] };
  const rows = await query<NetworkCompanyRef>(
    `${baseCte(date, filters)},
     agg AS (
       SELECT isin, MAX(company_name) AS company_name, COUNT(*)::BIGINT AS holders
       FROM base
       GROUP BY isin
     )
     SELECT isin, company_name, holders
     FROM agg
     WHERE contains(lower(COALESCE(company_name, '')), lower('${esc(q)}'))
        OR contains(lower(isin), lower('${esc(q)}'))
     ORDER BY CASE WHEN upper(isin) = upper('${esc(q)}') THEN 0 ELSE 1 END,
              holders DESC, company_name ASC, isin ASC
     LIMIT 20`,
    600_000
  );
  return { date, rows: rows.map((r) => ({ ...r, holders: Number(r.holders) })) };
}

export async function networkInvestorSearch(opts: {
  date?: string;
  q?: string;
  confidence?: string[];
  keyType?: string[];
}): Promise<{ date: string; rows: NetworkInvestorRef[] }> {
  const date = await resolveNetworkDate(opts.date);
  const filters = normalizeFilters(opts);
  const q = (opts.q ?? "").trim();
  if (q.length < 2) return { date, rows: [] };
  const rows = await query<NetworkInvestorRef & { total_qty: number }>(
    `${baseCte(date, filters)},
     agg AS (
       SELECT investor_key,
              MAX(holder) AS holder,
              MAX(identity_confidence) AS identity_confidence,
              MAX(key_type) AS key_type,
              COUNT(DISTINCT isin)::BIGINT AS companies_held,
              SUM(qty_adj) AS total_qty
       FROM base
       GROUP BY investor_key
     )
     SELECT investor_key, holder, identity_confidence, key_type, companies_held, total_qty
     FROM agg
     WHERE contains(lower(COALESCE(holder, '')), lower('${esc(q)}'))
        OR contains(lower(investor_key), lower('${esc(q)}'))
     ORDER BY CASE WHEN investor_key = lower('${esc(q)}') THEN 0 ELSE 1 END,
              companies_held DESC, total_qty DESC, holder ASC, investor_key ASC
     LIMIT 20`,
    600_000
  );
  return {
    date,
    rows: rows.map((r) => ({
      investor_key: r.investor_key,
      holder: r.holder,
      companies_held: Number(r.companies_held),
      identity_confidence: r.identity_confidence,
      key_type: r.key_type,
    })),
  };
}

export async function networkCompanyOverlap(opts: {
  date?: string;
  company: string;
  compare: string;
  confidence?: string[];
  keyType?: string[];
}): Promise<NetworkCompanyOverlapResult> {
  const date = await resolveNetworkDate(opts.date);
  const filters = normalizeFilters(opts);
  const a = cleanIsin(opts.company);
  const b = cleanIsin(opts.compare);
  const refs = await companyRefs(date, Array.from(new Set([a, b])), filters);
  const company = refs.get(a) ?? null;
  const compare = refs.get(b) ?? null;
  if (!company || !compare) return { date, company, compare, seedPresent: false, metrics: null };
  if (a === b) {
    const holders = company.holders;
    return {
      date,
      company,
      compare,
      seedPresent: true,
      metrics: {
        holders_a: holders,
        holders_b: holders,
        common: holders,
        union: holders,
        jaccard: holders ? 1 : 0,
        overlap_share: holders ? 1 : 0,
      },
    };
  }
  const rows = await query<{ common: number }>(
    `${baseCte(date, filters)},
     a AS (SELECT investor_key FROM base WHERE isin = '${esc(a)}'),
     b AS (SELECT investor_key FROM base WHERE isin = '${esc(b)}')
     SELECT COUNT(*)::BIGINT AS common
     FROM a JOIN b USING (investor_key)`,
    600_000
  );
  const common = Number(rows[0]?.common ?? 0);
  const union = company.holders + compare.holders - common;
  return {
    date,
    company,
    compare,
    seedPresent: true,
    metrics: {
      holders_a: company.holders,
      holders_b: compare.holders,
      common,
      union,
      jaccard: ratio(common, union),
      overlap_share: ratio(common, Math.min(company.holders, compare.holders)),
    },
  };
}

const SIMILAR_SORTS: Record<string, string> = {
  jaccard: "jaccard",
  overlap: "overlap_share",
  common: "common",
  holders: "holders",
  name: "company_name",
};

function similarCompaniesCte(
  date: string,
  filters: CleanFilters,
  company: string,
  minCommon: number,
  minJaccard: number,
  minHolders: number
): string {
  return `${baseCte(date, filters)},
    seed AS (SELECT investor_key FROM base WHERE isin = '${esc(company)}'),
    seed_count AS (SELECT COUNT(*)::BIGINT AS n FROM seed),
    cand AS (
      SELECT isin, MAX(company_name) AS company_name, COUNT(*)::BIGINT AS holders
      FROM base
      WHERE isin <> '${esc(company)}'
      GROUP BY isin
    ),
    common AS (
      SELECT b.isin, COUNT(*)::BIGINT AS common
      FROM base b
      JOIN seed s USING (investor_key)
      WHERE b.isin <> '${esc(company)}'
      GROUP BY b.isin
    ),
    scored AS (
      SELECT c.isin,
             c.company_name,
             c.holders,
             cm.common,
             (c.holders + (SELECT n FROM seed_count) - cm.common) AS union_holders,
             CASE WHEN (c.holders + (SELECT n FROM seed_count) - cm.common) > 0
                  THEN cm.common * 1.0 / (c.holders + (SELECT n FROM seed_count) - cm.common)
                  ELSE 0 END AS jaccard,
             CASE WHEN LEAST(c.holders, (SELECT n FROM seed_count)) > 0
                  THEN cm.common * 1.0 / LEAST(c.holders, (SELECT n FROM seed_count))
                  ELSE 0 END AS overlap_share
      FROM cand c
      JOIN common cm USING (isin)
    ),
    filtered AS (
      SELECT * FROM scored
      WHERE common >= ${minCommon}
        AND holders >= ${minHolders}
        AND jaccard >= ${minJaccard}
    )`;
}

export async function networkSimilarCompanies(opts: {
  date?: string;
  company: string;
  minCommon?: number;
  minJaccard?: number;
  minHolders?: number;
  confidence?: string[];
  keyType?: string[];
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
}): Promise<NetworkSimilarCompaniesResult> {
  const date = await resolveNetworkDate(opts.date);
  const filters = normalizeFilters(opts);
  const company = cleanIsin(opts.company);
  const minCommon = intAtLeast(opts.minCommon, 2, 1, "minCommon");
  const minJaccard = pctValue(opts.minJaccard, 0, "minJaccard");
  const minHolders = intAtLeast(opts.minHolders, 0, 0, "minHolders");
  const { page, pageSize, offset } = pageParams(opts.page, opts.pageSize);
  const ref = (await companyRefs(date, [company], filters)).get(company) ?? null;
  if (!ref) {
    return { date, company: null, seedPresent: false, rows: [], total: 0, page, pageSize };
  }
  const cte = similarCompaniesCte(date, filters, company, minCommon, minJaccard, minHolders);
  const sortKey = opts.sort && SIMILAR_SORTS[opts.sort] ? opts.sort : "jaccard";
  const dir = orderDir(sortKey, opts.dir, "name");
  const order = `${SIMILAR_SORTS[sortKey]} ${dir.toUpperCase()}, common DESC, company_name ASC NULLS LAST, isin ASC`;
  const rows = await query<{
    isin: string;
    company_name: string | null;
    holders: number;
    common: number;
    union_holders: number;
    jaccard: number;
    overlap_share: number;
    _total: number;
  }>(
    `${cte}
     SELECT isin, company_name, holders, common, union_holders,
            jaccard, overlap_share, COUNT(*) OVER() AS _total
     FROM filtered
     ORDER BY ${order}
     LIMIT ${pageSize} OFFSET ${offset}`,
    600_000
  );
  let total = rows.length ? Number(rows[0]._total) : 0;
  if (!rows.length) {
    const countRows = await query<{ n: number }>(
      `${cte} SELECT COUNT(*)::BIGINT AS n FROM filtered`,
      600_000
    );
    total = Number(countRows[0]?.n ?? 0);
  }
  return {
    date,
    company: ref,
    seedPresent: true,
    rows: rows.map((r) => ({
      isin: r.isin,
      company_name: r.company_name,
      holders: Number(r.holders),
      common: Number(r.common),
      union: Number(r.union_holders),
      jaccard: Number(r.jaccard),
      overlap_share: Number(r.overlap_share),
    })),
    total,
    page,
    pageSize,
  };
}

const BREADTH_SORTS: Record<string, string> = {
  breadth: "companies_held",
  qty: "total_qty",
  holder: "holder",
};

export async function networkBreadth(opts: {
  date?: string;
  minCompanies?: number;
  maxCompanies?: number;
  confidence?: string[];
  keyType?: string[];
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
}): Promise<NetworkBreadthResult> {
  const date = await resolveNetworkDate(opts.date);
  const filters = normalizeFilters(opts);
  const minCompanies = intAtLeast(opts.minCompanies, 2, 1, "minCompanies");
  const maxCompanies =
    opts.maxCompanies === undefined
      ? undefined
      : intAtLeast(opts.maxCompanies, minCompanies, minCompanies, "maxCompanies");
  const { page, pageSize, offset } = pageParams(opts.page, opts.pageSize);
  const sortKey = opts.sort && BREADTH_SORTS[opts.sort] ? opts.sort : "breadth";
  const dir = orderDir(sortKey, opts.dir, "holder");
  const having = `HAVING COUNT(DISTINCT isin) >= ${minCompanies}${
    maxCompanies !== undefined ? ` AND COUNT(DISTINCT isin) <= ${maxCompanies}` : ""
  }`;
  const cte = `${baseCte(date, filters)},
    agg AS (
      SELECT investor_key,
             MAX(holder) AS holder,
             COUNT(DISTINCT isin)::BIGINT AS companies_held,
             SUM(qty_adj) AS total_qty,
             MAX(identity_confidence) AS identity_confidence,
             MAX(key_type) AS key_type
      FROM base
      GROUP BY investor_key
      ${having}
    )`;
  const order = `${BREADTH_SORTS[sortKey]} ${dir.toUpperCase()}, total_qty DESC, holder ASC, investor_key ASC`;
  const rows = await query<NetworkBreadthRow & { _total: number }>(
    `${cte}
     SELECT investor_key, holder, companies_held, total_qty,
            identity_confidence, key_type, COUNT(*) OVER() AS _total
     FROM agg
     ORDER BY ${order}
     LIMIT ${pageSize} OFFSET ${offset}`,
    600_000
  );
  let total = rows.length ? Number(rows[0]._total) : 0;
  if (!rows.length) {
    const countRows = await query<{ n: number }>(
      `${cte} SELECT COUNT(*)::BIGINT AS n FROM agg`,
      600_000
    );
    total = Number(countRows[0]?.n ?? 0);
  }
  return {
    date,
    rows: rows.map((r) => ({
      investor_key: r.investor_key,
      holder: r.holder,
      companies_held: Number(r.companies_held),
      total_qty: Number(r.total_qty),
      identity_confidence: r.identity_confidence,
      key_type: r.key_type,
    })),
    total,
    page,
    pageSize,
  };
}

export type NetworkCommonCompany = {
  isin: string;
  company_name: string | null;
  qty_adj: number;
};

export type NetworkCommonHolderRow = {
  investor_key: string;
  holder: string | null;
  identity_confidence: string | null;
  key_type: string | null;
  companies_held: number;
  total_qty_selected: number;
  per_company: NetworkCommonCompany[];
};

export type NetworkCommonHoldersResult = {
  date: string;
  companies: NetworkCompanyRef[];
  missing_companies: string[];
  seedPresent: boolean;
  rows: NetworkCommonHolderRow[];
  total: number;
  page: number;
  pageSize: number;
};

const COMMON_SORTS: Record<string, string> = {
  qty: "total_qty_selected",
  breadth: "companies_held",
  holder: "holder",
};

export async function networkCommonHolders(opts: {
  date?: string;
  companies: string[];
  confidence?: string[];
  keyType?: string[];
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
}): Promise<NetworkCommonHoldersResult> {
  const date = await resolveNetworkDate(opts.date);
  const filters = normalizeFilters(opts);
  const selected: string[] = [];
  for (const raw of opts.companies) {
    const v = cleanIsin(raw);
    if (!selected.includes(v)) selected.push(v);
  }
  if (selected.length < 2 || selected.length > 10) {
    throw new NetworkQueryError("companies must contain between 2 and 10 unique ISINs");
  }
  const { page, pageSize, offset } = pageParams(opts.page, opts.pageSize);
  const refs = await companyRefs(date, selected, filters);
  const present = selected.map((isin) => refs.get(isin)).filter((r): r is NetworkCompanyRef => Boolean(r));
  const missing = selected.filter((isin) => !refs.has(isin));
  if (missing.length) {
    return {
      date,
      companies: present,
      missing_companies: missing,
      seedPresent: false,
      rows: [],
      total: 0,
      page,
      pageSize,
    };
  }
  const list = selected.map((v) => `'${esc(v)}'`).join(", ");
  const sortKey = opts.sort && COMMON_SORTS[opts.sort] ? opts.sort : "qty";
  const dir = orderDir(sortKey, opts.dir, "holder");
  const cte = `${baseCte(date, filters)},
    holders AS (
      SELECT investor_key,
             MAX(holder) AS holder,
             MAX(identity_confidence) AS identity_confidence,
             MAX(key_type) AS key_type,
             SUM(qty_adj) AS total_qty_selected
      FROM base
      WHERE isin IN (${list})
      GROUP BY investor_key
      HAVING COUNT(DISTINCT isin) = ${selected.length}
    ),
    breadth AS (
      SELECT investor_key, COUNT(DISTINCT isin)::BIGINT AS companies_held
      FROM base
      GROUP BY investor_key
    ),
    enriched AS (
      SELECT h.investor_key, h.holder, h.identity_confidence, h.key_type,
             h.total_qty_selected, b.companies_held
      FROM holders h
      JOIN breadth b USING (investor_key)
    )`;
  const order = `${COMMON_SORTS[sortKey]} ${dir.toUpperCase()}, total_qty_selected DESC, holder ASC, investor_key ASC`;
  const rows = await query<Omit<NetworkCommonHolderRow, "per_company"> & { _total: number }>(
    `${cte}
     SELECT investor_key, holder, identity_confidence, key_type,
            companies_held, total_qty_selected, COUNT(*) OVER() AS _total
     FROM enriched
     ORDER BY ${order}
     LIMIT ${pageSize} OFFSET ${offset}`,
    600_000
  );
  let total = rows.length ? Number(rows[0]._total) : 0;
  if (!rows.length) {
    const countRows = await query<{ n: number }>(
      `${cte} SELECT COUNT(*)::BIGINT AS n FROM enriched`,
      600_000
    );
    total = Number(countRows[0]?.n ?? 0);
  }
  if (!rows.length) {
    return { date, companies: present, missing_companies: [], seedPresent: true, rows: [], total: 0, page, pageSize };
  }
  const keys = rows.map((r) => `'${esc(r.investor_key)}'`).join(", ");
  const perRows = await query<{
    investor_key: string;
    isin: string;
    company_name: string | null;
    qty_adj: number;
  }>(
    `${baseCte(date, filters)}
     SELECT investor_key, isin, MAX(company_name) AS company_name, SUM(qty_adj) AS qty_adj
     FROM base
     WHERE investor_key IN (${keys})
       AND isin IN (${list})
     GROUP BY investor_key, isin`,
    600_000
  );
  const orderIndex = new Map(selected.map((isin, i) => [isin, i]));
  const byKey = new Map<string, NetworkCommonCompany[]>();
  for (const row of perRows) {
    const listFor = byKey.get(row.investor_key) ?? [];
    listFor.push({
      isin: row.isin,
      company_name: row.company_name,
      qty_adj: Number(row.qty_adj),
    });
    byKey.set(row.investor_key, listFor);
  }
  for (const listFor of byKey.values()) {
    listFor.sort((a, b) => (orderIndex.get(a.isin) ?? 999) - (orderIndex.get(b.isin) ?? 999));
  }
  return {
    date,
    companies: present,
    missing_companies: [],
    seedPresent: true,
    rows: rows.map((r) => ({
      investor_key: r.investor_key,
      holder: r.holder,
      identity_confidence: r.identity_confidence,
      key_type: r.key_type,
      companies_held: Number(r.companies_held),
      total_qty_selected: Number(r.total_qty_selected),
      per_company: byKey.get(r.investor_key) ?? [],
    })),
    total,
    page,
    pageSize,
  };
}

export type NetworkInvestorSimilarRow = {
  investor_key: string;
  holder: string | null;
  common: number;
  union: number;
  jaccard: number;
  overlap_share: number;
  companies_held: number;
  identity_confidence: string | null;
  key_type: string | null;
};

export type NetworkInvestorSimilarResult = {
  date: string;
  investor: NetworkInvestorRef | null;
  seedPresent: boolean;
  seed_companies_held: number | null;
  rows: NetworkInvestorSimilarRow[];
  total: number;
  page: number;
  pageSize: number;
};

const INVESTOR_SIMILAR_SORTS: Record<string, string> = {
  jaccard: "jaccard",
  overlap: "overlap_share",
  common: "common",
  breadth: "companies_held",
  holder: "holder",
};

function investorSimilarCte(
  date: string,
  filters: CleanFilters,
  investorKey: string,
  minCommon: number,
  minJaccard: number
): string {
  return `${baseCte(date, filters)},
    seed AS (SELECT isin FROM base WHERE investor_key = '${esc(investorKey)}'),
    seed_count AS (SELECT COUNT(*)::BIGINT AS n FROM seed),
    others AS (
      SELECT investor_key,
             MAX(holder) AS holder,
             MAX(identity_confidence) AS identity_confidence,
             MAX(key_type) AS key_type,
             COUNT(DISTINCT isin)::BIGINT AS companies_held
      FROM base
      WHERE investor_key <> '${esc(investorKey)}'
      GROUP BY investor_key
    ),
    common AS (
      SELECT b.investor_key, COUNT(DISTINCT b.isin)::BIGINT AS common
      FROM base b
      JOIN seed s USING (isin)
      WHERE b.investor_key <> '${esc(investorKey)}'
      GROUP BY b.investor_key
    ),
    scored AS (
      SELECT o.investor_key,
             o.holder,
             o.identity_confidence,
             o.key_type,
             o.companies_held,
             cm.common,
             (o.companies_held + (SELECT n FROM seed_count) - cm.common) AS union_holders,
             CASE WHEN (o.companies_held + (SELECT n FROM seed_count) - cm.common) > 0
                  THEN cm.common * 1.0 / (o.companies_held + (SELECT n FROM seed_count) - cm.common)
                  ELSE 0 END AS jaccard,
             CASE WHEN LEAST(o.companies_held, (SELECT n FROM seed_count)) > 0
                  THEN cm.common * 1.0 / LEAST(o.companies_held, (SELECT n FROM seed_count))
                  ELSE 0 END AS overlap_share
      FROM others o
      JOIN common cm USING (investor_key)
    ),
    filtered AS (
      SELECT * FROM scored
      WHERE common >= ${minCommon}
        AND jaccard >= ${minJaccard}
    )`;
}

export async function networkInvestorSimilar(opts: {
  date?: string;
  investor: string;
  minCommon?: number;
  minJaccard?: number;
  confidence?: string[];
  keyType?: string[];
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
}): Promise<NetworkInvestorSimilarResult> {
  const date = await resolveNetworkDate(opts.date);
  const filters = normalizeFilters(opts);
  const investorKey = cleanInvestorKey(opts.investor);
  const minCommon = intAtLeast(opts.minCommon, 2, 1, "minCommon");
  const minJaccard = pctValue(opts.minJaccard, 0, "minJaccard");
  const { page, pageSize, offset } = pageParams(opts.page, opts.pageSize);
  const investor = await investorRef(date, investorKey, filters);
  if (!investor) {
    return { date, investor: null, seedPresent: false, seed_companies_held: null, rows: [], total: 0, page, pageSize };
  }
  if (investor.companies_held < minCommon) {
    return {
      date,
      investor,
      seedPresent: true,
      seed_companies_held: investor.companies_held,
      rows: [],
      total: 0,
      page,
      pageSize,
    };
  }
  const cte = investorSimilarCte(date, filters, investorKey, minCommon, minJaccard);
  const sortKey = opts.sort && INVESTOR_SIMILAR_SORTS[opts.sort] ? opts.sort : "jaccard";
  const dir = orderDir(sortKey, opts.dir, "holder");
  const order = `${INVESTOR_SIMILAR_SORTS[sortKey]} ${dir.toUpperCase()}, common DESC, investor_key ASC`;
  const rows = await query<{
    investor_key: string;
    holder: string | null;
    identity_confidence: string | null;
    key_type: string | null;
    companies_held: number;
    common: number;
    union_holders: number;
    jaccard: number;
    overlap_share: number;
    _total: number;
  }>(
    `${cte}
     SELECT investor_key, holder, identity_confidence, key_type, companies_held,
            common, union_holders, jaccard, overlap_share, COUNT(*) OVER() AS _total
     FROM filtered
     ORDER BY ${order}
     LIMIT ${pageSize} OFFSET ${offset}`,
    600_000
  );
  let total = rows.length ? Number(rows[0]._total) : 0;
  if (!rows.length) {
    const countRows = await query<{ n: number }>(
      `${cte} SELECT COUNT(*)::BIGINT AS n FROM filtered`,
      600_000
    );
    total = Number(countRows[0]?.n ?? 0);
  }
  return {
    date,
    investor,
    seedPresent: true,
    seed_companies_held: investor.companies_held,
    rows: rows.map((r) => ({
      investor_key: r.investor_key,
      holder: r.holder,
      common: Number(r.common),
      union: Number(r.union_holders),
      jaccard: Number(r.jaccard),
      overlap_share: Number(r.overlap_share),
      companies_held: Number(r.companies_held),
      identity_confidence: r.identity_confidence,
      key_type: r.key_type,
    })),
    total,
    page,
    pageSize,
  };
}

export const NETWORK_CLUSTER_MAX_NODES = 50;
export const NETWORK_CLUSTER_MAX_EDGES = 200;
export const NETWORK_GRAPH_MAX_NODES = 80;
export const NETWORK_GRAPH_MAX_EDGES = 150;
export const NETWORK_GRAPH_EXPAND_LIMIT = 12;
export const NETWORK_GRAPH_MAX_DEPTH = 3;

export type NetworkClusterEdge = {
  source: string;
  target: string;
  common: number;
  union: number;
  jaccard: number;
  overlap_share: number;
};

export type NetworkCompanyClusterResult = {
  date: string;
  seed: NetworkCompanyRef | null;
  seedPresent: boolean;
  thresholds: { min_common: number; min_jaccard: number };
  nodes: NetworkCompanyRef[];
  edges: NetworkClusterEdge[];
  truncated: boolean;
};

export type NetworkShareholderClusterResult = {
  date: string;
  seed: NetworkInvestorRef | null;
  seedPresent: boolean;
  thresholds: { min_shared: number; min_jaccard: number };
  nodes: NetworkInvestorRef[];
  edges: NetworkClusterEdge[];
  truncated: boolean;
};

type CompanyNeighborRow = {
  isin: string;
  company_name: string | null;
  holders: number;
  common: number;
  union_holders: number;
  jaccard: number;
  overlap_share: number;
};

async function companyNeighborRows(
  date: string,
  filters: CleanFilters,
  company: string,
  minCommon: number,
  minJaccard: number,
  limit: number
): Promise<CompanyNeighborRow[]> {
  const cte = similarCompaniesCte(date, filters, company, minCommon, minJaccard, 0);
  const rows = await query<CompanyNeighborRow>(
    `${cte}
     SELECT isin, company_name, holders, common, union_holders, jaccard, overlap_share
     FROM filtered
     ORDER BY jaccard DESC, common DESC, isin ASC
     LIMIT ${limit}`,
    600_000
  );
  return rows.map((r) => ({
    isin: r.isin,
    company_name: r.company_name,
    holders: Number(r.holders),
    common: Number(r.common),
    union_holders: Number(r.union_holders),
    jaccard: Number(r.jaccard),
    overlap_share: Number(r.overlap_share),
  }));
}

type InvestorNeighborRow = {
  investor_key: string;
  holder: string | null;
  identity_confidence: string | null;
  key_type: string | null;
  companies_held: number;
  common: number;
  union_holders: number;
  jaccard: number;
  overlap_share: number;
};

async function investorNeighborRows(
  date: string,
  filters: CleanFilters,
  investorKey: string,
  minShared: number,
  minJaccard: number,
  limit: number
): Promise<InvestorNeighborRow[]> {
  const cte = investorSimilarCte(date, filters, investorKey, minShared, minJaccard);
  const rows = await query<InvestorNeighborRow>(
    `${cte}
     SELECT investor_key, holder, identity_confidence, key_type, companies_held,
            common, union_holders, jaccard, overlap_share
     FROM filtered
     ORDER BY jaccard DESC, common DESC, investor_key ASC
     LIMIT ${limit}`,
    600_000
  );
  return rows.map((r) => ({
    investor_key: r.investor_key,
    holder: r.holder,
    identity_confidence: r.identity_confidence,
    key_type: r.key_type,
    companies_held: Number(r.companies_held),
    common: Number(r.common),
    union_holders: Number(r.union_holders),
    jaccard: Number(r.jaccard),
    overlap_share: Number(r.overlap_share),
  }));
}

export async function networkCompanyClusters(opts: {
  date?: string;
  company: string;
  minCommon?: number;
  minJaccard?: number;
  confidence?: string[];
  keyType?: string[];
}): Promise<NetworkCompanyClusterResult> {
  const date = await resolveNetworkDate(opts.date);
  const filters = normalizeFilters(opts);
  const company = cleanIsin(opts.company);
  const minCommon = intAtLeast(opts.minCommon, 3, 1, "minCommon");
  const minJaccard = pctValue(opts.minJaccard, 0.1, "minJaccard");
  const thresholds = { min_common: minCommon, min_jaccard: minJaccard };
  const seed = (await companyRefs(date, [company], filters)).get(company) ?? null;
  if (!seed) {
    return { date, seed: null, seedPresent: false, thresholds, nodes: [], edges: [], truncated: false };
  }
  const nodes = new Map<string, NetworkCompanyRef>([[seed.isin, seed]]);
  const edges: NetworkClusterEdge[] = [];
  const edgeKeys = new Set<string>();
  const expanded = new Set<string>();
  const queue: string[] = [seed.isin];
  let truncated = false;
  while (queue.length && nodes.size < NETWORK_CLUSTER_MAX_NODES && edges.length < NETWORK_CLUSTER_MAX_EDGES) {
    const cur = queue.shift()!;
    if (expanded.has(cur)) continue;
    expanded.add(cur);
    const neighbors = await companyNeighborRows(
      date,
      filters,
      cur,
      minCommon,
      minJaccard,
      NETWORK_CLUSTER_MAX_EDGES + 1
    );
    if (neighbors.length > NETWORK_CLUSTER_MAX_EDGES) truncated = true;
    for (const n of neighbors) {
      if (edges.length >= NETWORK_CLUSTER_MAX_EDGES) {
        truncated = true;
        break;
      }
      if (!nodes.has(n.isin)) {
        if (nodes.size >= NETWORK_CLUSTER_MAX_NODES) {
          truncated = true;
          continue;
        }
        nodes.set(n.isin, { isin: n.isin, company_name: n.company_name, holders: n.holders });
        queue.push(n.isin);
      }
      const source = cur < n.isin ? cur : n.isin;
      const target = cur < n.isin ? n.isin : cur;
      const key = `${source}|${target}`;
      if (edgeKeys.has(key)) continue;
      edgeKeys.add(key);
      edges.push({
        source,
        target,
        common: n.common,
        union: n.union_holders,
        jaccard: n.jaccard,
        overlap_share: n.overlap_share,
      });
    }
  }
  if (queue.length) truncated = true;
  return {
    date,
    seed,
    seedPresent: true,
    thresholds,
    nodes: Array.from(nodes.values()),
    edges,
    truncated,
  };
}

export async function networkShareholderClusters(opts: {
  date?: string;
  investor: string;
  minShared?: number;
  minJaccard?: number;
  confidence?: string[];
  keyType?: string[];
}): Promise<NetworkShareholderClusterResult> {
  const date = await resolveNetworkDate(opts.date);
  const filters = normalizeFilters(opts);
  const investorKey = cleanInvestorKey(opts.investor);
  const minShared = intAtLeast(opts.minShared, 2, 1, "minShared");
  const minJaccard = pctValue(opts.minJaccard, 0.5, "minJaccard");
  const thresholds = { min_shared: minShared, min_jaccard: minJaccard };
  const seed = await investorRef(date, investorKey, filters);
  if (!seed) {
    return { date, seed: null, seedPresent: false, thresholds, nodes: [], edges: [], truncated: false };
  }
  const nodes = new Map<string, NetworkInvestorRef>([[seed.investor_key, seed]]);
  const edges: NetworkClusterEdge[] = [];
  const edgeKeys = new Set<string>();
  const expanded = new Set<string>();
  const queue: string[] = [seed.investor_key];
  let truncated = false;
  while (queue.length && nodes.size < NETWORK_CLUSTER_MAX_NODES && edges.length < NETWORK_CLUSTER_MAX_EDGES) {
    const cur = queue.shift()!;
    if (expanded.has(cur)) continue;
    expanded.add(cur);
    const neighbors = await investorNeighborRows(
      date,
      filters,
      cur,
      minShared,
      minJaccard,
      NETWORK_CLUSTER_MAX_EDGES + 1
    );
    if (neighbors.length > NETWORK_CLUSTER_MAX_EDGES) truncated = true;
    for (const n of neighbors) {
      if (edges.length >= NETWORK_CLUSTER_MAX_EDGES) {
        truncated = true;
        break;
      }
      if (!nodes.has(n.investor_key)) {
        if (nodes.size >= NETWORK_CLUSTER_MAX_NODES) {
          truncated = true;
          continue;
        }
        nodes.set(n.investor_key, {
          investor_key: n.investor_key,
          holder: n.holder,
          companies_held: n.companies_held,
          identity_confidence: n.identity_confidence,
          key_type: n.key_type,
        });
        queue.push(n.investor_key);
      }
      const source = cur < n.investor_key ? cur : n.investor_key;
      const target = cur < n.investor_key ? n.investor_key : cur;
      const key = `${source}|${target}`;
      if (edgeKeys.has(key)) continue;
      edgeKeys.add(key);
      edges.push({
        source,
        target,
        common: n.common,
        union: n.union_holders,
        jaccard: n.jaccard,
        overlap_share: n.overlap_share,
      });
    }
  }
  if (queue.length) truncated = true;
  return {
    date,
    seed,
    seedPresent: true,
    thresholds,
    nodes: Array.from(nodes.values()),
    edges,
    truncated,
  };
}

export type NetworkGraphNode = {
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

export type NetworkGraphEdge = {
  source: string;
  target: string;
  qty_adj: number;
};

export type NetworkGraphCaps = {
  max_nodes: number;
  max_edges: number;
};

export type NetworkGraphResult = {
  date: string;
  seed: NetworkGraphNode | null;
  seedPresent: boolean;
  nodes: NetworkGraphNode[];
  edges: NetworkGraphEdge[];
  caps: NetworkGraphCaps;
  truncated: boolean;
};

export type NetworkGraphExpandResult = {
  nodes: NetworkGraphNode[];
  edges: NetworkGraphEdge[];
  truncated: boolean;
};

function companyNodeId(isin: string): string {
  return `company:${isin}`;
}

function investorNodeId(investorKey: string): string {
  return `investor:${investorKey}`;
}

function companyGraphNode(ref: NetworkCompanyRef, depth: number): NetworkGraphNode {
  return {
    id: companyNodeId(ref.isin),
    type: "company",
    key: ref.isin,
    label: ref.company_name ?? ref.isin,
    depth,
    isin: ref.isin,
    company_name: ref.company_name,
    holders: ref.holders,
  };
}

function investorGraphNode(ref: NetworkInvestorRef, depth: number): NetworkGraphNode {
  return {
    id: investorNodeId(ref.investor_key),
    type: "investor",
    key: ref.investor_key,
    label: ref.holder ?? ref.investor_key,
    depth,
    investor_key: ref.investor_key,
    holder: ref.holder,
    companies_held: ref.companies_held,
    identity_confidence: ref.identity_confidence,
    key_type: ref.key_type,
  };
}

async function graphExpandNode(
  date: string,
  filters: CleanFilters,
  nodeType: "company" | "investor",
  nodeKey: string,
  depth: number,
  remainingNodes: number,
  remainingEdges: number
): Promise<NetworkGraphExpandResult> {
  if (remainingNodes <= 0 || remainingEdges <= 0) {
    return { nodes: [], edges: [], truncated: true };
  }
  const limit = Math.min(NETWORK_GRAPH_EXPAND_LIMIT, remainingNodes, remainingEdges);
  if (limit <= 0) return { nodes: [], edges: [], truncated: true };
  if (nodeType === "company") {
    const isin = cleanIsin(nodeKey);
    const rows = await query<{
      investor_key: string;
      holder: string | null;
      identity_confidence: string | null;
      key_type: string | null;
      qty_adj: number;
      companies_held: number;
    }>(
      `${baseCte(date, filters)},
       breadth AS (
         SELECT investor_key, COUNT(DISTINCT isin)::BIGINT AS companies_held
         FROM base
         GROUP BY investor_key
       ),
       holdings AS (
         SELECT investor_key,
                MAX(holder) AS holder,
                MAX(identity_confidence) AS identity_confidence,
                MAX(key_type) AS key_type,
                SUM(qty_adj) AS qty_adj
         FROM base
         WHERE isin = '${esc(isin)}'
         GROUP BY investor_key
       )
       SELECT h.investor_key, h.holder, h.identity_confidence, h.key_type,
              h.qty_adj, br.companies_held
       FROM holdings h
       JOIN breadth br USING (investor_key)
       ORDER BY CASE WHEN br.companies_held >= 2 THEN 0 ELSE 1 END,
                h.qty_adj DESC, h.holder ASC, h.investor_key ASC
       LIMIT ${limit + 1}`,
      600_000
    );
    const truncated = rows.length > limit;
    const slice = rows.slice(0, limit);
    const nodes: NetworkGraphNode[] = slice.map((r) =>
      investorGraphNode(
        {
          investor_key: r.investor_key,
          holder: r.holder,
          identity_confidence: r.identity_confidence,
          key_type: r.key_type,
          companies_held: Number(r.companies_held),
        },
        depth + 1
      )
    );
    const edges: NetworkGraphEdge[] = slice.map((r) => ({
      source: investorNodeId(r.investor_key),
      target: companyNodeId(isin),
      qty_adj: Number(r.qty_adj),
    }));
    return { nodes, edges, truncated };
  }
  const investorKey = cleanInvestorKey(nodeKey);
  const rows = await query<{
    isin: string;
    company_name: string | null;
    qty_adj: number;
    holders: number;
  }>(
    `${baseCte(date, filters)},
     company_counts AS (
       SELECT isin, COUNT(*)::BIGINT AS holders
       FROM base
       GROUP BY isin
     ),
     holdings AS (
       SELECT isin, MAX(company_name) AS company_name, SUM(qty_adj) AS qty_adj
       FROM base
       WHERE investor_key = '${esc(investorKey)}'
       GROUP BY isin
     )
     SELECT h.isin, h.company_name, h.qty_adj, cc.holders
     FROM holdings h
     JOIN company_counts cc USING (isin)
     ORDER BY h.qty_adj DESC, h.company_name ASC, h.isin ASC
     LIMIT ${limit + 1}`,
    600_000
  );
  const truncated = rows.length > limit;
  const slice = rows.slice(0, limit);
  const nodes: NetworkGraphNode[] = slice.map((r) =>
    companyGraphNode(
      { isin: r.isin, company_name: r.company_name, holders: Number(r.holders) },
      depth + 1
    )
  );
  const edges: NetworkGraphEdge[] = slice.map((r) => ({
    source: investorNodeId(investorKey),
    target: companyNodeId(r.isin),
    qty_adj: Number(r.qty_adj),
  }));
  return { nodes, edges, truncated };
}

export async function networkGraph(opts: {
  date?: string;
  seedType: "company" | "investor";
  seed: string;
  confidence?: string[];
  keyType?: string[];
}): Promise<NetworkGraphResult> {
  const date = await resolveNetworkDate(opts.date);
  const filters = normalizeFilters(opts);
  if (opts.seedType !== "company" && opts.seedType !== "investor") {
    throw new NetworkQueryError("seed_type must be company or investor");
  }
  const caps: NetworkGraphCaps = {
    max_nodes: NETWORK_GRAPH_MAX_NODES,
    max_edges: NETWORK_GRAPH_MAX_EDGES,
  };
  let seedNode: NetworkGraphNode | null = null;
  if (opts.seedType === "company") {
    const isin = cleanIsin(opts.seed);
    const ref = (await companyRefs(date, [isin], filters)).get(isin) ?? null;
    if (ref) seedNode = companyGraphNode(ref, 0);
  } else {
    const investorKey = cleanInvestorKey(opts.seed);
    const ref = await investorRef(date, investorKey, filters);
    if (ref) seedNode = investorGraphNode(ref, 0);
  }
  if (!seedNode) {
    return { date, seed: null, seedPresent: false, nodes: [], edges: [], caps, truncated: false };
  }
  const expansion = await graphExpandNode(
    date,
    filters,
    opts.seedType,
    seedNode.key,
    0,
    caps.max_nodes - 1,
    caps.max_edges
  );
  return {
    date,
    seed: seedNode,
    seedPresent: true,
    nodes: [seedNode, ...expansion.nodes],
    edges: expansion.edges,
    caps,
    truncated: expansion.truncated,
  };
}

export async function networkGraphExpand(opts: {
  date?: string;
  nodeType: "company" | "investor";
  nodeId: string;
  nodeDepth?: number;
  remainingNodes?: number;
  remainingEdges?: number;
  confidence?: string[];
  keyType?: string[];
}): Promise<NetworkGraphExpandResult> {
  const date = await resolveNetworkDate(opts.date);
  const filters = normalizeFilters(opts);
  if (opts.nodeType !== "company" && opts.nodeType !== "investor") {
    throw new NetworkQueryError("node_type must be company or investor");
  }
  const depth = intAtLeast(opts.nodeDepth, 0, 0, "nodeDepth");
  if (depth >= NETWORK_GRAPH_MAX_DEPTH) {
    throw new NetworkQueryError(
      `nodeDepth must be between 0 and ${NETWORK_GRAPH_MAX_DEPTH - 1}`
    );
  }
  const remainingNodes = Math.min(
    NETWORK_GRAPH_MAX_NODES,
    intAtLeast(opts.remainingNodes, NETWORK_GRAPH_MAX_NODES, 0, "remainingNodes")
  );
  const remainingEdges = Math.min(
    NETWORK_GRAPH_MAX_EDGES,
    intAtLeast(opts.remainingEdges, NETWORK_GRAPH_MAX_EDGES, 0, "remainingEdges")
  );
  const key = opts.nodeType === "company" ? cleanIsin(opts.nodeId) : cleanInvestorKey(opts.nodeId);
  return graphExpandNode(date, filters, opts.nodeType, key, depth, remainingNodes, remainingEdges);
}


