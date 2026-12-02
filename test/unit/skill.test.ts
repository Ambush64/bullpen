import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { packageRoot } from "../../src/util/paths.js";

const read = (file: string): Promise<string> =>
  readFile(path.join(packageRoot(), file), "utf8");

// Every character of the skill is paid for on each later turn of the session.
describe("bullpen skill", () => {
  it("stays small enough to be worth loading", async () => {
    const skill = (await read("skills/bullpen/SKILL.md")).replace(/\r\n/g, "\n");

    expect(skill.length).toBeLessThan(3500);
  });

  it("delegates and lands in one command, without a brief file", async () => {
    const skill = await read("skills/bullpen/SKILL.md");

    expect(skill).toMatch(/^bullpen run --class \S+ --files \S+ --verify .+ --goal .+$/m);
    // Chaining `land latest` could pick another run.
    expect(skill).not.toContain("land latest");
  });

  // An extra turn would cost the tokens the advice is meant to protect.
  it("does not make the skill ask for a suggestion", async () => {
    expect(await read("skills/bullpen/SKILL.md")).not.toContain("bullpen suggest");
    expect(await read("commands/bullpen.md")).toContain("bullpen suggest");
  });

  it("says how to review a run and send work back", async () => {
    const skill = await read("skills/bullpen/SKILL.md");

    expect(skill).toContain("git diff HEAD...bullpen/<run-id>");
    expect(skill).toContain("bullpen revise <run-id> --feedback");
  });

  it("is what the slash command points to", async () => {
    const command = await read("commands/bullpen.md");

    expect(command).toContain("--goal");
    expect(command).not.toContain("report.json");
  });
});
