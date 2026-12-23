# BENPOS Preprocessing Pipeline

Parses weekly NSDL (`##`, 84 fields + `01` trailer) and CDSL (`~`, 104 fields, no header)
BENPOS files into partitioned Parquet. Pandas + Numpy (+ PyArrow for Parquet).

## Layout

- `data/` — raw weekly drops (any filenames; depository auto-detected by content)
- `data/ca/` — corporate-action CSVs (BSE format); `ingest` uses the newest one
- `scripts/` — S3 uploader (`upload-to-s3.cmd`) for the archive of record
- `guides/Guide.md` — uploader usage, IAM policy, Task Scheduler, archive layout
- `src/benpos/` — package: `parsers` (chunked) · `schema` (column maps) · `normalize`
  (types) · `keys` (investor_key) · `validate` (flags + trailer checks) ·
  `privacy` (safe-variant masking) · `db` (DuckDB layer) ·
  `pipeline` (orchestration + manifest) · `cli`
- `processed/` — output, Hive-partitioned, append-only (never overwrite):
  `processed/benpos_date=YYYY-MM-DD/isin=INExxx/depository={nsdl,cdsl}_{full,unified}.parquet`
- `processed/_manifest.csv` — idempotency log (source_file, md5, isin, date, rows)
- `processed/validation_report.csv` — one row per file: rows, clean/flagged counts,
  per-flag counts, NSDL `01` trailer reconciliation (`trailer_count/trailer_qty`
  vs parsed, `count_match/qty_match`)
- `processed/benpos.duckdb` — query layer for the Python CLI (`stats` command):
  `holdings` / `holdings_safe` / `holdings_display` / `position_detail` views,
  `manifest` / `file_validation` views, `company_stats` table
- `processed/company_stats.csv`, `company_ownership.parquet`, `company_signals.parquet`,
  `investor_signals.parquet`, `signal_members.parquet`, `ca_events.csv`,
  `ca_snapshot_factors.csv` — flat exports refreshed by every `build-db`, so
  file-less readers never touch the `.duckdb` file and rebuilds can't collide
  with browsing
- `processed/holdings_snapshot/benpos_date=YYYY-MM-DD/data.parquet` — one row
  per `investor_key + isin + date` with raw/CA-adjusted qty, run start,
  duration, re-entry count and streaks; powers any-date comparison
- `processed/holdings_movements/from_date=.../to_date=.../` — per consecutive
  observed company pair: `movements.parquet` (changed rows only),
  `company_summary.parquet` (company-level summary, built for the follow-up
  `/companies` work), `rotation.parquet` (investor observed rotation). Incremental:
  only missing pairs and pairs whose `to_date` was rebuilt; `build-db --force`
  rebuilds all

## Run

```powershell
$env:PYTHONPATH='src'
pip install -r requirements.txt
# parse raw files (default = process):
python -m benpos --input data --output processed
# with company names + CSV output alongside Parquet:
python -m benpos process --input data --output processed --company-map company_map.csv --emit both
# --emit parquet (default) | csv | both ;  --force reprocesses files already in _manifest.csv
# build query layer (views + company_stats + movement snapshots/pairs):
python -m benpos build-db --output processed
# rebuild every movement snapshot and pair from scratch:
python -m benpos build-db --output processed --force
# if the desk is open in a browser, the writer backs off instead of dying:
python -m benpos build-db --output processed --wait 120
# one-shot for the scheduler: parse, then rebuild the db only if a drop was new
python -m benpos ingest --input data --output processed --company-map company_map.csv
# with corporate actions (BSE-format CSV; needs security_code in company_map.csv):
python -m benpos build-db --output processed --ca Corporate_Actions.csv --company-map company_map.csv
# inspect a company:
python -m benpos stats --output processed --isin INE039C01032 [--date 2026-07-17 --top 10]
```

## Frontend (`frontend/`)

