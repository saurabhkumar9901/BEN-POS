"use client";

import { useRouter } from "next/navigation";

export function SignalsDateSelect({
  dates,
  value,
  query,
}: {
  dates: string[];
  value: string;
  query: string;
}) {
  const router = useRouter();
  return (
    <select
      value={value}
      aria-label="Snapshot date"
      onChange={(e) => {
        const p = new URLSearchParams(query);
        p.set("date", e.target.value);
        p.delete("page");
        p.delete("sel");
        router.push(`/signals?${p.toString()}`);
      }}
      className="h-9 cursor-pointer appearance-none border border-ink bg-white pr-7 pl-3 text-[12px] outline-none"
    >
      {dates.map((d) => (
        <option key={d} value={d}>
          {d}
        </option>
      ))}
    </select>
  );
}
