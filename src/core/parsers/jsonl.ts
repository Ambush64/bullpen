import { extractSections } from "./text.js";
import { extractUsage } from "./json.js";
import type { NormalizedEvent } from "./types.js";

interface LooseObject {
  [key: string]: unknown;
}

function isObject(value: unknown): value is LooseObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/**
 * Tolerant JSONL parser for codex `--json` and similar event streams.
 * Unknown events are ignored rather than failing the run.
 */
export function parseJsonl(stdout: string): NormalizedEvent[] {
  const events: NormalizedEvent[] = [];
  const texts: string[] = [];
  let sawJson = false;

  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "") continue;

    let value: unknown;
    try {
      value = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isObject(value)) continue;
    sawJson = true;

    const type = stringValue(value.type) ?? "";
    const item = isObject(value.item) ? value.item : undefined;

    if (type === "error" || value.error !== undefined) {
      const message =
        stringValue(value.message) ?? stringValue(value.error) ?? "worker reported an error";
      events.push({ type: "error", message });
    }

    const usage = extractUsage(value);
    if (usage) {
      events.push({ type: "usage", ...usage });
    }

    if (item) {
      const itemType = stringValue(item.type) ?? "";
      if (itemType === "agent_message" || itemType === "assistant_message") {
        const text = stringValue(item.text) ?? stringValue(item.content);
        if (text) {
          events.push({ type: "text", text });
          texts.push(text);
        }
      } else if (itemType !== "") {
        const detail = stringValue(item.command) ?? stringValue(item.path);
        events.push({
          type: "tool",
          name: itemType,
          ...(detail !== undefined ? { detail } : {}),
        });
      }
      continue;
    }

    const text =
      stringValue(value.text) ??
      (isObject(value.part) ? stringValue(value.part.text) : undefined) ??
      (isObject(value.delta) ? stringValue(value.delta.text) : undefined) ??
      (isObject(value.message) ? stringValue(value.message.content) : undefined);
    if (text) {
      events.push({ type: "text", text });
      texts.push(text);
    }

    if (type.includes("tool") || type.includes("function_call")) {
      const name =
        stringValue(value.name) ??
        stringValue(value.tool) ??
        (isObject(value.function) ? stringValue(value.function.name) : undefined);
      if (name) {
        events.push({ type: "tool", name });
      }
    }
  }

  if (!sawJson && stdout.trim() !== "") {
    return [{ type: "text", text: stdout.trim() }];
  }

  const last = texts.length > 0 ? texts[texts.length - 1] : undefined;
  if (last) {
    const { summary, risks } = extractSections(last);
    events.push({
      type: "done",
      summary: summary ?? last,
      ...(risks.length > 0 ? { risks } : {}),
    });
  }

  return events;
}
