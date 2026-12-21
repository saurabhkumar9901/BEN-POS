import fs from "node:fs";
import path from "node:path";

// File-less reads: each pooled instance is `:memory:` plus views over the
// immutable Parquet store and precomputed CSVs. The frontend never opens
// benpos.duckdb, so `build-db` (writer) can't collide with browsing.
// View definitions mirror src/benpos/db.py — keep both in sync.

export function processedRoot(): string {
  const override = process.env.BENPOS_PROCESSED_DIR;
  const root = override
    ? path.resolve(override)
    : path.resolve(process.cwd(), "..", "processed");
  return root.split(path.sep).join("/");
}

export function hasHoldingsScreener(): boolean {
  return has("holdings_screener.parquet");
}

function has(rel: string): boolean {
  try {
    return fs.existsSync(path.join(processedRoot(), rel));
  } catch {
    return false;
  }
}

function csvHeader(rel: string): string[] {
  try {
    const first = fs
      .readFileSync(path.join(processedRoot(), rel), "utf8")
      .split(/\r?\n/, 1)[0];
    return first
      .split(",")
      .map((s) => s.trim().replace(/^"|"$/g, "").toLowerCase());
  } catch {
    return [];
  }
}

// Canonical identity map: one row per investor_key. PAN keys are already
// canonical (high); PAN-less account/name keys link to a PAN identity only
// when normalized name + PIN match a single candidate (medium).
const IDENTITY_MAP_SQL =
  "CREATE OR REPLACE VIEW investor_identity_map AS " +
  "WITH base AS (" +
  "  SELECT investor_key, key_type, identity_confidence, holder1, pin FROM holdings" +
  "), nop_pairs AS (" +
  "  SELECT DISTINCT investor_key, " +
  "    TRIM(REGEXP_REPLACE(REGEXP_REPLACE(UPPER(COALESCE(holder1, '')), '[^A-Z0-9 ]', ' ', 'g'), ' +', ' ', 'g')) AS nm, " +
  "    TRIM(COALESCE(pin, '')) AS pin " +
  "  FROM base WHERE COALESCE(key_type, '') <> 'pan' " +
  "    AND COALESCE(holder1, '') <> '' AND pin IS NOT NULL AND TRIM(pin) <> ''" +
  "), pan_pairs AS (" +
  "  SELECT DISTINCT investor_key, " +
  "    TRIM(REGEXP_REPLACE(REGEXP_REPLACE(UPPER(COALESCE(holder1, '')), '[^A-Z0-9 ]', ' ', 'g'), ' +', ' ', 'g')) AS nm, " +
  "    TRIM(COALESCE(pin, '')) AS pin " +
  "  FROM base WHERE key_type = 'pan' " +
  "    AND COALESCE(holder1, '') <> '' AND pin IS NOT NULL AND TRIM(pin) <> ''" +
  "), matches AS (" +
  "  SELECT n.investor_key AS source_key, MIN(p.investor_key) AS canonical_key, " +
  "         COUNT(DISTINCT p.investor_key) AS n_cand " +
  "  FROM nop_pairs n JOIN pan_pairs p ON p.nm = n.nm AND p.pin = n.pin " +
  "  WHERE n.nm <> '' GROUP BY n.investor_key" +
  "), self_map AS (" +
  "  SELECT investor_key AS source_key, investor_key AS canonical_key, " +
  "    CASE WHEN MAX(key_type) = 'pan' THEN 'pan' " +
  "         WHEN MAX(key_type) = 'acct' THEN 'account' ELSE 'name' END AS match_method, " +
  "    CASE MAX(identity_confidence) WHEN 'high' THEN 'high' " +
  "         WHEN 'medium' THEN 'medium' ELSE 'low' END AS match_confidence " +
  "  FROM base GROUP BY investor_key" +
  ") " +
  "SELECT s.source_key, " +
  "  COALESCE(m.canonical_key, s.source_key) AS canonical_key, " +
  "  CASE WHEN m.canonical_key IS NOT NULL THEN 'name_pin' ELSE s.match_method END AS match_method, " +
  "  CASE WHEN m.canonical_key IS NOT NULL THEN 'medium' ELSE s.match_confidence END AS match_confidence " +
  "FROM self_map s LEFT JOIN (" +
  "  SELECT source_key, canonical_key FROM matches WHERE n_cand = 1 AND source_key <> canonical_key" +
  ") m ON m.source_key = s.source_key";

