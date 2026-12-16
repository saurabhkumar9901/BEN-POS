"""S3 replay driver: archive prefix -> pipeline -> optional MotherDuck.

Downloads every object under the archive prefix into a scratch tree that
mirrors ``data/`` (so ``raw-data/ca/x.csv`` lands in ``data/ca/x.csv``), runs a
full parse, rebuilds the DuckDB store and, when a MotherDuck token is present,
dual-writes the query tables. This is the disaster-recovery path: the bucket is
the permanent archive of record, so nothing is ever deleted here.

Env:
  S3_BUCKET        bucket holding the archive (required)
  S3_PREFIX        archive prefix (default: raw-data/)
  S3_REGION        region (default: the AWS/boto3 config chain)
  S3_ENDPOINT_URL  optional, for S3-compatible endpoints
  AWS_*            standard credential chain (S3_KEY_ID / S3_SECRET also honoured)
  COMPANY_MAP      path to company_map.csv (default: company_map.csv)
  MOTHERDUCK_TOKEN / MD_DATABASE   sync only when the token is set
  WORK_ROOT        empty scratch dir (default: work)
"""
from __future__ import annotations

import logging
import os
import sys
import time
from pathlib import Path, PurePosixPath

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-5s %(message)s",
                    datefmt="%H:%M:%S")
log = logging.getLogger("cloud-ingest")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent / "src"))


def s3_client():
    import boto3

    kwargs = {}
    endpoint = os.environ.get("S3_ENDPOINT_URL", "").strip()
    if endpoint:
        kwargs["endpoint_url"] = endpoint
    key_id = os.environ.get("S3_KEY_ID", "").strip()
    secret = os.environ.get("S3_SECRET", "").strip()
    if key_id and secret:
        kwargs["aws_access_key_id"] = key_id
        kwargs["aws_secret_access_key"] = secret
    region = os.environ.get("S3_REGION", "").strip()
    if region:
        kwargs["region_name"] = region
    return boto3.client("s3", **kwargs)


def list_prefix(client, bucket: str, prefix: str) -> list[dict]:
    objects: list[dict] = []
    for page in client.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=prefix):
        objects.extend(page.get("Contents", []))
    # Folder placeholders are zero-byte keys ending in "/" - never real drops.
    return [o for o in objects if not o["Key"].endswith("/")]


def safe_rel(key: str, prefix: str) -> str | None:
    """Key -> path relative to the prefix, or None if it could escape work/."""
    rel = key[len(prefix):] if key.startswith(prefix) else key
    parts = PurePosixPath(rel.lstrip("/")).parts
    if not parts or any(p in ("..", ".", "") for p in parts):
        return None
    return "/".join(parts)


def main() -> int:
    from benpos.db import build_db
    from benpos.pipeline import process_all

    bucket = os.environ.get("S3_BUCKET", "").strip()
    if not bucket:
        log.error("S3_BUCKET is required")
        return 2
    prefix = (os.environ.get("S3_PREFIX", "raw-data/").strip() or "raw-data/").lstrip("/")
    if not prefix.endswith("/"):
        prefix += "/"

    work = Path(os.environ.get("WORK_ROOT", "work"))
    data, out = work / "data", work / "processed"
    if data.exists() and any(data.iterdir()):
        # Replay is a full rebuild; mixing runs would leave stale partitions.
        log.error("WORK_ROOT=%s already holds drops - replay needs an empty tree "
                  "(delete it or point WORK_ROOT somewhere else)", work)
        return 2
    data.mkdir(parents=True, exist_ok=True)
    out.mkdir(parents=True, exist_ok=True)

    client = s3_client()
    t0 = time.perf_counter()
    objects = list_prefix(client, bucket, prefix)
    log.info("found %d object(s) under s3://%s/%s", len(objects), bucket, prefix)

    benpos: list[tuple[str, dict]] = []
    ca: list[tuple[str, dict]] = []
    for obj in objects:
        rel = safe_rel(obj["Key"], prefix)
        if rel is None:
            log.warning("skipping unsafe key %r", obj["Key"])
            continue
        (ca if rel.lower().startswith("ca/") else benpos).append((rel, obj))

    if not benpos:
        log.error("no BENPOS drops under s3://%s/%s", bucket, prefix)
        return 2

    moved = 0
    for rel, obj in benpos:
        dest = data / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        log.info("downloading %s (%.1f MB)", rel, obj["Size"] / 1048576)
        client.download_file(bucket, obj["Key"], str(dest))
        moved += obj["Size"]

    ca_path = None
    if ca:
        rel, obj = max(ca, key=lambda pair: pair[1]["LastModified"])
        dest = data / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        log.info("downloading corporate actions %s", rel)
        client.download_file(bucket, obj["Key"], str(dest))
        ca_path = str(dest)
    else:
        log.info("no corporate-action CSV under %sca/", prefix)

    log.info("downloaded %d drop(s), %.1f MB in %.1fs",
             len(benpos), moved / 1048576, time.perf_counter() - t0)

    cmap = os.environ.get("COMPANY_MAP", "company_map.csv")
    log.info("processing %d file(s)", len(benpos))
    manifest = process_all(str(data), str(out), company_map=cmap, emit="parquet")
    rows = int(manifest["rows"].astype(int).sum()) if len(manifest) else 0
    log.info("parsed %d row(s) from %d manifest row(s)", rows, len(manifest))

    log.info("building db")
    build_db(str(out), ca_path=ca_path, company_map=cmap)

    if not os.environ.get("MOTHERDUCK_TOKEN", "").strip():
        log.info("MOTHERDUCK_TOKEN unset - skipping MotherDuck sync")
    else:
        from benpos.sync import sync_motherduck

        md_db = os.environ.get("MD_DATABASE", "benpos")
        log.info("syncing to MotherDuck db=%s", md_db)
        counts = sync_motherduck(str(out), database=md_db)
        log.info("synced: %s", {k: v for k, v in counts.items() if not str(v).startswith("skipped")})

    log.info("done in %.1fs (archive left intact)", time.perf_counter() - t0)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
