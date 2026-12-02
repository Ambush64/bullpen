import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadTasks } from "../../evals/lib/tasks.js";
import { formatSuggestion, suggest } from "../../src/commands/suggest.js";
import { assess } from "../../src/core/suggest.js";
import { packageRoot } from "../../src/util/paths.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

let outer: string;
let repo: string;

async function source(file: string, lines: number): Promise<void> {
  const target = path.join(repo, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, "const a = 1;\n".repeat(lines), "utf8");
}

beforeEach(async () => {
  outer = await makeTempDir("bullpen-suggest-");
  repo = path.join(outer, "repo");
  await mkdir(repo);
  await writeFile(path.join(repo, "package.json"), '{"scripts":{"test":"node --test"}}');
});

afterEach(async () => {
  await removeTempDir(outer);
});

const ask = (task: string, extra: Record<string, unknown> = {}) =>
  suggest({ task, repo, ...extra });

describe("suggest: size", () => {
  it("delegates tests for a module that needs about 100 lines", async () => {
    await source("src/shipping.js", 20);

    const result = await ask("Write tests for `src/shipping.js` in test/shipping.test.js.");

    expect(result).toMatchObject({ verdict: "delegate", class: "tests", expectedLines: 100 });
    expect(result.command).toBe(
      'bullpen run --class tests --files test/shipping.test.js --verify "npm test" --goal "<2-5 sentences>"',
    );
  });

  it("keeps a tiny task, and calls the middle borderline", async () => {
    await source("src/tiny.js", 6);
    await source("src/middle.js", 14);

    const tiny = await ask("Write tests for src/tiny.js");
    const middle = await ask("Write tests for src/middle.js");

    expect(tiny.verdict).toBe("self");
    expect(tiny.reasons.join(" ")).not.toContain("borderline");
    expect(middle.verdict).toBe("self");
    expect(middle.reasons.join(" ")).toContain("borderline");
    expect(tiny.command).toBeUndefined();
  });

  it("expects less new code from docs than from tests", async () => {
    await source("src/a.js", 120);

    const result = await ask("Add JSDoc comments to src/a.js");

    expect(result).toMatchObject({ class: "docs", expectedLines: 60, verdict: "self" });
  });

  it("trusts a line count given in the text", async () => {
    const result = await ask("Scaffold a CLI module, about 250 lines.");

    expect(result).toMatchObject({ expectedLines: 250, verdict: "delegate" });
  });

  it("delegates reading many files", async () => {
    for (const name of ["a", "b", "c", "d", "e"]) await source(`src/${name}.js`, 10);

    const result = await ask("Find all usages of the logger in src/");

    expect(result).toMatchObject({ class: "explore", verdict: "delegate" });
    expect(result.sourceFiles).toHaveLength(5);
  });

  it("is unsure without anything to size the task by", async () => {
    const result = await ask("Write tests for the parser.");

    expect(result.verdict).toBe("unsure");
    expect(result.reasons.join(" ")).toContain("name the files");
  });

  it("is unsure when the kind of task is unclear", async () => {
    await source("src/a.js", 200);

    expect((await ask("Do the thing with src/a.js")).verdict).toBe("unsure");
  });
});

// Most tasks mention tests ("npm test fails", "tests must pass") without asking for any.
describe("suggest: kind of task", () => {
  it("reads the class of every eval task from its wording alone", async () => {
    const evals = path.join(packageRoot(), "evals");
    const tasks = await loadTasks(path.join(evals, "tasks"));
    const seen: Record<string, string | null> = {};
    for (const task of tasks) {
      const text = `${task.request}

Verify with: ${task.verify}`;
      seen[task.id] = (await assess({ text, repoRoot: path.join(evals, "fixture-repo") })).class;
    }

    expect(seen).toEqual(Object.fromEntries(tasks.map((task) => [task.id, task.class])));
  });
});

