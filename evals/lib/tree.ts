import { execFileSync } from "node:child_process";

/** Every pid below `root` in `ps -o pid=,ppid=` output. */
export function descendants(ps: string, root: number): number[] {
  const children = new Map<number, number[]>();
  for (const line of ps.split("\n")) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number);
    if (!pid || parent === undefined) continue;
    children.set(parent, [...(children.get(parent) ?? []), pid]);
  }
  const found = [...(children.get(root) ?? [])];
  for (let index = 0; index < found.length; index += 1) {
    found.push(...(children.get(found[index]!) ?? []));
  }
  return found;
}

/**
 * Bullpen starts workers in their own process groups, so killing Claude's group
 * on macOS and Linux would leave them running. Call while `root` is still alive.
 * Windows kills the whole tree already.
 */
export function killDescendants(root: number): void {
  if (process.platform === "win32") return;
  let ps: string;
  try {
    ps = execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" });
  } catch {
    return;
  }
  for (const pid of descendants(ps, root)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}
