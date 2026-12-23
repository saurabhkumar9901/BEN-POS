import Link from "next/link";
import { Suspense } from "react";
import { fmtInt } from "@/lib/format";
import {
  HOLDING_FLAGS,
  companyOptions,
  distinctSectors,
  distinctStates,
  holdingsExplorer,
} from "@/lib/queries";
import { DataTable, PageLink, SectionHeading } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MultiSelect } from "@/components/MultiSelect";
import { CompanyScreener } from "./company-screener";
import ShareholderScreener from "./shareholder-screener";

type SP = { [k: string]: string | string[] | undefined };

const SORTS = [
  ["qty", "Total qty"],
  ["holder", "Holder"],
  ["company", "Company"],
  ["accounts", "Accounts"],
  ["breadth", "Companies held"],
] as const;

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
    <Link href={`/holdings?${p}`} className="hover:text-ink hover:underline">
      {label}
      {arrow}
    </Link>
  );
}

function HoldingsTabs({ active }: { active: "relationships" | "companies" | "shareholders" }) {
  const cls = (on: boolean) =>
    `inline-flex h-9 items-center border-2 border-ink px-4 font-mono text-[11px] font-extrabold tracking-wider uppercase ${
      on ? "bg-ink text-lime" : "bg-panel hover:bg-lime hover:text-ink"
    }`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link href="/holdings" className={cls(active === "relationships")}>
        Relationships
      </Link>
      <Link href="/holdings?tab=companies" className={cls(active === "companies")}>
        Companies
      </Link>
      <Link href="/holdings?tab=shareholders" className={cls(active === "shareholders")}>
        Shareholders
      </Link>
    </div>
  );
}

