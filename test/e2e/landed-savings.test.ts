import { appendFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { delegate } from "../../src/commands/delegate.js";
import { discard } from "../../src/commands/discard.js";
import { land } from "../../src/commands/land.js";
import { mark } from "../../src/commands/mark.js";
import { ledgerPath, readLedger } from "../../src/core/ledger.js";
import {
  cleanupRuns,
  makeRepo,
  makeTempDir,
  removeTempDir,
  writeBrief,
} from "../helpers/repo.js";
import { addMessage } from "../helpers/session.js";

const ENV = ["BULLPEN_HOME", "CLAUDE_CODE_SESSION_ID", "FAKE_BEHAVIOR"];
// The fake backend reports 1200 input and 80 output tokens.
const ESTIMATE = 800;

let repo: string;
let home: string;
let brief: string;
let previous: Record<string, string | undefined>;

beforeEach(async () => {
  previous = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
  home = await makeTempDir("bullpen-home-");
  process.env.BULLPEN_HOME = home;
  process.env.FAKE_BEHAVIOR = "success";
  delete process.env.CLAUDE_CODE_SESSION_ID;
  repo = await makeRepo();
  brief = await writeBrief(repo);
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

function run() {
  return delegate({ brief, backend: "fake", repo });
}

describe("e2e: avoided tokens count only for landed runs", () => {
  it("credits nothing at delegate and the estimate at land, once", async () => {
    const { report } = await run();
    expect((await readLedger())[0]).toMatchObject({
      est_orchestrator_tokens_avoided: 0,
      net_saved_est: 0,
    });

    await land(report.run_id, { repo });
    await land(report.run_id, { repo });

    const lines = await readLedger();
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({
      est_orchestrator_tokens_avoided: ESTIMATE,
      net_saved_est: ESTIMATE,
      measurement: "estimate",
      ts: lines[0]?.ts,
    });
  });

  it("subtracts measured brief and review tokens from a landed run", async () => {
    const session = path.join(home, "session.jsonl");
    await writeFile(session, "", "utf8");
    await mark({ session });
    await addMessage(session, 300);
    const { report } = await delegate({ brief, backend: "fake", repo, session });
    expect((await readLedger()).at(-1)?.net_saved_est).toBe(-300);

    await addMessage(session, 40);
    await land(report.run_id, { repo, session });

    expect((await readLedger()).at(-1)).toMatchObject({
      orchestrator_tokens_spent: { brief: 300, review: 40 },
      est_orchestrator_tokens_avoided: ESTIMATE,
      net_saved_est: ESTIMATE - 340,
      measurement: "session-jsonl",
    });
  });

  it("credits nothing for a discarded run", async () => {
    const { report } = await run();
    await discard(report.run_id, { repo });

    expect((await readLedger()).at(-1)?.est_orchestrator_tokens_avoided).toBe(0);
  });

  it("keeps the credit when a landed run is discarded", async () => {
    const { report } = await run();
    await land(report.run_id, { repo });
    await discard(report.run_id, { repo });

    expect((await readLedger()).at(-1)?.est_orchestrator_tokens_avoided).toBe(ESTIMATE);
  });

  it("credits nothing when land is refused", async () => {
    process.env.FAKE_BEHAVIOR = "badedit";
    const { report } = await run();

    await expect(land(report.run_id, { repo })).rejects.toThrow(/only successful/);

    expect(await readLedger()).toHaveLength(1);
  });

  it("still lands, with a warning, when the ledger cannot be read", async () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    const { report } = await run();
    await appendFile(ledgerPath(), "nope\n", "utf8");

    await expect(land(report.run_id, { repo })).resolves.toMatchObject({ merged: true });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("invalid ledger line"));
  });

  it("leaves a run the ledger does not have alone", async () => {
    const { report } = await run();
    await writeFile(ledgerPath(), "", "utf8");

    await land(report.run_id, { repo });

    expect(await readLedger()).toEqual([]);
  });
});
