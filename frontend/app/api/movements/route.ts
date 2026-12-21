import { MovementQueryError, movementsExplorer } from "@/lib/queries";

function listOf(sp: URLSearchParams, ...keys: string[]): string[] {
  return keys
    .flatMap((k) => sp.getAll(k))
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter(Boolean);
}

function numParam(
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

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const viewRaw = (sp.get("view") ?? "positions").trim().toLowerCase();
  if (viewRaw !== "positions" && viewRaw !== "rotation") {
    return Response.json({ error: "view must be positions or rotation" }, { status: 400 });
  }

  const minPct = numParam(sp, "minPct");
  if (minPct.error) return Response.json({ error: minPct.error }, { status: 400 });
  const minDelta = numParam(sp, "minDelta");
  if (minDelta.error) return Response.json({ error: minDelta.error }, { status: 400 });
  const minDuration = numParam(sp, "minDuration");
  if (minDuration.error) return Response.json({ error: minDuration.error }, { status: 400 });
  const maxDuration = numParam(sp, "maxDuration");
  if (maxDuration.error) return Response.json({ error: maxDuration.error }, { status: 400 });
  const minReentries = numParam(sp, "minReentries");
  if (minReentries.error) return Response.json({ error: minReentries.error }, { status: 400 });
  const minStreak = numParam(sp, "minStreak");
  if (minStreak.error) return Response.json({ error: minStreak.error }, { status: 400 });

  const page = Math.max(1, Number(sp.get("page") ?? "1") || 1);
  const pageSize = Math.min(100, Math.max(1, Number(sp.get("pageSize") ?? "50") || 50));
  const includeUnchangedRaw = sp.get("includeUnchanged");
  const includeUnchanged =
    includeUnchangedRaw === "1" || includeUnchangedRaw === "true";

  try {
    const result = await movementsExplorer({
      view: viewRaw,
      from: sp.get("from")?.trim() || undefined,
      to: sp.get("to")?.trim() || undefined,
      types: listOf(sp, "types", "type"),
      q: sp.get("q")?.trim() || undefined,
      isin: listOf(sp, "isin"),
      sector: listOf(sp, "sector"),
      minPct: minPct.value,
      minDelta: minDelta.value,
      minDuration: minDuration.value,
      maxDuration: maxDuration.value,
      durationBand: listOf(sp, "durationBand"),
      minStreak: minStreak.value,
      minReentries: minReentries.value,
      confidence: listOf(sp, "confidence"),
      keyType: listOf(sp, "keyType"),
      includeUnchanged,
      sort: sp.get("sort") || undefined,
      dir: sp.get("dir") || undefined,
      page,
      pageSize,
    });
    if (result.needsHistory) {
      return Response.json({
        from: null,
        to: null,
        rows: [],
        total: 0,
        needsHistory: true,
      });
    }
    return Response.json(result);
  } catch (err) {
    if (err instanceof MovementQueryError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
