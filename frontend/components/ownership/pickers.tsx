"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export function OwnershipDateSelect({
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
        router.push(`/ownership?${p.toString()}`);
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

type CompanyOption = { value: string; label: string; meta?: string };

const COMPANY_ISIN = /^INE[A-Z0-9]{9}$/i;

function exactIsin(raw: string): string | null {
  const v = raw.trim();
  return COMPANY_ISIN.test(v) ? v.toUpperCase() : null;
}

export function OwnershipCompanyPicker({
  date,
  query,
  defaultValue = "",
  defaultLabel,
  placeholder,
}: {
  date: string;
  query: string;
  defaultValue?: string;
  defaultLabel?: string;
  placeholder?: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(defaultValue);
  const [label, setLabel] = useState(defaultLabel ?? defaultValue);
  const [q, setQ] = useState("");
  const [options, setOptions] = useState<CompanyOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeq = useRef(0);

  const go = (isin: string) => {
    const p = new URLSearchParams(query);
    p.set("tab", "company");
    if (isin) p.set("company", isin);
    else p.delete("company");
    p.delete("page");
    router.push(`/ownership?${p.toString()}`);
  };

  useEffect(() => {
    const term = q.trim();
    const seq = ++requestSeq.current;
    if (term.length < 2) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const sp = new URLSearchParams({
          view: "company-search",
          date,
          q: term,
        });
        const res = await fetch(`/api/ownership?${sp}`, { signal: ctrl.signal });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Search failed");
        if (seq !== requestSeq.current) return;
        const rows = Array.isArray(data.rows) ? data.rows : [];
        setOptions(
          rows.map((r: Record<string, unknown>) => ({
            value: String(r.isin),
            label: r.company_name ? String(r.company_name) : String(r.isin),
            meta: `${String(r.isin)} · ${Number(r.holders ?? 0).toLocaleString("en-IN")} holders`,
          }))
        );
        setOpen(true);
      } catch (err) {
        if (!ctrl.signal.aborted && seq === requestSeq.current) {
          setError(err instanceof Error ? err.message : "Search failed");
        }
      } finally {
        if (!ctrl.signal.aborted && seq === requestSeq.current) setLoading(false);
      }
    }, 220);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q, date]);

  const pick = (option: CompanyOption) => {
    setValue(option.value);
    setLabel(option.label);
    setQ("");
    setOpen(false);
    setOptions([]);
    go(option.value);
  };

  const exact = exactIsin(q);
  const hasQuery = q.trim().length >= 2;
  const visibleOptions = hasQuery ? options : [];
  const visibleLoading = hasQuery && loading;
  const visibleError = hasQuery ? error : null;
  const showMenu = open && (hasQuery || visibleLoading || Boolean(visibleError));

  return (
    <div className="min-w-[280px] flex-1">
      <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.12em] text-panel uppercase">
        Company
      </span>
      <input type="hidden" name="company" value={value} />
      {value && (
        <div className="mb-1 flex flex-wrap gap-1">
          <span className="inline-flex max-w-full items-center gap-1 border border-ink bg-lime px-1.5 py-0.5 font-mono text-[9px] font-bold text-ink">
            <span className="truncate">{label || value}</span>
            <button
              type="button"
              onClick={() => {
                setValue("");
                setLabel("");
                go("");
              }}
              aria-label={`Remove ${label || value}`}
              className="cursor-pointer leading-none hover:text-[#a12917]"
            >
              ×
            </button>
          </span>
        </div>
      )}
      <div className="relative">
        <input
          value={q}
          onChange={(e) => {
            const next = e.target.value;
            setQ(next);
            if (next.trim().length < 2) {
              setOptions([]);
              setLoading(false);
              setError(null);
            }
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 140)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              const term = q.trim();
              const exactTerm = exactIsin(term);
              if (exactTerm) {
                e.preventDefault();
                pick({ value: exactTerm, label: exactTerm });
              } else if (options.length > 0) {
                e.preventDefault();
                pick(options[0]);
              }
            }
            if (e.key === "Escape") setOpen(false);
          }}
          placeholder={placeholder ?? "Search company or ISIN…"}
          className="h-9 w-full border border-ink bg-white px-3 text-[12px] outline-none placeholder:text-muted focus:shadow-[inset_0_0_0_2px_var(--color-lime)]"
        />
        {showMenu && (
          <div className="absolute z-40 mt-1 max-h-64 w-full min-w-[280px] overflow-auto border border-ink bg-panel shadow-[4px_4px_0_var(--color-ink)]">
            {visibleLoading && (
              <p className="px-3 py-2 font-mono text-[10px] text-muted">Searching…</p>
            )}
            {visibleError && (
              <p className="px-3 py-2 text-[11px] text-[#a12917]">{visibleError}</p>
            )}
            {!visibleLoading &&
              !visibleError &&
              hasQuery &&
              visibleOptions.length === 0 &&
              !exact && (
                <p className="px-3 py-2 font-mono text-[10px] text-muted">No matches</p>
              )}
            {exact && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick({ value: exact, label: exact })}
                className="block w-full cursor-pointer border-b border-[#dedacf] px-3 py-2 text-left font-mono text-[10px] hover:bg-lime"
              >
                Use exact ISIN: {exact}
              </button>
            )}
            {visibleOptions.map((o) => (
              <button
                key={o.value}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(o)}
                className="block w-full cursor-pointer px-3 py-2 text-left hover:bg-lime hover:text-ink"
              >
                <span className="block text-[12px] font-medium">{o.label}</span>
                {o.meta && (
                  <span className="block font-mono text-[9px] text-muted">{o.meta}</span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
