import {
  SIGNAL_VIEWS,
  SignalsQueryError,
  signalsClusterMembers,
  signalsList,
  type SignalTab,
  type SignalView,
} from "@/lib/signals";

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
  const viewRaw = (sp.get("view") ?? "companies").trim().toLowerCase();
  if (!(SIGNAL_VIEWS as readonly string[]).includes(viewRaw)) {
    return Response.json(
      { error: `view must be one of: ${SIGNAL_VIEWS.join(", ")}` },
      { status: 400 }
    );
  }
  const view = viewRaw as SignalView;
  const date = sp.get("date")?.trim() || undefined;

  if (view === "cluster-members") {
    const company = sp.get("company")?.trim() ?? "";
    if (!company) {
      return Response.json({ error: "company is required" }, { status: 400 });
    }
    try {
      return Response.json(
        await signalsClusterMembers({
          date,
          company,
          window: sp.get("window") ?? undefined,
        })
      );
    } catch (err) {
      if (err instanceof SignalsQueryError) {
        return Response.json({ error: err.message }, { status: err.status });
      }
      throw err;
    }
  }

  const page = pageParams(sp);
  if (page.error) return Response.json({ error: page.error }, { status: 400 });

  try {
    return Response.json(
      await signalsList({
        tab: view as SignalTab,
        date,
        type: sp.get("type") ?? sp.get("signalType") ?? undefined,
        severity: sp.get("severity") ?? undefined,
        window: sp.get("window") ?? undefined,
        minStreak: sp.get("minStreak") ?? undefined,
        q: sp.get("q") ?? undefined,
        sort: sp.get("sort") ?? undefined,
        dir: sp.get("dir") ?? undefined,
        page: page.page,
        pageSize: page.pageSize,
      })
    );
  } catch (err) {
    if (err instanceof SignalsQueryError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
