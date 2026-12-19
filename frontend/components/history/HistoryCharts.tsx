"use client";

import {
  CartesianGrid,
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

export function HistoryLineChart({
  rows,
  label,
  unit = "",
  decimals = 1,
}: {
  rows: { date: string; value: number | null }[];
  label: string;
  unit?: string;
  decimals?: number;
}) {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#c9c4b8" />
        <XAxis
          dataKey="date"
          tick={{ fill: "#6f716a", fontSize: 10 }}
          tickFormatter={(v: string) => v.slice(5)}
        />
        <YAxis
          tick={{ fill: "#6f716a", fontSize: 10 }}
          tickFormatter={(v: number) =>
            `${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 }).format(v)}${unit}`
          }
        />
        <Tooltip
          contentStyle={tooltipStyle}
          formatter={(v) => [
            `${new Intl.NumberFormat("en-IN", { maximumFractionDigits: decimals }).format(
              Number(v)
            )}${unit}`,
            label,
          ]}
        />
        <Line
          type="monotone"
          dataKey="value"
          name={label}
          stroke="#11120f"
          strokeWidth={2}
          dot={{ r: 3 }}
          connectNulls={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}
