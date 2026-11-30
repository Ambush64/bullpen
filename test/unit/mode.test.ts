import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  formatMode,
  getMode,
  globalModePath,
  repoModePath,
  setMode,
} from "../../src/commands/mode.js";
import { makeRepo, makeTempDir, removeTempDir } from "../helpers/repo.js";

let home: string;
let repo: string;
let previousHome: string | undefined;

beforeEach(async () => {
  previousHome = process.env.BULLPEN_HOME;
  home = await makeTempDir("bullpen-home-");
  process.env.BULLPEN_HOME = home;
  repo = await makeRepo();
});

afterEach(async () => {
  await removeTempDir(repo);
  await removeTempDir(home);
  if (previousHome === undefined) delete process.env.BULLPEN_HOME;
  else process.env.BULLPEN_HOME = previousHome;
});

describe("mode", () => {
  it("defaults to off", async () => {
    const status = await getMode();
    expect(status.global).toBe("unset");
    expect(status.repo).toBe("unset");
    expect(status.effective).toBe("off");
  });

  it("writes global mode", async () => {
    const status = await setMode("on");
    expect(status.global).toBe("on");
    expect(status.effective).toBe("on");
    expect(globalModePath()).toContain(home);
  });

  it("lets a repository mode override the global value", async () => {
    await setMode("on");
    let status = await getMode({ repo });
    expect(status.effective).toBe("on");

    status = await setMode("off", { repo });
    expect(status.global).toBe("on");
    expect(status.repo).toBe("off");
    expect(status.effective).toBe("off");
    expect(repoModePath(repo)).toContain(".bullpen");
  });

  it("formats the three readings", async () => {
    const status = await setMode("on", { repo });
    const text = formatMode(status);
    expect(text).toContain("global: unset");
    expect(text).toContain("repo: on");
    expect(text).toContain("effective: on");
  });
});
