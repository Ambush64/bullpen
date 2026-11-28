import type { Report } from "../../src/core/report.js";

export function makeReport(overrides: Partial<Report> = {}): Report {
  return {
    run_id: "2026-01-01T00-00-00Z-abcd",
    status: "success",
    backend: "fake",
    model: "fake-1",
    attempts: [{ backend: "fake", result: "success" }],
    summary: "done",
    files_changed: ["target.txt"],
    diffstat: "1 file changed, 1 insertion(+)",
    verify: { cmd: "node verify.mjs", exit_code: 0, tail: "" },
    risks: [],
    worker_tokens: { input: 1000, output: 100, source: "reported" },
    duration_sec: 1.2,
    worktree: ".bullpen/wt/2026-01-01T00-00-00Z-abcd",
    branch: "bullpen/2026-01-01T00-00-00Z-abcd",
    ...overrides,
  };
}
