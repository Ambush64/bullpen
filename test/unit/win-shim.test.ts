import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runProcess, sanitizeEnv } from "../../src/core/runner.js";
import { resolveWindowsCommand } from "../../src/util/win-shim.js";
import { makeTempDir, removeTempDir } from "../helpers/repo.js";

let dir: string;

beforeEach(async () => {
  dir = await makeTempDir("bullpen shim space ");
  await mkdir(path.join(dir, "node_modules", "tool", "bin"), { recursive: true });
  await writeFile(
    path.join(dir, "node_modules", "tool", "bin", "tool"),
    "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n",
  );
});

afterEach(async () => {
  await removeTempDir(dir);
});

/** The two launcher shapes npm writes on Windows. */
async function nodeShim(name: string): Promise<void> {
  await writeFile(
    path.join(dir, `${name}.cmd`),
    [
      "@ECHO off",
      "SETLOCAL",
      'IF EXIST "%dp0%\\node.exe" (',
      '  SET "_prog=%dp0%\\node.exe"',
      ") ELSE (",
      '  SET "_prog=node"',
      ")",
      'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\tool\\bin\\tool" %*',
      "",
    ].join("\r\n"),
  );
}

function env(): NodeJS.ProcessEnv {
  return { PATH: dir };
}

describe("resolveWindowsCommand", () => {
  it("runs a node launcher's script with node", async () => {
    await nodeShim("tool");

    expect(resolveWindowsCommand("tool", env())).toEqual({
      command: process.execPath,
      prefix: [path.join(dir, "node_modules", "tool", "bin", "tool")],
    });
  });

  it("runs an executable launcher's target directly", async () => {
    await writeFile(
      path.join(dir, "native.cmd"),
      '@ECHO off\r\n"%dp0%\\node_modules\\tool\\bin\\native.exe"   %*\r\n',
    );
    await writeFile(path.join(dir, "node_modules", "tool", "bin", "native.exe"), "");

    expect(resolveWindowsCommand("native", env())).toEqual({
      command: path.join(dir, "node_modules", "tool", "bin", "native.exe"),
      prefix: [],
    });
  });

  it("finds the key spelled Path", async () => {
    await nodeShim("tool");
    expect(resolveWindowsCommand("tool", { Path: dir }).prefix).toHaveLength(1);
  });

  it("leaves a real executable earlier on the path alone", async () => {
    await writeFile(path.join(dir, "tool.exe"), "");
    await nodeShim("tool");
    expect(resolveWindowsCommand("tool", env())).toEqual({ command: "tool", prefix: [] });
  });

  it("leaves unknown commands and unreadable launchers alone", async () => {
    await writeFile(path.join(dir, "odd.cmd"), "@echo off\r\necho %*\r\n");
    expect(resolveWindowsCommand("odd", env())).toEqual({ command: "odd", prefix: [] });
    expect(resolveWindowsCommand("nothing", env())).toEqual({ command: "nothing", prefix: [] });
  });
});

describe.runIf(process.platform === "win32")("runProcess with an npm launcher", () => {
  it("passes a multi-line prompt with shell characters through unchanged", async () => {
    await nodeShim("tool");
    const prompt = 'line one\nsay "hi" & echo %PATH% | more > out ^ !x!';
    const base = sanitizeEnv();
    const key = Object.keys(base).find((name) => name.toUpperCase() === "PATH")!;

    const result = await runProcess("tool", [prompt], {
      cwd: dir,
      timeoutMs: 30_000,
      env: { ...base, [key]: `${dir}${path.delimiter}${base[key]}` },
    });

    expect(result.spawnError).toBeUndefined();
    expect(JSON.parse(result.stdout)).toEqual([prompt]);
  });
});
