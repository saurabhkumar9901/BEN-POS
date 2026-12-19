"""Movement assets for the /movements module.

Two partitioned Parquet stores, both derived from the same per-date grain:

  holdings_snapshot/benpos_date=YYYY-MM-DD/data.parquet
      One row per investor_key + isin + snapshot date, with raw and
      corporate-action-adjusted quantity plus holding-history fields
      (run start, duration, re-entry count, streaks, default status).

  holdings_movements/from_date=.../to_date=.../
      movements.parquet         changed investor-company rows for the pair
      company_summary.parquet   per-company entry/exit/accumulation counts
      rotation.parquet          investor-level observed rotation

Pairs are per-company consecutive observed snapshots, so a company missing
from a weekly drop never produces false exits. Unchanged rows are not stored;
the "include unchanged" view joins holdings_snapshot directly.
"""
from __future__ import annotations

import hashlib
from pathlib import Path

MIN_PCT = 5.0
MIN_DELTA = 0.0

# Columns for the empty fallback views (used before the first pair exists).
SNAPSHOT_COLUMNS = [
    ("benpos_date", "DATE"),
    ("investor_key", "VARCHAR"),
    ("isin", "VARCHAR"),
    ("company_name", "VARCHAR"),
    ("holder", "VARCHAR"),
    ("identity_confidence", "VARCHAR"),
    ("key_type", "VARCHAR"),
    ("qty_raw", "BIGINT"),
    ("qty_adj", "DOUBLE"),
    ("is_active", "BOOLEAN"),
    ("run_start_date", "DATE"),
    ("duration_days", "BIGINT"),
    ("duration_snapshots", "BIGINT"),
    ("reentry_count", "BIGINT"),
    ("last_exit_date", "DATE"),
    ("accum_streak", "BIGINT"),
    ("reduce_streak", "BIGINT"),
    ("status_default", "VARCHAR"),
    ("delta_qty_adj", "DOUBLE"),
    ("delta_pct", "DOUBLE"),
]

MOVEMENT_COLUMNS = [
    ("from_date", "DATE"),
    ("to_date", "DATE"),
    ("investor_key", "VARCHAR"),
    ("isin", "VARCHAR"),
    ("company_name", "VARCHAR"),
    ("holder", "VARCHAR"),
    ("identity_confidence", "VARCHAR"),
    ("key_type", "VARCHAR"),
    ("prev_qty_raw", "BIGINT"),
    ("cur_qty_raw", "BIGINT"),
    ("prev_qty_adj", "DOUBLE"),
    ("cur_qty_adj", "DOUBLE"),
    ("delta_qty_adj", "DOUBLE"),
    ("delta_pct", "DOUBLE"),
    ("status", "VARCHAR"),
    ("duration_days", "BIGINT"),
    ("duration_snapshots", "BIGINT"),
    ("reentry_count", "BIGINT"),
    ("last_entry_date", "DATE"),
    ("last_exit_date", "DATE"),
    ("accum_streak", "BIGINT"),
    ("reduce_streak", "BIGINT"),
]

COMPANY_MOVEMENT_COLUMNS = [
    ("from_date", "DATE"),
    ("to_date", "DATE"),
    ("isin", "VARCHAR"),
    ("company_name", "VARCHAR"),
    ("holders_from", "BIGINT"),
    ("holders_to", "BIGINT"),
    ("entries", "BIGINT"),
    ("exits", "BIGINT"),
    ("accumulators", "BIGINT"),
    ("reducers", "BIGINT"),
    ("unchanged", "BIGINT"),
    ("net_holders", "BIGINT"),
    ("qty_from_adj", "DOUBLE"),
    ("qty_to_adj", "DOUBLE"),
    ("qty_delta_adj", "DOUBLE"),
    ("qty_delta_pct", "DOUBLE"),
]

ROTATION_COLUMNS = [
    ("from_date", "DATE"),
    ("to_date", "DATE"),
    ("investor_key", "VARCHAR"),
    ("holder", "VARCHAR"),
    ("exits", "BIGINT"),
    ("reductions", "BIGINT"),
    ("entries", "BIGINT"),
    ("increases", "BIGINT"),
    ("activity_count", "BIGINT"),
    ("companies", "VARCHAR"),
]


def _exists(con, name: str) -> bool:
    try:
        con.execute(f"SELECT 1 FROM {name} LIMIT 0")
        return True
    except Exception:
        return False


