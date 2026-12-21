import Link from "next/link";
import { Suspense } from "react";
import { fmtInt, fmtPct } from "@/lib/format";
import {
  MOVEMENT_STATUSES,
  companyOptions,
  distinctSectors,
  movementDates,
  movementsExplorer,
  type MovementPositionRow,
  type MovementRotationRow,
} from "@/lib/queries";
import { DataTable, PageLink, SectionHeading } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { MultiSelect } from "@/components/MultiSelect";
import { RunsDisclosure } from "@/components/movements/RunsDisclosure";

type SP = { [k: string]: string | string[] | undefined };

const SORTS = [
  ["delta", "Δ qty"],
  ["pct", "Δ %"],
  ["holder", "Holder"],
  ["company", "Company"],
  ["sector", "Sector"],
  ["from", "From qty"],
  ["to", "To qty"],
  ["status", "Status"],
  ["duration", "Duration"],
  ["accum", "Accum streak"],
  ["reduce", "Reduce streak"],
  ["reentries", "Re-entries"],
] as const;

const STATUS_CLASS: Record<string, string> = {
  NEW: "border-[#2c6e49] bg-[#dff3e4] text-[#1c4a30]",
  REENTERED: "border-[#2849c5] bg-[#e3e9ff] text-[#1b328f]",
  EXIT: "border-[#a12917] bg-[#ffe1db] text-[#7a1c0f]",
  ACCUMULATION: "border-[#2c6e49] bg-[#e6f5e9] text-[#1c4a30]",
  REDUCTION: "border-[#b54008] bg-[#ffe9d6] text-[#8a3006]",
  UNCHANGED: "border-[#8a8d85] bg-[#eeeadf] text-[#5f625b]",
};

const DIRECTION_CLASS: Record<string, string> = {
  exit: "border-[#a12917] bg-[#ffe1db] text-[#7a1c0f]",
  reduce: "border-[#b54008] bg-[#ffe9d6] text-[#8a3006]",
  entry: "border-[#2c6e49] bg-[#dff3e4] text-[#1c4a30]",
  increase: "border-[#2c6e49] bg-[#e6f5e9] text-[#1c4a30]",
};

const BAND_CLASS: Record<string, string> = {
  recent: "border-[#8a6d1f] bg-[#fff4d6] text-[#6b5211]",
  medium: "border-[#2849c5] bg-[#e3e9ff] text-[#1b328f]",
  long: "border-[#2c6e49] bg-[#dff3e4] text-[#1c4a30]",
};

function fmtQty(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  if (!Number.isFinite(v)) return "—";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(v);
}

function fmtSignedQty(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${fmtQty(v)}`;
}

function fmtSignedPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${fmtPct(v)}`;
}

function SortLink({
  k,
  label,
  base,
  active,
  dir,
}: {
  k: string;
  label: string;
  base: URLSearchParams;
  active: string;
  dir: string;
}) {
  const p = new URLSearchParams(base);
  p.set("sort", k);
  p.set("dir", active === k && dir === "desc" ? "asc" : "desc");
  p.set("page", "1");
  const arrow = active === k ? (dir === "desc" ? " ↓" : " ↑") : "";
  return (
    <Link href={`/movements?${p}`} className="hover:text-ink hover:underline">
      {label}
      {arrow}
    </Link>
  );
}

