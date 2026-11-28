import { describe, expect, it } from "vitest";
import { BriefError, lintBrief, parseBrief } from "../../src/core/brief.js";
import { briefContent } from "../helpers/repo.js";

describe("brief parsing", () => {
  it("parses front-matter, body and defaults", () => {
    const parsed = parseBrief(briefContent({ title: "Add tests" }), "brief.md");

    expect(parsed.brief.title).toBe("Add tests");
    expect(parsed.brief.class).toBe("tests");
    expect(parsed.brief.files).toEqual(["target.txt"]);
    expect(parsed.brief.verify).toBe("node verify.mjs");
    expect(parsed.brief.timeout_sec).toBe(30);
    expect(parsed.brief.privacy).toBe("normal");
    expect(parsed.brief.max_cost_usd).toBe(0);
    expect(parsed.body).toContain("## Goal");
  });

  it("accepts a comma-separated files string", () => {
    const parsed = parseBrief(
      briefContent().replace("files: [target.txt]", "files: target.txt, src/a.ts"),
    );
    expect(parsed.brief.files).toEqual(["target.txt", "src/a.ts"]);
  });

  it("rejects a brief without front-matter", () => {
    expect(() => parseBrief("## Goal\nnothing")).toThrow(BriefError);
  });

  it("rejects an invalid task class", () => {
    expect(() => parseBrief(briefContent({ class: "not-a-class" }))).toThrow(BriefError);
  });
});

describe("brief linting", () => {
  it("reports missing files and verify", () => {
    const parsed = parseBrief(
      briefContent({ files: [], verify: "" }).replace("verify: \n", 'verify: ""\n'),
    );
    const issues = lintBrief(parsed);
    expect(issues.join("\n")).toContain("brief.files");
    expect(issues.join("\n")).toContain("brief.verify");
  });

  it("rejects .env files", () => {
    const parsed = parseBrief(briefContent({ files: [".env.local"] }));
    expect(lintBrief(parsed).join("\n")).toContain("environment files");
  });

  it("rejects obvious secrets", () => {
    const parsed = parseBrief(
      briefContent({ body: "## Goal\nUse sk-abcdefghijklmnopqrstuvwxyz123456 to call the API." }),
    );
    expect(lintBrief(parsed).join("\n")).toContain("secret");
  });

  it("accepts a clean brief", () => {
    expect(lintBrief(parseBrief(briefContent()))).toEqual([]);
  });
});
