"""Precomputed explainable ownership signals for the /signals module.

Sparse tables built from holdings_snapshot, company_ownership and the
movement store. Only triggered signals are stored, for all observed dates.
Full rebuild on every build-db (v1); no incremental signal logic.

Statistical baselines compare an entity with its own trailing observed
snapshots. Robust z = (value - median) / max(1.4826 * MAD, scale_floor).
Flags also require the current value to be outside the prior min/max and to
pass a materiality floor. These are "unusual relative to own history", not
formal statistical significance (no p-values or FDR correction).

Note: investor activity uses holdings_movements (all changed rows) rather
than holdings_rotation, because holdings_rotation only contains two-sided
rotation rows and would undercount pure accumulation / exit activity.
"""
from __future__ import annotations

from pathlib import Path

BASELINE_WINDOWS = (12, 26, 52)
CLUSTER_WINDOWS = (1, 4, 12)
MIN_OBSERVATIONS = 8
MIN_STREAK = 4
Z_STAT = 3.5
Z_ANOMALY_MULTI = 3.0
Z_ANOMALY_SINGLE = 4.5
MIN_ENTRY_EXIT = 10
MIN_ACTIVITY = 3
MIN_CLUSTER_OVERLAP = 3
MIN_SEED_HOLDERS = 5

COMPANY_SIGNALS_DDL = """
CREATE OR REPLACE TABLE company_signals (
    benpos_date DATE,
    isin VARCHAR,
    company_name VARCHAR,
    signal_type VARCHAR,
    severity VARCHAR,
    score DOUBLE,
    window_weeks INTEGER,
    metric_name VARCHAR,
    metric_value DOUBLE,
    baseline_median DOUBLE,
    baseline_scale DOUBLE,
    baseline_sample_size INTEGER,
    threshold DOUBLE,
    baseline_date DATE,
    related_isin VARCHAR,
    related_company_name VARCHAR,
    details VARCHAR,
    explanation VARCHAR
)
"""

INVESTOR_SIGNALS_DDL = """
CREATE OR REPLACE TABLE investor_signals (
    benpos_date DATE,
    investor_key VARCHAR,
    holder VARCHAR,
    signal_type VARCHAR,
    severity VARCHAR,
    score DOUBLE,
    window_weeks INTEGER,
    metric_name VARCHAR,
    metric_value DOUBLE,
    baseline_median DOUBLE,
    baseline_scale DOUBLE,
    baseline_sample_size INTEGER,
    threshold DOUBLE,
    isin VARCHAR,
    company_name VARCHAR,
    streak_length INTEGER,
    run_start_date DATE,
    current_qty DOUBLE,
    delta_qty_adj DOUBLE,
    details VARCHAR,
    explanation VARCHAR
)
"""

SIGNAL_MEMBERS_DDL = """
CREATE OR REPLACE TABLE signal_members (
    benpos_date DATE,
    isin VARCHAR,
    company_name VARCHAR,
    signal_type VARCHAR,
    window_weeks INTEGER,
    baseline_date DATE,
    investor_key VARCHAR,
    holder VARCHAR,
    seed_isin VARCHAR,
    seed_company_name VARCHAR,
    seed_baseline_holders INTEGER
)
"""


def _in_list(values: tuple[int, ...]) -> str:
    return ", ".join(f"({v})" for v in values)


def _windows_from(values: tuple[int, ...]) -> str:
    return f"(VALUES {_in_list(values)}) AS w(window_weeks)"


