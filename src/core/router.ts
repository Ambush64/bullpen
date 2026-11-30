import type { TaskClass } from "./brief.js";
import {
  loadBackend,
  loadBackends,
  type BackendDefinition,
} from "./registry.js";
import { isCoolingDown, readState, type BullpenState } from "./state.js";

/** PLAN.md §5 — default chains. The router truncates to MAX_BACKEND_HOPS. */
export const DEFAULT_CHAINS: Record<TaskClass, string[]> = {
  explore: ["agy", "opencode", "kilo", "local"],
  tests: ["opencode", "kilo", "openrouter-free", "local", "codex"],
  boilerplate: ["opencode", "kilo", "openrouter-free", "local", "codex"],
  docs: ["opencode", "kilo", "openrouter-free", "local", "codex"],
  refactor: ["opencode", "kilo", "codex", "kimi"],
  migration: ["opencode", "kilo", "codex", "kimi"],
  bugfix: ["codex", "opencode", "kimi"],
  review: ["codex", "kimi", "opencode"],
};

export const MAX_BACKEND_HOPS = 3;

export interface RouteContext {
  privacy: "normal" | "private";
  maxCostUsd: number;
}

export interface RouteSkip {
  id: string;
  reason: string;
}

export interface RoutePlan {
  candidates: BackendDefinition[];
  skipped: RouteSkip[];
}

export class RouteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RouteError";
  }
}

export interface PlanRouteOptions {
  /** "auto" (default) uses the chain; any other value pins one backend. */
  backend?: string;
  now?: Date;
  backends?: BackendDefinition[];
  state?: BullpenState;
  /** Test hook; production uses DEFAULT_CHAINS. */
  chains?: Partial<Record<TaskClass, string[]>>;
}

export function filterReason(
  backend: BackendDefinition,
  context: RouteContext,
): string | undefined {
  if (context.privacy === "private" && backend.trains_on_data !== "no") {
    return "privacy";
  }
  if (context.maxCostUsd === 0 && backend.cost_tier === "paid") {
    return "cost";
  }
  return undefined;
}

function stateReason(
  entry: BullpenState["backends"][string] | undefined,
  now: Date,
): string | undefined {
  if (isCoolingDown(entry, now)) {
    return `cooldown until ${entry?.cooldown_until}`;
  }
  if (entry?.unhealthy) {
    return `unhealthy: ${entry.reason ?? "unknown"}`;
  }
  return undefined;
}

/**
 * Selects the ordered backend candidates for one brief. Explicit backends are
 * still checked against privacy/cost and the cooldown state, but they do not
 * fall through to another backend.
 */
export async function planRoute(
  taskClass: TaskClass,
  context: RouteContext,
  options: PlanRouteOptions = {},
): Promise<RoutePlan> {
  const all = options.backends ?? (await loadBackends());
  const state = options.state ?? (await readState());
  const now = options.now ?? new Date();
  const requested = options.backend ?? "auto";

  if (requested !== "auto") {
    const backend =
      all.find((entry) => entry.id === requested) ??
      (requested.startsWith("acp:") ? await loadBackend(requested) : undefined);

    if (!backend) {
      const known = all.map((entry) => entry.id).join(", ") || "(none)";
      throw new RouteError(
        `unknown backend "${requested}". Available: ${known}, acp:<agent>`,
      );
    }

    const filtered = filterReason(backend, context);
    if (filtered === "privacy") {
      throw new RouteError(
        `backend ${backend.id} is excluded by privacy: private (trains_on_data: ${backend.trains_on_data})`,
      );
    }
    if (filtered === "cost") {
      throw new RouteError(
        `backend ${backend.id} is excluded by max_cost_usd: 0 (cost_tier: ${backend.cost_tier})`,
      );
    }

    const blocked = stateReason(state.backends[backend.id], now);
    if (blocked) {
      throw new RouteError(`backend ${backend.id} is unavailable: ${blocked}`);
    }

    return { candidates: [backend], skipped: [] };
  }

  const chain = options.chains?.[taskClass] ?? DEFAULT_CHAINS[taskClass];
  const candidates: BackendDefinition[] = [];
  const skipped: RouteSkip[] = [];
  const seen = new Set<string>();

  for (const id of chain) {
    if (seen.has(id)) continue;
    seen.add(id);

    const backend = all.find((entry) => entry.id === id);
    if (!backend) {
      skipped.push({ id, reason: "not available" });
      continue;
    }

    if (!backend.classes.includes(taskClass)) {
      skipped.push({ id, reason: "class" });
      continue;
    }

    const filtered = filterReason(backend, context);
    if (filtered) {
      skipped.push({ id, reason: filtered });
      continue;
    }

    const blocked = stateReason(state.backends[id], now);
    if (blocked) {
      skipped.push({ id, reason: blocked });
      continue;
    }

    candidates.push(backend);
    if (candidates.length >= MAX_BACKEND_HOPS) break;
  }

  return { candidates, skipped };
}
