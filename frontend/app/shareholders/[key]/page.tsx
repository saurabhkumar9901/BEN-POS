import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { fmtInt, fmtPct } from "@/lib/format";
import {
  resolveCanonicalKey,
  shareholderProfile,
  type CurrentPortfolioRow,
  type HistoricalPortfolioRow,
} from "@/lib/queries";
import { isInvestorWatched } from "@/lib/watchlists";
import { Card, ConfidenceBadge, DataTable, PageLink, StatCard } from "@/components/ui";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { WatchlistToggleButton } from "@/components/watchlists/actions";

type SP = { [k: string]: string | string[] | undefined };

const CURRENT_SORTS = [
  ["qty", "Qty"],
  ["company", "Company"],
  ["sector", "Sector"],
  ["date", "Date"],
] as const;

const HISTORY_SORTS = [
  ["company", "Company"],
  ["status", "Status"],
  ["first", "First seen"],
  ["last", "Last seen"],
  ["duration", "Duration"],
  ["snapshots", "Snapshots"],
  ["reentries", "Re-entries"],
  ["qty", "Latest qty"],
] as const;

function matchLabel(m: string): string {
  if (m === "pan") return "PAN match";
  if (m === "account") return "Account key";
  if (m === "name_pin") return "Name + PIN match";
  return "Name key";
}

function moveVariant(s: string): "lime" | "orange" | "pink" | "default" {
  if (s === "NEW" || s === "ACCUMULATION") return "lime";
  if (s === "REDUCTION" || s === "REENTRY" || s === "REENTERED") return "orange";
  if (s === "EXIT") return "pink";
  return "default";
}

function InfoCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-panel px-4 py-3">
      <span className="block font-mono text-[8px] uppercase text-muted">{label}</span>
      <strong className="mt-1 block text-[13px] break-words">{value}</strong>
    </div>
  );
}

function MoveCell({ p }: { p: CurrentPortfolioRow }) {
  const delta = p.delta_qty === null || p.delta_qty === undefined ? null : Number(p.delta_qty);
  const pct = p.delta_pct === null || p.delta_pct === undefined ? null : Number(p.delta_pct);
  const hasDelta = delta !== null && delta !== 0;
  const accum = p.accum_streak === null ? 0 : Number(p.accum_streak);
  const reduce = p.reduce_streak === null ? 0 : Number(p.reduce_streak);
  if (!p.move_status && !hasDelta && !accum && !reduce) {
    return <span className="text-muted">—</span>;
  }
  return (
    <div className="flex flex-col items-start gap-1">
      {p.move_status && <Badge variant={moveVariant(p.move_status)}>{p.move_status}</Badge>}
      {hasDelta && (
        <span
          className={`font-mono text-[10px] ${
            (delta as number) > 0 ? "text-[#2a6f1f]" : "text-[#a12917]"
          }`}
        >
          {(delta as number) > 0 ? "+" : ""}
          {fmtInt(delta as number)}
          {pct !== null ? ` (${pct > 0 ? "+" : ""}${fmtPct(pct)})` : ""}
        </span>
      )}
      {accum > 0 && <span className="font-mono text-[9px] text-muted">ACCUM ×{accum}</span>}
      {reduce > 0 && <span className="font-mono text-[9px] text-muted">REDUCE ×{reduce}</span>}
    </div>
  );
}

function SortLink({
  href,
  label,
  active,
  dir,
}: {
  href: string;
  label: string;
  active: boolean;
  dir: string;
}) {
  return (
    <Link href={href} className="hover:text-ink hover:underline">
      {label}
      {active ? (dir === "desc" ? " ↓" : " ↑") : ""}
    </Link>
  );
}

