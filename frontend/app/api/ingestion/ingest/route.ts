import { randomUUID } from "node:crypto";
import { readJob, startJob } from "@/lib/jobs";

// One button, one command: `benpos ingest` parses new drops and rebuilds the
// db only when something was added. `process` / `builddb` stay available for
// forcing a half of it from the console.
type Step = "ingest" | "process" | "builddb";

const COMMON = ["--output", "processed", "--company-map", "company_map.csv"];

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    step?: Step;
    force?: boolean;
  };
  const step: Step = body.step === "process" || body.step === "builddb" ? body.step : "ingest";
  const jobId = randomUUID().slice(0, 8);

  if (step === "builddb") {
    startJob(jobId, "build-db", ["build-db", ...COMMON, "--wait", "120"]);
  } else if (step === "process") {
    const args = ["process", "--input", "data", ...COMMON, "--emit", "parquet"];
    if (body.force) args.push("--force");
    startJob(jobId, "process", args);
  } else {
    const args = [
      "ingest",
      "--input",
      "data",
      ...COMMON,
      "--ca-dir",
      "data/ca",
      "--emit",
      "parquet",
      "--wait",
      "120",
    ];
    if (body.force) args.push("--force");
    startJob(jobId, "ingest", args);
  }
  return Response.json({ jobId });
}

export async function GET(request: Request) {
  const job = new URL(request.url).searchParams.get("job") ?? "";
  if (!/^[0-9a-f-]{8}$/.test(job)) {
    return Response.json({ error: "unknown job" }, { status: 400 });
  }
  return Response.json(readJob(job));
}
