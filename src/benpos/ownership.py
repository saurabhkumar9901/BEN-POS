"""Precomputed per-company ownership metrics for the /ownership module.

One row per (benpos_date, isin), built from holdings_snapshot active rows
(is_active AND qty_adj > 0). Binary snapshot metrics only; temporal metrics
(broadening/consolidation, churn, retention) are derived at query time from
these rows plus holdings_snapshot history.
"""
from __future__ import annotations

from pathlib import Path

# HHI is on the 0-10,000 scale: SUM(share_i^2) * 10000.
# Gini uses the standard sorted formula over active holder quantities.
# Percentiles are holder quantity percentiles (qty_adj).
# Long-term mix uses duration_snapshots (observed weekly snapshots).
# prior_entries / prior_exits compare active holder sets with the company's
# preceding observed snapshot (NULL on the first observed snapshot).
OWNERSHIP_QUERY = """
WITH active AS (
    SELECT benpos_date,
           isin,
           company_name,
           investor_key,
           qty_adj,
           duration_snapshots
    FROM holdings_snapshot
    WHERE is_active = TRUE
      AND qty_adj > 0
),
company_dates AS (
    SELECT DISTINCT isin, benpos_date
    FROM active
),
pairs AS (
    SELECT isin,
           benpos_date,
           LAG(benpos_date) OVER (PARTITION BY isin ORDER BY benpos_date) AS prev_date
    FROM company_dates
),
pair_keys AS (
    SELECT p.isin,
           p.benpos_date,
           a.investor_key,
           TRUE AS is_cur,
           FALSE AS is_prev
    FROM pairs p
    JOIN active a
      ON a.isin = p.isin
     AND a.benpos_date = p.benpos_date
    WHERE p.prev_date IS NOT NULL
    UNION ALL
    SELECT p.isin,
           p.benpos_date,
           a.investor_key,
           FALSE AS is_cur,
           TRUE AS is_prev
    FROM pairs p
    JOIN active a
      ON a.isin = p.isin
     AND a.benpos_date = p.prev_date
    WHERE p.prev_date IS NOT NULL
),
pair_agg AS (
    SELECT isin,
           benpos_date,
           investor_key,
           MAX(CASE WHEN is_cur THEN 1 ELSE 0 END) AS cur_active,
           MAX(CASE WHEN is_prev THEN 1 ELSE 0 END) AS prev_active
    FROM pair_keys
    GROUP BY 1, 2, 3
),
prior_flow AS (
    SELECT isin,
           benpos_date,
           CAST(COUNT(*) FILTER (WHERE cur_active = 1 AND prev_active = 0) AS BIGINT) AS prior_entries,
           CAST(COUNT(*) FILTER (WHERE cur_active = 0 AND prev_active = 1) AS BIGINT) AS prior_exits
    FROM pair_agg
    GROUP BY 1, 2
),
ranked AS (
    SELECT *,
           ROW_NUMBER() OVER (
               PARTITION BY benpos_date, isin
               ORDER BY qty_adj DESC, investor_key
           ) AS rn_desc,
           ROW_NUMBER() OVER (
               PARTITION BY benpos_date, isin
               ORDER BY qty_adj ASC, investor_key
           ) AS rn_asc,
           COUNT(*) OVER (PARTITION BY benpos_date, isin) AS n,
           SUM(qty_adj) OVER (PARTITION BY benpos_date, isin) AS total_qty
    FROM active
),
metrics AS (
    SELECT benpos_date,
           isin,
           MAX(company_name) AS company_name,
           CAST(COUNT(*) AS BIGINT) AS active_holder_count,
           CAST(MAX(total_qty) AS DOUBLE) AS total_qty_adj,
           CAST(SUM(CASE WHEN rn_desc <= 10 THEN qty_adj ELSE 0 END) AS DOUBLE) AS top10_qty,
           CAST(SUM(CASE WHEN rn_desc <= 10 THEN qty_adj ELSE 0 END) * 100.0
                / NULLIF(MAX(total_qty), 0) AS DOUBLE) AS top10_pct,
           CAST(SUM(CASE WHEN rn_desc <= 25 THEN qty_adj ELSE 0 END) AS DOUBLE) AS top25_qty,
           CAST(SUM(CASE WHEN rn_desc <= 25 THEN qty_adj ELSE 0 END) * 100.0
                / NULLIF(MAX(total_qty), 0) AS DOUBLE) AS top25_pct,
           CAST(SUM(CASE WHEN rn_desc <= 50 THEN qty_adj ELSE 0 END) AS DOUBLE) AS top50_qty,
           CAST(SUM(CASE WHEN rn_desc <= 50 THEN qty_adj ELSE 0 END) * 100.0
                / NULLIF(MAX(total_qty), 0) AS DOUBLE) AS top50_pct,
           CAST(SUM(CASE WHEN rn_desc <= 100 THEN qty_adj ELSE 0 END) AS DOUBLE) AS top100_qty,
           CAST(SUM(CASE WHEN rn_desc <= 100 THEN qty_adj ELSE 0 END) * 100.0
                / NULLIF(MAX(total_qty), 0) AS DOUBLE) AS top100_pct,
           CAST(SUM(qty_adj * qty_adj) * 10000.0
                / NULLIF(MAX(total_qty) * MAX(total_qty), 0) AS DOUBLE) AS hhi,
           CAST(CASE
               WHEN MAX(n) <= 1 OR MAX(total_qty) <= 0 THEN 0
               ELSE (2.0 * SUM(rn_asc * qty_adj) / (MAX(n) * MAX(total_qty)))
                    - (MAX(n) + 1.0) / MAX(n)
           END AS DOUBLE) AS gini,
           CAST(quantile_cont(qty_adj, 0.10) AS DOUBLE) AS p10_qty,
           CAST(quantile_cont(qty_adj, 0.25) AS DOUBLE) AS p25_qty,
           CAST(quantile_cont(qty_adj, 0.50) AS DOUBLE) AS p50_qty,
           CAST(quantile_cont(qty_adj, 0.75) AS DOUBLE) AS p75_qty,
           CAST(quantile_cont(qty_adj, 0.90) AS DOUBLE) AS p90_qty,
           CAST(quantile_cont(qty_adj, 0.95) AS DOUBLE) AS p95_qty,
           CAST(quantile_cont(qty_adj, 0.99) AS DOUBLE) AS p99_qty,
           CAST(SUM(CASE WHEN duration_snapshots >= 4 THEN 1 ELSE 0 END) AS BIGINT) AS lt4_holders,
           CAST(SUM(CASE WHEN duration_snapshots >= 4 THEN qty_adj ELSE 0 END) AS DOUBLE) AS lt4_qty,
           CAST(SUM(CASE WHEN duration_snapshots >= 12 THEN 1 ELSE 0 END) AS BIGINT) AS lt12_holders,
           CAST(SUM(CASE WHEN duration_snapshots >= 12 THEN qty_adj ELSE 0 END) AS DOUBLE) AS lt12_qty,
           CAST(SUM(CASE WHEN duration_snapshots >= 26 THEN 1 ELSE 0 END) AS BIGINT) AS lt26_holders,
           CAST(SUM(CASE WHEN duration_snapshots >= 26 THEN qty_adj ELSE 0 END) AS DOUBLE) AS lt26_qty,
           CAST(SUM(CASE WHEN duration_snapshots >= 52 THEN 1 ELSE 0 END) AS BIGINT) AS lt52_holders,
           CAST(SUM(CASE WHEN duration_snapshots >= 52 THEN qty_adj ELSE 0 END) AS DOUBLE) AS lt52_qty
    FROM ranked
    GROUP BY benpos_date, isin
)
SELECT m.*,
       f.prior_entries,
       f.prior_exits
FROM metrics m
LEFT JOIN prior_flow f
  ON f.isin = m.isin
 AND f.benpos_date = m.benpos_date
"""


def build_ownership(con, root: Path) -> dict:
    """Build company_ownership table + flat parquet export."""
    abs_root = root.resolve().as_posix()
    con.execute("CREATE OR REPLACE TABLE company_ownership AS " + OWNERSHIP_QUERY)
    con.execute(
        f"COPY (SELECT * FROM company_ownership) TO "
        f"'{abs_root}/company_ownership.parquet' (FORMAT PARQUET)"
    )
    n = con.execute("SELECT COUNT(*) FROM company_ownership").fetchone()[0]
    return {"ownership_rows": int(n)}
