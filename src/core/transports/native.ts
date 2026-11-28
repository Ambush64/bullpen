import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { BackendDefinition } from "../registry.js";
import { parseOutput, type NormalizedEvent } from "../parsers/index.js";
import { runProcess, type ProcessResult } from "../runner.js";
import { packageRoot } from "../../util/paths.js";

export interface NativeRunOptions {
  backend: BackendDefinition;
  prompt: string;
  cwd: string;
  timeoutMs: number;
  model?: string;
}

export interface NativeRunResult {
  process: ProcessResult;
  events: NormalizedEvent[];
  promptText: string;
}

export interface BuiltCommand {
  args: string[];
  stdin?: string;
}

function replaceAll(value: string, token: string, replacement: string): string {
  return value.split(token).join(replacement);
}

/**
 * Expands the YAML command template. Supported tokens:
 * {prompt}, {model}, {prompt_file}, {bullpen_root}.
 */
export async function buildCommand(
  backend: BackendDefinition,
  options: { prompt: string; cwd: string; model?: string },
): Promise<BuiltCommand> {
  const root = packageRoot().replace(/[\\/]+$/, "");
  const model = options.model ?? backend.models.default;

  let args = backend.command.map((token) =>
    replaceAll(replaceAll(token, "{bullpen_root}", root), "{model}", model),
  );

  switch (backend.prompt_via) {
    case "arg": {
      let replaced = false;
      args = args.map((token) => {
        if (!token.includes("{prompt}")) return token;
        replaced = true;
        return replaceAll(token, "{prompt}", options.prompt);
      });
      if (!replaced) args.push(options.prompt);
      return { args };
    }
    case "stdin": {
      args = args.filter((token) => token !== "{prompt}");
      return { args, stdin: options.prompt };
    }
    case "file": {
      const promptFile = path.join(options.cwd, ".bullpen-prompt.md");
      await writeFile(promptFile, options.prompt, "utf8");
      let replaced = false;
      args = args.map((token) => {
        if (token.includes("{prompt_file}")) {
          replaced = true;
          return replaceAll(token, "{prompt_file}", promptFile);
        }
        if (token.includes("{prompt}")) {
          replaced = true;
          return replaceAll(token, "{prompt}", promptFile);
        }
        return token;
      });
      if (!replaced) args.push(promptFile);
      return { args };
    }
  }
}

export async function runNative(options: NativeRunOptions): Promise<NativeRunResult> {
  const built = await buildCommand(options.backend, {
    prompt: options.prompt,
    cwd: options.cwd,
    model: options.model,
  });

  const [binary, ...rest] = built.args;
  if (!binary) {
    throw new Error(`backend ${options.backend.id} has an empty command`);
  }

  const process = await runProcess(binary, rest, {
    cwd: options.cwd,
    timeoutMs: options.timeoutMs,
    ...(built.stdin !== undefined ? { stdin: built.stdin } : {}),
  });

  return {
    process,
    events: parseOutput(options.backend.output, process.stdout),
    promptText: options.prompt,
  };
}
