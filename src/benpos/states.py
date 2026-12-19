"""Canonical state normalization shared with the frontend.

The mapping data lives in ``frontend/lib/state_map.json`` (single source of
truth for both the frontend's SQL CASE via ``normSql`` and the Python
pipeline's precomputed screener table).
"""
from __future__ import annotations

import json
from pathlib import Path

UNKNOWN = "Unknown"
OUTSIDE = "Outside India"
OTHER = "Other"


def _map_path() -> Path:
    here = Path(__file__).resolve()
    candidates = [
        here.parent / "state_map.json",
        here.parents[2] / "frontend" / "lib" / "state_map.json",
    ]
    for candidate in candidates:
        if candidate.exists():
            return candidate
    raise FileNotFoundError(
        "state_map.json not found (expected frontend/lib/state_map.json)"
    )


_MAP = json.loads(_map_path().read_text(encoding="utf-8"))
CENSUS: dict[str, str] = _MAP["census"]
ALIASES: dict[str, str] = _MAP["aliases"]
JUNK: list[str] = _MAP["junk"]
FOREIGN: list[str] = _MAP["foreign"]


def _qlit(value: str) -> str:
    return "'" + str(value).replace("'", "''") + "'"


def norm_sql(col: str = "state_code", depo: str = "depository") -> str:
    """SQL expression -> canonical state name (mirrors frontend/lib/geo.ts)."""
    clean = (
        f"UPPER(REGEXP_REPLACE(REPLACE(TRIM({col}, ' .,'), '.', ''), "
        f"'\\s+', ' ', 'g'))"
    )
    num_cases = " ".join(
        f"WHEN {_qlit(k)} THEN {_qlit(v)}" for k, v in CENSUS.items()
    )
    alias_cases = " ".join(
        f"WHEN {_qlit(k)} THEN {_qlit(v)}" for k, v in ALIASES.items()
    )
    junk_list = ", ".join(_qlit(x) for x in JUNK)
    foreign_list = ", ".join(_qlit(x) for x in FOREIGN)
    return (
        f"(CASE WHEN {depo} = 'nsdl' THEN "
        f"(CASE TRIM({col}) {num_cases} ELSE {_qlit(UNKNOWN)} END) "
        f"WHEN {clean} IN ({junk_list}) OR {clean} ~ '^[0-9]+$' THEN {_qlit(UNKNOWN)} "
        f"WHEN {clean} IN ({foreign_list}) THEN {_qlit(OUTSIDE)} "
        f"ELSE COALESCE((CASE {clean} {alias_cases} END), {_qlit(OTHER)}) END)"
    )