def snapshot_sql(source: str = "holdings_adj") -> str:
    """Per-date investor-company snapshot plus holding-history fields.

    Runs are sequenced against the *company's* observed snapshot dates, not
    just the investor's rows: an investor absent (or at zero qty) on a company
    observation date breaks the run, which is what makes re-entry and holding
    duration correct when rows are missing.
    """
    return f"""
WITH base AS (
    SELECT CAST(benpos_date AS DATE) AS benpos_date,
           investor_key,
           isin,
           MAX(company_name) AS company_name,
           MAX(holder1) AS holder,
           MAX(identity_confidence) AS identity_confidence,
           MAX(key_type) AS key_type,
           CAST(SUM(total_qty) AS BIGINT) AS qty_raw,
           CAST(SUM(adjusted_qty) AS DOUBLE) AS qty_adj
    FROM {source}
    GROUP BY 1, 2, 3
),
company_dates AS (
    SELECT DISTINCT isin, benpos_date FROM base
),
company_seq AS (
    SELECT isin,
           benpos_date,
           LAG(benpos_date) OVER (PARTITION BY isin ORDER BY benpos_date) AS prev_company_date
    FROM company_dates
),
active AS (
    SELECT b.*, cs.prev_company_date
    FROM base b
    JOIN company_seq cs USING (isin, benpos_date)
    WHERE b.qty_adj > 0
),
active_prev AS (
    SELECT a.*,
           p.qty_adj AS prev_qty_adj,
           p.qty_raw AS prev_qty_raw,
           COALESCE(p.qty_adj > 0, FALSE) AS prev_active
    FROM active a
    LEFT JOIN base p
      ON p.isin = a.isin
     AND p.investor_key = a.investor_key
     AND p.benpos_date = a.prev_company_date
),
runs AS (
    SELECT *,
           SUM(CASE WHEN NOT prev_active THEN 1 ELSE 0 END)
             OVER (PARTITION BY investor_key, isin ORDER BY benpos_date) AS run_id
    FROM active_prev
),
history AS (
    SELECT *,
           MIN(benpos_date) OVER (PARTITION BY investor_key, isin, run_id) AS run_start_date,
           ROW_NUMBER() OVER (PARTITION BY investor_key, isin, run_id ORDER BY benpos_date)
             AS duration_snapshots,
           CAST(GREATEST(run_id - 1, 0) AS BIGINT) AS reentry_count,
           CASE WHEN run_id > 1 THEN
             FIRST_VALUE(prev_company_date)
               OVER (PARTITION BY investor_key, isin, run_id ORDER BY benpos_date)
           END AS last_exit_date,
           CASE
             WHEN prev_active THEN
               CASE
                 WHEN prev_qty_adj > 0
                      AND qty_adj >= prev_qty_adj * (1 + {MIN_PCT} / 100.0)
                      AND (qty_adj - prev_qty_adj) >= {MIN_DELTA} THEN 'ACCUMULATION'
                 WHEN prev_qty_adj > 0
                      AND qty_adj <= prev_qty_adj * (1 - {MIN_PCT} / 100.0)
                      AND (prev_qty_adj - qty_adj) >= {MIN_DELTA} THEN 'REDUCTION'
                 ELSE 'UNCHANGED'
               END
             WHEN run_id > 1 THEN 'REENTERED'
             ELSE 'NEW'
           END AS status_default,
           CASE WHEN prev_active THEN qty_adj - prev_qty_adj END AS delta_qty_adj,
           CASE WHEN prev_active AND prev_qty_adj > 0
                THEN (qty_adj - prev_qty_adj) * 100.0 / prev_qty_adj END AS delta_pct
    FROM runs
),
lagged AS (
    SELECT *,
           LAG(status_default) OVER w AS prev_status
    FROM history
    WINDOW w AS (PARTITION BY investor_key, isin ORDER BY benpos_date)
),
streaks AS (
    SELECT *,
           SUM(CASE WHEN status_default IS DISTINCT FROM prev_status THEN 1 ELSE 0 END)
             OVER w AS status_grp
    FROM lagged
    WINDOW w AS (PARTITION BY investor_key, isin ORDER BY benpos_date)
),
active_out AS (
    SELECT benpos_date,
           investor_key,
           isin,
           company_name,
           holder,
           identity_confidence,
           key_type,
           qty_raw,
           qty_adj,
           TRUE AS is_active,
           run_start_date,
           DATE_DIFF('day', run_start_date, benpos_date) AS duration_days,
           duration_snapshots,
           reentry_count,
           last_exit_date,
           CASE WHEN status_default = 'ACCUMULATION' THEN
             CAST(SUM(CASE WHEN status_default = 'ACCUMULATION' THEN 1 ELSE 0 END)
               OVER (PARTITION BY investor_key, isin, status_grp ORDER BY benpos_date) AS BIGINT)
           ELSE CAST(0 AS BIGINT) END AS accum_streak,
           CASE WHEN status_default = 'REDUCTION' THEN
             CAST(SUM(CASE WHEN status_default = 'REDUCTION' THEN 1 ELSE 0 END)
               OVER (PARTITION BY investor_key, isin, status_grp ORDER BY benpos_date) AS BIGINT)
           ELSE CAST(0 AS BIGINT) END AS reduce_streak,
           status_default,
           delta_qty_adj,
           delta_pct
    FROM streaks
),
inactive_out AS (
    SELECT b.benpos_date,
           b.investor_key,
           b.isin,
           b.company_name,
           b.holder,
           b.identity_confidence,
           b.key_type,
           b.qty_raw,
           b.qty_adj,
           FALSE AS is_active,
           CAST(NULL AS DATE) AS run_start_date,
           CAST(NULL AS BIGINT) AS duration_days,
           CAST(NULL AS BIGINT) AS duration_snapshots,
           CAST(NULL AS BIGINT) AS reentry_count,
           CAST(NULL AS DATE) AS last_exit_date,
           CAST(0 AS BIGINT) AS accum_streak,
           CAST(0 AS BIGINT) AS reduce_streak,
           'UNCHANGED' AS status_default,
           CAST(NULL AS DOUBLE) AS delta_qty_adj,
           CAST(NULL AS DOUBLE) AS delta_pct
    FROM base b
    WHERE COALESCE(b.qty_adj, 0) <= 0
)
SELECT * FROM active_out
UNION ALL
SELECT * FROM inactive_out
"""


