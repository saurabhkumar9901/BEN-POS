import {
  companyScreener,
  SCREENER_PERIODS,
  SCREENER_TOP_N,
  SCREENER_SORTS,
  resolveScreenerPeriod,
  screenerDates,
  type CompanyScreenerSort,
  type ScreenerFilters,
  type ScreenerPeriodId,
} from "@/lib/screener";
import { shareholderScreener, type ShareholderScreenerFilters } from "@/lib/screener";

type SP = { [k: string]: string | string[] | undefined };

function get(sp: URLSearchParams, k: string): string | undefined {
  const v = sp.get(k);
  return v === null || v === "" ? undefined : v;
}

function list(sp: URLSearchParams, k: string): string[] {
  return sp
    .getAll(k)
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter(Boolean);
}

function num(sp: URLSearchParams, k: string): number | undefined {
  const n = Number(get(sp, k) ?? "");
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

function bool(sp: URLSearchParams, k: string): boolean | undefined {
  const v = get(sp, k);
  if (v === undefined) return undefined;
  return v === "1" || v === "true" || v === "yes";
}

function pageParams(sp: URLSearchParams): { page: number; pageSize: number } {
  const page = Math.max(1, Number(get(sp, "page") ?? "1") || 1);
  const pageSize = Math.min(100, Math.max(1, Number(get(sp, "pageSize") ?? "50") || 50));
  return { page, pageSize };
}

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const view = (get(sp, "view") ?? "company").toLowerCase();
  if (view !== "company" && view !== "shareholder") {
    return Response.json(
      { error: "view must be one of: company, shareholder" },
      { status: 400 }
    );
  }

  if (view === "company") {
    const dates = await screenerDates();
    const period = get(sp, "period") || "latest";
    const from = get(sp, "from");
    const to = get(sp, "to");
    const resolved = resolveScreenerPeriod(dates, period, from, to);
    if (!resolved) {
      return Response.json({ error: "no snapshot dates available" }, { status: 400 });
    }

    const { page, pageSize } = pageParams(sp);
    const topNRaw = num(sp, "topN") ?? 10;
    const topN = (SCREENER_TOP_N as readonly number[]).includes(topNRaw)
      ? (topNRaw as (typeof SCREENER_TOP_N)[number])
      : 10;
    const materialPctRaw = Number(get(sp, "materialPct") ?? "");
    const materialPct = Number.isFinite(materialPctRaw) && materialPctRaw > 0 ? materialPctRaw : 5;

    const sortRaw = get(sp, "sort") || "holderChg";
    const sort = SCREENER_SORTS.includes(sortRaw as CompanyScreenerSort)
      ? (sortRaw as CompanyScreenerSort)
      : "holderChg";
    const dir = (get(sp, "dir") || "desc") as "asc" | "desc";

    const filters: ScreenerFilters = {
      q: get(sp, "q") ?? "",
      minHolders: num(sp, "minHolders"),
      maxHolders: num(sp, "maxHolders"),
      minQty: num(sp, "minQty"),
      maxQty: num(sp, "maxQty"),
      minHolderChgPct: Number(get(sp, "minHolderChgPct") ?? ""),
      maxHolderChgPct: Number(get(sp, "maxHolderChgPct") ?? ""),
      minAccumulators: num(sp, "minAccumulators"),
      minAccumulatorPct: Number(get(sp, "minAccumulatorPct") ?? ""),
      minReducers: num(sp, "minReducers"),
      minLargeHolderChanges: num(sp, "minLargeHolderChanges"),
      minLargeHolderReductions: num(sp, "minLargeHolderReductions"),
      minLargeHolderExits: num(sp, "minLargeHolderExits"),
      minExitRate: Number(get(sp, "minExitRate") ?? ""),
      minExitMultiple: Number(get(sp, "minExitMultiple") ?? ""),
      minDeclineStreak: num(sp, "minDeclineStreak"),
      minRetentionRate: Number(get(sp, "minRetentionRate") ?? ""),
      maxChurnRate: Number(get(sp, "maxChurnRate") ?? ""),
      maxAbsHolderChgPct: Number(get(sp, "maxAbsHolderChgPct") ?? ""),
      maxAbsTop10ChgPp: Number(get(sp, "maxAbsTop10ChgPp") ?? ""),
      maxTop10ChgPp: Number(get(sp, "maxTop10ChgPp") ?? ""),
      minActivity: num(sp, "minActivity"),
      minCdslPct: Number(get(sp, "minCdslPct") ?? ""),
      maxCdslPct: Number(get(sp, "maxCdslPct") ?? ""),
      minNsdlPct: Number(get(sp, "minNsdlPct") ?? ""),
      maxNsdlPct: Number(get(sp, "maxNsdlPct") ?? ""),
      minTopStatePct: Number(get(sp, "minTopStatePct") ?? ""),
      maxTopStatePct: Number(get(sp, "maxTopStatePct") ?? ""),
      minAnomaly: bool(sp, "minAnomaly"),
      minAccumStreak: num(sp, "minAccumStreak"),
      referenceIsin: get(sp, "referenceIsin"),
      minSharedHoldersWith: num(sp, "minSharedHoldersWith"),
    };

    try {
      const result = await companyScreener({
        from: resolved.from,
        to: resolved.to,
        filters,
        topN,
        materialPct,
        sort,
        dir,
        page,
        pageSize,
      });
      return Response.json({
        ...result,
        view: "company",
        period: resolved.label,
      });
    } catch (err) {
      return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
    }
  }

  // view === "shareholder"
  const { page, pageSize } = pageParams(sp);
  const sort = get(sp, "sort") || "companies_held";
  const dir = (get(sp, "dir") || "desc") as "asc" | "desc";

  const filters: ShareholderScreenerFilters = {
    q: get(sp, "q") ?? "",
    isin: list(sp, "isin"),
    sector: list(sp, "sector"),
    depository: list(sp, "depository"),
    state: list(sp, "state"),
    minCompanies: num(sp, "minCompanies"),
    maxCompanies: num(sp, "maxCompanies"),
    minHistoricalCompanies: num(sp, "minHistoricalCompanies"),
    firstSeenFrom: get(sp, "firstSeenFrom"),
    firstSeenTo: get(sp, "firstSeenTo"),
    lastSeenFrom: get(sp, "lastSeenFrom"),
    lastSeenTo: get(sp, "lastSeenTo"),
    minAccumStreak: num(sp, "minAccumStreak"),
    minDurationDays: num(sp, "minDurationDays"),
    minTotalQty: num(sp, "minTotalQty"),
    maxTotalQty: num(sp, "maxTotalQty"),
    confidence: list(sp, "confidence"),
    keyType: list(sp, "keyType"),
    sort,
    dir,
    page,
    pageSize,
  };

  try {
    const result = await shareholderScreener({ filters, page, pageSize });
    return Response.json({ view: "shareholder", ...result });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
