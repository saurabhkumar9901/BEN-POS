"""Sync processed output to MotherDuck (hosted DuckDB).

Materializes every relation the frontend reads as `md.main` tables/views,
so the UI needs zero query changes: same names, same columns.

  python -m benpos sync-md --output processed --database benpos
  python -m benpos sync-md --output processed --verbose --log-file

Requires MOTHERDUCK_TOKEN env (or --token). Runs anywhere Python runs:
laptop bootstrap, Render ingest service, CI.
"""
from __future__ import annotations

import logging
import os
import time
from datetime import datetime, timezone
from pathlib import Path

DB_FILE = "benpos.duckdb"

# Local source (view/table in benpos.duckdb) -> remote md.main name.
MD_TABLES = [
    "holdings",
    "holdings_display",
    "position_detail",
    "company_stats",
    "company_behaviour",
    "company_ownership",
    "company_signals",
    "investor_signals",
    "signal_members",
    "company_meta",
    "holdings_screener",
    "overview_stats",
    "file_validation",
    "manifest",
    "ca_events",
    "ca_snapshot_factors",
]

MD_VIEWS = {
    "xdp_holders": (
        "SELECT benpos_date, isin, MAX(company_name) AS company_name, "
        "investor_key, MAX(holder1) AS name, SUM(total_qty) AS total_qty, "
        "COUNT(*) AS rows, STRING_AGG(DISTINCT depository, '+') AS depo "
        "FROM holdings GROUP BY benpos_date, isin, investor_key "
        "HAVING COUNT(DISTINCT depository) = 2"
    ),
    "multi_accounts": (
        "SELECT benpos_date, isin, depository, investor_key, "
        "MAX(holder1) AS name, COUNT(DISTINCT account_id) AS n_accounts, "
        "SUM(total_qty) AS total_qty "
        "FROM holdings GROUP BY benpos_date, isin, depository, investor_key "
        "HAVING COUNT(DISTINCT account_id) > 1"
    ),
    "identity_review": (
        "SELECT benpos_date, isin, depository, investor_key, holder1, "
        "name_norm, pan1, pin, total_qty, account_id, "
        "source_file, source_row "
        "FROM holdings WHERE identity_confidence = 'low'"
    ),
}


def _exists(con, name: str) -> bool:
    try:
        con.execute(f"SELECT 1 FROM {name} LIMIT 0")
        return True
    except Exception:
        return False


def _local_snapshot_dates(root: Path) -> list[str]:
    snap = root / "holdings_snapshot"
    if not snap.exists():
        return []
    return sorted(
        d.name.split("=", 1)[1]
        for d in snap.glob("benpos_date=*")
        if (d / "data.parquet").exists()
    )


def _local_pairs(root: Path) -> list[tuple[str, str]]:
    mov = root / "holdings_movements"
    if not mov.exists():
        return []
    pairs: list[tuple[str, str]] = []
    for from_dir in mov.glob("from_date=*"):
        f_date = from_dir.name.split("=", 1)[1]
        for to_dir in from_dir.glob("to_date=*"):
            t_date = to_dir.name.split("=", 1)[1]
            if (to_dir / "movements.parquet").exists():
                pairs.append((f_date, t_date))
    return sorted(pairs)


def _remote_table_names(con) -> set[str]:
    try:
        rows = con.execute(
            "SELECT table_name FROM duckdb_tables() "
            "WHERE database_name = 'md' AND schema_name = 'main'"
        ).fetchall()
    except Exception:
        rows = con.execute(
            "SELECT table_name FROM information_schema.tables "
            "WHERE table_catalog = 'md' AND table_schema = 'main'"
        ).fetchall()
    return {str(r[0]) for r in rows}


def _empty_remote_view(name: str, columns: list[tuple[str, str]]) -> str:
    cols = ", ".join(f"CAST(NULL AS {typ}) AS {col}" for col, typ in columns)
    return f"CREATE OR REPLACE VIEW md.main.{name} AS SELECT {cols} WHERE FALSE"


