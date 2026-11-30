import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { TaskClass } from "./brief.js";

export type Verdict = "delegate" | "self" | "unsure";

export interface Assessment {
  verdict: Verdict;
  class: TaskClass | null;
  reasons: string[];
  /** Existing files the task would have to read. */
  sourceFiles: string[];
  /** Paths the task would change, as far as the text says. */
  targets: string[];
  sourceLines: number;
  expectedLines: number | null;
}

/** The size limits and ratios come from the runs in README, "When to delegate". */
const DELEGATE_LINES = 100;
const BORDERLINE_LINES = 50;
const MANY_FILES = 5;
const MANY_LINES = 400;
const NEW_LINES_PER_SOURCE_LINE: Partial<Record<TaskClass, number>> = {
  tests: 5,
  docs: 0.5,
  refactor: 0.5,
  migration: 0.5,
};

const SECURITY =
  /\b(auth|oauth|authentication|authorization|login|passwords?|credentials?|secrets?|crypto(graphy)?|encrypt\w*|decrypt\w*|payments?|permissions?|(access|auth|session|refresh)[ _-]?tokens?)\b/i;
const DESIGN = /\b(architect\w*|redesign|design decisions?|design the|decide|trade-?offs?)\b/i;

/**
 * The wording that appears first wins: a task opens with what it wants. A tests
 * task has to ask for tests, because most tasks merely mention them.
 */
const CLASS_WORDS: Array<[TaskClass, RegExp]> = [
  ["review", /\b(review|second opinion)\b/i],
  [
    "explore",
    /\b(find (all|every|where)|which files|where is|usages?|explore|explain how|summari[sz]e)\b/i,
  ],
  [
    "tests",
    /\b(write|add|create|extend|improve|generate)\b[^.\n]{0,80}?\b(tests?|specs?)\b|\b(test coverage|(unit|integration) tests)\b/i,
  ],
  ["docs", /\b(docs?|documentation|document|jsdoc|docstrings?|comments?|readme)\b/i],
  ["migration", /\b(migrat\w+|upgrade|port (to|from)|convert\w*)\b/i],
  [
    "refactor",
    /\b(refactor\w*|rename|extract|move|replace (all|every)|repeated|clean ?up|deduplicate|lint)\b/i,
  ],
  ["bugfix", /\b(fix\w*|bugs?|fails|failing|broken)\b/i],
  ["boilerplate", /\b(boilerplate|scaffold\w*|stubs?|skeleton)\b/i],
];

function classOf(text: string): TaskClass | undefined {
  let best: { at: number; name: TaskClass } | undefined;
  for (const [name, words] of CLASS_WORDS) {
    const at = words.exec(text)?.index;
    if (at !== undefined && (best === undefined || at < best.at)) best = { at, name };
  }
  return best?.name;
}

const EXTENSIONS =
  "js|ts|tsx|jsx|mjs|cjs|py|go|rs|java|kt|rb|php|cs|c|h|cpp|swift|md|json|ya?ml|css|html|sh|sql";
const PATH_LIKE = new RegExp(
  `(?:[\\w.-]+/)+[\\w.-]*|[\\w.-]*\\w\\.(?:${EXTENSIONS})\\b`,
  "g",
);
const HAS_EXTENSION = new RegExp(`\\.(?:${EXTENSIONS})$`, "i");
const TEST_PATH = /(^|\/)(tests?|__tests__|spec)(\/|$)|\.(test|spec)\./i;
const SKIPPED_DIRS = new Set(["node_modules", ".git", ".bullpen", "dist", "build", "coverage"]);
const MAX_WALKED_FILES = 2000;
const MAX_COUNTED_BYTES = 1024 * 1024;

function mentionedPaths(text: string): string[] {
  const withoutUrls = text.replace(/\b[a-z]+:\/\/\S+/gi, " ");
  return (withoutUrls.match(PATH_LIKE) ?? []).map((entry) => entry.replace(/\.+$/, ""));
}

function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

const isSecretFile = (file: string): boolean => /(^|\/)\.env(\.|$)/i.test(file);

async function walk(dir: string, found: string[]): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (found.length >= MAX_WALKED_FILES) return;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) await walk(full, found);
    } else if (entry.isFile() && HAS_EXTENSION.test(entry.name)) {
      found.push(full);
    }
  }
}