# Company anomaly: holder count change %, qty change %, HHI change and top-10
# share change (pp) compared with the company's trailing observed snapshots.
COMPANY_ANOMALY_SQL = f"""
WITH seq AS (
    SELECT benpos_date,
           isin,
           company_name,
           active_holder_count,
           total_qty_adj,
           hhi,
           top10_pct,
           LAG(active_holder_count) OVER w AS prev_holders,
           LAG(total_qty_adj) OVER w AS prev_qty,
           LAG(hhi) OVER w AS prev_hhi,
           LAG(top10_pct) OVER w AS prev_top10_pct
    FROM company_ownership
    WINDOW w AS (PARTITION BY isin ORDER BY benpos_date)
),
metrics_long AS (
    SELECT isin, company_name, benpos_date,
           'holder_chg_pct' AS metric_name,
           CAST((active_holder_count - prev_holders) * 100.0
                / NULLIF(prev_holders, 0) AS DOUBLE) AS value,
           CAST(active_holder_count - prev_holders AS DOUBLE) AS aux,
           'pct' AS floor_kind
    FROM seq WHERE prev_holders IS NOT NULL
    UNION ALL
    SELECT isin, company_name, benpos_date,
           'qty_chg_pct',
           CAST((total_qty_adj - prev_qty) * 100.0
                / NULLIF(prev_qty, 0) AS DOUBLE),
           CAST(NULL AS DOUBLE),
           'qty_pct'
    FROM seq WHERE prev_qty IS NOT NULL
    UNION ALL
    SELECT isin, company_name, benpos_date,
           'hhi_chg',
           CAST(hhi - prev_hhi AS DOUBLE),
           CAST(NULL AS DOUBLE),
           'hhi'
    FROM seq WHERE prev_hhi IS NOT NULL
    UNION ALL
    SELECT isin, company_name, benpos_date,
           'top10_chg_pp',
           CAST(top10_pct - prev_top10_pct AS DOUBLE),
           CAST(NULL AS DOUBLE),
           'pp'
    FROM seq WHERE prev_top10_pct IS NOT NULL
),
stats AS (
    SELECT m.*,
           w.window_weeks,
           median(m.value) OVER pw AS med,
           mad(m.value) OVER pw AS mad,
           min(m.value) OVER pw AS mn,
           max(m.value) OVER pw AS mx,
           count(m.value) OVER pw AS n
    FROM metrics_long m
    CROSS JOIN {_windows_from(BASELINE_WINDOWS)}
    WINDOW pw AS (
        PARTITION BY m.isin, w.window_weeks, m.metric_name
        ORDER BY m.benpos_date
        ROWS BETWEEN w.window_weeks PRECEDING AND 1 PRECEDING
    )
),
scored AS (
    SELECT *,
           CASE floor_kind
             WHEN 'pct' THEN GREATEST(1.4826 * COALESCE(mad, 0), 0.1)
             WHEN 'pp' THEN GREATEST(1.4826 * COALESCE(mad, 0), 0.1)
             WHEN 'qty_pct' THEN GREATEST(1.4826 * COALESCE(mad, 0), 0.1,
                                          ABS(COALESCE(med, 0)) * 0.01)
             WHEN 'hhi' THEN GREATEST(1.4826 * COALESCE(mad, 0), 1.0)
             ELSE 1.0
           END AS scale
    FROM stats
),
evaluated AS (
    SELECT *,
           CASE WHEN n >= {MIN_OBSERVATIONS} AND med IS NOT NULL
                THEN (value - med) / scale END AS z,
           CASE metric_name
             WHEN 'holder_chg_pct' THEN (ABS(value) >= 5 OR ABS(aux) >= 10)
             WHEN 'qty_chg_pct' THEN ABS(value) >= 5
             WHEN 'hhi_chg' THEN ABS(value) >= 50
             WHEN 'top10_chg_pp' THEN ABS(value) >= 1
             ELSE FALSE
           END AS materiality_ok
    FROM scored
),
checked AS (
    SELECT *,
           (value > mx OR value < mn) AS outside_range,
           ABS((value - med) / scale) AS abs_z
    FROM evaluated
    WHERE z IS NOT NULL
),
qualified AS (
    SELECT *
    FROM checked
    WHERE outside_range
      AND materiality_ok
      AND abs_z >= {Z_ANOMALY_MULTI}
),
grouped AS (
    SELECT isin,
           MAX(company_name) AS company_name,
           benpos_date,
           window_weeks,
           COUNT(*) AS qual_count,
           COUNT(*) FILTER (WHERE abs_z >= {Z_ANOMALY_SINGLE}) AS strong_count,
           MAX(abs_z) AS max_abs_z,
           string_agg(
             CASE metric_name
               WHEN 'holder_chg_pct' THEN 'holder count change'
               WHEN 'qty_chg_pct' THEN 'total quantity change'
               WHEN 'hhi_chg' THEN 'HHI change'
               WHEN 'top10_chg_pp' THEN 'top-10 share change'
               ELSE metric_name
             END
             || ' ' || printf('%.2f', value)
             || CASE metric_name
                  WHEN 'holder_chg_pct' THEN '%'
                  WHEN 'qty_chg_pct' THEN '%'
                  WHEN 'top10_chg_pp' THEN ' pp'
                  ELSE ''
                END
             || ' (z=' || printf('%.2f', z) || ')',
             '; '
           ) AS summary
    FROM qualified
    GROUP BY isin, benpos_date, window_weeks
),
flagged AS (
    SELECT *
    FROM grouped
    WHERE qual_count >= 2 OR strong_count >= 1
),
strongest AS (
    SELECT q.*,
           ROW_NUMBER() OVER (
             PARTITION BY q.isin, q.benpos_date, q.window_weeks
             ORDER BY q.abs_z DESC, q.metric_name
           ) AS rn
    FROM qualified q
    JOIN flagged f
      ON f.isin = q.isin
     AND f.benpos_date = q.benpos_date
     AND f.window_weeks = q.window_weeks
),
detail_rows AS (
    SELECT f.isin,
           f.benpos_date,
           f.window_weeks,
           CAST(to_json(list(STRUCT_PACK(
             metric_name := c.metric_name,
             value := c.value,
             z := c.z,
             median := c.med,
             scale := c.scale,
             sample_size := c.n,
             prior_min := c.mn,
             prior_max := c.mx,
             outside_range := c.outside_range,
             materiality_ok := c.materiality_ok,
             qualified := c.outside_range AND c.materiality_ok
                          AND c.abs_z >= {Z_ANOMALY_MULTI}
           ))) AS VARCHAR) AS details
    FROM flagged f
    JOIN checked c
      ON c.isin = f.isin
     AND c.benpos_date = f.benpos_date
     AND c.window_weeks = f.window_weeks
    GROUP BY f.isin, f.benpos_date, f.window_weeks
)
SELECT f.benpos_date,
       f.isin,
       f.company_name,
       'company_anomaly' AS signal_type,
       CASE WHEN f.max_abs_z >= 6 THEN 'high'
            WHEN f.max_abs_z >= {Z_ANOMALY_SINGLE} THEN 'medium'
            ELSE 'low' END AS severity,
       CAST(f.max_abs_z AS DOUBLE) AS score,
       f.window_weeks,
       s.metric_name,
       CAST(s.value AS DOUBLE) AS metric_value,
       CAST(s.med AS DOUBLE) AS baseline_median,
       CAST(s.scale AS DOUBLE) AS baseline_scale,
       CAST(s.n AS INTEGER) AS baseline_sample_size,
       CAST(CASE WHEN f.qual_count >= 2 THEN {Z_ANOMALY_MULTI}
                 ELSE {Z_ANOMALY_SINGLE} END AS DOUBLE) AS threshold,
       CAST(NULL AS DATE) AS baseline_date,
       CAST(NULL AS VARCHAR) AS related_isin,
       CAST(NULL AS VARCHAR) AS related_company_name,
       d.details,
       'Unusual ownership change vs trailing ' || f.window_weeks
         || ' observations: ' || f.summary
         || '. Trigger: >=2 metrics |z|>=' || {Z_ANOMALY_MULTI}
         || ' or one |z|>=' || {Z_ANOMALY_SINGLE}
         || '; outside prior min/max and materiality floors required.'
         AS explanation
FROM flagged f
JOIN strongest s
  ON s.isin = f.isin
 AND s.benpos_date = f.benpos_date
 AND s.window_weeks = f.window_weeks
 AND s.rn = 1
JOIN detail_rows d
  ON d.isin = f.isin
 AND d.benpos_date = f.benpos_date
 AND d.window_weeks = f.window_weeks
"""


