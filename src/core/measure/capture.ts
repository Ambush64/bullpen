import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { bullpenHome } from "../../util/paths.js";
import { withLock } from "../lock.js";
import { readClaudeSessionUsage, weightedTokens } from "./claude-session.js";
import { findSessionFile, sessionId } from "./session-file.js";

/**
 * Per-session measurement state. `counted` is the session usage already
 * accounted for; every measurement charges only what was added since and then
 * moves it forward, so no tokens are charged twice.
 */
const SessionStateSchema = z.object({
  file: z.string().min(1),
  counted: z.number().int().nonnegative(),
  brief_pending: z.boolean(),
  awaiting: z.array(z.string()),
});

export type SessionState = z.infer<typeof SessionStateSchema>;

export interface BriefClaim {
  /** Brief tokens for each brief of one delegate call, by position. */
  shares: number[];
  /** Call with the runs that were produced; none restores the mark. */
  finish(runIds: string[]): Promise<void>;
}

function statePath(id: string): string {
  return path.join(bullpenHome(), "sessions", `${id}.json`);
}

async function loadState(id: string): Promise<SessionState | undefined> {
  let raw: string;
  try {
    raw = await readFile(statePath(id), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  return SessionStateSchema.parse(JSON.parse(raw));
}

async function saveState(id: string, state: SessionState): Promise<void> {
  const target = statePath(id);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(state)}\n`, "utf8");
}

function locked<T>(id: string, action: () => Promise<T>): Promise<T> {
  return withLock(`session-${id}`, action, { timeoutMs: 10_000, staleMs: 60_000 });
}

async function currentTotal(file: string): Promise<number> {
  return weightedTokens(await readClaudeSessionUsage(file));
}

/** A mistyped explicit path must not silently fall back to stored state. */
async function requireExplicit(session: string | undefined): Promise<void> {
  if (session !== undefined) await findSessionFile(session);
}

/** Measurement is optional: report a problem and let the command carry on. */
function warn(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`bullpen: warning: could not measure session tokens: ${message}`);
}

/**
 * Start counting a brief. Returns nothing when there is no Claude session to
 * read; throws only when an explicit session path does not exist.
 */
export async function markSession(
  session?: string,
): Promise<{ id: string; tokens: number } | undefined> {
  await requireExplicit(session);

  try {
    const file = await findSessionFile(session);
    if (file === undefined) return undefined;
    const id = path.basename(file, ".jsonl");

    return await locked(id, async () => {
      // A new mark replaces unreadable state.
      const previous = await loadState(id).catch(() => undefined);
      const tokens = await currentTotal(file);
      await saveState(id, {
        file,
        counted: tokens,
        brief_pending: true,
        awaiting: previous?.awaiting ?? [],
      });
      return { id, tokens };
    });
  } catch (error) {
    warn(error);
    return undefined;
  }
}

function split(total: number, count: number): number[] {
  const share = Math.floor(total / count);
  return Array.from({ length: count }, (_, index) =>
    index === 0 ? total - share * (count - 1) : share,
  );
}

/**
 * Take the pending brief, if any, for a delegate call of `count` briefs. The
 * mark is used up at once so a concurrent delegate cannot take it too.
 */
export async function claimBrief(
  session: string | undefined,
  count: number,
): Promise<BriefClaim | undefined> {
  const id = sessionId(session);
  if (id === undefined) return undefined;

  try {
    await requireExplicit(session);
    return await locked(id, async () => {
      const state = await loadState(id);
      if (!state?.brief_pending) return undefined;

      const now = await currentTotal(state.file);
      await saveState(id, { ...state, counted: now, brief_pending: false });
      const brief = Math.max(0, now - state.counted);
      return {
        shares: split(brief, count),
        finish: (runIds: string[]) => finishBrief(id, brief, runIds),
      };
    });
  } catch (error) {
    warn(error);
    return undefined;
  }
}

async function finishBrief(id: string, brief: number, runIds: string[]): Promise<void> {
  try {
    await locked(id, async () => {
      const state = await loadState(id);
      if (!state) return;
      const awaiting = [...new Set([...state.awaiting, ...runIds])];

      if (state.brief_pending) {
        // A mark made while delegate ran owns the count now.
        await saveState(id, { ...state, awaiting });
      } else if (runIds.length === 0) {
        // Give back only the brief: a review may have moved the point since.
        const counted = Math.max(0, state.counted - brief);
        await saveState(id, { ...state, counted, brief_pending: true });
      } else {
        const counted = await currentTotal(state.file);
        await saveState(id, { ...state, counted, awaiting });
      }
    });
  } catch (error) {
    warn(error);
  }
}

/**
 * Charge a run's review once. While the next brief is being written the usage
 * belongs to that brief, so the review is left uncounted. A run stays awaiting
 * if `record` fails.
 */
export async function captureReview(
  runId: string,
  session: string | undefined,
  record: (tokens: number) => Promise<void>,
): Promise<void> {
  const id = sessionId(session);
  if (id === undefined) return;

  try {
    await requireExplicit(session);
    await locked(id, async () => {
      const state = await loadState(id);
      if (!state?.awaiting.includes(runId)) return;
      const awaiting = state.awaiting.filter((entry) => entry !== runId);

      if (state.brief_pending) {
        await saveState(id, { ...state, awaiting });
        return;
      }

      const now = await currentTotal(state.file);
      await record(Math.max(0, now - state.counted));
      await saveState(id, { ...state, counted: now, awaiting });
    });
  } catch (error) {
    warn(error);
  }
}