describe("suggest: work to keep", () => {
  it.each([
    "Write tests for the password reset in src/a.js",
    "Refactor src/auth/session.js",
    "Add the payment webhook, about 300 lines of boilerplate",
    "Design the architecture for sync and write about 300 lines of docs",
  ])("keeps %s", async (task) => {
    await source("src/a.js", 200);

    const result = await ask(task);

    expect(result.verdict).toBe("self");
    expect(result.reasons[0]).toMatch(/security|design/);
  });

  it("does not treat token counting as security work", async () => {
    await source("src/a.js", 40);

    expect((await ask("Write tests for the token counter in src/a.js")).verdict).toBe("delegate");
  });
});

describe("suggest: command", () => {
  it("proposes reviewing before landing for riskier classes", async () => {
    await source("src/a.js", 300);

    const result = await ask("Refactor src/a.js, about 200 lines");

    expect(result.command).toMatch(/^bullpen delegate --class refactor/);
  });
});

describe("suggest: task files", () => {
  it("uses a brief's class, files and verify, and suggests running it", async () => {
    await source("src/a.js", 60);
    const brief = path.join(repo, "task.md");
    await writeFile(
      brief,
      "---\ntitle: Cover a\nclass: tests\nfiles: [test/a.test.js]\nverify: npm test\n---\nExercise src/a.js fully.\n",
    );

    const result = await suggest({ file: brief, repo });

    expect(result).toMatchObject({ class: "tests", verdict: "delegate", expectedLines: 300 });
    expect(result.command).toBe(`bullpen run --brief ${brief}`);
  });

  it("reads a plain Markdown prompt", async () => {
    await source("src/a.js", 60);
    const file = path.join(repo, "prompt.md");
    await writeFile(file, "# Tests\n\nWrite unit tests for `src/a.js`.\n");

    expect((await suggest({ file, repo })).verdict).toBe("delegate");
  });

  it("explains a file that cannot be read", async () => {
    await expect(suggest({ file: path.join(repo, "nope.md"), repo })).rejects.toThrow(/nope\.md/);
  });

  it("needs a task or a file", async () => {
    await expect(suggest({ repo })).rejects.toThrow(/task text or --file/);
  });
});

describe("suggest: files it counts", () => {
  it("ignores files outside the repository and environment files", async () => {
    await writeFile(path.join(outer, "outside.js"), "x\n".repeat(500));
    await writeFile(path.join(repo, ".env.js"), "x\n".repeat(500));

    const result = await ask("Write tests for ../outside.js and .env.js");

    expect(result.sourceFiles).toEqual([]);
    expect(result.verdict).toBe("unsure");
  });

  it("counts files given with --files and skips dependencies", async () => {
    await source("lib/a.js", 30);
    await source("lib/node_modules/dep/index.js", 900);

    const result = await ask("Write tests", { files: ["lib/"] });

    expect(result.sourceFiles).toEqual(["lib/a.js"]);
    expect(result.expectedLines).toBe(150);
  });
});

// A hint, not an order: which worker runs the task decides much of the outcome.
describe("worker hint", () => {
  it("says which workers passed and which to leave alone when the advice is to delegate", async () => {
    await source("src/a.js", 40);

    const text = formatSuggestion(await ask("Write tests for src/a.js"));

    expect(text).toMatch(/Worker note: only a suggestion/);
    expect(text).toMatch(/Suggested: .*GLM flash.*DeepSeek/s);
    expect(text).toMatch(/smaller or cheaper models.*untested/s);
    expect(text).toMatch(/Not recommended .*nemotron.*beam/s);
    expect(text).toContain("--model");
  });

  it("stays quiet otherwise", async () => {
    await source("src/tiny.js", 4);

    expect(formatSuggestion(await ask("Write tests for src/tiny.js"))).not.toContain("Worker note");
  });
});

describe("formatSuggestion", () => {
  it("states the verdict, reasons and command", async () => {
    await source("src/a.js", 40);

    const text = formatSuggestion(await ask("Write tests for src/a.js in test/a.test.js"));

    expect(text).toContain("Suggestion: delegate");
    expect(text).toContain("- ");
    expect(text).toContain("Run: bullpen run --class tests");
  });
});