def classified_sql(snapshot_table: str = "holdings_snapshot_all") -> str:
    """All investor-company rows for every per-company consecutive pair."""
    return f"""
WITH dates AS (
    SELECT DISTINCT isin, benpos_date FROM {snapshot_table}
),
pairs AS (
    SELECT isin,
           LAG(benpos_date) OVER (PARTITION BY isin ORDER BY benpos_date) AS from_date,
           benpos_date AS to_date
    FROM dates
),
pair_dates AS (
    SELECT * FROM pairs WHERE from_date IS NOT NULL
),
keys AS (
    SELECT p.isin, p.from_date, p.to_date, v.investor_key
    FROM pair_dates p
    JOIN {snapshot_table} v
      ON v.isin = p.isin AND v.benpos_date = p.from_date
    UNION
    SELECT p.isin, p.from_date, p.to_date, c.investor_key
    FROM pair_dates p
    JOIN {snapshot_table} c
      ON c.isin = p.isin AND c.benpos_date = p.to_date
),
joined AS (
    SELECT k.isin, k.from_date, k.to_date, k.investor_key,
           v.qty_raw AS prev_qty_raw, v.qty_adj AS prev_qty_adj,
           v.is_active AS prev_active,
           v.duration_days AS prev_duration_days,
           v.duration_snapshots AS prev_duration_snapshots,
           v.reentry_count AS prev_reentry_count,
           v.run_start_date AS prev_run_start_date,
           v.accum_streak AS prev_accum_streak,
           v.reduce_streak AS prev_reduce_streak,
           c.qty_raw AS cur_qty_raw, c.qty_adj AS cur_qty_adj,
           c.is_active AS cur_active,
           c.duration_days AS cur_duration_days,
           c.duration_snapshots AS cur_duration_snapshots,
           c.reentry_count AS cur_reentry_count,
           c.run_start_date AS cur_run_start_date,
           c.last_exit_date AS cur_last_exit_date,
           c.accum_streak AS cur_accum_streak,
           c.reduce_streak AS cur_reduce_streak,
           COALESCE(c.holder, v.holder) AS holder,
           COALESCE(c.company_name, v.company_name) AS company_name,
           COALESCE(c.identity_confidence, v.identity_confidence) AS identity_confidence,
           COALESCE(c.key_type, v.key_type) AS key_type
    FROM keys k
    LEFT JOIN {snapshot_table} v
      ON v.isin = k.isin AND v.benpos_date = k.from_date AND v.investor_key = k.investor_key
    LEFT JOIN {snapshot_table} c
      ON c.isin = k.isin AND c.benpos_date = k.to_date AND c.investor_key = k.investor_key
),
classified AS (
    SELECT *,
           CASE
             WHEN COALESCE(prev_active, FALSE) AND NOT COALESCE(cur_active, FALSE) THEN 'EXIT'
             WHEN NOT COALESCE(prev_active, FALSE) AND COALESCE(cur_active, FALSE) THEN
               CASE WHEN COALESCE(cur_reentry_count, 0) > 0 THEN 'REENTERED' ELSE 'NEW' END
             WHEN COALESCE(prev_active, FALSE) AND COALESCE(cur_active, FALSE) THEN
               CASE
                 WHEN prev_qty_adj > 0
                      AND cur_qty_adj > prev_qty_adj
                      AND cur_qty_adj >= prev_qty_adj * (1 + {MIN_PCT} / 100.0)
                      AND (cur_qty_adj - prev_qty_adj) >= {MIN_DELTA} THEN 'ACCUMULATION'
                 WHEN prev_qty_adj > 0
                      AND cur_qty_adj < prev_qty_adj
                      AND cur_qty_adj <= prev_qty_adj * (1 - {MIN_PCT} / 100.0)
                      AND (prev_qty_adj - cur_qty_adj) >= {MIN_DELTA} THEN 'REDUCTION'
                 ELSE 'UNCHANGED'
               END
             ELSE 'UNCHANGED'
           END AS status
    FROM joined
)
SELECT from_date,
       to_date,
       investor_key,
       isin,
       company_name,
       holder,
       identity_confidence,
       key_type,
       prev_qty_raw,
       cur_qty_raw,
       prev_qty_adj,
       cur_qty_adj,
       COALESCE(prev_active, FALSE) AS prev_active,
       COALESCE(cur_active, FALSE) AS cur_active,
       CASE
         WHEN status IN ('NEW', 'REENTERED') THEN cur_qty_adj
         WHEN status = 'EXIT' THEN -COALESCE(prev_qty_adj, 0)
         WHEN status IN ('ACCUMULATION', 'REDUCTION')
           THEN cur_qty_adj - prev_qty_adj
       END AS delta_qty_adj,
       CASE
         WHEN status IN ('ACCUMULATION', 'REDUCTION') AND prev_qty_adj > 0
           THEN (cur_qty_adj - prev_qty_adj) * 100.0 / prev_qty_adj
       END AS delta_pct,
       status,
       CASE WHEN status = 'EXIT' THEN prev_duration_days ELSE cur_duration_days END AS duration_days,
       CASE WHEN status = 'EXIT' THEN prev_duration_snapshots ELSE cur_duration_snapshots END AS duration_snapshots,
       CASE WHEN status = 'EXIT' THEN prev_reentry_count ELSE cur_reentry_count END AS reentry_count,
       CASE WHEN status = 'EXIT' THEN prev_run_start_date ELSE cur_run_start_date END AS last_entry_date,
       CASE WHEN status = 'EXIT' THEN to_date ELSE cur_last_exit_date END AS last_exit_date,
       CASE WHEN status = 'ACCUMULATION' THEN COALESCE(cur_accum_streak, 0) ELSE 0 END AS accum_streak,
       CASE WHEN status = 'REDUCTION' THEN COALESCE(cur_reduce_streak, 0) ELSE 0 END AS reduce_streak
FROM classified
"""


