import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { esc, query } from "./db";
import { SIGNAL_TYPE_LABELS } from "./signals";

/* -------------------------------------------------------------------------- */
/* Watchlists: server-side workspace store + latest-snapshot monitoring       */
/* -------------------------------------------------------------------------- */

export const WATCHLIST_TABS = ["companies", "shareholders", "groups", "activity"] as const;
export type WatchlistTab = (typeof WATCHLIST_TABS)[number];

/** Quantity changes at or above this absolute percentage are flagged material. */
export const MATERIAL_CHANGE_PCT = 10;

export const WATCHLIST_MOVEMENT_LABELS: Record<string, string> = {
  NEW: "Entry",
  REENTERED: "Re-entry",
  EXIT: "Exit",
  ACCUMULATION: "Increase",
  REDUCTION: "Decrease",
};

const ISIN_RE = /^INE[A-Z0-9]{9}$/;
const INVESTOR_KEY_RE = /^ik_[0-9a-f]{16}$/;

export class WatchlistError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "WatchlistError";
    this.status = status;
  }
}

/* -------------------------------------------------------------------------- */
/* Persistent workspace store                                                 */
/* -------------------------------------------------------------------------- */

export type WatchlistCompanyEntry = {
  isin: string;
  added_at: string;
};

export type WatchlistInvestorEntry = {
  investor_key: string;
  added_at: string;
};

export type WatchlistGroupMember = {
  investor_key: string;
  added_at: string;
};

export type WatchlistGroup = {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  members: WatchlistGroupMember[];
};

export type WatchlistStore = {
  version: 1;
  companies: WatchlistCompanyEntry[];
  investors: WatchlistInvestorEntry[];
  groups: WatchlistGroup[];
};

function emptyStore(): WatchlistStore {
  return { version: 1, companies: [], investors: [], groups: [] };
}

/** `frontend` cwd -> `<repo>/data/watchlists.json`; Docker `/app/web` -> `/app/data`. */
function storePath(): string {
  return path.resolve(process.cwd(), "..", "data", "watchlists.json");
}

function cleanIsin(raw: unknown): string {
  if (typeof raw !== "string") throw new WatchlistError("invalid ISIN");
  const value = raw.trim().toUpperCase();
  if (!ISIN_RE.test(value)) throw new WatchlistError("invalid ISIN");
  return value;
}

function cleanInvestorKey(raw: unknown): string {
  if (typeof raw !== "string") throw new WatchlistError("invalid investor key");
  const value = raw.trim().toLowerCase();
  if (!INVESTOR_KEY_RE.test(value)) throw new WatchlistError("invalid investor key");
  return value;
}

function cleanGroupName(raw: unknown): string {
  if (typeof raw !== "string") throw new WatchlistError("group name is required");
  const value = raw.trim();
  if (!value) throw new WatchlistError("group name is required");
  if (value.length > 80) throw new WatchlistError("group name must be 80 characters or fewer");
  return value;
}

function cleanGroupId(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) throw new WatchlistError("group_id is required");
  return raw.trim();
}

function parseStore(raw: unknown): WatchlistStore {
  const malformed = () => new WatchlistError("watchlist store is malformed", 500);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw malformed();
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) throw malformed();

  const asArray = (value: unknown): unknown[] => {
    if (!Array.isArray(value)) throw malformed();
    return value;
  };
  const asObject = (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw malformed();
    return value as Record<string, unknown>;
  };
  const asTimestamp = (value: unknown): string => {
    if (typeof value !== "string" || !value.trim()) throw malformed();
    return value;
  };

  const companies: WatchlistCompanyEntry[] = [];
  const seenCompanies = new Set<string>();
  for (const item of asArray(obj.companies)) {
    const row = asObject(item);
    const isin = typeof row.isin === "string" ? row.isin.trim().toUpperCase() : "";
    if (!ISIN_RE.test(isin) || seenCompanies.has(isin)) throw malformed();
    seenCompanies.add(isin);
    companies.push({ isin, added_at: asTimestamp(row.added_at) });
  }

  const investors: WatchlistInvestorEntry[] = [];
  const seenInvestors = new Set<string>();
  for (const item of asArray(obj.investors)) {
    const row = asObject(item);
    const investor_key =
      typeof row.investor_key === "string" ? row.investor_key.trim().toLowerCase() : "";
    if (!INVESTOR_KEY_RE.test(investor_key) || seenInvestors.has(investor_key)) throw malformed();
    seenInvestors.add(investor_key);
    investors.push({ investor_key, added_at: asTimestamp(row.added_at) });
  }

  const groups: WatchlistGroup[] = [];
  const seenGroups = new Set<string>();
  for (const item of asArray(obj.groups)) {
    const row = asObject(item);
    const id = typeof row.id === "string" ? row.id.trim() : "";
    if (!id || seenGroups.has(id)) throw malformed();
    seenGroups.add(id);
    const name = typeof row.name === "string" ? row.name.trim() : "";
    if (!name || name.length > 80) throw malformed();
    const members: WatchlistGroupMember[] = [];
    const seenMembers = new Set<string>();
    for (const memberItem of asArray(row.members)) {
      const member = asObject(memberItem);
      const investor_key =
        typeof member.investor_key === "string" ? member.investor_key.trim().toLowerCase() : "";
      if (!INVESTOR_KEY_RE.test(investor_key) || seenMembers.has(investor_key)) throw malformed();
      seenMembers.add(investor_key);
      members.push({ investor_key, added_at: asTimestamp(member.added_at) });
    }
    groups.push({
      id,
      name,
      created_at: asTimestamp(row.created_at),
      updated_at: asTimestamp(row.updated_at),
      members,
    });
  }

  return { version: 1, companies, investors, groups };
}

export async function readWatchlistStore(): Promise<WatchlistStore> {
  const file = storePath();
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return emptyStore();
    throw err;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new WatchlistError("watchlist store is malformed", 500);
  }
  return parseStore(raw);
}