function hasSnapshotFiles(): boolean {
  const base = path.join(processedRoot(), "holdings_snapshot");
  try {
    for (const d of fs.readdirSync(base, { withFileTypes: true })) {
      if (
        d.isDirectory() &&
        d.name.startsWith("benpos_date=") &&
        fs.existsSync(path.join(base, d.name, "data.parquet"))
      ) {
        return true;
      }
    }
  } catch {
    /* not built yet */
  }
  return false;
}

function hasMovementFiles(fname: string): boolean {
  const base = path.join(processedRoot(), "holdings_movements");
  try {
    for (const fd of fs.readdirSync(base, { withFileTypes: true })) {
      if (!fd.isDirectory() || !fd.name.startsWith("from_date=")) continue;
      const fdir = path.join(base, fd.name);
      for (const td of fs.readdirSync(fdir, { withFileTypes: true })) {
        if (
          td.isDirectory() &&
          td.name.startsWith("to_date=") &&
          fs.existsSync(path.join(fdir, td.name, fname))
        ) {
          return true;
        }
      }
    }
  } catch {
    /* not built yet */
  }
  return false;
}

const SNAPSHOT_COLUMNS: [string, string][] = [
  ["benpos_date", "DATE"],
  ["investor_key", "VARCHAR"],
  ["isin", "VARCHAR"],
  ["company_name", "VARCHAR"],
  ["holder", "VARCHAR"],
  ["identity_confidence", "VARCHAR"],
  ["key_type", "VARCHAR"],
  ["qty_raw", "BIGINT"],
  ["qty_adj", "DOUBLE"],
  ["is_active", "BOOLEAN"],
  ["run_start_date", "DATE"],
  ["duration_days", "BIGINT"],
  ["duration_snapshots", "BIGINT"],
  ["reentry_count", "BIGINT"],
  ["last_exit_date", "DATE"],
  ["accum_streak", "BIGINT"],
  ["reduce_streak", "BIGINT"],
  ["status_default", "VARCHAR"],
  ["delta_qty_adj", "DOUBLE"],
  ["delta_pct", "DOUBLE"],
];

const OWNERSHIP_COLUMNS: [string, string][] = [
  ["benpos_date", "DATE"],
  ["isin", "VARCHAR"],
  ["company_name", "VARCHAR"],
  ["active_holder_count", "BIGINT"],
  ["total_qty_adj", "DOUBLE"],
  ["top10_qty", "DOUBLE"],
  ["top10_pct", "DOUBLE"],
  ["top25_qty", "DOUBLE"],
  ["top25_pct", "DOUBLE"],
  ["top50_qty", "DOUBLE"],
  ["top50_pct", "DOUBLE"],
  ["top100_qty", "DOUBLE"],
  ["top100_pct", "DOUBLE"],
  ["hhi", "DOUBLE"],
  ["gini", "DOUBLE"],
  ["p10_qty", "DOUBLE"],
  ["p25_qty", "DOUBLE"],
  ["p50_qty", "DOUBLE"],
  ["p75_qty", "DOUBLE"],
  ["p90_qty", "DOUBLE"],
  ["p95_qty", "DOUBLE"],
  ["p99_qty", "DOUBLE"],
  ["lt4_holders", "BIGINT"],
  ["lt4_qty", "DOUBLE"],
  ["lt12_holders", "BIGINT"],
  ["lt12_qty", "DOUBLE"],
  ["lt26_holders", "BIGINT"],
  ["lt26_qty", "DOUBLE"],
  ["lt52_holders", "BIGINT"],
  ["lt52_qty", "DOUBLE"],
  ["prior_entries", "BIGINT"],
  ["prior_exits", "BIGINT"],
];

