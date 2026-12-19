"use client";

import { useMemo, useState } from "react";
import { fmtCompact, fmtInt } from "@/lib/format";

type GraphNode = {
  id: string;
  type: "company" | "investor";
  key: string;
  label: string;
  depth: number;
  isin?: string;
  company_name?: string | null;
  holders?: number;
  investor_key?: string;
  holder?: string | null;
  companies_held?: number;
  identity_confidence?: string | null;
  key_type?: string | null;
};

type GraphEdge = {
  source: string;
  target: string;
  qty_adj: number;
};

type GraphInitial = {
  seed: GraphNode | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  caps: { max_nodes: number; max_edges: number };
  truncated: boolean;
  seedPresent: boolean;
};

const CX = 500;
const CY = 310;

function truncate(label: string, max = 20): string {
  if (label.length <= max) return label;
  return `${label.slice(0, max - 1)}…`;
}

function nodeTooltip(node: GraphNode): string {
  if (node.type === "company") {
    const holders = node.holders != null ? `${fmtInt(node.holders)} active holders` : "";
    return [node.label, node.isin, holders].filter(Boolean).join(" · ");
  }
  const parts = [
    node.label,
    node.investor_key,
    node.companies_held != null ? `${fmtInt(node.companies_held)} companies held` : "",
    `confidence: ${node.identity_confidence ?? "unknown"}`,
    node.key_type ? `key: ${node.key_type}` : "",
  ];
  return parts.filter(Boolean).join(" · ");
}

function edgeKey(edge: GraphEdge): string {
  return `${edge.source}|${edge.target}`;
}