async function writeWatchlistStore(store: WatchlistStore): Promise<void> {
  const file = storePath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(store, null, 2)}\n`, "utf8");
  try {
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
}

type GlobalWithQueue = typeof globalThis & {
  __benposWatchlistsQueue?: Promise<unknown>;
};
const globalQueue = globalThis as GlobalWithQueue;

/** Serialize read-modify-write cycles so concurrent tabs don't clobber entries. */
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const prev = globalQueue.__benposWatchlistsQueue ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  globalQueue.__benposWatchlistsQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function findGroup(store: WatchlistStore, id: string): WatchlistGroup {
  const group = store.groups.find((g) => g.id === id);
  if (!group) throw new WatchlistError("group not found", 404);
  return group;
}

function nowIso(): string {
  return new Date().toISOString();
}

export async function addCompany(rawIsin: unknown): Promise<WatchlistStore> {
  const isin = cleanIsin(rawIsin);
  return enqueue(async () => {
    const store = await readWatchlistStore();
    if (store.companies.some((c) => c.isin === isin)) {
      throw new WatchlistError("company is already in the watchlist", 409);
    }
    store.companies.push({ isin, added_at: nowIso() });
    await writeWatchlistStore(store);
    return store;
  });
}

export async function removeCompany(rawIsin: unknown): Promise<WatchlistStore> {
  const isin = cleanIsin(rawIsin);
  return enqueue(async () => {
    const store = await readWatchlistStore();
    const idx = store.companies.findIndex((c) => c.isin === isin);
    if (idx < 0) throw new WatchlistError("company is not in the watchlist", 404);
    store.companies.splice(idx, 1);
    await writeWatchlistStore(store);
    return store;
  });
}

export async function addInvestor(rawKey: unknown): Promise<WatchlistStore> {
  const investor_key = cleanInvestorKey(rawKey);
  return enqueue(async () => {
    const store = await readWatchlistStore();
    if (store.investors.some((i) => i.investor_key === investor_key)) {
      throw new WatchlistError("investor is already in the watchlist", 409);
    }
    store.investors.push({ investor_key, added_at: nowIso() });
    await writeWatchlistStore(store);
    return store;
  });
}

export async function removeInvestor(rawKey: unknown): Promise<WatchlistStore> {
  const investor_key = cleanInvestorKey(rawKey);
  return enqueue(async () => {
    const store = await readWatchlistStore();
    const idx = store.investors.findIndex((i) => i.investor_key === investor_key);
    if (idx < 0) throw new WatchlistError("investor is not in the watchlist", 404);
    store.investors.splice(idx, 1);
    await writeWatchlistStore(store);
    return store;
  });
}

export async function createGroup(rawName: unknown): Promise<WatchlistStore> {
  const name = cleanGroupName(rawName);
  return enqueue(async () => {
    const store = await readWatchlistStore();
    const lower = name.toLowerCase();
    if (store.groups.some((g) => g.name.toLowerCase() === lower)) {
      throw new WatchlistError("group name already exists", 409);
    }
    const ts = nowIso();
    store.groups.push({
      id: `wg_${randomUUID()}`,
      name,
      created_at: ts,
      updated_at: ts,
      members: [],
    });
    await writeWatchlistStore(store);
    return store;
  });
}

export async function renameGroup(rawGroupId: unknown, rawName: unknown): Promise<WatchlistStore> {
  const groupId = cleanGroupId(rawGroupId);
  const name = cleanGroupName(rawName);
  return enqueue(async () => {
    const store = await readWatchlistStore();
    const group = findGroup(store, groupId);
    const lower = name.toLowerCase();
    if (store.groups.some((g) => g.id !== group.id && g.name.toLowerCase() === lower)) {
      throw new WatchlistError("group name already exists", 409);
    }
    group.name = name;
    group.updated_at = nowIso();
    await writeWatchlistStore(store);
    return store;
  });
}

export async function deleteGroup(rawGroupId: unknown): Promise<WatchlistStore> {
  const groupId = cleanGroupId(rawGroupId);
  return enqueue(async () => {
    const store = await readWatchlistStore();
    const idx = store.groups.findIndex((g) => g.id === groupId);
    if (idx < 0) throw new WatchlistError("group not found", 404);
    store.groups.splice(idx, 1);
    await writeWatchlistStore(store);
    return store;
  });
}

export async function addGroupMember(
  rawGroupId: unknown,
  rawKey: unknown
): Promise<WatchlistStore> {
  const groupId = cleanGroupId(rawGroupId);
  const investor_key = cleanInvestorKey(rawKey);
  return enqueue(async () => {
    const store = await readWatchlistStore();
    const group = findGroup(store, groupId);
    if (group.members.some((m) => m.investor_key === investor_key)) {
      throw new WatchlistError("investor is already in the group", 409);
    }
    group.members.push({ investor_key, added_at: nowIso() });
    group.updated_at = nowIso();
    await writeWatchlistStore(store);
    return store;
  });
}

export async function removeGroupMember(
  rawGroupId: unknown,
  rawKey: unknown
): Promise<WatchlistStore> {
  const groupId = cleanGroupId(rawGroupId);
  const investor_key = cleanInvestorKey(rawKey);
  return enqueue(async () => {
    const store = await readWatchlistStore();
    const group = findGroup(store, groupId);
    const idx = group.members.findIndex((m) => m.investor_key === investor_key);
    if (idx < 0) throw new WatchlistError("investor is not in the group", 404);
    group.members.splice(idx, 1);
    group.updated_at = nowIso();
    await writeWatchlistStore(store);
    return store;
  });
}

/** Profile-page membership helpers (best-effort; profile pages still render if store is unreadable). */
export async function isCompanyWatched(isin: string): Promise<boolean> {
  const clean = isin.trim().toUpperCase();
  try {
    const store = await readWatchlistStore();
    return store.companies.some((c) => c.isin === clean);
  } catch {
    return false;
  }
}

export async function isInvestorWatched(investorKey: string): Promise<boolean> {
  const clean = investorKey.trim().toLowerCase();
  try {
    const store = await readWatchlistStore();
    return store.investors.some((i) => i.investor_key === clean);
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* Monitoring result types                                                    */
/* -------------------------------------------------------------------------- */

export type WatchlistScopeTag = {
  kind: "company" | "shareholder" | "group";
  id: string;
  label: string;
};

export type WatchlistSignalAlert = {
  id: string;
  kind: "company_signal" | "investor_signal";
  entity_type: "company" | "investor";
  benpos_date: string;
  isin: string | null;
  company_name: string | null;
  investor_key: string | null;
  holder: string | null;
  signal_type: string;
  signal_label: string;
  severity: string;
  score: number;
  window_weeks: number | null;
  explanation: string;
  scope_tags: WatchlistScopeTag[];
};

export type WatchlistMovementAlert = {
  id: string;
  kind: "movement" | "absence";
  status: string;
  label: string;
  material: boolean;
  from_date: string | null;
  to_date: string;
  isin: string | null;
  company_name: string | null;
  investor_key: string | null;
  holder: string | null;
  prev_qty_adj: number | null;
  cur_qty_adj: number | null;
  delta_qty_adj: number | null;
  delta_pct: number | null;
  scope_tags: WatchlistScopeTag[];
  note: string | null;
};

export type WatchlistCompanyRow = {
  isin: string;
  company_name: string | null;
  added_at: string;
  observed: boolean;
  observed_status: "observed" | "not_observed";
  exit_flagged: boolean;
  last_observed_date: string | null;
  previous_observed_date: string | null;
  as_of_date: string | null;
  metrics_stale: boolean;
  comparison_date: string | null;
  active_holders: number | null;
  total_qty: number | null;
  hhi: number | null;
  top10_pct: number | null;
  holder_delta: number | null;
  qty_delta: number | null;
  entries: number | null;
  exits: number | null;
  signal_count: number;
};

export type WatchlistShareholderRow = {
  investor_key: string;
  holder: string | null;
  identity_confidence: string | null;
  key_type: string | null;
  added_at: string;
  observed: boolean;
  observed_status: "observed" | "not_observed";
  exit_flagged: boolean;
  last_observed_date: string | null;
  previous_observed_date: string | null;
  as_of_date: string | null;
  metrics_stale: boolean;
  active_companies: number | null;
  total_qty: number | null;
  entries: number | null;
  exits: number | null;
  activity_count: number | null;
  signal_count: number;
};

export type WatchlistGroupMemberRow = {
  investor_key: string;
  holder: string | null;
  observed: boolean;
  observed_status: "observed" | "not_observed";
  exit_flagged: boolean;
  last_observed_date: string | null;
  as_of_date: string | null;
  metrics_stale: boolean;
  active_companies: number | null;
  entries: number | null;
  exits: number | null;
  activity_count: number | null;
  signal_count: number;
  added_at: string;
};

export type WatchlistGroupOverlapRow = {
  isin: string;
  company_name: string | null;
  member_count: number;
  members: { investor_key: string; holder: string | null }[];
};

export type WatchlistGroupSummary = {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  member_count: number;
  observed_members: number;
  active_positions: number;
  active_companies: number;
  entries: number | null;
  exits: number | null;
  activity_count: number | null;
  signal_count: number;
  exit_flagged_members: number;
  members: WatchlistGroupMemberRow[];
  overlaps: WatchlistGroupOverlapRow[];
};

export type WatchlistActivity = {
  date: string | null;
  previous_date: string | null;
  snapshot_count: number;
  limited_history: boolean;
  material_change_pct: number;
  movements: WatchlistMovementAlert[];
  signals: WatchlistSignalAlert[];
};

export type WatchlistsOverview = {
  date: string | null;
  previous_date: string | null;
  snapshot_count: number;
  limited_history: boolean;
  material_change_pct: number;
  store: WatchlistStore;
  companies: WatchlistCompanyRow[];
  shareholders: WatchlistShareholderRow[];
  groups: WatchlistGroupSummary[];
  activity: WatchlistActivity;
};

/* -------------------------------------------------------------------------- */
/* Query helpers                                                              */
/* -------------------------------------------------------------------------- */

function asNumber(value: unknown): number {
  if (value === null || value === undefined || value === "") return 0;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function asNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function asNullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value);
  return s === "" ? null : s;
}

function sqlList(values: Iterable<string>): string {
  return Array.from(new Set(values))
    .map((v) => `'${esc(v)}'`)
    .join(", ");
}

function isMaterialMovement(status: string, deltaPct: number | null): boolean {
  if (status !== "ACCUMULATION" && status !== "REDUCTION") return false;
  return deltaPct !== null && Math.abs(deltaPct) >= MATERIAL_CHANGE_PCT;
}

async function watchlistDates(): Promise<string[]> {
  const rows = await query<{ benpos_date: string }>(
    "SELECT DISTINCT benpos_date FROM holdings_snapshot ORDER BY benpos_date DESC",
    600_000
  );
  return rows.map((r) => String(r.benpos_date));
}

type CompanyObservation = {
  isin: string;
  last_observed_date: string | null;
  previous_observed_date: string | null;
  company_name: string | null;
};

async function fetchCompanyObservations(isins: string[]): Promise<CompanyObservation[]> {
  const rows = await query<Record<string, unknown>>(
    `WITH base AS (
       SELECT isin, benpos_date, company_name
       FROM holdings_snapshot
       WHERE isin IN (${sqlList(isins)})
     ),
     dates AS (SELECT DISTINCT isin, benpos_date FROM base),
     ranked AS (
       SELECT isin, benpos_date,
              ROW_NUMBER() OVER (PARTITION BY isin ORDER BY benpos_date DESC) AS rn
       FROM dates
     ),
     obs AS (
       SELECT isin,
              MAX(CASE WHEN rn = 1 THEN benpos_date END) AS last_observed_date,
              MAX(CASE WHEN rn = 2 THEN benpos_date END) AS previous_observed_date
       FROM ranked
       WHERE rn <= 2
       GROUP BY isin
     ),
     names AS (
       SELECT isin, ARG_MAX(company_name, benpos_date) AS company_name
       FROM base
       GROUP BY isin
     )
     SELECT o.isin, o.last_observed_date, o.previous_observed_date, n.company_name
     FROM obs o
     LEFT JOIN names n USING (isin)`,
    600_000
  );
  return rows.map((r) => ({
    isin: String(r.isin),
    last_observed_date: asNullableString(r.last_observed_date),
    previous_observed_date: asNullableString(r.previous_observed_date),
    company_name: asNullableString(r.company_name),
  }));
}

type OwnershipDbRow = {
  benpos_date: string;
  isin: string;
  company_name: string | null;
  active_holder_count: number | null;
  total_qty_adj: number | null;
  top10_pct: number | null;
  hhi: number | null;
  prior_entries: number | null;
  prior_exits: number | null;
};

async function fetchCompanyOwnership(
  isins: string[],
  latest: string
): Promise<OwnershipDbRow[]> {
  const rows = await query<Record<string, unknown>>(
    `WITH ranked AS (
       SELECT benpos_date, isin, company_name, active_holder_count, total_qty_adj,
              top10_pct, hhi, prior_entries, prior_exits,
              ROW_NUMBER() OVER (PARTITION BY isin ORDER BY benpos_date DESC) AS rn
       FROM company_ownership
       WHERE isin IN (${sqlList(isins)})
         AND benpos_date <= DATE '${esc(latest)}'
     )
     SELECT benpos_date, isin, company_name, active_holder_count, total_qty_adj,
            top10_pct, hhi, prior_entries, prior_exits, rn
     FROM ranked
     WHERE rn <= 2
     ORDER BY isin, rn`,
    600_000
  );
  return rows.map((r) => ({
    benpos_date: String(r.benpos_date),
    isin: String(r.isin),
    company_name: asNullableString(r.company_name),
    active_holder_count: asNullableNumber(r.active_holder_count),
    total_qty_adj: asNullableNumber(r.total_qty_adj),
    top10_pct: asNullableNumber(r.top10_pct),
    hhi: asNullableNumber(r.hhi),
    prior_entries: asNullableNumber(r.prior_entries),
    prior_exits: asNullableNumber(r.prior_exits),
  }));
}

type InvestorObservation = {
  investor_key: string;
  last_observed_date: string | null;
  previous_observed_date: string | null;
  holder: string | null;
  identity_confidence: string | null;
  key_type: string | null;
};

async function fetchInvestorObservations(keys: string[]): Promise<InvestorObservation[]> {
  const rows = await query<Record<string, unknown>>(
    `WITH base AS (
       SELECT investor_key, benpos_date, holder, identity_confidence, key_type
       FROM holdings_snapshot
       WHERE investor_key IN (${sqlList(keys)})
     ),
     dates AS (SELECT DISTINCT investor_key, benpos_date FROM base),
     ranked AS (
       SELECT investor_key, benpos_date,
              ROW_NUMBER() OVER (PARTITION BY investor_key ORDER BY benpos_date DESC) AS rn
       FROM dates
     ),
     obs AS (
       SELECT investor_key,
              MAX(CASE WHEN rn = 1 THEN benpos_date END) AS last_observed_date,
              MAX(CASE WHEN rn = 2 THEN benpos_date END) AS previous_observed_date
       FROM ranked
       WHERE rn <= 2
       GROUP BY investor_key
     ),
     ident AS (
       SELECT investor_key,
              ARG_MAX(holder, benpos_date) AS holder,
              ARG_MAX(identity_confidence, benpos_date) AS identity_confidence,
              ARG_MAX(key_type, benpos_date) AS key_type
       FROM base
       GROUP BY investor_key
     )
     SELECT o.investor_key, o.last_observed_date, o.previous_observed_date,
            i.holder, i.identity_confidence, i.key_type
     FROM obs o
     LEFT JOIN ident i USING (investor_key)`,
    600_000
  );
  return rows.map((r) => ({
    investor_key: String(r.investor_key),
    last_observed_date: asNullableString(r.last_observed_date),
    previous_observed_date: asNullableString(r.previous_observed_date),
    holder: asNullableString(r.holder),
    identity_confidence: asNullableString(r.identity_confidence),
    key_type: asNullableString(r.key_type),
  }));
}

type InvestorMetric = {
  investor_key: string;
  as_of_date: string;
  active_companies: number;
  total_qty: number;
};

async function fetchInvestorMetrics(keys: string[]): Promise<InvestorMetric[]> {
  const rows = await query<Record<string, unknown>>(
    `WITH base AS (
       SELECT investor_key, benpos_date, isin, is_active, qty_adj
       FROM holdings_snapshot
       WHERE investor_key IN (${sqlList(keys)})
     ),
     last AS (
       SELECT investor_key, MAX(benpos_date) AS as_of_date
       FROM base
       GROUP BY investor_key
     )
     SELECT l.investor_key, l.as_of_date,
            COUNT(DISTINCT CASE WHEN b.is_active AND b.qty_adj > 0 THEN b.isin END) AS active_companies,
            SUM(CASE WHEN b.is_active AND b.qty_adj > 0 THEN b.qty_adj ELSE 0 END) AS total_qty
     FROM last l
     JOIN base b
       ON b.investor_key = l.investor_key
      AND b.benpos_date = l.as_of_date
     GROUP BY l.investor_key, l.as_of_date`,
    600_000
  );
  return rows.map((r) => ({
    investor_key: String(r.investor_key),
    as_of_date: String(r.as_of_date),
    active_companies: asNumber(r.active_companies),
    total_qty: asNumber(r.total_qty),
  }));
}

type RawMovement = {
  from_date: string;
  to_date: string;
  investor_key: string;
  isin: string;
  company_name: string | null;
  holder: string | null;
  prev_qty_adj: number | null;
  cur_qty_adj: number | null;
  delta_qty_adj: number | null;
  delta_pct: number | null;
  status: string;
};

async function fetchMovementsToDate(
  latest: string,
  isins: string[],
  investorKeys: string[]
): Promise<RawMovement[]> {
  const clauses: string[] = [];
  if (isins.length) clauses.push(`isin IN (${sqlList(isins)})`);
  if (investorKeys.length) clauses.push(`investor_key IN (${sqlList(investorKeys)})`);
  if (!clauses.length) return [];
  const rows = await query<Record<string, unknown>>(
    `SELECT from_date, to_date, investor_key, isin, company_name, holder,
            prev_qty_adj, cur_qty_adj, delta_qty_adj, delta_pct, status
     FROM holdings_movements
     WHERE to_date = DATE '${esc(latest)}'
       AND (${clauses.join(" OR ")})
       AND status <> 'UNCHANGED'`,
    600_000
  );
  return rows.map((r) => ({
    from_date: String(r.from_date),
    to_date: String(r.to_date),
    investor_key: String(r.investor_key),
    isin: String(r.isin),
    company_name: asNullableString(r.company_name),
    holder: asNullableString(r.holder),
    prev_qty_adj: asNullableNumber(r.prev_qty_adj),
    cur_qty_adj: asNullableNumber(r.cur_qty_adj),
    delta_qty_adj: asNullableNumber(r.delta_qty_adj),
    delta_pct: asNullableNumber(r.delta_pct),
    status: String(r.status),
  }));
}

type RawCompanySignal = {
  benpos_date: string;
  isin: string;
  company_name: string | null;
  signal_type: string;
  severity: string;
  score: number;
  window_weeks: number | null;
  explanation: string;
};

async function fetchCompanySignals(
  latest: string,
  isins: string[]
): Promise<RawCompanySignal[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT benpos_date, isin, company_name, signal_type, severity, score,
            window_weeks, explanation
     FROM company_signals
     WHERE benpos_date = DATE '${esc(latest)}'
       AND isin IN (${sqlList(isins)})
       AND (
         (signal_type = 'company_anomaly' AND window_weeks = 12)
         OR (signal_type = 'unusual_entry_cluster' AND window_weeks = 12)
         OR (signal_type = 'unusual_exit_cluster' AND window_weeks = 12)
         OR (signal_type = 'emerging_ownership_cluster' AND window_weeks = 4)
       )`,
    600_000
  );
  return rows.map((r) => ({
    benpos_date: String(r.benpos_date),
    isin: String(r.isin),
    company_name: asNullableString(r.company_name),
    signal_type: String(r.signal_type),
    severity: String(r.severity),
    score: asNumber(r.score),
    window_weeks: asNullableNumber(r.window_weeks),
    explanation: String(r.explanation ?? ""),
  }));
}

