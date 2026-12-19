import Link from "next/link";
import { Suspense } from "react";
import { fmtInt, fmtPct } from "@/lib/format";
import { shareholderProfile } from "@/lib/queries";
import { isInvestorWatched } from "@/lib/watchlists";
import { Card, ConfidenceBadge, DataTable, PageLink, StatCard } from "@/components/ui";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { WatchlistToggleButton } from "@/components/watchlists/actions";

export default function ShareholderPage({ params }: { params: Promise<{ key: string }> }) {
  return (
    <Suspense fallback={<p className="py-10 font-mono text-sm text-muted">Loading investor…</p>}>
      <ShareholderContent params={params} />
    </Suspense>
  );
}

async function ShareholderContent({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  if (!/^ik_[0-9a-f]{16}$/.test(key)) {
    return <p className="py-10 text-muted">Invalid investor key.</p>;
  }
  const [profile, watched] = await Promise.all([
    shareholderProfile(key),
    isInvestorWatched(key),
  ]);
  const { identity, currentPortfolio, historicalPortfolio, sectorExposure } = profile;
  if (!identity) return <p className="py-10 text-muted">Unknown investor.</p>;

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
            {identity.investor_key} · KEY TYPE {identity.key_type ?? "—"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/history?tab=timeline&entity=investor&investor=${key}`}
            className="inline-flex h-9 items-center border-2 border-ink bg-panel px-3 font-mono text-[10px] font-extrabold uppercase hover:bg-lime"
          >
            History →
          </Link>
          <WatchlistToggleButton key={`investor:${key}`} kind="investor" value={key} initialWatched={watched} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-[15px] md:grid-cols-4">
        <StatCard label="Current holdings" value={fmtInt(currentPortfolio.length)} sub="held in latest snapshot" />
        <StatCard label="Historical companies" value={fmtInt(historicalPortfolio.length)} sub="ever observed" />
        <StatCard label="Sectors held" value={fmtInt(sectorExposure.length)} sub="current portfolio, by company count" />
        <StatCard label="Snapshots" value={fmtInt(snapshots)} sub="history depth" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Current portfolio</CardTitle>
          <Badge variant="ink">LATEST SNAPSHOT</Badge>
        </CardHeader>
        <CardContent className="p-0">
          <DataTable head={["Company", "ISIN", "Sector", "Date", "Qty", "Depo", "Flags", ""]}>
            {currentPortfolio.map((p, i) => (
              <tr key={`${p.isin}-${p.benpos_date}-${i}`} className="transition-colors hover:bg-[#eeeadf]">
                <td className="px-3 py-[11px]">
                  <PageLink href={`/companies/${p.isin}`}>{p.company_name ?? p.isin}</PageLink>
                </td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.isin}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.sector}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.benpos_date}</td>
                <td className="px-3 py-[11px] text-right font-bold">{fmtInt(p.total_qty)}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.depository ?? "—"}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-[#a12917]">{p.validation_flags ?? ""}</td>
                <td className="px-3 py-[11px]">
                  <Link
                    href={`/shareholders/${key}/${p.isin}?date=${p.benpos_date}`}
                    className="inline-grid h-[27px] w-[27px] place-items-center border border-ink hover:bg-lime"
                    aria-label="Position detail"
                  >
                    →
                  </Link>
                </td>
              </tr>
            ))}
            {currentPortfolio.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-muted">
                  No current positions.
                </td>
              </tr>
            )}
          </DataTable>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sector exposure</CardTitle>
          <Badge>{sectorExposure.length ? `${sectorExposure.length} SECTORS` : "NO DATA"}</Badge>
        </CardHeader>
        <CardContent className="p-0">
          <DataTable head={["Sector", "Companies", "Share of current portfolio"]}>
            {sectorExposure.map((s) => (
              <tr key={s.sector} className="transition-colors hover:bg-[#eeeadf]">
                <td className="px-3 py-[11px] font-medium">{s.sector}</td>
                <td className="px-3 py-[11px] font-bold">{fmtInt(s.company_count)}</td>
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
                <td colSpan={3} className="px-3 py-6 text-center text-muted">
                  No sector exposure.
                </td>
              </tr>
            )}
          </DataTable>
        </CardContent>
        <p className="border-t border-line bg-[#e9e5da] px-4 py-[11px] font-mono text-[9px]/[1.45] text-muted">
          Equal-weighted by company count; quantities across securities are not comparable. Unmapped
          companies appear as Unclassified.
        </p>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Historical portfolio</CardTitle>
          <Badge variant="ink">ALL OBSERVED</Badge>
        </CardHeader>
        <CardContent className="p-0">
          <DataTable
            head={[
              "Company",
              "ISIN",
              "Sector",
              "Status",
              "First seen",
              "Last seen",
              "Duration",
              "Snapshots",
              "Latest qty",
              "",
            ]}
          >
            {historicalPortfolio.map((p) => (
              <tr key={p.isin} className="transition-colors hover:bg-[#eeeadf]">
                <td className="px-3 py-[11px]">
                  <PageLink href={`/companies/${p.isin}`}>{p.company_name ?? p.isin}</PageLink>
                </td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.isin}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.sector}</td>
                <td className="px-3 py-[11px]">
                  <Badge variant={statusVariant(p.status)}>{p.status}</Badge>
                </td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.first_seen}</td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{p.last_seen}</td>
                <td className="px-3 py-[11px] font-mono text-[11px]">{fmtInt(p.duration_days)} d</td>
                <td className="px-3 py-[11px] font-mono text-[11px]">{fmtInt(p.snapshots_observed)}</td>
                <td className="px-3 py-[11px] text-right font-bold">{fmtInt(p.latest_qty)}</td>
                <td className="px-3 py-[11px]">
                  <Link
                    href={`/shareholders/${key}/${p.isin}?date=${p.last_seen}`}
                    className="inline-grid h-[27px] w-[27px] place-items-center border border-ink hover:bg-lime"
                    aria-label="Latest position detail"
                  >
                    →
                  </Link>
                </td>
              </tr>
            ))}
            {historicalPortfolio.length === 0 && (
              <tr>
                <td colSpan={10} className="px-3 py-6 text-center text-muted">
                  No observed positions.
                </td>
              </tr>
            )}
          </DataTable>
        </CardContent>
        {snapshots <= 1 && (
          <p className="border-t border-line bg-[#e9e5da] px-4 py-[11px] font-mono text-[9px]/[1.45] text-muted">
            First seen / holding duration activate once a second weekly snapshot lands.
          </p>
        )}
      </Card>
    </div>
  );
}
