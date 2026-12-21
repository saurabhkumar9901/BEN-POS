import { movementRuns } from "@/lib/queries";

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const investorKey = (sp.get("investor_key") ?? sp.get("investorKey") ?? "").trim();
  const isin = (sp.get("isin") ?? "").trim();
  if (!investorKey || !isin) {
    return Response.json(
      { error: "investor_key and isin are required" },
      { status: 400 }
    );
  }
  if (investorKey.length > 200 || isin.length > 64) {
    return Response.json({ error: "invalid identifier" }, { status: 400 });
  }
  try {
    const result = await movementRuns(investorKey, isin);
    return Response.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/no files found that match|does not exist|no such table|no such view/i.test(msg)) {
      return Response.json({
        investor_key: investorKey,
        isin,
        company_name: null,
        runs: [],
        reentry_count: 0,
      });
    }
    throw err;
  }
}