def movements_sql(classified_table: str = "movement_classified", where: str = "") -> str:
    clause = f" AND {where}" if where else ""
    return (
        "SELECT from_date, to_date, investor_key, isin, company_name, holder, "
        "identity_confidence, key_type, prev_qty_raw, cur_qty_raw, "
        "prev_qty_adj, cur_qty_adj, delta_qty_adj, delta_pct, status, "
        "duration_days, duration_snapshots, reentry_count, last_entry_date, "
        "last_exit_date, accum_streak, reduce_streak "
        f"FROM {classified_table} WHERE status <> 'UNCHANGED'{clause}"
    )


def company_movements_sql(classified_table: str = "movement_classified", where: str = "") -> str:
    clause = f"WHERE {where}" if where else ""
    return f"""
SELECT from_date,
       to_date,
       isin,
       MAX(company_name) AS company_name,
       COUNT(*) FILTER (WHERE prev_active) AS holders_from,
       COUNT(*) FILTER (WHERE cur_active) AS holders_to,
       COUNT(*) FILTER (WHERE status IN ('NEW', 'REENTERED')) AS entries,
       COUNT(*) FILTER (WHERE status = 'EXIT') AS exits,
       COUNT(*) FILTER (WHERE status = 'ACCUMULATION') AS accumulators,
       COUNT(*) FILTER (WHERE status = 'REDUCTION') AS reducers,
       COUNT(*) FILTER (WHERE status = 'UNCHANGED') AS unchanged,
       COUNT(*) FILTER (WHERE cur_active) - COUNT(*) FILTER (WHERE prev_active) AS net_holders,
       SUM(COALESCE(prev_qty_adj, 0)) AS qty_from_adj,
       SUM(COALESCE(cur_qty_adj, 0)) AS qty_to_adj,
       SUM(COALESCE(cur_qty_adj, 0)) - SUM(COALESCE(prev_qty_adj, 0)) AS qty_delta_adj,
       CASE WHEN SUM(COALESCE(prev_qty_adj, 0)) > 0 THEN
         (SUM(COALESCE(cur_qty_adj, 0)) - SUM(COALESCE(prev_qty_adj, 0))) * 100.0
           / SUM(COALESCE(prev_qty_adj, 0))
       END AS qty_delta_pct
FROM {classified_table}
{clause}
GROUP BY 1, 2, 3
"""


