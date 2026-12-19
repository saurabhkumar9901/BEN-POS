import {
  HISTORY_VIEWS,
  HistoryQueryError,
  historyCompanyHolders,
  historyCompareCompanies,
  historyCompareCompany,
  historyCompareInvestor,
  historyDatesView,
  historyInvestorPositions,
  historyPatternSearch,
  historyReplayFrame,
  historyTimelineCompany,
  historyTimelineInvestor,
  type HistoryView,
} from "@/lib/history";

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
  const viewRaw = (sp.get("view") ?? "dates").trim().toLowerCase();
  if (!(HISTORY_VIEWS as readonly string[]).includes(viewRaw)) {
    return Response.json(
      { error: `view must be one of: ${HISTORY_VIEWS.join(", ")}` },
      { status: 400 }
    );
  }
  const view = viewRaw as HistoryView;
  const page = pageParams(sp);
  if (page.error) return Response.json({ error: page.error }, { status: 400 });

  const date = sp.get("date")?.trim() || undefined;
  const from = sp.get("from")?.trim() || undefined;
  const to = sp.get("to")?.trim() || undefined;
  const company = sp.get("company")?.trim() ?? "";
  const investor = sp.get("investor")?.trim() ?? "";
  const q = sp.get("q") ?? undefined;
  const sort = sp.get("sort") ?? undefined;
  const dir = sp.get("dir") ?? undefined;
  const change = sp.get("change") ?? undefined;

  try {
    switch (view) {
      case "dates":
        return Response.json(await historyDatesView());
      case "timeline-company":
        if (!company) return Response.json({ error: "company is required" }, { status: 400 });
        return Response.json(await historyTimelineCompany({ company, date }));
      case "timeline-investor":
        if (!investor) return Response.json({ error: "investor is required" }, { status: 400 });
        return Response.json(await historyTimelineInvestor({ investor, date }));
      case "company-holders":
        if (!company) return Response.json({ error: "company is required" }, { status: 400 });
        return Response.json(
          await historyCompanyHolders({
            date,
            company,
            q,
            sort,
            dir,
            page: page.page,
            pageSize: page.pageSize,
          })
        );
      case "investor-positions":
        if (!investor) return Response.json({ error: "investor is required" }, { status: 400 });
        return Response.json(
          await historyInvestorPositions({
            date,
            investor,
            q,
            sort,
            dir,
            page: page.page,
            pageSize: page.pageSize,
          })
        );
      case "compare-companies":
        return Response.json(
          await historyCompareCompanies({
            from,
            to,
            q,
            sort,
            dir,
            page: page.page,
            pageSize: page.pageSize,
          })
        );
      case "compare-company":
        if (!company) return Response.json({ error: "company is required" }, { status: 400 });
        return Response.json(
          await historyCompareCompany({
            from,
            to,
            company,
            q,
            change,
            sort,
            dir,
            page: page.page,
            pageSize: page.pageSize,
          })
        );
      case "compare-investor":
        if (!investor) return Response.json({ error: "investor is required" }, { status: 400 });
        return Response.json(
          await historyCompareInvestor({
            from,
            to,
            investor,
            q,
            change,
            sort,
            dir,
            page: page.page,
            pageSize: page.pageSize,
          })
        );
      case "pattern-search":
        if (!company) return Response.json({ error: "company is required" }, { status: 400 });
        return Response.json(await historyPatternSearch({ company, date }));
      case "replay-frame": {
        const seed = sp.get("seed")?.trim() ?? "";
        if (!seed) return Response.json({ error: "seed is required" }, { status: 400 });
        return Response.json(
          await historyReplayFrame({
            seedType: sp.get("seedType") ?? sp.get("seed_type") ?? undefined,
            seed,
            date,
            from,
            to,
          })
        );
      }
    }
  } catch (err) {
    if (err instanceof HistoryQueryError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
