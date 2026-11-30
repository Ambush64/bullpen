import { appendFile } from "node:fs/promises";

let nextMessage = 0;

/** Appends one Claude usage line worth `output` tokens to a session file. */
export async function addMessage(file: string, output: number): Promise<void> {
  nextMessage += 1;
  const line = {
    type: "assistant",
    message: { id: `msg_${nextMessage}`, usage: { output_tokens: output } },
  };
  await appendFile(file, `${JSON.stringify(line)}\n`, "utf8");
}
