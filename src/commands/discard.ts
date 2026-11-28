import { discardRun, resolveRepoRoot } from "../core/workspace.js";

export interface DiscardOptions {
  repo?: string;
}

export async function discard(runId: string, options: DiscardOptions = {}): Promise<void> {
  const repoRoot = await resolveRepoRoot(options.repo ?? process.cwd());
  await discardRun(repoRoot, runId);
}
