import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { BackendDefinition } from "../core/registry.js";
import { lintBrief, parseBriefFile, type ParsedBrief } from "../core/brief.js";
import {
  collectErrors,
  collectRisks,
  collectSummary,
  collectText,
  collectUsage,
  type NormalizedEvent,
} from "../core/parsers/index.js";
import type { ProcessResult } from "../core/runner.js";
import {
  realRisks,
  trimSummary,
  writeReport,
  type Report,
  type ReportStatus,
} from "../core/report.js";
import { appendLedger } from "../core/ledger.js";
import { claimBrief } from "../core/measure/capture.js";
import { runNative } from "../core/transports/native.js";
import { runAcp } from "../core/transports/acp.js";
import { runVerify, type VerifyResult } from "../core/verify.js";
import { acquireLock } from "../core/lock.js";
import { planRoute, type RoutePlan } from "../core/router.js";
import { markCooldown, markUnhealthy } from "../core/state.js";
import {
  commitChanges,
  createWorkspace,
  makeRunId,
  resetWorkspace,
  resolveRepoRoot,
  restoreWorkspace,
  snapshotWorkspace,
  changesSinceStart,
  excludeBullpenDir,
  onOwnBranch,
  worktreeRelative,
  type Workspace,
} from "../core/workspace.js";

export interface DelegateOptions {
  /** A brief file, or a brief built from command-line options. */
  brief: string | ParsedBrief;
  /** "auto" (default) uses the router chain; any other value pins one backend. */
  backend?: string;
  repo?: string;
  model?: string;
  /** Claude session JSONL used for token capture; see `bullpen mark`. */
  session?: string;
  /** true gives a test task a second pass that adds missing tests. */
  review?: boolean;
  /** Treats the brief as private whatever it says. */
  private?: boolean;
  /** Chosen in advance by a background start, so it can be reported at once. */
  runId?: string;
}

export interface DelegateResult {
  report: Report;
  reportPath: string;
}

export interface DelegateManyOptions {
  briefs: Array<string | ParsedBrief>;
  backend?: string;
  repo?: string;
  model?: string;
  parallel?: number;
  session?: string;
  review?: boolean;
  private?: boolean;
}

export interface DelegateManyResult {
  brief: string;
  report?: Report;
  reportPath?: string;
  error?: string;
}

export const MAX_PARALLEL = 4;

interface AttemptRecord {
  backend: string;
  result: string;
}

type WorkerKind =
  | "success"
  | "failed_verify"
  | "timeout"
  | "rate_limited"
  | "auth"
  | "unavailable"
  | "crash"
  | "missing";

interface WorkerOutcome {
  process: ProcessResult;
  events: NormalizedEvent[];
  kind: WorkerKind;
  verify?: VerifyResult;
  detail: string;
}

export function buildPrompt(parsed: ParsedBrief): string {
  const { brief, body } = parsed;
  return [
    "You are a worker agent executing one bounded coding task in an isolated git worktree.",
    "",
    `# ${brief.title}`,
    "",
    `Task class: ${brief.class}`,
    `Only modify these paths: ${brief.files.join(", ")}`,
    `Verify command (bullpen will run it): ${brief.verify}`,
    "",
    body,
    "",
    "## Rules",
    "- Work only inside this repository and only touch the paths listed above.",
    "- Do not add dependencies, push, or change git remotes.",
    "- Do not print secrets, API keys or .env contents.",
    "- Run the verify command yourself when possible.",
    // A passing verify says nothing about what written tests would catch.
    ...(brief.class === "tests"
      ? [
          "- Test each error condition and each limit, with values at and just past each limit,",
          "  so that every test fails if the condition it covers were wrong.",
        ]
      : []),
    "",
    "When finished, end your reply with:",
    "",
    "## Summary",
    "(at most 120 words: what changed, what you verified, what the reviewer must know)",
    "",
    "## Risks",
    "- (only what the reviewer must act on before merging, at most 3 lines; otherwise 'none')",
  ].join("\n");
}

/**
 * Tests that pass can still miss bugs, and only the worker can add more without
 * spending orchestrator tokens.
 */
