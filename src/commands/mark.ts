import { markSession } from "../core/measure/capture.js";

export interface MarkOptions {
  /** Claude session JSONL; defaults to the current Claude Code session. */
  session?: string;
}

/** Start measuring the brief that is about to be written. */
export async function mark(options: MarkOptions = {}): Promise<string> {
  const marked = await markSession(options.session);
  return marked
    ? `marked session ${marked.id}; brief tokens are counted from here`
    : "no Claude session found; this run will be labelled estimate";
}
