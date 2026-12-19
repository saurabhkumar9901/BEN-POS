import {
  OWNERSHIP_TRENDS,
  OWNERSHIP_UNIVERSE_SORTS,
  OWNERSHIP_VIEWS,
  OWNERSHIP_WINDOWS,
  OwnershipQueryError,
  ownershipCompany,
  ownershipCompanySearch,
  ownershipUniverse,
  type OwnershipView,
} from "@/lib/ownership";

function listOf(sp: URLSearchParams, ...keys: string[]): string[] {
  return keys
    .flatMap((k) => sp.getAll(k))
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter(Boolean);
}

function windowParam(
  sp: URLSearchParams,
  key: string,
  fallback: number
): { value: number; error?: string } {
  const raw = sp.get(key);
  if (raw === null || raw.trim() === "") return { value: fallback };
  const n = Number(raw);
  if (
    !Number.isInteger(n) ||
    !(OWNERSHIP_WINDOWS as readonly number[]).includes(n)
  ) {
    return {
      value: fallback,
      error: `${key} must be one of: ${OWNERSHIP_WINDOWS.join(", ")}`,
    };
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
  if (!Number.isInteger(page) || page < 1) {
    return { page: 1, pageSize: 50, error: "page must be an integer >= 1" };
  }
  if (!Number.isInteger(size) || size < 1) {
    return { page: 1, pageSize: 50, error: "pageSize must be an integer >= 1" };
  }
  return { page, pageSize: Math.min(100, size) };
}

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const viewRaw = (sp.get("view") ?? "universe").trim().toLowerCase();
  if (!(OWNERSHIP_VIEWS as readonly string[]).includes(viewRaw)) {
    return Response.json(
      { error: `view must be one of: ${OWNERSHIP_VIEWS.join(", ")}` },
      { status: 400 }
    );
  }
  const view = viewRaw as OwnershipView;
  const date = sp.get("date")?.trim() || undefined;
  const confidence = listOf(sp, "confidence");
  const keyType = listOf(sp, "keyType");
  const window = windowParam(sp, "window", 4);
  if (window.error) return Response.json({ error: window.error }, { status: 400 });
  const churnWindow = windowParam(sp, "churnWindow", 1);
  if (churnWindow.error) {
    return Response.json({ error: churnWindow.error }, { status: 400 });
  }

  const dir = dirParam(sp);
  if (dir.error) return Response.json({ error: dir.error }, { status: 400 });
  const page = pageParams(sp);
  if (page.error) return Response.json({ error: page.error }, { status: 400 });

  const sortRaw = sp.get("sort")?.trim() ?? "";
  if (
    sortRaw &&
    !(OWNERSHIP_UNIVERSE_SORTS as readonly string[]).includes(sortRaw)
  ) {
    return Response.json(
      { error: `sort must be one of: ${OWNERSHIP_UNIVERSE_SORTS.join(", ")}` },
      { status: 400 }
    );
  }
  const trendRaw = (sp.get("trend") ?? "all").trim().toLowerCase();
  if (
    trendRaw !== "all" &&
    !(OWNERSHIP_TRENDS as readonly string[]).includes(trendRaw)
  ) {
    return Response.json(
      { error: "trend must be broadening, consolidation, neutral, or all" },
      { status: 400 }
    );
  }

  try {
    switch (view) {
      case "universe":
        return Response.json(
          await ownershipUniverse({
            date,
            window: window.value,
            churnWindow: churnWindow.value,
            confidence,
            keyType,
            sort: sortRaw || undefined,
            dir: dir.value,
            page: page.page,
            pageSize: page.pageSize,
            q: sp.get("q") ?? undefined,
            trend: trendRaw,
          })
        );
      case "company": {
        const company = sp.get("company")?.trim() ?? "";
        if (!company) {
          return Response.json({ error: "company is required" }, { status: 400 });
        }
        return Response.json(
          await ownershipCompany({
            date,
            company,
            window: window.value,
            churnWindow: churnWindow.value,
            confidence,
            keyType,
          })
        );
      }
      case "company-search":
        return Response.json(
          await ownershipCompanySearch({
            date,
            q: sp.get("q") ?? undefined,
          })
        );
      default:
        return Response.json({ error: "unsupported view" }, { status: 400 });
    }
  } catch (err) {
    if (err instanceof OwnershipQueryError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
