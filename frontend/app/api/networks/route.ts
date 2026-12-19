import {
  NETWORK_VIEWS,
  NetworkQueryError,
  networkBreadth,
  networkCompanyClusters,
  networkCompanyOverlap,
  networkCompanySearch,
  networkCommonHolders,
  networkGraph,
  networkGraphExpand,
  networkInvestorSearch,
  networkInvestorSimilar,
  networkShareholderClusters,
  networkSimilarCompanies,
  type NetworkView,
} from "@/lib/networks";

function listOf(sp: URLSearchParams, ...keys: string[]): string[] {
  return keys
    .flatMap((k) => sp.getAll(k))
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter(Boolean);
}

function numberParam(
  sp: URLSearchParams,
  key: string
): { value?: number; error?: string } {
  const raw = sp.get(key);
  if (raw === null || raw.trim() === "") return {};
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    return { error: `${key} must be a non-negative number` };
  }
  return { value: n };
}

function dirParam(sp: URLSearchParams): { value?: string; error?: string } {
  const raw = sp.get("dir");
  if (raw === null || raw.trim() === "") return {};
  const v = raw.trim().toLowerCase();
  if (v !== "asc" && v !== "desc") return { error: "dir must be asc or desc" };
  return { value: v };
}

function pageParams(sp: URLSearchParams): {
  page: number;
  pageSize: number;
  error?: string;
} {
  const pageRaw = sp.get("page");
  const sizeRaw = sp.get("pageSize");
  const page = pageRaw === null || pageRaw.trim() === "" ? 1 : Number(pageRaw);
  const size = sizeRaw === null || sizeRaw.trim() === "" ? 50 : Number(sizeRaw);
  if (!Number.isInteger(page) || page < 1) return { page: 1, pageSize: 50, error: "page must be an integer >= 1" };
  if (!Number.isInteger(size) || size < 1) return { page: 1, pageSize: 50, error: "pageSize must be an integer >= 1" };
  return { page, pageSize: Math.min(100, size) };
}

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const viewRaw = (sp.get("view") ?? "overlap").trim().toLowerCase();
  if (!(NETWORK_VIEWS as readonly string[]).includes(viewRaw)) {
    return Response.json({ error: `view must be one of: ${NETWORK_VIEWS.join(", ")}` }, { status: 400 });
  }
  const view = viewRaw as NetworkView;
  const date = sp.get("date")?.trim() || undefined;
  const confidence = listOf(sp, "confidence");
  const keyType = listOf(sp, "keyType");
  const sort = sp.get("sort")?.trim() || undefined;
  const dir = dirParam(sp);
  if (dir.error) return Response.json({ error: dir.error }, { status: 400 });
  const page = pageParams(sp);
  if (page.error) return Response.json({ error: page.error }, { status: 400 });

  const minCommon = numberParam(sp, "minCommon");
  if (minCommon.error) return Response.json({ error: minCommon.error }, { status: 400 });
  const minJaccard = numberParam(sp, "minJaccard");
  if (minJaccard.error) return Response.json({ error: minJaccard.error }, { status: 400 });
  const minHolders = numberParam(sp, "minHolders");
  if (minHolders.error) return Response.json({ error: minHolders.error }, { status: 400 });
  const minCompanies = numberParam(sp, "minCompanies");
  if (minCompanies.error) return Response.json({ error: minCompanies.error }, { status: 400 });
  const maxCompanies = numberParam(sp, "maxCompanies");
  if (maxCompanies.error) return Response.json({ error: maxCompanies.error }, { status: 400 });
  const minShared = numberParam(sp, "minShared");
  if (minShared.error) return Response.json({ error: minShared.error }, { status: 400 });
  const nodeDepth = numberParam(sp, "node_depth");
  if (nodeDepth.error) return Response.json({ error: nodeDepth.error }, { status: 400 });
  const remainingNodes = numberParam(sp, "remaining_nodes");
  if (remainingNodes.error) return Response.json({ error: remainingNodes.error }, { status: 400 });
  const remainingEdges = numberParam(sp, "remaining_edges");
  if (remainingEdges.error) return Response.json({ error: remainingEdges.error }, { status: 400 });

  try {
    switch (view) {
      case "company-search":
        return Response.json(
          await networkCompanySearch({ date, q: sp.get("q") ?? undefined, confidence, keyType })
        );
      case "investor-search":
        return Response.json(
          await networkInvestorSearch({ date, q: sp.get("q") ?? undefined, confidence, keyType })
        );
      case "overlap": {
        const company = sp.get("company")?.trim() ?? "";
        const compare = sp.get("compare")?.trim() ?? "";
        if (!company || !compare) {
          return Response.json({ error: "company and compare are required" }, { status: 400 });
        }
        return Response.json(
          await networkCompanyOverlap({ date, company, compare, confidence, keyType })
        );
      }
      case "similar": {
        const company = sp.get("company")?.trim() ?? "";
        if (!company) return Response.json({ error: "company is required" }, { status: 400 });
        return Response.json(
          await networkSimilarCompanies({
            date,
            company,
            minCommon: minCommon.value,
            minJaccard: minJaccard.value,
            minHolders: minHolders.value,
            confidence,
            keyType,
            sort,
            dir: dir.value,
            page: page.page,
            pageSize: page.pageSize,
          })
        );
      }
      case "common": {
        const companies = listOf(sp, "companies");
        if (companies.length < 2 || companies.length > 10) {
          return Response.json(
            { error: "companies must contain between 2 and 10 ISINs" },
            { status: 400 }
          );
        }
        return Response.json(
          await networkCommonHolders({
            date,
            companies,
            confidence,
            keyType,
            sort,
            dir: dir.value,
            page: page.page,
            pageSize: page.pageSize,
          })
        );
      }
      case "company-clusters": {
        const company = sp.get("company")?.trim() ?? "";
        if (!company) return Response.json({ error: "company is required" }, { status: 400 });
        return Response.json(
          await networkCompanyClusters({
            date,
            company,
            minCommon: minCommon.value,
            minJaccard: minJaccard.value,
            confidence,
            keyType,
          })
        );
      }
      case "breadth":
        return Response.json(
          await networkBreadth({
            date,
            minCompanies: minCompanies.value,
            maxCompanies: maxCompanies.value,
            confidence,
            keyType,
            sort,
            dir: dir.value,
            page: page.page,
            pageSize: page.pageSize,
          })
        );
      case "investor-similar": {
        const investor = sp.get("investor")?.trim() ?? "";
        if (!investor) return Response.json({ error: "investor is required" }, { status: 400 });
        return Response.json(
          await networkInvestorSimilar({
            date,
            investor,
            minCommon: minCommon.value,
            minJaccard: minJaccard.value,
            confidence,
            keyType,
            sort,
            dir: dir.value,
            page: page.page,
            pageSize: page.pageSize,
          })
        );
      }
      case "shareholder-clusters": {
        const investor = sp.get("investor")?.trim() ?? "";
        if (!investor) return Response.json({ error: "investor is required" }, { status: 400 });
        return Response.json(
          await networkShareholderClusters({
            date,
            investor,
            minShared: minShared.value,
            minJaccard: minJaccard.value,
            confidence,
            keyType,
          })
        );
      }
      case "graph": {
        const seedType = (sp.get("seed_type") ?? "").trim().toLowerCase();
        const seed = sp.get("seed")?.trim() ?? "";
        if (seedType !== "company" && seedType !== "investor") {
          return Response.json({ error: "seed_type must be company or investor" }, { status: 400 });
        }
        if (!seed) return Response.json({ error: "seed is required" }, { status: 400 });
        return Response.json(
          await networkGraph({
            date,
            seedType,
            seed,
            confidence,
            keyType,
          })
        );
      }
      case "graph-expand": {
        const nodeType = (sp.get("node_type") ?? "").trim().toLowerCase();
        const nodeId = sp.get("node_id")?.trim() ?? "";
        if (nodeType !== "company" && nodeType !== "investor") {
          return Response.json({ error: "node_type must be company or investor" }, { status: 400 });
        }
        if (!nodeId) return Response.json({ error: "node_id is required" }, { status: 400 });
        return Response.json(
          await networkGraphExpand({
            date,
            nodeType,
            nodeId,
            nodeDepth: nodeDepth.value,
            remainingNodes: remainingNodes.value,
            remainingEdges: remainingEdges.value,
            confidence,
            keyType,
          })
        );
      }
      default:
        return Response.json({ error: "unsupported view" }, { status: 400 });
    }
  } catch (err) {
    if (err instanceof NetworkQueryError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
