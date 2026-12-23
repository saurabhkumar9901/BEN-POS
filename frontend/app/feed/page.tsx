import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { fmtCompact, fmtInt, fmtPct } from "@/lib/format";
import {
  FEED_DEFAULT_PAGE_SIZE,
  FEED_KINDS,
  FEED_SIGNAL_TYPES,
  FeedQueryError,
  feedOverview,
  type FeedCompanyItem,
  type FeedFactor,
  type FeedInvestorItem,
  type FeedItem,
  type FeedKind,
} from "@/lib/feed";
import { SIGNAL_TYPE_LABELS } from "@/lib/signals";
import { SectionHeading } from "@/components/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { FeedPairSelect } from "@/components/feed/pickers";

type SP = { [k: string]: string | string[] | undefined };

function spGet(sp: SP, k: string): string {
  const v = sp[k];
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

const MOVEMENT_LABELS: Record<string, string> = {
  NEW: "Entry",
  REENTERED: "Re-entry",
  EXIT: "Exit",
  ACCUMULATION: "Increase",
  REDUCTION: "Decrease",
};

function severityVariant(severity: string): "high" | "medium" | "low" | "default" {
  if (severity === "high") return "high";
  if (severity === "medium") return "medium";
  if (severity === "low") return "low";
  return "default";
}

function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: digits }).format(v);
}

function fmtSignedNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${fmtNum(v, digits)}`;
}

function fmtSignedInt(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${fmtInt(v)}`;
}

function fmtSignedPct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: digits,
  }).format(v)}%`;
}

function fmtMaybeInt(v: number | null | undefined): string {
  return v === null || v === undefined ? "—" : fmtInt(v);
}

function fmtMaybeNum(v: number | null | undefined, digits = 1): string {
  return v === null || v === undefined ? "—" : fmtNum(v, digits);
}

function fmtMaybePct(v: number | null | undefined): string {
  return v === null || v === undefined ? "—" : fmtPct(v);
}

function fmtSignedCompact(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${fmtCompact(v)}`;
}

function entityLabel(item: FeedItem): string {
  return item.kind === "company"
    ? (item.company_name ?? item.isin)
    : (item.holder ?? item.investor_key);
}

function profileHref(item: FeedItem, to: string): string {
  return item.kind === "company"
    ? `/companies/${item.isin}?date=${to}`
    : `/shareholders/${item.investor_key}`;
}

/* -------------------------------------------------------------------------- */
/* Shared UI                                                                  */
/* -------------------------------------------------------------------------- */

function Note({ children }: { children: ReactNode }) {
  return (
    <div className="border border-ink bg-[#fff4d6] px-[13px] py-[10px] font-mono text-[9px] leading-relaxed text-muted">
      {children}
    </div>
  );
}

function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <div className="border border-ink bg-[#ffe1db] px-[13px] py-[10px] font-mono text-[10px] text-[#7a1c0f]">
      {children}
    </div>
  );
}

function EmptyBox({ children }: { children: ReactNode }) {
  return (
    <div className="border border-ink bg-panel p-6 font-mono text-[11px] leading-relaxed text-muted">
      {children}
    </div>
  );
}

function NetworkCallout({ date }: { date?: string | null }) {
  const href = (tab?: string) => {
    const params = new URLSearchParams();
    if (date) params.set("date", date);
    if (tab) params.set("tab", tab);
    const qs = params.toString();
    return qs ? `/networks?${qs}` : "/networks";
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border border-ink bg-panel px-[13px] py-[10px]">
      <div>
        <div className="font-mono text-[9px] font-extrabold tracking-[0.12em] uppercase">
          Cross-company &amp; network intelligence
        </div>
        <div className="mt-0.5 font-mono text-[9px] leading-relaxed text-muted">
          Common holders, company overlap, multi-company holders, similar companies/investors,
          shareholder and company clusters, and the ownership graph live in Networks.
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Link
          href={href()}
          className="inline-flex h-8 items-center border-2 border-ink bg-ink px-3 font-mono text-[10px] font-extrabold tracking-wider text-lime uppercase hover:bg-lime hover:text-ink"
        >
          Open Networks
        </Link>
        {[
          ["companies", "Companies"],
          ["investors", "Investors"],
          ["graph", "Graph"],
        ].map(([tab, label]) => (
          <Link
            key={tab}
            href={href(tab)}
            className="inline-flex h-8 items-center border border-ink bg-panel px-2.5 font-mono text-[10px] font-bold uppercase hover:bg-lime"
          >
            {label}
          </Link>
        ))}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.12em] text-panel uppercase">
        {label}
      </span>
      {children}
    </label>
  );
}

