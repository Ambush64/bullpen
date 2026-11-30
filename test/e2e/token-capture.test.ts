import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { delegate, delegateMany } from "../../src/commands/delegate.js";
import { discard } from "../../src/commands/discard.js";
import { land } from "../../src/commands/land.js";
import { mark } from "../../src/commands/mark.js";
import { ledgerPath, readLedger, type LedgerLine } from "../../src/core/ledger.js";
import {
  briefContent,
  cleanupRuns,
  makeRepo,
  makeTempDir,
  removeTempDir,
  writeBrief,
} from "../helpers/repo.js";
import { addMessage } from "../helpers/session.js";

const ENV = ["BULLPEN_HOME", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_SESSION_ID", "FAKE_BEHAVIOR"];

let repo: string;
let home: string;
let brief: string;
let session: string;
let previous: Record<string, string | undefined>;

beforeEach(async () => {
  previous = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
  home = await makeTempDir("bullpen-home-");
  process.env.BULLPEN_HOME = home;
  process.env.CLAUDE_CONFIG_DIR = path.join(home, "claude");
  process.env.FAKE_BEHAVIOR = "success";
  delete process.env.CLAUDE_CODE_SESSION_ID;
  repo = await makeRepo();
  brief = await writeBrief(repo);
  session = path.join(home, "session.jsonl");
  await writeFile(session, "", "utf8");
  await addMessage(session, 1000);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupRuns(repo);
  await removeTempDir(repo);
  await removeTempDir(home);
  for (const name of ENV) {
    const value = previous[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

async function lastLine(): Promise<LedgerLine | undefined> {
  return (await readLedger()).at(-1);
}

/** A brief the linter rejects, so no run is produced. */
async function rejectedBrief(): Promise<string> {
  const file = path.join(repo, "rejected.md");
  await writeFile(file, briefContent({ verify: "" }), "utf8");
  return file;
}

function run() {
  return delegate({ brief, backend: "fake", repo, session });
}

describe("e2e: brief and review token capture", () => {
  it("records the brief at delegate and the review at land", async () => {
    await mark({ session });
    await addMessage(session, 300);
    const { report } = await run();

    expect(await lastLine()).toMatchObject({
      measurement: "session-jsonl",
      orchestrator_tokens_spent: { brief: 300, review: 0 },
    });

    await addMessage(session, 40);
    await land(report.run_id, { repo, session });

    expect(await lastLine()).toMatchObject({
      run_id: report.run_id,
      orchestrator_tokens_spent: { brief: 300, review: 40 },
    });
  });

  it("records the review at discard, once", async () => {
    await mark({ session });
    const { report } = await run();
    await addMessage(session, 25);
    await discard(report.run_id, { repo, session });
    await addMessage(session, 99);
    await discard(report.run_id, { repo, session });

    const lines = await readLedger();
    expect(lines).toHaveLength(2);
    expect(lines[1]?.orchestrator_tokens_spent.review).toBe(25);
  });

  it("keeps an unmarked run labelled estimate, with no review", async () => {
    const { report } = await run();
    await land(report.run_id, { repo, session });

    const lines = await readLedger();
    expect(lines.map((line) => line.measurement)).toEqual(["estimate", "estimate"]);
    expect(lines[1]?.orchestrator_tokens_spent).toEqual({ brief: 0, review: 0 });
  });

  it("keeps a run awaiting review when land fails", async () => {
    process.env.FAKE_BEHAVIOR = "badedit";
    await mark({ session });
    const { report } = await run();
    expect(report.status).toBe("failed_verify");
    await addMessage(session, 11);

    await expect(land(report.run_id, { repo, session })).rejects.toThrow(/only successful/);
    await discard(report.run_id, { repo, session });

    expect((await lastLine())?.orchestrator_tokens_spent.review).toBe(11);
  });

  it("leaves the mark pending when a brief is rejected", async () => {
    await mark({ session });
    await addMessage(session, 70);

    await expect(
      delegate({ brief: await rejectedBrief(), backend: "fake", repo, session }),
    ).rejects.toThrow(/brief rejected/);
    await run();

    expect((await lastLine())?.orchestrator_tokens_spent.brief).toBe(70);
  });

  it("measures the good briefs of a batch with a rejected one", async () => {
    await mark({ session });
    await addMessage(session, 11);

    await delegateMany({
      briefs: [await rejectedBrief(), brief],
      backend: "fake",
      repo,
      session,
    });

    const lines = await readLedger();
    expect(lines).toHaveLength(1);
    expect(lines[0]?.orchestrator_tokens_spent.brief).toBe(5);
  });

  it("splits the brief across a batch and measures each review", async () => {
    await mark({ session });
    await addMessage(session, 11);

    const results = await delegateMany({
      briefs: [brief, brief],
      backend: "fake",
      repo,
      session,
      parallel: 2,
    });

    const briefs = (await readLedger()).map((line) => line.orchestrator_tokens_spent.brief);
    expect(briefs.sort((a, b) => a - b)).toEqual([5, 6]);

    await addMessage(session, 8);
    await discard(results[0]!.report!.run_id, { repo, session });
    await addMessage(session, 2);
    await discard(results[1]!.report!.run_id, { repo, session });

    const reviews = (await readLedger())
      .slice(2)
      .map((line) => line.orchestrator_tokens_spent.review);
    expect(reviews).toEqual([8, 2]);
  });

  it("leaves the mark pending when a whole batch is rejected", async () => {
    await mark({ session });
    await addMessage(session, 30);
    await delegateMany({ briefs: [await rejectedBrief()], backend: "fake", repo, session });
    await run();

    expect((await lastLine())?.orchestrator_tokens_spent.brief).toBe(30);
  });

  it("still delegates when the session state is unreadable", async () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    await mkdir(path.join(home, "sessions"), { recursive: true });
    await writeFile(path.join(home, "sessions", "session.json"), "{", "utf8");

    const { report } = await run();

    expect(report.status).toBe("success");
    expect((await lastLine())?.measurement).toBe("estimate");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("bullpen: warning:"));
  });

  it("still lands when the ledger has a malformed line", async () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    await mark({ session });
    const { report } = await run();
    await appendFile(ledgerPath(), "nope\n", "utf8");

    await expect(land(report.run_id, { repo, session })).resolves.toMatchObject({
      merged: true,
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("invalid ledger line"));
  });

  it("says whether the brief will be measured", async () => {
    expect(await mark({ session })).toBe(
      "marked session session; brief tokens are counted from here",
    );
    expect(await mark({})).toBe(
      "no Claude session found; this run will be labelled estimate",
    );
  });
});
