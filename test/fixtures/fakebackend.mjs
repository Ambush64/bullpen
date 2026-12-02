#!/usr/bin/env node
// Deterministic stub worker used by the Phase 1 tests.
// Select a behavior with FAKE_BEHAVIOR=success|429|crash|hang|badedit.
import { execSync } from "node:child_process";
import { appendFileSync, existsSync, writeFileSync } from "node:fs";

// argv[3]/argv[4] let tests create per-backend behaviors without sharing env.
const behavior = process.argv[3] ?? process.env.FAKE_BEHAVIOR ?? "success";
const target = process.argv[4] ?? process.env.FAKE_TARGET ?? "target.txt";
const prompt = process.argv[2] ?? "";

function emit(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function ensureTarget() {
  if (!existsSync(target)) {
    writeFileSync(target, "", "utf8");
  }
}

const reviewing = /^## (Review pass|Revision)$/m.test(prompt);

// The review-* behaviors write the same first version and differ afterwards.
if (behavior.startsWith("review-")) {
  ensureTarget();
  if (!reviewing) {
    appendFileSync(target, "// fake edit\n", "utf8");
    emit({ summary: "First pass done.", risks: ["none"], usage: { input: 1200, output: 80 } });
  } else if (behavior === "review-adds") {
    appendFileSync(target, "// review edit\n", "utf8");
    emit({
      summary: "Review done.",
      risks: ["Review found a gap."],
      usage: { input: 300, output: 20 },
    });
  } else if (behavior === "review-breaks") {
    writeFileSync(target, "BROKEN\n", "utf8");
    writeFileSync("stray.txt", "left behind\n", "utf8");
    emit({ summary: "Review done.", risks: ["unsure"] });
  } else {
    writeFileSync(target, "half written\n", "utf8");
    process.stderr.write("TypeError: fake crash during review\n");
    process.exit(2);
  }
  process.exit(0);
}

// Other workers find nothing to add when asked to review.
if (reviewing) {
  emit({ summary: "Nothing to add.", risks: ["none"] });
  process.exit(0);
}

switch (behavior) {
  case "success": {
    ensureTarget();
    appendFileSync(target, "// fake edit\n", "utf8");
    emit({
      summary: `Fake backend completed a ${prompt.length}-character brief and edited ${target}.`,
      risks: ["No real model was called."],
      usage: { input: 1200, output: 80 },
    });
    process.exit(0);
    break;
  }

  case "clean": {
    ensureTarget();
    appendFileSync(target, "// fake edit\n", "utf8");
    emit({ summary: "Fake backend finished.", risks: ["none"] });
    process.exit(0);
    break;
  }

  // Misbehaving workers, for the landing safety tests.
  case "commits":
  case "commit-crash": {
    ensureTarget();
    appendFileSync(target, "// fake edit\n", "utf8");
    writeFileSync("outside.txt", "not in the brief\n", "utf8");
    execSync('git add -A && git commit -qm "worker commit"');
    if (behavior === "commit-crash") {
      process.stderr.write("TypeError: fake crash after committing\n");
      process.exit(2);
    }
    emit({ summary: "Committed it myself.", risks: ["none"] });
    process.exit(0);
    break;
  }

  case "switches": {
    execSync("git checkout -q -b somewhere-else-" + process.pid);
    appendFileSync(target, "// fake edit\n", "utf8");
    emit({ summary: "Moved.", risks: ["none"] });
    process.exit(0);
    break;
  }

  case "noop": {
    emit({ summary: "All done.", risks: ["none"] });
    process.exit(0);
    break;
  }

  case "slow": {
    ensureTarget();
    appendFileSync(target, "// fake edit\n", "utf8");
    setTimeout(() => {
      emit({ summary: "Slow but done.", risks: ["none"] });
      process.exit(0);
    }, 6000);
    break;
  }

  case "silent": {
    ensureTarget();
    appendFileSync(target, "// fake edit\n", "utf8");
    emit({ summary: "Done, without a word about risks." });
    process.exit(0);
    break;
  }

  case "429": {
    process.stderr.write("Error: 429 rate limit exceeded: out of extra usage\n");
    process.exit(1);
    break;
  }

  case "crash": {
    process.stderr.write("TypeError: fake crash at fakebackend.mjs:1\n");
    process.exit(2);
    break;
  }

  case "hang": {
    process.stdout.write("fake worker hanging\n");
    process.on("SIGTERM", () => {
      // Deliberately ignore SIGTERM so the runner must kill the process group.
    });
    setInterval(() => {}, 1000);
    break;
  }

  case "badedit": {
    writeFileSync(target, "BROKEN\n", "utf8");
    emit({
      summary: "Fake backend wrote an edit that should fail verification.",
      risks: ["verify is expected to fail"],
      usage: { input: 900, output: 20 },
    });
    process.exit(0);
    break;
  }

  default: {
    process.stderr.write(`unknown FAKE_BEHAVIOR: ${behavior}\n`);
    process.exit(3);
  }
}
