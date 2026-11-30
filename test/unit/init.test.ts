import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatInit, init } from "../../src/commands/init.js";
import { makeRepo, removeTempDir } from "../helpers/repo.js";

let repo: string;

beforeEach(async () => {
  repo = await makeRepo();
});

afterEach(async () => {
  await removeTempDir(repo);
});

async function read(relative: string): Promise<string> {
  return readFile(path.join(repo, relative), "utf8");
}

describe("init", () => {
  it("installs the Claude skill, slash command and hook file", async () => {
    const result = await init({ target: "claude", repo });

    expect(result.created).toEqual(
      expect.arrayContaining([
        ".claude/skills/bullpen",
        ".claude/commands/bullpen.md",
        ".claude/hooks/bullpen-user-prompt-submit.sh",
      ]),
    );
    expect(result.notes.join(" ")).toContain("settings.json");
    expect(await read(".claude/skills/bullpen/SKILL.md")).toContain("name: bullpen");
    expect(await read(".claude/skills/bullpen/references/brief-template.md")).toContain(
      "timeout_sec",
    );
    expect(await read(".claude/commands/bullpen.md")).toContain("bullpen delegate");
    expect(await read(".claude/hooks/bullpen-user-prompt-submit.sh")).toContain(
      "UserPromptSubmit",
    );
  });

  it("is idempotent without --force", async () => {
    await init({ target: "claude", repo });
    const second = await init({ target: "claude", repo });

    expect(second.created).toEqual([]);
    expect(second.skipped).toEqual(
      expect.arrayContaining([
        ".claude/skills/bullpen",
        ".claude/commands/bullpen.md",
        ".claude/hooks/bullpen-user-prompt-submit.sh",
      ]),
    );
  });

  it("overwrites existing files with --force", async () => {
    await init({ target: "claude", repo });
    const forced = await init({ target: "claude", repo, force: true });

    expect(forced.updated).toEqual(
      expect.arrayContaining([
        ".claude/skills/bullpen",
        ".claude/commands/bullpen.md",
        ".claude/hooks/bullpen-user-prompt-submit.sh",
      ]),
    );
  });

  it("installs a Codex skill folder and one AGENTS.md block", async () => {
    const result = await init({ target: "codex", repo });

    expect(result.created).toEqual(
      expect.arrayContaining([".codex/skills/bullpen", "AGENTS.md"]),
    );
    expect(await read(".codex/skills/bullpen/SKILL.md")).toContain("name: bullpen");
    const agents = await read("AGENTS.md");
    expect(agents).toContain("<!-- bullpen:start -->");
    expect(agents).toContain(".codex/skills/bullpen/SKILL.md");
    expect(agents).toContain("<!-- bullpen:end -->");
  });

  it("does not duplicate the Codex AGENTS.md block", async () => {
    await init({ target: "codex", repo });
    const before = await read("AGENTS.md");
    const second = await init({ target: "codex", repo });

    expect(second.skipped).toContain("AGENTS.md (Bullpen block already present)");
    expect(await read("AGENTS.md")).toBe(before);
  });

  it("updates the AGENTS.md block with --force", async () => {
    await init({ target: "codex", repo });
    const forced = await init({ target: "codex", repo, force: true });

    expect(forced.updated).toContain("AGENTS.md");
    const agents = await read("AGENTS.md");
    expect(agents.match(/<!-- bullpen:start -->/g)).toHaveLength(1);
  });

  it("installs the OpenCode skill folder and AGENTS.md block", async () => {
    const result = await init({ target: "opencode", repo });

    expect(result.created).toEqual(
      expect.arrayContaining([".opencode/skills/bullpen", "AGENTS.md"]),
    );
    expect(await read(".opencode/skills/bullpen/SKILL.md")).toContain("name: bullpen");
    expect(await read("AGENTS.md")).toContain(".opencode/skills/bullpen/SKILL.md");
  });

  it("formats the result", async () => {
    const result = await init({ target: "claude", repo });
    const text = formatInit(result);
    expect(text).toContain("initialized claude in");
    expect(text).toContain("created:");
    expect(text).toContain("note:");
  });
});
