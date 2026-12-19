"use client";

import { useRouter } from "next/navigation";
import type { FeedPair } from "@/lib/feed";

export function FeedPairSelect({
  pairs,
  value,
  query,
}: {
  pairs: FeedPair[];
  value: string;
  query: string;
}) {
  const router = useRouter();
  return (
    <select
      value={value}
      aria-label="Observed snapshot pair"
      onChange={(e) => {
        const [from, to] = e.target.value.split("|");
        const p = new URLSearchParams(query);
        p.set("from", from);
        p.set("to", to);
        p.delete("page");
        router.push(`/feed?${p.toString()}`);
      }}
      className="h-9 cursor-pointer appearance-none border border-ink bg-white pr-7 pl-3 text-[12px] outline-none"
    >
      {pairs.map((p) => (
        <option key={`${p.from}|${p.to}`} value={`${p.from}|${p.to}`}>
          {p.to} ← {p.from} · {p.gap_days}d
        </option>
      ))}
    </select>
  );
}
