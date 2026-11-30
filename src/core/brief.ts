import { readFile } from "node:fs/promises";
import { z } from "zod";
import { parse as parseYaml, stringify as toYaml } from "yaml";

export const TASK_CLASSES = [
  "tests",
  "refactor",
  "migration",
  "boilerplate",
  "docs",
  "explore",
  "bugfix",
  "review",
] as const;

export type TaskClass = (typeof TASK_CLASSES)[number];

const filesSchema = z.preprocess(
  (value) => {
    if (typeof value === "string") {
      return value
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
    }
    return value;
  },
  z.array(z.string().min(1)).default([]),
);

/** PLAN.md §4.1 — brief front-matter. */
export const BriefSchema = z.object({
  title: z.string().min(1),
  class: z.enum(TASK_CLASSES),
  files: filesSchema,
  verify: z.string().default(""),
  timeout_sec: z.number().int().positive().default(900),
  privacy: z.enum(["normal", "private"]).default("normal"),
  max_cost_usd: z.number().nonnegative().default(0),
});

export type Brief = z.infer<typeof BriefSchema>;

export interface ParsedBrief {
  brief: Brief;
  body: string;
  raw: string;
  path?: string;
}

export class BriefError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BriefError";
  }
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/;

export function parseBrief(raw: string, source = "brief"): ParsedBrief {
  const match = FRONTMATTER.exec(raw);
  if (!match) {
    throw new BriefError(
      `${source}: missing YAML front-matter (expected a leading "---" block)`,
    );
  }

  let frontmatter: unknown;
  try {
    frontmatter = parseYaml(match[1] ?? "");
  } catch (error) {
    throw new BriefError(`${source}: invalid YAML front-matter: ${String(error)}`);
  }

  const parsed = BriefSchema.safeParse(frontmatter);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new BriefError(`${source}: invalid brief front-matter: ${details}`);
  }

  return {
    brief: parsed.data,
    body: (match[2] ?? "").trim(),
    raw,
    path: source,
  };
}

export async function parseBriefFile(filePath: string): Promise<ParsedBrief> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (error) {
    throw new BriefError(`cannot read brief ${filePath}: ${String(error)}`);
  }
  return parseBrief(raw, filePath);
}

const SECRET_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/, "private key block"],
  [/\bsk-[A-Za-z0-9_-]{16,}/, "OpenAI-style sk- key"],
  [/\bghp_[A-Za-z0-9]{20,}/, "GitHub personal access token"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/, "GitHub fine-grained token"],
  [/\bAKIA[0-9A-Z]{16}\b/, "AWS access key id"],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/, "Slack token"],
  [/\bAIza[0-9A-Za-z_-]{30,}/, "Google API key"],
  [
    /\b(?:api[_-]?key|secret|password|passwd|access[_-]?token|auth[_-]?token)\s*[:=]\s*["']?[A-Za-z0-9_\-]{16,}/i,
    "key/token/password assignment",
  ],
];

export interface InlineBrief {
  goal: string;
  class: string;
  files: string[];
  verify: string;
  private?: boolean;
}

const MAX_TITLE_CHARS = 72;

/**
 * A brief given on the command line. Writing a brief file costs the
 * orchestrator extra turns; the worker prompt already adds the standard rules.
 */
export function inlineBrief(options: InlineBrief): ParsedBrief {
  const goal = options.goal.trim();
  const firstLine = goal.split(/\r?\n/)[0] ?? "";
  const frontmatter = toYaml({
    title: firstLine.slice(0, MAX_TITLE_CHARS).trim(),
    class: options.class,
    files: options.files.flatMap((entry) =>
      entry
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0),
    ),
    verify: options.verify,
    privacy: options.private ? "private" : "normal",
  });
  return parseBrief(`---\n${frontmatter}---\n## Goal\n\n${goal}\n`, "inline brief");
}

/**
 * PLAN.md §9: reject missing verify/files, .env files and obvious secrets.
 * Returns human-readable issues; an empty array means the brief is valid.
 */
export function lintBrief(parsed: ParsedBrief): string[] {
  const issues: string[] = [];

  if (parsed.brief.files.length === 0) {
    issues.push("brief.files must list at least one file or directory");
  }
  if (parsed.brief.verify.trim() === "") {
    issues.push("brief.verify must contain a verify command");
  }
  if (parsed.body.trim() === "") {
    issues.push("brief body is empty");
  }

  for (const file of parsed.brief.files) {
    if (/(^|\/)\.env(\.|$|\/)/.test(file)) {
      issues.push(`brief.files must not include environment files: ${file}`);
    }
  }

  for (const [pattern, label] of SECRET_PATTERNS) {
    if (pattern.test(parsed.raw)) {
      issues.push(`brief looks like it contains a secret (${label})`);
    }
  }

  return issues;
}
