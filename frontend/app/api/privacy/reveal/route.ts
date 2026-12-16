import fs from "node:fs";
import path from "node:path";
import { verifyPiiPassword } from "@/lib/auth";
import { positionPii } from "@/lib/queries";
import { PROCESSED_DIR } from "@/lib/jobs";

// Server-side only: the proxy already rejects unauthenticated /api/* calls,
// on top of that every reveal requires the PII password. Values are never
// cached and every accepted/rejected attempt is appended to processed/_pii_reveal.log
// (who/when/which position; never the PII itself).

const KEY_RE = /^ik_[0-9a-f]{16}$/;
const ISIN_RE = /^INE[A-Z0-9]{9}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// In-memory brute-force guard: MAX_FAILS misses per WINDOW_MS per client.
const WINDOW_MS = 5 * 60 * 1000;
const MAX_FAILS = 5;
type Bucket = { fails: number; resetAt: number };

const g = globalThis as typeof globalThis & { __piiBuckets?: Map<string, Bucket> };
const buckets = (g.__piiBuckets ??= new Map<string, Bucket>());

function clientId(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  return (fwd?.split(",")[0] ?? request.headers.get("x-real-ip") ?? "local").trim();
}

function blocked(id: string): boolean {
  const b = buckets.get(id);
  if (!b) return false;
  if (Date.now() > b.resetAt) {
    buckets.delete(id);
    return false;
  }
  return b.fails >= MAX_FAILS;
}

function recordFail(id: string): void {
  const now = Date.now();
  const b = buckets.get(id);
  if (!b || now > b.resetAt) buckets.set(id, { fails: 1, resetAt: now + WINDOW_MS });
  else b.fails += 1;
}

function audit(entry: Record<string, unknown>): void {
  try {
    fs.mkdirSync(PROCESSED_DIR, { recursive: true });
    fs.appendFileSync(
      path.join(PROCESSED_DIR, "_pii_reveal.log"),
      JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n"
    );
  } catch {
    /* audit is best-effort; never block a legitimate reveal on log IO */
  }
}

const noStore = { "cache-control": "no-store" };

export async function POST(request: Request) {
  let body: { key?: string; isin?: string; date?: string; password?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid request" }, { status: 400, headers: noStore });
  }
  const key = body.key ?? "";
  const isin = body.isin ?? "";
  const date = body.date ?? "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!KEY_RE.test(key) || !ISIN_RE.test(isin) || (date && !DATE_RE.test(date))) {
    return Response.json({ error: "invalid position" }, { status: 400, headers: noStore });
  }
  if (!password) {
    return Response.json({ error: "password required" }, { status: 400, headers: noStore });
  }

  const id = clientId(request);
  if (blocked(id)) {
    audit({ event: "throttled", key, isin });
    return Response.json(
      { error: "too many attempts — wait a few minutes" },
      { status: 429, headers: noStore }
    );
  }
  if (!verifyPiiPassword(password)) {
    recordFail(id);
    audit({ event: "denied", key, isin });
    await new Promise((r) => setTimeout(r, 400));
    return Response.json({ error: "wrong password" }, { status: 401, headers: noStore });
  }

  buckets.delete(id);
  const rows = await positionPii(key, isin, date || undefined);
  audit({ event: "revealed", key, isin, date: date || null, rows: rows.length });
  return Response.json({ rows }, { headers: noStore });
}