# Entry / exit clusters: prior_entries / prior_exits compared with the
# company's trailing observed snapshots. Positive spikes only.
CLUSTER_FLOW_SQL = f"""
WITH base AS (
    SELECT benpos_date, isin, company_name,
           CAST(prior_entries AS DOUBLE) AS value,
           'unusual_entry_cluster' AS signal_type,
           'prior_entries' AS metric_name,
           'entries' AS unit
    FROM company_ownership
    WHERE prior_entries IS NOT NULL
    UNION ALL
    SELECT benpos_date, isin, company_name,
           CAST(prior_exits AS DOUBLE) AS value,
           'unusual_exit_cluster' AS signal_type,
           'prior_exits' AS metric_name,
           'exits' AS unit
    FROM company_ownership
    WHERE prior_exits IS NOT NULL
),
stats AS (
    SELECT b.*,
           w.window_weeks,
           median(b.value) OVER pw AS med,
           mad(b.value) OVER pw AS mad,
           min(b.value) OVER pw AS mn,
           max(b.value) OVER pw AS mx,
           count(b.value) OVER pw AS n
    FROM base b
    CROSS JOIN {_windows_from(BASELINE_WINDOWS)}
    WINDOW pw AS (
        PARTITION BY b.isin, b.signal_type, w.window_weeks
        ORDER BY b.benpos_date
        ROWS BETWEEN w.window_weeks PRECEDING AND 1 PRECEDING
    )
),
scored AS (
    SELECT *,
           GREATEST(1.4826 * COALESCE(mad, 0), 1.0) AS scale
    FROM stats
),
final AS (
    SELECT *,
           (value - med) / scale AS z
    FROM scored
)
SELECT benpos_date,
       isin,
       company_name,
       signal_type,
       CASE WHEN z >= 6 THEN 'high'
            WHEN z >= 4.5 THEN 'medium'
            ELSE 'low' END AS severity,
       CAST(z AS DOUBLE) AS score,
       window_weeks,
       metric_name,
       CAST(value AS DOUBLE) AS metric_value,
       CAST(med AS DOUBLE) AS baseline_median,
       CAST(scale AS DOUBLE) AS baseline_scale,
       CAST(n AS INTEGER) AS baseline_sample_size,
       CAST({Z_STAT} AS DOUBLE) AS threshold,
       CAST(NULL AS DATE) AS baseline_date,
       CAST(NULL AS VARCHAR) AS related_isin,
       CAST(NULL AS VARCHAR) AS related_company_name,
       CAST(to_json(STRUCT_PACK(
         prior_min := mn,
         prior_max := mx,
         z := z
       )) AS VARCHAR) AS details,
       'Unusual ' || unit || ' cluster: ' || CAST(CAST(value AS INTEGER) AS VARCHAR)
         || ' ' || unit || ' vs trailing ' || window_weeks
         || ' observations (median ' || printf('%.1f', med)
         || ', scale ' || printf('%.2f', scale)
         || ', prior max ' || CAST(CAST(mx AS INTEGER) AS VARCHAR)
         || '; z=' || printf('%.2f', z) || '); floor >= {MIN_ENTRY_EXIT} '
         || unit || '.' AS explanation
FROM final
WHERE n >= {MIN_OBSERVATIONS}
  AND z >= {Z_STAT}
  AND value >= {MIN_ENTRY_EXIT}
  AND value > mx
"""