export default function ShareholderPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<SP>;
}) {
  return (
    <Suspense fallback={<p className="py-10 font-mono text-sm text-muted">Loading investor…</p>}>
      <ShareholderContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function ShareholderContent({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<SP>;
}) {
  const { key } = await params;
  if (!/^ik_[0-9a-f]{16}$/.test(key)) {
    return <p className="py-10 text-muted">Invalid investor key.</p>;
  }
  const canonical = await resolveCanonicalKey(key);
  if (canonical !== key) redirect(`/shareholders/${canonical}`);

  const [profile, watched, sp] = await Promise.all([
    shareholderProfile(canonical),
    isInvestorWatched(canonical),
    searchParams,
  ]);
  const {
    identity,
    currentPortfolio,
    historicalPortfolio,
    sectorExposure,
    nameVariants,
    linkedIdentities,
    accounts,
    metrics,
  } = profile;
  if (!identity) return <p className="py-10 text-muted">Unknown investor.</p>;

  const get = (k: string) => {
    const v = sp[k];
    return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
  };
  const rawCSort = get("sort");
  const cSort = CURRENT_SORTS.some(([k]) => k === rawCSort) ? rawCSort : "qty";
  const cDir = get("dir") === "asc" ? "asc" : "desc";
  const rawHSort = get("hsort");
  const hSort = HISTORY_SORTS.some(([k]) => k === rawHSort) ? rawHSort : "last";
  const hDir = get("hdir") === "asc" ? "asc" : "desc";

  const nameOf = (r: { company_name: string | null; isin: string }) => r.company_name ?? r.isin;
  const sortedCurrent = [...currentPortfolio].sort((a, b) => {
    let d = 0;
    if (cSort === "company") d = nameOf(a).localeCompare(nameOf(b));
    else if (cSort === "sector") d = a.sector.localeCompare(b.sector);
    else if (cSort === "date") d = a.benpos_date.localeCompare(b.benpos_date);
    else d = Number(a.total_qty ?? 0) - Number(b.total_qty ?? 0);
    return d !== 0 ? d * (cDir === "asc" ? 1 : -1) : nameOf(a).localeCompare(nameOf(b));
  });
  const sortedHistory = [...historicalPortfolio].sort((a, b) => {
    let d = 0;
    if (hSort === "company") d = nameOf(a).localeCompare(nameOf(b));
    else if (hSort === "status") d = a.status.localeCompare(b.status);
    else if (hSort === "first") d = a.first_seen.localeCompare(b.first_seen);
    else if (hSort === "last") d = a.last_seen.localeCompare(b.last_seen);
    else if (hSort === "duration") d = Number(a.duration_days ?? 0) - Number(b.duration_days ?? 0);
    else if (hSort === "snapshots") d = Number(a.snapshots_observed ?? 0) - Number(b.snapshots_observed ?? 0);
    else if (hSort === "reentries") d = Number(a.entry_count ?? 1) - Number(b.entry_count ?? 1);
    else d = Number(a.latest_qty ?? 0) - Number(b.latest_qty ?? 0);
    return d !== 0 ? d * (hDir === "asc" ? 1 : -1) : nameOf(a).localeCompare(nameOf(b));
  });

  const hrefWith = (overrides: Record<string, string>) => {
    const p = new URLSearchParams();
    p.set("sort", cSort);
    p.set("dir", cDir);
    p.set("hsort", hSort);
    p.set("hdir", hDir);
    for (const [k, v] of Object.entries(overrides)) p.set(k, v);
    return `/shareholders/${canonical}?${p}`;
  };
  const currentSortHref = (k: string) =>
    hrefWith({ sort: k, dir: cSort === k && cDir === "desc" ? "asc" : "desc" });
  const historySortHref = (k: string) =>
    hrefWith({ hsort: k, hdir: hSort === k && hDir === "desc" ? "asc" : "desc" });

  const snapshots = Number(identity.snapshots_observed ?? 0);
  const statusVariant = (s: string): "lime" | "orange" | "default" =>
    s === "current" ? "lime" : s === "reentered" ? "orange" : "default";

  return (
    <div className="space-y-4 pt-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/shareholders" className="font-mono text-[10px] text-muted hover:text-ink hover:underline">
            ← INVESTORS
          </Link>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 text-[clamp(28px,3.5vw,44px)] leading-none font-bold tracking-[-0.04em]">
            {identity.name ?? "—"} <ConfidenceBadge level={identity.identity_confidence} />
          </h1>
          <p className="mt-1 font-mono text-[11px] text-muted">
            {identity.investor_key} · KEY TYPE {identity.key_type ?? "—"} · MATCH{" "}
            {identity.match_method.toUpperCase()}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/history?tab=timeline&entity=investor&investor=${canonical}`}
            className="inline-flex h-9 items-center border-2 border-ink bg-panel px-3 font-mono text-[10px] font-extrabold uppercase hover:bg-lime"
          >
            History →
          </Link>
          <WatchlistToggleButton
            key={`investor:${canonical}`}
            kind="investor"
            value={canonical}
            initialWatched={watched}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-[15px] md:grid-cols-4">
        <StatCard
          label="Current holdings"
          value={fmtInt(currentPortfolio.length)}
          sub="held in latest snapshot"
        />
        <StatCard
          label="Historical companies"
          value={fmtInt(historicalPortfolio.length)}
          sub="ever observed"
        />
        <StatCard
          label="Portfolio breadth"
          value={fmtInt(metrics.breadth)}
          sub={`Breadth bucket ${metrics.breadth_bucket} · current companies`}
        />
        <StatCard
          label="Concentration (HHI)"
          value={metrics.breadth ? metrics.sector_hhi.toFixed(2) : "—"}
          sub={
            metrics.breadth
              ? `${metrics.concentration_label} · sector HHI, equal-weighted · top ${metrics.top_sector ?? "—"} ${fmtPct(metrics.top_sector_pct)}`
              : "sector HHI, equal-weighted"
          }
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Identity resolution</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <ConfidenceBadge level={identity.identity_confidence} />
            <Badge variant="ink">
              {identity.key_type ? `${identity.key_type.toUpperCase()} KEY` : "UNKNOWN KEY"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="grid gap-px bg-line sm:grid-cols-2 lg:grid-cols-4">
            <InfoCell label="Match method" value={matchLabel(identity.match_method)} />
            <InfoCell
              label="Accounts linked"
              value={fmtInt(accounts.length)}
            />
            <InfoCell
              label="Depositories"
              value={
                identity.depositories
                  ? identity.depositories.toUpperCase().replace(/\+/g, " + ")
                  : "—"
              }
            />
            <InfoCell label="Snapshots observed" value={fmtInt(snapshots)} />
            <InfoCell label="First seen" value={identity.first_seen ?? "—"} />
            <InfoCell label="Last seen" value={identity.last_seen ?? "—"} />
            <InfoCell label="Observed names" value={fmtInt(nameVariants.length)} />
            <InfoCell label="Linked source keys" value={fmtInt(linkedIdentities.length)} />
          </div>
          {nameVariants.length > 0 && (
            <div className="border-t border-line">
              <div className="px-4 pt-3 font-mono text-[9px] font-bold tracking-[0.12em] text-muted uppercase">
                Observed name variants
              </div>
              <DataTable head={["Observed name", "Rows", "First seen", "Last seen"]}>
                {nameVariants.slice(0, 12).map((v, i) => (
                  <tr key={`${v.name}-${i}`} className="transition-colors hover:bg-[#eeeadf]">
                    <td className="px-3 py-[11px]">{v.name}</td>
                    <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                      {fmtInt(v.observations)}
                    </td>
                    <td className="px-3 py-[11px] font-mono text-[11px] text-muted">
                      {v.first_seen ?? "—"}
                    </td>
                    <td className="px-3 py-[11px] font-mono text-[11px] text-muted">
                      {v.last_seen ?? "—"}
                    </td>
                  </tr>
                ))}
              </DataTable>
              {nameVariants.length > 12 && (
                <p className="border-t border-line px-4 py-2 font-mono text-[9px] text-muted">
                  Showing first 12 of {nameVariants.length} observed names.
                </p>
              )}
            </div>
          )}
          {linkedIdentities.length > 0 && (
            <div className="space-y-1 border-t border-line px-4 py-3">
              <span className="block font-mono text-[9px] font-bold tracking-[0.12em] text-muted uppercase">
                Linked source identities
              </span>
              {linkedIdentities.map((l) => (
                <p key={l.source_key} className="font-mono text-[10px] text-muted">
                  <Link
                    href={`/shareholders/${l.source_key}`}
                    className="text-[#2849c5] hover:underline"
                  >
                    {l.source_key}
                  </Link>{" "}
                  · {matchLabel(l.match_method)} · {l.match_confidence} confidence
                </p>
              ))}
            </div>
          )}
        </CardContent>
        <p className="border-t border-line bg-[#e9e5da] px-4 py-[11px] font-mono text-[9px]/[1.45] text-muted">
          PAN-matched records resolve at high confidence. PAN-less account keys link only on exact
          normalized name + PIN match. Name variants and linked source keys stay attached for
          traceability.
        </p>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Demat accounts</CardTitle>
          <Badge variant={accounts.length > 1 ? "lime" : "default"}>
            {accounts.length > 1
              ? `${accounts.length} ACCOUNTS · MULTI-ACCOUNT`
              : `${accounts.length} ACCOUNT${accounts.length === 1 ? "" : "S"}`}
          </Badge>
        </CardHeader>
        <CardContent className="p-0">
          <DataTable
            head={[
              "Account",
              "Depository",
              "Companies",
              "Total qty",
              "First seen",
              "Last seen",
              "Source trace",
            ]}
          >
            {accounts.map((a, i) => (
              <tr key={`${a.suffix}-${a.depository}-${i}`} className="transition-colors hover:bg-[#eeeadf]">
                <td className="px-3 py-[11px] font-mono text-[11px]">••••{a.suffix}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">
                  {a.depository ? a.depository.toUpperCase().replace(/\+/g, " + ") : "—"}
                </td>
                <td className="px-3 py-[11px] text-right">{fmtInt(a.companies)}</td>
                <td className="px-3 py-[11px] text-right font-bold">{fmtInt(a.total_qty)}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">
                  {a.first_seen ?? "—"}
                </td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">
                  {a.last_seen ?? "—"}
                </td>
                <td className="max-w-[340px] px-3 py-[11px] font-mono text-[10px] text-muted">
                  <span className="block truncate" title={a.sources ?? ""}>
                    {a.sources ?? "—"}
                  </span>
                </td>
              </tr>
            ))}
            {accounts.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-muted">
                  No account trace available.
                </td>
              </tr>
            )}
          </DataTable>
        </CardContent>
        <p className="border-t border-line bg-[#e9e5da] px-4 py-[11px] font-mono text-[9px]/[1.45] text-muted">
          Account numbers are masked to the last 4 digits. Full identifiers and per-position source
          row stay behind the PII gate on each position detail.
        </p>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Current portfolio</CardTitle>
          <Badge variant="ink">LATEST SNAPSHOT</Badge>
        </CardHeader>
        <CardContent className="p-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 font-mono text-[10px] text-muted">
            <span>SORT:</span>
            {CURRENT_SORTS.map(([k, label]) => (
              <span key={k}>
                <SortLink
                  href={currentSortHref(k)}
                  label={label}
                  active={cSort === k}
                  dir={cDir}
                />
              </span>
            ))}
          </div>
          <DataTable
            head={[
              "Company",
              "ISIN",
              "Sector",
              "Industry",
              "Date",
              "Qty",
              "Accounts",
              "Change",
              "Depo",
              "Flags",
              "",
            ]}
          >
            {sortedCurrent.map((p, i) => (
              <tr key={`${p.isin}-${p.benpos_date}-${i}`} className="transition-colors hover:bg-[#eeeadf]">
                <td className="px-3 py-[11px]">
                  <PageLink href={`/companies/${p.isin}`}>{p.company_name ?? p.isin}</PageLink>
                </td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.isin}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.sector}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.industry}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.benpos_date}</td>
                <td className="px-3 py-[11px] text-right font-bold">{fmtInt(p.total_qty)}</td>
                <td className="px-3 py-[11px] text-right">
                  {p.accounts > 1 ? (
                    <Badge variant="lime">{fmtInt(p.accounts)} ACCTS</Badge>
                  ) : (
                    fmtInt(p.accounts)
                  )}
                </td>
                <td className="px-3 py-[11px]">
                  <MoveCell p={p} />
                </td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.depository ?? "—"}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-[#a12917]">{p.validation_flags ?? ""}</td>
                <td className="px-3 py-[11px]">
                  <Link
                    href={`/shareholders/${canonical}/${p.isin}?date=${p.benpos_date}`}
                    className="inline-grid h-[27px] w-[27px] place-items-center border border-ink hover:bg-lime"
                    aria-label="Position detail"
                  >
                    →
                  </Link>
                </td>
              </tr>
            ))}
            {sortedCurrent.length === 0 && (
              <tr>
                <td colSpan={11} className="px-3 py-6 text-center text-muted">
                  No current positions.
                </td>
              </tr>
            )}
          </DataTable>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sector &amp; industry exposure</CardTitle>
          <Badge>{sectorExposure.length ? `${sectorExposure.length} SECTORS` : "NO DATA"}</Badge>
        </CardHeader>
        <CardContent className="p-0">
          <DataTable head={["Sector", "Companies", "Company mix", "Industries", "Share of current portfolio"]}>
            {sectorExposure.map((s) => (
              <tr key={s.sector} className="transition-colors hover:bg-[#eeeadf]">
                <td className="px-3 py-[11px] font-medium">{s.sector}</td>
                <td className="px-3 py-[11px] font-bold">{fmtInt(s.company_count)}</td>
                <td className="max-w-[280px] px-3 py-[11px]">
                  <span className="block truncate text-[11px] text-muted" title={s.companies.join(", ")}>
                    {s.companies.join(", ")}
                  </span>
                </td>
                <td className="max-w-[220px] px-3 py-[11px]">
                  <span className="block truncate text-[11px] text-muted" title={s.industries.join(", ")}>
                    {s.industries.join(", ") || "—"}
                  </span>
                </td>
                <td className="px-3 py-[11px]">
                  <div className="flex items-center gap-2">
                    <div className="h-[8px] w-full max-w-[240px] border border-ink bg-[#e8e4d9]">
                      <div className="h-full bg-lime" style={{ width: `${Math.min(100, s.pct)}%` }} />
                    </div>
                    <span className="font-mono text-[11px]">{fmtPct(s.pct)}</span>
                  </div>
                </td>
              </tr>
            ))}
            {sectorExposure.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-muted">
                  No sector exposure.
                </td>
              </tr>
            )}
          </DataTable>
        </CardContent>
        <p className="border-t border-line bg-[#e9e5da] px-4 py-[11px] font-mono text-[9px]/[1.45] text-muted">
          Equal-weighted by company count; quantities across securities are not comparable. Unmapped
          companies appear as Unclassified. Industry values appear when present in the company map.
        </p>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Historical portfolio</CardTitle>
          <Badge variant="ink">ALL OBSERVED</Badge>
        </CardHeader>
        <CardContent className="p-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 font-mono text-[10px] text-muted">
            <span>SORT:</span>
            {HISTORY_SORTS.map(([k, label]) => (
              <span key={k}>
                <SortLink
                  href={historySortHref(k)}
                  label={label}
                  active={hSort === k}
                  dir={hDir}
                />
              </span>
            ))}
          </div>
          <DataTable
            head={[
              "Company",
              "ISIN",
              "Sector",
              "Industry",
              "Status",
              "First seen",
              "Last seen",
              "Duration",
              "Snapshots",
              "Re-entries",
              "Latest qty",
              "",
            ]}
          >
            {sortedHistory.map((p: HistoricalPortfolioRow) => (
              <tr key={p.isin} className="transition-colors hover:bg-[#eeeadf]">
                <td className="px-3 py-[11px]">
                  <PageLink href={`/companies/${p.isin}`}>{p.company_name ?? p.isin}</PageLink>
                </td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.isin}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.sector}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.industry}</td>
                <td className="px-3 py-[11px]">
                  <Badge variant={statusVariant(p.status)}>{p.status}</Badge>
                </td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.first_seen}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.last_seen}</td>
                <td className="px-3 py-[11px] font-mono text-[11px]">{fmtInt(p.duration_days)} d</td>
                <td className="px-3 py-[11px] font-mono text-[11px]">{fmtInt(p.snapshots_observed)}</td>
                <td className="px-3 py-[11px] font-mono text-[11px]">
                  {fmtInt(Math.max(Number(p.entry_count ?? 1) - 1, 0))}
                </td>
                <td className="px-3 py-[11px] text-right font-bold">{fmtInt(p.latest_qty)}</td>
                <td className="px-3 py-[11px]">
                  <Link
                    href={`/shareholders/${canonical}/${p.isin}?date=${p.last_seen}`}
                    className="inline-grid h-[27px] w-[27px] place-items-center border border-ink hover:bg-lime"
                    aria-label="Latest position detail"
                  >
                    →
                  </Link>
                </td>
              </tr>
            ))}
            {sortedHistory.length === 0 && (
              <tr>
                <td colSpan={12} className="px-3 py-6 text-center text-muted">
                  No observed positions.
                </td>
              </tr>
            )}
          </DataTable>
        </CardContent>
        {snapshots <= 1 && (
          <p className="border-t border-line bg-[#e9e5da] px-4 py-[11px] font-mono text-[9px]/[1.45] text-muted">
            First seen / holding duration / position changes and re-entries activate once a second
            weekly snapshot lands.
          </p>
        )}
      </Card>
    </div>
  );
}
