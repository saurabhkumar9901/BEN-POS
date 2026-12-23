import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { fmtInt, fmtPct } from "@/lib/format";
import {
  NETWORK_CONFIDENCE,
  NETWORK_KEY_TYPES,
  NetworkQueryError,
  networkBreadth,
  networkCompanyClusters,
  networkCompanyOverlap,
  networkCommonHolders,
  networkDates,
  networkGraph,
  networkInvestorSimilar,
  networkShareholderClusters,
  networkSimilarCompanies,
} from "@/lib/networks";
import {
  ConfidenceBadge,
  DataTable,
  PageLink,
  SectionHeading,
  StatCard,
} from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MultiSelect } from "@/components/MultiSelect";
import {
  GraphSeedPicker,
  NetworkCompanyMultiPicker,
  NetworkDateSelect,
  NetworkPicker,
} from "@/components/networks/pickers";
import { NetworkGraph } from "@/components/networks/NetworkGraph";

type SP = { [k: string]: string | string[] | undefined };
type NetworkTab = "companies" | "investors" | "graph";

const TAB_DEFAULT_VIEW: Record<NetworkTab, string> = {
  companies: "overlap",
  investors: "breadth",
  graph: "graph",
};

const TAB_VIEWS: Record<NetworkTab, string[]> = {
  companies: ["overlap", "similar", "common", "company-clusters"],
  investors: ["breadth", "investor-similar", "shareholder-clusters"],
  graph: ["graph"],
};

const VIEW_TAB: Record<string, NetworkTab> = {
  overlap: "companies",
  similar: "companies",
  common: "companies",
  "company-clusters": "companies",
  breadth: "investors",
  "investor-similar": "investors",
  "shareholder-clusters": "investors",
  graph: "graph",
};

const SUB_VIEWS: { tab: NetworkTab; view: string; label: string }[] = [
  { tab: "companies", view: "overlap", label: "Overlap" },
  { tab: "companies", view: "similar", label: "Similar companies" },
  { tab: "companies", view: "common", label: "Common holders" },
  { tab: "companies", view: "company-clusters", label: "Company clusters" },
  { tab: "investors", view: "breadth", label: "Breadth" },
  { tab: "investors", view: "investor-similar", label: "Similar investors" },
  { tab: "investors", view: "shareholder-clusters", label: "Shareholder clusters" },
];

const isIsin = (v: string) => /^INE[A-Z0-9]{9}$/.test(v);
const isInvestorKey = (v: string) => /^ik_[0-9a-f]{16}$/.test(v);

function parseNum(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const t = raw.trim();
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

function clampRatio(raw: string | undefined, fallback: number): number {
  const n = parseNum(raw);
  if (n === undefined) return fallback;
  return Math.min(1, Math.max(0, n));
}

function fmtQty(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  if (!Number.isFinite(v)) return "—";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(v);
}

function fmtRatio(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  const n = Number(v);
  if (!Number.isFinite(n)) return "—";
  return fmtPct(n * 100);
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

function FilterFields({
  confidence,
  keyType,
}: {
  confidence: string[];
  keyType: string[];
}) {
  return (
    <>
      <MultiSelect
        name="confidence"
        label="Confidence"
        options={[
          { value: "high", label: "High" },
          { value: "medium", label: "Medium" },
          { value: "low", label: "Low" },
        ]}
        defaultValue={confidence}
        placeholder="All active identities"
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
        defaultValue={keyType}
        placeholder="All key types"
        className="min-w-[150px]"
      />
    </>
  );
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
    <Link href={`/networks?${p.toString()}`} className="hover:text-ink hover:underline">
      {label}
      {arrow}
    </Link>
  );
}

function Pagination({
  base,
  page,
  pageSize,
  total,
}: {
  base: URLSearchParams;
  page: number;
  pageSize: number;
  total: number;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const href = (p: number) => {
    const q = new URLSearchParams(base);
    q.set("page", String(p));
    return `/networks?${q.toString()}`;
  };
  const linkClass =
    "inline-flex h-8 items-center border border-ink bg-panel px-3 font-mono text-[10px] font-bold uppercase hover:bg-lime";
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-muted">
      <span>
        Showing {fmtInt(from)}–{fmtInt(to)} of {fmtInt(total)}
        {total > 0 ? ` · page ${page} of ${pages}` : ""}
      </span>
      <div className="flex items-center gap-2">
        {page > 1 ? (
          <Link href={href(page - 1)} className={linkClass}>
            ← Prev
          </Link>
        ) : (
          <span className="inline-flex h-8 items-center border border-line px-3 opacity-50">
            ← Prev
          </span>
        )}
        {page < pages ? (
          <Link href={href(page + 1)} className={linkClass}>
            Next →
          </Link>
        ) : (
          <span className="inline-flex h-8 items-center border border-line px-3 opacity-50">
            Next →
          </span>
        )}
      </div>
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div className="border border-ink bg-[#fff4d6] px-[13px] py-[10px] font-mono text-[9px] text-muted">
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
    <div className="border border-ink bg-panel p-6 font-mono text-[11px] text-muted">
      {children}
    </div>
  );
}

export default function NetworksPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <Suspense fallback={<p className="py-10 font-mono text-sm text-muted">Loading networks…</p>}>
      <NetworksContent searchParams={searchParams} />
    </Suspense>
  );
}

