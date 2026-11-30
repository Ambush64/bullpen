import { readFile } from "node:fs/promises";

/** Token usage parsed from Claude Code session JSONL `message.usage` blocks. */
export interface ClaudeUsage {
  input: number;
  output: number;
  cache_read: number;
  cache_creation: number;
  /** Sum of all four fields; use for a coarse "tokens spent" number. */
  total: number;
  /** Number of usage blocks that contributed to this total. */
  blocks: number;
}

export const EMPTY_CLAUDE_USAGE: ClaudeUsage = {
  input: 0,
  output: 0,
  cache_read: 0,
  cache_creation: 0,
  total: 0,
  blocks: 0,
};

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : 0;
}

function field(usage: Record<string, unknown>, snake: string, camel: string): number {
  return count(usage[snake] ?? usage[camel]);
}

/**
 * Parse the JSONL files Claude Code writes under
 * `~/.claude/projects/<project>/<session>.jsonl`.
 *
 * Only `message.usage` blocks are read. Malformed lines are ignored so a live
 * session file with a partially written last line does not break measurement.
 * The parser is deliberately tolerant of snake_case and camelCase usage keys.
 */
export function parseClaudeSessionJsonl(text: string): ClaudeUsage {
  const usage: ClaudeUsage = { ...EMPTY_CLAUDE_USAGE };

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "") continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== "object") continue;

    const message = (parsed as { message?: unknown }).message;
    if (message === null || typeof message !== "object") continue;

    const raw = (message as { usage?: unknown }).usage;
    if (raw === null || typeof raw !== "object") continue;

    const block = raw as Record<string, unknown>;
    const input = field(block, "input_tokens", "inputTokens");
    const output = field(block, "output_tokens", "outputTokens");
    const cacheRead = field(block, "cache_read_input_tokens", "cacheReadInputTokens");
    const cacheCreation = field(
      block,
      "cache_creation_input_tokens",
      "cacheCreationInputTokens",
    );

    if (input + output + cacheRead + cacheCreation === 0) continue;

    usage.input += input;
    usage.output += output;
    usage.cache_read += cacheRead;
    usage.cache_creation += cacheCreation;
    usage.blocks += 1;
  }

  usage.total = usage.input + usage.output + usage.cache_read + usage.cache_creation;
  return usage;
}

export async function readClaudeSessionUsage(file: string): Promise<ClaudeUsage> {
  return parseClaudeSessionJsonl(await readFile(file, "utf8"));
}

/** Usage added between two snapshots of the same session file. */
export function usageDelta(before: ClaudeUsage, after: ClaudeUsage): ClaudeUsage {
  const input = Math.max(0, after.input - before.input);
  const output = Math.max(0, after.output - before.output);
  const cacheRead = Math.max(0, after.cache_read - before.cache_read);
  const cacheCreation = Math.max(0, after.cache_creation - before.cache_creation);

  return {
    input,
    output,
    cache_read: cacheRead,
    cache_creation: cacheCreation,
    total: input + output + cacheRead + cacheCreation,
    blocks: Math.max(0, after.blocks - before.blocks),
  };
}
