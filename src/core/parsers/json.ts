import { extractSections, parseText } from "./text.js";
import type { NormalizedEvent } from "./types.js";

interface LooseObject {
  [key: string]: unknown;
}

function isObject(value: unknown): value is LooseObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numberField(obj: LooseObject, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }
  return undefined;
}

export function extractUsage(value: unknown): { input?: number; output?: number } | undefined {
  if (!isObject(value)) return undefined;
  const usage = isObject(value.usage) ? value.usage : value;
  const input = numberField(usage, [
    "input_tokens",
    "prompt_tokens",
    "inputTokens",
    "input",
  ]);
  const output = numberField(usage, [
    "output_tokens",
    "completion_tokens",
    "outputTokens",
    "output",
  ]);
  if (input === undefined && output === undefined) return undefined;
  return {
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {}),
  };
}

function firstString(obj: LooseObject, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value;
    }
  }
  return undefined;
}

/** Parses one JSON value (object or array of objects) into events. */
export function parseJson(stdout: string): NormalizedEvent[] {
  const text = stdout.trim();
  if (text === "") return [];

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return parseText(text);
  }

  const events: NormalizedEvent[] = [];
  const items = Array.isArray(value) ? value : [value];

  for (const item of items) {
    if (!isObject(item)) continue;

    const usage = extractUsage(item);
    if (usage) {
      events.push({ type: "usage", ...usage });
    }

    const error = firstString(item, ["error", "error_message"]);
    if (error) {
      events.push({ type: "error", message: error });
    }

    const body = firstString(item, [
      "result",
      "text",
      "response",
      "message",
      "content",
      "output",
    ]);
    if (body) {
      events.push({ type: "text", text: body });
    }

    const sections = body ? extractSections(body) : undefined;
    const summary = firstString(item, ["summary"]) ?? sections?.summary;
    const risks = Array.isArray(item.risks)
      ? item.risks.filter((risk): risk is string => typeof risk === "string")
      : (sections?.risks ?? []);
    if (summary || risks.length > 0) {
      events.push({
        type: "done",
        ...(summary ? { summary } : {}),
        ...(risks.length > 0 ? { risks } : {}),
      });
    }
  }

  return events.length > 0 ? events : parseText(text);
}