Next.js 16 + TypeScript + Tailwind + Recharts, shadcn-style UI
(`components/ui/`, cva + tailwind-merge + lucide) in a paper/ink
command-desk theme (numbered sections, tone metric cards, company cards).
API routes + pages query **in-memory DuckDB over Parquet/CSV views**
(`lib/views.ts`, same definitions as the Python layer) via
`@duckdb/node-api` (the legacy `duckdb` npm package segfaults on Win/x64 —
do not use it). The frontend never opens `benpos.duckdb`, so `build-db`
rebuilds run cleanly mid-browsing. Connection pool (max 4, `BENPOS_POOL`)
+ 5-min TTL cache bust on every successful ingest. Native bindings stay
external in `next.config.ts`.

```powershell
cd frontend
npm install
npm run dev      # http://localhost:3000
```

Pages: `/companies`, `/companies/[isin]` (360°: stats, depo mix,
concentration, top holders, quality strip), `/shareholders` (masked-name
search: full name `TRIVEDI` matches `T…I`), `/shareholders/[key]` (360°
profile + portfolio), `/leaders` (portfolio-breadth ranking),
`/holdings` (investor-company screener: search, multi-select company/sector/
state/depository/validation/confidence/key-type, qty + breadth ranges, latest
snapshot, aggregated per `investor_key + isin`),
`/movements` (Positions + Rotation tabs: date-pair comparison on CA-adjusted
qty, entries/exits/re-entry, duration, streaks, material-change thresholds,
include-unchanged toggle, observed portfolio rotation),
`/networks` (Companies / Investors / Graph: observed binary holder overlap,
similar companies, common holders for 2–10 companies, breadth screen, similar
investors, bounded seed-based clusters, and a 1–3 hop investor-company graph
with click-to-expand),
`/ownership` (Universe / Company tabs: active-holder concentration HHI/Gini,
top-10/25/50/100 shares and window changes, holder-quantity percentiles,
broadening/consolidation vs a prior observed snapshot, endpoint churn,
4/12/26/52-week retention cohorts, long-term holder mix, and depository-mix
history; confidence and key-type filters constrain every calculation),
`/signals` (Companies / Investors tabs: precomputed unusual activity signals —
company anomaly, unusual entry/exit cluster, emerging ownership cluster;
persistent accumulator/reducer, investor activity spike — with date/type/
severity/window/min-streak/search filters, sorting, pagination, and an
explainable detail panel showing observed vs baseline median/scale/sample,
threshold, score, severity and cluster members),
`/history` (Timeline / Compare / Replay / Pattern Search tabs:
observed company and investor timelines with metric line chart and
selected-date holder/position lookup, any-date company universe comparison
with holder-set drilldown and investor portfolio diff, bounded seed-based
network replay stepping observed frames with diff vs previous frame, and
reference-based historical pattern search over company-date change vectors;
single-snapshot datasets show the observed point and explanatory empty
states for multi-date tabs),
`/watchlists` (Companies / Shareholders / Investor Groups / Activity tabs:
server-side shared watchlist workspace with add/remove controls on the page and
on company/investor profiles, named investor cohorts with member activity and
company-overlap drilldowns, latest observed snapshot monitoring with prior-snapshot
deltas and movement alerts including ±10% material flag, missing entities shown as
not observed on the latest date with last observed date and exit flag when observed
on the previous snapshot, and latest-date signals as separate alert badges;
single-snapshot datasets show current status and explanatory no-prior-snapshot
states),
`/feed` (Intelligence Feed: ranked weekly importance feed across the full
universe using consecutive observed snapshot pairs only, mixed company/investor
cards with transparent 0–100 factor breakdowns, Top 5 strip, kind/signal
type/severity/search filters, pagination, and a cross-link callout to Networks
preserving the current observed date; single-snapshot datasets show an
explanatory empty state and leave latest-date signals on `/signals`),
`/ingestion` (read-only archive status: S3 ↔ manifest join, CA section, one
**Ingest now** button with a live log — drops arrive by copying into `data/`,
not through the browser).
API: `/api/companies`, `/api/companies/[isin]` (+ `/holders`),
`/api/shareholders/search?q=`, `/api/shareholders/[key]` (+ `/positions`),
`/api/leaders`, `/api/holdings`, `/api/movements`, `/api/networks` (single GET
endpoint with `view=overlap|similar|common|breadth|investor-similar|company-clusters|shareholder-clusters|graph|graph-expand|company-search|investor-search`),
`/api/ownership` (single GET endpoint with
`view=universe|company|company-search`),
`/api/signals` (single GET endpoint with
`view=companies|investors|cluster-members`; filters `date`, `type`, `severity`,
`window`, `minStreak`, `q`, `sort`, `dir`, `page`, `pageSize`),
`/api/history` (single GET endpoint with
`view=dates|timeline-company|timeline-investor|company-holders|investor-positions|compare-companies|compare-company|compare-investor|pattern-search|replay-frame`;
filters `date`, `from`, `to`, `company`, `investor`, `q`, `change`, `sort`,
`dir`, `page`, `pageSize`, `seedType`, `seed`),
`/api/watchlists` (GET single endpoint with
`view=overview|companies|shareholders|groups|group|activity|store`;
POST/PATCH/DELETE action-based mutations `add-company`, `remove-company`,
`add-investor`, `remove-investor`, `create-group`, `rename-group`,
`delete-group`, `add-group-member`, `remove-group-member`),
`/api/feed` (single GET endpoint; filters `from`, `to`, `kind`, `type`,
`severity`, `q`, `page`, `pageSize`),
`/api/ingestion/archive`, `/api/ingestion/ingest`.
UI reads `holdings_display`
(real holder names; PAN / account / phone / email suppressed to
presence-flags and masked suffixes) plus `position_detail`
(second holder, DOB, status/category/type, bank + branch + MICR/IFSC,
full address, pledged/free/bucket split, source file + row). States normalized in `lib/geo.ts`
(NSDL census codes + CDSL alias map → canonical / Outside India / Unknown).

