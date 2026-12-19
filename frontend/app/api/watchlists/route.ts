import {
  WatchlistError,
  addCompany,
  addGroupMember,
  addInvestor,
  createGroup,
  deleteGroup,
  readWatchlistStore,
  removeCompany,
  removeGroupMember,
  removeInvestor,
  renameGroup,
  watchlistOverview,
} from "@/lib/watchlists";

type Body = Record<string, unknown>;

function handleError(err: unknown): Response {
  if (err instanceof WatchlistError) {
    return Response.json({ error: err.message }, { status: err.status });
  }
  throw err;
}

async function readJsonBody(request: Request): Promise<Body> {
  const text = await request.text();
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new WatchlistError("invalid JSON body");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new WatchlistError("JSON body must be an object");
  }
  return parsed as Body;
}

function field(body: Body, ...keys: string[]): unknown {
  for (const key of keys) {
    if (body[key] !== undefined) return body[key];
  }
  return undefined;
}

async function runAction(actionRaw: unknown, body: Body) {
  const action = String(actionRaw ?? "").trim().toLowerCase();
  switch (action) {
    case "add-company":
      return addCompany(field(body, "isin", "company"));
    case "remove-company":
      return removeCompany(field(body, "isin", "company"));
    case "add-investor":
      return addInvestor(field(body, "investor_key", "investorKey", "investor"));
    case "remove-investor":
      return removeInvestor(field(body, "investor_key", "investorKey", "investor"));
    case "create-group":
      return createGroup(field(body, "name"));
    case "rename-group":
      return renameGroup(field(body, "group_id", "groupId", "id"), field(body, "name"));
    case "delete-group":
      return deleteGroup(field(body, "group_id", "groupId", "id"));
    case "add-group-member":
      return addGroupMember(
        field(body, "group_id", "groupId", "id"),
        field(body, "investor_key", "investorKey", "investor")
      );
    case "remove-group-member":
      return removeGroupMember(
        field(body, "group_id", "groupId", "id"),
        field(body, "investor_key", "investorKey", "investor")
      );
    default:
      throw new WatchlistError(
        "action must be one of: add-company, remove-company, add-investor, remove-investor, create-group, rename-group, delete-group, add-group-member, remove-group-member"
      );
  }
}

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  const view = (sp.get("view") ?? "overview").trim().toLowerCase();
  try {
    if (view === "store") {
      return Response.json({ view: "store", store: await readWatchlistStore() });
    }
    if (
      !["overview", "companies", "shareholders", "groups", "group", "activity"].includes(view)
    ) {
      return Response.json(
        {
          error:
            "view must be one of: overview, companies, shareholders, groups, group, activity, store",
        },
        { status: 400 }
      );
    }
    if (view === "group") {
      const groupId = (sp.get("group_id") ?? sp.get("groupId") ?? "").trim();
      if (!groupId) {
        return Response.json({ error: "group_id is required" }, { status: 400 });
      }
      const overview = await watchlistOverview();
      const group = overview.groups.find((g) => g.id === groupId);
      if (!group) return Response.json({ error: "group not found" }, { status: 404 });
      return Response.json({
        view: "group",
        date: overview.date,
        previous_date: overview.previous_date,
        snapshot_count: overview.snapshot_count,
        limited_history: overview.limited_history,
        material_change_pct: overview.material_change_pct,
        group,
      });
    }

    const overview = await watchlistOverview();
    if (view === "overview") return Response.json({ view: "overview", ...overview });
    const meta = {
      date: overview.date,
      previous_date: overview.previous_date,
      snapshot_count: overview.snapshot_count,
      limited_history: overview.limited_history,
      material_change_pct: overview.material_change_pct,
    };
    if (view === "companies") {
      return Response.json({ view: "companies", ...meta, companies: overview.companies });
    }
    if (view === "shareholders") {
      return Response.json({
        view: "shareholders",
        ...meta,
        shareholders: overview.shareholders,
      });
    }
    if (view === "groups") {
      return Response.json({ view: "groups", ...meta, groups: overview.groups });
    }
    return Response.json({ view: "activity", ...meta, activity: overview.activity });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: Request) {
  try {
    const body = await readJsonBody(request);
    const store = await runAction(body.action, body);
    return Response.json({ ok: true, store });
  } catch (err) {
    return handleError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await readJsonBody(request);
    const store = await runAction(body.action ?? "rename-group", body);
    return Response.json({ ok: true, store });
  } catch (err) {
    return handleError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const sp = new URL(request.url).searchParams;
    const body = await readJsonBody(request);
    const q = (key: string) => sp.get(key) ?? undefined;
    const groupId =
      field(body, "group_id", "groupId", "id") ?? q("group_id") ?? q("groupId");
    const investor =
      field(body, "investor_key", "investorKey", "investor") ??
      q("investor_key") ??
      q("investor");
    const isin = field(body, "isin", "company") ?? q("isin") ?? q("company");

    let action = body.action ?? q("action");
    if (action === undefined) {
      if (groupId !== undefined && investor !== undefined) action = "remove-group-member";
      else if (groupId !== undefined) action = "delete-group";
      else if (isin !== undefined) action = "remove-company";
      else if (investor !== undefined) action = "remove-investor";
      else {
        throw new WatchlistError(
          "provide group_id, company/isin, investor_key, or action"
        );
      }
    }
    const merged: Body = { ...body };
    if (groupId !== undefined) merged.group_id = groupId;
    if (investor !== undefined) merged.investor_key = investor;
    if (isin !== undefined) merged.isin = isin;
    const store = await runAction(action, merged);
    return Response.json({ ok: true, store });
  } catch (err) {
    return handleError(err);
  }
}