const SIGNAL_COMPANY_COLUMNS: [string, string][] = [
  ["benpos_date", "DATE"],
  ["isin", "VARCHAR"],
  ["company_name", "VARCHAR"],
  ["signal_type", "VARCHAR"],
  ["severity", "VARCHAR"],
  ["score", "DOUBLE"],
  ["window_weeks", "INTEGER"],
  ["metric_name", "VARCHAR"],
  ["metric_value", "DOUBLE"],
  ["baseline_median", "DOUBLE"],
  ["baseline_scale", "DOUBLE"],
  ["baseline_sample_size", "INTEGER"],
  ["threshold", "DOUBLE"],
  ["baseline_date", "DATE"],
  ["related_isin", "VARCHAR"],
  ["related_company_name", "VARCHAR"],
  ["details", "VARCHAR"],
  ["explanation", "VARCHAR"],
];

const SIGNAL_INVESTOR_COLUMNS: [string, string][] = [
  ["benpos_date", "DATE"],
  ["investor_key", "VARCHAR"],
  ["holder", "VARCHAR"],
  ["signal_type", "VARCHAR"],
  ["severity", "VARCHAR"],
  ["score", "DOUBLE"],
  ["window_weeks", "INTEGER"],
  ["metric_name", "VARCHAR"],
  ["metric_value", "DOUBLE"],
  ["baseline_median", "DOUBLE"],
  ["baseline_scale", "DOUBLE"],
  ["baseline_sample_size", "INTEGER"],
  ["threshold", "DOUBLE"],
  ["isin", "VARCHAR"],
  ["company_name", "VARCHAR"],
  ["streak_length", "INTEGER"],
  ["run_start_date", "DATE"],
  ["current_qty", "DOUBLE"],
  ["delta_qty_adj", "DOUBLE"],
  ["details", "VARCHAR"],
  ["explanation", "VARCHAR"],
];

const SIGNAL_MEMBER_COLUMNS: [string, string][] = [
  ["benpos_date", "DATE"],
  ["isin", "VARCHAR"],
  ["company_name", "VARCHAR"],
  ["signal_type", "VARCHAR"],
  ["window_weeks", "INTEGER"],
  ["baseline_date", "DATE"],
  ["investor_key", "VARCHAR"],
  ["holder", "VARCHAR"],
  ["seed_isin", "VARCHAR"],
  ["seed_company_name", "VARCHAR"],
  ["seed_baseline_holders", "INTEGER"],
];

const MOVEMENT_COLUMNS: [string, string][] = [
  ["from_date", "DATE"],
  ["to_date", "DATE"],
  ["investor_key", "VARCHAR"],
  ["isin", "VARCHAR"],
  ["company_name", "VARCHAR"],
  ["holder", "VARCHAR"],
  ["identity_confidence", "VARCHAR"],
  ["key_type", "VARCHAR"],
  ["prev_qty_raw", "BIGINT"],
  ["cur_qty_raw", "BIGINT"],
  ["prev_qty_adj", "DOUBLE"],
  ["cur_qty_adj", "DOUBLE"],
  ["delta_qty_adj", "DOUBLE"],
  ["delta_pct", "DOUBLE"],
  ["status", "VARCHAR"],
  ["duration_days", "BIGINT"],
  ["duration_snapshots", "BIGINT"],
  ["reentry_count", "BIGINT"],
  ["last_entry_date", "DATE"],
  ["last_exit_date", "DATE"],
  ["accum_streak", "BIGINT"],
  ["reduce_streak", "BIGINT"],
];

