"""CLI: single entrypoint, four subcommands.

  python -m benpos --input data --output processed        # process (default, backward compat)
  python -m benpos process --input data --output processed [--company-map m.csv --emit both --force]
  python -m benpos ingest --input data --output processed  # process, then build-db when new
  python -m benpos build-db --output processed           # (re)build benpos.duckdb + company_stats
  python -m benpos stats --output processed --isin INE... [--date 2026-07-17 --top 10]
"""
from __future__ import annotations

import argparse
import csv
from pathlib import Path

from .db import build_db, company_snapshot
from .pipeline import md5_of, process_all


def _add_process_args(p: argparse.ArgumentParser, required: bool = True) -> None:
    p.add_argument("--input", required=required, help="Input dir with BENPOS .txt files")
    p.add_argument("--output", required=required, help="Output root for partitioned Parquet")
    p.add_argument("--company-map", default=None, help="CSV with isin,company_name")
    p.add_argument("--chunksize", type=int, default=100_000)
    p.add_argument("--pattern", default="*.txt")
    p.add_argument("--emit", choices=["parquet", "csv", "both"], default="parquet")
    p.add_argument("--force", action="store_true",
                   help="reprocess even if file+checksum is already in the manifest")


def cmd_process(args: argparse.Namespace) -> None:
    manifest = process_all(
        args.input, args.output, company_map=args.company_map,
        chunksize=args.chunksize, pattern=args.pattern,
        emit=args.emit, force=args.force,
    )
    print(f"manifest rows: {len(manifest)}")
    if len(manifest):
        print(manifest[["source_file", "isin", "benpos_date", "depository", "rows"]].to_string(index=False))


def _manifest_rows(manifest_path: str | Path) -> int:
    try:
        with Path(manifest_path).open(newline="", encoding="utf-8") as f:
            return max(0, sum(1 for _ in f) - 1)  # header excluded
    except OSError:
        return 0


def _newest_ca(ca_dir: str) -> str | None:
    d = Path(ca_dir)
    if not d.is_dir():
        return None
    found = [p for p in d.glob("*.csv") if p.is_file()]
    return str(max(found, key=lambda p: p.stat().st_mtime)) if found else None


