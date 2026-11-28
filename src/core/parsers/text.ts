import type { NormalizedEvent } from "./types.js";

export interface ExtractedSections {
  summary?: string;
  risks: string[];
}

/** Reads "## Summary" and "## Risks" from a worker's final markdown message. */
export function extractSections(text: string): ExtractedSections {
  const sections = new Map<string, string[]>();
  let current: string | undefined;

  for (const line of text.split(/\r?\n/)) {
    const heading = /^#{1,6}\s+(.+?)\s*$/.exec(line);
    if (heading) {
      current = (heading[1] ?? "").toLowerCase();
      sections.set(current, []);
      continue;
    }
    if (current) {
      sections.get(current)?.push(line);
    }
  }

  const summaryRaw = (sections.get("summary") ?? []).join("\n").trim();
  const risksRaw = (sections.get("risks") ?? []).join("\n").trim();
  const risks = risksRaw
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*]\s*/, "").trim())
    .filter(Boolean);

  return {
    ...(summaryRaw !== "" ? { summary: summaryRaw } : {}),
    risks,
  };
}

export function parseText(stdout: string): NormalizedEvent[] {
  const text = stdout.trim();
  if (text === "") {
    return [];
  }

  const { summary, risks } = extractSections(text);
  const events: NormalizedEvent[] = [{ type: "text", text }];

  if (summary !== undefined || risks.length > 0) {
    events.push({
      type: "done",
      ...(summary !== undefined ? { summary } : {}),
      ...(risks.length > 0 ? { risks } : {}),
    });
  }

  return events;
}