function Stat({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="border border-line bg-white p-2">
      <div className="font-mono text-[8px] font-bold tracking-[0.08em] text-muted uppercase">
        {label}
      </div>
      <div className="mt-1 text-[11px] font-bold tabular-nums">{value}</div>
      {sub && (
        <div className="mt-0.5 font-mono text-[8px]/[1.35] text-muted">{sub}</div>
      )}
    </div>
  );
}

function FactorCell({ factor }: { factor: FeedFactor }) {
  return (
    <div className="border border-line bg-white p-2">
      <div className="flex items-center justify-between gap-2 font-mono text-[8px] font-bold tracking-[0.08em] text-muted uppercase">
        <span>{factor.label}</span>
        <span>{factor.weight_pct}%</span>
      </div>
      <div className="mt-1 flex items-baseline justify-between font-mono text-[10px]">
        <span>{factor.raw.toFixed(1)}/100</span>
        <strong>+{factor.weighted.toFixed(1)} pts</strong>
      </div>
      <div className="mt-1 h-[5px] border border-ink bg-panel">
        <div
          className="h-full bg-ink"
          style={{ width: `${Math.max(0, Math.min(100, factor.raw))}%` }}
        />
      </div>
    </div>
  );
}

function CompanyStats({ item }: { item: FeedCompanyItem }) {
  return (
    <div className="grid gap-1 sm:grid-cols-2 xl:grid-cols-5">
      <Stat
        label="Active holders"
        value={`${fmtMaybeInt(item.holders_from)} → ${fmtMaybeInt(item.holders_to)}`}
        sub={item.holder_delta === null ? undefined : `Δ ${fmtSignedInt(item.holder_delta)}`}
      />
      <Stat
        label="Total qty (adj)"
        value={`${fmtCompact(item.qty_from)} → ${fmtCompact(item.qty_to)}`}
        sub={item.qty_delta === null ? undefined : `Δ ${fmtSignedCompact(item.qty_delta)}`}
      />
      <Stat
        label="HHI"
        value={`${fmtMaybeNum(item.hhi_from, 1)} → ${fmtMaybeNum(item.hhi_to, 1)}`}
        sub={item.hhi_delta === null ? undefined : `Δ ${fmtSignedNum(item.hhi_delta, 1)}`}
      />
      <Stat
        label="Top-10 share"
        value={`${fmtMaybePct(item.top10_from)} → ${fmtMaybePct(item.top10_to)}`}
        sub={
          item.top10_delta_pp === null
            ? undefined
            : `Δ ${fmtSignedNum(item.top10_delta_pp, 2)} pp`
        }
      />
      <Stat
        label="Movement rows"
        value={`${fmtInt(item.activity_count)} changed`}
        sub={`${fmtInt(item.entries)} entries · ${fmtInt(item.exits)} exits · ${fmtInt(
          item.accumulators
        )} inc · ${fmtInt(item.reducers)} dec · ${fmtInt(item.material_changes)} material`}
      />
    </div>
  );
}

