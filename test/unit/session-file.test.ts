import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findSessionFile, sessionId } from "../../src/core/measure/session-file.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await makeTempDir("bullpen-config-");
  file = path.join(dir, "projects", "some-project", "abc.jsonl");
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, "", "utf8");
});

afterEach(async () => {
  await removeTempDir(dir);
});

const env = () => ({ CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_SESSION_ID: "abc" });

describe("session file", () => {
  it("finds the current Claude session by its id", async () => {
    expect(await findSessionFile(undefined, env())).toBe(file);
  });

  it("prefers an explicit path", async () => {
    expect(await findSessionFile(file, {})).toBe(file);
  });

  it("returns nothing without an id or a matching file", async () => {
    expect(await findSessionFile(undefined, { CLAUDE_CONFIG_DIR: dir })).toBeUndefined();
    expect(
      await findSessionFile(undefined, { ...env(), CLAUDE_CODE_SESSION_ID: "nope" }),
    ).toBeUndefined();
  });

  it("returns nothing when there is no projects directory", async () => {
    const empty = { ...env(), CLAUDE_CONFIG_DIR: path.join(dir, "absent") };
    expect(await findSessionFile(undefined, empty)).toBeUndefined();
  });

  it("rejects an explicit path that does not exist", async () => {
    await expect(findSessionFile(path.join(dir, "missing.jsonl"), {})).rejects.toThrow(
      "session file not found",
    );
  });

  it("derives the session id from a path or the environment", () => {
    expect(sessionId(file, {})).toBe("abc");
    expect(sessionId(undefined, env())).toBe("abc");
    expect(sessionId(undefined, {})).toBeUndefined();
  });
});
