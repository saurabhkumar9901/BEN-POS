import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import {
  WATCHLIST_TABS,
  watchlistOverview,
  type WatchlistActivity,
  type WatchlistCompanyRow,
  type WatchlistGroupSummary,
  type WatchlistMovementAlert,
  type WatchlistScopeTag,
  type WatchlistShareholderRow,
  type WatchlistSignalAlert,
  type WatchlistTab,
} from "@/lib/watchlists";
import { fmtInt, fmtPct } from "@/lib/format";
import { ConfidenceBadge, DataTable, SectionHeading, StatCard } from "@/components/ui";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  WatchlistAddPicker,
  WatchlistCreateGroupForm,
  WatchlistRemoveButton,
  WatchlistRenameGroupForm,
} from "@/components/watchlists/actions";

type SP = { [k: string]: string | string[] | undefined };
type Dir = "asc" | "desc";

function spGet(sp: SP, k: string): string {
  const v = sp[k];
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

/* -------------------------------------------------------------------------- */
/* Formatting helpers                                                         */
/* -------------------------------------------------------------------------- */

function fmtNum(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: digits }).format(v);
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

/* -------------------------------------------------------------------------- */
/* Sorting helpers                                                            */
/* -------------------------------------------------------------------------- */

function defaultDirForNameSorts(nameSorts: readonly string[]) {
  return (sort: string): Dir => (nameSorts.includes(sort) ? "asc" : "desc");
}

function pickSort<T extends readonly string[]>(
  rawSort: string,
  rawDir: string,
  allowed: T,
  fallback: T[number],
  defaultDirFor: (sort: string) => Dir
): { sort: T[number]; dir: Dir } {
  const s = rawSort.trim().toLowerCase();
  const sort = (allowed as readonly string[]).includes(s) ? (s as T[number]) : fallback;
  const d = rawDir.trim().toLowerCase();
  const dir = d === "asc" || d === "desc" ? d : defaultDirFor(sort);
  return { sort, dir };
}

function compareValues(
  a: string | number | null | undefined,
  b: string | number | null | undefined,
  dir: Dir
): number {
  const aMissing = a === null || a === undefined || a === "";
  const bMissing = b === null || b === undefined || b === "";
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;
  if (typeof a === "number" && typeof b === "number") {
    return dir === "asc" ? a - b : b - a;
  }
  const cmp = String(a).localeCompare(String(b));
  return dir === "asc" ? cmp : -cmp;
}

function sortRows<T>(
  rows: T[],
  sort: string,
  dir: Dir,
  valueOf: (row: T, sort: string) => string | number | null | undefined
): T[] {
  return [...rows].sort((a, b) => compareValues(valueOf(a, sort), valueOf(b, sort), dir));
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

function EmptyBox({ children }: { children: ReactNode }) {
  return (
    <div className="border border-ink bg-panel p-6 font-mono text-[11px] leading-relaxed text-muted">
      {children}
    </div>
  );
}

function SortLink({
  k,
  label,
  base,
  active,
  dir,
  defaultDirFor,
}: {
  k: string;
  label: string;
  base: URLSearchParams;
  active: string;
  dir: Dir;
  defaultDirFor: (sort: string) => Dir;
}) {
  const p = new URLSearchParams(base);
  p.set("sort", k);
  p.set("dir", active === k ? (dir === "asc" ? "desc" : "asc") : defaultDirFor(k));
  const arrow = active === k ? (dir === "desc" ? " ↓" : " ↑") : "";
  return (
    <Link href={`/watchlists?${p.toString()}`} className="hover:text-ink hover:underline">
      {label}
      {arrow}
    </Link>
  );
}

function SortBar({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10px] text-muted">
      <span>SORT</span>
      {children}
    </div>
  );
}

function ObservedCell({
  observed,
  exitFlagged,
  lastObserved,
}: {
  observed: boolean;
  exitFlagged: boolean;
  lastObserved: string | null;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="flex flex-wrap items-center gap-1">
        <Badge variant={observed ? "lime" : "orange"}>
          {observed ? "Observed" : "Not observed on latest date"}
        </Badge>
        {exitFlagged && <Badge variant="pink">Exit flag</Badge>}
      </span>
      {!observed && (
        <span className="font-mono text-[9px] leading-tight text-muted">
          {lastObserved ? `last observed ${lastObserved}` : "no observation on record"}
          {exitFlagged ? " · observed on previous snapshot" : ""}
        </span>
      )}
    </div>
  );
}

function StaleNote({ stale, asOf }: { stale: boolean; asOf: string | null }) {
  if (!stale || !asOf) return null;
  return <span className="block font-mono text-[8px] text-muted">as of {asOf}</span>;
}

