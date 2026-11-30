import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BackendDefinition } from "../core/registry.js";
import { loadBackends } from "../core/registry.js";
import { runProcess } from "../core/runner.js";
import { clearState, markUnhealthy, readState } from "../core/state.js";
import { bullpenHome } from "../util/paths.js";

export type DoctorAuth = "ok" | "failed" | "skipped";

export interface DoctorResult {
  id: string;
  name: string;
  installed: boolean;
  version: string;
  auth: DoctorAuth;
  error?: string;
  cooldown_until?: string;
  unhealthy: boolean;
  checked_at: string;
}

export interface DoctorReport {
  checked_at: string;
  cached: boolean;
  results: DoctorResult[];
}

export interface DoctorOptions {
  quiet?: boolean;
  json?: boolean;
  refresh?: boolean;
  reset?: boolean;
  /** Test hooks. */
  now?: Date;
  ttlMs?: number;
}

const CACHE_TTL_MS = 10 * 60_000;

export function doctorCachePath(): string {
  return path.join(bullpenHome(), "doctor.json");
}

interface DoctorCache {
  checked_at: string;
  results: DoctorResult[];
}

async function readCache(): Promise<DoctorCache | undefined> {
  try {
    const raw = await readFile(doctorCachePath(), "utf8");
    const parsed = JSON.parse(raw) as DoctorCache;
    if (typeof parsed.checked_at !== "string" || !Array.isArray(parsed.results)) {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

async function writeCache(cache: DoctorCache): Promise<void> {
  await mkdir(path.dirname(doctorCachePath()), { recursive: true });
  await writeFile(doctorCachePath(), `${JSON.stringify(cache, null, 2)}\n`, "utf8");
}

function firstLine(text: string): string {
  return (
    text
      .replace(/\r\n/g, "\n")
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean) ?? ""
  ).slice(0, 120);
}

async function detectBackend(
  backend: BackendDefinition,
): Promise<{ installed: boolean; version: string; error?: string }> {
  const result = await runProcess(backend.detect, [], {
    cwd: process.cwd(),
    timeoutMs: 10_000,
    shell: true,
    maxOutputBytes: 64 * 1024,
  });

  if (result.spawnError) {
    return { installed: false, version: "", error: result.spawnError };
  }

  const version = firstLine(result.stdout);
  if (result.exitCode !== 0 || result.timedOut) {
    return {
      installed: false,
      version,
      error: firstLine(result.stderr) || `exit ${result.exitCode ?? "unknown"}`,
    };
  }

  return { installed: true, version };
}

/**
 * Auth probes are non-billable commands. Doctor reads only the exit code and
 * never stores or prints their output, because it may contain account details.
 */
async function checkAuth(backend: BackendDefinition): Promise<DoctorAuth> {
  if (!backend.auth_check) return "skipped";

  const result = await runProcess(backend.auth_check, [], {
    cwd: process.cwd(),
    timeoutMs: 15_000,
    shell: true,
    maxOutputBytes: 64 * 1024,
  });

  return !result.spawnError && !result.timedOut && result.exitCode === 0 ? "ok" : "failed";
}

export async function doctor(options: DoctorOptions = {}): Promise<DoctorReport> {
  const now = options.now ?? new Date();
  const ttl = options.ttlMs ?? CACHE_TTL_MS;

  if (options.reset) {
    await clearState();
  }

  const cache =
    !options.refresh && !options.reset ? await readCache() : undefined;
  if (cache) {
    const age = now.getTime() - Date.parse(cache.checked_at);
    if (Number.isFinite(age) && age >= 0 && age < ttl) {
      return { checked_at: cache.checked_at, cached: true, results: cache.results };
    }
  }

  const backends = await loadBackends();
  const state = await readState();
  const results: DoctorResult[] = [];

  for (const backend of backends) {
    const detected = await detectBackend(backend);
    const auth = detected.installed ? await checkAuth(backend) : "skipped";

    if (auth === "failed") {
      await markUnhealthy(backend.id, "auth check failed").catch(() => {
        // Doctor still reports the failure even if state cannot be written.
      });
    }

    const entry = state.backends[backend.id];
    results.push({
      id: backend.id,
      name: backend.name,
      installed: detected.installed,
      version: detected.version,
      auth,
      ...(detected.error !== undefined ? { error: detected.error } : {}),
      ...(entry?.cooldown_until !== undefined
        ? { cooldown_until: entry.cooldown_until }
        : {}),
      unhealthy: auth === "failed" ? true : (entry?.unhealthy ?? false),
      checked_at: now.toISOString(),
    });
  }

  const report: DoctorReport = {
    checked_at: now.toISOString(),
    cached: false,
    results,
  };
  await writeCache({ checked_at: report.checked_at, results });
  return report;
}

function pad(value: string, width: number): string {
  return value.length >= width ? value : value + " ".repeat(width - value.length);
}

export function formatDoctorTable(report: DoctorReport): string {
  const header = ["ID", "INSTALLED", "VERSION", "AUTH", "COOLDOWN", "STATE"];
  const body = report.results.map((result) => [
    result.id,
    result.installed ? "yes" : "no",
    result.version || "-",
    result.auth,
    result.cooldown_until ?? "-",
    result.unhealthy ? "unhealthy" : "ok",
  ]);

  const widths = header.map((title, index) =>
    Math.max(title.length, ...body.map((cells) => (cells[index] ?? "").length)),
  );

  return [
    header.map((title, index) => pad(title, widths[index] ?? title.length)).join("  "),
    ...body.map((cells) =>
      cells.map((cell, index) => pad(cell, widths[index] ?? cell.length)).join("  "),
    ),
  ].join("\n");
}

export function formatDoctorQuiet(report: DoctorReport): string {
  const problems = report.results.filter((result) => {
    if (!result.installed) return true;
    if (result.auth === "failed") return true;
    if (result.unhealthy) return true;
    if (result.cooldown_until && Date.parse(result.cooldown_until) > Date.now()) return true;
    return false;
  });

  if (problems.length === 0) {
    return `all ${report.results.length} backends healthy${report.cached ? " (cached)" : ""}`;
  }

  return problems
    .map((result) => {
      if (!result.installed) {
        return `${result.id}: not installed${result.error ? ` (${result.error})` : ""}`;
      }
      if (result.auth === "failed") return `${result.id}: auth failed`;
      if (result.unhealthy) return `${result.id}: unhealthy`;
      return `${result.id}: cooling down until ${result.cooldown_until}`;
    })
    .join("\n");
}
