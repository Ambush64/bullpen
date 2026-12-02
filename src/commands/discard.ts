import { isRunning } from "../core/jobs.js";
import { appendReview } from "../core/ledger.js";
import { captureReview } from "../core/measure/capture.js";
import { discardRun, resolveRepoRoot } from "../core/workspace.js";

export interface DiscardOptions {
  repo?: string;
  /** Claude session JSONL used for token capture; see `bullpen mark`. */
  session?: string;
}

export async function discard(runId: string, options: DiscardOptions = {}): Promise<void> {
  const repoRoot = await resolveRepoRoot(options.repo ?? process.cwd());
  if (await isRunning(repoRoot, runId)) {
    throw new Error(`run ${runId} is still running; wait for it before discarding`);
  }
  await discardRun(repoRoot, runId);
  await captureReview(runId, options.session, async (tokens) => {
    await appendReview(runId, tokens);
  });
}
