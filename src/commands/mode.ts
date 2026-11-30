import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveRepoRoot } from "../core/workspace.js";
import { bullpenHome } from "../util/paths.js";

export type ModeValue = "on" | "off";
export type ModeReading = ModeValue | "unset";

export interface ModeStatus {
  global: ModeReading;
  repo: ModeReading;
  effective: ModeValue;
  repoRoot?: string;
}

export interface ModeOptions {
  repo?: string;
  /** For `mode status`: also look at the current directory's repo. */
  detectRepo?: boolean;
}

export function globalModePath(): string {
  return path.join(bullpenHome(), "mode");
}

export function repoModePath(repoRoot: string): string {
  return path.join(repoRoot, ".bullpen", "mode");
}

async function readMode(file: string): Promise<ModeReading> {
  try {
    const value = (await readFile(file, "utf8")).trim().toLowerCase();
    return value === "on" || value === "off" ? value : "unset";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "unset";
    throw error;
  }
}

async function writeMode(file: string, value: ModeValue): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${value}\n`, "utf8");
}

async function findRepo(options: ModeOptions): Promise<string | undefined> {
  if (options.repo !== undefined) {
    return resolveRepoRoot(options.repo);
  }
  if (options.detectRepo) {
    try {
      return await resolveRepoRoot(process.cwd());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export async function getMode(options: ModeOptions = {}): Promise<ModeStatus> {
  const global = await readMode(globalModePath());
  const repoRoot = await findRepo(options);
  const repo = repoRoot ? await readMode(repoModePath(repoRoot)) : "unset";
  const effective: ModeValue =
    repo !== "unset" ? repo : global !== "unset" ? global : "off";

  return {
    global,
    repo,
    effective,
    ...(repoRoot !== undefined ? { repoRoot } : {}),
  };
}

export async function setMode(
  value: ModeValue,
  options: ModeOptions = {},
): Promise<ModeStatus> {
  const repoRoot = await findRepo(options);
  if (repoRoot !== undefined) {
    await writeMode(repoModePath(repoRoot), value);
  } else {
    await writeMode(globalModePath(), value);
  }
  return getMode(options);
}

export function formatMode(status: ModeStatus): string {
  const lines = [
    `global: ${status.global}`,
    `repo: ${status.repo}${status.repoRoot ? ` (${status.repoRoot})` : ""}`,
    `effective: ${status.effective}`,
  ];
  return lines.join("\n");
}