type RawInvestorSignal = {
  benpos_date: string;
  investor_key: string;
  holder: string | null;
  signal_type: string;
  severity: string;
  score: number;
  window_weeks: number | null;
  isin: string | null;
  company_name: string | null;
  explanation: string;
};

async function fetchInvestorSignals(
  latest: string,
  keys: string[]
): Promise<RawInvestorSignal[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT benpos_date, investor_key, holder, signal_type, severity, score,
            window_weeks, isin, company_name, explanation
     FROM investor_signals
     WHERE benpos_date = DATE '${esc(latest)}'
       AND investor_key IN (${sqlList(keys)})
       AND (
         (signal_type IN ('persistent_accumulator', 'persistent_reducer') AND window_weeks IS NULL AND streak_length >= 4)
         OR (signal_type = 'investor_activity_spike' AND window_weeks = 12)
       )`,
    600_000
  );
  return rows.map((r) => ({
    benpos_date: String(r.benpos_date),
    investor_key: String(r.investor_key),
    holder: asNullableString(r.holder),
    signal_type: String(r.signal_type),
    severity: String(r.severity),
    score: asNumber(r.score),
    window_weeks: asNullableNumber(r.window_weeks),
    isin: asNullableString(r.isin),
    company_name: asNullableString(r.company_name),
    explanation: String(r.explanation ?? ""),
  }));
}

type GroupActiveHolding = {
  isin: string;
  investor_key: string;
  company_name: string | null;
};

async function fetchGroupActiveHoldings(
  latest: string,
  keys: string[]
): Promise<GroupActiveHolding[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT isin, investor_key, MAX(company_name) AS company_name
     FROM holdings_snapshot
     WHERE benpos_date = DATE '${esc(latest)}'
       AND is_active = TRUE
       AND qty_adj > 0
       AND investor_key IN (${sqlList(keys)})
     GROUP BY isin, investor_key`,
    600_000
  );
  return rows.map((r) => ({
    isin: String(r.isin),
    investor_key: String(r.investor_key),
    company_name: asNullableString(r.company_name),
  }));
}

