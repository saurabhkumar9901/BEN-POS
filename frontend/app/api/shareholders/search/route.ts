import { searchShareholders } from "@/lib/queries";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const q = params.get("q") ?? "";
  if (q.trim().length < 2) {
    return Response.json({ error: "query too short (min 2 chars)" }, { status: 400 });
  }
  const sort = params.get("sort") ?? "historical";
  const dir = params.get("dir") ?? "desc";
  const rows = await searchShareholders(q, 50, sort, dir);
  return Response.json({ rows });
}
