"use client";

import { useId, useState } from "react";
import { EyeOff, Lock, Mail, Phone, Unlock } from "lucide-react";

type Revealed = {
  account_no: string | null;
  pan: string | null;
  phone: string | null;
  email: string | null;
  jh_name: string | null;
  dob: string | null;
  acc_status: string | null;
  acc_category: string | null;
  acc_type: string | null;
  acc_subtype: string | null;
  bank_name: string | null;
  micr: string | null;
  ifsc: string | null;
  address_full: string | null;
  pin: string | null;
  has_email: boolean | null;
  has_phone: boolean | null;
  validation_flags: string | null;
};

type Props = {
  investorKey: string;
  isin: string;
  date?: string;
  sourceFile: string;
  sourceRow: number;
  accountSuffix: string | null;
  panReported: boolean | null;
};

const cell = "border-r border-b border-line p-[8px]";
const lab = "block font-mono text-[8px] uppercase text-muted";

function Field({ k, v }: { k: string; v: string | null }) {
  return (
    <div className={cell}>
      <span className={lab}>{k}</span>
      <strong className="font-mono text-[11px] break-all">{v || "not reported"}</strong>
    </div>
  );
}

function join(...values: Array<string | null>): string | null {
  const out = values.filter(Boolean).join(" / ");
  return out || null;
}

export function PiiReveal({
  investorKey,
  isin,
  date,
  sourceFile,
  sourceRow,
  accountSuffix,
  panReported,
}: Props) {
  const inputId = useId();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [data, setData] = useState<Revealed | null>(null);

  async function unlock(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/privacy/reveal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: investorKey, isin, date, password }),
        cache: "no-store",
      });
      const body = (await r.json().catch(() => ({}))) as {
        error?: string;
        rows?: Array<Revealed & { source_file: string; source_row: number }>;
      };
      if (!r.ok) {
        setError(body.error ?? `HTTP ${r.status}`);
        return;
      }
      const hit = (body.rows ?? []).find(
        (x) =>
          x.source_file === sourceFile && Number(x.source_row) === Number(sourceRow)
      );
      if (!hit) {
        setError("position not found in the store — rebuild the db and try again");
        return;
      }
      setData(hit);
      setPassword("");
      setOpen(false);
    } catch {
      setError("network error — is the desk still running?");
    } finally {
      setBusy(false);
    }
  }

  function hide() {
    setData(null);
    setPassword("");
    setError("");
    setOpen(false);
  }

  const statusCategory = data ? join(data.acc_status, data.acc_category) : null;
  const typeSubtype = data ? join(data.acc_type, data.acc_subtype) : null;
  const ifscMicr = data ? join(data.ifsc, data.micr) : null;

  return (
    <div className="mx-[19px] mb-[19px] border border-ink bg-[#e7e3d8] p-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <span className="font-mono text-[8px] tracking-[0.12em] text-muted">
            {data ? "UNLOCKED" : "RESTRICTED"}
          </span>
          <strong className="block text-[12px]">Sensitive position details</strong>
        </div>
        {data ? (
          <button
            type="button"
            onClick={hide}
            className="flex items-center gap-1 border border-ink bg-ink px-2 py-1 font-mono text-[9px] font-extrabold text-lime hover:bg-panel hover:text-ink"
          >
            <EyeOff size={12} /> HIDE
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setOpen((v) => !v);
              setError("");
            }}
            aria-expanded={open}
            className="flex items-center gap-1 border border-ink bg-panel px-2 py-1 font-mono text-[9px] font-extrabold hover:bg-lime"
          >
            <Lock size={12} /> {open ? "CANCEL" : "GATED"}
          </button>
        )}
      </div>

      {data ? (
        <>
          <div className="mt-2 grid grid-cols-2 border-t border-l border-line">
            <Field k="Account" v={data.account_no} />
            <Field k="PAN" v={data.pan} />
            <Field k="Email" v={data.email} />
            <Field k="Phone" v={data.phone} />
          </div>

          <h4 className="mt-3 border-b border-ink pb-1 font-mono text-[9px] font-extrabold tracking-[0.12em]">
            ACCOUNT PROFILE
          </h4>
          <div className="mt-1 grid grid-cols-2 border-t border-l border-line">
            <Field k="Second holder" v={data.jh_name} />
            <Field k="Date of birth" v={data.dob} />
            <Field k="Status / Category" v={statusCategory} />
            <Field k="Type / Subtype" v={typeSubtype} />
          </div>

          <h4 className="mt-3 border-b border-ink pb-1 font-mono text-[9px] font-extrabold tracking-[0.12em]">
            LOCATION AND BANK
          </h4>
          <div className="mt-1 grid grid-cols-2 border-t border-l border-line">
            <Field k="Location" v={data.address_full} />
            <Field k="Pincode" v={data.pin} />
            <Field k="Bank" v={data.bank_name} />
            <Field k="IFSC / MICR" v={ifscMicr} />
            <div className={cell}>
              <span className={lab}>Contact markers</span>
              <span className="flex gap-2">
                <Mail size={14} className={data.has_email ? "text-ink" : "text-line"} />
                <Phone size={14} className={data.has_phone ? "text-ink" : "text-line"} />
              </span>
            </div>
            <div className={cell}>
              <span className={lab}>Validation</span>
              <strong className="text-[11px] text-[#a12917]">
                {data.validation_flags || "clean"}
              </strong>
            </div>
          </div>

          <p className="mt-1 font-mono text-[8px]/[1.4] text-muted">
            Unlocked for this panel only · stays visible until you press HIDE or leave the page ·
            access is logged.
          </p>
        </>
      ) : open ? (
        <form onSubmit={unlock} className="mt-2">
          <label
            htmlFor={inputId}
            className="mb-1 block font-mono text-[8px] tracking-[0.12em] text-muted uppercase"
          >
            Password to reveal the full values
          </label>
          <div className="flex items-center gap-2 border-2 border-ink bg-panel px-2 focus-within:bg-white">
            <Unlock size={14} className="shrink-0 text-muted" aria-hidden />
            <input
              id={inputId}
              type="password"
              autoComplete="off"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="h-9 w-full bg-transparent font-mono text-[12px] font-bold outline-none placeholder:font-normal placeholder:text-muted"
            />
            <button
              type="submit"
              disabled={busy || !password}
              className="my-1 shrink-0 border border-ink bg-lime px-2.5 py-1.5 font-mono text-[9px] font-extrabold tracking-[0.08em] disabled:opacity-50"
            >
              {busy ? "CHECKING…" : "UNLOCK"}
            </button>
          </div>
          {error && (
            <p
              role="alert"
              className="mt-1.5 border border-ink bg-orange px-2 py-1 font-mono text-[9px] font-bold"
            >
              {error}
            </p>
          )}
        </form>
      ) : (
        <p className="mt-1 font-mono text-[8px]/[1.4] text-muted">
          Profile, account, contact, location and bank values are hidden in this UI — account
          ••••{accountSuffix ?? "••••"}, PAN {panReported ? "reported" : "not reported"}. Enter the
          password to reveal.
        </p>
      )}
    </div>
  );
}
