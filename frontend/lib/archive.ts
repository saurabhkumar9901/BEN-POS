import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { cached } from "./cache";
import { DATA_DIR, PROCESSED_DIR } from "./jobs";

// The S3 archive is written by scripts/upload-to-s3.ps1 on a schedule and read
// here for status only - the desk never downloads from it. Listing goes through
// the AWS CLI that the uploader already needs, so the frontend carries no S3
// SDK. Credentials: S3_READ_KEY_ID / S3_READ_SECRET when set (read-only key),
// otherwise whatever chain the CLI itself resolves. Server-only.

const DEFAULT_BUCKET = "benpos-bucket";
const DEFAULT_PREFIX = "raw-data/";
const LIST_TTL_MS = 60_000;
const CLI_TIMEOUT_MS = 20_000;

export type ArchiveRow = {
  key: string;
  rel: string;
  name: string;
  size: number;
  lastModified: string;
  ingested: boolean;
  notLocal: boolean;
  isin: string;
  benposDate: string;
  depository: string;
  rows: number | null;
  flagged: number | null;
  processedAt: string;
};

export type ArchiveView = {
  ok: boolean;
  error: string;
  bucket: string;
  prefix: string;
  drops: ArchiveRow[];
  ca: ArchiveRow[];
  totals: {
    objects: number;
    ingested: number;
    pending: number;
    notLocal: number;
    bytes: number;
  };
};

function normalizePrefix(raw: string): string {
  const trimmed = raw.trim().replace(/^\/+/, "");
  if (!trimmed) return DEFAULT_PREFIX;
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

function awsEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const id = process.env.S3_READ_KEY_ID;
  const secret = process.env.S3_READ_SECRET;
  if (id && secret) {
    // Dedicated read-only key: never fall back to the uploader's write key.
    env.AWS_ACCESS_KEY_ID = id;
    env.AWS_SECRET_ACCESS_KEY = secret;
    delete env.AWS_PROFILE;
  }
  const region = process.env.S3_REGION;
  if (region) {
    env.AWS_REGION = region;
    env.AWS_DEFAULT_REGION = region;
  }
  return env;
}

type CliResult = { code: number; stdout: string; stderr: string };

function runAws(args: string[]): Promise<CliResult> {
  return new Promise((resolve) => {
    execFile(
      "aws",
      args,
      { timeout: CLI_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, windowsHide: true, env: awsEnv() },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ code: 0, stdout: stdout ?? "", stderr: stderr ?? "" });
          return;
        }
        const e = err as NodeJS.ErrnoException & { killed?: boolean };
        const raw = (err as unknown as { code?: unknown }).code;
        const code = e.killed ? 124 : typeof raw === "number" ? raw : 1;
        resolve({ code, stdout: stdout ?? "", stderr: `${stderr ?? ""}${e.message ?? ""}` });
      }
    );
  });
}

function describe(res: CliResult): string {
  const text = res.stderr.replace(/\s+/g, " ").trim();
  if (!text) return `aws exited with code ${res.code}`;
  if (/ENOENT/.test(text) && /spawn|exec/i.test(text)) {
    return "aws CLI not found on PATH (it is required to list the archive)";
  }
  return text.slice(0, 320);
}

/** Minimal RFC 4180 reader: these tables are ours, but names may be quoted. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function readCsv(file: string): Record<string, string>[] {
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const rows = parseCsv(text);
  const header = rows.shift();
  if (!header) return [];
  return rows
    .filter((r) => r.length === header.length && r.some((c) => c !== ""))
    .map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), r[i].trim()])));
}

type Ingested = {
  isin: string;
  benposDate: string;
  depository: string;
  rows: number;
  flagged: number | null;
  processedAt: string;
};

/** Manifest + validation report, keyed by source_file (the drop's name). */
function ingestedByFile(): Map<string, Ingested> {
  const flagged = new Map<string, number>();
  for (const r of readCsv(path.join(PROCESSED_DIR, "validation_report.csv"))) {
    const name = r.source_file ?? "";
    const n = Number(r.flagged_rows);
    if (name && Number.isFinite(n)) flagged.set(name, n);
  }
  const out = new Map<string, Ingested>();
  for (const r of readCsv(path.join(PROCESSED_DIR, "_manifest.csv"))) {
    const name = r.source_file ?? "";
    if (!name) continue;
    const rows = Number(r.rows);
    const prev = out.get(name);
    out.set(name, {
      isin: prev?.isin || r.isin || "",
      benposDate: prev?.benposDate || r.benpos_date || "",
      depository: prev?.depository || r.depository || "",
      rows: (prev?.rows ?? 0) + (Number.isFinite(rows) ? rows : 0),
      flagged: flagged.get(name) ?? null,
      processedAt: prev?.processedAt || r.processed_at || "",
    });
  }
  return out;
}