function InvestorStats({ item }: { item: FeedInvestorItem }) {
  return (
    <div className="grid gap-1 sm:grid-cols-2 xl:grid-cols-3">
      <Stat
        label="Positions changed"
        value={fmtInt(item.activity_count)}
        sub={`${fmtInt(item.entries)} entries · ${fmtInt(item.exits)} exits · ${fmtInt(
          item.increases
        )} inc · ${fmtInt(item.reductions)} dec`}
      />
      <Stat
        label="Material changes"
        value={fmtInt(item.material_changes)}
        sub="Quantity moves with |Δ%| ≥ 10%"
      />
      <Stat
        label="Largest |Δ%|"
        value={fmtPct(item.max_abs_delta_pct)}
        sub="Among changed positions"
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Cards                                                                      */
/* -------------------------------------------------------------------------- */

function FeedCard({
  item,
  rank,
  from,
  to,
}: {
  item: FeedItem;
  rank: number;
  from: string;
  to: string;
}) {
  const label = entityLabel(item);
  const entityProfile = profileHref(item, to);
  const signalsHref =
    item.kind === "company"
      ? `/signals?date=${to}&tab=companies&q=${encodeURIComponent(item.isin)}`
      : `/signals?date=${to}&tab=investors&q=${encodeURIComponent(item.investor_key)}`;
  const movementsHref =
    item.kind === "company"
      ? `/movements?from=${from}&to=${to}&isin=${encodeURIComponent(item.isin)}`
      : `/movements?from=${from}&to=${to}&q=${encodeURIComponent(item.investor_key)}`;
  const actionClass =
    "inline-flex h-7 items-center border border-ink bg-panel px-2 font-mono text-[9px] font-bold uppercase hover:bg-lime";

  return (
    <article id={item.id} className="border border-ink bg-panel">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-ink p-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center border border-ink bg-ink font-mono text-[12px] font-extrabold text-lime">
            #{rank}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={item.kind === "company" ? "orange" : "blue"}>
                {item.kind === "company" ? "Company" : "Investor"}
              </Badge>
              {item.max_severity && (
                <Badge variant={severityVariant(item.max_severity)}>
                  {item.max_severity} severity
                </Badge>
              )}
              <span className="font-mono text-[9px] text-muted">
                {fmtInt(item.signal_count)} signal{item.signal_count === 1 ? "" : "s"} ·{" "}
                {fmtInt(item.activity_count)} change{item.activity_count === 1 ? "" : "s"}
              </span>
            </div>
            <h3 className="mt-2 text-[18px] leading-tight font-bold tracking-[-0.02em]">
              <Link href={entityProfile} className="text-[#2849c5] hover:underline">
                {label}
              </Link>
            </h3>
            <span className="font-mono text-[10px] text-muted">
              {item.kind === "company" ? item.isin : item.investor_key}
            </span>
          </div>
        </div>
        <div className="text-right">
          <span className="block font-mono text-[9px] font-bold tracking-[0.14em] text-muted uppercase">
            Importance score
          </span>
          <strong className="block text-[28px] leading-none font-bold tracking-[-0.04em] tabular-nums">
            {item.score.toFixed(1)}
          </strong>
          <span className="font-mono text-[9px] text-muted">/ 100</span>
        </div>
      </div>

      <div className="space-y-3 p-4">
        {item.signals.length > 0 && (
          <div>
            <span className="mb-1 block font-mono text-[9px] font-bold tracking-[0.1em] text-muted uppercase">
              Signals on {to}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {item.signals.map((s, i) => (
                <Badge
                  key={`${s.signal_type}-${s.window_weeks ?? "null"}-${s.isin ?? ""}-${i}`}
                  variant={severityVariant(s.severity)}
                  title={s.explanation}
                >
                  {s.label}
                  {s.company_name ? ` · ${s.company_name}` : ""} · {s.severity}
                </Badge>
              ))}
              {item.signal_count > item.signals.length && (
                <Badge>+{fmtInt(item.signal_count - item.signals.length)} more</Badge>
              )}
            </div>
          </div>
        )}

        <div>
          <span className="mb-1 block font-mono text-[9px] font-bold tracking-[0.1em] text-muted uppercase">
            Why it ranked
          </span>
          <div className="grid gap-1 sm:grid-cols-2 xl:grid-cols-5">
            {item.factors.map((factor) => (
              <FactorCell key={factor.key} factor={factor} />
            ))}
          </div>
        </div>

        {item.kind === "company" ? (
          <CompanyStats item={item} />
        ) : (
          <InvestorStats item={item} />
        )}

        {item.notable_movements.length > 0 && (
          <div>
            <span className="mb-1 block font-mono text-[9px] font-bold tracking-[0.1em] text-muted uppercase">
              Notable movements
            </span>
            <div className="flex flex-wrap gap-1.5">
              {item.notable_movements.map((m) => (
                <Link
                  key={`${m.isin}-${m.investor_key}`}
                  href={
                    item.kind === "company"
                      ? `/shareholders/${m.investor_key}`
                      : `/companies/${m.isin}?date=${to}`
                  }
                  className="border border-line bg-white px-2 py-1 font-mono text-[9px] hover:bg-lime"
                >
                  {item.kind === "company"
                    ? (m.holder ?? m.investor_key)
                    : (m.company_name ?? m.isin)}{" "}
                  · {MOVEMENT_LABELS[m.status] ?? m.status}
                  {m.delta_pct !== null ? ` ${fmtSignedPct(m.delta_pct)}` : ""}
                </Link>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Link href={entityProfile} className={actionClass}>
            Profile →
          </Link>
          <Link href={signalsHref} className={actionClass}>
            Signals →
          </Link>
          <Link href={movementsHref} className={actionClass}>
            Movements →
          </Link>
        </div>
      </div>
    </article>
  );
}

function TopFiveStrip({ items, to }: { items: FeedItem[]; to: string }) {
  if (!items.length) return null;
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-mono text-[10px] font-extrabold tracking-[0.16em] uppercase">
          Top 5 this week
        </h2>
        <span className="font-mono text-[9px] text-muted">
          Unfiltered overall ranking
        </span>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
        {items.map((item, idx) => (
          <Link
            key={item.id}
            href={profileHref(item, to)}
            className="block border border-ink bg-panel p-3 hover:bg-lime"
          >
            <div className="flex items-center justify-between font-mono text-[9px] font-bold uppercase">
              <span>
                #{idx + 1} · {item.kind}
              </span>
              <span>{item.score.toFixed(1)}</span>
            </div>
            <strong className="mt-2 block truncate text-[13px] font-bold">
              {entityLabel(item)}
            </strong>
            <span className="mt-1 block font-mono text-[9px] text-muted">
              {item.max_severity
                ? `${item.max_severity} · ${fmtInt(item.signal_count)} signal${
                    item.signal_count === 1 ? "" : "s"
                  }`
                : `${fmtInt(item.material_changes)} material · ${fmtInt(
                    item.activity_count
                  )} change${item.activity_count === 1 ? "" : "s"}`}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Page                                                                       */
/* -------------------------------------------------------------------------- */

export default function FeedPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <Suspense fallback={<p className="py-10 font-mono text-sm text-muted">Loading intelligence feed…</p>}>
      <FeedContent searchParams={searchParams} />
    </Suspense>
  );
}

async function FeedContent({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const rawKind = spGet(sp, "kind").trim().toLowerCase();
  const kind: FeedKind = (FEED_KINDS as readonly string[]).includes(rawKind)
    ? (rawKind as FeedKind)
    : "all";
  const rawType = spGet(sp, "type").trim().toLowerCase();
  const type = (FEED_SIGNAL_TYPES as readonly string[]).includes(rawType) ? rawType : "";
  const rawSeverity = spGet(sp, "severity").trim().toLowerCase();
  const severity = ["high", "medium", "low"].includes(rawSeverity) ? rawSeverity : "";
  const q = spGet(sp, "q").trim();
  const page = Math.max(1, Math.floor(Number(spGet(sp, "page")) || 1));
  const from = spGet(sp, "from").trim();
  const to = spGet(sp, "to").trim();

  let result;
  try {
    result = await feedOverview({
      from: from || undefined,
      to: to || undefined,
      kind,
      type,
      severity,
      q,
      page,
      pageSize: FEED_DEFAULT_PAGE_SIZE,
    });
  } catch (err) {
    if (err instanceof FeedQueryError) {
      return (
        <div className="space-y-4 pt-6">
          <SectionHeading
            number="10"
            kicker="INTELLIGENCE FEED"
            title="Surface the most important ownership changes each week."
          />
          <NetworkCallout />
          <ErrorBox>{err.message}</ErrorBox>
          <Link
            href="/feed"
            className="inline-flex h-8 items-center border border-ink bg-panel px-3 font-mono text-[10px] font-bold uppercase hover:bg-lime"
          >
            Reset feed
          </Link>
        </div>
      );
    }
    throw err;
  }

  if (!result.from || !result.to) {
    return (
      <div className="space-y-4 pt-6">
        <SectionHeading
          number="10"
          kicker="INTELLIGENCE FEED"
          title="Surface the most important ownership changes each week."
          right={
            <span className="font-mono text-[9px] text-muted">
              {fmtInt(result.snapshot_count)} OBSERVED SNAPSHOT
              {result.snapshot_count === 1 ? "" : "S"}
            </span>
          }
        />
        <NetworkCallout date={result.latest_date} />
        {result.snapshot_count === 0 ? (
          <EmptyBox>
            Intelligence Feed needs holdings snapshots. Upload a BENPOS drop to begin.
          </EmptyBox>
        ) : (
          <EmptyBox>
            Intelligence Feed needs at least two observed snapshots to rank weekly changes.
            Latest observed snapshot: {result.latest_date ?? "—"}. No changes are fabricated when
            only one snapshot is available. Latest-date signals remain available at{" "}
            <Link href={`/signals?date=${result.latest_date ?? ""}`} className="text-[#2849c5] hover:underline">
              /signals
            </Link>
            .
          </EmptyBox>
        )}
      </div>
    );
  }

  const selectorQuery = new URLSearchParams();
  if (result.filters.kind !== "all") selectorQuery.set("kind", result.filters.kind);
  if (result.filters.type) selectorQuery.set("type", result.filters.type);
  if (result.filters.severity) selectorQuery.set("severity", result.filters.severity);
  if (result.filters.q) selectorQuery.set("q", result.filters.q);

  const baseParams = new URLSearchParams();
  baseParams.set("from", result.from);
  baseParams.set("to", result.to);
  if (result.filters.kind !== "all") baseParams.set("kind", result.filters.kind);
  if (result.filters.type) baseParams.set("type", result.filters.type);
  if (result.filters.severity) baseParams.set("severity", result.filters.severity);
  if (result.filters.q) baseParams.set("q", result.filters.q);

  const clearHref = `/feed?${new URLSearchParams({
    from: result.from,
    to: result.to,
  }).toString()}`;
  const pageHref = (p: number) => {
    const params = new URLSearchParams(baseParams);
    params.set("page", String(p));
    return `/feed?${params.toString()}`;
  };
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const rangeFrom = result.total === 0 ? 0 : (result.page - 1) * result.pageSize + 1;
  const rangeTo = Math.min(result.total, result.page * result.pageSize);
  const hasFilters =
    result.filters.kind !== "all" ||
    Boolean(result.filters.type) ||
    Boolean(result.filters.severity) ||
    Boolean(result.filters.q);

  return (
    <div className="space-y-4 pt-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SectionHeading
          number="10"
          kicker="INTELLIGENCE FEED"
          title="Surface the most important ownership changes each week."
        />
        <FeedPairSelect
          pairs={result.pairs}
          value={`${result.from}|${result.to}`}
          query={selectorQuery.toString()}
        />
      </div>

      <NetworkCallout date={result.to} />

      <Note>
        Ranking compares consecutive observed snapshots only:{" "}
        <strong>
          {result.from} → {result.to}
        </strong>{" "}
        ({result.gap_days} day{result.gap_days === 1 ? "" : "s"}). No interpolation or fabricated
        zeros. Signals are taken from {result.to}. Material quantity moves use |Δ%| ≥{" "}
        {result.material_change_pct}%.
        {result.gap_days !== null && result.gap_days !== 7
          ? " This observed pair is not exactly 7 days apart."
          : ""}
      </Note>

      <Note>
        Fixed explainable 0–100 score. Companies: signals 40%, movement breadth 25% (material
        quantity moves 25, entries/exits 10 each, other moves 5), holder-base shift 15%,
        quantity shift 10%, concentration shift 10%. Investors: signals 40%, activity breadth
        35%, materiality 25%. Signal type/severity filters match any latest-date signal on the
        card.
      </Note>

      <TopFiveStrip items={result.top5} to={result.to} />

      <form action="/feed" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
        <input type="hidden" name="from" value={result.from} />
        <input type="hidden" name="to" value={result.to} />
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Kind">
            <Select name="kind" defaultValue={result.filters.kind} className="min-w-[140px]">
              <option value="all">All entities</option>
              <option value="company">Companies</option>
              <option value="investor">Investors</option>
            </Select>
          </Field>
          <Field label="Signal type">
            <Select name="type" defaultValue={result.filters.type} className="min-w-[220px]">
              <option value="">All signal types</option>
              {FEED_SIGNAL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {SIGNAL_TYPE_LABELS[t] ?? t}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Severity">
            <Select
              name="severity"
              defaultValue={result.filters.severity}
              className="min-w-[150px]"
            >
              <option value="">Any severity</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </Select>
          </Field>
          <Field label="Search">
            <Input
              name="q"
              defaultValue={result.filters.q}
              placeholder="Company, ISIN, investor, key…"
              className="w-[250px]"
            />
          </Field>
          <Button type="submit" variant="danger">
            Apply
          </Button>
          <Link
            href={clearHref}
            className="inline-flex h-9 items-center border-2 border-panel px-4 font-mono text-[11px] font-extrabold tracking-wider text-panel uppercase hover:bg-panel hover:text-ink"
          >
            Clear
          </Link>
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-muted">
        <span>
          Showing {fmtInt(rangeFrom)}–{fmtInt(rangeTo)} of {fmtInt(result.total)} ranked change
          {result.total === 1 ? "" : "s"}
          {result.total > 0 ? ` · page ${result.page} of ${pages}` : ""}
        </span>
        <span>
          {fmtInt(result.snapshot_count)} observed snapshot
          {result.snapshot_count === 1 ? "" : "s"} available
        </span>
      </div>

      {result.rows.length === 0 ? (
        <EmptyBox>
          {hasFilters
            ? "No feed items match the current filters for this observed pair."
            : "No ranked changes were found for this observed pair. No movement rows or signals were recorded."}
        </EmptyBox>
      ) : (
        <div className="space-y-3">
          {result.rows.map((item, idx) => (
            <FeedCard
              key={item.id}
              item={item}
              rank={(result.page - 1) * result.pageSize + idx + 1}
              from={result.from as string}
              to={result.to as string}
            />
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-muted">
        <span>
          Showing {fmtInt(rangeFrom)}–{fmtInt(rangeTo)} of {fmtInt(result.total)}
          {result.total > 0 ? ` · page ${result.page} of ${pages}` : ""}
        </span>
        <div className="flex items-center gap-2">
          {result.page > 1 ? (
            <Link
              href={pageHref(result.page - 1)}
              className="inline-flex h-8 items-center border border-ink bg-panel px-3 font-mono text-[10px] font-bold uppercase hover:bg-lime"
            >
              ← Prev
            </Link>
          ) : (
            <span className="inline-flex h-8 items-center border border-line px-3 opacity-50">
              ← Prev
            </span>
          )}
          {result.page < pages ? (
            <Link
              href={pageHref(result.page + 1)}
              className="inline-flex h-8 items-center border border-ink bg-panel px-3 font-mono text-[10px] font-bold uppercase hover:bg-lime"
            >
              Next →
            </Link>
          ) : (
            <span className="inline-flex h-8 items-center border border-line px-3 opacity-50">
              Next →
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
