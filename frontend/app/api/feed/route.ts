import {
  FEED_DEFAULT_PAGE_SIZE,
  FEED_MAX_PAGE_SIZE,
  FeedQueryError,
  feedOverview,
} from "@/lib/feed";

function pageParams(sp: URLSearchParams): {
  page: number;
  pageSize: number;
  error?: string;
} {
  const pageRaw = sp.get("page");
  const sizeRaw = sp.get("pageSize");
  const page = pageRaw === null || pageRaw.trim() === "" ? 1 : Number(pageRaw);
  const size =
    sizeRaw === null || sizeRaw.trim() === "" ? FEED_DEFAULT_PAGE_SIZE : Number(sizeRaw);
  if (!Number.isInteger(page) || page < 1) {
    return { page: 1, pageSize: FEED_DEFAULT_PAGE_SIZE, error: "page must be an integer >= 1" };
  }
  if (!Number.isInteger(size) || size < 1 || size > FEED_MAX_PAGE_SIZE) {
    return {
      page: 1,
      pageSize: FEED_DEFAULT_PAGE_SIZE,
      error: `pageSize must be an integer between 1 and ${FEED_MAX_PAGE_SIZE}`,
    };
  }
  return { page, pageSize: size };
}

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const paging = pageParams(sp);
  if (paging.error) {
    return Response.json({ error: paging.error }, { status: 400 });
  }

  try {
    return Response.json(
      await feedOverview({
        from: sp.get("from")?.trim() || undefined,
        to: sp.get("to")?.trim() || undefined,
        kind: sp.get("kind") ?? undefined,
        type: sp.get("type") ?? sp.get("signalType") ?? undefined,
        severity: sp.get("severity") ?? undefined,
        q: sp.get("q") ?? undefined,
        page: paging.page,
        pageSize: paging.pageSize,
      })
    );
  } catch (err) {
    if (err instanceof FeedQueryError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
