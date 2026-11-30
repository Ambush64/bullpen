import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export interface TestBackendOptions {
  id: string;
  /** Appended to the fake worker command; the fixture reads it as argv[3]. */
  behavior?: string;
  command?: string[];
  detect?: string;
  authCheck?: string;
  cost?: "free" | "separate_pool" | "paid" | "local";
  trains?: "yes" | "no" | "maybe";
  classes?: string[];
  cooldownMinutes?: number;
  output?: "text" | "json" | "jsonl";
  model?: string;
}

export function fakeCommand(behavior = "success"): string[] {
  return [
    "node",
    "{bullpen_root}/test/fixtures/fakebackend.mjs",
    "{prompt}",
    behavior,
  ];
}

export async function writeTestBackends(
  dir: string,
  backends: TestBackendOptions[],
): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const backend of backends) {
    const command = backend.command ?? fakeCommand(backend.behavior);
    const classes =
      backend.classes ??
      ["tests", "refactor", "boilerplate", "docs", "explore", "migration", "bugfix", "review"];
    const lines = [
      `id: ${backend.id}`,
      `name: Test ${backend.id}`,
      "binary: node",
      `detect: "${backend.detect ?? "node --version"}"`,
      ...(backend.authCheck !== undefined
        ? [`auth_check: '${backend.authCheck.replace(/'/g, "''")}'`]
        : []),
      "transport: native",
      `command: ${JSON.stringify(command)}`,
      "prompt_via: arg",
      `output: ${backend.output ?? "json"}`,
      `cost_tier: ${backend.cost ?? "free"}`,
      `trains_on_data: ${backend.trains ?? "no"}`,
      "models:",
      `  default: ${backend.model ?? "test-model"}`,
      "  alternatives: []",
      "quota:",
      "  kind: unknown",
      "  cooldown_on: []",
      `  cooldown_minutes: ${backend.cooldownMinutes ?? 0}`,
      `classes: [${classes.join(", ")}]`,
      "",
    ];
    await writeFile(path.join(dir, `${backend.id}.yaml`), lines.join("\n"), "utf8");
  }
}
