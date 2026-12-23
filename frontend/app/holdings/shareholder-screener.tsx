import type { ReactNode } from "react";
import { fmtAsOf, fmtCompact, fmtInt, fmtPct } from "@/lib/format";
import {
  shareholderScreener,
  type ShareholderScreenerFilters,
} from "@/lib/screener";
import { distinctSectors, distinctStates } from "@/lib/queries";
import { DataTable, PageLink, SectionHeading } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { MultiSelect } from "@/components/MultiSelect";
import Link from "next/link";

type SP = { [k: string]: string | string[] | undefined };

function pickString(sp: SP, key: string): string {
  const raw = sp[key];
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v === undefined ? "" : String(v);
}

function pickList(sp: SP, key: string): string[] {
  const raw = sp[key];
  if (raw === undefined) return [];
  const arr = Array.isArray(raw) ? raw : [raw];
  return arr.map((v) => String(v)).filter(Boolean);
}

function pickNum(sp: SP, key: string): number | undefined {
  const raw = sp[key];
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (v === undefined) return undefined;
  if (String(v).trim() === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export default async function ShareholderScreener({
  sp,
}: {
  sp: SP;
}) {
  const q = pickString(sp, "q");
  const minCompanies = pickNum(sp, "minCompanies");
  const maxCompanies = pickNum(sp, "maxCompanies");
  const sector = pickList(sp, "sector");
  const depository = pickList(sp, "depository");
  const state = pickList(sp, "state");
  const minAccumStreak = pickNum(sp, "minAccumStreak");
  const minTotalQty = pickNum(sp, "minTotalQty");
  const maxTotalQty = pickNum(sp, "maxTotalQty");
  const sort = pickString(sp, "sort") || "companies_held";
  const dir = pickString(sp, "dir") || "desc";
  const page = Math.max(1, Number(pickString(sp, "page") || "1") || 1);

  const filters: ShareholderScreenerFilters = {
    q,
    minCompanies,
    maxCompanies,
    sector: sector.length ? sector : undefined,
    depository: depository.length ? depository : undefined,
    state: state.length ? state : undefined,
    minAccumStreak,
    minTotalQty,
    maxTotalQty,
    sort: sort as any,
    dir: dir as "asc" | "desc",
    page,
    pageSize: 50,
  };

  const [sectors, states, result] = await Promise.all([
    distinctSectors(),
    distinctStates(),
    shareholderScreener({ filters }),
  ]);

  const pages = Math.max(1, Math.ceil(Number(result.total) / 50));

  const base = new URLSearchParams();
  base.set("tab", "shareholders");
  if (q) base.set("q", q);
  if (filters.minCompanies) base.set("minCompanies", String(filters.minCompanies));
  if (filters.maxCompanies) base.set("maxCompanies", String(filters.maxCompanies));
  if (sector.length) base.set("sector", sector.join(","));
  if (depository.length) base.set("depository", depository.join(","));
  if (state.length) base.set("state", state.join(","));
  if (filters.minAccumStreak) base.set("minAccumStreak", String(filters.minAccumStreak));
  if (filters.minTotalQty) base.set("minTotalQty", String(filters.minTotalQty));
  if (filters.maxTotalQty) base.set("maxTotalQty", String(filters.maxTotalQty));
  base.set("sort", sort);
  base.set("dir", dir);

  const pageHref = (p: number) => {
    const pp = new URLSearchParams(base);
    pp.set("page", String(p));
    return `/holdings?${pp.toString()}`;
  };

  const sortHref = (k: string) => {
    const p = new URLSearchParams(base);
    p.set("sort", k);
    p.set("dir", sort === k && dir === "desc" ? "asc" : "desc");
    p.delete("page");
    return `/holdings?${p.toString()}`;
  };

  return (
    <div className="space-y-4">
      <SectionHeading
        number="04"
        kicker="SHAREHOLDER SCREENER"
        title="Screen investors by portfolio characteristics."
        right={
          <span className="border border-ink bg-lime px-[9px] py-[7px] font-mono text-[10px] font-bold">
            {fmtInt(Number(result.total))} MATCHES
          </span>
        }
      />

      <form action="/holdings" method="get" className="space-y-3 border border-ink bg-ink p-[10px]">
        <input type="hidden" name="tab" value="shareholders" />
        <input type="hidden" name="sort" value={sort} />
        <input type="hidden" name="dir" value={dir} />

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Field label="Search">
            <Input name="q" defaultValue={q} placeholder="Holder name or investor key" />
          </Field>
          <Field label="Min companies held">
            <Input
              name="minCompanies"
              defaultValue={filters.minCompanies ?? ""}
              inputMode="numeric"
            />
          </Field>
          <Field label="Max companies held">
            <Input
              name="maxCompanies"
              defaultValue={filters.maxCompanies ?? ""}
              inputMode="numeric"
            />
          </Field>
          <Field label="Min total qty">
            <Input
              name="minTotalQty"
              defaultValue={filters.minTotalQty ?? ""}
              inputMode="numeric"
            />
          </Field>
          <Field label="Max total qty">
            <Input
              name="maxTotalQty"
              defaultValue={filters.maxTotalQty ?? ""}
              inputMode="numeric"
            />
          </Field>
          <Field label="Min accumulation streak">
            <Input
              name="minAccumStreak"
              defaultValue={filters.minAccumStreak ?? ""}
              inputMode="numeric"
            />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Field label="Sector">
            <MultiSelect
              name="sector"
              options={sectors.map((s) => ({ value: s, label: s }))}
              defaultValue={sector}
              placeholder="All sectors"
              className="min-w-[180px]"
            />
          </Field>
          <Field label="Depository">
            <Select
              name="depository"
              defaultValue={depository.length ? depository.join(",") : ""}
              className="min-w-[170px]"
            >
              <option value="cdsl">CDSL</option>
              <option value="nsdl">NSDL</option>
            </Select>
          </Field>
          <Field label="State">
            <MultiSelect
              name="state"
              options={states.map((s) => ({ value: s.state, label: `${s.state} (${fmtInt(s.n)})` }))}
              defaultValue={state}
              placeholder="All states"
              className="min-w-[200px]"
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="danger">
            Apply
          </Button>
          <span className="font-mono text-[9px] text-panel">
            FILTERS ARE ANDED · BLANK MEANS NO LIMIT
          </span>
        </div>
      </form>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-muted">
        <span>SORT:</span>
        {["companies_held", "total_qty", "holder", "first_seen", "last_seen"].map((s) => (
          <span key={s}>
            <Link
              href={sortHref(s)}
              className={`hover:text-ink hover:underline ${sort === s ? "font-bold text-ink" : ""}`}
            >
              {s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}
              {sort === s ? (dir === "desc" ? " ↓" : " ↑") : ""}
            </Link>
          </span>
        ))}
      </div>

      <DataTable
        head={[
          "Holder",
          "Companies held",
          "Historical companies",
          "Total qty",
          "Top sector",
          "Depository",
          "State(s)",
          "First seen",
          "Last seen",
          "Accum streak",
          "Confidence",
          "Key type",
        ]}
      >
        {result.rows.map((r) => (
          <tr key={r.investor_key} className="transition-colors hover:bg-[#eeeadf]">
            <td className="px-3 py-[11px]">
              <PageLink href={`/shareholders/${r.investor_key}`}>
                {r.holder ?? "—"}
              </PageLink>
              <span className="ml-2 font-mono text-[9px] text-muted">{r.investor_key}</span>
            </td>
            <td className="px-3 py-[11px] text-right font-extrabold">
              {fmtInt(r.companies_held)}
            </td>
            <td className="px-3 py-[11px] text-right">
              {r.historical_companies === null ? "—" : fmtInt(r.historical_companies)}
            </td>
            <td className="px-3 py-[11px] text-right">{fmtCompact(r.total_qty)}</td>
            <td className="px-3 py-[11px] text-muted">{r.top_sector ?? "—"}</td>
            <td className="px-3 py-[11px]">{r.depository ?? "—"}</td>
            <td className="px-3 py-[11px] text-muted">{r.states ?? "—"}</td>
            <td className="px-3 py-[11px] text-muted">
              {r.first_seen ? fmtAsOf(r.first_seen) : "—"}
            </td>
            <td className="px-3 py-[11px] text-muted">
              {r.last_seen ? fmtAsOf(r.last_seen) : "—"}
            </td>
            <td className="px-3 py-[11px] text-right">
              {r.accum_streak === null ? "—" : fmtInt(r.accum_streak)}
            </td>
            <td className="px-3 py-[11px] text-muted">{r.identity_confidence ?? "—"}</td>
            <td className="px-3 py-[11px] text-muted">{r.key_type ?? "—"}</td>
          </tr>
        ))}
        {result.rows.length === 0 && (
          <tr>
            <td colSpan={12} className="px-3 py-6 text-center text-muted">
              No investors match these filters.
            </td>
          </tr>
        )}
      </DataTable>

      <div className="flex items-center justify-between font-mono text-[11px] text-muted">
        <span>
          PAGE {result.page} OF {pages}
        </span>
        <span className="space-x-2">
          {result.page > 1 && (
            <Link
              href={pageHref(result.page - 1)}
              className="inline-block border border-ink bg-panel px-2 py-1 hover:bg-lime hover:text-ink"
            >
              ← PREV
            </Link>
          )}
          {result.page < pages && (
            <Link
              href={pageHref(result.page + 1)}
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

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="font-mono text-[9px] font-bold tracking-wider text-panel uppercase">
        {label}
      </label>
      {children}
    </div>
  );
}