def _ca_changed(out_root: str, ca_path: str | None) -> bool:
    """True when the CA file differs from the one recorded in _ca_manifest.csv."""
    if not ca_path:
        return False
    man = Path(out_root) / "_ca_manifest.csv"
    try:
        with man.open(newline="", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
    except OSError:
        return True  # never recorded (or unreadable) -> rebuild once
    last = rows[0] if rows else {}
    if Path(ca_path).name != last.get("source_file"):
        return True
    return md5_of(ca_path) != last.get("checksum_md5")


def cmd_ingest(args: argparse.Namespace) -> None:
    """process -> build-db, but skip the rebuild when nothing changed."""
    manifest_path = Path(args.output) / "_manifest.csv"
    before = _manifest_rows(manifest_path)
    manifest = process_all(
        args.input, args.output, company_map=args.company_map,
        chunksize=args.chunksize, pattern=args.pattern,
        emit=args.emit, force=args.force,
    )
    added = len(manifest) - before
    ca_path = args.ca or _newest_ca(args.ca_dir)
    ca_changed = _ca_changed(args.output, ca_path)
    print(f"ingest: {added} new manifest row(s) ({before} -> {len(manifest)})")
    if added <= 0 and not args.force and not ca_changed:
        print("ingest: nothing new, skipping build-db")
        return
    if added <= 0 and ca_changed:
        print("ingest: corporate actions changed since last build-db")
    if ca_path:
        print(f"ingest: corporate actions <- {ca_path}")
    path = build_db(args.output, ca_path=ca_path, company_map=args.company_map,
                    wait=args.wait, motherduck=args.motherduck, force=args.force)
    print(f"ingest: built {path}")


def cmd_build_db(args: argparse.Namespace) -> None:
    path = build_db(args.output, ca_path=args.ca, company_map=args.company_map,
                    wait=args.wait, motherduck=args.motherduck, force=args.force)
    print(f"built {path}")


def cmd_stats(args: argparse.Namespace) -> None:
    snap = company_snapshot(args.output, args.isin, args.date, args.top)
    if len(snap["stats"]):
        print(snap["stats"].to_string(index=False))
    else:
        print(f"no stats for {args.isin} {args.date or ''}")
    print(f"\ntop {args.top} holders:")
    print(snap["top_holders"].to_string(index=False) if len(snap["top_holders"]) else "(none)")


def cmd_sync_md(args: argparse.Namespace) -> None:
    from .sync import sync_motherduck

    counts = sync_motherduck(args.output, database=args.database, token=args.token,
                             verbose=args.verbose, log_file=args.log_file)
    for tbl, n in counts.items():
        print(f"{tbl}: {n}")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="BENPOS preprocessing + query pipeline")
    sub = p.add_subparsers(dest="command")
    pp = sub.add_parser("process", help="parse .txt files into partitioned Parquet")
    _add_process_args(pp)
    pp.set_defaults(func=cmd_process)
    pi = sub.add_parser("ingest", help="process, then rebuild the db when files were added")
    _add_process_args(pi)
    pi.add_argument("--ca", default=None,
                    help="corporate-action CSV (default: newest in --ca-dir)")
    pi.add_argument("--ca-dir", default="data/ca",
                    help="folder scanned for the newest corporate-action CSV")
    pi.add_argument("--wait", type=int, default=120,
                    help="seconds to keep retrying the writer lock")
    pi.add_argument("--motherduck", nargs="?", const="benpos", default=None,
                    help="dual-write query tables to MotherDuck db (needs MOTHERDUCK_TOKEN)")
    pi.set_defaults(func=cmd_ingest)
    pb = sub.add_parser("build-db", help="build benpos.duckdb views + company_stats")
    pb.add_argument("--output", required=True, help="Processed root (holds Parquet + .duckdb)")
    pb.add_argument("--ca", default=None, help="BSE-style corporate-action CSV")
    pb.add_argument("--company-map", default=None,
                    help="CSV with isin,company_name[,security_code] for CA code->ISIN link")
    pb.add_argument("--wait", type=int, default=0,
                    help="seconds to keep retrying the writer lock (e.g. 120)")
    pb.add_argument("--motherduck", nargs="?", const="benpos", default=None,
                    help="dual-write query tables to MotherDuck db (needs MOTHERDUCK_TOKEN)")
    pb.add_argument("--force", action="store_true",
                    help="rebuild all movement snapshots and pairs")
    pb.set_defaults(func=cmd_build_db)
    ps = sub.add_parser("stats", help="print a company snapshot + top holders")
    ps.add_argument("--output", required=True)
    ps.add_argument("--isin", required=True)
    ps.add_argument("--date", default=None, help="benpos_date YYYY-MM-DD")
    ps.add_argument("--top", type=int, default=10)
    ps.set_defaults(func=cmd_stats)
    pm = sub.add_parser("sync-md", help="copy processed relations to MotherDuck")
    pm.add_argument("--output", required=True, help="Processed root (holds Parquet + .duckdb)")
    pm.add_argument("--database", default="benpos", help="MotherDuck database name")
    pm.add_argument("--token", default=None, help="MotherDuck token (else MOTHERDUCK_TOKEN env)")
    pm.add_argument("--verbose", action="store_true", help="debug detail (attach target, views)")
    pm.add_argument("--log-file", nargs="?", const="", default=None,
                    help="tee output to a file (default: processed/sync_<utc>.log)")
    pm.set_defaults(func=cmd_sync_md)
    # backward compat: bare `python -m benpos --input ...` == process
    _add_process_args(p, required=False)
    return p


def main(argv=None) -> None:
    args = build_parser().parse_args(argv)
    if getattr(args, "func", None) is not None:
        args.func(args)
    else:
        if not args.input or not args.output:
            build_parser().error("--input and --output are required for process")
        cmd_process(args)  # no subcommand -> process


if __name__ == "__main__":
    main()