/* -------------------------------------------------------------------------- */
/* Overview                                                                   */
/* -------------------------------------------------------------------------- */

function scopeTagsFor(params: {
  isin?: string | null;
  investorKey?: string | null;
  watchedCompanySet: Set<string>;
  watchedInvestorSet: Set<string>;
  companyNames: Map<string, string | null>;
  investorNames: Map<string, string | null>;
  groupMemberships: Map<string, { id: string; name: string }[]>;
}): WatchlistScopeTag[] {
  const tags: WatchlistScopeTag[] = [];
  const isin = params.isin?.toUpperCase();
  if (isin && params.watchedCompanySet.has(isin)) {
    tags.push({
      kind: "company",
      id: isin,
      label: params.companyNames.get(isin) ?? isin,
    });
  }
  const key = params.investorKey?.toLowerCase();
  if (key) {
    if (params.watchedInvestorSet.has(key)) {
      tags.push({
        kind: "shareholder",
        id: key,
        label: params.investorNames.get(key) ?? key,
      });
    }
    for (const group of params.groupMemberships.get(key) ?? []) {
      tags.push({ kind: "group", id: group.id, label: group.name });
    }
  }
  return tags;
}

function signalSeverityRank(severity: string): number {
  if (severity === "high") return 3;
  if (severity === "medium") return 2;
  return 1;
}