export function buildReviewPrompt(parsed: ParsedBrief): string {
  return [
    buildPrompt(parsed),
    "",
    "## Review pass",
    "Your first version is already in the worktree and the verify command passes.",
    "Passing tests prove little. Read the code under test again and go through it",
    "condition by condition: for each check, limit and lookup, ask which plausible",
    "mistake there would go unnoticed, then add or sharpen a test that would fail",
    "because of it. Do not delete or weaken existing tests. The rules and the way",
    "to finish above still apply.",
  ].join("\n");
}

function lastMeaningfulLine(text: string): string {
  const lines = text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines[lines.length - 1] ?? "";
}

export interface FailureClues {
  stderr: string;
  stdout: string;
  /** Messages the worker reported as errors. */
  errors: string[];
  /** The backend's own words for "out of quota". */
  cooldown: string[];
}

const RATE_LIMIT =
  /\b429\b(?!:)|rate[ -]limit|too many requests|out of extra usage|quota (exceeded|exhausted)|usage limit|no credits|insufficient[ _]quota|credit balance/;
/** The model is gone or not offered, so asking again cannot help. */
const MODEL_GONE =
  /model[ \w]{0,12}(unavailable|not found|not supported|does not exist)|no[ .-]route|unknown model|ProviderModelNotFound/i;
const SIGN_IN =
  /\b401\b(?!:)\s*(unauthori[sz]ed)?|\b403\b(?!:)\s*forbidden|\bunauthori[sz]ed\b|invalid api key|not logged in|authentication (failed|error|required)/;
const CLUE_LINES = 20;

const lastLines = (text: string, count: number): string =>
  text.trim().split(/\r?\n/).slice(-count).join("\n");

/**
 * Why a worker failed, from its errors only. Its normal output holds the code it
 * worked on, where "401" or "rate limit" mean nothing about the worker.
 */
export function classifyFailure(
  clues: FailureClues,
): "rate_limited" | "auth" | "unavailable" | "crash" {
  let haystack = [lastLines(clues.stderr, CLUE_LINES), ...clues.errors].join("\n").trim();
  // Some tools print their one error to stdout.
  if (haystack === "") haystack = lastLines(clues.stdout, 5);
  haystack = haystack.toLowerCase();
  if (
    RATE_LIMIT.test(haystack) ||
    clues.cooldown.some((needle) => haystack.includes(needle.toLowerCase()))
  ) {
    return "rate_limited";
  }
  if (SIGN_IN.test(haystack)) return "auth";
  return MODEL_GONE.test(haystack) ? "unavailable" : "crash";
}

function failureSummary(
  backend: BackendDefinition | undefined,
  status: ReportStatus,
  result: ProcessResult | undefined,
  verify: VerifyResult | undefined,
): string {
  const id = backend?.id ?? "worker";
  if (status === "timeout") {
    return `Worker ${id} timed out; partial edits may exist in the worktree.`;
  }
  if (status === "no_backend") {
    return `Backend ${id} is not installed or could not start: ${
      result?.spawnError ?? "unknown error"
    }`;
  }
  if (status === "failed_verify") {
    return `Worker ${id} finished but verify failed (exit ${verify?.exit_code ?? -1}).`;
  }
  if (status === "worker_error") {
    const detail =
      lastMeaningfulLine(result?.stderr ?? "") ||
      lastMeaningfulLine(result?.stdout ?? "") ||
      "no output";
    return `Worker ${id} failed: ${detail}`;
  }
  return `Worker ${id} finished.`;
}

function attemptsSummary(attempts: AttemptRecord[], plan: RoutePlan): string {
  const attempted = attempts.filter((attempt) => !attempt.result.startsWith("skipped:"));
  const tried =
    attempted.length > 0
      ? attempted.map((attempt) => `${attempt.backend}: ${attempt.result}`).join(", ")
      : "none";
  const skipped =
    plan.skipped.length > 0
      ? ` Skipped: ${plan.skipped.map((entry) => `${entry.id} (${entry.reason})`).join(", ")}.`
      : "";
  return `No backend completed the run. Attempts: ${tried}.${skipped}`;
}

/** Prompt and result of one worker run, for token accounting. */
export interface WorkerPass {
  prompt: string;
  outcome: WorkerOutcome;
}