async function NetworksContent({ searchParams }: { searchParams: Promise<SP> }) {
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

  const dates = await networkDates();
  if (!dates.length) {
    return (
      <div className="space-y-4 pt-6">
        <SectionHeading
          number="05"
          kicker="NETWORKS"
          title="Explore observed shareholder overlap across companies."
        />
        <EmptyBox>
          Networks need at least one holdings snapshot. Upload a BENPOS drop to begin.
        </EmptyBox>
      </div>
    );
  }

  const requestedDate = get("date").trim();
  const date = dates.includes(requestedDate) ? requestedDate : dates[0];

  const confidence = list("confidence")
    .map((v) => v.toLowerCase())
    .filter((v) => (NETWORK_CONFIDENCE as readonly string[]).includes(v));
  const keyType = list("keyType")
    .map((v) => v.toLowerCase())
    .filter((v) => (NETWORK_KEY_TYPES as readonly string[]).includes(v));

  const rawCompany = get("company").trim().toUpperCase();
  const rawCompare = get("compare").trim().toUpperCase();
  const rawInvestor = get("investor").trim().toLowerCase();
  const rawCompanies = list("companies").map((v) => v.toUpperCase());
  const rawSeedType = get("seed_type").trim().toLowerCase();
  const rawSeed = get("seed").trim();

  const rawTab = get("tab").trim().toLowerCase();
  const rawView = get("view").trim().toLowerCase();
  const tab: NetworkTab =
    rawTab === "companies" || rawTab === "investors" || rawTab === "graph"
      ? rawTab
      : VIEW_TAB[rawView] ?? "companies";
  const view = TAB_VIEWS[tab].includes(rawView) ? rawView : TAB_DEFAULT_VIEW[tab];

  const currentQuery = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (Array.isArray(v)) {
      for (const item of v) if (item !== undefined) currentQuery.append(k, item);
    } else if (v !== undefined) {
      currentQuery.set(k, v);
    }
  }

  const selectionFor = (targetTab: NetworkTab) => {
    const p = new URLSearchParams();
    p.set("date", date);
    p.set("tab", targetTab);
    p.set("view", TAB_DEFAULT_VIEW[targetTab]);
    if (confidence.length) p.set("confidence", confidence.join(","));
    if (keyType.length) p.set("keyType", keyType.join(","));
    if (targetTab === "companies") {
      if (rawCompany) p.set("company", rawCompany);
      if (rawCompare) p.set("compare", rawCompare);
      if (rawCompanies.length) p.set("companies", rawCompanies.join(","));
    } else if (targetTab === "investors") {
      if (rawInvestor) p.set("investor", rawInvestor);
    } else if (targetTab === "graph") {
      if (rawSeedType && rawSeed) {
        p.set("seed_type", rawSeedType);
        p.set("seed", rawSeed);
      } else if (rawCompany) {
        p.set("seed_type", "company");
        p.set("seed", rawCompany);
      } else if (rawInvestor) {
        p.set("seed_type", "investor");
        p.set("seed", rawInvestor);
      }
    }
    return p;
  };

  const viewHref = (
    targetTab: NetworkTab,
    targetView: string,
    extra?: Record<string, string>
  ) => {
    const p = selectionFor(targetTab);
    p.set("view", targetView);
    if (extra) for (const [k, v] of Object.entries(extra)) p.set(k, v);
    return `/networks?${p.toString()}`;
  };

  const clearHref = (targetTab: NetworkTab, targetView: string) => {
    const p = new URLSearchParams();
    p.set("date", date);
    p.set("tab", targetTab);
    p.set("view", targetView);
    return `/networks?${p.toString()}`;
  };

  const tabClass = (active: boolean) =>
    `inline-flex h-9 items-center border-2 border-ink px-4 font-mono text-[11px] font-extrabold tracking-wider uppercase ${
      active ? "bg-ink text-lime" : "bg-panel hover:bg-lime hover:text-ink"
    }`;
  const subClass = (active: boolean) =>
    `inline-flex h-8 items-center border border-ink px-3 font-mono text-[10px] font-bold uppercase ${
      active ? "bg-orange text-ink" : "bg-panel hover:bg-lime hover:text-ink"
    }`;
  const clearClass =
    "inline-flex h-9 items-center border-2 border-panel px-4 font-mono text-[11px] font-extrabold tracking-wider text-panel uppercase hover:bg-panel hover:text-ink";

  const filterNotice =
    confidence.length || keyType.length
      ? ` · FILTERS: ${[
          confidence.length ? `confidence=${confidence.join("|")}` : "",
          keyType.length ? `keyType=${keyType.join("|")}` : "",
        ]
          .filter(Boolean)
          .join(" · ")}`
      : "";

  let content: ReactNode = null;

  if (view === "overlap") {
    const company = isIsin(rawCompany) ? rawCompany : "";
    const compare = isIsin(rawCompare) ? rawCompare : "";
    const invalidInput =
      (rawCompany && !isIsin(rawCompany)) || (rawCompare && !isIsin(rawCompare));
    let result: Awaited<ReturnType<typeof networkCompanyOverlap>> | null = null;
    let error: string | null = null;
    if (company && compare && !invalidInput) {
      try {
        result = await networkCompanyOverlap({
          date,
          company,
          compare,
          confidence,
          keyType,
        });
      } catch (err) {
        if (err instanceof NetworkQueryError) error = err.message;
        else throw err;
      }
    }
    const companyLabel = result?.company
      ? `${result.company.company_name ?? result.company.isin} — ${result.company.isin}`
      : undefined;
    const compareLabel = result?.compare
      ? `${result.compare.company_name ?? result.compare.isin} — ${result.compare.isin}`
      : undefined;
    const form = (
      <form action="/networks" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="tab" value="companies" />
        <input type="hidden" name="view" value="overlap" />
        <div className="flex flex-wrap items-end gap-2">
          <NetworkPicker
            key={`company:${date}:${company}`}
            kind="company"
            name="company"
            label="Company A"
            date={date}
            defaultValue={company}
            defaultLabel={companyLabel}
          />
          <NetworkPicker
            key={`compare:${date}:${compare}`}
            kind="company"
            name="compare"
            label="Company B"
            date={date}
            defaultValue={compare}
            defaultLabel={compareLabel}
          />
          <FilterFields confidence={confidence} keyType={keyType} />
          <Button type="submit" variant="danger">
            Compare
          </Button>
          <Link href={clearHref("companies", "overlap")} className={clearClass}>
            Clear
          </Link>
        </div>
      </form>
    );
    let body: ReactNode;
    if (invalidInput) {
      body = <ErrorBox>Enter a valid 12-character ISIN for each company.</ErrorBox>;
    } else if (error) {
      body = <ErrorBox>{error}</ErrorBox>;
    } else if (!company || !compare) {
      body = (
        <EmptyBox>
          {company
            ? `Select a second company to compare with ${company}.`
            : "Select two companies to compare observed active-holder overlap."}
        </EmptyBox>
      );
    } else if (result && !result.seedPresent) {
      const missing = [
        !result.company ? company : "",
        !result.compare ? compare : "",
      ].filter(Boolean);
      body = (
        <EmptyBox>
          Not present on {date} under the current filters: {missing.join(", ")}.
        </EmptyBox>
      );
    } else if (result?.metrics && result.company && result.compare) {
      const m = result.metrics;
      body = (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <StatCard
              label="Company A holders"
              value={fmtInt(m.holders_a)}
              sub={companyLabel}
            />
            <StatCard
              label="Company B holders"
              value={fmtInt(m.holders_b)}
              sub={compareLabel}
            />
            <StatCard label="Common holders" value={fmtInt(m.common)} sub="active in both" />
            <StatCard label="Union holders" value={fmtInt(m.union)} sub="active in either" />
            <StatCard label="Jaccard" value={fmtRatio(m.jaccard)} sub="common ÷ union" />
            <StatCard
              label="Overlap share"
              value={fmtRatio(m.overlap_share)}
              sub="common ÷ min(holders A, B)"
            />
          </div>
          <Note>
            OBSERVED OVERLAP ONLY · BINARY METRICS · ACTIVE HOLDERS (qty_adj &gt; 0) · OVERLAP DOES
            NOT IMPLY COORDINATION OR CAPITAL FLOW
          </Note>
        </>
      );
    }
    content = (
      <>
        {form}
        {body}
      </>
    );
  } else if (view === "similar") {
    const invalidInput = Boolean(rawCompany && !isIsin(rawCompany));
    const company = isIsin(rawCompany) ? rawCompany : "";
    const rawSort = get("sort").trim().toLowerCase();
    const sort = ["jaccard", "overlap", "common", "name"].includes(rawSort)
      ? rawSort
      : "jaccard";
    const rawDir = get("dir").trim().toLowerCase();
    const dir =
      rawDir === "asc" || rawDir === "desc" ? rawDir : sort === "name" ? "asc" : "desc";
    const minCommon = Math.max(1, Math.floor(parseNum(get("minCommon")) ?? 2));
    const minJaccard = clampRatio(get("minJaccard"), 0);
    const minHolders = Math.max(0, Math.floor(parseNum(get("minHolders")) ?? 0));
    const page = Math.max(1, Math.floor(parseNum(get("page")) ?? 1));
    let result: Awaited<ReturnType<typeof networkSimilarCompanies>> | null = null;
    let error: string | null = null;
    if (company && !invalidInput) {
      try {
        result = await networkSimilarCompanies({
          date,
          company,
          minCommon,
          minJaccard,
          minHolders,
          confidence,
          keyType,
          sort,
          dir,
          page,
          pageSize: 50,
        });
      } catch (err) {
        if (err instanceof NetworkQueryError) error = err.message;
        else throw err;
      }
    }
    const params = new URLSearchParams();
    params.set("date", date);
    params.set("tab", "companies");
    params.set("view", "similar");
    if (company) params.set("company", company);
    if (confidence.length) params.set("confidence", confidence.join(","));
    if (keyType.length) params.set("keyType", keyType.join(","));
    params.set("minCommon", String(minCommon));
    params.set("minJaccard", String(minJaccard));
    params.set("minHolders", String(minHolders));
    params.set("sort", sort);
    params.set("dir", dir);
    const seedLabel = result?.company
      ? `${result.company.company_name ?? result.company.isin} — ${result.company.isin}`
      : undefined;
    const form = (
      <form action="/networks" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="tab" value="companies" />
        <input type="hidden" name="view" value="similar" />
        <input type="hidden" name="sort" value={sort} />
        <input type="hidden" name="dir" value={dir} />
        <div className="flex flex-wrap items-end gap-2">
          <NetworkPicker
            key={`company:${date}:${company}`}
            kind="company"
            name="company"
            label="Seed company"
            date={date}
            defaultValue={company}
            defaultLabel={seedLabel}
          />
          <Field label="Min common holders">
            <Input
              name="minCommon"
              defaultValue={String(minCommon)}
              inputMode="numeric"
              className="w-[120px]"
            />
          </Field>
          <Field label="Min Jaccard (0–1)">
            <Input
              name="minJaccard"
              defaultValue={String(minJaccard)}
              inputMode="decimal"
              className="w-[120px]"
            />
          </Field>
          <Field label="Min holders">
            <Input
              name="minHolders"
              defaultValue={String(minHolders)}
              inputMode="numeric"
              className="w-[110px]"
            />
          </Field>
          <FilterFields confidence={confidence} keyType={keyType} />
          <Button type="submit" variant="danger">
            Apply
          </Button>
          <Link href={clearHref("companies", "similar")} className={clearClass}>
            Clear
          </Link>
        </div>
      </form>
    );
    let body: ReactNode;
    if (invalidInput) {
      body = <ErrorBox>Enter a valid 12-character ISIN for the seed company.</ErrorBox>;
    } else if (!company) {
      body = <EmptyBox>Select a company to discover similar active-holder sets.</EmptyBox>;
    } else if (error) {
      body = <ErrorBox>{error}</ErrorBox>;
    } else if (result && !result.seedPresent) {
      body = (
        <EmptyBox>
          Company {company} is not present on {date} under the current filters.
        </EmptyBox>
      );
    } else if (result) {
      const hints: string[] = [];
      if (minCommon > 1) hints.push(`minCommon=${minCommon - 1}`);
      if (minJaccard > 0) hints.push("minJaccard=0");
      if (minHolders > 0) hints.push("minHolders=0");
      const hintText =
        hints.length > 0
          ? `Try lowering ${hints.join(" or ")}.`
          : "No companies meet the current filters.";
      body = (
        <>
          <Note>
            SEED {result.company?.company_name ?? company} ·{" "}
            {fmtInt(result.company?.holders ?? 0)} ACTIVE HOLDERS · EXCLUDES SELF · BINARY
            JACCARD AND OVERLAP SHARE · {fmtInt(result.total)} MATCHES
          </Note>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted">
            <span>SORT:</span>
            {(
              [
                ["jaccard", "Jaccard"],
                ["overlap", "Overlap share"],
                ["common", "Common"],
                ["name", "Company"],
              ] as const
            ).map(([k, label]) => (
              <span key={k}>
                <SortLink k={k} label={label} base={params} active={sort} dir={dir} />
              </span>
            ))}
          </div>
          <DataTable
            head={["Company", "Holders", "Common", "Union", "Jaccard", "Overlap share"]}
          >
            {result.rows.map((r) => (
              <tr key={r.isin} className="transition-colors hover:bg-[#eeeadf]">
                <td className="px-3 py-[11px]">
                  <PageLink href={`/companies/${r.isin}`}>
                    {r.company_name ?? r.isin}
                  </PageLink>
                  <span className="ml-2 font-mono text-[9px] text-muted">{r.isin}</span>
                </td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtInt(r.holders)}
                </td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtInt(r.common)}
                </td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtInt(r.union)}
                </td>
                <td
                  className="px-3 py-[11px] text-right font-mono text-[11px]"
                  title={String(r.jaccard)}
                >
                  {fmtRatio(r.jaccard)}
                </td>
                <td
                  className="px-3 py-[11px] text-right font-mono text-[11px]"
                  title={String(r.overlap_share)}
                >
                  {fmtRatio(r.overlap_share)}
                </td>
              </tr>
            ))}
            {result.rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted">
                  No similar companies at current thresholds. {hintText}
                </td>
              </tr>
            )}
          </DataTable>
          <Pagination base={params} page={result.page} pageSize={result.pageSize} total={result.total} />
        </>
      );
    }
    content = (
      <>
        {form}
        {body}
      </>
    );
  } else if (view === "common") {
    const invalidInput = rawCompanies.length > 0 && rawCompanies.some((v) => !isIsin(v));
    const companies = Array.from(new Set(rawCompanies.filter(isIsin)));
    const tooMany = companies.length > 10;
    const rawSort = get("sort").trim().toLowerCase();
    const sort = ["qty", "breadth", "holder"].includes(rawSort) ? rawSort : "qty";
    const rawDir = get("dir").trim().toLowerCase();
    const dir =
      rawDir === "asc" || rawDir === "desc" ? rawDir : sort === "holder" ? "asc" : "desc";
    const page = Math.max(1, Math.floor(parseNum(get("page")) ?? 1));
    let result: Awaited<ReturnType<typeof networkCommonHolders>> | null = null;
    let error: string | null = null;
    if (companies.length >= 2 && !tooMany && !invalidInput) {
      try {
        result = await networkCommonHolders({
          date,
          companies,
          confidence,
          keyType,
          sort,
          dir,
          page,
          pageSize: 50,
        });
      } catch (err) {
        if (err instanceof NetworkQueryError) error = err.message;
        else throw err;
      }
    }
    const labels: Record<string, string> = {};
    if (result) {
      for (const c of result.companies) {
        labels[c.isin] = c.company_name ? `${c.company_name} — ${c.isin}` : c.isin;
      }
    }
    const params = new URLSearchParams();
    params.set("date", date);
    params.set("tab", "companies");
    params.set("view", "common");
    if (companies.length) params.set("companies", companies.join(","));
    if (confidence.length) params.set("confidence", confidence.join(","));
    if (keyType.length) params.set("keyType", keyType.join(","));
    params.set("sort", sort);
    params.set("dir", dir);
    const form = (
      <form action="/networks" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="tab" value="companies" />
        <input type="hidden" name="view" value="common" />
        <input type="hidden" name="sort" value={sort} />
        <input type="hidden" name="dir" value={dir} />
        <div className="flex flex-wrap items-end gap-2">
          <NetworkCompanyMultiPicker
            key={`companies:${date}:${companies.join(",")}`}
            name="companies"
            label="Companies (2–10)"
            date={date}
            defaultValue={companies}
            defaultLabels={labels}
          />
          <FilterFields confidence={confidence} keyType={keyType} />
          <Button type="submit" variant="danger">
            Find common holders
          </Button>
          <Link href={clearHref("companies", "common")} className={clearClass}>
            Clear
          </Link>
        </div>
      </form>
    );
    let body: ReactNode;
    if (invalidInput) {
      body = <ErrorBox>All selected companies must be valid 12-character ISINs.</ErrorBox>;
    } else if (companies.length < 2) {
      body = (
        <EmptyBox>
          Select 2–10 companies to find investors active in every selected company.
        </EmptyBox>
      );
    } else if (tooMany) {
      body = <ErrorBox>Select at most 10 companies.</ErrorBox>;
    } else if (error) {
      body = <ErrorBox>{error}</ErrorBox>;
    } else if (result && !result.seedPresent) {
      body = (
        <EmptyBox>
          Not present on {date} under the current filters: {result.missing_companies.join(", ")}.
        </EmptyBox>
      );
    } else if (result) {
      body = (
        <>
          <Note>
            {companies.length} SELECTED COMPANIES · HOLDERS ACTIVE IN ALL SELECTED ·{" "}
            {fmtInt(result.total)} MATCHES
          </Note>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted">
            <span>SORT:</span>
            {(
              [
                ["qty", "Total qty"],
                ["breadth", "Companies held"],
                ["holder", "Holder"],
              ] as const
            ).map(([k, label]) => (
              <span key={k}>
                <SortLink k={k} label={label} base={params} active={sort} dir={dir} />
              </span>
            ))}
          </div>
          <DataTable
            head={[
              "Holder",
              "Confidence",
              "Key type",
              "Companies held",
              "Total qty across selected",
              "Breakdown",
            ]}
          >
            {result.rows.map((r) => (
              <tr key={r.investor_key} className="transition-colors hover:bg-[#eeeadf]">
                <td className="max-w-[300px] px-3 py-[11px]">
                  <PageLink href={`/shareholders/${r.investor_key}`}>
                    {r.holder ?? r.investor_key}
                  </PageLink>
                  <span className="block font-mono text-[9px] text-muted">{r.investor_key}</span>
                </td>
                <td className="px-3 py-[11px]">
                  <ConfidenceBadge level={r.identity_confidence} />
                </td>
                <td className="px-3 py-[11px] font-mono text-[10px] uppercase">
                  {r.key_type ?? "—"}
                </td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtInt(r.companies_held)}
                </td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtQty(r.total_qty_selected)}
                </td>
                <td className="px-3 py-[11px] align-top">
                  <details>
                    <summary className="cursor-pointer font-mono text-[10px] font-bold text-[#2849c5]">
                      Breakdown ({r.per_company.length})
                    </summary>
                    <ul className="mt-1 space-y-0.5 font-mono text-[10px] text-muted">
                      {r.per_company.map((p) => (
                        <li key={p.isin}>
                          {p.company_name ?? p.isin}{" "}
                          <span className="text-ink">{fmtQty(p.qty_adj)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                </td>
              </tr>
            ))}
            {result.rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted">
                  No investors are active in all selected companies under the current filters.
                </td>
              </tr>
            )}
          </DataTable>
          <Pagination base={params} page={result.page} pageSize={result.pageSize} total={result.total} />
        </>
      );
    }
    content = (
      <>
        {form}
        {body}
      </>
    );
  } else if (view === "breadth") {
    const minCompanies = Math.max(1, Math.floor(parseNum(get("minCompanies")) ?? 2));
    const rawMax = parseNum(get("maxCompanies"));
    const maxCompanies =
      rawMax === undefined ? undefined : Math.max(minCompanies, Math.floor(rawMax));
    const rawSort = get("sort").trim().toLowerCase();
    const sort = ["breadth", "qty", "holder"].includes(rawSort) ? rawSort : "breadth";
    const rawDir = get("dir").trim().toLowerCase();
    const dir =
      rawDir === "asc" || rawDir === "desc" ? rawDir : sort === "holder" ? "asc" : "desc";
    const page = Math.max(1, Math.floor(parseNum(get("page")) ?? 1));
    let result: Awaited<ReturnType<typeof networkBreadth>> | null = null;
    let error: string | null = null;
    try {
      result = await networkBreadth({
        date,
        minCompanies,
        maxCompanies,
        confidence,
        keyType,
        sort,
        dir,
        page,
        pageSize: 50,
      });
    } catch (err) {
      if (err instanceof NetworkQueryError) error = err.message;
      else throw err;
    }
    const params = new URLSearchParams();
    params.set("date", date);
    params.set("tab", "investors");
    params.set("view", "breadth");
    params.set("minCompanies", String(minCompanies));
    if (maxCompanies !== undefined) params.set("maxCompanies", String(maxCompanies));
    if (confidence.length) params.set("confidence", confidence.join(","));
    if (keyType.length) params.set("keyType", keyType.join(","));
    params.set("sort", sort);
    params.set("dir", dir);
    const form = (
      <form action="/networks" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="tab" value="investors" />
        <input type="hidden" name="view" value="breadth" />
        <input type="hidden" name="sort" value={sort} />
        <input type="hidden" name="dir" value={dir} />
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Min companies held">
            <Input
              name="minCompanies"
              defaultValue={String(minCompanies)}
              inputMode="numeric"
              className="w-[140px]"
            />
          </Field>
          <Field label="Max companies held (optional)">
            <Input
              name="maxCompanies"
              defaultValue={maxCompanies === undefined ? "" : String(maxCompanies)}
              inputMode="numeric"
              className="w-[170px]"
            />
          </Field>
          <FilterFields confidence={confidence} keyType={keyType} />
          <Button type="submit" variant="danger">
            Apply
          </Button>
          <Link href={clearHref("investors", "breadth")} className={clearClass}>
            Clear
          </Link>
        </div>
      </form>
    );
    let body: ReactNode;
    if (error) {
      body = <ErrorBox>{error}</ErrorBox>;
    } else if (result) {
      const hint =
        minCompanies > 1
          ? `Try lowering minCompanies to ${minCompanies - 1}.`
          : "No investors match the current filters.";
      body = (
        <>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted">
            <span>QUICK MIN:</span>
            {[2, 5, 10, 50].map((n) => {
              const p = new URLSearchParams(params);
              p.set("minCompanies", String(n));
              p.delete("page");
              return (
                <Link
                  key={n}
                  href={`/networks?${p.toString()}`}
                  className={`inline-flex h-7 items-center border border-ink px-2.5 font-mono text-[10px] font-bold uppercase ${
                    minCompanies === n ? "bg-lime text-ink" : "bg-panel hover:bg-lime"
                  }`}
                >
                  {n}
                </Link>
              );
            })}
          </div>
          <Note>
            MULTI-COMPANY HOLDER SCREEN · {fmtInt(result.total)} INVESTORS · MIN COMPANIES{" "}
            {minCompanies}
            {maxCompanies !== undefined ? ` · MAX ${maxCompanies}` : ""} · ACTIVE HOLDINGS ONLY
          </Note>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted">
            <span>SORT:</span>
            {(
              [
                ["breadth", "Companies held"],
                ["qty", "Total qty"],
                ["holder", "Holder"],
              ] as const
            ).map(([k, label]) => (
              <span key={k}>
                <SortLink k={k} label={label} base={params} active={sort} dir={dir} />
              </span>
            ))}
          </div>
          <DataTable head={["Holder", "Companies held", "Total qty", "Confidence", "Key type"]}>
            {result.rows.map((r) => (
              <tr key={r.investor_key} className="transition-colors hover:bg-[#eeeadf]">
                <td className="max-w-[320px] px-3 py-[11px]">
                  <PageLink href={`/shareholders/${r.investor_key}`}>
                    {r.holder ?? r.investor_key}
                  </PageLink>
                  <span className="block font-mono text-[9px] text-muted">{r.investor_key}</span>
                </td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtInt(r.companies_held)}
                </td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtQty(r.total_qty)}
                </td>
                <td className="px-3 py-[11px]">
                  <ConfidenceBadge level={r.identity_confidence} />
                </td>
                <td className="px-3 py-[11px] font-mono text-[10px] uppercase">
                  {r.key_type ?? "—"}
                </td>
              </tr>
            ))}
            {result.rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-muted">
                  No investors hold at least {minCompanies} companies on {date}. {hint}
                </td>
              </tr>
            )}
          </DataTable>
          <Pagination base={params} page={result.page} pageSize={result.pageSize} total={result.total} />
        </>
      );
    }
    content = (
      <>
        {form}
        {body}
      </>
    );
  } else if (view === "investor-similar") {
    const invalidInput = Boolean(rawInvestor && !isInvestorKey(rawInvestor));
    const investor = isInvestorKey(rawInvestor) ? rawInvestor : "";
    const rawSort = get("sort").trim().toLowerCase();
    const sort = ["jaccard", "overlap", "common", "breadth", "holder"].includes(rawSort)
      ? rawSort
      : "jaccard";
    const rawDir = get("dir").trim().toLowerCase();
    const dir =
      rawDir === "asc" || rawDir === "desc" ? rawDir : sort === "holder" ? "asc" : "desc";
    const minCommon = Math.max(1, Math.floor(parseNum(get("minCommon")) ?? 2));
    const minJaccard = clampRatio(get("minJaccard"), 0);
    const page = Math.max(1, Math.floor(parseNum(get("page")) ?? 1));
    let result: Awaited<ReturnType<typeof networkInvestorSimilar>> | null = null;
    let error: string | null = null;
    if (investor && !invalidInput) {
      try {
        result = await networkInvestorSimilar({
          date,
          investor,
          minCommon,
          minJaccard,
          confidence,
          keyType,
          sort,
          dir,
          page,
          pageSize: 50,
        });
      } catch (err) {
        if (err instanceof NetworkQueryError) error = err.message;
        else throw err;
      }
    }
    const params = new URLSearchParams();
    params.set("date", date);
    params.set("tab", "investors");
    params.set("view", "investor-similar");
    if (investor) params.set("investor", investor);
    if (confidence.length) params.set("confidence", confidence.join(","));
    if (keyType.length) params.set("keyType", keyType.join(","));
    params.set("minCommon", String(minCommon));
    params.set("minJaccard", String(minJaccard));
    params.set("sort", sort);
    params.set("dir", dir);
    const seedLabel = result?.investor
      ? `${result.investor.holder ?? result.investor.investor_key} — ${result.investor.investor_key}`
      : undefined;
    const form = (
      <form action="/networks" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="tab" value="investors" />
        <input type="hidden" name="view" value="investor-similar" />
        <input type="hidden" name="sort" value={sort} />
        <input type="hidden" name="dir" value={dir} />
        <div className="flex flex-wrap items-end gap-2">
          <NetworkPicker
            key={`investor:${date}:${investor}`}
            kind="investor"
            name="investor"
            label="Seed investor"
            date={date}
            defaultValue={investor}
            defaultLabel={seedLabel}
          />
          <Field label="Min common companies">
            <Input
              name="minCommon"
              defaultValue={String(minCommon)}
              inputMode="numeric"
              className="w-[140px]"
            />
          </Field>
          <Field label="Min Jaccard (0–1)">
            <Input
              name="minJaccard"
              defaultValue={String(minJaccard)}
              inputMode="decimal"
              className="w-[120px]"
            />
          </Field>
          <FilterFields confidence={confidence} keyType={keyType} />
          <Button type="submit" variant="danger">
            Apply
          </Button>
          <Link href={clearHref("investors", "investor-similar")} className={clearClass}>
            Clear
          </Link>
        </div>
      </form>
    );
    let body: ReactNode;
    if (invalidInput) {
      body = <ErrorBox>Enter a valid investor key (ik_ followed by 16 hex characters).</ErrorBox>;
    } else if (!investor) {
      body = <EmptyBox>Select an investor to find similar active portfolios.</EmptyBox>;
    } else if (error) {
      body = <ErrorBox>{error}</ErrorBox>;
    } else if (result && !result.seedPresent) {
      body = (
        <EmptyBox>
          Investor {investor} is not present on {date} under the current filters.
        </EmptyBox>
      );
    } else if (
      result &&
      result.seed_companies_held !== null &&
      result.seed_companies_held < minCommon
    ) {
      body = (
        <EmptyBox>
          Selected investor holds {fmtInt(result.seed_companies_held)} companies on {date}, fewer
          than minCommon={minCommon}. Lower minCommon to compare portfolios.
        </EmptyBox>
      );
    } else if (result) {
      const hints: string[] = [];
      if (minCommon > 1) hints.push(`minCommon=${minCommon - 1}`);
      if (minJaccard > 0) hints.push("minJaccard=0");
      const hintText =
        hints.length > 0
          ? `Try lowering ${hints.join(" or ")}.`
          : "No investors match the current filters.";
      body = (
        <>
          <Note>
            SEED {result.investor?.holder ?? investor} ·{" "}
            {fmtInt(result.seed_companies_held ?? 0)} COMPANIES HELD · EXCLUDES SELF · BINARY
            JACCARD AND OVERLAP SHARE · {fmtInt(result.total)} MATCHES
          </Note>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted">
            <span>SORT:</span>
            {(
              [
                ["jaccard", "Jaccard"],
                ["overlap", "Overlap share"],
                ["common", "Common"],
                ["breadth", "Companies held"],
                ["holder", "Investor"],
              ] as const
            ).map(([k, label]) => (
              <span key={k}>
                <SortLink k={k} label={label} base={params} active={sort} dir={dir} />
              </span>
            ))}
          </div>
          <DataTable
            head={[
              "Investor",
              "Common",
              "Union",
              "Jaccard",
              "Overlap share",
              "Companies held",
              "Confidence",
              "Key type",
            ]}
          >
            {result.rows.map((r) => (
              <tr key={r.investor_key} className="transition-colors hover:bg-[#eeeadf]">
                <td className="max-w-[280px] px-3 py-[11px]">
                  <PageLink href={`/shareholders/${r.investor_key}`}>
                    {r.holder ?? r.investor_key}
                  </PageLink>
                  <span className="block font-mono text-[9px] text-muted">{r.investor_key}</span>
                </td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtInt(r.common)}
                </td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtInt(r.union)}
                </td>
                <td
                  className="px-3 py-[11px] text-right font-mono text-[11px]"
                  title={String(r.jaccard)}
                >
                  {fmtRatio(r.jaccard)}
                </td>
                <td
                  className="px-3 py-[11px] text-right font-mono text-[11px]"
                  title={String(r.overlap_share)}
                >
                  {fmtRatio(r.overlap_share)}
                </td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtInt(r.companies_held)}
                </td>
                <td className="px-3 py-[11px]">
                  <ConfidenceBadge level={r.identity_confidence} />
                </td>
                <td className="px-3 py-[11px] font-mono text-[10px] uppercase">
                  {r.key_type ?? "—"}
                </td>
              </tr>
            ))}
            {result.rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-muted">
                  No similar investors at current thresholds. {hintText}
                </td>
              </tr>
            )}
          </DataTable>
          <Pagination base={params} page={result.page} pageSize={result.pageSize} total={result.total} />
        </>
      );
    }
    content = (
      <>
        {form}
        {body}
      </>
    );
  } else if (view === "company-clusters") {
    const invalidInput = Boolean(rawCompany && !isIsin(rawCompany));
    const company = isIsin(rawCompany) ? rawCompany : "";
    const minCommon = Math.max(1, Math.floor(parseNum(get("minCommon")) ?? 3));
    const minJaccard = clampRatio(get("minJaccard"), 0.1);
    let result: Awaited<ReturnType<typeof networkCompanyClusters>> | null = null;
    let error: string | null = null;
    if (company && !invalidInput) {
      try {
        result = await networkCompanyClusters({
          date,
          company,
          minCommon,
          minJaccard,
          confidence,
          keyType,
        });
      } catch (err) {
        if (err instanceof NetworkQueryError) error = err.message;
        else throw err;
      }
    }
    const seedLabel = result?.seed
      ? `${result.seed.company_name ?? result.seed.isin} — ${result.seed.isin}`
      : undefined;
    const form = (
      <form action="/networks" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="tab" value="companies" />
        <input type="hidden" name="view" value="company-clusters" />
        <div className="flex flex-wrap items-end gap-2">
          <NetworkPicker
            key={`company-cluster:${date}:${company}`}
            kind="company"
            name="company"
            label="Seed company"
            date={date}
            defaultValue={company}
            defaultLabel={seedLabel}
          />
          <Field label="Min common holders">
            <Input
              name="minCommon"
              defaultValue={String(minCommon)}
              inputMode="numeric"
              className="w-[140px]"
            />
          </Field>
          <Field label="Min Jaccard (0–1)">
            <Input
              name="minJaccard"
              defaultValue={String(minJaccard)}
              inputMode="decimal"
              className="w-[120px]"
            />
          </Field>
          <FilterFields confidence={confidence} keyType={keyType} />
          <Button type="submit" variant="danger">
            Build cluster
          </Button>
          <Link href={clearHref("companies", "company-clusters")} className={clearClass}>
            Clear
          </Link>
        </div>
      </form>
    );
    let body: ReactNode;
    if (invalidInput) {
      body = <ErrorBox>Enter a valid 12-character ISIN for the seed company.</ErrorBox>;
    } else if (!company) {
      body = (
        <EmptyBox>
          Select a company to build its bounded overlap cluster. Default edges require at least 3
          common holders and Jaccard ≥ 0.1.
        </EmptyBox>
      );
    } else if (error) {
      body = <ErrorBox>{error}</ErrorBox>;
    } else if (result && !result.seedPresent) {
      body = (
        <EmptyBox>
          Company {company} is not present on {date} under the current filters.
        </EmptyBox>
      );
    } else if (result && result.seed) {
      const labels = new Map<string, string>();
      for (const n of result.nodes) {
        labels.set(n.isin, n.company_name ? `${n.company_name} (${n.isin})` : n.isin);
      }
      const strongest = [...result.edges].sort(
        (a, b) =>
          b.jaccard - a.jaccard ||
          b.common - a.common ||
          a.source.localeCompare(b.source) ||
          a.target.localeCompare(b.target)
      );
      body = (
        <>
          <Note>
            COMPANY OVERLAP CLUSTER · SEED {result.seed.company_name ?? result.seed.isin} (
            {result.seed.isin}) · EDGE RULE COMMON ≥ {minCommon} AND JACCARD ≥ {minJaccard} ·{" "}
            {fmtInt(result.nodes.length)}/{fmtInt(50)} NODES · {fmtInt(result.edges.length)}/
            {fmtInt(200)} EDGES
            {result.truncated ? " · TRUNCATED AT CAP" : ""}
          </Note>
          {result.truncated && (
            <Note>
              CLUSTER TRUNCATED · NODE CAP 50 / EDGE CAP 200 · NARROW THE THRESHOLDS OR USE A
              DIFFERENT SEED TO SEE MORE
            </Note>
          )}
          <h3 className="font-mono text-[10px] font-extrabold tracking-[0.12em] text-muted uppercase">
            Members ({fmtInt(result.nodes.length)})
          </h3>
          <DataTable head={["Company", "ISIN", "Active holders"]}>
            {result.nodes.map((n) => (
              <tr key={n.isin} className="transition-colors hover:bg-[#eeeadf]">
                <td className="px-3 py-[11px]">
                  <PageLink href={`/companies/${n.isin}`}>{n.company_name ?? n.isin}</PageLink>
                  {n.isin === result.seed?.isin && (
                    <span className="ml-2 border border-ink bg-lime px-1.5 py-0.5 font-mono text-[8px] font-bold uppercase">
                      Seed
                    </span>
                  )}
                </td>
                <td className="px-3 py-[11px] font-mono text-[10px] text-muted">{n.isin}</td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtInt(n.holders)}
                </td>
              </tr>
            ))}
          </DataTable>
          <h3 className="font-mono text-[10px] font-extrabold tracking-[0.12em] text-muted uppercase">
            Strongest edges ({fmtInt(strongest.length)})
          </h3>
          <DataTable
            head={["Source", "Target", "Common", "Union", "Jaccard", "Overlap share"]}
          >
            {strongest.map((e) => (
              <tr key={`${e.source}|${e.target}`} className="transition-colors hover:bg-[#eeeadf]">
                <td className="max-w-[260px] px-3 py-[11px] text-[11px]">
                  {labels.get(e.source) ?? e.source}
                </td>
                <td className="max-w-[260px] px-3 py-[11px] text-[11px]">
                  {labels.get(e.target) ?? e.target}
                </td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtInt(e.common)}
                </td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtInt(e.union)}
                </td>
                <td
                  className="px-3 py-[11px] text-right font-mono text-[11px]"
                  title={String(e.jaccard)}
                >
                  {fmtRatio(e.jaccard)}
                </td>
                <td
                  className="px-3 py-[11px] text-right font-mono text-[11px]"
                  title={String(e.overlap_share)}
                >
                  {fmtRatio(e.overlap_share)}
                </td>
              </tr>
            ))}
            {strongest.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted">
                  No edges meet the current thresholds. Try lowering minCommon or minJaccard.
                </td>
              </tr>
            )}
          </DataTable>
          <Note>
            SEED-BASED BOUNDED BFS · OBSERVED ACTIVE-HOLDER OVERLAP ONLY · NO COORDINATION OR
            CAPITAL-FLOW INFERENCE
          </Note>
        </>
      );
    }
    content = (
      <>
        {form}
        {body}
      </>
    );
  } else if (view === "shareholder-clusters") {
    const invalidInput = Boolean(rawInvestor && !isInvestorKey(rawInvestor));
    const investor = isInvestorKey(rawInvestor) ? rawInvestor : "";
    const minShared = Math.max(1, Math.floor(parseNum(get("minShared")) ?? 2));
    const minJaccard = clampRatio(get("minJaccard"), 0.5);
    let result: Awaited<ReturnType<typeof networkShareholderClusters>> | null = null;
    let error: string | null = null;
    if (investor && !invalidInput) {
      try {
        result = await networkShareholderClusters({
          date,
          investor,
          minShared,
          minJaccard,
          confidence,
          keyType,
        });
      } catch (err) {
        if (err instanceof NetworkQueryError) error = err.message;
        else throw err;
      }
    }
    const seedLabel = result?.seed
      ? `${result.seed.holder ?? result.seed.investor_key} — ${result.seed.investor_key}`
      : undefined;
    const form = (
      <form action="/networks" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="tab" value="investors" />
        <input type="hidden" name="view" value="shareholder-clusters" />
        <div className="flex flex-wrap items-end gap-2">
          <NetworkPicker
            key={`shareholder-cluster:${date}:${investor}`}
            kind="investor"
            name="investor"
            label="Seed investor"
            date={date}
            defaultValue={investor}
            defaultLabel={seedLabel}
          />
          <Field label="Min shared companies">
            <Input
              name="minShared"
              defaultValue={String(minShared)}
              inputMode="numeric"
              className="w-[160px]"
            />
          </Field>
          <Field label="Min Jaccard (0–1)">
            <Input
              name="minJaccard"
              defaultValue={String(minJaccard)}
              inputMode="decimal"
              className="w-[120px]"
            />
          </Field>
          <FilterFields confidence={confidence} keyType={keyType} />
          <Button type="submit" variant="danger">
            Build cluster
          </Button>
          <Link href={clearHref("investors", "shareholder-clusters")} className={clearClass}>
            Clear
          </Link>
        </div>
      </form>
    );
    let body: ReactNode;
    if (invalidInput) {
      body = <ErrorBox>Enter a valid investor key (ik_ followed by 16 hex characters).</ErrorBox>;
    } else if (!investor) {
      body = (
        <EmptyBox>
          Select an investor to build its bounded shareholder-overlap cluster. Default edges
          require at least 2 shared companies and Jaccard ≥ 0.5.
        </EmptyBox>
      );
    } else if (error) {
      body = <ErrorBox>{error}</ErrorBox>;
    } else if (result && !result.seedPresent) {
      body = (
        <EmptyBox>
          Investor {investor} is not present on {date} under the current filters.
        </EmptyBox>
      );
    } else if (result && result.seed) {
      const labels = new Map<string, string>();
      for (const n of result.nodes) {
        labels.set(n.investor_key, n.holder ? `${n.holder} (${n.investor_key})` : n.investor_key);
      }
      const strongest = [...result.edges].sort(
        (a, b) =>
          b.jaccard - a.jaccard ||
          b.common - a.common ||
          a.source.localeCompare(b.source) ||
          a.target.localeCompare(b.target)
      );
      body = (
        <>
          <Note>
            SHAREHOLDER OVERLAP CLUSTER · SEED {result.seed.holder ?? result.seed.investor_key} (
            {result.seed.investor_key}) · EDGE RULE SHARED ≥ {minShared} AND JACCARD ≥ {minJaccard}{" "}
            · {fmtInt(result.nodes.length)}/{fmtInt(50)} NODES · {fmtInt(result.edges.length)}/
            {fmtInt(200)} EDGES
            {result.truncated ? " · TRUNCATED AT CAP" : ""}
          </Note>
          {result.truncated && (
            <Note>
              CLUSTER TRUNCATED · NODE CAP 50 / EDGE CAP 200 · NARROW THE THRESHOLDS OR USE A
              DIFFERENT SEED TO SEE MORE
            </Note>
          )}
          <h3 className="font-mono text-[10px] font-extrabold tracking-[0.12em] text-muted uppercase">
            Members ({fmtInt(result.nodes.length)})
          </h3>
          <DataTable head={["Investor", "Key", "Companies held", "Confidence", "Key type"]}>
            {result.nodes.map((n) => (
              <tr key={n.investor_key} className="transition-colors hover:bg-[#eeeadf]">
                <td className="max-w-[300px] px-3 py-[11px]">
                  <PageLink href={`/shareholders/${n.investor_key}`}>
                    {n.holder ?? n.investor_key}
                  </PageLink>
                  {n.investor_key === result.seed?.investor_key && (
                    <span className="ml-2 border border-ink bg-lime px-1.5 py-0.5 font-mono text-[8px] font-bold uppercase">
                      Seed
                    </span>
                  )}
                </td>
                <td className="px-3 py-[11px] font-mono text-[9px] text-muted">{n.investor_key}</td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtInt(n.companies_held)}
                </td>
                <td className="px-3 py-[11px]">
                  <ConfidenceBadge level={n.identity_confidence} />
                </td>
                <td className="px-3 py-[11px] font-mono text-[10px] uppercase">
                  {n.key_type ?? "—"}
                </td>
              </tr>
            ))}
          </DataTable>
          <h3 className="font-mono text-[10px] font-extrabold tracking-[0.12em] text-muted uppercase">
            Strongest edges ({fmtInt(strongest.length)})
          </h3>
          <DataTable
            head={["Source", "Target", "Common", "Union", "Jaccard", "Overlap share"]}
          >
            {strongest.map((e) => (
              <tr key={`${e.source}|${e.target}`} className="transition-colors hover:bg-[#eeeadf]">
                <td className="max-w-[260px] px-3 py-[11px] text-[11px]">
                  {labels.get(e.source) ?? e.source}
                </td>
                <td className="max-w-[260px] px-3 py-[11px] text-[11px]">
                  {labels.get(e.target) ?? e.target}
                </td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtInt(e.common)}
                </td>
                <td className="px-3 py-[11px] text-right font-mono text-[11px]">
                  {fmtInt(e.union)}
                </td>
                <td
                  className="px-3 py-[11px] text-right font-mono text-[11px]"
                  title={String(e.jaccard)}
                >
                  {fmtRatio(e.jaccard)}
                </td>
                <td
                  className="px-3 py-[11px] text-right font-mono text-[11px]"
                  title={String(e.overlap_share)}
                >
                  {fmtRatio(e.overlap_share)}
                </td>
              </tr>
            ))}
            {strongest.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted">
                  No edges meet the current thresholds. Try lowering minShared or minJaccard.
                </td>
              </tr>
            )}
          </DataTable>
          <Note>
            SEED-BASED BOUNDED BFS · OBSERVED SHARED ACTIVE HOLDINGS ONLY · NO COORDINATION OR
            CAPITAL-FLOW INFERENCE
          </Note>
        </>
      );
    }
    content = (
      <>
        {form}
        {body}
      </>
    );
  } else if (view === "graph") {
    const seedTypeInvalid = Boolean(
      rawSeedType && rawSeedType !== "company" && rawSeedType !== "investor"
    );
    let seedType: "company" | "investor" =
      rawSeedType === "investor" ? "investor" : "company";
    if (!rawSeedType && isInvestorKey(rawSeed.toLowerCase())) seedType = "investor";
    const seedCandidate =
      seedType === "company" ? rawSeed.toUpperCase() : rawSeed.toLowerCase();
    const seedValid =
      seedType === "company" ? isIsin(seedCandidate) : isInvestorKey(seedCandidate);
    const seed = seedValid ? seedCandidate : "";
    const invalidInput = seedTypeInvalid || Boolean(rawSeed && !seedValid);
    let result: Awaited<ReturnType<typeof networkGraph>> | null = null;
    let error: string | null = null;
    if (seed && !invalidInput) {
      try {
        result = await networkGraph({
          date,
          seedType,
          seed,
          confidence,
          keyType,
        });
      } catch (err) {
        if (err instanceof NetworkQueryError) error = err.message;
        else throw err;
      }
    }
    const seedLabel = result?.seed
      ? result.seed.type === "company"
        ? `${result.seed.company_name ?? result.seed.key} — ${result.seed.key}`
        : `${result.seed.holder ?? result.seed.key} — ${result.seed.key}`
      : undefined;
    const form = (
      <form action="/networks" method="get" className="space-y-2 border border-ink bg-ink p-[10px]">
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="tab" value="graph" />
        <input type="hidden" name="view" value="graph" />
        <div className="flex flex-wrap items-end gap-2">
          <GraphSeedPicker
            key={`graph-seed:${date}:${seedType}:${seed}`}
            date={date}
            defaultType={seedType}
            defaultValue={seed}
            defaultLabel={seedLabel}
          />
          <FilterFields confidence={confidence} keyType={keyType} />
          <Button type="submit" variant="danger">
            Load graph
          </Button>
          <Link href={clearHref("graph", "graph")} className={clearClass}>
            Clear
          </Link>
        </div>
      </form>
    );
    let body: ReactNode;
    if (invalidInput) {
      body = (
        <ErrorBox>
          Enter a valid seed: a 12-character ISIN for a company or an investor key (ik_ followed by
          16 hex characters).
        </ErrorBox>
      );
    } else if (!seed) {
      body = (
        <EmptyBox>
          Select a company or investor seed to render the bounded 1–3 hop network graph.
        </EmptyBox>
      );
    } else if (error) {
      body = <ErrorBox>{error}</ErrorBox>;
    } else if (result && !result.seedPresent) {
      body = (
        <EmptyBox>
          Seed {seed} is not present on {date} under the current filters.
        </EmptyBox>
      );
    } else if (result && result.seed) {
      body = (
        <>
          <Note>
            GRAPH SEED {seedType.toUpperCase()} {result.seed.label} ({result.seed.key}) · INITIAL
            1-HOP SERVER-RENDERED · CLICK NODES TO EXPAND TO DEPTH 3 · CAPS{" "}
            {fmtInt(result.caps.max_nodes)} NODES / {fmtInt(result.caps.max_edges)} EDGES
            {result.truncated ? " · TRUNCATED AT CAP" : ""}
          </Note>
          {result.truncated && (
            <Note>
              INITIAL EXPANSION TRUNCATED · EXPAND INDIVIDUAL NODES TO EXPLORE WITHIN THE GLOBAL
              CAPS
            </Note>
          )}
          <NetworkGraph
            key={`${date}:${seedType}:${seed}:${confidence.join(",")}:${keyType.join(",")}`}
            date={date}
            initial={{
              seed: result.seed,
              nodes: result.nodes,
              edges: result.edges,
              caps: result.caps,
              truncated: result.truncated,
              seedPresent: result.seedPresent,
            }}
            confidence={confidence}
            keyType={keyType}
          />
          <Note>
            OBSERVED REPORTED HOLDINGS ONLY · EDGES SHOW ADJUSTED QUANTITY · NO COORDINATION,
            CAPITAL-FLOW OR CAUSAL INFERENCE
          </Note>
        </>
      );
    }
    content = (
      <>
        {form}
        {body}
      </>
    );
  }

  return (
    <div className="space-y-4 pt-6">
      <SectionHeading
        number="05"
        kicker="NETWORKS"
        title="Explore observed shareholder overlap across companies."
        right={
          <div className="flex items-center gap-2">
            <span className="border border-ink bg-lime px-[9px] py-[7px] font-mono text-[10px] font-bold">
              {fmtInt(dates.length)} SNAPSHOT{dates.length === 1 ? "" : "S"}
            </span>
            <NetworkDateSelect dates={dates} value={date} query={currentQuery.toString()} />
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ["companies", "Companies"],
            ["investors", "Investors"],
            ["graph", "Graph"],
          ] as const
        ).map(([t, label]) => (
          <Link
            key={t}
            href={viewHref(t, TAB_DEFAULT_VIEW[t])}
            className={tabClass(tab === t)}
          >
            {label}
          </Link>
        ))}
        <span className="ml-2 font-mono text-[10px] text-muted">
          SNAPSHOT {date} · ACTIVE HOLDERS ONLY (qty_adj &gt; 0) · OBSERVED RELATIONSHIPS ONLY
        </span>
      </div>
      {tab !== "graph" && (
        <div className="flex flex-wrap items-center gap-1.5">
          {SUB_VIEWS.filter((s) => s.tab === tab).map((s) => (
            <Link
              key={s.view}
              href={viewHref(s.tab, s.view)}
              className={subClass(view === s.view)}
            >
              {s.label}
            </Link>
          ))}
        </div>
      )}
      <Note>
        BINARY OVERLAP METRICS · JACCARD = COMMON ÷ UNION · OVERLAP SHARE = COMMON ÷ MIN(HOLDERS A,
        HOLDERS B) · NO QUANTITY-WEIGHTED SIMILARITY{filterNotice}
      </Note>
      {content}
    </div>
  );
}
