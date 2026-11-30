import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadBackend, loadBackends } from "../../src/core/registry.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

function backendYaml(id: string): string {
  return [
    `id: ${id}`,
    "name: Test Backend",
    "binary: node",
    'detect: "node --version"',
    "transport: native",
    'command: ["node", "--version"]',
    "prompt_via: arg",
    "output: text",
    "cost_tier: free",
    "trains_on_data: no",
    "models:",
    "  default: test-model",
    "quota:",
    "  kind: unknown",
    "classes: [tests]",
    "",
  ].join("\n");
}

describe("backend registry", () => {
  it("loads the shipped backends", async () => {
    const backends = await loadBackends();
    expect(backends.map((backend) => backend.id)).toEqual([
      "agy",
      "claude",
      "codex",
      "fake",
      "kilo",
      "kimi",
      "local",
      "opencode",
      "openrouter-free",
      "qwen",
      "vibe",
    ]);
    expect(backends.every((backend) => backend.classes.length > 0)).toBe(true);
  });

  it("loads a backend by id", async () => {
    const opencode = await loadBackend("opencode");
    expect(opencode.transport).toBe("native");
    expect(opencode.command[0]).toBe("opencode");
    expect(opencode.models.alternatives.length).toBeGreaterThan(0);
  });

  it("synthesizes acp:<agent> backends", async () => {
    const backend = await loadBackend("acp:kimi");
    expect(backend.id).toBe("acp:kimi");
    expect(backend.transport).toBe("acp");
    expect(backend.acp_agent).toBe("kimi");
    expect(backend.command).toEqual([
      "acpx",
      "--approve-all",
      "kimi",
      "exec",
      "{prompt}",
    ]);
  });

  it("rejects an unknown backend with the available ids", async () => {
    await expect(loadBackend("nope")).rejects.toThrow(/unknown backend "nope"/);
  });

  it("rejects an id that does not match its file name", async () => {
    const dir = await makeTempDir("bullpen-backends-");
    try {
      await writeFile(path.join(dir, "wrong.yaml"), backendYaml("other"), "utf8");
      await expect(loadBackends(dir)).rejects.toThrow(/does not match file name/);
    } finally {
      await removeTempDir(dir);
    }
  });

  it("rejects an invalid transport", async () => {
    const dir = await makeTempDir("bullpen-backends-");
    try {
      await writeFile(
        path.join(dir, "bad.yaml"),
        backendYaml("bad").replace("transport: native", "transport: telepathy"),
        "utf8",
      );
      await expect(loadBackends(dir)).rejects.toThrow(/invalid backend/);
    } finally {
      await removeTempDir(dir);
    }
  });
});
