import { parseJson } from "./json.js";
import { parseJsonl } from "./jsonl.js";
import { parseText } from "./text.js";
import type { NormalizedEvent } from "./types.js";

export type { NormalizedEvent } from "./types.js";

export function parseOutput(
  format: "text" | "json" | "jsonl",
  stdout: string,
): NormalizedEvent[] {
  switch (format) {
    case "json":
      return parseJson(stdout);
    case "jsonl":
      return parseJsonl(stdout);
    case "text":
      return parseText(stdout);
  }
}

export function collectText(events: NormalizedEvent[]): string {
  return events
    .filter((event): event is Extract<NormalizedEvent, { type: "text" }> => event.type === "text")
    .map((event) => event.text)
    .join("\n")
    .trim();
}

export function collectSummary(events: NormalizedEvent[]): string | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.type === "done" && event.summary !== undefined) {
      return event.summary;
    }
  }
  return undefined;
}

export function collectRisks(events: NormalizedEvent[]): string[] {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.type === "done" && event.risks !== undefined) {
      return event.risks;
    }
  }
  return [];
}

export function collectUsage(
  events: NormalizedEvent[],
): { input: number; output: number } | undefined {
  const usage = events.filter(
    (event): event is Extract<NormalizedEvent, { type: "usage" }> => event.type === "usage",
  );
  if (usage.length === 0) return undefined;

  return usage.reduce(
    (total, event) => ({
      input: total.input + (event.input ?? 0),
      output: total.output + (event.output ?? 0),
    }),
    { input: 0, output: 0 },
  );
}

export function collectErrors(events: NormalizedEvent[]): string[] {
  return events
    .filter((event): event is Extract<NormalizedEvent, { type: "error" }> => event.type === "error")
    .map((event) => event.message);
}
