// Shared helpers for the hidden task checks. Each check runs with the finished
// workspace as its working directory and must leave it unchanged.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const FIXTURE = fileURLToPath(new URL("../../fixture-repo/", import.meta.url));

const temporary = [];
process.on("exit", () => {
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true });
});

export function fail(reason) {
  console.error(reason);
  process.exit(1);
}

/** Runs the check body; any thrown error becomes a one-line failure. */
export async function check(body) {
  try {
    await body(process.cwd());
  } catch (error) {
    fail(String(error?.message ?? error).split("\n")[0] || "check failed");
  }
  process.exit(0);
}

export function runTests(dir, files = []) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ["--test", ...files], {
    cwd: dir,
    env,
    encoding: "utf8",
    timeout: 60_000,
    windowsHide: true,
  });
  return result.status === 0;
}

export function importFrom(dir, relative) {
  return import(pathToFileURL(path.join(dir, relative)).href);
}

export function overlay(from, to) {
  cpSync(from, to, { recursive: true, force: true });
}

/** A throwaway copy of the workspace, removed when the check exits. */
export function copyWorkspace(dir) {
  const copy = mkdtempSync(path.join(os.tmpdir(), "eval-check-"));
  temporary.push(copy);
  cpSync(dir, copy, {
    recursive: true,
    filter: (source) => ![".git", ".bullpen"].includes(path.basename(source)),
  });
  return copy;
}

export function sourceFiles(dir) {
  const root = path.join(dir, "src");
  return readdirSync(root, { recursive: true })
    .map((name) => String(name).split(path.sep).join("/"))
    .filter((name) => name.endsWith(".js"))
    .map((name) => ({ path: `src/${name}`, text: readFileSync(path.join(root, name), "utf8") }));
}

/**
 * Runs the original tests against the workspace's source, so edited or deleted
 * tests cannot make a check pass. `skip` names tests the task rewrites.
 */
export function pristineTests(dir, skip = []) {
  const copy = copyWorkspace(dir);
  rmSync(path.join(copy, "test"), { recursive: true, force: true });
  cpSync(path.join(FIXTURE, "test"), path.join(copy, "test"), {
    recursive: true,
    filter: (source) => !skip.includes(path.basename(source)),
  });
  if (!runTests(copy)) throw new Error("the original tests fail");
}

/** The written test file passes on correct code and fails on every seeded bug. */
export function checkWrittenTests(taskDir, dir, testFile) {
  if (!existsSync(path.join(dir, testFile))) throw new Error(`${testFile} was not written`);

  const correct = copyWorkspace(dir);
  overlay(path.join(FIXTURE, "src"), path.join(correct, "src"));
  if (!runTests(correct, [testFile])) throw new Error(`${testFile} fails on correct code`);

  const mutants = path.join(taskDir, "mutants");
  for (const name of readdirSync(mutants).sort()) {
    const copy = copyWorkspace(dir);
    overlay(path.join(FIXTURE, "src"), path.join(copy, "src"));
    overlay(path.join(mutants, name), copy);
    if (runTests(copy, [testFile])) throw new Error(`the tests miss the seeded bug "${name}"`);
  }
}