/** Reported usage if any pass gave it, otherwise a character-count estimate. */
export function workerUsage(passes: WorkerPass[]): Report["worker_tokens"] {
  if (passes.length === 0) return { input: 0, output: 0, source: "unknown" };
  const reported = passes.flatMap((pass) => collectUsage(pass.outcome.events) ?? []);
  const counted =
    reported.length > 0
      ? reported
      : passes.map((pass) => ({
          input: Math.ceil(pass.prompt.length / 4),
          output: Math.ceil(pass.outcome.process.stdout.length / 4),
        }));
  return {
    input: Math.round(counted.reduce((sum, usage) => sum + usage.input, 0)),
    output: Math.round(counted.reduce((sum, usage) => sum + usage.output, 0)),
    source: reported.length > 0 ? "reported" : "estimated",
  };
}

/** Runs a later pass over existing work and undoes it unless that still verifies. */
export async function runFollowUp(
  backend: BackendDefinition,
  workspace: Workspace,
  parsed: ParsedBrief,
  model: string | undefined,
  prompt: string,
): Promise<WorkerPass> {
  const snapshot = await snapshotWorkspace(workspace);
  const outcome = await runAttempt(backend, prompt, workspace.worktree, parsed, model);
  if (outcome.kind !== "success") {
    await restoreWorkspace(workspace, snapshot);
  }
  return { prompt, outcome };
}

async function runAttempt(
  backend: BackendDefinition,
  prompt: string,
  cwd: string,
  parsed: ParsedBrief,
  model: string | undefined,
): Promise<WorkerOutcome> {
  const timeoutMs = parsed.brief.timeout_sec * 1000;
  const runOptions = {
    backend,
    prompt,
    cwd,
    timeoutMs,
    ...(model !== undefined ? { model } : {}),
  };

  const run =
    backend.transport === "acp"
      ? await runAcp({
          ...runOptions,
          backend: backend as BackendDefinition & { transport: "acp" },
        })
      : await runNative(runOptions);

  const result = run.process;
  const errors = collectErrors(run.events);

  if (result.spawnError) {
    return {
      process: result,
      events: run.events,
      kind: /ENOENT/i.test(result.spawnError) ? "missing" : "crash",
      detail: result.spawnError,
    };
  }

  if (result.timedOut) {
    return {
      process: result,
      events: run.events,
      kind: "timeout",
      detail: "timed out",
    };
  }

  if (result.exitCode !== 0 || errors.length > 0) {
    const classified = classifyFailure({
      stderr: result.stderr,
      stdout: result.stdout,
      errors,
      cooldown: backend.quota.cooldown_on,
    });
    return {
      process: result,
      events: run.events,
      kind: classified,
      detail:
        lastMeaningfulLine(result.stderr) ||
        lastMeaningfulLine(result.stdout) ||
        errors[0] ||
        `exit ${result.exitCode ?? "unknown"}`,
    };
  }

  const verify = await runVerify(parsed.brief.verify, cwd, timeoutMs);
  return {
    process: result,
    events: run.events,
    kind: verify.exit_code === 0 ? "success" : "failed_verify",
    verify,
    detail:
      verify.exit_code === 0
        ? "verify passed"
        : `verify failed (exit ${verify.exit_code})`,
  };
}

/** Changed files that no entry of the brief's file list covers. */
export function outsideScope(changed: string[], allowed: string[]): string[] {
  const clean = (value: string): string =>
    value.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  const entries = allowed.map(clean);
  return changed.filter((file) => {
    const name = clean(file);
    return !entries.some((entry) => name === entry || name.startsWith(`${entry}/`));
  });
}

export function allRisks(reported: string[], outside: string[]): string[] {
  if (outside.length === 0) return reported;
  return [`changed files outside the brief: ${outside.join(", ")}`, ...realRisks(reported)];
}

async function writeRunReport(
  repoRoot: string,
  report: Report,
  { raw: brief, brief: { class: taskClass } }: ParsedBrief,
  briefTokens: number | undefined,
): Promise<string> {
  const reportPath = await writeReport(repoRoot, report);
  // `bullpen revise` needs the original task.
  await writeFile(path.join(path.dirname(reportPath), "brief.md"), brief, "utf8");
  try {
    await appendLedger(report, {
      repo: repoRoot,
      class: taskClass,
      ...(briefTokens !== undefined ? { briefTokens } : {}),
    });
  } catch (error) {
    console.error(`bullpen: warning: could not append ledger: ${(error as Error).message}`);
  }
  return reportPath;
}