# Emerging ownership cluster: target-company entrants (active now with
# run_start_date after the baseline date) who also held one seed company at
# baseline. One row per target/date/window using the strongest seed.
CLUSTER_PREP_SQL = f"""
CREATE OR REPLACE TEMP TABLE sig_obs_dates AS
SELECT CAST(benpos_date AS DATE) AS d,
       ROW_NUMBER() OVER (ORDER BY benpos_date) AS rn
FROM (SELECT DISTINCT CAST(benpos_date AS DATE) AS benpos_date FROM holdings_snapshot);

CREATE OR REPLACE TEMP TABLE sig_seed_holders AS
SELECT CAST(benpos_date AS DATE) AS benpos_date,
       isin,
       MAX(company_name) AS company_name,
       CAST(COUNT(*) AS INTEGER) AS active_holders
FROM holdings_snapshot
WHERE is_active = TRUE
  AND qty_adj > 0
GROUP BY 1, 2;

CREATE OR REPLACE TEMP TABLE sig_cluster_windows AS
SELECT d.d AS target_date,
       w.window_weeks,
       (SELECT MAX(b.d) FROM sig_obs_dates b
        WHERE b.d <= d.d - (w.window_weeks * 7)) AS baseline_date
FROM sig_obs_dates d
CROSS JOIN {_windows_from(CLUSTER_WINDOWS)}
WHERE (SELECT MAX(b.d) FROM sig_obs_dates b
       WHERE b.d <= d.d - (w.window_weeks * 7)) IS NOT NULL;

CREATE OR REPLACE TEMP TABLE sig_cluster_entrants AS
SELECT cw.target_date,
       cw.window_weeks,
       cw.baseline_date,
       h.isin AS target_isin,
       h.company_name AS target_company_name,
       h.investor_key,
       h.holder
FROM sig_cluster_windows cw
JOIN holdings_snapshot h
  ON CAST(h.benpos_date AS DATE) = cw.target_date
 AND h.is_active = TRUE
 AND h.qty_adj > 0
 AND h.run_start_date > cw.baseline_date;

CREATE OR REPLACE TEMP TABLE sig_cluster_seed_overlaps AS
SELECT e.target_date,
       e.target_isin,
       MAX(e.target_company_name) AS target_company_name,
       e.window_weeks,
       e.baseline_date,
       b.isin AS seed_isin,
       MAX(sh.company_name) AS seed_company_name,
       MAX(sh.active_holders) AS seed_baseline_holders,
       COUNT(DISTINCT e.investor_key) AS overlap_count
FROM sig_cluster_entrants e
JOIN holdings_snapshot b
  ON CAST(b.benpos_date AS DATE) = e.baseline_date
 AND b.investor_key = e.investor_key
 AND b.is_active = TRUE
 AND b.qty_adj > 0
 AND b.isin <> e.target_isin
JOIN sig_seed_holders sh
  ON sh.benpos_date = e.baseline_date
 AND sh.isin = b.isin
WHERE sh.active_holders >= {MIN_SEED_HOLDERS}
GROUP BY e.target_date, e.target_isin, e.window_weeks, e.baseline_date, b.isin
HAVING COUNT(DISTINCT e.investor_key) >= {MIN_CLUSTER_OVERLAP};

CREATE OR REPLACE TEMP TABLE sig_cluster_entrant_counts AS
SELECT target_date, target_isin, window_weeks,
       CAST(COUNT(*) AS INTEGER) AS entrant_count
FROM sig_cluster_entrants
GROUP BY 1, 2, 3;

CREATE OR REPLACE TEMP TABLE sig_cluster_strongest AS
SELECT *,
       ROW_NUMBER() OVER (
         PARTITION BY target_date, target_isin, window_weeks
         ORDER BY overlap_count DESC, seed_baseline_holders DESC, seed_isin ASC
       ) AS rn
FROM sig_cluster_seed_overlaps
"""


