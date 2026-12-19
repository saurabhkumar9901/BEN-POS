"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { EntitySearch } from "@/components/networks/pickers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Method = "POST" | "PATCH" | "DELETE";

async function requestWatchlist(
  method: Method,
  action: string,
  payload: Record<string, string> = {}
): Promise<void> {
  const res = await fetch("/api/watchlists", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...payload }),
  });
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    /* ignore non-JSON error body */
  }
  if (!res.ok) {
    throw new Error(typeof data.error === "string" ? data.error : "Watchlist request failed");
  }
}

function ErrorText({ children }: { children: string | null }) {
  if (!children) return null;
  return <span className="block font-mono text-[9px] text-[#a12917]">{children}</span>;
}

export function WatchlistToggleButton({
  kind,
  value,
  initialWatched,
}: {
  kind: "company" | "investor";
  value: string;
  initialWatched: boolean;
}) {
  const router = useRouter();
  const [watched, setWatched] = useState(initialWatched);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      if (watched) {
        await requestWatchlist(
          "DELETE",
          kind === "company" ? "remove-company" : "remove-investor",
          kind === "company" ? { isin: value } : { investor_key: value }
        );
        setWatched(false);
      } else {
        await requestWatchlist(
          "POST",
          kind === "company" ? "add-company" : "add-investor",
          kind === "company" ? { isin: value } : { investor_key: value }
        );
        setWatched(true);
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Watchlist request failed");
    } finally {
      setPending(false);
    }
  };

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={toggle}
        disabled={pending}
        aria-pressed={watched}
        title={watched ? "Remove from watchlist" : "Add to watchlist"}
        className="inline-flex h-9 cursor-pointer items-center border-2 border-ink bg-panel px-3 font-mono text-[10px] font-extrabold uppercase hover:bg-lime disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? "Saving…" : watched ? "Watching ✓" : "Watchlist +"}
      </button>
      {error && (
        <span className="max-w-[220px] font-mono text-[9px] leading-tight text-[#a12917]">
          {error}
        </span>
      )}
    </span>
  );
}

export function WatchlistAddPicker({
  kind,
  date,
  action,
  extra,
  label,
  placeholder,
}: {
  kind: "company" | "investor";
  date: string;
  action: "add-company" | "add-investor" | "add-group-member";
  extra?: Record<string, string>;
  label?: string;
  placeholder?: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async (option: { value: string }) => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await requestWatchlist("POST", action, {
        ...(extra ?? {}),
        [kind === "company" ? "isin" : "investor_key"]: option.value,
      });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Watchlist request failed");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="min-w-[280px] flex-1">
      {label && (
        <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.12em] text-panel uppercase">
          {label}
        </span>
      )}
      <EntitySearch
        key={`${kind}:${date}:${action}`}
        kind={kind}
        date={date}
        placeholder={
          placeholder ??
          (kind === "company" ? "Search company or ISIN to add…" : "Search investor or key to add…")
        }
        onSelect={(o) => {
          void add(o);
        }}
      />
      {pending && <span className="mt-1 block font-mono text-[9px] text-panel">Adding…</span>}
      {error && (
        <span className="mt-1 block font-mono text-[9px] text-orange">{error}</span>
      )}
    </div>
  );
}

export function WatchlistRemoveButton({
  action,
  payload,
  label = "Remove",
  confirmText,
  ariaLabel,
  tone = "default",
}: {
  action: "remove-company" | "remove-investor" | "remove-group-member" | "delete-group";
  payload: Record<string, string>;
  label?: string;
  confirmText?: string;
  ariaLabel?: string;
  tone?: "default" | "danger";
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    if (pending) return;
    if (confirmText && !window.confirm(confirmText)) return;
    setPending(true);
    setError(null);
    try {
      await requestWatchlist("DELETE", action, payload);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Watchlist request failed");
    } finally {
      setPending(false);
    }
  };

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={() => void run()}
        disabled={pending}
        aria-label={ariaLabel ?? label}
        className={`inline-flex h-7 cursor-pointer items-center border border-ink bg-panel px-2 font-mono text-[9px] font-bold uppercase hover:text-ink disabled:cursor-not-allowed disabled:opacity-50 ${
          tone === "danger" ? "hover:bg-pink" : "hover:bg-lime"
        }`}
      >
        {pending ? "…" : label}
      </button>
      <ErrorText>{error}</ErrorText>
    </span>
  );
}

export function WatchlistCreateGroupForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError("group name is required");
      return;
    }
    setPending(true);
    setError(null);
    try {
      await requestWatchlist("POST", "create-group", { name: trimmed });
      setName("");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Watchlist request failed");
    } finally {
      setPending(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-2 border border-ink bg-ink p-[10px]">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-[260px] flex-1">
          <span className="mb-1 block font-mono text-[8px] font-bold tracking-[0.12em] text-panel uppercase">
            New investor group
          </span>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            placeholder="Group name (e.g. Long-only funds)"
          />
        </label>
        <Button type="submit" variant="danger" disabled={pending}>
          {pending ? "Creating…" : "Create group"}
        </Button>
      </div>
      {error && <span className="block font-mono text-[9px] text-orange">{error}</span>}
    </form>
  );
}

export function WatchlistRenameGroupForm({
  groupId,
  initialName,
}: {
  groupId: string;
  initialName: string;
}) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError("group name is required");
      return;
    }
    setPending(true);
    setError(null);
    try {
      await requestWatchlist("PATCH", "rename-group", { group_id: groupId, name: trimmed });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Watchlist request failed");
    } finally {
      setPending(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          aria-label="Group name"
          className="w-[240px]"
        />
        <Button type="submit" variant="secondary" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Rename"}
        </Button>
      </div>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}