def _union_remote_view(name: str, tables: list[str],
                       columns: list[tuple[str, str]]) -> str:
    if not tables:
        return _empty_remote_view(name, columns)
    body = " UNION ALL ".join(f"SELECT * FROM md.main.{t}" for t in tables)
    return f"CREATE OR REPLACE VIEW md.main.{name} AS {body}"


def _logger(out_root: str, verbose: bool, log_file: str | None) -> logging.Logger:
    """Console + optional file logger. Bare --log-file writes processed/sync_<utc>.log."""
    if log_file not in (None, "", "-"):
        log_path: Path | None = Path(log_file)
    elif log_file == "":
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
        log_path = Path(out_root) / f"sync_{stamp}.log"
    else:
        log_path = None
    logger = logging.getLogger("benpos.sync")
    logger.setLevel(logging.DEBUG if verbose else logging.INFO)
    logger.handlers.clear()
    fmt = logging.Formatter("%(asctime)s %(levelname)-5s %(message)s", datefmt="%H:%M:%S")
    console = logging.StreamHandler()
    console.setFormatter(fmt)
    logger.addHandler(console)
    if log_path is not None:
        log_path.parent.mkdir(parents=True, exist_ok=True)
        fh = logging.FileHandler(log_path, encoding="utf-8")
        fh.setFormatter(fmt)
        logger.addHandler(fh)
        logger.info("logging to %s", log_path)
    return logger


