export type NormalizedEvent =
  | { type: "text"; text: string }
  | { type: "tool"; name: string; detail?: string }
  | { type: "usage"; input?: number; output?: number }
  | { type: "error"; message: string }
  | { type: "done"; summary?: string; risks?: string[] };
