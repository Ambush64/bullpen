import { readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * The id of an orchestrator session: the session file's name without `.jsonl`,
 * else the id Claude Code exports to the commands it runs.
 */
export function sessionId(
  session?: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (session !== undefined) return path.basename(session, ".jsonl");
  return env.CLAUDE_CODE_SESSION_ID || undefined;
}

async function isFile(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/**
 * Locate a session JSONL file: an explicit path (which must exist), else the
 * current session under `<CLAUDE_CONFIG_DIR or ~/.claude>/projects/<project>/`.
 */
export async function findSessionFile(
  session?: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
  if (session !== undefined) {
    const explicit = path.resolve(session);
    if (!(await isFile(explicit))) throw new Error(`session file not found: ${explicit}`);
    return explicit;
  }

  const id = sessionId(undefined, env);
  if (id === undefined) return undefined;

  const projects = path.join(
    env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"),
    "projects",
  );
  let names: string[];
  try {
    names = await readdir(projects);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }

  for (const name of names) {
    const candidate = path.join(projects, name, `${id}.jsonl`);
    // A stray file among the project folders is not an error.
    if (await isFile(candidate).catch(() => false)) return candidate;
  }
  return undefined;
}