## Deploy

- **Azure Container Apps (recommended, whole project)**: see `deploy/ACA.md` —
  single image (`Dockerfile`), Azure Files at `/mnt/share`, one replica,
  `deploy/compose.yml` rehearses it locally.
- **Vercel + MotherDuck (UI only, optional)**:

`Vercel (UI + API)` → `MotherDuck (hosted DuckDB)`. The desk stays the primary
reader; S3 is the permanent archive of record, never the serving layer.

```
desk: data/*.txt + data/ca/*.csv
        |
        |  python -m benpos ingest            (manifest skips unchanged md5)
        v
   processed/ ------------------------------> Next.js (local, no DATA_SOURCE)
        |
        |  scripts\upload-to-s3.cmd           (skips objects that already exist)
        v
   s3://benpos-bucket/raw-data/ -------------> /ingestion status page
        |                                       (read-only key, S3 <-> manifest)
        |  .github/workflows/ingest.yml (manual replay)
        v
   cloud_ingest.py -> process -> build-db -> md:benpos -> Vercel (optional)
```

1. **Desk (primary)**: two independent Task Scheduler jobs, both idempotent —
   `python -m benpos ingest --input data --output processed --company-map
   company_map.csv` every 15 min (rebuilds the db only when a drop was added)
   and `scripts\upload-to-s3.cmd` every 15 min. Order does not matter.
2. **Archive**: `raw-data/` mirrors `data/` (relative paths preserved),
   `raw-data/ca/` holds the corporate-action CSVs. Nothing is ever deleted from
   the bucket — that is what makes a replay possible.