def sync_motherduck(out_root: str, database: str = "benpos",
                    token: str | None = None, verbose: bool = False,
                    log_file: str | None = None) -> dict:
    """Copy local relations into the MotherDuck database. Returns row counts."""
    import duckdb

    log = _logger(out_root, verbose, log_file)
    token = token or os.environ.get("MOTHERDUCK_TOKEN")
    if not token:
        raise ValueError("MOTHERDUCK_TOKEN env (or --token) is required")
    root = Path(out_root)
    t_all = time.perf_counter()
    total_rows = 0
    con = duckdb.connect(str(root / DB_FILE))
    counts: dict = {}
    try:
        log.info("attaching md:%s", database)
        con.execute("INSTALL motherduck")
        con.execute("LOAD motherduck")
        con.execute(f"SET motherduck_token='{token}'")
        con.execute(f"ATTACH 'md:{database}' AS md")
        for tbl in MD_TABLES:
            if not _exists(con, tbl):
                counts[tbl] = "skipped (absent locally)"
                log.warning("skipping %s (absent locally)", tbl)
                continue
            log.info("syncing %s ...", tbl)
            t0 = time.perf_counter()
            try:
                con.execute(f"CREATE OR REPLACE TABLE md.main.{tbl} AS SELECT * FROM {tbl}")
                n = con.execute(f"SELECT COUNT(*) FROM md.main.{tbl}").fetchone()[0]
            except Exception as err:  # noqa: BLE001 - one-line failure, then raise
                log.error("FAILED %s: %s", tbl, err)
                raise
            dt = time.perf_counter() - t0
            rate = f"{n / dt:,.0f} rows/s" if dt > 0 else "n/a"
            log.info("%s: %s rows in %.1fs (%s)", tbl, f"{n:,}", dt, rate)
            counts[tbl] = n
            total_rows += n if isinstance(n, int) else 0
        for name, sql in MD_VIEWS.items():
            con.execute(f"CREATE OR REPLACE VIEW md.main.{name} AS {sql}")
        counts["_views"] = sorted(MD_VIEWS)
        log.debug("recreated views: %s", ", ".join(sorted(MD_VIEWS)))

        # Movements: one remote table per snapshot date and per movement pair,
        # plus union views with the same names the frontend already queries.
        # Existing remote tables are left alone unless CA factors changed.
        from .movements import (
            COMPANY_MOVEMENT_COLUMNS,
            MOVEMENT_COLUMNS,
            ROTATION_COLUMNS,
            SNAPSHOT_COLUMNS,
        )

        snap_dates = _local_snapshot_dates(root)
        pairs = _local_pairs(root)
        if snap_dates or pairs:
            remote_tables = _remote_table_names(con)
            try:
                local_sig = (root / "holdings_snapshot" / "_ca_sig.txt").read_text(
                    encoding="utf-8"
                ).strip()
            except OSError:
                local_sig = ""
            remote_sig = None
            if "_movements_sync" in remote_tables:
                try:
                    row = con.execute(
                        "SELECT ca_sig FROM md.main._movements_sync LIMIT 1"
                    ).fetchone()
                    remote_sig = str(row[0]) if row and row[0] is not None else None
                except Exception:
                    remote_sig = None
            refresh_all = remote_sig != local_sig
            abs_root = root.resolve().as_posix()

            snap_tables: list[str] = []
            for d in snap_dates:
                key = d.replace("-", "")
                tbl = f"holdings_snapshot_{key}"
                snap_tables.append(tbl)
                if not refresh_all and tbl in remote_tables:
                    continue
                log.info("syncing %s ...", tbl)
                src = f"{abs_root}/holdings_snapshot/benpos_date={d}/data.parquet"
                con.execute(
                    f"CREATE OR REPLACE TABLE md.main.{tbl} AS "
                    f"SELECT * FROM read_parquet('{src}')"
                )
                n = con.execute(f"SELECT COUNT(*) FROM md.main.{tbl}").fetchone()[0]
                counts[tbl] = n
                total_rows += n if isinstance(n, int) else 0
                remote_tables.add(tbl)

            mov_tables: list[str] = []
            comp_tables: list[str] = []
            rot_tables: list[str] = []
            for from_date, to_date in pairs:
                pair_key = (
                    f"{from_date.replace('-', '')}_{to_date.replace('-', '')}"
                )
                m_tbl = f"holdings_movements_{pair_key}"
                c_tbl = f"holdings_company_movements_{pair_key}"
                r_tbl = f"holdings_rotation_{pair_key}"
                mov_tables.append(m_tbl)
                comp_tables.append(c_tbl)
                rot_tables.append(r_tbl)
                if (
                    not refresh_all
                    and m_tbl in remote_tables
                    and c_tbl in remote_tables
                    and r_tbl in remote_tables
                ):
                    continue
                pair_dir = (
                    f"{abs_root}/holdings_movements/"
                    f"from_date={from_date}/to_date={to_date}"
                )
                for tbl, fname in (
                    (m_tbl, "movements.parquet"),
                    (c_tbl, "company_summary.parquet"),
                    (r_tbl, "rotation.parquet"),
                ):
                    log.info("syncing %s ...", tbl)
                    con.execute(
                        f"CREATE OR REPLACE TABLE md.main.{tbl} AS "
                        f"SELECT * FROM read_parquet('{pair_dir}/{fname}')"
                    )
                    n = con.execute(
                        f"SELECT COUNT(*) FROM md.main.{tbl}"
                    ).fetchone()[0]
                    counts[tbl] = n
                    total_rows += n if isinstance(n, int) else 0
                    remote_tables.add(tbl)

            con.execute(
                _union_remote_view("holdings_snapshot", snap_tables, SNAPSHOT_COLUMNS)
            )
            con.execute(
                _union_remote_view("holdings_movements", mov_tables, MOVEMENT_COLUMNS)
            )
            con.execute(
                _union_remote_view(
                    "holdings_company_movements", comp_tables, COMPANY_MOVEMENT_COLUMNS
                )
            )
            con.execute(
                _union_remote_view("holdings_rotation", rot_tables, ROTATION_COLUMNS)
            )
            con.execute(
                "CREATE OR REPLACE TABLE md.main._movements_sync AS "
                "SELECT ? AS ca_sig, ? AS synced_at",
                [local_sig, datetime.now(timezone.utc).isoformat(timespec="seconds")],
            )
            counts["_movement_views"] = [
                "holdings_snapshot",
                "holdings_movements",
                "holdings_company_movements",
                "holdings_rotation",
            ]
        log.info("done: %s rows in %.1fs", f"{total_rows:,}", time.perf_counter() - t_all)
        return counts
    finally:
        con.close()
