import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_CHAINS,
  MAX_BACKEND_HOPS,
  planRoute,
  RouteError,
} from "../../src/core/router.js";
import { loadBackends } from "../../src/core/registry.js";
import type { BullpenState } from "../../src/core/state.js";
import { writeTestBackends } from "../helpers/backends.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

const NOW = new Date("2026-01-01T00:00:00.000Z");

function emptyState(): BullpenState {
  return { version: 1, backends: {} };
}

describe("router", () => {
  it("uses the task-class chain and caps it at three hops", async () => {
    const backends = await loadBackends();
    const plan = await planRoute(
      "tests",
      { privacy: "normal", maxCostUsd: 0 },
      { backends, state: emptyState(), now: NOW },
    );

    expect(DEFAULT_CHAINS.tests[0]).toBe("opencode");
    expect(plan.candidates.map((backend) => backend.id)).toEqual([
      "opencode",
      "kilo",
      "openrouter-free",
    ]);
    expect(plan.candidates).toHaveLength(MAX_BACKEND_HOPS);
  });

  it("excludes backends that train on private data", async () => {
    const backends = await loadBackends();
    const plan = await planRoute(
      "tests",
      { privacy: "private", maxCostUsd: 0 },
      { backends, state: emptyState(), now: NOW },
    );

    expect(plan.candidates.map((backend) => backend.id)).toEqual(["local"]);
    expect(plan.skipped).toEqual(
      expect.arrayContaining([
        { id: "opencode", reason: "privacy" },
        { id: "kilo", reason: "privacy" },
      ]),
    );
  });

  it("excludes paid backends when max_cost_usd is zero", async () => {
    const backends = await loadBackends();
    const plan = await planRoute(
      "bugfix",
      { privacy: "normal", maxCostUsd: 0 },
      { backends, state: emptyState(), now: NOW },
    );

    expect(plan.candidates.map((backend) => backend.id)).toEqual(["codex", "opencode"]);
    expect(plan.skipped).toContainEqual({ id: "kimi", reason: "cost" });
  });

  it("uses the review chain in order", async () => {
    const backends = await loadBackends();
    const plan = await planRoute(
      "review",
      { privacy: "normal", maxCostUsd: 1 },
      { backends, state: emptyState(), now: NOW },
    );

    expect(plan.candidates.map((backend) => backend.id)).toEqual([
      "codex",
      "kimi",
      "opencode",
    ]);
  });

  it("skips a backend that is cooling down", async () => {
    const backends = await loadBackends();
    const state = emptyState();
    state.backends.opencode = { cooldown_until: "2026-01-01T01:00:00.000Z" };

    const plan = await planRoute(
      "tests",
      { privacy: "normal", maxCostUsd: 0 },
      { backends, state, now: NOW },
    );

    expect(plan.candidates.map((backend) => backend.id)).toEqual([
      "kilo",
      "openrouter-free",
      "local",
    ]);
    expect(plan.skipped).toContainEqual({
      id: "opencode",
      reason: "cooldown until 2026-01-01T01:00:00.000Z",
    });
  });

  it("skips a backend marked unhealthy", async () => {
    const backends = await loadBackends();
    const state = emptyState();
    state.backends.kilo = { unhealthy: true, reason: "auth check failed" };

    const plan = await planRoute(
      "tests",
      { privacy: "normal", maxCostUsd: 0 },
      { backends, state, now: NOW },
    );

    expect(plan.candidates.map((backend) => backend.id)).toEqual([
      "opencode",
      "openrouter-free",
      "local",
    ]);
    expect(plan.skipped).toContainEqual({
      id: "kilo",
      reason: "unhealthy: auth check failed",
    });
  });

  it("honors an explicit backend without falling through", async () => {
    const backends = await loadBackends();
    const plan = await planRoute(
      "tests",
      { privacy: "normal", maxCostUsd: 0 },
      { backends, state: emptyState(), now: NOW, backend: "kilo" },
    );

    expect(plan.candidates.map((backend) => backend.id)).toEqual(["kilo"]);
  });

  it("rejects an explicit backend that violates privacy or cost", async () => {
    const backends = await loadBackends();
    await expect(
      planRoute(
        "tests",
        { privacy: "private", maxCostUsd: 0 },
        { backends, state: emptyState(), now: NOW, backend: "opencode" },
      ),
    ).rejects.toThrow(/privacy: private/);

    await expect(
      planRoute(
        "refactor",
        { privacy: "normal", maxCostUsd: 0 },
        { backends, state: emptyState(), now: NOW, backend: "kimi" },
      ),
    ).rejects.toThrow(/max_cost_usd: 0/);
  });

  it("rejects an explicit backend that is cooling down", async () => {
    const backends = await loadBackends();
    const state = emptyState();
    state.backends.opencode = { cooldown_until: "2026-01-01T01:00:00.000Z" };

    await expect(
      planRoute(
        "tests",
        { privacy: "normal", maxCostUsd: 0 },
        { backends, state, now: NOW, backend: "opencode" },
      ),
    ).rejects.toThrow(/cooling down|unavailable/);
  });

  it("synthesizes an explicit acp:<agent> backend", async () => {
    const backends = await loadBackends();
    const plan = await planRoute(
      "tests",
      { privacy: "normal", maxCostUsd: 1 },
      { backends, state: emptyState(), now: NOW, backend: "acp:kimi" },
    );

    expect(plan.candidates).toHaveLength(1);
    expect(plan.candidates[0]?.transport).toBe("acp");
    expect(plan.candidates[0]?.acp_agent).toBe("kimi");
  });

  it("skips a chain entry whose class list does not match", async () => {
    const dir = await makeTempDir("bullpen-backends-");
    try {
      await writeTestBackends(dir, [{ id: "a", classes: ["review"] }]);
      const backends = await loadBackends(dir);
      const plan = await planRoute(
        "tests",
        { privacy: "normal", maxCostUsd: 0 },
        { backends, state: emptyState(), now: NOW, chains: { tests: ["a"] } },
      );

      expect(plan.candidates).toEqual([]);
      expect(plan.skipped).toContainEqual({ id: "a", reason: "class" });
    } finally {
      await removeTempDir(dir);
    }
  });

  it("rejects an unknown explicit backend", async () => {
    const backends = await loadBackends();
    await expect(
      planRoute(
        "tests",
        { privacy: "normal", maxCostUsd: 0 },
        { backends, state: emptyState(), now: NOW, backend: "nope" },
      ),
    ).rejects.toBeInstanceOf(RouteError);
  });
});
