"use client";

import type { HistoryReplayEdge, HistoryReplayNode } from "@/lib/history";
import { fmtCompact, fmtInt } from "@/lib/format";

const CX = 500;
const CY = 310;

function truncate(label: string, max = 20): string {
  if (label.length <= max) return label;
  return `${label.slice(0, max - 1)}…`;
}

function nodeTooltip(node: HistoryReplayNode): string {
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

function edgeKey(edge: HistoryReplayEdge): string {
  return `${edge.source}|${edge.target}`;
}

export function ReplayGraph({
  nodes,
  edges,
  seedId,
  caps,
  truncated,
}: {
  nodes: HistoryReplayNode[];
  edges: HistoryReplayEdge[];
  seedId: string | null;
  caps: { max_nodes: number; max_edges: number };
  truncated: boolean;
}) {
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const positions = new Map<string, { x: number; y: number }>();
  const seed =
    nodes.find((n) => n.id === seedId) ?? nodes.find((n) => n.depth === 0) ?? null;
  if (seed) positions.set(seed.id, { x: CX, y: CY });
  const others = nodes
    .filter((n) => n.id !== seed?.id)
    .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  const useTwoRings = others.length > 16;
  const inner = useTwoRings ? others.slice(0, 20) : others;
  const outer = useTwoRings ? others.slice(20) : [];
  inner.forEach((n, i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(1, inner.length);
    positions.set(n.id, {
      x: r1(CX + Math.cos(angle) * (useTwoRings ? 230 : 280)),
      y: r1(CY + Math.sin(angle) * (useTwoRings ? 165 : 200)),
    });
  });
  outer.forEach((n, i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(1, outer.length);
    positions.set(n.id, {
      x: r1(CX + Math.cos(angle) * 435),
      y: r1(CY + Math.sin(angle) * 275),
    });
  });

  const showEdgeLabels = edges.length <= 80;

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
          <span>BOUNDED CLUSTER · READ-ONLY FRAME</span>
          <span>
            {fmtInt(nodes.length)}/{fmtInt(caps.max_nodes)} NODES ·{" "}
            {fmtInt(edges.length)}/{fmtInt(caps.max_edges)} EDGES
          </span>
          {truncated && (
            <span className="border border-ink bg-[#fff4d6] px-1.5 py-0.5 font-bold text-ink">
              TRUNCATED
            </span>
          )}
        </div>
      </div>
      <div className="overflow-x-auto border border-ink bg-panel">
        <svg
          viewBox="0 0 1000 620"
          className="h-auto min-w-[760px] w-full"
          role="img"
          aria-label="History replay cluster graph"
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
                {showEdgeLabels && (
                  <text
                    x={mx}
                    y={my - 3}
                    textAnchor="middle"
                    fontSize={8}
                    fill="#5f625b"
                    style={{ fontFamily: "ui-monospace, monospace" }}
                  >
                    {fmtCompact(e.common)}
                  </text>
                )}
              </g>
            );
          })}
          {nodes.map((n) => {
            const p = positions.get(n.id);
            if (!p) return null;
            const isSeed = n.id === seed?.id;
            const r = isSeed ? 21 : 15;
            const fill = n.type === "company" ? "#d8ff3e" : "#5b7cff";
            const textColor = n.type === "company" ? "#11120f" : "#ffffff";
            return (
              <g key={n.id}>
                <title>{`${nodeTooltip(n)}${isSeed ? " · seed" : ""}`}</title>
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
          {nodes.length === 0 && (
            <text
              x={CX}
              y={CY + 60}
              textAnchor="middle"
              fontSize={11}
              fill="#6f716a"
              style={{ fontFamily: "ui-monospace, monospace" }}
            >
              No cluster members for this seed on this date.
            </text>
          )}
          {nodes.length === 1 && (
            <text
              x={CX}
              y={CY + 70}
              textAnchor="middle"
              fontSize={11}
              fill="#6f716a"
              style={{ fontFamily: "ui-monospace, monospace" }}
            >
              No connected peers found for this seed on this date.
            </text>
          )}
        </svg>
      </div>
      <p className="font-mono text-[9px] text-muted">
        OBSERVED HOLDINGS ONLY · EDGE LABELS SHOW SHARED HOLDERS OR SHARED COMPANIES · BOUNDED
        AT {caps.max_nodes} NODES / {caps.max_edges} EDGES
      </p>
    </div>
  );
}
