import { holdingsExplorer } from "@/lib/queries";

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const get = (k: string) => sp.get(k) ?? undefined;
  const list = (k: string) =>
    sp
      .getAll(k)
      .flatMap((v) => v.split(","))
      .map((v) => v.trim())
      .filter(Boolean);
  const num = (k: string) => {
    const n = Number(get(k) ?? "");
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
  };
  const rawFlags = list("flags");
  const clean = rawFlags.includes("CLEAN_ONLY") || get("clean") === "1";
  const flags = rawFlags.filter((v) => v !== "CLEAN_ONLY");
  const page = Math.max(1, Number(get("page") ?? "1") || 1);
  const pageSize = Math.min(100, Math.max(1, Number(get("pageSize") ?? "50") || 50));
  const result = await holdingsExplorer({
    q: get("q")?.trim() || undefined,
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
    sort: get("sort") || undefined,
    dir: get("dir") || undefined,
    page,
    pageSize,
  });
  return Response.json({ ...result, page, pageSize });
}