const SCOPE_VARIANT: Record<string, "orange" | "blue" | "pink" | "lime"> = {
  company: "orange",
  shareholder: "blue",
  group: "pink",
};

function ScopeTags({ tags }: { tags: WatchlistScopeTag[] }) {
  if (!tags.length) return <span className="text-muted">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <Badge
          key={`${tag.kind}:${tag.id}`}
          variant={SCOPE_VARIANT[tag.kind] ?? "lime"}
          title={tag.label}
          className="max-w-[220px] truncate"
        >
          {tag.kind === "company" ? "Company" : tag.kind === "shareholder" ? "Shareholder" : "Group"}:{" "}
          {tag.label}
        </Badge>
      ))}
    </span>
  );
}

const tabClass = (active: boolean) =>
  `inline-flex h-9 items-center border-2 border-ink px-4 font-mono text-[11px] font-extrabold tracking-wider uppercase ${
    active ? "bg-ink text-lime" : "bg-panel hover:bg-lime hover:text-ink"
  }`;

const TAB_LABELS: Record<WatchlistTab, string> = {
  companies: "Companies",
  shareholders: "Shareholders",
  groups: "Investor Groups",
  activity: "Activity",
};

const COMPANY_SORTS = [
  "company",
  "holders",
  "qty",
  "hhi",
  "top10",
  "holder_delta",
  "qty_delta",
  "entries",
  "exits",
  "signals",
  "observed",
] as const;

const SHAREHOLDER_SORTS = [
  "investor",
  "companies",
  "qty",
  "entries",
  "exits",
  "activity",
  "signals",
  "observed",
] as const;

const GROUP_SORTS = [
  "name",
  "members",
  "observed",
  "positions",
  "companies",
  "entries",
  "exits",
  "signals",
] as const;

function companySortValue(row: WatchlistCompanyRow, sort: string) {
  switch (sort) {
    case "company":
      return (row.company_name ?? row.isin).toLowerCase();
    case "holders":
      return row.active_holders;
    case "qty":
      return row.total_qty;
    case "hhi":
      return row.hhi;
    case "top10":
      return row.top10_pct;
    case "holder_delta":
      return row.holder_delta;
    case "qty_delta":
      return row.qty_delta;
    case "entries":
      return row.entries;
    case "exits":
      return row.exits;
    case "signals":
      return row.signal_count;
    case "observed":
      return row.observed ? 0 : 1;
    default:
      return null;
  }
}

function shareholderSortValue(row: WatchlistShareholderRow, sort: string) {
  switch (sort) {
    case "investor":
      return (row.holder ?? row.investor_key).toLowerCase();
    case "companies":
      return row.active_companies;
    case "qty":
      return row.total_qty;
    case "entries":
      return row.entries;
    case "exits":
      return row.exits;
    case "activity":
      return row.activity_count;
    case "signals":
      return row.signal_count;
    case "observed":
      return row.observed ? 0 : 1;
    default:
      return null;
  }
}

