import { archiveStatus } from "@/lib/archive";

// Status only: lists the archive and joins it with the local manifest.
// ?refresh=1 skips the 60s cache (the page's Refresh button).
export async function GET(request: Request) {
  const fresh = new URL(request.url).searchParams.has("refresh");
  return Response.json(await archiveStatus(fresh), {
    headers: { "cache-control": "no-store" },
  });
}