async function delegateOne(
  options: DelegateOptions,
  repoRoot: string,
  briefTokens?: number,
): Promise<DelegateResult> {
  const started = Date.now();
  const read =
    typeof options.brief === "string" ? await parseBriefFile(options.brief) : options.brief;
  const parsed: ParsedBrief = options.private
    ? { ...read, brief: { ...read.brief, privacy: "private" } }
    : read;

  const issues = lintBrief(parsed);
  if (issues.length > 0) {
    throw new Error(`brief rejected:\n- ${issues.join("\n- ")}`);
  }

  const requested = options.backend ?? "auto";
  const plan = await planRoute(
    parsed.brief.class,
    {
      privacy: parsed.brief.privacy,
      maxCostUsd: parsed.brief.max_cost_usd,
    },
    { backend: requested },
  );

  const { model } = options;
  if (parsed.brief.privacy === "private" && model !== undefined) {
    // A backend's training policy only vouches for the models it lists.
    const other = plan.candidates.find(
      ({ models }) => ![models.default, ...models.alternatives].includes(model),
    );
    if (other) {
      throw new Error(
        `--model ${model} cannot be used for a private task: ${other.id} does not list it`,
      );
    }
  }
  await excludeBullpenDir(repoRoot);

  const runId = options.runId ?? makeRunId();
  const attempts: AttemptRecord[] = plan.skipped.map((entry) => ({
    backend: entry.id,
    result: `skipped:${entry.reason}`,
  }));

  if (plan.candidates.length === 0) {
    const report: Report = {
      run_id: runId,
      status: "no_backend",
      backend: "none",
      model: "none",
      attempts,
      summary: attemptsSummary(attempts, plan),
      files_changed: [],
      diffstat: "",
      verify: {
        cmd: parsed.brief.verify,
        exit_code: -1,
        tail: "not run (no_backend)",
      },
      risks: [],
      worker_tokens: { input: 0, output: 0, source: "unknown" },
      duration_sec: Math.round((Date.now() - started) / 100) / 10,
      worktree: "",
      branch: "",
    };
    const reportPath = await writeRunReport(repoRoot, report, parsed, briefTokens);
    return { report, reportPath };
  }

  const workspace = await createWorkspace(repoRoot, runId);
  const prompt = buildPrompt(parsed);
  const queue = [...plan.candidates];
  const crashRetried = new Set<string>();

  let lastOutcome: WorkerOutcome | undefined;
  let review: WorkerPass | undefined;
  let lastBackend: BackendDefinition | undefined;
  let verify: VerifyResult | undefined;
  let status: ReportStatus | undefined;
  let attemptIndex = 0;

  while (queue.length > 0) {
    const backend = queue.shift();
    if (!backend) break;

    if (attemptIndex > 0) {
      await resetWorkspace(workspace);
    }
    attemptIndex += 1;

    let release: (() => Promise<void>) | undefined;
    try {
      try {
        release = await acquireLock(`backend-${backend.id}`, {
          timeoutMs: 120_000,
          staleMs: 30 * 60_000,
        });
      } catch {
        attempts.push({ backend: backend.id, result: "busy" });
        continue;
      }

      const outcome = await runAttempt(backend, prompt, workspace.worktree, parsed, options.model);
      lastOutcome = outcome;
      attempts.push({ backend: backend.id, result: outcome.kind });

      if (outcome.kind !== "missing") {
        lastBackend = backend;
      }
      if (outcome.verify) {
        verify = outcome.verify;
      }

      if (outcome.kind === "success") {
        status = "success";
        const changed =
          (await onOwnBranch(workspace)) &&
          (await changesSinceStart(workspace)).files.length > 0;
        if (parsed.brief.class === "tests" && options.review === true && changed) {
          review = await runFollowUp(
            backend,
            workspace,
            parsed,
            options.model,
            buildReviewPrompt(parsed),
          );
          attempts.push({ backend: backend.id, result: `review:${review.outcome.kind}` });
          if (review.outcome.kind === "success") {
            verify = review.outcome.verify;
          } else if (review.outcome.kind === "rate_limited") {
            await markCooldown(
              backend.id,
              backend.quota.cooldown_minutes,
              "rate limited or quota exhausted",
            ).catch(() => {
              // A state write failure must not hide the worker result.
            });
          }
        }
        break;
      }
      if (outcome.kind === "failed_verify") {
        status = "failed_verify";
        break;
      }
      if (outcome.kind === "timeout") {
        status = "timeout";
        break;
      }
      if (outcome.kind === "rate_limited") {
        await markCooldown(
          backend.id,
          backend.quota.cooldown_minutes,
          "rate limited or quota exhausted",
        ).catch(() => {
          // A state write failure must not hide the worker result.
        });
        continue;
      }
      if (outcome.kind === "auth") {
        await markUnhealthy(backend.id, "authentication failed").catch(() => {
          // A state write failure must not hide the worker result.
        });
        continue;
      }
      // A model that is gone fails the same way again; go to the next backend.
      if (outcome.kind === "missing" || outcome.kind === "unavailable") {
        continue;
      }

      // crash: retry the same backend once, then move to the next hop.
      if (!crashRetried.has(backend.id)) {
        crashRetried.add(backend.id);
        queue.unshift(backend);
      }
    } finally {
      if (release) await release();
    }
  }

  if (!status) {
    const ran = attempts.some(
      (attempt) =>
        !attempt.result.startsWith("skipped:") &&
        attempt.result !== "missing" &&
        attempt.result !== "busy",
    );
    status = ran ? "worker_error" : "no_backend";
  }

  const strayed = !(await onOwnBranch(workspace));
  const staged = strayed ? { files: [], diffstat: "" } : await changesSinceStart(workspace);
  // A review may rightly change nothing; any other task has then done nothing.
  const idle =
    status === "success" && staged.files.length === 0 && parsed.brief.class !== "review";
  let rejected: string | undefined;
  if (strayed || idle) {
    status = "worker_error";
    rejected = strayed
      ? `Worker ${lastBackend?.id ?? ""} moved the worktree off its branch; its work was not accepted.`
      : `Worker ${lastBackend?.id ?? ""} changed nothing.`;
  }

  if (status === "success" && staged.files.length > 0) {
    try {
      await commitChanges(
        workspace,
        `bullpen: ${runId} ${parsed.brief.title.replace(/\s+/g, " ")}`,
      );
    } catch (error) {
      throw new Error(
        `verify passed but committing the worktree failed (check git user.name/user.email): ${
          (error as Error).message
        }`,
      );
    }
  }

  const workerSummary = trimSummary(
    collectSummary(lastOutcome?.events ?? []) ?? collectText(lastOutcome?.events ?? []),
  );
  const summary =
    rejected ||
    workerSummary ||
    (status === "success"
      ? "Worker produced no summary."
      : status === "failed_verify" || status === "timeout"
        ? failureSummary(lastBackend, status, lastOutcome?.process, verify)
        : attemptsSummary(attempts, plan));

  const passes: WorkerPass[] = [
    ...(lastOutcome ? [{ prompt, outcome: lastOutcome }] : []),
    ...(review ? [review] : []),
  ];
  const reviewed = review?.outcome.kind === "success" ? review.outcome : undefined;
  const firstRisks = collectRisks(lastOutcome?.events ?? []);
  const added = realRisks(collectRisks(reviewed?.events ?? []));
  const risks =
    added.length > 0 ? [...new Set([...realRisks(firstRisks), ...added])] : firstRisks;

  const report: Report = {
    run_id: runId,
    status,
    backend: lastBackend?.id ?? "none",
    model: lastBackend ? (options.model ?? lastBackend.models.default) : "none",
    attempts,
    summary,
    files_changed: staged.files,
    diffstat: staged.diffstat,
    verify: {
      cmd: parsed.brief.verify,
      exit_code: verify?.exit_code ?? -1,
      tail: verify?.tail ?? `not run (${status})`,
    },
    risks: allRisks(risks, outsideScope(staged.files, parsed.brief.files)),
    worker_tokens: workerUsage(passes),
    duration_sec: Math.round((Date.now() - started) / 100) / 10,
    worktree: worktreeRelative(workspace),
    branch: workspace.branch,
  };

  const reportPath = await writeRunReport(repoRoot, report, parsed, briefTokens);
  return { report, reportPath };
}