/** `_ca_manifest.csv` (written by build-db) keyed by source_file. */
function caIngestedByFile(): Map<string, Ingested> {
  const out = new Map<string, Ingested>();
  for (const r of readCsv(path.join(PROCESSED_DIR, "_ca_manifest.csv"))) {
    const name = r.source_file ?? "";
    if (!name) continue;
    const rows = Number(r.rows);
    const flagged = Number(r.flagged);
    out.set(name, {
      isin: "",
      benposDate: r.max_ex_date ?? "",
      depository: "",
      rows: Number.isFinite(rows) ? rows : 0,
      flagged: Number.isFinite(flagged) ? flagged : null,
      processedAt: r.built_at ?? "",
    });
  }
  return out;
}

/** Relative posix paths of the drops sitting on this desk. */
function localFiles(): Set<string> {
  const out = new Set<string>();
  const walk = (dir: string, rel: string) => {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), next);
      else if (/\.(txt|csv)$/i.test(entry.name)) out.add(next);
    }
  };
  walk(DATA_DIR, "");
  return out;
}

function toObject(raw: unknown): { key: string; size: number; lastModified: string }[] {
  if (!Array.isArray(raw) || typeof raw[0] !== "string") return [];
  const [key, size, lastModified] = raw as [string, unknown, unknown];
  const n = Number(size);
  return [
    {
      key,
      size: Number.isFinite(n) ? n : 0,
      lastModified: typeof lastModified === "string" ? lastModified : "",
    },
  ];
}

async function loadArchive(): Promise<ArchiveView> {
  const bucket = (process.env.S3_BUCKET ?? "").trim() || DEFAULT_BUCKET;
  const prefix = normalizePrefix(process.env.S3_PREFIX ?? DEFAULT_PREFIX);
  const empty: ArchiveView = {
    ok: true,
    error: "",
    bucket,
    prefix,
    drops: [],
    ca: [],
    totals: { objects: 0, ingested: 0, pending: 0, notLocal: 0, bytes: 0 },
  };

  const res = await runAws([
    "s3api",
    "list-objects-v2",
    "--bucket",
    bucket,
    "--prefix",
    prefix,
    "--query",
    "Contents[].[Key,Size,LastModified]",
    "--output",
    "json",
  ]);
  if (res.code !== 0) return { ...empty, ok: false, error: describe(res) };

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.stdout || "null");
  } catch {
    parsed = null;
  }
  const objects = Array.isArray(parsed) ? (parsed as unknown[]).flatMap(toObject) : [];

  const ingested = ingestedByFile();
  const ingestedCa = caIngestedByFile();
  const local = localFiles();
  const drops: ArchiveRow[] = [];
  const ca: ArchiveRow[] = [];
  const seen = new Set<string>();
  let ingestedCount = 0;
  let notLocal = 0;
  let bytes = 0;

  for (const obj of objects) {
    if (!obj.key.startsWith(prefix)) continue;
    const rel = obj.key.slice(prefix.length);
    if (!rel || rel.endsWith("/")) continue;
    seen.add(rel);

    const name = rel.split("/").pop() ?? rel;
    const isCa = rel.toLowerCase().startsWith("ca/");
    const hit = (isCa ? ingestedCa : ingested).get(name);
    const row: ArchiveRow = {
      key: obj.key,
      rel,
      name,
      size: obj.size,
      lastModified: obj.lastModified,
      ingested: Boolean(hit),
      notLocal: !local.has(rel),
      isin: hit?.isin ?? "",
      benposDate: hit?.benposDate ?? "",
      depository: hit?.depository ?? "",
      rows: hit ? hit.rows : null,
      flagged: hit ? hit.flagged : null,
      processedAt: hit?.processedAt ?? "",
    };
    if (hit) ingestedCount += 1;
    if (row.notLocal) notLocal += 1;
    bytes += obj.size;
    (isCa ? ca : drops).push(row);
  }

  const byDate = (a: ArchiveRow, b: ArchiveRow) =>
    b.lastModified.localeCompare(a.lastModified) || a.name.localeCompare(b.name);
  drops.sort(byDate);
  ca.sort(byDate);

  return {
    ok: true,
    error: "",
    bucket,
    prefix,
    drops,
    ca,
    totals: {
      objects: drops.length + ca.length,
      ingested: ingestedCount,
      pending: [...local].filter((rel) => !seen.has(rel)).length,
      notLocal,
      bytes,
    },
  };
}

export function archiveStatus(fresh = false): Promise<ArchiveView> {
  return fresh ? loadArchive() : cached("archive:list", LIST_TTL_MS, loadArchive);
}