export function NetworkGraph({
  date,
  initial,
  confidence,
  keyType,
}: {
  date: string;
  initial: GraphInitial;
  confidence: string[];
  keyType: string[];
}) {
  const [nodes, setNodes] = useState<GraphNode[]>(() => initial.nodes);
  const [edges, setEdges] = useState<GraphEdge[]>(() => initial.edges);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(initial.truncated);

  const positions = useMemo(() => {
    // Round coordinates so server and client trig produce identical SVG
    // attributes (avoids last-bit float hydration mismatches).
    const r1 = (v: number) => Math.round(v * 10) / 10;
    const map = new Map<string, { x: number; y: number }>();
    const seed = nodes.find((n) => n.depth === 0);
    if (seed) map.set(seed.id, { x: CX, y: CY });
    const depth1 = nodes
      .filter((n) => n.depth === 1)
      .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
    depth1.forEach((n, i) => {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(1, depth1.length);
      map.set(n.id, {
        x: r1(CX + Math.cos(angle) * 270),
        y: r1(CY + Math.sin(angle) * 200),
      });
    });
    const depth2 = nodes
      .filter((n) => n.depth >= 2)
      .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
    depth2.forEach((n, i) => {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(1, depth2.length);
      map.set(n.id, {
        x: r1(CX + Math.cos(angle) * 440),
        y: r1(CY + Math.sin(angle) * 270),
      });
    });
    return map;
  }, [nodes]);

  const reset = () => {
    setNodes(initial.nodes);
    setEdges(initial.edges);
    setExpanded(new Set());
    setLoadingId(null);
    setError(null);
    setTruncated(initial.truncated);
  };

  const expand = async (node: GraphNode) => {
    if (node.depth >= 2) return;
    if (expanded.has(node.id)) return;
    if (loadingId) return;
    if (nodes.length >= initial.caps.max_nodes || edges.length >= initial.caps.max_edges) {
      setError("Graph node or edge cap reached. Reset or re-seed to explore another branch.");
      return;
    }
    setLoadingId(node.id);
    setError(null);
    try {
      const sp = new URLSearchParams({
        view: "graph-expand",
        date,
        node_type: node.type,
        node_id: node.key,
        node_depth: String(node.depth),
        remaining_nodes: String(Math.max(0, initial.caps.max_nodes - nodes.length)),
        remaining_edges: String(Math.max(0, initial.caps.max_edges - edges.length)),
      });
      if (confidence.length) sp.set("confidence", confidence.join(","));
      if (keyType.length) sp.set("keyType", keyType.join(","));
      const res = await fetch(`/api/networks?${sp}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Expansion failed");
      const incomingNodes: GraphNode[] = Array.isArray(data.nodes) ? data.nodes : [];
      const incomingEdges: GraphEdge[] = Array.isArray(data.edges) ? data.edges : [];
      setNodes((prev) => {
        const next = new Map(prev.map((n) => [n.id, n]));
        for (const n of incomingNodes) {
          if (!next.has(n.id)) next.set(n.id, n);
        }
        return Array.from(next.values());
      });
      setEdges((prev) => {
        const next = new Map(prev.map((e) => [edgeKey(e), e]));
        for (const e of incomingEdges) {
          if (!next.has(edgeKey(e))) next.set(edgeKey(e), e);
        }
        return Array.from(next.values());
      });
      setExpanded((prev) => new Set(prev).add(node.id));
      if (data.truncated) setTruncated(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Expansion failed");
    } finally {
      setLoadingId(null);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 border border-ink bg-panel px-[13px] py-[10px]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[9px] text-muted">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded-full border border-ink bg-lime" />
            COMPANY
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded-full border border-ink bg-blue" />
            INVESTOR
          </span>
          <span>CLICK A NODE TO EXPAND ONE HOP · MAX DEPTH 2 FROM SEED</span>
          <span>
            {fmtInt(nodes.length)}/{fmtInt(initial.caps.max_nodes)} NODES ·{" "}
            {fmtInt(edges.length)}/{fmtInt(initial.caps.max_edges)} EDGES
          </span>
          {truncated && (
            <span className="border border-ink bg-[#fff4d6] px-1.5 py-0.5 font-bold text-ink">
              TRUNCATED
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={reset}
          className="inline-flex h-8 cursor-pointer items-center border-2 border-ink bg-panel px-3 font-mono text-[10px] font-extrabold tracking-wider uppercase hover:bg-lime"
        >
          Reset
        </button>
      </div>
      {error && (
        <div className="border border-ink bg-[#ffe1db] px-[13px] py-[10px] font-mono text-[10px] text-[#7a1c0f]">
          {error}
        </div>
      )}
      <div className="overflow-x-auto border border-ink bg-panel">
        <svg
          viewBox="0 0 1000 620"
          className="h-auto min-w-[760px] w-full"
          role="img"
          aria-label="Investor-company network graph"
        >
          <rect x="0" y="0" width="1000" height="620" fill="#fbf9f3" />
          {edges.map((e) => {
            const a = positions.get(e.source);
            const b = positions.get(e.target);
            if (!a || !b) return null;
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            return (
              <g key={edgeKey(e)}>
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke="#8a8d85"
                  strokeWidth={1.2}
                />
                <text
                  x={mx}
                  y={my - 3}
                  textAnchor="middle"
                  fontSize={8}
                  fill="#5f625b"
                  style={{ fontFamily: "ui-monospace, monospace" }}
                >
                  {fmtCompact(e.qty_adj)}
                </text>
              </g>
            );
          })}
          {nodes.map((n) => {
            const p = positions.get(n.id);
            if (!p) return null;
            const isSeed = n.depth === 0;
            const canExpand =
              n.depth < 2 &&
              !expanded.has(n.id) &&
              !loadingId &&
              nodes.length < initial.caps.max_nodes &&
              edges.length < initial.caps.max_edges;
            const isLoading = loadingId === n.id;
            const r = isSeed ? 21 : 16;
            const fill = n.type === "company" ? "#d8ff3e" : "#5b7cff";
            const textColor = n.type === "company" ? "#11120f" : "#ffffff";
            return (
              <g
                key={n.id}
                onClick={() => void expand(n)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    void expand(n);
                  }
                }}
                tabIndex={canExpand ? 0 : undefined}
                role={canExpand ? "button" : undefined}
                className={canExpand ? "cursor-pointer" : undefined}
                style={{ outline: "none" }}
              >
                <title>
                  {`${nodeTooltip(n)}${
                    n.depth >= 2
                      ? " · depth cap reached"
                      : expanded.has(n.id)
                        ? " · expanded"
                        : " · click to expand one hop"
                  }`}
                </title>
                {expanded.has(n.id) && (
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={r + 5}
                    fill="none"
                    stroke="#11120f"
                    strokeWidth={1}
                    strokeDasharray="3 3"
                  />
                )}
                {isLoading && (
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={r + 5}
                    fill="none"
                    stroke="#ff7a3d"
                    strokeWidth={2}
                    strokeDasharray="4 3"
                  />
                )}
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={r}
                  fill={fill}
                  stroke="#11120f"
                  strokeWidth={isSeed ? 3 : 2}
                />
                <text
                  x={p.x}
                  y={p.y + 3}
                  textAnchor="middle"
                  fontSize={8}
                  fontWeight={700}
                  fill={textColor}
                  style={{ fontFamily: "ui-monospace, monospace", pointerEvents: "none" }}
                >
                  {n.type === "company" ? "CO" : "IN"}
                </text>
                <text
                  x={p.x}
                  y={p.y + r + 12}
                  textAnchor="middle"
                  fontSize={9}
                  fontWeight={isSeed ? 700 : 500}
                  fill="#11120f"
                  style={{ pointerEvents: "none" }}
                >
                  {truncate(n.label, 22)}
                </text>
              </g>
            );
          })}
          {nodes.length <= 1 && (
            <text
              x={CX}
              y={CY + 60}
              textAnchor="middle"
              fontSize={11}
              fill="#6f716a"
              style={{ fontFamily: "ui-monospace, monospace" }}
            >
              No connected holdings found for this seed.
            </text>
          )}
        </svg>
      </div>
      <p className="font-mono text-[9px] text-muted">
        OBSERVED HOLDINGS ONLY · EDGE LABELS SHOW ADJUSTED QUANTITY · NO FUND-FLOW OR CAUSAL
        INFERENCE · EXPANSION STATE IS CLIENT-ONLY UNTIL RESET OR RE-SEED
      </p>
    </div>
  );
}