export async function delegate(options: DelegateOptions): Promise<DelegateResult> {
  const repoRoot = await resolveRepoRoot(options.repo ?? process.cwd());
  const claim = await claimBrief(options.session, 1);
  const runIds: string[] = [];
  try {
    const result = await delegateOne(options, repoRoot, claim?.shares[0]);
    runIds.push(result.report.run_id);
    return result;
  } finally {
    await claim?.finish(runIds);
  }
}

/**
 * Runs multiple independent briefs, up to MAX_PARALLEL at a time. Each brief
 * gets its own run id, worktree and report; a failure in one does not cancel
 * the others.
 */
export async function delegateMany(
  options: DelegateManyOptions,
): Promise<DelegateManyResult[]> {
  if (options.briefs.length === 0) {
    throw new Error("at least one --brief is required");
  }

  const repoRoot = await resolveRepoRoot(options.repo ?? process.cwd());
  const requested = options.parallel ?? 1;
  const parallel = Math.max(
    1,
    Math.min(MAX_PARALLEL, Number.isFinite(requested) ? Math.floor(requested) : 1),
  );
  const results: DelegateManyResult[] = new Array(options.briefs.length);
  let next = 0;
  const claim = await claimBrief(options.session, options.briefs.length);

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= options.briefs.length) return;

      const brief = options.briefs[index];
      if (brief === undefined) return;
      const label = typeof brief === "string" ? brief : (brief.path ?? "brief");

      try {
        const single: DelegateOptions = {
          brief,
          ...(options.backend !== undefined ? { backend: options.backend } : {}),
          ...(options.repo !== undefined ? { repo: options.repo } : {}),
          ...(options.model !== undefined ? { model: options.model } : {}),
          ...(options.review !== undefined ? { review: options.review } : {}),
          ...(options.private ? { private: true } : {}),
        };
        const result = await delegateOne(single, repoRoot, claim?.shares[index]);
        results[index] = { brief: label, report: result.report, reportPath: result.reportPath };
      } catch (error) {
        results[index] = {
          brief: label,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(parallel, options.briefs.length) }, () => worker()),
  );
  await claim?.finish(results.flatMap((result) => result.report?.run_id ?? []));
  return results;
}

