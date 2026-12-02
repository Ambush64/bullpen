import { describe, expect, it } from "vitest";
import { classifyFailure } from "../../src/commands/delegate.js";

const kind = (stderr: string, stdout = "", errors: string[] = [], cooldown: string[] = []) =>
  classifyFailure({ stderr, stdout, errors, cooldown });

// A worker's output is full of the code it works on; only its errors say why it failed.
describe("classifyFailure", () => {
  it.each([
    "Error: 401 Unauthorized",
    "HTTP 403 Forbidden",
    "invalid API key",
    "You are not logged in",
    "authentication failed",
  ])("reads %s as a sign-in problem", (message) => {
    expect(kind(message)).toBe("auth");
  });

  it.each(["429 Too Many Requests", "rate limit exceeded", "out of extra usage"])(
    "reads %s as a rate limit",
    (message) => {
      expect(kind(message)).toBe("rate_limited");
    },
  );

  it.each([
    '{"type":"provider.no-route","message":"Model unavailable: opencode/beam-free"}',
    "Upstream request failed: Model is unavailable.",
    "Error: model not found: acme/fast",
    "ProviderModelNotFoundError",
    "Unknown model 'x'",
  ])("reads %s as an unavailable model", (message) => {
    expect(kind("", "", [message])).toBe("unavailable");
  });

  it("reads an empty account balance as a quota problem, not a crash", () => {
    expect(kind("Error: You have no credits remaining. Add credits to continue.")).toBe(
      "rate_limited",
    );
    expect(kind("", "", ["insufficient_quota"])).toBe("rate_limited");
  });

  it("ignores status codes in the work the worker printed", () => {
    const transcript = [
      '{"part":{"text":"expect(res.status).toBe(401) // unauthorized"}}',
      '{"part":{"text":"retry after 429 rate limit"}}',
    ].join("\n");

    expect(kind("TypeError: boom", transcript)).toBe("crash");
  });

  it("ignores numbers and words that merely appear in a stack trace", () => {
    expect(kind("at handler (authentication.test.ts:401:12)")).toBe("crash");
  });

  it("uses the errors a worker reports as events", () => {
    expect(kind("", "", ["401 Unauthorized"])).toBe("auth");
  });

  it("falls back to the end of plain output when there is no other clue", () => {
    expect(kind("", `${"working\n".repeat(30)}Error: not logged in`)).toBe("auth");
    expect(kind("", `not logged in\n${"working\n".repeat(30)}`)).toBe("crash");
  });

  it("honours a backend's own cooldown words", () => {
    expect(kind("daily cap reached", "", [], ["daily cap"])).toBe("rate_limited");
  });
});
