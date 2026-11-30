import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  doctor,
  formatDoctorQuiet,
  formatDoctorTable,
} from "../../src/commands/doctor.js";
import { markUnhealthy, readState } from "../../src/core/state.js";
import { writeTestBackends } from "../helpers/backends.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

const NOW = new Date("2026-01-01T00:00:00.000Z");

let home: string;
let backendsDir: string;
let previousHome: string | undefined;
let previousBackends: string | undefined;

beforeEach(async () => {
  previousHome = process.env.BULLPEN_HOME;
  previousBackends = process.env.BULLPEN_BACKENDS_DIR;
  home = await makeTempDir("bullpen-home-");
  backendsDir = await makeTempDir("bullpen-backends-");
  process.env.BULLPEN_HOME = home;
  process.env.BULLPEN_BACKENDS_DIR = backendsDir;

  await writeTestBackends(backendsDir, [
    { id: "nodever", detect: "node --version" },
    { id: "missing", detect: "definitely-not-real-bullpen-binary --version" },
    { id: "authok", authCheck: "node -e process.exit(0)" },
    { id: "authbad", authCheck: "node -e process.exit(1)" },
  ]);
});

afterEach(async () => {
  await removeTempDir(backendsDir);
  await removeTempDir(home);
  if (previousHome === undefined) delete process.env.BULLPEN_HOME;
  else process.env.BULLPEN_HOME = previousHome;
  if (previousBackends === undefined) delete process.env.BULLPEN_BACKENDS_DIR;
  else process.env.BULLPEN_BACKENDS_DIR = previousBackends;
});

describe("doctor", () => {
  it("detects installed backends and runs safe auth probes", async () => {
    const report = await doctor({ now: NOW, ttlMs: 0 });
    const byId = new Map(report.results.map((result) => [result.id, result]));

    expect(report.cached).toBe(false);
    expect(byId.get("nodever")?.installed).toBe(true);
    expect(byId.get("nodever")?.version).toMatch(/^v?\d+\./);
    expect(byId.get("missing")?.installed).toBe(false);
    expect(byId.get("authok")?.auth).toBe("ok");
    expect(byId.get("authbad")?.auth).toBe("failed");
    expect(byId.get("authbad")?.unhealthy).toBe(true);

    const state = await readState();
    expect(state.backends.authbad?.unhealthy).toBe(true);
  });

  it("caches results for ten minutes", async () => {
    const first = await doctor({ now: NOW });
    const second = await doctor({ now: NOW });
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.checked_at).toBe(first.checked_at);
  });

  it("refreshes when asked", async () => {
    const first = await doctor({ now: NOW });
    const second = await doctor({
      now: new Date(NOW.getTime() + 1_000),
      refresh: true,
    });
    expect(second.cached).toBe(false);
    expect(second.checked_at).not.toBe(first.checked_at);
  });

  it("resets cooldown and unhealthy state before checking", async () => {
    await markUnhealthy("nodever", "manual");
    await doctor({ reset: true, now: NOW, ttlMs: 0 });

    const state = await readState();
    expect(state.backends.nodever).toBeUndefined();
  });

  it("formats a table and a quiet problem list", async () => {
    const report = await doctor({ now: NOW, ttlMs: 0 });
    expect(formatDoctorTable(report)).toContain("authbad");
    const quiet = formatDoctorQuiet(report);
    expect(quiet).toContain("missing: not installed");
    expect(quiet).toContain("authbad: auth failed");
  });
});