def rotation_sql(classified_table: str = "movement_classified", where: str = "") -> str:
    clause = f" AND {where}" if where else ""
    return f"""
WITH changed AS (
    SELECT * FROM {classified_table} WHERE status <> 'UNCHANGED'{clause}
)
SELECT from_date,
       to_date,
       investor_key,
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
GROUP BY 1, 2, 3
HAVING COUNT(*) FILTER (WHERE status IN ('EXIT', 'REDUCTION')) > 0
   AND COUNT(*) FILTER (WHERE status IN ('NEW', 'REENTERED', 'ACCUMULATION')) > 0
"""


def _empty_view_sql(name: str, columns: list[tuple[str, str]]) -> str:
    cols = ", ".join(f"CAST(NULL AS {typ}) AS {col}" for col, typ in columns)
    return f"CREATE OR REPLACE VIEW {name} AS SELECT {cols} WHERE FALSE"


def _source_newer(root: Path, date_str: str, out_file: Path) -> bool:
    if not out_file.exists():
        return True
    out_mtime = out_file.stat().st_mtime
    for f in root.glob(f"benpos_date={date_str}/isin=*/depository=*.parquet"):
        try:
            if f.stat().st_mtime > out_mtime:
                return True
        except OSError:
            continue
    return False


def _ca_signature(con) -> str:
    """Fingerprint of CA snapshot factors so CA changes refresh snapshots."""
    if not _exists(con, "ca_snapshot_factors"):
        return "none"
    try:
        rows = con.execute(
            "SELECT isin, CAST(benpos_date AS DATE), ca_factor "
            "FROM ca_snapshot_factors ORDER BY 1, 2"
        ).fetchall()
    except Exception:
        return "none"
    h = hashlib.sha1()
    for r in rows:
        h.update(("|".join(str(x) for x in r) + "\n").encode())
    return h.hexdigest()