function groupSortValue(row: WatchlistGroupSummary, sort: string) {
  switch (sort) {
    case "name":
      return row.name.toLowerCase();
    case "members":
      return row.member_count;
    case "observed":
      return row.member_count > 0 ? row.observed_members / row.member_count : 0;
    case "positions":
      return row.active_positions;
    case "companies":
      return row.active_companies;
    case "entries":
      return row.entries;
    case "exits":
      return row.exits;
    case "signals":
      return row.signal_count;
    default:
      return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Companies tab                                                              */
/* -------------------------------------------------------------------------- */

async function CompaniesTab({ sp, overview }: { sp: SP; overview: Awaited<ReturnType<typeof watchlistOverview>> }) {
  const date = overview.date as string;
  const defaultDirFor = defaultDirForNameSorts(["company", "observed"]);
  const { sort, dir } = pickSort(
    spGet(sp, "sort"),
    spGet(sp, "dir"),
    COMPANY_SORTS,
    "company",
    defaultDirFor
  );
  const base = new URLSearchParams({ tab: "companies" });
  const rows = sortRows(overview.companies, sort, dir, companySortValue);

  return (
    <div className="space-y-3">
      <div className="border border-ink bg-ink p-[10px]">
        <WatchlistAddPicker
          kind="company"
          date={date}
          action="add-company"
          label="Add company to watchlist"
          placeholder="Search company or ISIN to add…"
        />
      </div>

      <SortBar>
        <span>
          <SortLink k="company" label="Company" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="holders" label="Active holders" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="qty" label="Total qty" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="hhi" label="HHI" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="top10" label="Top-10 %" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="holder_delta" label="Holder Δ" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="qty_delta" label="Qty Δ" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="entries" label="Entries" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="exits" label="Exits" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="signals" label="Signals" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="observed" label="Observed" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
      </SortBar>

      {rows.length === 0 ? (
        <EmptyBox>
          No companies watched yet. Search above to add a company; monitoring starts on the latest
          observed snapshot ({date}).
        </EmptyBox>
      ) : (
        <DataTable
          head={[
            "Company",
            "ISIN",
            "Active holders",
            "Total qty",
            "HHI",
            "Top-10 %",
            "Holder Δ",
            "Qty Δ",
            "Entries / exits",
            "Signals",
            "Observed",
            "",
          ]}
        >
          {rows.map((r) => {
            const label = r.company_name ?? r.isin;
            const profileDate = r.last_observed_date ?? date;
            return (
              <tr key={r.isin} className="transition-colors hover:bg-[#eeeadf]">
                <td className="max-w-[220px] px-3 py-[11px]">
                  <Link
                    href={`/companies/${r.isin}?date=${profileDate}`}
                    className="font-medium text-[#2849c5] hover:underline"
                  >
                    {label}
                  </Link>
                  {r.comparison_date && (
                    <span className="block font-mono text-[9px] text-muted">
                      deltas vs {r.comparison_date}
                    </span>
                  )}
                </td>
                <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{r.isin}</td>
                <td className="px-3 py-[11px] text-right">
                  {fmtMaybeInt(r.active_holders)}
                  <StaleNote stale={r.metrics_stale} asOf={r.as_of_date} />
                </td>
                <td className="px-3 py-[11px] text-right">{fmtMaybeInt(r.total_qty)}</td>
                <td className="px-3 py-[11px] text-right">{fmtMaybeNum(r.hhi, 1)}</td>
                <td className="px-3 py-[11px] text-right">
                  {r.top10_pct === null ? "—" : fmtPct(r.top10_pct)}
                </td>
                <td className="px-3 py-[11px] text-right font-bold">{fmtSignedInt(r.holder_delta)}</td>
                <td className="px-3 py-[11px] text-right font-bold">{fmtSignedInt(r.qty_delta)}</td>
                <td className="px-3 py-[11px] text-right">
                  {r.entries === null && r.exits === null
                    ? "—"
                    : `${fmtMaybeInt(r.entries)} / ${fmtMaybeInt(r.exits)}`}
                </td>
                <td className="px-3 py-[11px] text-right">
                  {r.signal_count > 0 ? (
                    <Link
                      href={`/signals?date=${date}&tab=companies&q=${r.isin}`}
                      className="font-bold text-[#2849c5] hover:underline"
                    >
                      {fmtInt(r.signal_count)}
                    </Link>
                  ) : (
                    "0"
                  )}
                </td>
                <td className="px-3 py-[11px]">
                  <ObservedCell
                    observed={r.observed}
                    exitFlagged={r.exit_flagged}
                    lastObserved={r.last_observed_date}
                  />
                </td>
                <td className="px-3 py-[11px]">
                  <WatchlistRemoveButton
                    action="remove-company"
                    payload={{ isin: r.isin }}
                    ariaLabel={`Remove ${label} from watchlist`}
                  />
                </td>
              </tr>
            );
          })}
        </DataTable>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Shareholders tab                                                           */
/* -------------------------------------------------------------------------- */

async function ShareholdersTab({ sp, overview }: { sp: SP; overview: Awaited<ReturnType<typeof watchlistOverview>> }) {
  const date = overview.date as string;
  const defaultDirFor = defaultDirForNameSorts(["investor", "observed"]);
  const { sort, dir } = pickSort(
    spGet(sp, "sort"),
    spGet(sp, "dir"),
    SHAREHOLDER_SORTS,
    "investor",
    defaultDirFor
  );
  const base = new URLSearchParams({ tab: "shareholders" });
  const rows = sortRows(overview.shareholders, sort, dir, shareholderSortValue);

  return (
    <div className="space-y-3">
      <div className="border border-ink bg-ink p-[10px]">
        <WatchlistAddPicker
          kind="investor"
          date={date}
          action="add-investor"
          label="Add shareholder to watchlist"
          placeholder="Search investor or key to add…"
        />
      </div>

      <SortBar>
        <span>
          <SortLink k="investor" label="Investor" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="companies" label="Active companies" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="qty" label="Total qty" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="entries" label="Entries" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="exits" label="Exits" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="activity" label="Activity" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="signals" label="Signals" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
        <span>
          <SortLink k="observed" label="Observed" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
        </span>
      </SortBar>

      {rows.length === 0 ? (
        <EmptyBox>
          No shareholders watched yet. Search above to add an investor; monitoring starts on the
          latest observed snapshot ({date}).
        </EmptyBox>
      ) : (
        <DataTable
          head={[
            "Investor",
            "Investor key",
            "Active companies",
            "Total qty",
            "Entries",
            "Exits",
            "Activity",
            "Signals",
            "Observed",
            "",
          ]}
        >
          {rows.map((r) => {
            const label = r.holder ?? r.investor_key;
            return (
              <tr key={r.investor_key} className="transition-colors hover:bg-[#eeeadf]">
                <td className="max-w-[240px] px-3 py-[11px]">
                  <span className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/shareholders/${r.investor_key}`}
                      className="font-medium text-[#2849c5] hover:underline"
                    >
                      {label}
                    </Link>
                    <ConfidenceBadge level={r.identity_confidence} />
                  </span>
                </td>
                <td className="px-3 py-[11px] font-mono text-[9px] text-muted">{r.investor_key}</td>
                <td className="px-3 py-[11px] text-right">
                  {fmtMaybeInt(r.active_companies)}
                  <StaleNote stale={r.metrics_stale} asOf={r.as_of_date} />
                </td>
                <td className="px-3 py-[11px] text-right">{fmtMaybeInt(r.total_qty)}</td>
                <td className="px-3 py-[11px] text-right font-bold">{fmtMaybeInt(r.entries)}</td>
                <td className="px-3 py-[11px] text-right font-bold">{fmtMaybeInt(r.exits)}</td>
                <td className="px-3 py-[11px] text-right">{fmtMaybeInt(r.activity_count)}</td>
                <td className="px-3 py-[11px] text-right">
                  {r.signal_count > 0 ? (
                    <Link
                      href={`/signals?date=${date}&tab=investors&q=${r.investor_key}`}
                      className="font-bold text-[#2849c5] hover:underline"
                    >
                      {fmtInt(r.signal_count)}
                    </Link>
                  ) : (
                    "0"
                  )}
                </td>
                <td className="px-3 py-[11px]">
                  <ObservedCell
                    observed={r.observed}
                    exitFlagged={r.exit_flagged}
                    lastObserved={r.last_observed_date}
                  />
                </td>
                <td className="px-3 py-[11px]">
                  <WatchlistRemoveButton
                    action="remove-investor"
                    payload={{ investor_key: r.investor_key }}
                    ariaLabel={`Remove ${label} from watchlist`}
                  />
                </td>
              </tr>
            );
          })}
        </DataTable>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Investor groups tab                                                        */
/* -------------------------------------------------------------------------- */

function GroupDetail({
  group,
  date,
  previousDate,
  limitedHistory,
}: {
  group: WatchlistGroupSummary;
  date: string;
  previousDate: string | null;
  limitedHistory: boolean;
}) {
  const backHref = `/watchlists?tab=groups`;
  return (
    <div className="space-y-3 border-t-2 border-ink pt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={backHref} className="font-mono text-[10px] text-muted hover:text-ink hover:underline">
            ← ALL GROUPS
          </Link>
          <h3 className="mt-1 text-[20px] font-bold tracking-tight">{group.name}</h3>
          <p className="font-mono text-[9px] text-muted">
            {group.member_count} member{group.member_count === 1 ? "" : "s"} · updated{" "}
            {group.updated_at.slice(0, 10)}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <WatchlistRenameGroupForm key={group.id} groupId={group.id} initialName={group.name} />
          <WatchlistRemoveButton
            action="delete-group"
            payload={{ group_id: group.id }}
            label="Delete group"
            confirmText={`Delete investor group "${group.name}"? This removes the group and its members.`}
            ariaLabel={`Delete group ${group.name}`}
            tone="danger"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-[15px] md:grid-cols-4">
        <StatCard
          label="Members"
          value={fmtInt(group.member_count)}
          sub={`${fmtInt(group.observed_members)} observed on ${date}`}
        />
        <StatCard
          label="Active positions"
          value={fmtInt(group.active_positions)}
          sub={`${fmtInt(group.active_companies)} active companies · member–company holdings on ${date}`}
        />
        <StatCard
          label="Entries / exits"
          value={
            group.entries === null && group.exits === null
              ? "—"
              : `${fmtMaybeInt(group.entries)} / ${fmtMaybeInt(group.exits)}`
          }
          sub={
            limitedHistory
              ? "no prior snapshot to compare"
              : `vs ${previousDate ?? "previous observed snapshot"} · ${fmtInt(group.activity_count ?? 0)} changes`
          }
        />
        <StatCard
          label="Signals"
          value={fmtInt(group.signal_count)}
          sub={
            group.exit_flagged_members > 0
              ? `${fmtInt(group.exit_flagged_members)} exit-flagged member${group.exit_flagged_members === 1 ? "" : "s"}`
              : "latest-date member signals"
          }
        />
      </div>

      <Note>
        Group summary counts active member–company positions on the latest observed snapshot ({date}).
        Quantities are not summed across securities as portfolio value. Entries and exits compare
        member movements to the previous observed snapshot{limitedHistory ? " (not available on a single snapshot)" : ""}.
      </Note>

      <div className="border border-ink bg-ink p-[10px]">
        <WatchlistAddPicker
          kind="investor"
          date={date}
          action="add-group-member"
          extra={{ group_id: group.id }}
          label="Add member to group"
          placeholder="Search investor or key to add to group…"
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Member activity</CardTitle>
          <Badge>{fmtInt(group.member_count)} MEMBERS</Badge>
        </CardHeader>
        <CardContent className="p-0">
          {group.members.length === 0 ? (
            <div className="p-6 font-mono text-[11px] text-muted">
              No members yet. Search investors above to add them to this group.
            </div>
          ) : (
            <DataTable
              head={[
                "Investor",
                "Key",
                "Active companies",
                "Entries",
                "Exits",
                "Activity",
                "Signals",
                "Observed",
                "",
              ]}
            >
              {group.members.map((m) => {
                const label = m.holder ?? m.investor_key;
                return (
                  <tr key={m.investor_key} className="transition-colors hover:bg-[#eeeadf]">
                    <td className="max-w-[220px] px-3 py-[11px]">
                      <Link
                        href={`/shareholders/${m.investor_key}`}
                        className="font-medium text-[#2849c5] hover:underline"
                      >
                        {label}
                      </Link>
                    </td>
                    <td className="px-3 py-[11px] font-mono text-[9px] text-muted">{m.investor_key}</td>
                    <td className="px-3 py-[11px] text-right">
                      {fmtMaybeInt(m.active_companies)}
                      <StaleNote stale={m.metrics_stale} asOf={m.as_of_date} />
                    </td>
                    <td className="px-3 py-[11px] text-right font-bold">{fmtMaybeInt(m.entries)}</td>
                    <td className="px-3 py-[11px] text-right font-bold">{fmtMaybeInt(m.exits)}</td>
                    <td className="px-3 py-[11px] text-right">{fmtMaybeInt(m.activity_count)}</td>
                    <td className="px-3 py-[11px] text-right">
                      {m.signal_count > 0 ? (
                        <Link
                          href={`/signals?date=${date}&tab=investors&q=${m.investor_key}`}
                          className="font-bold text-[#2849c5] hover:underline"
                        >
                          {fmtInt(m.signal_count)}
                        </Link>
                      ) : (
                        "0"
                      )}
                    </td>
                    <td className="px-3 py-[11px]">
                      <ObservedCell
                        observed={m.observed}
                        exitFlagged={m.exit_flagged}
                        lastObserved={m.last_observed_date}
                      />
                    </td>
                    <td className="px-3 py-[11px]">
                      <WatchlistRemoveButton
                        action="remove-group-member"
                        payload={{ group_id: group.id, investor_key: m.investor_key }}
                        ariaLabel={`Remove ${label} from group ${group.name}`}
                      />
                    </td>
                  </tr>
                );
              })}
            </DataTable>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Company overlap</CardTitle>
          <Badge>{fmtInt(group.overlaps.length)} COMPANIES</Badge>
        </CardHeader>
        <CardContent className="p-0">
          {group.overlaps.length === 0 ? (
            <div className="p-6 font-mono text-[11px] text-muted">
              No active holdings across group members on {date}.
            </div>
          ) : (
            <DataTable head={["Company", "ISIN", "Members", "Held by"]}>
              {group.overlaps.map((o) => (
                <tr key={o.isin} className="transition-colors hover:bg-[#eeeadf]">
                  <td className="max-w-[240px] px-3 py-[11px]">
                    <Link
                      href={`/companies/${o.isin}?date=${date}`}
                      className="font-medium text-[#2849c5] hover:underline"
                    >
                      {o.company_name ?? o.isin}
                    </Link>
                  </td>
                  <td className="px-3 py-[11px] font-mono text-[9px] text-muted">{o.isin}</td>
                  <td className="px-3 py-[11px] text-right font-bold">{fmtInt(o.member_count)}</td>
                  <td className="px-3 py-[11px] text-[11px]">
                    {o.members.map((m, i) => (
                      <span key={m.investor_key}>
                        {i > 0 && ", "}
                        <Link
                          href={`/shareholders/${m.investor_key}`}
                          className="text-[#2849c5] hover:underline"
                        >
                          {m.holder ?? m.investor_key}
                        </Link>
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
            </DataTable>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

async function GroupsTab({ sp, overview }: { sp: SP; overview: Awaited<ReturnType<typeof watchlistOverview>> }) {
  const date = overview.date as string;
  const defaultDirFor = defaultDirForNameSorts(["name", "observed"]);
  const { sort, dir } = pickSort(
    spGet(sp, "sort"),
    spGet(sp, "dir"),
    GROUP_SORTS,
    "name",
    defaultDirFor
  );
  const selectedGroupId = spGet(sp, "group").trim();
  const selectedGroup = selectedGroupId
    ? overview.groups.find((g) => g.id === selectedGroupId) ?? null
    : null;
  const base = new URLSearchParams({ tab: "groups" });
  if (selectedGroupId) base.set("group", selectedGroupId);
  const rows = sortRows(overview.groups, sort, dir, groupSortValue);

  return (
    <div className="space-y-3">
      <WatchlistCreateGroupForm />

      {overview.groups.length === 0 ? (
        <EmptyBox>
          No investor groups yet. Create a named cohort above, then add investors to monitor group
          activity, member positions, and company overlap.
        </EmptyBox>
      ) : (
        <>
          <SortBar>
            <span>
              <SortLink k="name" label="Group" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="members" label="Members" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="observed" label="Observed members" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="positions" label="Active positions" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="companies" label="Active companies" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="entries" label="Entries" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="exits" label="Exits" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
            <span>
              <SortLink k="signals" label="Signals" base={base} active={sort} dir={dir} defaultDirFor={defaultDirFor} />
            </span>
          </SortBar>
          <DataTable
            head={[
              "Group",
              "Members",
              "Observed members",
              "Active positions",
              "Active companies",
              "Entries / exits",
              "Signals",
              "",
            ]}
          >
            {rows.map((g) => {
              const href = `/watchlists?${new URLSearchParams({ tab: "groups", group: g.id }).toString()}`;
              return (
                <tr key={g.id} className="transition-colors hover:bg-[#eeeadf]">
                  <td className="max-w-[240px] px-3 py-[11px]">
                    <Link href={href} className="font-medium text-[#2849c5] hover:underline">
                      {g.name}
                    </Link>
                  </td>
                  <td className="px-3 py-[11px] text-right font-bold">{fmtInt(g.member_count)}</td>
                  <td className="px-3 py-[11px] text-right">{fmtInt(g.observed_members)}</td>
                  <td className="px-3 py-[11px] text-right font-bold">{fmtInt(g.active_positions)}</td>
                  <td className="px-3 py-[11px] text-right">{fmtInt(g.active_companies)}</td>
                  <td className="px-3 py-[11px] text-right">
                    {g.entries === null && g.exits === null
                      ? "—"
                      : `${fmtMaybeInt(g.entries)} / ${fmtMaybeInt(g.exits)}`}
                  </td>
                  <td className="px-3 py-[11px] text-right">{fmtInt(g.signal_count)}</td>
                  <td className="px-3 py-[11px] text-right">
                    <Link
                      href={href}
                      className="inline-flex h-7 items-center border border-ink bg-panel px-2 font-mono text-[9px] font-bold uppercase hover:bg-lime"
                    >
                      Open →
                    </Link>
                  </td>
                </tr>
              );
            })}
          </DataTable>
        </>
      )}

      {selectedGroupId && !selectedGroup && (
        <Note>Selected group was not found. Choose a group from the table above.</Note>
      )}
      {selectedGroup && (
        <GroupDetail
          group={selectedGroup}
          date={date}
          previousDate={overview.previous_date}
          limitedHistory={overview.limited_history}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Activity tab                                                               */
/* -------------------------------------------------------------------------- */

function movementVariant(status: string): "lime" | "orange" | "pink" | "default" {
  if (status === "NEW" || status === "REENTERED" || status === "ACCUMULATION") return "lime";
  if (status === "EXIT" || status === "REDUCTION") return "orange";
  return "default";
}

function severityVariant(severity: string): "high" | "medium" | "low" | "default" {
  if (severity === "high" || severity === "medium" || severity === "low") return severity;
  return "default";
}

function MovementAlertRow({ m }: { m: WatchlistMovementAlert }) {
  const companyLabel = m.company_name ?? m.isin ?? "—";
  const investorLabel = m.holder ?? m.investor_key ?? "—";
  const companyDate = m.kind === "absence" ? (m.from_date ?? m.to_date) : m.to_date;
  return (
    <tr className="transition-colors hover:bg-[#eeeadf]">
      <td className="px-3 py-[11px]">
        <span className="flex flex-wrap items-center gap-1">
          <Badge variant={movementVariant(m.status)}>{m.label}</Badge>
          {m.material && <Badge variant="ink">Material</Badge>}
        </span>
        {m.note && (
          <span className="mt-1 block max-w-[260px] font-mono text-[9px] leading-relaxed text-muted">
            {m.note}
          </span>
        )}
      </td>
      <td className="max-w-[200px] px-3 py-[11px]">
        {m.isin ? (
          <Link
            href={`/companies/${m.isin}?date=${companyDate}`}
            className="font-medium text-[#2849c5] hover:underline"
          >
            {companyLabel}
          </Link>
        ) : (
          <span className="text-muted">—</span>
        )}
      </td>
      <td className="max-w-[200px] px-3 py-[11px]">
        {m.investor_key ? (
          <Link
            href={`/shareholders/${m.investor_key}`}
            className="font-medium text-[#2849c5] hover:underline"
          >
            {investorLabel}
          </Link>
        ) : (
          <span className="text-muted">—</span>
        )}
      </td>
      <td className="px-3 py-[11px] text-right">
        {m.prev_qty_adj === null && m.cur_qty_adj === null
          ? "—"
          : `${fmtMaybeInt(m.prev_qty_adj)} → ${fmtMaybeInt(m.cur_qty_adj)}`}
      </td>
      <td className="px-3 py-[11px] text-right font-bold">{fmtSignedInt(m.delta_qty_adj)}</td>
      <td className="px-3 py-[11px] text-right">{fmtSignedPct(m.delta_pct)}</td>
      <td className="px-3 py-[11px] font-mono text-[10px]">
        {m.from_date ?? "—"} → {m.to_date}
      </td>
      <td className="px-3 py-[11px]">
        <ScopeTags tags={m.scope_tags} />
      </td>
    </tr>
  );
}

function SignalAlertRow({ s }: { s: WatchlistSignalAlert }) {
  const isCompany = s.entity_type === "company";
  const entityLabel = isCompany
    ? (s.company_name ?? s.isin ?? "—")
    : (s.holder ?? s.investor_key ?? "—");
  const entityHref = isCompany
    ? `/companies/${s.isin}?date=${s.benpos_date}`
    : `/shareholders/${s.investor_key}`;
  return (
    <tr className="transition-colors hover:bg-[#eeeadf]">
      <td className="px-3 py-[11px]">
        <Badge variant={severityVariant(s.severity)}>{s.severity}</Badge>
      </td>
      <td className="max-w-[420px] px-3 py-[11px]">
        <span className="block font-bold">{s.signal_label}</span>
        <span className="mt-0.5 block font-mono text-[9px] leading-relaxed text-muted">
          {s.explanation}
        </span>
      </td>
      <td className="max-w-[220px] px-3 py-[11px]">
        <Link href={entityHref} className="font-medium text-[#2849c5] hover:underline">
          {entityLabel}
        </Link>
        <span className="block font-mono text-[9px] text-muted">
          {isCompany ? s.isin : s.investor_key}
          {!isCompany && (s.company_name || s.isin) ? ` · ${s.company_name ?? s.isin}` : ""}
        </span>
      </td>
      <td className="px-3 py-[11px] text-right font-bold">{fmtNum(s.score, 1)}</td>
      <td className="px-3 py-[11px] text-right font-mono text-[10px]">
        {s.window_weeks === null ? "Streak" : `${s.window_weeks}w`}
      </td>
      <td className="px-3 py-[11px]">
        <ScopeTags tags={s.scope_tags} />
      </td>
    </tr>
  );
}

function ActivityTab({
  activity,
  hasWatched,
}: {
  activity: WatchlistActivity;
  hasWatched: boolean;
}) {
  const date = activity.date;
  const movements = activity.movements;
  const signals = activity.signals;

  return (
    <div className="space-y-4">
      {activity.limited_history ? (
        <Note>
          Only {activity.snapshot_count} observed snapshot ({date ?? "none"}) is available, so there
          is no prior snapshot to compare. Entries, exits, re-entries, and quantity changes will
          appear once a second observed snapshot lands. Latest-date signals are still shown below.
        </Note>
      ) : (
        <Note>
          Comparing latest observed snapshot {date} against previous observed snapshot{" "}
          {activity.previous_date}. Movement alerts cover watched companies, watched shareholders,
          and investor-group members. Material flag marks quantity increases/decreases of at least ±
          {activity.material_change_pct}%.
        </Note>
      )}

      {!hasWatched ? (
        <EmptyBox>
          No watchlists configured. Add companies, shareholders, or investor groups to see latest
          observed activity and signals here.
        </EmptyBox>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Movement alerts</CardTitle>
              <Badge>{fmtInt(movements.length)} ALERTS</Badge>
            </CardHeader>
            <CardContent className="p-0">
              {activity.limited_history ? (
                <div className="p-6 font-mono text-[11px] leading-relaxed text-muted">
                  No prior snapshot to compare. Movement alerts are unavailable on a single-snapshot
                  dataset.
                </div>
              ) : movements.length === 0 ? (
                <div className="p-6 font-mono text-[11px] leading-relaxed text-muted">
                  No movement alerts for the latest observed snapshot.
                </div>
              ) : (
                <DataTable
                  head={[
                    "Status",
                    "Company",
                    "Investor",
                    "Qty",
                    "Δ qty",
                    "Δ %",
                    "Comparison",
                    "Scope",
                  ]}
                >
                  {movements.map((m) => (
                    <MovementAlertRow key={m.id} m={m} />
                  ))}
                </DataTable>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Latest-date signals</CardTitle>
              <Badge>{fmtInt(signals.length)} SIGNALS</Badge>
            </CardHeader>
            <CardContent className="p-0">
              {signals.length === 0 ? (
                <div className="p-6 font-mono text-[11px] leading-relaxed text-muted">
                  No latest-date signals for watched companies, shareholders, or group members.
                </div>
              ) : (
                <DataTable head={["Severity", "Signal", "Entity", "Score", "Window", "Scope"]}>
                  {signals.map((s) => (
                    <SignalAlertRow key={s.id} s={s} />
                  ))}
                </DataTable>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Page                                                                       */
/* -------------------------------------------------------------------------- */

export default function WatchlistsPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <Suspense fallback={<p className="py-10 font-mono text-sm text-muted">Loading watchlists…</p>}>
      <WatchlistsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function WatchlistsContent({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const overview = await watchlistOverview();
  if (!overview.date) {
    return (
      <div className="space-y-4 pt-6">
        <SectionHeading
          number="09"
          kicker="WATCHLISTS"
          title="Monitor selected shareholders, companies, and investor cohorts."
        />
        <EmptyBox>
          Watchlists need at least one holdings snapshot. Upload a BENPOS drop to begin.
        </EmptyBox>
      </div>
    );
  }

  const rawTab = spGet(sp, "tab").trim().toLowerCase();
  const tab: WatchlistTab = (WATCHLIST_TABS as readonly string[]).includes(rawTab)
    ? (rawTab as WatchlistTab)
    : "companies";

  const tabHref = (t: WatchlistTab) => `/watchlists?${new URLSearchParams({ tab: t }).toString()}`;
  const hasWatched =
    overview.companies.length > 0 ||
    overview.shareholders.length > 0 ||
    overview.groups.length > 0;

  return (
    <div className="space-y-4 pt-6">
      <SectionHeading
        number="09"
        kicker="WATCHLISTS"
        title="Monitor selected shareholders, companies, and investor cohorts."
        right={
          <span className="font-mono text-[9px] text-muted">
            {fmtInt(overview.snapshot_count)} OBSERVED SNAPSHOT
            {overview.snapshot_count === 1 ? "" : "S"} · AS OF {overview.date}
          </span>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        {WATCHLIST_TABS.map((t) => (
          <Link key={t} href={tabHref(t)} className={tabClass(tab === t)}>
            {TAB_LABELS[t]}
          </Link>
        ))}
      </div>
      {overview.limited_history && (
        <Note>
          Only {overview.snapshot_count} observed snapshot ({overview.date}) is available. Watchlists
          show current status and latest-date signals; prior-snapshot deltas, entries/exits, and
          movement alerts activate once a second observed snapshot lands. Absence is never treated as
          zero holdings.
        </Note>
      )}
      {tab === "companies" && <CompaniesTab sp={sp} overview={overview} />}
      {tab === "shareholders" && <ShareholdersTab sp={sp} overview={overview} />}
      {tab === "groups" && <GroupsTab sp={sp} overview={overview} />}
      {tab === "activity" && <ActivityTab activity={overview.activity} hasWatched={hasWatched} />}
    </div>
  );
}
