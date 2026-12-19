"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const tooltipStyle = {
  backgroundColor: "#fbf9f3",
  border: "1px solid #11120f",
  borderRadius: 0,
  fontSize: 12,
  fontFamily: "monospace",
};

export function OwnershipHistoryChart({
  rows,
}: {
  rows: {
    benpos_date: string;
    hhi: number;
    top10_pct: number;
  }[];
}) {
  return (
    <ResponsiveContainer width="100%" height={230}>
      <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#c9c4b8" />
        <XAxis
          dataKey="benpos_date"
          tick={{ fill: "#6f716a", fontSize: 10 }}
          tickFormatter={(v: string) => v.slice(5)}
        />
        <YAxis yAxisId="left" tick={{ fill: "#6f716a", fontSize: 10 }} />
        <YAxis
          yAxisId="right"
          orientation="right"
          tick={{ fill: "#6f716a", fontSize: 10 }}
          unit="%"
        />
        <Tooltip
          contentStyle={tooltipStyle}
          formatter={(v, name) => [
            name === "Top-10 %" ? `${Number(v).toFixed(1)}%` : Number(v).toFixed(1),
            String(name),
          ]}
        />
        <Legend wrapperStyle={{ fontSize: 10, fontFamily: "monospace" }} />
        <Line
          yAxisId="left"
          type="monotone"
          dataKey="hhi"
          name="HHI"
          stroke="#11120f"
          strokeWidth={2}
          dot={{ r: 2.5 }}
        />
        <Line
          yAxisId="right"
          type="monotone"
          dataKey="top10_pct"
          name="Top-10 %"
          stroke="#ff7a3d"
          strokeWidth={2}
          dot={{ r: 2.5 }}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function DepoMixHistoryChart({
  rows,
}: {
  rows: {
    benpos_date: string;
    cdsl_qty_pct: number | null;
    nsdl_qty_pct: number | null;
  }[];
}) {
  return (
    <ResponsiveContainer width="100%" height={210}>
      <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#c9c4b8" />
        <XAxis
          dataKey="benpos_date"
          tick={{ fill: "#6f716a", fontSize: 10 }}
          tickFormatter={(v: string) => v.slice(5)}
        />
        <YAxis
          domain={[0, 100]}
          tick={{ fill: "#6f716a", fontSize: 10 }}
          unit="%"
        />
        <Tooltip
          contentStyle={tooltipStyle}
          formatter={(v, name) => [`${Number(v).toFixed(1)}%`, String(name)]}
        />
        <Legend wrapperStyle={{ fontSize: 10, fontFamily: "monospace" }} />
        <Line
          type="monotone"
          dataKey="cdsl_qty_pct"
          name="CDSL qty %"
          stroke="#ff7a3d"
          strokeWidth={2}
          dot={{ r: 2.5 }}
          connectNulls
        />
        <Line
          type="monotone"
          dataKey="nsdl_qty_pct"
          name="NSDL qty %"
          stroke="#5b7cff"
          strokeWidth={2}
          dot={{ r: 2.5 }}
          connectNulls
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function LongTermMixChart({
  rows,
}: {
  rows: {
    band: string;
    holder_pct: number | null;
    qty_pct: number | null;
  }[];
}) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#c9c4b8" />
        <XAxis dataKey="band" tick={{ fill: "#6f716a", fontSize: 10 }} />
        <YAxis tick={{ fill: "#6f716a", fontSize: 10 }} unit="%" />
        <Tooltip
          contentStyle={tooltipStyle}
          formatter={(v, name) => [`${Number(v).toFixed(1)}%`, String(name)]}
        />
        <Legend wrapperStyle={{ fontSize: 10, fontFamily: "monospace" }} />
        <Bar dataKey="holder_pct" name="Holders %" fill="#11120f" radius={0} />
        <Bar dataKey="qty_pct" name="Qty %" fill="#b8e62e" radius={0} />
      </BarChart>
    </ResponsiveContainer>
  );
}
