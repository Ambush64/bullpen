import type { BackendDefinition } from "../registry.js";
import { runNative, type NativeRunOptions, type NativeRunResult } from "./native.js";

export interface AcpRunOptions extends NativeRunOptions {
  backend: BackendDefinition & { transport: "acp" };
}

/**
 * PLAN.md §5: ACP backends shell out to `acpx <agent> exec "<prompt>"`.
 * The command is built by registry.acpBackend(), so this transport only
 * validates the definition and reuses the native spawn/parse path.
 */
export async function runAcp(options: AcpRunOptions): Promise<NativeRunResult> {
  if (options.backend.transport !== "acp") {
    throw new Error(`backend ${options.backend.id} is not an ACP backend`);
  }
  if (!options.backend.acp_agent) {
    throw new Error(`ACP backend ${options.backend.id} is missing acp_agent`);
  }
  return runNative(options);
}
