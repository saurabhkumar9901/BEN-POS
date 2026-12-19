"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";

export type MultiSelectOption = { value: string; label: string };

export function MultiSelect({
  name,
  label,
  options,
  defaultValue = [],
  placeholder = "Search…",
  exclusiveValues = [],
  className,
}: {
  name: string;
  label?: string;
  options: MultiSelectOption[];
  defaultValue?: string[];
  placeholder?: string;
  exclusiveValues?: string[];
  className?: string;
}) {
  const [selected, setSelected] = useState<string[]>(defaultValue);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  const labelFor = (value: string) =>
    options.find((o) => o.value === value)?.label ?? value;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const available = options.filter((o) => !selected.includes(o.value));
    const matches = needle
      ? available.filter(
          (o) =>
            o.label.toLowerCase().includes(needle) ||
            o.value.toLowerCase().includes(needle)
        )
      : available;
    return matches.slice(0, 50);
  }, [options, query, selected]);

  const toggle = (value: string) => {
    setSelected((prev) => {
      if (prev.includes(value)) return prev.filter((v) => v !== value);
      if (exclusiveValues.includes(value)) return [value];
      const next = prev.filter((v) => !exclusiveValues.includes(v));
      return [...next, value];
    });
    setQuery("");
    setOpen(true);
  };

  return (
    <div className={cn("relative", className)}>
      {label && (
        <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.12em] text-muted uppercase">
          {label}
        </span>
      )}
      <input type="hidden" name={name} value={selected.join(",")} />
      <div className="min-h-9 border border-ink bg-white px-2 py-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {selected.map((value) => (
            <span
              key={value}
              className="inline-flex items-center gap-1 border border-ink bg-lime px-1.5 py-0.5 font-mono text-[9px] font-bold text-ink"
            >
              {labelFor(value)}
              <button
                type="button"
                onClick={() => toggle(value)}
                aria-label={`Remove ${labelFor(value)}`}
                className="cursor-pointer leading-none hover:text-[#a12917]"
              >
                ×
              </button>
            </span>
          ))}
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 120)}
            placeholder={selected.length ? "" : placeholder}
            className="min-w-[90px] flex-1 bg-transparent text-[12px] outline-none placeholder:text-muted"
          />
        </div>
      </div>
      {open && (
        <div className="absolute z-30 mt-1 max-h-60 w-full overflow-auto border border-ink bg-panel shadow-[4px_4px_0_var(--color-ink)]">
          {filtered.length === 0 ? (
            <p className="px-3 py-2 font-mono text-[10px] text-muted">No matches</p>
          ) : (
            filtered.map((o) => (
              <button
                key={o.value}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => toggle(o.value)}
                className="block w-full cursor-pointer px-3 py-2 text-left text-[12px] hover:bg-lime hover:text-ink"
              >
                {o.label}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