/** Existing files under a mentioned path; nothing outside the repository. */
async function filesAt(root: string, entry: string): Promise<string[]> {
  try {
    const full = await realpath(path.resolve(root, entry));
    if (!inside(root, full)) return [];
    const info = await stat(full);
    if (info.isFile()) return [full];
    const found: string[] = [];
    if (info.isDirectory()) await walk(full, found);
    return found;
  } catch {
    return [];
  }
}

async function countLines(file: string): Promise<number> {
  if ((await stat(file)).size > MAX_COUNTED_BYTES) return 0;
  const text = await readFile(file, "utf8");
  if (text === "") return 0;
  return text.replace(/\n$/, "").split("\n").length;
}

export interface AssessInput {
  text: string;
  repoRoot: string;
  class?: TaskClass;
  files?: string[];
}

export async function assess(input: AssessInput): Promise<Assessment> {
  const root = await realpath(input.repoRoot);
  const listed = (input.files ?? []).map((file) => file.trim()).filter(Boolean);
  const taskClass = input.class ?? classOf(input.text) ?? null;

  const sources = new Map<string, number>();
  const targets = new Set(listed);
  for (const entry of new Set([...listed, ...mentionedPaths(input.text)])) {
    const normalized = entry.replace(/\\/g, "/").replace(/^\.\//, "");
    if (isSecretFile(normalized)) continue;
    const isTest = TEST_PATH.test(normalized);
    // A test file is what a test task writes; for other classes, what is named is changed.
    if (listed.length === 0 && (taskClass === "tests" ? isTest : true)) {
      if (HAS_EXTENSION.test(normalized) || normalized.endsWith("/")) targets.add(normalized);
    }
    if (taskClass === "tests" && isTest) continue;
    for (const file of await filesAt(root, normalized)) {
      const relative = path.relative(root, file).split(path.sep).join("/");
      if (isSecretFile(relative) || (taskClass === "tests" && TEST_PATH.test(relative))) continue;
      sources.set(relative, await countLines(file));
    }
  }

  const sourceLines = [...sources.values()].reduce((sum, lines) => sum + lines, 0);
  const stated = /(\d{2,6})\s*(?:\+\s*)?lines?\b/i.exec(input.text)?.[1];
  const ratio = taskClass === null ? undefined : NEW_LINES_PER_SOURCE_LINE[taskClass];
  const expectedLines =
    stated !== undefined
      ? Number(stated)
      : ratio !== undefined && sourceLines > 0
        ? Math.round(sourceLines * ratio)
        : null;

  const result = (verdict: Verdict, ...reasons: string[]): Assessment => ({
    verdict,
    class: taskClass,
    reasons,
    sourceFiles: [...sources.keys()].sort(),
    targets: [...targets].filter((target) => !(taskClass === "tests" && !TEST_PATH.test(target))),
    sourceLines,
    expectedLines,
  });
  const read = `${sources.size} file(s) to read, ${sourceLines} lines`;

  const everything = [input.text, ...listed, ...sources.keys()].join("\n");
  const security = SECURITY.exec(everything.replace(/[/_.]/g, " "))?.[0];
  if (security) {
    return result("self", `security-sensitive work ("${security}") stays with you`);
  }
  const design = DESIGN.exec(input.text)?.[0];
  if (design) {
    return result("self", `design work ("${design}") stays with you`);
  }
  if (taskClass === null) {
    return result("unsure", "cannot tell what kind of task this is; pass --class");
  }
  if (sources.size >= MANY_FILES || sourceLines >= MANY_LINES) {
    return result("delegate", `a lot to read: ${read}`);
  }
  if (expectedLines === null) {
    return result(
      "unsure",
      sources.size === 0
        ? "nothing to size the task by; name the files or say how many lines you expect"
        : `${read}; the change for a ${taskClass} task cannot be estimated from that`,
    );
  }
  const size =
    stated !== undefined
      ? `about ${expectedLines} lines expected, as the text says`
      : `about ${expectedLines} lines of ${taskClass} expected from ${read}`;
  if (expectedLines >= DELEGATE_LINES) return result("delegate", size);
  return result(
    "self",
    size,
    expectedLines >= BORDERLINE_LINES
      ? "borderline: delegating may not pay for itself"
      : "too small: delegating costs more than doing it",
  );
}