3. **Replay** (`ingest.yml`, manual): downloads the whole prefix into an empty
   `work/`, reparses everything, rebuilds the DuckDB store and — when a token is
   configured — publishes to MotherDuck. Actions secrets: `S3_BUCKET`,
   `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `MOTHERDUCK_TOKEN`,
   `MD_DATABASE=benpos`.
4. **Frontend**: local by default (no `DATA_SOURCE`). `/ingestion` needs
   `S3_BUCKET`, `S3_PREFIX=raw-data/`, `S3_READ_KEY_ID`, `S3_READ_SECRET`,
   `S3_REGION` in `frontend/.env.local` — a **read-only** key, separate from the
   uploader's write key. Missing key = "archive unavailable" banner, ingest
   still works. The position page's **GATED** card (account / PAN / phone /
   email) unlocks with `PII_PASSWORD` (optional; falls back to `AUTH_PASSWORD`)
   through `POST /api/privacy/reveal`; attempts are appended to
   `processed/_pii_reveal.log`.
5. **Vercel (optional)**: `DATA_SOURCE=motherduck`, `MOTHERDUCK_TOKEN`,
   `MD_DATABASE=benpos`.

Secrets map: `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` (uploader + Actions,
write), the read-only pair (frontend server only), `MOTHERDUCK_TOKEN` (Vercel
server + laptop + Actions), `MD_DATABASE` (all three).

## Design decisions (grilled)

- Full parse always; curated `UNIFIED_COLUMNS` view for cross-depository analytics
- `isin`/`benpos_date` from file content; `source_file/source_row/depository` on every row
- Minimal coercion, no rejection: qty→Int64, dates→ISO, PAN upper, email lower, empty→NULL
- `investor_key` fallback chain: PAN1 → BOID / DPID+CLIENTID → name+dob/pin (SHA256, `ik_` prefix)
- Validation flags, no hard fails: `BAD_WIDTH, DUP_ACCOUNT, BAD_PAN, BAD_EMAIL,
  BAD_MOBILE, BAD_PIN, ZERO_QTY, PLEDGED_ONLY` (CDSL only) in `validation_flags`
  (`''` = clean); missing-value spellings (`N.A.`, `NIL`, `-`) → NULL, not flagged
- PII masking at write time: `*_unified_safe` (names → `A***T`, PAN/address/
  mobile/email/bank/account dropped; `investor_key`, pin, qty, flags kept) +
  `holdings_safe` view; `full` stays internal (audit trail)
- Identity confidence: `key_type` (`pan`/`acct`/`name`) + `identity_confidence`
  (`high`/`medium`/`low`); `xdp_holders`, `multi_accounts`, `identity_review`
  views in DuckDB (BRD Multi-Account Detection + manual-review queue)
- Corporate-action normalisation: `ca_events` (parsed/needs_ratio/recorded/
  ignored/unclassified) + `ca_snapshot_factors` + `holdings_adj` view
  (`adjusted_qty`; bonus `(a+b)/b`, split `old/new`, rights recorded-not-adjusted)
- BRD Sec 12 complete: validation, DuckDB, PII masking, identity confidence,
  corporate actions
- Movements: presence/absence defines entries/exits (`NEW` first ever vs
  `REENTERED` after ≥1 absent observed snapshot); classification on
  `adjusted_qty`; material change default ±5% and `minDelta` with AND
  semantics (entries/exits ignore thresholds); changed rows stored, unchanged
  toggled via exact-date snapshot join; duration = days + snapshots since run
  start; rotation = observed exit/reduction + entry/increase in the same pair
  (no fund-flow or causal claim); per-company consecutive observed pairs avoid
  false exits when a company is absent from a weekly drop; positions exclude
  companies not present in both selected snapshots
- Networks: on-demand from `holdings_snapshot`, active rows only (`is_active`,
  i.e. `qty_adj > 0`), single selectable snapshot date; binary overlap metrics
  only (common holders, Jaccard = common / union, overlap share = common /
  min(holders A, holders B)), no quantity-weighted similarity; confidence and
  key-type filters constrain the holder universe; seed-based bounded BFS
  clusters (defaults: company edges ≥3 common & Jaccard ≥0.1, shareholder edges
  ≥2 shared & Jaccard ≥0.5; caps 50 nodes / 200 edges); bounded 1–3 hop graph
  (caps 80 nodes / 150 edges, up to 12 neighbors per expansion) rendered with
  custom SVG/HTML and observed holdings only — no coordination, capital-flow or
  causal inference
- Ownership: precomputed `company_ownership` table/parquet per `(benpos_date,
  isin)` from `holdings_snapshot` active rows only (`is_active`, `qty_adj > 0`,
  CA-adjusted); HHI = `SUM(share²) × 10,000`, Gini over active holder `qty_adj`
  (0–1), holder-quantity percentiles p10–p99, top-10/25/50/100 shares, and
  long-term mix (`duration_snapshots ≥ 4/12/26/52` observed weekly snapshots;
  holder and qty shares + bands, no composite stability score). Temporal
  analysis uses each company's observed snapshot sequence: baseline = nearest
  observed snapshot at or before `date − N weeks` (1/4/12/26/52 presets);
  top-10/25/50/100 share deltas (pp) are computed against that baseline and
  each is sortable on the universe; broadening = holder Δ ≥ +5% and top-10 Δ
  ≤ 0pp, consolidation = top-10 Δ ≥ +1pp and holder Δ ≤ +5%, otherwise
  neutral (raw deltas always shown; classification and trend filter use
  Top-10 Δ). Churn
  compares endpoint active sets (entries = active at end not start, exits =
  active at start not end; churn = (entries + exits) ÷ starting; endpoint
  retention = 1 − exits ÷ starting). Retention cohorts = non-empty entry
  snapshots (entries vs the previous observed snapshot; NEW + REENTERED split),
  retained if still active in the same continuous run (`run_start_date = t`) at
  the first observed snapshot on or after `t + N weeks`, null until observable;
  company profile shows recent cohorts (last 26) and horizon rates. Confidence/key-type filters
  default to all active identities and constrain every calculation; depository
  mix history uses per-date `company_stats` (or recomputes from `holdings` when
  filtered) and shows shares + window change. Active-only numbers can differ
  slightly from raw-based `company_stats` top-N.
- Signals: precomputed sparse `company_signals`, `investor_signals` and
  `signal_members` tables/parquet exports rebuilt by `build-db`; API reads
  precomputed rows. Statistical baselines use active, CA-adjusted holders only
  (`is_active AND qty_adj > 0`) over each entity's trailing observed snapshots
  (default 12; presets 12/26/52; minimum 8), with robust z =
  `(current − median) / max(1.4826 × MAD, scale_floor)` and materiality floors
  (counts ≥1, qty ≥1% of median, percentage points ≥0.1pp, HHI ≥1 point);
  flags require `|z| ≥ 3.5` (or company anomaly ≥2 metrics `|z| ≥ 3.0` / one
  `|z| ≥ 4.5`) and current outside prior min/max. Signals mean “unusual
  relative to own observed history”, not proven statistical significance.
  Persistent accumulator/reducer uses existing `accum_streak`/`reduce_streak`
  (minimum 4 observed periods; presets 4/8/12/26; `run_start_date` is the start
  of the streak). Investor activity spike counts `holdings_movements` changes
  (`entries + exits + increases + reductions`) per observed investor pair vs
  trailing 12 (minimum 8; `z ≥ 3.5`, floor ≥3). Company anomaly compares
  holder-count %, total-qty %, HHI change and top-10 share pp; entry/exit
  clusters compare `prior_entries`/`prior_exits` (`z ≥ 3.5`, floor ≥10).
  Emerging ownership cluster v1 is seed-based: default 4-week window (presets
  1/4/12), target entrants held a seed company at baseline, flag when ≥3
  overlapping entrants come from one seed with ≥5 active holders at baseline.
  Default API/UI view shows each type's default window to avoid duplicates;
  explicit `window` filters `window_weeks = N` (excluding persistent rows).
  Single-snapshot datasets render an explanatory empty state.
- History: on-demand queries over existing `holdings_snapshot`,
  `company_ownership`, `holdings_movements` and `holdings` (no precomputed
  History tables or `build-db` outputs); observed snapshot dates only — no
  weekly interpolation or fabricated zeros. Company timeline uses each
  company's own observed sequence; investor timeline spans global observed
  dates with zero active positions when absent. Active holders/positions are
  `is_active AND qty_adj > 0`; depository is derived from `holdings` joined on
  date/ISIN/investor key. Compare excludes companies not observed on both
  dates from computed deltas and flags them explicitly; churn =
  `(entries + exits) / holders_from`, retention = `continued / holders_from`.
  Pattern Search uses a 6-metric change vector (holder count %, qty %, HHI Δ,
  top-10 Δ pp, entry rate, exit rate), excludes the reference company, scans
  company-date rows with a previous snapshot on or before the reference date,
  robust-standardizes with median/MAD floors (5% pct, 25 HHI, 2 pp/rate), ranks
  by Euclidean distance and returns top 25 similarity scores. Replay reuses
  Networks bounded cluster BFS (50 nodes / 200 edges) per observed frame and
  diffs nodes/edges/members vs the previous observed frame. Compare, Replay
  and Pattern Search require at least two snapshots and render an explanatory
  empty state otherwise; invalid API dates/entities/params return 400.
- Watchlists: workspace persisted server-side at `data/watchlists.json` (atomic
  temp-file writes, serialized read-modify-write, shared/persistent on local and
  Docker/ACA); one Companies watchlist, one Shareholders watchlist, and named
  investor groups of investor keys. Monitoring uses the latest observed snapshot:
  current company/investor metrics, deltas vs the prior observed snapshot when
  available, latest-date movement alerts (entries/exits/re-entries/increases/
  decreases; quantity changes ≥10% flagged material), and existing latest-date
  company/investor signals as separate alert badges. Missing watched entities keep
  their entry, are labeled not observed on the latest date with last observed date
  and latest known metrics, are never treated as zero holdings, and are exit-flagged
  only when observed on the previous snapshot. Investor groups show member count,
  observed members, aggregate active member–company positions, entries/exits vs
  previous snapshot, per-member activity, and company-overlap membership; raw
  quantities are not summed across securities as portfolio value. Single-snapshot
  datasets show current status plus explanatory limited-history/no-prior-snapshot
  states; absence and empty states never fabricate changes.
- Intelligence Feed: on-demand ranking over consecutive observed snapshot pairs
  only (default latest pair, selectable observed pairs; actual comparison dates
  and gap shown, never interpolated). Companies are ranked only when observed on
  both selected snapshots with comparable `company_ownership` rows; investors are
  ranked from `holdings_movements` rows for the pair plus latest-date
  `investor_signals`. Signals use each type's default window (12w company
  anomaly/entry/exit clusters and investor activity spike, 4w emerging ownership
  cluster, persistent accumulator/reducer with streak ≥4), latest `to` date only.
  Transparent 0–100 composite: company = signals 40% (high 100 / medium 70 /
  low 40 + 10 per extra signal, cap 100), movement breadth 25% (material
  quantity moves |Δ%| ≥ 10 at 25, entries/exits 10, non-material moves 5, cap
  100), holder-base shift 15%, quantity shift 10%, concentration shift 10%;
  investor = signals 40%, activity breadth 35% (entries/exits 15, increases/
  reductions 8, cap 100), materiality 25% (material moves 25 + min(100,
  max |Δ%|), cap 100). Ties break by score, signal count, material changes,
  activity/changed-holder count, then name/key. Every entity with score > 0 is
  ranked and paginated 25/page; kind, signal type/severity (any matching signal),
  and text filters; unfiltered Top 5 strip. Single-snapshot datasets show an
  explanatory empty state; no zero-filled deltas or fabricated exits.
- MotherDuck sync: existing table sync unchanged; movement snapshot dates and
  pairs upload as their own remote tables (`holdings_snapshot_*`,
  `holdings_movements_*`, `holdings_company_movements_*`,
  `holdings_rotation_*`) with `holdings_snapshot` / `holdings_movements` /
  `holdings_company_movements` / `holdings_rotation` union views; only new
  pairs upload unless the local CA factor signature changed