def build_movements(con, root: Path, force: bool = False) -> dict:
    """Build holdings_snapshot + per-pair movement assets and views."""
    abs_root = root.resolve().as_posix()
    source = "holdings_adj" if _exists(con, "holdings_adj") else "holdings"
    if source == "holdings":
        con.execute(
            "CREATE OR REPLACE VIEW holdings_adj AS "
            "SELECT *, CAST(1.0 AS DOUBLE) AS ca_factor, total_qty AS adjusted_qty "
            "FROM holdings"
        )
        source = "holdings_adj"

    # Per-date snapshot with history fields (full history required for runs).
    con.execute(f"CREATE OR REPLACE TEMP TABLE holdings_snapshot_all AS {snapshot_sql(source)}")

    dates = [
        str(r[0])
        for r in con.execute(
            "SELECT DISTINCT benpos_date FROM holdings_snapshot_all ORDER BY benpos_date"
        ).fetchall()
    ]
    snap_root = root / "holdings_snapshot"
    sig_file = snap_root / "_ca_sig.txt"
    ca_sig = _ca_signature(con)
    try:
        prev_sig = sig_file.read_text(encoding="utf-8").strip()
    except OSError:
        prev_sig = ""
    ca_changed = prev_sig != ca_sig
    snapshot_written: set[str] = set()
    for d in dates:
        out_dir = snap_root / f"benpos_date={d}"
        out_file = out_dir / "data.parquet"
        if not force and not ca_changed and not _source_newer(root, d, out_file):
            continue
        out_dir.mkdir(parents=True, exist_ok=True)
        con.execute(
            f"COPY (SELECT * FROM holdings_snapshot_all WHERE benpos_date = DATE '{d}') "
            f"TO '{out_dir.as_posix()}/data.parquet' (FORMAT PARQUET)"
        )
        snapshot_written.add(d)
    if dates:
        snap_root.mkdir(parents=True, exist_ok=True)
        sig_file.write_text(ca_sig + "\n", encoding="utf-8")

    snap_files = list(snap_root.glob("benpos_date=*/data.parquet"))
    if snap_files:
        con.execute(
            "CREATE OR REPLACE VIEW holdings_snapshot AS "
            f"SELECT * FROM read_parquet('{abs_root}/holdings_snapshot/benpos_date=*/data.parquet', "
            "hive_partitioning = false)"
        )
    else:
        con.execute(_empty_view_sql("holdings_snapshot", SNAPSHOT_COLUMNS))

    con.execute(
        "CREATE OR REPLACE TEMP TABLE movement_classified AS "
        + classified_sql("holdings_snapshot_all")
    )

    pairs = [
        (str(r[0]), str(r[1]))
        for r in con.execute(
            "SELECT DISTINCT from_date, to_date FROM movement_classified ORDER BY 1, 2"
        ).fetchall()
    ]
    existing: set[tuple[str, str]] = set()
    mov_root = root / "holdings_movements"
    if mov_root.exists():
        for from_dir in mov_root.glob("from_date=*"):
            f_date = from_dir.name.split("=", 1)[1]
            for to_dir in from_dir.glob("to_date=*"):
                existing.add((f_date, to_dir.name.split("=", 1)[1]))

    written_pairs: list[tuple[str, str]] = []
    for from_date, to_date in pairs:
        need = (
            force
            or (from_date, to_date) not in existing
            or to_date in snapshot_written
        )
        if not need:
            continue
        pair_dir = mov_root / f"from_date={from_date}" / f"to_date={to_date}"
        pair_dir.mkdir(parents=True, exist_ok=True)
        where = f"from_date = DATE '{from_date}' AND to_date = DATE '{to_date}'"
        con.execute(
            f"COPY ({movements_sql('movement_classified', where)}) "
            f"TO '{pair_dir.as_posix()}/movements.parquet' (FORMAT PARQUET)"
        )
        con.execute(
            f"COPY ({company_movements_sql('movement_classified', where)}) "
            f"TO '{pair_dir.as_posix()}/company_summary.parquet' (FORMAT PARQUET)"
        )
        con.execute(
            f"COPY ({rotation_sql('movement_classified', where)}) "
            f"TO '{pair_dir.as_posix()}/rotation.parquet' (FORMAT PARQUET)"
        )
        written_pairs.append((from_date, to_date))

    mov_files = list(mov_root.glob("from_date=*/to_date=*/movements.parquet"))
    if mov_files:
        con.execute(
            "CREATE OR REPLACE VIEW holdings_movements AS "
            f"SELECT * FROM read_parquet('{abs_root}/holdings_movements/from_date=*/to_date=*/movements.parquet', "
            "hive_partitioning = false)"
        )
        con.execute(
            "CREATE OR REPLACE VIEW holdings_company_movements AS "
            f"SELECT * FROM read_parquet('{abs_root}/holdings_movements/from_date=*/to_date=*/company_summary.parquet', "
            "hive_partitioning = false)"
        )
        con.execute(
            "CREATE OR REPLACE VIEW holdings_rotation AS "
            f"SELECT * FROM read_parquet('{abs_root}/holdings_movements/from_date=*/to_date=*/rotation.parquet', "
            "hive_partitioning = false)"
        )
    else:
        con.execute(_empty_view_sql("holdings_movements", MOVEMENT_COLUMNS))
        con.execute(_empty_view_sql("holdings_company_movements", COMPANY_MOVEMENT_COLUMNS))
        con.execute(_empty_view_sql("holdings_rotation", ROTATION_COLUMNS))

    return {
        "snapshot_dates": len(dates),
        "snapshot_written": len(snapshot_written),
        "movement_pairs": len(pairs),
        "pairs_written": len(written_pairs),
    }
