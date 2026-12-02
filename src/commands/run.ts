import { delegate, type DelegateOptions, type DelegateResult } from "./delegate.js";
import { land } from "./land.js";

export interface RunResult extends DelegateResult {
  landed: boolean;
  /** Why a successful run was left for review. */
  reason?: string;
  branch?: string;
}

/**
 * Delegates one task and lands that run, by its own id, if it is clean. The
 * working tree is untouched while the worker runs; only landing changes it.
 */
export async function runAndLand(options: DelegateOptions): Promise<RunResult> {
  const result = await delegate(options);
  if (result.report.status !== "success") {
    return { ...result, landed: false };
  }
  try {
    const landing = await land(result.report.run_id, {
      ifClean: true,
      ...(options.repo !== undefined ? { repo: options.repo } : {}),
      ...(options.session !== undefined ? { session: options.session } : {}),
    });
    return { ...result, landed: true, branch: landing.branch };
  } catch (error) {
    return {
      ...result,
      landed: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
