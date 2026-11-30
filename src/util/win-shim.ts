import { readFileSync, statSync } from "node:fs";
import path from "node:path";

export interface ResolvedCommand {
  command: string;
  prefix: string[];
}

/** `"%dp0%\path\to\target"   %*` at the end of an npm launcher. */
const TARGET = /"%(?:~dp0|dp0%)\\?([^"%]+)"[ \t]+%\*/;

function isFile(target: string): boolean {
  try {
    return statSync(target).isFile();
  } catch {
    return false;
  }
}

/** The first match on PATH, in the order Windows tries the extensions. */
function findOnPath(command: string, env: NodeJS.ProcessEnv): string | undefined {
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH");
  const dirs = /[\\/]/.test(command) ? [""] : (key ? (env[key] ?? "") : "").split(path.delimiter);
  const names = /\.(com|exe|bat|cmd)$/i.test(command)
    ? [command]
    : [".com", ".exe", ".bat", ".cmd"].map((extension) => command + extension);

  for (const dir of dirs) {
    for (const name of names) {
      const candidate = dir === "" ? name : path.join(dir.replace(/"/g, ""), name);
      if (isFile(candidate)) return candidate;
    }
  }
  return undefined;
}

/**
 * npm installs CLIs on Windows as `.cmd` launchers, which cannot be spawned
 * without a shell, and a shell would mangle a prompt argument. So run what the
 * launcher points at. Anything unrecognised is returned unchanged.
 */
export function resolveWindowsCommand(
  command: string,
  env: NodeJS.ProcessEnv,
): ResolvedCommand {
  const unchanged = { command, prefix: [] };
  const found = findOnPath(command, env);
  if (found === undefined || !/\.(cmd|bat)$/i.test(found)) return unchanged;

  const script = readFileSync(found, "utf8");
  const relative = TARGET.exec(script)?.[1];
  if (relative === undefined) return unchanged;

  const dir = path.dirname(found);
  const target = path.join(dir, ...relative.split(/[\\/]+/));
  if (!isFile(target)) return unchanged;
  if (/\.exe$/i.test(target)) return { command: target, prefix: [] };
  if (!/_prog=node"/.test(script)) return unchanged;

  const bundled = path.join(dir, "node.exe");
  return { command: isFile(bundled) ? bundled : process.execPath, prefix: [target] };
}
