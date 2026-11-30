// Stands in for `claude -p` in the eval harness tests. It never calls a model.
// STANDIN selects a behavior: solve | delegate | nosession | fail | hang.
// STANDIN_SOLUTION is a directory copied over the workspace.
import { execSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const behavior = process.env.STANDIN ?? "solve";
const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("0.0.0 (stand-in)\n");
  process.exit(0);
}
const sessionId = args[args.indexOf("--session-id") + 1];
const prompt = readFileSync(0, "utf8");

function solve() {
  if (process.env.STANDIN_SOLUTION) {
    cpSync(process.env.STANDIN_SOLUTION, process.cwd(), { recursive: true, force: true });
  }
}

function writeSession() {
  const config = process.env.CLAUDE_CONFIG_DIR ?? path.join(os.tmpdir(), "standin-claude");
  const dir = path.join(config, "projects", "standin");
  mkdirSync(dir, { recursive: true });
  const usage = {
    input_tokens: 100,
    output_tokens: 50,
    cache_creation_input_tokens: 30,
    cache_read_input_tokens: 200,
  };
  writeFileSync(
    path.join(dir, `${sessionId}.jsonl`),
    `${JSON.stringify({ type: "assistant", message: { id: "msg_standin", usage } })}\n`,
  );
}

function delegate() {
  writeFileSync(
    "brief.md",
    [
      "---",
      "title: Stand-in edit",
      "class: tests",
      "files: [target.txt]",
      "verify: node --version",
      "timeout_sec: 60",
      "---",
      "## Goal",
      `Handle a ${prompt.length}-character request.`,
      "",
    ].join("\n"),
  );
  const out = execSync("bullpen delegate --brief brief.md --backend fake", { encoding: "utf8" });
  const runId = /run (\S+):/.exec(out)?.[1];
  execSync(`bullpen land ${runId}`);
}

if (behavior === "hang") {
  writeSession();
  setInterval(() => {}, 1000);
} else if (behavior === "fail") {
  process.stderr.write("Error: not logged in\n");
  process.exit(1);
} else {
  if (behavior === "delegate") delegate();
  solve();
  if (behavior !== "nosession") writeSession();
  process.stdout.write(
    `${JSON.stringify({ type: "result", is_error: false, total_cost_usd: 0.01 })}\n`,
  );
}