CLUSTER_SIGNALS_SQL = """
SELECT s.target_date AS benpos_date,
       s.target_isin AS isin,
       s.target_company_name AS company_name,
       'emerging_ownership_cluster' AS signal_type,
       CASE WHEN s.overlap_count >= 10 THEN 'high'
            WHEN s.overlap_count >= 5 THEN 'medium'
            ELSE 'low' END AS severity,
       CAST(s.overlap_count AS DOUBLE) AS score,
       s.window_weeks,
       'overlap_entrants' AS metric_name,
       CAST(s.overlap_count AS DOUBLE) AS metric_value,
       CAST(NULL AS DOUBLE) AS baseline_median,
       CAST(NULL AS DOUBLE) AS baseline_scale,
       CAST(s.seed_baseline_holders AS INTEGER) AS baseline_sample_size,
       CAST(3.0 AS DOUBLE) AS threshold,
       s.baseline_date,
       s.seed_isin AS related_isin,
       s.seed_company_name AS related_company_name,
       CAST(to_json(STRUCT_PACK(
         entrant_count := ec.entrant_count,
         overlap_count := s.overlap_count,
         seed_baseline_holders := s.seed_baseline_holders
       )) AS VARCHAR) AS details,
       CAST(s.overlap_count AS VARCHAR) || ' of ' || CAST(ec.entrant_count AS VARCHAR)
         || ' target-company entrants also held '
         || COALESCE(s.seed_company_name, s.seed_isin)
         || ' at baseline ' || CAST(s.baseline_date AS VARCHAR)
         || ' (seed had ' || CAST(s.seed_baseline_holders AS VARCHAR)
         || ' active holders).' AS explanation
FROM sig_cluster_strongest s
JOIN sig_cluster_entrant_counts ec
  ON ec.target_date = s.target_date
 AND ec.target_isin = s.target_isin
 AND ec.window_weeks = s.window_weeks
WHERE s.rn = 1
"""


CLUSTER_MEMBERS_SQL = """
SELECT e.target_date AS benpos_date,
       e.target_isin AS isin,
       MAX(e.target_company_name) AS company_name,
       'emerging_ownership_cluster' AS signal_type,
       e.window_weeks,
       e.baseline_date,
       e.investor_key,
       MAX(e.holder) AS holder,
       s.seed_isin,
       s.seed_company_name,
       CAST(s.seed_baseline_holders AS INTEGER) AS seed_baseline_holders
FROM sig_cluster_entrants e
JOIN sig_cluster_strongest s
  ON s.rn = 1
 AND s.target_date = e.target_date
 AND s.target_isin = e.target_isin
 AND s.window_weeks = e.window_weeks
JOIN holdings_snapshot b
  ON CAST(b.benpos_date AS DATE) = e.baseline_date
 AND b.investor_key = e.investor_key
 AND b.is_active = TRUE
 AND b.qty_adj > 0
 AND b.isin = s.seed_isin
GROUP BY e.target_date, e.target_isin, e.window_weeks, e.baseline_date,
         e.investor_key, s.seed_isin, s.seed_company_name, s.seed_baseline_holders
"""


