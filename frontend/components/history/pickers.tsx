"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { EntitySearch, SelectedChip } from "@/components/networks/pickers";

export function HistoryDateSelect({
  dates,
  value,
  query,
  paramName = "date",
}: {
  dates: string[];
  value: string;
  query: string;
  paramName?: string;
}) {
  const router = useRouter();
  return (
    <select
      value={value}
      aria-label="Snapshot date"
      onChange={(e) => {
        const p = new URLSearchParams(query);
        p.set(paramName, e.target.value);
        p.delete("page");
        router.push(`/history?${p.toString()}`);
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

export function HistoryMetricSelect({
  value,
  options,
  query,
}: {
  value: string;
  options: { value: string; label: string }[];
  query: string;
}) {
  const router = useRouter();
  return (
    <select
      value={value}
      aria-label="Timeline metric"
      onChange={(e) => {
        const p = new URLSearchParams(query);
        p.set("metric", e.target.value);
        p.delete("page");
        router.push(`/history?${p.toString()}`);
      }}
      className="h-9 cursor-pointer appearance-none border border-ink bg-white pr-7 pl-3 text-[12px] outline-none"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function HistorySeedPicker({
  date,
  defaultType = "company",
  defaultValue = "",
  defaultLabel,
}: {
  date: string;
  defaultType?: "company" | "investor";
  defaultValue?: string;
  defaultLabel?: string;
}) {
  const [kind, setKind] = useState<"company" | "investor">(defaultType);
  const [value, setValue] = useState(defaultValue);
  const [labelText, setLabelText] = useState(defaultLabel ?? defaultValue);
  return (
    <div className="flex min-w-[340px] flex-1 flex-wrap items-end gap-2">
      <label className="block">
        <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.12em] text-panel uppercase">
          Seed type
        </span>
        <select
          name="seedType"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value === "investor" ? "investor" : "company");
            setValue("");
            setLabelText("");
          }}
          className="h-9 cursor-pointer appearance-none border border-ink bg-white pr-7 pl-3 text-[12px] outline-none"
        >
          <option value="company">Company</option>
          <option value="investor">Investor</option>
        </select>
      </label>
      <div className="min-w-[260px] flex-1">
        <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.12em] text-panel uppercase">
          Seed
        </span>
        <input type="hidden" name="seed" value={value} />
        {value && (
          <div className="mb-1 flex flex-wrap gap-1">
            <SelectedChip
              label={labelText || value}
              onRemove={() => {
                setValue("");
                setLabelText("");
              }}
            />
          </div>
        )}
        <EntitySearch
          key={`${kind}:${date}`}
          kind={kind}
          date={date}
          placeholder={kind === "company" ? "Search company or ISIN…" : "Search investor or key…"}
          onSelect={(o) => {
            setValue(o.value);
            setLabelText(o.label);
          }}
        />
      </div>
    </div>
  );
}