const COMPANY_MOVEMENT_COLUMNS: [string, string][] = [
  ["from_date", "DATE"],
  ["to_date", "DATE"],
  ["isin", "VARCHAR"],
  ["company_name", "VARCHAR"],
  ["holders_from", "BIGINT"],
  ["holders_to", "BIGINT"],
  ["entries", "BIGINT"],
  ["exits", "BIGINT"],
  ["accumulators", "BIGINT"],
  ["reducers", "BIGINT"],
  ["unchanged", "BIGINT"],
  ["net_holders", "BIGINT"],
  ["qty_from_adj", "DOUBLE"],
  ["qty_to_adj", "DOUBLE"],
  ["qty_delta_adj", "DOUBLE"],
  ["qty_delta_pct", "DOUBLE"],
];

const ROTATION_COLUMNS: [string, string][] = [
  ["from_date", "DATE"],
  ["to_date", "DATE"],
  ["investor_key", "VARCHAR"],
  ["holder", "VARCHAR"],
  ["exits", "BIGINT"],
  ["reductions", "BIGINT"],
  ["entries", "BIGINT"],
  ["increases", "BIGINT"],
  ["activity_count", "BIGINT"],
  ["companies", "VARCHAR"],
];

function emptyView(name: string, cols: [string, string][]): string {
  const body = cols
    .map(([col, typ]) => `CAST(NULL AS ${typ}) AS ${col}`)
    .join(", ");
  return `CREATE OR REPLACE VIEW ${name} AS SELECT ${body} WHERE FALSE`;
}

type Probe = { uni: boolean; safe: boolean; fullNsdl: boolean; fullCdsl: boolean };
let probeCache: Probe | null = null;
let stmtsCache: string[] | null = null;

/** Bust the memoized filesystem probe (called on successful build-db). */
export function bustViewCache(): void {
  probeCache = null;
  stmtsCache = null;
}

// Single directory walk for all parquet kinds. Previously globExists() walked
// the whole processed tree up to 6x per pooled connection creation
// (up to 24 walks on a cold 4-slot boot). Now: 1 walk, memoized.
function probe(): Probe {
  if (probeCache) return probeCache;
  const out: Probe = { uni: false, safe: false, fullNsdl: false, fullCdsl: false };
  const root = processedRoot();
  try {
    for (const dateDir of fs.readdirSync(root, { withFileTypes: true })) {
      if (!dateDir.isDirectory() || !dateDir.name.startsWith("benpos_date=")) continue;
      const d = path.join(root, dateDir.name);
      for (const isinDir of fs.readdirSync(d, { withFileTypes: true })) {
        if (!isinDir.isDirectory() || !isinDir.name.startsWith("isin=")) continue;
        const files = fs.readdirSync(path.join(d, isinDir.name));
        for (const f of files) {
          if (f === "depository=nsdl_full.parquet") out.fullNsdl = true;
          else if (f === "depository=cdsl_full.parquet") out.fullCdsl = true;
          else if (f.endsWith("_unified_safe.parquet")) out.safe = true;
          else if (f.endsWith("_unified.parquet")) out.uni = true;
        }
        if (out.uni && out.safe && out.fullNsdl && out.fullCdsl) break;
      }
      if (out.uni && out.safe && out.fullNsdl && out.fullCdsl) break;
    }
  } catch {
    /* no processed tree yet */
  }
  probeCache = out;
  return out;
}