export default function MovementsPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <Suspense fallback={<p className="py-10 font-mono text-sm text-muted">Loading movements…</p>}>
      <MovementsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function MovementsContent({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const get = (k: string) => {
    const v = sp[k];
    return Array.isArray(v) ? v[0] : v ?? "";
  };
  const list = (k: string) =>
    Array.from(
      new Set(
        (Array.isArray(sp[k]) ? sp[k] : sp[k] ? [sp[k]] : [])
          .flatMap((v) => v.split(","))
          .map((v) => v.trim())
          .filter(Boolean)
      )
    );
  const optNum = (k: string) => {
    const raw = get(k).trim();
    if (!raw) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };

  const view = get("view") === "rotation" ? "rotation" : "positions";
  const [dates, companies, sectors] = await Promise.all([
    movementDates(),
    companyOptions(),
    distinctSectors(),
  ]);

  const validDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && dates.includes(d);
  const rawFrom = get("from").trim();
  const rawTo = get("to").trim();
  const datesOk = validDate(rawFrom) && validDate(rawTo) && rawFrom < rawTo;

  const minPctRaw = optNum("minPct");
  const minDeltaRaw = optNum("minDelta");
  const f = {
    q: get("q").trim(),
    types: list("types"),
    isin: list("isin"),
    sector: list("sector"),
    confidence: list("confidence"),
    keyType: list("keyType"),
    minPct: minPctRaw ?? 5,
    minDelta: minDeltaRaw ?? 0,
    minDuration: optNum("minDuration"),
    maxDuration: optNum("maxDuration"),
    durationBand: list("durationBand"),
    minStreak: optNum("minStreak"),
    minReentries: optNum("minReentries"),
    includeUnchanged: get("includeUnchanged") === "1",
    sort: get("sort") || "delta",
    dir: get("dir") === "asc" ? "asc" : "desc",
    page: Math.max(1, Number(get("page") || "1") || 1),
  };

  const result = await movementsExplorer({
    view,
    from: datesOk ? rawFrom : undefined,
    to: datesOk ? rawTo : undefined,
    types: f.types,
    q: f.q,
    isin: f.isin,
    sector: f.sector,
    minPct: f.minPct,
    minDelta: f.minDelta,
    minDuration: f.minDuration,
    maxDuration: f.maxDuration,
    durationBand: f.durationBand,
    minStreak: f.minStreak,
    minReentries: f.minReentries,
    confidence: f.confidence,
    keyType: f.keyType,
    includeUnchanged: f.includeUnchanged,
    sort: f.sort,
    dir: f.dir,
    page: f.page,
    pageSize: 50,
  });

  const base = new URLSearchParams();
  if (result.from) base.set("from", result.from);
  if (result.to) base.set("to", result.to);
  if (f.q) base.set("q", f.q);
  if (f.types.length) base.set("types", f.types.join(","));
  if (f.isin.length) base.set("isin", f.isin.join(","));
  if (f.sector.length) base.set("sector", f.sector.join(","));
  if (f.confidence.length) base.set("confidence", f.confidence.join(","));
  if (f.keyType.length) base.set("keyType", f.keyType.join(","));
  if (f.minPct !== 5) base.set("minPct", String(f.minPct));
  if (f.minDelta !== 0) base.set("minDelta", String(f.minDelta));
  if (f.minDuration !== undefined) base.set("minDuration", String(f.minDuration));
  if (f.maxDuration !== undefined) base.set("maxDuration", String(f.maxDuration));
  if (f.durationBand.length) base.set("durationBand", f.durationBand.join(","));
  if (f.minStreak !== undefined) base.set("minStreak", String(f.minStreak));
  if (f.minReentries !== undefined) base.set("minReentries", String(f.minReentries));
  if (f.includeUnchanged) base.set("includeUnchanged", "1");
  base.set("sort", f.sort);
  base.set("dir", f.dir);

  const hrefFor = (target: "positions" | "rotation", extra?: Record<string, string>) => {
    const p = new URLSearchParams(base);
    if (target === "rotation") p.set("view", "rotation");
    else p.delete("view");
    if (extra) for (const [k, v] of Object.entries(extra)) p.set(k, v);
    return `/movements?${p}`;
  };
  const pageHref = (p: number) => hrefFor(view, { page: String(p) });

  const companySelectOptions = companies.map((c) => ({
    value: c.isin,
    label: c.company_name ? `${c.company_name} — ${c.isin}` : c.isin,
  }));
  const sectorSelectOptions = sectors.map((s) => ({ value: s, label: s }));
  const typeSelectOptions = MOVEMENT_STATUSES.map((v) => ({ value: v, label: v }));

  const pages = Math.max(1, Math.ceil(Number(result.total) / 50));
  const tabClass = (active: boolean) =>
    `inline-flex h-9 items-center border-2 border-ink px-4 font-mono text-[11px] font-extrabold tracking-wider uppercase ${
      active ? "bg-ink text-lime" : "bg-panel hover:bg-lime hover:text-ink"
    }`;

  if (result.needsHistory) {
    return (
      <div className="space-y-4 pt-6">
        <SectionHeading
          number="04"
          kicker="MOVEMENTS"
          title="Compare investor positions across snapshots."
        />
        <div className="border border-ink bg-panel p-6 font-mono text-[12px] text-muted">
          Movements need at least two BENPOS snapshots. Upload another weekly drop to compare
          investor holdings over time.
        </div>
      </div>
    );
  }

  const posRows = view === "positions" ? (result.rows as MovementPositionRow[]) : [];
  const rotRows = view === "rotation" ? (result.rows as MovementRotationRow[]) : [];

  return (
    <div className="space-y-4 pt-6">
      <SectionHeading
        number="04"
        kicker="MOVEMENTS"
        title="Compare investor positions across snapshots."
        right={
          <span className="border border-ink bg-lime px-[9px] py-[7px] font-mono text-[10px] font-bold">
            {fmtInt(Number(result.total))} MATCHES
          </span>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <Link href={hrefFor("positions")} className={tabClass(view === "positions")}>
          Positions
        </Link>
        <Link href={hrefFor("rotation")} className={tabClass(view === "rotation")}>
          Rotation
        </Link>
        <span className="ml-2 font-mono text-[10px] text-muted">
          {result.from} → {result.to}
        </span>
      </div>
      <form action="/movements" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
        {view === "rotation" && <input type="hidden" name="view" value="rotation" />}
        <input type="hidden" name="sort" value={f.sort} />
        <input type="hidden" name="dir" value={f.dir} />
        <div className="flex flex-wrap items-end gap-2">
          <label className="block">
            <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.12em] text-panel uppercase">
              From date
            </span>
            <Select name="from" defaultValue={result.from ?? ""} className="min-w-[150px]">
              {dates.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
          </label>
          <label className="block">
            <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.12em] text-panel uppercase">
              To date
            </span>
            <Select name="to" defaultValue={result.to ?? ""} className="min-w-[150px]">
              {dates.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
          </label>
          <Input
            name="q"
            defaultValue={f.q}
            placeholder="Search holder or investor key…"
            className="w-[240px]"
          />
          {view === "positions" && (
            <MultiSelect
              name="types"
              label="Movement type"
              options={typeSelectOptions}
              defaultValue={f.types}
              placeholder="Any change type"
              className="min-w-[200px]"
            />
          )}
          <MultiSelect
            name="isin"
            label="Company"
            options={companySelectOptions}
            defaultValue={f.isin}
            placeholder="Search company or ISIN"
            className="min-w-[260px] flex-1"
          />
          <MultiSelect
            name="sector"
            label="Sector"
            options={sectorSelectOptions}
            defaultValue={f.sector}
            placeholder="All sectors"
            className="min-w-[180px]"
          />
          <MultiSelect
            name="durationBand"
            label="Duration band"
            options={[
              { value: "recent", label: "Recent (1–4 snapshots)" },
              { value: "medium", label: "Medium (5–12 snapshots)" },
              { value: "long", label: "Long (13+ snapshots)" },
            ]}
            defaultValue={f.durationBand}
            placeholder="Any duration band"
            className="min-w-[190px]"
          />
          <MultiSelect
            name="confidence"
            label="Confidence"
            options={[
              { value: "high", label: "High" },
              { value: "medium", label: "Medium" },
              { value: "low", label: "Low" },
            ]}
            defaultValue={f.confidence}
            placeholder="Any confidence"
            className="min-w-[160px]"
          />
          <MultiSelect
            name="keyType"
            label="Key type"
            options={[
              { value: "pan", label: "PAN" },
              { value: "acct", label: "Account" },
              { value: "name", label: "Name" },
            ]}
            defaultValue={f.keyType}
            placeholder="Any key type"
            className="min-w-[150px]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            name="minPct"
            defaultValue={String(f.minPct)}
            placeholder="Min % change"
            inputMode="decimal"
            className="w-[120px]"
          />
          <Input
            name="minDelta"
            defaultValue={String(f.minDelta)}
            placeholder="Min Δ qty"
            inputMode="decimal"
            className="w-[120px]"
          />
          <Input
            name="minDuration"
            defaultValue={f.minDuration ?? ""}
            placeholder="Min duration (days)"
            inputMode="numeric"
            className="w-[160px]"
          />
          <Input
            name="maxDuration"
            defaultValue={f.maxDuration ?? ""}
            placeholder="Max duration (days)"
            inputMode="numeric"
            className="w-[160px]"
          />
          <Input
            name="minReentries"
            defaultValue={f.minReentries ?? ""}
            placeholder="Min re-entries"
            inputMode="numeric"
            className="w-[140px]"
          />
          <Input
            name="minStreak"
            defaultValue={f.minStreak !== undefined && f.minStreak > 1 ? String(f.minStreak) : ""}
            placeholder="Min streak (2+)"
            inputMode="numeric"
            title="Minimum consecutive accumulation or reduction snapshots; leave empty or 1 for all rows"
            className="w-[150px]"
          />
          {view === "positions" && (
            <label className="flex h-9 cursor-pointer items-center gap-2 border border-panel px-3 font-mono text-[10px] font-bold tracking-wider text-panel uppercase">
              <input
                type="checkbox"
                name="includeUnchanged"
                value="1"
                defaultChecked={f.includeUnchanged}
                className="h-4 w-4 accent-[var(--color-lime)]"
              />
              Include unchanged
            </label>
          )}
          <Button type="submit" variant="danger">
            Apply
          </Button>
          <Link
            href={view === "rotation" ? "/movements?view=rotation" : "/movements"}
            className="inline-flex h-9 items-center border-2 border-panel px-4 font-mono text-[11px] font-extrabold tracking-wider text-panel uppercase hover:bg-panel hover:text-ink"
          >
            Clear
          </Link>
        </div>
      </form>
      <div className="border border-ink bg-panel px-[13px] py-[10px] font-mono text-[9px] text-muted">
        SNAPSHOT PAIR · CLASSIFIED ON CA-ADJUSTED QTY · MIN % AND MIN Δ ARE ANDED · ENTRIES/EXITS
        IGNORE THRESHOLDS · STREAKS RECOMPUTED FROM HISTORY FOR CUSTOM THRESHOLDS · DURATION
        BANDS: RECENT 1–4 / MEDIUM 5–12 / LONG 13+ SNAPSHOTS
        <br />
        COVERAGE: {fmtInt(result.coverage.companies_from)} COMPANIES ON {result.from} ·{" "}
        {fmtInt(result.coverage.companies_to)} ON {result.to} ·{" "}
        {fmtInt(result.coverage.companies_both)} PRESENT IN BOTH · companies not present in both
        snapshots are excluded
      </div>

      {view === "rotation" && (
        <div className="border border-ink bg-[#fff4d6] px-[13px] py-[10px] font-mono text-[9px] text-muted">
          OBSERVED ROTATION · AT LEAST ONE EXIT OR MATERIAL REDUCTION AND AT LEAST ONE ENTRY OR
          MATERIAL INCREASE IN THE SAME SNAPSHOT PAIR · NO FUND-FLOW OR CAUSAL INFERENCE
        </div>
      )}

      {view === "positions" ? (
        <>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted">
            <span>SORT:</span>
            {SORTS.map(([k, label]) => (
              <span key={k}>
                <SortLink k={k} label={label} base={base} active={f.sort} dir={f.dir} />
              </span>
            ))}
          </div>
          <DataTable
            head={[
              "Holder",
              "Company",
              "Sector",
              "From qty",
              "To qty",
              "Δ qty",
              "Δ %",
              "Status",
              "Duration (days)",
              "Duration band",
              "Accum streak",
              "Reduce streak",
              "Last entry",
              "Last exit",
              "Re-entries",
              "Link",
            ]}
          >
            {posRows.map((r) => {
              const caAdjusted =
                (r.prev_qty_raw != null &&
                  r.prev_qty_adj != null &&
                  Math.abs(Number(r.prev_qty_raw) - Number(r.prev_qty_adj)) > 0.5) ||
                (r.cur_qty_raw != null &&
                  r.cur_qty_adj != null &&
                  Math.abs(Number(r.cur_qty_raw) - Number(r.cur_qty_adj)) > 0.5);
              return (
                <tr
                  key={`${r.investor_key}-${r.isin}`}
                  className="transition-colors hover:bg-[#eeeadf]"
                >
                  <td className="max-w-[270px] px-3 py-[11px]">
                    <PageLink href={`/shareholders/${r.investor_key}`}>
                      {r.holder ?? "—"}
                    </PageLink>
                  </td>
                  <td className="px-3 py-[11px]">
                    <PageLink href={`/companies/${r.isin}`}>
                      {r.company_name ?? r.isin}
                    </PageLink>
                  </td>
                  <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{r.sector}</td>
                  <td className="px-3 py-[11px] text-right">{fmtQty(r.prev_qty_raw ?? 0)}</td>
                  <td className="px-3 py-[11px] text-right">{fmtQty(r.cur_qty_raw ?? 0)}</td>
                  <td
                    className={`px-3 py-[11px] text-right font-extrabold ${
                      (r.delta_qty_adj ?? 0) < 0 ? "text-[#a12917]" : "text-[#1c4a30]"
                    }`}
                  >
                    {fmtSignedQty(r.delta_qty_adj)}
                    {caAdjusted && (
                      <span
                        className="ml-1 inline-flex border border-ink bg-[#e3e9ff] px-1 py-0.5 align-middle font-mono text-[8px] font-bold text-[#1b328f]"
                        title={`Adjusted qty: from ${fmtQty(r.prev_qty_adj)} to ${fmtQty(r.cur_qty_adj)}`}
                      >
                        CA
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                    {fmtSignedPct(r.delta_pct)}
                  </td>
                  <td className="px-3 py-[11px]">
                    <span
                      className={`inline-flex border px-[6px] py-1 font-mono text-[8px] font-extrabold uppercase ${
                        STATUS_CLASS[r.status] ?? STATUS_CLASS.UNCHANGED
                      }`}
                    >
                      {r.status}
                    </span>
                  </td>
                  <td
                    className="px-3 py-[11px] text-right font-mono text-[11px]"
                    title={
                      r.duration_snapshots != null
                        ? `${fmtInt(r.duration_snapshots)} snapshot(s) in current run`
                        : undefined
                    }
                  >
                    {r.duration_days == null ? "—" : fmtInt(r.duration_days)}
                  </td>
                  <td className="px-3 py-[11px]">
                    {r.duration_band ? (
                      <span
                        className={`inline-flex border px-[6px] py-1 font-mono text-[8px] font-extrabold uppercase ${
                          BAND_CLASS[r.duration_band] ?? ""
                        }`}
                      >
                        {r.duration_band}
                      </span>
                    ) : (
                      <span className="font-mono text-[11px] text-muted">—</span>
                    )}
                  </td>
                  <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                    {r.accum_streak > 0 ? (
                      <span className="font-extrabold text-[#1c4a30]">
                        {fmtInt(r.accum_streak)}
                      </span>
                    ) : (
                      <span className="text-muted">0</span>
                    )}
                  </td>
                  <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                    {r.reduce_streak > 0 ? (
                      <span className="font-extrabold text-[#8a3006]">
                        {fmtInt(r.reduce_streak)}
                      </span>
                    ) : (
                      <span className="text-muted">0</span>
                    )}
                  </td>
                  <td className="px-3 py-[11px] font-mono text-[10px]">
                    {r.last_entry_date ?? "—"}
                  </td>
                  <td className="px-3 py-[11px] font-mono text-[10px]">
                    {r.last_exit_date ?? "—"}
                  </td>
                  <td className="px-3 py-[11px] font-mono text-[11px]">
                    <div className="text-right">{fmtInt(r.reentry_count)}</div>
                    {r.reentry_count > 0 && (
                      <RunsDisclosure investorKey={r.investor_key} isin={r.isin} />
                    )}
                  </td>
                  <td className="px-3 py-[11px]">
                    <PageLink href={`/shareholders/${r.investor_key}`}>Profile →</PageLink>
                  </td>
                </tr>
              );
            })}
            {posRows.length === 0 && (
              <tr>
                <td colSpan={16} className="px-3 py-6 text-center text-muted">
                  No movements match these filters.
                </td>
              </tr>
            )}
          </DataTable>
        </>
      ) : (
        <DataTable
          head={["Holder", "Exits", "Reductions", "Entries", "Increases", "Activity", "Companies"]}
        >
          {rotRows.map((r) => (
            <tr key={r.investor_key} className="transition-colors hover:bg-[#eeeadf]">
              <td className="max-w-[300px] px-3 py-[11px]">
                <PageLink href={`/shareholders/${r.investor_key}`}>{r.holder ?? "—"}</PageLink>
              </td>
              <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                {fmtInt(r.exits)}
              </td>
              <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                {fmtInt(r.reductions)}
              </td>
              <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                {fmtInt(r.entries)}
              </td>
              <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                {fmtInt(r.increases)}
              </td>
              <td className="px-3 py-[11px] text-right font-extrabold">
                {fmtInt(r.activity_count)}
              </td>
              <td className="px-3 py-[11px]">
                <details>
                  <summary className="cursor-pointer font-mono text-[10px] font-bold text-[#2849c5] hover:underline">
                    {r.companies.length} companies
                  </summary>
                  <ul className="mt-1 space-y-0.5">
                    {r.companies.map((c) => (
                      <li key={`${c.isin}-${c.direction}`} className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex border px-1 py-0.5 font-mono text-[8px] font-extrabold uppercase ${
                            DIRECTION_CLASS[c.direction] ?? DIRECTION_CLASS.entry
                          }`}
                        >
                          {c.direction}
                        </span>
                        <PageLink href={`/companies/${c.isin}`}>
                          {c.company_name ?? c.isin}
                        </PageLink>
                      </li>
                    ))}
                  </ul>
                </details>
              </td>
            </tr>
          ))}
          {rotRows.length === 0 && (
            <tr>
              <td colSpan={7} className="px-3 py-6 text-center text-muted">
                No observed rotation matches these filters.
              </td>
            </tr>
          )}
        </DataTable>
      )}

      <div className="flex items-center justify-between font-mono text-[11px] text-muted">
        <span>
          PAGE {f.page} OF {pages}
        </span>
        <span className="space-x-2">
          {f.page > 1 && (
            <Link
              href={pageHref(f.page - 1)}
              className="inline-block border border-ink bg-panel px-2 py-1 hover:bg-lime hover:text-ink"
            >
              ← PREV
            </Link>
          )}
          {f.page < pages && (
            <Link
              href={pageHref(f.page + 1)}
              className="inline-block border border-ink bg-panel px-2 py-1 hover:bg-lime hover:text-ink"
            >
              NEXT →
            </Link>
          )}
        </span>
      </div>
    </div>
  );
}
