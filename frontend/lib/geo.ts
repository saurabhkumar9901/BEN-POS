// State normalization: NSDL uses Census 2011 numeric codes (27 = Maharashtra,
// 24 = Gujarat, … + 36 Telangana / 37 Andhra Pradesh post-bifurcation — verified:
// code order correlates with CDSL volumes and all 37 codes resolve).
// CDSL perm_state is free text: case variants, abbreviations, typos, foreign
// cities and junk. Single source of truth -> embedded SQL CASE via normSql().
// Mapping data lives in state_map.json so the Python pipeline (build-db) can
// precompute the same normalized states for the screener table.

import stateMap from "./state_map.json";

export const UNKNOWN = "Unknown";
export const OUTSIDE = "Outside India";
export const OTHER = "Other";

export const CENSUS: Record<string, string> = stateMap.census;
// Keys are pre-cleaned: UPPER, no dots, single spaces, no edge punctuation.
const ALIASES: Record<string, string> = stateMap.aliases;

// Junk -> Unknown (pure numbers handled by regex, not listed).
const JUNK = new Set<string>(stateMap.junk);

// Recognized non-Indian locations -> Outside India (observed values + countries).
const FOREIGN = new Set<string>(stateMap.foreign);

const qlit = (s: string) => `'${s.replace(/'/g, "''")}'`;

function caseSql(col: string, entries: Record<string, string> | Set<string>, then: string): string {
  const keys = entries instanceof Set ? [...entries] : Object.keys(entries);
  const whens = keys
    .map((k) => {
      const v = entries instanceof Set ? then : (entries as Record<string, string>)[k];
      return `WHEN ${qlit(k)} THEN ${qlit(v)}`;
    })
    .join(" ");
  return whens;
}

/** SQL expression -> canonical state name. col = state_code, depo = depository. */
export function normSql(col = "state_code", depo = "depository"): string {
  const clean = `UPPER(REGEXP_REPLACE(REPLACE(TRIM(${col}, ' .,'), '.', ''), '\\s+', ' ', 'g'))`;
  const numCases = Object.entries(CENSUS)
    .map(([k, v]) => `WHEN ${qlit(k)} THEN ${qlit(v)}`)
    .join(" ");
  const aliasCases = caseSql(col, ALIASES, "");
  const junkList = [...JUNK].map(qlit).join(", ");
  const foreignList = [...FOREIGN].map(qlit).join(", ");
  return (
    `(CASE WHEN ${depo} = 'nsdl' THEN ` +
    `(CASE TRIM(${col}) ${numCases} ELSE ${qlit(UNKNOWN)} END) ` +
    `WHEN ${clean} IN (${junkList}) OR ${clean} ~ '^[0-9]+$' THEN ${qlit(UNKNOWN)} ` +
    `WHEN ${clean} IN (${foreignList}) THEN ${qlit(OUTSIDE)} ` +
    `ELSE COALESCE((CASE ${clean} ${aliasCases} END), ${qlit(OTHER)}) END)`
  );
}

export const CANONICAL_STATES = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jammu and Kashmir",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Ladakh",
  "Lakshadweep",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Puducherry",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
  "Andaman and Nicobar Islands",
  "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  OUTSIDE,
  UNKNOWN,
  OTHER,
];
