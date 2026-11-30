import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { bullpenHome } from "../util/paths.js";
import { withLock } from "./lock.js";

export const BackendStateSchema = z.object({
  cooldown_until: z.string().datetime().optional(),
  unhealthy: z.boolean().optional(),
  reason: z.string().optional(),
  updated_at: z.string().datetime().optional(),
});

export type BackendState = z.infer<typeof BackendStateSchema>;

export const StateSchema = z.object({
  version: z.literal(1).default(1),
  backends: z.record(z.string(), BackendStateSchema).default({}),
});

export type BullpenState = z.infer<typeof StateSchema>;

export function statePath(): string {
  return path.join(bullpenHome(), "state.json");
}

export async function readState(): Promise<BullpenState> {
  try {
    const raw = await readFile(statePath(), "utf8");
    return StateSchema.parse(JSON.parse(raw));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { version: 1, backends: {} };
    }
    throw new Error(`cannot read ${statePath()}: ${(error as Error).message}`);
  }
}

export async function writeState(state: BullpenState): Promise<void> {
  const target = statePath();
  const validated = StateSchema.parse(state);
  await mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
  await rename(temporary, target);
}

export async function updateBackendState(
  id: string,
  patch: Partial<BackendState>,
): Promise<BullpenState> {
  return withLock(
    "state",
    async () => {
      const state = await readState();
      state.backends[id] = {
        ...state.backends[id],
        ...patch,
        updated_at: new Date().toISOString(),
      };
      await writeState(state);
      return state;
    },
    { timeoutMs: 10_000, staleMs: 60_000 },
  );
}

export async function markCooldown(
  id: string,
  minutes: number,
  reason: string,
): Promise<BullpenState> {
  const until = new Date(Date.now() + Math.max(0, minutes) * 60_000).toISOString();
  return updateBackendState(id, { cooldown_until: until, reason });
}

export async function markUnhealthy(id: string, reason: string): Promise<BullpenState> {
  return updateBackendState(id, { unhealthy: true, reason });
}

export async function clearUnhealthy(id: string): Promise<BullpenState> {
  return updateBackendState(id, { unhealthy: false, reason: undefined });
}

export async function clearState(): Promise<void> {
  await withLock(
    "state",
    async () => {
      await writeState({ version: 1, backends: {} });
    },
    { timeoutMs: 10_000, staleMs: 60_000 },
  );
}

export function isCoolingDown(
  entry: BackendState | undefined,
  now: Date = new Date(),
): boolean {
  if (!entry?.cooldown_until) return false;
  const until = Date.parse(entry.cooldown_until);
  return Number.isFinite(until) && until > now.getTime();
}
