import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadBackend, type BackendDefinition } from "../../src/core/registry.js";
import { runAcp } from "../../src/core/transports/acp.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

let cwd: string;

beforeEach(async () => {
  cwd = await makeTempDir("bullpen-acp-");
});

afterEach(async () => {
  await removeTempDir(cwd);
});

describe("ACP transport", () => {
  it("runs the synthesized acpx-style backend through the native runner", async () => {
    const acp = await loadBackend("acp:test");
    const fake = await loadBackend("fake");
    const backend = {
      ...acp,
      command: fake.command,
      output: "json" as const,
    } as BackendDefinition & { transport: "acp" };

    const result = await runAcp({
      backend,
      prompt: "hello from the acp test",
      cwd,
      timeoutMs: 15_000,
    });

    expect(result.process.exitCode).toBe(0);
    expect(result.events.length).toBeGreaterThan(0);
  });

  it("rejects a native backend", async () => {
    const fake = await loadBackend("fake");
    await expect(
      runAcp({
        backend: fake as BackendDefinition & { transport: "acp" },
        prompt: "no",
        cwd,
        timeoutMs: 1_000,
      }),
    ).rejects.toThrow(/not an ACP backend/);
  });
});