# Persistent accumulator / reducer: existing per-investor-company streaks.
# Rows are emitted at the minimum threshold (4); the API filters minStreak.
# run_start_date is the start of the current streak (the row where the streak
# counter is 1), not the original holding run start.
PERSISTENT_SIGNALS_SQL = f"""
WITH active AS (
    SELECT *,
           ROW_NUMBER() OVER (
             PARTITION BY investor_key, isin ORDER BY benpos_date
           ) AS rn
    FROM holdings_snapshot
    WHERE is_active = TRUE
      AND qty_adj > 0
),
with_start AS (
    SELECT a.*,
           COALESCE(sa.benpos_date, a.run_start_date) AS accum_start_date,
           COALESCE(sr.benpos_date, a.run_start_date) AS reduce_start_date
    FROM active a
    LEFT JOIN active sa
      ON a.accum_streak >= {MIN_STREAK}
     AND sa.investor_key = a.investor_key
     AND sa.isin = a.isin
     AND sa.rn = a.rn - a.accum_streak + 1
    LEFT JOIN active sr
      ON a.reduce_streak >= {MIN_STREAK}
     AND sr.investor_key = a.investor_key
     AND sr.isin = a.isin
     AND sr.rn = a.rn - a.reduce_streak + 1
    WHERE a.accum_streak >= {MIN_STREAK}
       OR a.reduce_streak >= {MIN_STREAK}
)
SELECT CAST(benpos_date AS DATE) AS benpos_date,
       investor_key,
       holder,
       'persistent_accumulator' AS signal_type,
       CASE WHEN accum_streak >= 12 THEN 'high'
            WHEN accum_streak >= 8 THEN 'medium'
            ELSE 'low' END AS severity,
       CAST(accum_streak AS DOUBLE) AS score,
       CAST(NULL AS INTEGER) AS window_weeks,
       'accum_streak' AS metric_name,
       CAST(accum_streak AS DOUBLE) AS metric_value,
       CAST(NULL AS DOUBLE) AS baseline_median,
       CAST(NULL AS DOUBLE) AS baseline_scale,
       CAST(NULL AS INTEGER) AS baseline_sample_size,
       CAST({MIN_STREAK} AS DOUBLE) AS threshold,
       isin,
       company_name,
       CAST(accum_streak AS INTEGER) AS streak_length,
       CAST(accum_start_date AS DATE) AS run_start_date,
       CAST(qty_adj AS DOUBLE) AS current_qty,
       CAST(delta_qty_adj AS DOUBLE) AS delta_qty_adj,
       CAST(NULL AS VARCHAR) AS details,
       'Accumulating for ' || CAST(accum_streak AS VARCHAR)
         || ' consecutive observed periods since '
         || CAST(accum_start_date AS VARCHAR)
         || '; current qty ' || printf('%.2f', qty_adj)
         || ', latest delta '
         || COALESCE(printf('%.2f', delta_qty_adj), '—')
         || '.' AS explanation
FROM with_start
WHERE accum_streak >= {MIN_STREAK}
UNION ALL
SELECT CAST(benpos_date AS DATE) AS benpos_date,
       investor_key,
       holder,
       'persistent_reducer' AS signal_type,
       CASE WHEN reduce_streak >= 12 THEN 'high'
            WHEN reduce_streak >= 8 THEN 'medium'
            ELSE 'low' END AS severity,
       CAST(reduce_streak AS DOUBLE) AS score,
       CAST(NULL AS INTEGER) AS window_weeks,
       'reduce_streak' AS metric_name,
       CAST(reduce_streak AS DOUBLE) AS metric_value,
       CAST(NULL AS DOUBLE) AS baseline_median,
       CAST(NULL AS DOUBLE) AS baseline_scale,
       CAST(NULL AS INTEGER) AS baseline_sample_size,
       CAST({MIN_STREAK} AS DOUBLE) AS threshold,
       isin,
       company_name,
       CAST(reduce_streak AS INTEGER) AS streak_length,
       CAST(reduce_start_date AS DATE) AS run_start_date,
       CAST(qty_adj AS DOUBLE) AS current_qty,
       CAST(delta_qty_adj AS DOUBLE) AS delta_qty_adj,
       CAST(NULL AS VARCHAR) AS details,
       'Reducing for ' || CAST(reduce_streak AS VARCHAR)
         || ' consecutive observed periods since '
         || CAST(reduce_start_date AS VARCHAR)
         || '; current qty ' || printf('%.2f', qty_adj)
         || ', latest delta '
         || COALESCE(printf('%.2f', delta_qty_adj), '—')
         || '.' AS explanation
FROM with_start
WHERE reduce_streak >= {MIN_STREAK}
"""


