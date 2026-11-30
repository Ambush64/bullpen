import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearState,
  clearUnhealthy,
  isCoolingDown,
  markCooldown,
  markUnhealthy,
  readState,
  statePath,
} from "../../src/core/state.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

let home: string;
let previousHome: string | undefined;

beforeEach(async () => {
  previousHome = process.env.BULLPEN_HOME;
  home = await makeTempDir("bullpen-home-");
  process.env.BULLPEN_HOME = home;
});

afterEach(async () => {
  await removeTempDir(home);
  if (previousHome === undefined) delete process.env.BULLPEN_HOME;
  else process.env.BULLPEN_HOME = previousHome;
});

describe("backend state", () => {
  it("returns an empty state when state.json does not exist", async () => {
    await expect(readState()).resolves.toEqual({ version: 1, backends: {} });
    expect(statePath()).toContain(home);
  });

  it("records and expires a cooldown", async () => {
    await markCooldown("opencode", 60, "rate limited");
    const state = await readState();
    const entry = state.backends.opencode;

    expect(entry?.reason).toBe("rate limited");
    expect(entry?.cooldown_until).toBeDefined();
    expect(isCoolingDown(entry)).toBe(true);
    expect(isCoolingDown(entry, new Date(Date.now() + 61 * 60_000))).toBe(false);
  });

  it("marks a backend unhealthy and clears it", async () => {
    await markUnhealthy("kilo", "auth failed");
    let state = await readState();
    expect(state.backends.kilo?.unhealthy).toBe(true);
    expect(state.backends.kilo?.reason).toBe("auth failed");

    await clearUnhealthy("kilo");
    state = await readState();
    expect(state.backends.kilo?.unhealthy).toBe(false);
    expect(state.backends.kilo?.reason).toBeUndefined();
  });

  it("clears all backend state", async () => {
    await markCooldown("opencode", 60, "rate limited");
    await markUnhealthy("kilo", "auth failed");
    await clearState();
    await expect(readState()).resolves.toEqual({ version: 1, backends: {} });
  });
});