/** Ordered DDL statements to run on every fresh in-memory instance. */
export function viewStatements(): string[] {
  if (stmtsCache) return stmtsCache;
  const root = processedRoot();
  const uni = `${root}/benpos_date=*/isin=*/depository=*_unified.parquet`;
  const safe = `${root}/benpos_date=*/isin=*/depository=*_unified_safe.parquet`;
  const fullNsdl = `${root}/benpos_date=*/isin=*/depository=nsdl_full.parquet`;
  const fullCdsl = `${root}/benpos_date=*/isin=*/depository=cdsl_full.parquet`;
  const p = probe();
  const stmts: string[] = [
    `CREATE OR REPLACE VIEW holdings AS SELECT * FROM read_parquet('${uni}', hive_partitioning = false)`,
    IDENTITY_MAP_SQL,
  ];
  if (p.safe) {
    stmts.push(
      `CREATE OR REPLACE VIEW holdings_safe AS SELECT * FROM read_parquet('${safe}', hive_partitioning = false)`,
      "CREATE OR REPLACE VIEW holdings_display AS " +
        "SELECT s.isin, s.company_name, s.depository, s.benpos_date, " +
        "RTRIM(h.holder1, '. ') AS holder1, RTRIM(h.holder2, '. ') AS holder2, " +
        "RTRIM(h.holder3, '. ') AS holder3, h.name_norm, " +
        "s.investor_key, s.key_type, s.identity_confidence, s.pin, s.ifsc, " +
        "s.total_qty, s.free_qty, s.holding_type, s.state_code, " +
        "s.validation_flags, s.source_file, s.source_row " +
        "FROM holdings_safe s JOIN holdings h USING (source_file, source_row)"
    );
  }
  if (p.fullNsdl) {
    stmts.push(
      `CREATE OR REPLACE VIEW holdings_full_nsdl AS SELECT * FROM read_parquet('${fullNsdl}', hive_partitioning = false)`
    );
  }
  if (p.fullCdsl) {
    stmts.push(
      `CREATE OR REPLACE VIEW holdings_full_cdsl AS SELECT * FROM read_parquet('${fullCdsl}', hive_partitioning = false)`
    );
  }
  if (p.safe && p.fullNsdl && p.fullCdsl) {
    stmts.push(
      "CREATE OR REPLACE VIEW position_detail AS " +
        "SELECT d.*, " +
        "CASE WHEN d.depository = 'nsdl' THEN RTRIM(fn.holder2, '. ') ELSE RTRIM(fc.holder2, '. ') END AS jh_name, " +
        "CASE WHEN d.depository = 'nsdl' THEN NULL ELSE CAST(fc.dob AS VARCHAR) END AS dob, " +
        "CASE WHEN d.depository = 'nsdl' THEN NULL ELSE fc.status END AS acc_status, " +
        "CASE WHEN d.depository = 'nsdl' THEN NULL ELSE fc.category END AS acc_category, " +
        "CASE WHEN d.depository = 'nsdl' THEN NULL ELSE fc.holder_type END AS acc_type, " +
        "CASE WHEN d.depository = 'nsdl' THEN NULL ELSE fc.holder_subtype END AS acc_subtype, " +
        "CASE WHEN d.depository = 'nsdl' THEN NULL ELSE fc.occup_code END AS occup_code, " +
        "COALESCE(fn.bank_name, fc.bank_name) AS bank_name, " +
        "COALESCE(fn.bank_branch, fc.bank_branch) AS bank_branch, " +
        "COALESCE(fn.micr, fc.micr) AS micr, " +
        "CASE WHEN d.depository = 'nsdl' THEN fn.dp_id || fn.client_id ELSE fc.boid END AS account_no, " +
        "CASE WHEN d.depository = 'nsdl' THEN " +
        "CONCAT_WS(' ', NULLIF(fn.addr1, ''), NULLIF(fn.addr2, ''), NULLIF(fn.addr3, ''), NULLIF(fn.addr_city, '')) " +
        "ELSE CONCAT_WS(' ', NULLIF(fc.perm_addr1, ''), NULLIF(fc.perm_addr2, ''), NULLIF(fc.perm_addr3, ''), NULLIF(fc.perm_addr4, ''), NULLIF(fc.perm_state, ''), NULLIF(fc.perm_country, '')) END AS address_full, " +
        "CASE WHEN d.depository = 'nsdl' THEN (fn.pan1 IS NOT NULL) ELSE (fc.pan1 IS NOT NULL) END AS pan_reported, " +
        "CASE WHEN d.depository = 'nsdl' THEN (fn.email1 IS NOT NULL) ELSE (fc.email IS NOT NULL) END AS has_email, " +
        "CASE WHEN d.depository = 'nsdl' THEN (fn.phone IS NOT NULL AND fn.phone <> '') ELSE (fc.mobile IS NOT NULL AND fc.mobile <> '') END AS has_phone, " +
        "CASE WHEN d.depository = 'nsdl' THEN NULL ELSE CAST(fc.pledge_qty AS BIGINT) END AS pledged_qty, " +
        "CASE WHEN d.depository = 'nsdl' THEN " +
        "(ABS(CAST(fn.qty_b01 AS BIGINT)) + ABS(CAST(fn.qty_b02 AS BIGINT)) + ABS(CAST(fn.qty_b03 AS BIGINT)) + ABS(CAST(fn.qty_b04 AS BIGINT)) + ABS(CAST(fn.qty_b05 AS BIGINT)) + ABS(CAST(fn.qty_b06 AS BIGINT)) + ABS(CAST(fn.qty_b07 AS BIGINT)) + ABS(CAST(fn.qty_b08 AS BIGINT)) + ABS(CAST(fn.qty_b09 AS BIGINT)) + ABS(CAST(fn.qty_b10 AS BIGINT)) + ABS(CAST(fn.qty_b11 AS BIGINT))) " +
        "ELSE NULL END AS nsdl_bucket_sum " +
        "FROM holdings_display d " +
        "LEFT JOIN holdings_full_nsdl fn ON d.depository = 'nsdl' AND d.source_file = fn.source_file AND d.source_row = fn.source_row " +
        "LEFT JOIN holdings_full_cdsl fc ON d.depository = 'cdsl' AND d.source_file = fc.source_file AND d.source_row = fc.source_row"
    );
  }
  if (has("company_stats.csv")) {
    stmts.push(
      `CREATE OR REPLACE VIEW company_stats AS SELECT * FROM read_csv('${root}/company_stats.csv', header = true)`
    );
  }
  if (has("company_behaviour.csv")) {
    stmts.push(
      `CREATE OR REPLACE VIEW company_behaviour AS SELECT * FROM read_csv('${root}/company_behaviour.csv', header = true, ` +
        `columns = {'benpos_date': 'DATE', 'isin': 'VARCHAR', 'behaviour': 'VARCHAR'})`
    );
  } else {
    stmts.push(
      `CREATE OR REPLACE VIEW company_behaviour AS SELECT ` +
        `CAST(NULL AS DATE) AS benpos_date, CAST(NULL AS VARCHAR) AS isin, ` +
        `CAST(NULL AS VARCHAR) AS behaviour WHERE FALSE`
    );
  }
  if (has("company_ownership.parquet")) {
    stmts.push(
      `CREATE OR REPLACE VIEW company_ownership AS SELECT * FROM read_parquet('${root}/company_ownership.parquet')`
    );
  } else {
    stmts.push(emptyView("company_ownership", OWNERSHIP_COLUMNS));
  }
  for (const [name, cols] of [
    ["company_signals", SIGNAL_COMPANY_COLUMNS],
    ["investor_signals", SIGNAL_INVESTOR_COLUMNS],
    ["signal_members", SIGNAL_MEMBER_COLUMNS],
  ] as const) {
    if (has(`${name}.parquet`)) {
      stmts.push(
        `CREATE OR REPLACE VIEW ${name} AS SELECT * FROM read_parquet('${root}/${name}.parquet')`
      );
    } else {
      stmts.push(emptyView(name, cols));
    }
  }
  if (has("holdings_screener.parquet")) {
    stmts.push(
      `CREATE OR REPLACE VIEW holdings_screener AS SELECT * FROM read_parquet('${root}/holdings_screener.parquet')`
    );
  }
  if (hasSnapshotFiles()) {
    stmts.push(
      `CREATE OR REPLACE VIEW holdings_snapshot AS SELECT * FROM read_parquet('${root}/holdings_snapshot/benpos_date=*/data.parquet', hive_partitioning = false)`
    );
  } else {
    stmts.push(emptyView("holdings_snapshot", SNAPSHOT_COLUMNS));
  }
  if (hasMovementFiles("movements.parquet")) {
    stmts.push(
      `CREATE OR REPLACE VIEW holdings_movements AS SELECT * FROM read_parquet('${root}/holdings_movements/from_date=*/to_date=*/movements.parquet', hive_partitioning = false)`
    );
  } else {
    stmts.push(emptyView("holdings_movements", MOVEMENT_COLUMNS));
  }
  if (hasMovementFiles("company_summary.parquet")) {
    stmts.push(
      `CREATE OR REPLACE VIEW holdings_company_movements AS SELECT * FROM read_parquet('${root}/holdings_movements/from_date=*/to_date=*/company_summary.parquet', hive_partitioning = false)`
    );
  } else {
    stmts.push(emptyView("holdings_company_movements", COMPANY_MOVEMENT_COLUMNS));
  }
  if (hasMovementFiles("rotation.parquet")) {
    stmts.push(
      `CREATE OR REPLACE VIEW holdings_rotation AS SELECT * FROM read_parquet('${root}/holdings_movements/from_date=*/to_date=*/rotation.parquet', hive_partitioning = false)`
    );
  } else {
    stmts.push(emptyView("holdings_rotation", ROTATION_COLUMNS));
  }
  if (has("company_meta.csv")) {
    const metaCols = csvHeader("company_meta.csv");
    if (metaCols.includes("industry")) {
      stmts.push(
        `CREATE OR REPLACE VIEW company_meta AS SELECT * FROM read_csv('${root}/company_meta.csv', header = true, ` +
          `columns = {'isin': 'VARCHAR', 'sector': 'VARCHAR', 'industry': 'VARCHAR'})`
      );
    } else {
      stmts.push(
        `CREATE OR REPLACE VIEW company_meta AS SELECT isin, sector, CAST(NULL AS VARCHAR) AS industry ` +
          `FROM read_csv('${root}/company_meta.csv', header = true, ` +
          `columns = {'isin': 'VARCHAR', 'sector': 'VARCHAR'})`
      );
    }
  } else {
    stmts.push(
      `CREATE OR REPLACE VIEW company_meta AS SELECT ` +
        `CAST(NULL AS VARCHAR) AS isin, CAST(NULL AS VARCHAR) AS sector, ` +
        `CAST(NULL AS VARCHAR) AS industry WHERE FALSE`
    );
  }
  if (has("overview_stats.csv")) {
    stmts.push(
      `CREATE OR REPLACE VIEW overview_stats AS SELECT * FROM read_csv('${root}/overview_stats.csv', header = true)`
    );
  }
  if (has("_manifest.csv")) {
    stmts.push(
      `CREATE OR REPLACE VIEW manifest AS SELECT * FROM read_csv('${root}/_manifest.csv', header = true)`
    );
  }
  if (has("validation_report.csv")) {
    stmts.push(
      `CREATE OR REPLACE VIEW file_validation AS SELECT * FROM read_csv('${root}/validation_report.csv', header = true)`
    );
  }
  if (has("ca_events.csv")) {
    stmts.push(
      `CREATE OR REPLACE VIEW ca_events AS SELECT * FROM read_csv('${root}/ca_events.csv', header = true)`
    );
  }
  if (has("ca_snapshot_factors.csv")) {
    stmts.push(
      `CREATE OR REPLACE VIEW ca_snapshot_factors AS SELECT * FROM read_csv('${root}/ca_snapshot_factors.csv', header = true)`
    );
  }
  stmtsCache = stmts;
  return stmts;
}