# Investor activity spike: portfolio activity count per observed pair
# (entries + exits + increases + reductions) compared with the investor's
# trailing observed pairs. Candidate-based so the cross join stays bounded.
ACTIVITY_PREP_SQL = f"""
CREATE OR REPLACE TEMP TABLE sig_obs_dates AS
SELECT CAST(benpos_date AS DATE) AS d,
       ROW_NUMBER() OVER (ORDER BY benpos_date) AS rn
FROM (SELECT DISTINCT CAST(benpos_date AS DATE) AS benpos_date FROM holdings_snapshot);

CREATE OR REPLACE TEMP TABLE sig_pairs AS
SELECT p.d AS from_date,
       d.d AS to_date,
       ROW_NUMBER() OVER (ORDER BY d.rn) AS pair_seq
FROM sig_obs_dates d
JOIN sig_obs_dates p ON p.rn = d.rn - 1;

CREATE OR REPLACE TEMP TABLE sig_activity_candidates AS
SELECT CAST(to_date AS DATE) AS to_date,
       investor_key,
       CAST(COUNT(*) AS BIGINT) AS activity_count
FROM holdings_movements
GROUP BY 1, 2
HAVING COUNT(*) >= {MIN_ACTIVITY};

CREATE OR REPLACE TEMP TABLE sig_candidate_keys AS
SELECT DISTINCT investor_key FROM sig_activity_candidates;

CREATE OR REPLACE TEMP TABLE sig_activity_all AS
SELECT CAST(m.to_date AS DATE) AS to_date,
       m.investor_key,
       MAX(m.holder) AS holder,
       CAST(COUNT(*) AS BIGINT) AS activity_count,
       CAST(COUNT(*) FILTER (WHERE m.status IN ('NEW', 'REENTERED')) AS BIGINT) AS entries,
       CAST(COUNT(*) FILTER (WHERE m.status = 'EXIT') AS BIGINT) AS exits,
       CAST(COUNT(*) FILTER (WHERE m.status = 'ACCUMULATION') AS BIGINT) AS increases,
       CAST(COUNT(*) FILTER (WHERE m.status = 'REDUCTION') AS BIGINT) AS reductions
FROM holdings_movements m
JOIN sig_candidate_keys k USING (investor_key)
GROUP BY 1, 2;

CREATE OR REPLACE TEMP TABLE sig_investor_observed AS
SELECT DISTINCT CAST(h.benpos_date AS DATE) AS d,
       h.investor_key
FROM holdings_snapshot h
JOIN sig_candidate_keys k USING (investor_key);

CREATE OR REPLACE TEMP TABLE sig_investor_pairs AS
SELECT DISTINCT p.pair_seq,
       p.from_date,
       p.to_date,
       o.investor_key
FROM sig_pairs p
JOIN sig_investor_observed o
  ON o.d IN (p.from_date, p.to_date);

CREATE OR REPLACE TEMP TABLE sig_candidates AS
SELECT a.to_date,
       a.investor_key,
       a.holder,
       a.activity_count,
       a.entries,
       a.exits,
       a.increases,
       a.reductions,
       p.pair_seq
FROM sig_activity_all a
JOIN sig_activity_candidates c
  ON c.to_date = a.to_date
 AND c.investor_key = a.investor_key
JOIN sig_pairs p ON p.to_date = a.to_date;

CREATE OR REPLACE TEMP TABLE sig_activity_baseline AS
WITH ranked AS (
    SELECT c.to_date AS current_to_date,
           c.investor_key,
           w.window_weeks,
           op.to_date AS prior_to_date,
           ROW_NUMBER() OVER (
             PARTITION BY c.investor_key, c.to_date, w.window_weeks
             ORDER BY op.pair_seq DESC
           ) AS rn
    FROM sig_candidates c
    CROSS JOIN {_windows_from(BASELINE_WINDOWS)}
    JOIN sig_investor_pairs op
      ON op.investor_key = c.investor_key
     AND op.pair_seq < c.pair_seq
)
SELECT r.current_to_date,
       r.investor_key,
       r.window_weeks,
       COALESCE(a.activity_count, 0) AS prior_activity
FROM ranked r
LEFT JOIN sig_activity_all a
  ON a.investor_key = r.investor_key
 AND a.to_date = r.prior_to_date
WHERE r.rn <= r.window_weeks;

CREATE OR REPLACE TEMP TABLE sig_activity_stats AS
SELECT current_to_date,
       investor_key,
       window_weeks,
       CAST(COUNT(*) AS INTEGER) AS sample_size,
       median(prior_activity) AS med,
       mad(prior_activity) AS mad,
       min(prior_activity) AS mn,
       max(prior_activity) AS mx
FROM sig_activity_baseline
GROUP BY 1, 2, 3
"""


