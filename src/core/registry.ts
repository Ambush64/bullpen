import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { parse as parseYaml } from "yaml";
import { TASK_CLASSES } from "./brief.js";
import { packageRoot } from "../util/paths.js";

/** PLAN.md §4.3 — backend definition. */
export const BackendDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  binary: z.string().min(1),
  detect: z.string().min(1),
  /** Optional non-billable auth probe. Doctor only reads its exit code, never its output. */
  auth_check: z.string().min(1).optional(),
  transport: z.enum(["native", "acp"]),
  acp_agent: z.string().min(1).optional(),
  command: z.array(z.string().min(1)).min(1),
  prompt_via: z.enum(["arg", "stdin", "file"]),
  output: z.enum(["text", "json", "jsonl"]),
  cost_tier: z.enum(["free", "separate_pool", "paid", "local"]),
  trains_on_data: z.enum(["yes", "no", "maybe"]),
  models: z.object({
    default: z.string(),
    alternatives: z.array(z.string()).default([]),
  }),
  quota: z.object({
    kind: z.enum(["unknown", "requests_per_day", "rolling_window"]),
    cooldown_on: z.array(z.string()).default([]),
    cooldown_minutes: z.number().int().nonnegative().default(60),
  }),
  classes: z.array(z.enum(TASK_CLASSES)).default([]),
  notes: z.string().optional(),
});

export type BackendDefinition = z.infer<typeof BackendDefinitionSchema>;

export class RegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RegistryError";
  }
}

export function backendsDir(): string {
  const override = process.env.BULLPEN_BACKENDS_DIR;
  if (override && override.trim() !== "") {
    return path.resolve(override);
  }
  return path.join(packageRoot(), "backends");
}

const ACP_ID = /^acp:([A-Za-z0-9._-]+)$/;

/**
 * PLAN.md §5: `acp:<agent>` is a generic backend, so it is synthesized instead
 * of being a YAML file. acpx owns agent detection and auth.
 */
export function acpBackend(agent: string): BackendDefinition {
  if (!/^[A-Za-z0-9._-]+$/.test(agent)) {
    throw new RegistryError(`invalid ACP agent name "${agent}"`);
  }

  return {
    id: `acp:${agent}`,
    name: `ACP: ${agent}`,
    binary: "acpx",
    detect: "acpx --version",
    transport: "acp",
    acp_agent: agent,
    command: ["acpx", "--approve-all", agent, "exec", "{prompt}"],
    prompt_via: "arg",
    output: "text",
    cost_tier: "paid",
    trains_on_data: "maybe",
    models: { default: "cli-default", alternatives: [] },
    quota: {
      kind: "unknown",
      cooldown_on: ["429", "rate limit", "quota", "usage limit"],
      cooldown_minutes: 60,
    },
    classes: [...TASK_CLASSES],
    notes:
      "Synthesized ACP backend: acpx --approve-all <agent> exec '<prompt>'. Agent auth and cost depend on the agent.",
  };
}

async function loadBackendFile(filePath: string): Promise<BackendDefinition> {
  let text: string;
  try {
    text = await readFile(filePath, "utf8");
  } catch (error) {
    throw new RegistryError(`cannot read backend ${filePath}: ${String(error)}`);
  }

  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (error) {
    throw new RegistryError(`invalid YAML in ${filePath}: ${String(error)}`);
  }

  const parsed = BackendDefinitionSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new RegistryError(`invalid backend ${filePath}: ${details}`);
  }

  const expected = path.basename(filePath).replace(/\.ya?ml$/, "");
  if (parsed.data.id !== expected) {
    throw new RegistryError(
      `backend id "${parsed.data.id}" does not match file name "${expected}" (${filePath})`,
    );
  }

  return parsed.data;
}

export async function loadBackends(dir = backendsDir()): Promise<BackendDefinition[]> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch (error) {
    throw new RegistryError(`cannot read backends directory ${dir}: ${String(error)}`);
  }

  const files = entries
    .filter((entry) => entry.endsWith(".yaml") || entry.endsWith(".yml"))
    .sort();

  const backends: BackendDefinition[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const backend = await loadBackendFile(path.join(dir, file));
    if (seen.has(backend.id)) {
      throw new RegistryError(`duplicate backend id: ${backend.id}`);
    }
    seen.add(backend.id);
    backends.push(backend);
  }

  return backends;
}

export async function loadBackend(id: string, dir = backendsDir()): Promise<BackendDefinition> {
  const acp = ACP_ID.exec(id);
  if (acp?.[1]) {
    return acpBackend(acp[1]);
  }

  const backends = await loadBackends(dir);
  const backend = backends.find((entry) => entry.id === id);
  if (!backend) {
    const known = [...backends.map((entry) => entry.id), "acp:<agent>"].join(", ");
    throw new RegistryError(`unknown backend "${id}". Available: ${known}`);
  }
  return backend;
}