const SHOWN_FILES = 10;
const SHOWN_TAIL_CHARS = 800;

/**
 * What the orchestrator reads, so it need not open report.json. Passing test
 * output is left out: verify's exit code already says it.
 */
export function describeRun(report: Report, reportPath: string): string {
  const lines = [
    `run ${report.run_id}: ${report.status} (${report.backend}, ${report.model}) in ${report.duration_sec}s`,
    report.summary,
  ];
  const files = report.files_changed;
  if (files.length > 0) {
    const more = files.length > SHOWN_FILES ? ` and ${files.length - SHOWN_FILES} more` : "";
    const size = report.diffstat.trim().split("\n").at(-1)?.trim();
    lines.push(
      `files: ${files.slice(0, SHOWN_FILES).join(", ")}${more}${size ? ` (${size})` : ""}`,
    );
  }
  const risks = realRisks(report.risks);
  if (risks.length > 0) lines.push(`risks: ${risks.join("; ")}`);
  if (report.status === "failed_verify") {
    lines.push(
      `verify failed (exit ${report.verify.exit_code}):`,
      report.verify.tail.slice(-SHOWN_TAIL_CHARS),
    );
  }
  const [pass, result] = report.attempts.at(-1)?.result.split(":") ?? [];
  if ((pass === "review" || pass === "revise") && result !== "success") {
    const name = pass === "review" ? "review pass" : "revision";
    const kept = pass === "review" ? "first" : "earlier";
    lines.push(`${name}: ${result}; kept the ${kept} version`);
  }
  lines.push(`report: ${reportPath}`);
  return lines.join("\n");
}