ACTIVITY_SIGNALS_SQL = f"""
WITH scored AS (
    SELECT c.to_date,
           c.investor_key,
           c.holder,
           c.activity_count,
           c.entries,
           c.exits,
           c.increases,
           c.reductions,
           s.window_weeks,
           s.sample_size,
           s.med,
           s.mad,
           s.mn,
           s.mx,
           GREATEST(1.4826 * COALESCE(s.mad, 0), 1.0) AS scale
    FROM sig_candidates c
    JOIN sig_activity_stats s
      ON s.current_to_date = c.to_date
     AND s.investor_key = c.investor_key
)
SELECT to_date AS benpos_date,
       investor_key,
       holder,
       'investor_activity_spike' AS signal_type,
       CASE WHEN z >= 6 THEN 'high'
            WHEN z >= 4.5 THEN 'medium'
            ELSE 'low' END AS severity,
       CAST(z AS DOUBLE) AS score,
       window_weeks,
       'activity_count' AS metric_name,
       CAST(activity_count AS DOUBLE) AS metric_value,
       CAST(med AS DOUBLE) AS baseline_median,
       CAST(scale AS DOUBLE) AS baseline_scale,
       CAST(sample_size AS INTEGER) AS baseline_sample_size,
       CAST({Z_STAT} AS DOUBLE) AS threshold,
       CAST(NULL AS VARCHAR) AS isin,
       CAST(NULL AS VARCHAR) AS company_name,
       CAST(NULL AS INTEGER) AS streak_length,
       CAST(NULL AS DATE) AS run_start_date,
       CAST(NULL AS DOUBLE) AS current_qty,
       CAST(NULL AS DOUBLE) AS delta_qty_adj,
       CAST(to_json(STRUCT_PACK(
         entries := entries,
         exits := exits,
         increases := increases,
         reductions := reductions,
         prior_min := mn,
         prior_max := mx,
         z := z
       )) AS VARCHAR) AS details,
       'Portfolio activity ' || CAST(activity_count AS VARCHAR)
         || ' changes (' || CAST(entries AS VARCHAR) || ' entries, '
         || CAST(exits AS VARCHAR) || ' exits, '
         || CAST(increases AS VARCHAR) || ' increases, '
         || CAST(reductions AS VARCHAR) || ' reductions) vs trailing '
         || CAST(window_weeks AS VARCHAR) || ' observed pairs (median '
         || printf('%.1f', med) || ', prior max ' || CAST(mx AS VARCHAR)
         || '; z=' || printf('%.2f', z) || '); floor >= {MIN_ACTIVITY} changes.'
         AS explanation
FROM (
    SELECT *,
           (activity_count - med) / scale AS z
    FROM scored
) zs
WHERE sample_size >= {MIN_OBSERVATIONS}
  AND activity_count >= {MIN_ACTIVITY}
  AND activity_count > mx
  AND (activity_count - med) / scale >= {Z_STAT}
"""


def _copy(con, root: Path, table: str) -> int:
    abs_root = root.resolve().as_posix()
    con.execute(
        f"COPY (SELECT * FROM {table}) TO "
        f"'{abs_root}/{table}.parquet' (FORMAT PARQUET)"
    )
    return int(con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0])


def build_signals(con, root: Path) -> dict:
    """Build sparse company_signals, investor_signals and signal_members."""
    con.execute(COMPANY_SIGNALS_DDL)
    con.execute(f"INSERT INTO company_signals {COMPANY_ANOMALY_SQL}")
    con.execute(f"INSERT INTO company_signals {CLUSTER_FLOW_SQL}")

    con.execute(CLUSTER_PREP_SQL)
    con.execute(f"INSERT INTO company_signals {CLUSTER_SIGNALS_SQL}")

    con.execute(INVESTOR_SIGNALS_DDL)
    con.execute(f"INSERT INTO investor_signals {PERSISTENT_SIGNALS_SQL}")

    con.execute(ACTIVITY_PREP_SQL)
    con.execute(f"INSERT INTO investor_signals {ACTIVITY_SIGNALS_SQL}")

    con.execute(SIGNAL_MEMBERS_DDL)
    con.execute(f"INSERT INTO signal_members {CLUSTER_MEMBERS_SQL}")

    return {
        "company_signals": _copy(con, root, "company_signals"),
        "investor_signals": _copy(con, root, "investor_signals"),
        "signal_members": _copy(con, root, "signal_members"),
    }