export async function watchlistOverview(): Promise<WatchlistsOverview> {
  const [store, dates] = await Promise.all([readWatchlistStore(), watchlistDates()]);
  const date = dates[0] ?? null;
  const previousDate = dates[1] ?? null;
  const snapshotCount = dates.length;
  const limitedHistory = snapshotCount < 2;

  if (!date) {
    return {
      date: null,
      previous_date: null,
      snapshot_count: 0,
      limited_history: true,
      material_change_pct: MATERIAL_CHANGE_PCT,
      store,
      companies: [],
      shareholders: [],
      groups: [],
      activity: {
        date: null,
        previous_date: null,
        snapshot_count: 0,
        limited_history: true,
        material_change_pct: MATERIAL_CHANGE_PCT,
        movements: [],
        signals: [],
      },
    };
  }

  const companyIsins = store.companies.map((c) => c.isin);
  const watchedInvestorKeys = store.investors.map((i) => i.investor_key);
  const groupMemberKeys = new Set<string>();
  for (const group of store.groups) {
    for (const member of group.members) groupMemberKeys.add(member.investor_key);
  }
  const allInvestorKeys = Array.from(new Set([...watchedInvestorKeys, ...groupMemberKeys]));

  const [
    companyObsRows,
    ownershipRows,
    investorObsRows,
    investorMetricRows,
    movementRows,
    companySignalRows,
    investorSignalRows,
    groupActiveRows,
  ] = await Promise.all([
    companyIsins.length ? fetchCompanyObservations(companyIsins) : Promise.resolve([]),
    companyIsins.length ? fetchCompanyOwnership(companyIsins, date) : Promise.resolve([]),
    allInvestorKeys.length ? fetchInvestorObservations(allInvestorKeys) : Promise.resolve([]),
    allInvestorKeys.length ? fetchInvestorMetrics(allInvestorKeys) : Promise.resolve([]),
    companyIsins.length || allInvestorKeys.length
      ? fetchMovementsToDate(date, companyIsins, allInvestorKeys)
      : Promise.resolve([]),
    companyIsins.length ? fetchCompanySignals(date, companyIsins) : Promise.resolve([]),
    allInvestorKeys.length ? fetchInvestorSignals(date, allInvestorKeys) : Promise.resolve([]),
    groupMemberKeys.size
      ? fetchGroupActiveHoldings(date, Array.from(groupMemberKeys))
      : Promise.resolve([]),
  ]);

  const companyObsMap = new Map(companyObsRows.map((r) => [r.isin, r]));
  const ownershipMap = new Map<string, OwnershipDbRow[]>();
  for (const row of ownershipRows) {
    const arr = ownershipMap.get(row.isin) ?? [];
    arr.push(row);
    ownershipMap.set(row.isin, arr);
  }
  const investorObsMap = new Map(investorObsRows.map((r) => [r.investor_key, r]));
  const investorMetricMap = new Map(investorMetricRows.map((r) => [r.investor_key, r]));

  const companyMovements = new Map<string, RawMovement[]>();
  const investorMovements = new Map<string, RawMovement[]>();
  for (const row of movementRows) {
    const companyList = companyMovements.get(row.isin) ?? [];
    companyList.push(row);
    companyMovements.set(row.isin, companyList);
    const investorList = investorMovements.get(row.investor_key) ?? [];
    investorList.push(row);
    investorMovements.set(row.investor_key, investorList);
  }

  const companySignalsByIsin = new Map<string, RawCompanySignal[]>();
  for (const row of companySignalRows) {
    const arr = companySignalsByIsin.get(row.isin) ?? [];
    arr.push(row);
    companySignalsByIsin.set(row.isin, arr);
  }
  const investorSignalsByKey = new Map<string, RawInvestorSignal[]>();
  for (const row of investorSignalRows) {
    const arr = investorSignalsByKey.get(row.investor_key) ?? [];
    arr.push(row);
    investorSignalsByKey.set(row.investor_key, arr);
  }

  const watchedCompanySet = new Set(companyIsins);
  const watchedInvestorSet = new Set(watchedInvestorKeys);
  const companyNames = new Map<string, string | null>();
  const investorNames = new Map<string, string | null>();

  const companies: WatchlistCompanyRow[] = store.companies.map((entry) => {
    const isin = entry.isin;
    const obs = companyObsMap.get(isin);
    const lastObserved = obs?.last_observed_date ?? null;
    const prevObserved = obs?.previous_observed_date ?? null;
    const observed = lastObserved !== null && lastObserved === date;
    const owns = ownershipMap.get(isin) ?? [];
    const curOwn = owns[0] ?? null;
    const prevOwn = owns[1] ?? null;
    const name = obs?.company_name ?? curOwn?.company_name ?? null;
    companyNames.set(isin, name);

    const asOfDate = observed ? date : lastObserved;
    const curMatches = Boolean(curOwn && asOfDate && curOwn.benpos_date === asOfDate);
    const activeHolders = curMatches ? curOwn!.active_holder_count : null;
    const totalQty = curMatches ? curOwn!.total_qty_adj : null;
    const hhi = curMatches ? curOwn!.hhi : null;
    const top10 = curMatches ? curOwn!.top10_pct : null;

    let holderDelta: number | null = null;
    let qtyDelta: number | null = null;
    let comparisonDate: string | null = null;
    if (
      observed &&
      curOwn &&
      curOwn.benpos_date === date &&
      prevObserved &&
      prevOwn &&
      prevOwn.benpos_date === prevObserved
    ) {
      holderDelta =
        curOwn.active_holder_count !== null && prevOwn.active_holder_count !== null
          ? curOwn.active_holder_count - prevOwn.active_holder_count
          : null;
      qtyDelta =
        curOwn.total_qty_adj !== null && prevOwn.total_qty_adj !== null
          ? curOwn.total_qty_adj - prevOwn.total_qty_adj
          : null;
      comparisonDate = prevOwn.benpos_date;
    }

    const moves = companyMovements.get(isin) ?? [];
    const entriesCount = moves.filter(
      (m) => m.status === "NEW" || m.status === "REENTERED"
    ).length;
    const exitsCount = moves.filter((m) => m.status === "EXIT").length;
    const hasComparison = observed && prevObserved !== null;

    return {
      isin,
      company_name: name,
      added_at: entry.added_at,
      observed,
      observed_status: observed ? "observed" : "not_observed",
      exit_flagged:
        !observed &&
        lastObserved !== null &&
        previousDate !== null &&
        lastObserved === previousDate,
      last_observed_date: lastObserved,
      previous_observed_date: prevObserved,
      as_of_date: asOfDate,
      metrics_stale: !observed || asOfDate !== date,
      comparison_date: comparisonDate,
      active_holders: activeHolders,
      total_qty: totalQty,
      hhi,
      top10_pct: top10,
      holder_delta: holderDelta,
      qty_delta: qtyDelta,
      entries: hasComparison ? entriesCount : null,
      exits: hasComparison ? exitsCount : null,
      signal_count: (companySignalsByIsin.get(isin) ?? []).length,
    };
  });

  const allShareholderRows: WatchlistShareholderRow[] = allInvestorKeys.map((key) => {
    const obs = investorObsMap.get(key);
    const lastObserved = obs?.last_observed_date ?? null;
    const prevObserved = obs?.previous_observed_date ?? null;
    const observed = lastObserved !== null && lastObserved === date;
    const metric = investorMetricMap.get(key);
    const asOfDate = metric?.as_of_date ?? (observed ? date : lastObserved);
    const metricMatches = Boolean(metric && asOfDate && metric.as_of_date === asOfDate);
    const moves = investorMovements.get(key) ?? [];
    const entriesCount = moves.filter(
      (m) => m.status === "NEW" || m.status === "REENTERED"
    ).length;
    const exitsCount = moves.filter((m) => m.status === "EXIT").length;
    const observedPrevGlobal =
      !observed &&
      lastObserved !== null &&
      previousDate !== null &&
      lastObserved === previousDate;
    const hasComparison = snapshotCount >= 2 && (observed || observedPrevGlobal);
    const holder = obs?.holder ?? null;
    investorNames.set(key, holder);

    return {
      investor_key: key,
      holder,
      identity_confidence: obs?.identity_confidence ?? null,
      key_type: obs?.key_type ?? null,
      added_at: store.investors.find((i) => i.investor_key === key)?.added_at ?? "",
      observed,
      observed_status: observed ? "observed" : "not_observed",
      exit_flagged: observedPrevGlobal,
      last_observed_date: lastObserved,
      previous_observed_date: prevObserved,
      as_of_date: asOfDate,
      metrics_stale: !observed || asOfDate !== date,
      active_companies: metricMatches ? metric!.active_companies : null,
      total_qty: metricMatches ? metric!.total_qty : null,
      entries: hasComparison ? entriesCount : null,
      exits: hasComparison ? exitsCount : null,
      activity_count: hasComparison ? moves.length : null,
      signal_count: (investorSignalsByKey.get(key) ?? []).length,
    };
  });
  const shareholderByKey = new Map(allShareholderRows.map((r) => [r.investor_key, r]));
  const shareholders = store.investors.map((entry) => {
    const row = shareholderByKey.get(entry.investor_key);
    if (row) return { ...row, added_at: entry.added_at };
    return {
      investor_key: entry.investor_key,
      holder: null,
      identity_confidence: null,
      key_type: null,
      added_at: entry.added_at,
      observed: false,
      observed_status: "not_observed" as const,
      exit_flagged: false,
      last_observed_date: null,
      previous_observed_date: null,
      as_of_date: null,
      metrics_stale: true,
      active_companies: null,
      total_qty: null,
      entries: null,
      exits: null,
      activity_count: null,
      signal_count: 0,
    };
  });

  const groupMemberships = new Map<string, { id: string; name: string }[]>();
  for (const group of store.groups) {
    for (const member of group.members) {
      const arr = groupMemberships.get(member.investor_key) ?? [];
      arr.push({ id: group.id, name: group.name });
      groupMemberships.set(member.investor_key, arr);
    }
  }

  const groups: WatchlistGroupSummary[] = store.groups.map((group) => {
    const memberSet = new Set(group.members.map((m) => m.investor_key));
    const members: WatchlistGroupMemberRow[] = group.members.map((member) => {
      const row = shareholderByKey.get(member.investor_key);
      return {
        investor_key: member.investor_key,
        holder: row?.holder ?? null,
        observed: row?.observed ?? false,
        observed_status: row?.observed_status ?? "not_observed",
        exit_flagged: row?.exit_flagged ?? false,
        last_observed_date: row?.last_observed_date ?? null,
        as_of_date: row?.as_of_date ?? null,
        metrics_stale: row?.metrics_stale ?? true,
        active_companies: row?.active_companies ?? null,
        entries: row?.entries ?? null,
        exits: row?.exits ?? null,
        activity_count: row?.activity_count ?? null,
        signal_count: row?.signal_count ?? 0,
        added_at: member.added_at,
      };
    });

    const groupActive = groupActiveRows.filter((r) => memberSet.has(r.investor_key));
    const overlapMap = new Map<
      string,
      { isin: string; company_name: string | null; members: { investor_key: string; holder: string | null }[] }
    >();
    for (const row of groupActive) {
      let overlap = overlapMap.get(row.isin);
      if (!overlap) {
        overlap = { isin: row.isin, company_name: row.company_name, members: [] };
        overlapMap.set(row.isin, overlap);
      }
      if (!overlap.members.some((m) => m.investor_key === row.investor_key)) {
        overlap.members.push({
          investor_key: row.investor_key,
          holder: shareholderByKey.get(row.investor_key)?.holder ?? null,
        });
      }
    }
    const overlaps: WatchlistGroupOverlapRow[] = Array.from(overlapMap.values())
      .map((o) => ({
        isin: o.isin,
        company_name: o.company_name,
        member_count: o.members.length,
        members: [...o.members].sort((a, b) =>
          (a.holder ?? a.investor_key).localeCompare(b.holder ?? b.investor_key)
        ),
      }))
      .sort(
        (a, b) =>
          b.member_count - a.member_count ||
          (a.company_name ?? a.isin).localeCompare(b.company_name ?? b.isin)
      );

    const groupMoves = movementRows.filter((m) => memberSet.has(m.investor_key));
    const hasComparison = snapshotCount >= 2;
    const signalCount = group.members.reduce(
      (sum, m) => sum + (investorSignalsByKey.get(m.investor_key)?.length ?? 0),
      0
    );

    return {
      id: group.id,
      name: group.name,
      created_at: group.created_at,
      updated_at: group.updated_at,
      member_count: group.members.length,
      observed_members: members.filter((m) => m.observed).length,
      active_positions: groupActive.length,
      active_companies: overlaps.length,
      entries: hasComparison
        ? groupMoves.filter((m) => m.status === "NEW" || m.status === "REENTERED").length
        : null,
      exits: hasComparison ? groupMoves.filter((m) => m.status === "EXIT").length : null,
      activity_count: hasComparison ? groupMoves.length : null,
      signal_count: signalCount,
      exit_flagged_members: members.filter((m) => m.exit_flagged).length,
      members,
      overlaps,
    };
  });

  /* Activity feed ---------------------------------------------------------- */

  const movementAlerts: WatchlistMovementAlert[] = [];
  for (const row of movementRows) {
    const tags = scopeTagsFor({
      isin: row.isin,
      investorKey: row.investor_key,
      watchedCompanySet,
      watchedInvestorSet,
      companyNames,
      investorNames,
      groupMemberships,
    });
    if (!tags.length) continue;
    movementAlerts.push({
      id: `movement:${row.from_date}:${row.to_date}:${row.investor_key}:${row.isin}`,
      kind: "movement",
      status: row.status,
      label: WATCHLIST_MOVEMENT_LABELS[row.status] ?? row.status,
      material: isMaterialMovement(row.status, row.delta_pct),
      from_date: row.from_date,
      to_date: row.to_date,
      isin: row.isin,
      company_name: row.company_name ?? companyNames.get(row.isin) ?? null,
      investor_key: row.investor_key,
      holder: row.holder ?? investorNames.get(row.investor_key) ?? null,
      prev_qty_adj: row.prev_qty_adj,
      cur_qty_adj: row.cur_qty_adj,
      delta_qty_adj: row.delta_qty_adj,
      delta_pct: row.delta_pct,
      scope_tags: tags,
      note: null,
    });
  }

  for (const row of companies) {
    if (!row.exit_flagged) continue;
    movementAlerts.push({
      id: `absence:company:${row.isin}`,
      kind: "absence",
      status: "EXIT",
      label: "Exit flag",
      material: false,
      from_date: row.last_observed_date,
      to_date: date,
      isin: row.isin,
      company_name: row.company_name,
      investor_key: null,
      holder: null,
      prev_qty_adj: null,
      cur_qty_adj: null,
      delta_qty_adj: null,
      delta_pct: null,
      scope_tags: scopeTagsFor({
        isin: row.isin,
        watchedCompanySet,
        watchedInvestorSet,
        companyNames,
        investorNames,
        groupMemberships,
      }),
      note: `Not observed on latest date (last observed ${row.last_observed_date}); observed on previous snapshot.`,
    });
  }

  for (const row of allShareholderRows) {
    if (!row.exit_flagged) continue;
    const tags = scopeTagsFor({
      investorKey: row.investor_key,
      watchedCompanySet,
      watchedInvestorSet,
      companyNames,
      investorNames,
      groupMemberships,
    });
    if (!tags.length) continue;
    movementAlerts.push({
      id: `absence:investor:${row.investor_key}`,
      kind: "absence",
      status: "EXIT",
      label: "Exit flag",
      material: false,
      from_date: row.last_observed_date,
      to_date: date,
      isin: null,
      company_name: null,
      investor_key: row.investor_key,
      holder: row.holder,
      prev_qty_adj: null,
      cur_qty_adj: null,
      delta_qty_adj: null,
      delta_pct: null,
      scope_tags: tags,
      note: `Not observed on latest date (last observed ${row.last_observed_date}); observed on previous snapshot.`,
    });
  }

  movementAlerts.sort((a, b) => {
    const mat = Number(b.material) - Number(a.material);
    if (mat !== 0) return mat;
    const pa = Math.abs(a.delta_pct ?? 0);
    const pb = Math.abs(b.delta_pct ?? 0);
    if (pb !== pa) return pb - pa;
    const qa = Math.abs(a.delta_qty_adj ?? 0);
    const qb = Math.abs(b.delta_qty_adj ?? 0);
    if (qb !== qa) return qb - qa;
    return a.id.localeCompare(b.id);
  });

  const signalAlerts: WatchlistSignalAlert[] = [];
  for (const row of companySignalRows) {
    const tags = scopeTagsFor({
      isin: row.isin,
      watchedCompanySet,
      watchedInvestorSet,
      companyNames,
      investorNames,
      groupMemberships,
    });
    if (!tags.length) continue;
    signalAlerts.push({
      id: `company_signal:${row.isin}:${row.signal_type}:${row.window_weeks ?? "null"}:${row.benpos_date}`,
      kind: "company_signal",
      entity_type: "company",
      benpos_date: row.benpos_date,
      isin: row.isin,
      company_name: row.company_name ?? companyNames.get(row.isin) ?? null,
      investor_key: null,
      holder: null,
      signal_type: row.signal_type,
      signal_label: SIGNAL_TYPE_LABELS[row.signal_type] ?? row.signal_type,
      severity: row.severity,
      score: row.score,
      window_weeks: row.window_weeks,
      explanation: row.explanation,
      scope_tags: tags,
    });
  }
  for (const row of investorSignalRows) {
    const tags = scopeTagsFor({
      investorKey: row.investor_key,
      watchedCompanySet,
      watchedInvestorSet,
      companyNames,
      investorNames,
      groupMemberships,
    });
    if (!tags.length) continue;
    signalAlerts.push({
      id: `investor_signal:${row.investor_key}:${row.signal_type}:${row.window_weeks ?? "null"}:${row.benpos_date}:${row.isin ?? ""}`,
      kind: "investor_signal",
      entity_type: "investor",
      benpos_date: row.benpos_date,
      isin: row.isin,
      company_name: row.company_name,
      investor_key: row.investor_key,
      holder: row.holder ?? investorNames.get(row.investor_key) ?? null,
      signal_type: row.signal_type,
      signal_label: SIGNAL_TYPE_LABELS[row.signal_type] ?? row.signal_type,
      severity: row.severity,
      score: row.score,
      window_weeks: row.window_weeks,
      explanation: row.explanation,
      scope_tags: tags,
    });
  }
  signalAlerts.sort(
    (a, b) =>
      signalSeverityRank(b.severity) - signalSeverityRank(a.severity) ||
      b.score - a.score ||
      a.signal_label.localeCompare(b.signal_label) ||
      a.id.localeCompare(b.id)
  );

  return {
    date,
    previous_date: previousDate,
    snapshot_count: snapshotCount,
    limited_history: limitedHistory,
    material_change_pct: MATERIAL_CHANGE_PCT,
    store,
    companies,
    shareholders,
    groups,
    activity: {
      date,
      previous_date: previousDate,
      snapshot_count: snapshotCount,
      limited_history: limitedHistory,
      material_change_pct: MATERIAL_CHANGE_PCT,
      movements: movementAlerts,
      signals: signalAlerts,
    },
  };
}