export default function HoldingsPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <Suspense fallback={<p className="py-10 font-mono text-sm text-muted">Loading holdings…</p>}>
      <HoldingsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function HoldingsContent({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const tabRaw = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  if (tabRaw === "companies") {
    return (
      <div className="space-y-4 pt-6">
        <HoldingsTabs active="companies" />
        <CompanyScreener sp={sp} />
      </div>
    );
  }
  if (tabRaw === "shareholders") {
    return (
      <div className="space-y-4 pt-6">
        <HoldingsTabs active="shareholders" />
        <ShareholderScreener sp={sp} />
      </div>
    );
  }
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
  const num = (k: string) => {
    const n = Number(get(k) || "");
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
  };
  const rawFlags = list("flags");
  const clean = rawFlags.includes("CLEAN_ONLY");
  const flags = rawFlags.filter((v) => v !== "CLEAN_ONLY");
  const f = {
    q: get("q").trim(),
    isin: list("isin"),
    sector: list("sector"),
    depo: list("depo"),
    state: list("state"),
    minQty: num("minQty"),
    maxQty: num("maxQty"),
    flags,
    clean,
    confidence: list("confidence"),
    keyType: list("keyType"),
    minCompanies: num("minCompanies"),
    maxCompanies: num("maxCompanies"),
    sort: get("sort") || "qty",
    dir: get("dir") || "desc",
    page: Math.max(1, Number(get("page") || "1") || 1),
  };

  const [companies, states, sectors, { rows, total }] = await Promise.all([
    companyOptions(),
    distinctStates(),
    distinctSectors(),
    holdingsExplorer({ ...f, pageSize: 50 }),
  ]);
  const pages = Math.max(1, Math.ceil(Number(total) / 50));

  const base = new URLSearchParams();
  if (f.q) base.set("q", f.q);
  if (f.isin.length) base.set("isin", f.isin.join(","));
  if (f.sector.length) base.set("sector", f.sector.join(","));
  if (f.depo.length) base.set("depo", f.depo.join(","));
  if (f.state.length) base.set("state", f.state.join(","));
  if (f.minQty) base.set("minQty", String(f.minQty));
  if (f.maxQty) base.set("maxQty", String(f.maxQty));
  if (f.clean) base.set("flags", "CLEAN_ONLY");
  else if (f.flags.length) base.set("flags", f.flags.join(","));
  if (f.confidence.length) base.set("confidence", f.confidence.join(","));
  if (f.keyType.length) base.set("keyType", f.keyType.join(","));
  if (f.minCompanies) base.set("minCompanies", String(f.minCompanies));
  if (f.maxCompanies) base.set("maxCompanies", String(f.maxCompanies));
  base.set("sort", f.sort);
  base.set("dir", f.dir);

  const pageHref = (p: number) => {
    const pp = new URLSearchParams(base);
    pp.set("page", String(p));
    return `/holdings?${pp}`;
  };

  const companySelectOptions = companies.map((c) => ({
    value: c.isin,
    label: c.company_name ? `${c.company_name} — ${c.isin}` : c.isin,
  }));
  const stateSelectOptions = states.map((s) => ({
    value: s.state,
    label: `${s.state} (${fmtInt(s.n)})`,
  }));
  const sectorSelectOptions = sectors.map((s) => ({ value: s, label: s }));
  const flagSelectOptions = [
    ...HOLDING_FLAGS.map((v) => ({ value: v, label: v })),
    { value: "CLEAN_ONLY", label: "CLEAN ONLY" },
  ];

  return (
    <div className="space-y-4 pt-6">
      <HoldingsTabs active="relationships" />
      <SectionHeading
        number="03"
        kicker="HOLDINGS SCREENER"
        title="Screen every investor-company relationship."
        right={
          <span className="border border-ink bg-lime px-[9px] py-[7px] font-mono text-[10px] font-bold">
            {fmtInt(Number(total))} MATCHES
          </span>
        }
      />
      <form
        action="/holdings"
        method="get"
        className="space-y-2 border border-ink bg-ink p-[10px]"
      >
        <div className="flex flex-wrap items-end gap-2">
          <Input
            name="q"
            defaultValue={f.q}
            placeholder="Search holder or investor key…"
            className="w-[240px]"
          />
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
            name="state"
            label="State"
            options={stateSelectOptions}
            defaultValue={f.state}
            placeholder="All states"
            className="min-w-[200px]"
          />
          <MultiSelect
            name="depo"
            label="Depository"
            options={[
              { value: "cdsl", label: "CDSL" },
              { value: "nsdl", label: "NSDL" },
            ]}
            defaultValue={f.depo}
            placeholder="All depositories"
            className="min-w-[170px]"
          />
          <MultiSelect
            name="flags"
            label="Validation"
            options={flagSelectOptions}
            defaultValue={f.clean ? ["CLEAN_ONLY"] : f.flags}
            placeholder="Any validation state"
            exclusiveValues={["CLEAN_ONLY"]}
            className="min-w-[200px]"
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
            name="minQty"
            defaultValue={f.minQty ?? ""}
            placeholder="Min qty"
            inputMode="numeric"
            className="w-[120px]"
          />
          <Input
            name="maxQty"
            defaultValue={f.maxQty ?? ""}
            placeholder="Max qty"
            inputMode="numeric"
            className="w-[120px]"
          />
          <Input
            name="minCompanies"
            defaultValue={f.minCompanies ?? ""}
            placeholder="Min companies"
            inputMode="numeric"
            className="w-[140px]"
          />
          <Input
            name="maxCompanies"
            defaultValue={f.maxCompanies ?? ""}
            placeholder="Max companies"
            inputMode="numeric"
            className="w-[140px]"
          />
          <input type="hidden" name="sort" value={f.sort} />
          <input type="hidden" name="dir" value={f.dir} />
          <Button type="submit" variant="danger">
            Apply
          </Button>
          <Link
            href="/holdings"
            className="inline-flex h-9 items-center border-2 border-panel px-4 font-mono text-[11px] font-extrabold tracking-wider text-panel uppercase hover:bg-panel hover:text-ink"
          >
            Clear
          </Link>
        </div>
      </form>
      <div className="border border-ink bg-panel px-[13px] py-[10px] font-mono text-[9px] text-muted">
        LATEST SNAPSHOT · AGGREGATED PER INVESTOR + COMPANY · MULTI-SELECT VALUES ARE ORED ·
        FILTERS ARE ANDED
      </div>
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
          "Depo",
          "Accounts",
          "Total qty",
          "State(s)",
          "Flags",
          "Companies held",
        ]}
      >
        {rows.map((r) => (
          <tr
            key={`${r.investor_key}-${r.isin}`}
            className="transition-colors hover:bg-[#eeeadf]"
          >
            <td className="max-w-[270px] px-3 py-[11px]">
              <PageLink href={`/shareholders/${r.investor_key}`}>{r.holder ?? "—"}</PageLink>
            </td>
            <td className="px-3 py-[11px]">
              <PageLink href={`/companies/${r.isin}`}>{r.company_name ?? r.isin}</PageLink>
            </td>
            <td className="px-3 py-[11px] font-mono text-[11px] text-muted">{r.sector}</td>
            <td className="px-3 py-[11px]">
              <span
                className={
                  r.depository === "cdsl"
                    ? "text-[#b54008]"
                    : r.depository === "nsdl"
                      ? "text-[#2849c5]"
                      : "text-ink"
                }
              >
                <span className="inline-flex border border-current px-[6px] py-1 font-mono text-[8px] font-extrabold uppercase">
                  {r.depository}
                </span>
              </span>
            </td>
            <td className="px-3 py-[11px] text-right">{fmtInt(r.accounts)}</td>
            <td className="px-3 py-[11px] text-right font-extrabold">{fmtInt(r.total_qty)}</td>
            <td className="px-3 py-[11px]">
              <span
                className="block max-w-[190px] truncate text-[11px] text-muted"
                title={r.states}
              >
                {r.states}
              </span>
            </td>
            <td className="px-3 py-[11px] font-mono text-[11px] text-[#a12917]">
              {r.validation_flags ?? ""}
            </td>
            <td className="px-3 py-[11px] text-right font-mono text-[11px]">
              {fmtInt(r.companies_held)}
            </td>
          </tr>
        ))}
        {rows.length === 0 && (
          <tr>
            <td colSpan={9} className="px-3 py-6 text-center text-muted">
              No investor-company relationships match these filters.
            </td>
          </tr>
        )}
      </DataTable>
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
