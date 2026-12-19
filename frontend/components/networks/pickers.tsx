"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export function NetworkDateSelect({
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
        router.push(`/networks?${p.toString()}`);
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

type EntityOption = { value: string; label: string; meta?: string };

const COMPANY_ISIN = /^INE[A-Z0-9]{9}$/i;
const INVESTOR_KEY = /^ik_[0-9a-f]{16}$/i;

function exactValue(kind: "company" | "investor", raw: string): string | null {
  const v = raw.trim();
  if (kind === "company" && COMPANY_ISIN.test(v)) return v.toUpperCase();
  if (kind === "investor" && INVESTOR_KEY.test(v)) return v.toLowerCase();
  return null;
}

export function EntitySearch({
  kind,
  date,
  onSelect,
  placeholder,
}: {
  kind: "company" | "investor";
  date: string;
  onSelect: (option: { value: string; label: string }) => void;
  placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const [options, setOptions] = useState<EntityOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeq = useRef(0);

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
          view: kind === "company" ? "company-search" : "investor-search",
          date,
          q: term,
        });
        const res = await fetch(`/api/networks?${sp}`, { signal: ctrl.signal });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Search failed");
        if (seq !== requestSeq.current) return;
        const rows = Array.isArray(data.rows) ? data.rows : [];
        setOptions(
          kind === "company"
            ? rows.map((r: Record<string, unknown>) => ({
                value: String(r.isin),
                label: r.company_name ? String(r.company_name) : String(r.isin),
                meta: `${String(r.isin)} · ${Number(r.holders ?? 0).toLocaleString("en-IN")} holders`,
              }))
            : rows.map((r: Record<string, unknown>) => ({
                value: String(r.investor_key),
                label: r.holder ? String(r.holder) : String(r.investor_key),
                meta: `${String(r.investor_key)} · ${Number(r.companies_held ?? 0).toLocaleString(
                  "en-IN"
                )} companies · ${String(r.identity_confidence ?? "unknown")}`,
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
  }, [q, kind, date]);

  const pick = (option: EntityOption) => {
    onSelect({ value: option.value, label: option.label });
    setQ("");
    setOpen(false);
    setOptions([]);
  };

  const exact = exactValue(kind, q);
  const hasQuery = q.trim().length >= 2;
  const visibleOptions = hasQuery ? options : [];
  const visibleLoading = hasQuery && loading;
  const visibleError = hasQuery ? error : null;
  const showMenu = open && (hasQuery || visibleLoading || Boolean(visibleError));

  return (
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
            const exactTerm = exactValue(kind, term);
            if (exactTerm) {
              e.preventDefault();
              onSelect({ value: exactTerm, label: exactTerm });
              setQ("");
              setOpen(false);
            } else if (options.length > 0) {
              e.preventDefault();
              pick(options[0]);
            }
          }
          if (e.key === "Escape") setOpen(false);
        }}
        placeholder={placeholder ?? (kind === "company" ? "Search company or ISIN…" : "Search investor or key…")}
        className="h-9 w-full border border-ink bg-white px-3 text-[12px] outline-none placeholder:text-muted focus:shadow-[inset_0_0_0_2px_var(--color-lime)]"
      />
      {showMenu && (
        <div className="absolute z-40 mt-1 max-h-64 w-full min-w-[260px] overflow-auto border border-ink bg-panel shadow-[4px_4px_0_var(--color-ink)]">
          {visibleLoading && (
            <p className="px-3 py-2 font-mono text-[10px] text-muted">Searching…</p>
          )}
          {visibleError && <p className="px-3 py-2 text-[11px] text-[#a12917]">{visibleError}</p>}
          {!visibleLoading && !visibleError && hasQuery && visibleOptions.length === 0 && !exact && (
            <p className="px-3 py-2 font-mono text-[10px] text-muted">No matches</p>
          )}
          {exact && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick({ value: exact, label: exact })}
              className="block w-full cursor-pointer border-b border-[#dedacf] px-3 py-2 text-left font-mono text-[10px] hover:bg-lime"
            >
              Use exact {kind === "company" ? "ISIN" : "investor key"}: {exact}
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
  );
}

export function SelectedChip({
  label,
  onRemove,
}: {
  label: string;
  onRemove: () => void;
}) {
  return (
    <span className="inline-flex max-w-full items-center gap-1 border border-ink bg-lime px-1.5 py-0.5 font-mono text-[9px] font-bold text-ink">
      <span className="truncate">{label}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${label}`}
        className="cursor-pointer leading-none hover:text-[#a12917]"
      >
        ×
      </button>
    </span>
  );
}

export function NetworkPicker({
  kind,
  name,
  label,
  date,
  defaultValue = "",
  defaultLabel,
  placeholder,
}: {
  kind: "company" | "investor";
  name: string;
  label?: string;
  date: string;
  defaultValue?: string;
  defaultLabel?: string;
  placeholder?: string;
}) {
  const [value, setValue] = useState(defaultValue);
  const [labelText, setLabelText] = useState(defaultLabel ?? defaultValue);
  return (
    <div className="min-w-[260px] flex-1">
      {label && (
        <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.12em] text-panel uppercase">
          {label}
        </span>
      )}
      <input type="hidden" name={name} value={value} />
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
        placeholder={placeholder}
        onSelect={(o) => {
          setValue(o.value);
          setLabelText(o.label);
        }}
      />
    </div>
  );
}

export function NetworkCompanyMultiPicker({
  name = "companies",
  label,
  date,
  defaultValue = [],
  defaultLabels = {},
  placeholder,
}: {
  name?: string;
  label?: string;
  date: string;
  defaultValue?: string[];
  defaultLabels?: Record<string, string>;
  placeholder?: string;
}) {
  const [selected, setSelected] = useState<{ value: string; label: string }[]>(() =>
    defaultValue.map((v) => ({ value: v, label: defaultLabels[v] ?? v }))
  );
  const value = selected.map((s) => s.value).join(",");
  const atLimit = selected.length >= 10;
  return (
    <div className="min-w-[300px] flex-1">
      {label && (
        <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.12em] text-panel uppercase">
          {label}
        </span>
      )}
      <input type="hidden" name={name} value={value} />
      <div className="mb-1 flex flex-wrap items-center gap-1">
        {selected.map((s) => (
          <SelectedChip
            key={s.value}
            label={s.label}
            onRemove={() => setSelected((prev) => prev.filter((x) => x.value !== s.value))}
          />
        ))}
        <span className="font-mono text-[9px] text-muted">{selected.length}/10</span>
      </div>
      {atLimit ? (
        <p className="border border-ink bg-white px-3 py-2 font-mono text-[10px] text-muted">
          Maximum 10 companies selected.
        </p>
      ) : (
        <EntitySearch
          key={`company:${date}`}
          kind="company"
          date={date}
          placeholder={placeholder ?? "Add company (2–10)…"}
          onSelect={(o) => {
            setSelected((prev) => {
              if (prev.some((x) => x.value === o.value)) return prev;
              if (prev.length >= 10) return prev;
              return [...prev, o];
            });
          }}
        />
      )}
    </div>
  );
}

export function GraphSeedPicker({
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
          name="seed_type"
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
