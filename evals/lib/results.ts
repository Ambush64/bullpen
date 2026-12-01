import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RunRecord } from "./run.js";

export interface RunMeta {
  model: string;
  worker: string;
  /** Absent for the direct flow, so earlier results still resume. */
  flow?: "review";
  repeat: number;
  real: boolean;
  effort: string;
  /** `claude --version`, so an app update is not mixed into a batch. */
  claude: string;
  max_budget_usd: number | null;
  started: string;
}

export interface Results {
  meta: RunMeta;
  records: RunRecord[];
  append(record: RunRecord): Promise<void>;
}

/** Fields that must match, so unlike runs are never mixed in one table. */
const COMPARED = [
  "model",
  "worker",
  "flow",
  "repeat",
  "real",
  "effort",
  "claude",
  "max_budget_usd",
] as const;

function parseRecords(raw: string): RunRecord[] {
  return raw.split(/\r?\n/).flatMap((line) => {
    try {
      const record = JSON.parse(line) as RunRecord;
      return record.task && record.arm ? [record] : [];
    } catch {
      // An interrupted write; that run will be repeated.
      return [];
    }
  });
}

/** Reads a finished or interrupted batch without changing it. */
export async function readResults(dir: string): Promise<{ meta: RunMeta; records: RunRecord[] }> {
  const metaPath = path.join(dir, "meta.json");
  const resultsPath = path.join(dir, "results.jsonl");
  if (!existsSync(metaPath) || !existsSync(resultsPath)) {
    throw new Error(`no eval results in ${dir}`);
  }
  return {
    meta: JSON.parse(await readFile(metaPath, "utf8")) as RunMeta,
    records: parseRecords(await readFile(resultsPath, "utf8")),
  };
}

export async function openResults(dir: string, meta: RunMeta, resume: boolean): Promise<Results> {
  const metaPath = path.join(dir, "meta.json");
  const resultsPath = path.join(dir, "results.jsonl");
  let stored = meta;
  let records: RunRecord[] = [];

  if (resume) {
    if (!existsSync(metaPath)) throw new Error(`nothing to resume in ${dir}`);
    stored = JSON.parse(await readFile(metaPath, "utf8")) as RunMeta;
    for (const field of COMPARED) {
      if (stored[field] !== meta[field]) {
        throw new Error(
          `cannot resume: ${field} was ${String(stored[field])}, now ${String(meta[field])}`,
        );
      }
    }
    const raw = existsSync(resultsPath) ? await readFile(resultsPath, "utf8") : "";
    records = parseRecords(raw);
    // Keep the next record off a half-written line.
    if (raw !== "" && !raw.endsWith("\n")) await appendFile(resultsPath, "\n");
  } else {
    if (existsSync(metaPath) || existsSync(resultsPath)) {
      throw new Error(`${dir} already has results; use --resume or another --out`);
    }
    await mkdir(dir, { recursive: true });
    await writeFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`, "utf8");
  }

  return {
    meta: stored,
    records,
    async append(record) {
      await appendFile(resultsPath, `${JSON.stringify(record)}\n`, "utf8");
      records.push(record);
    },
  };
}
