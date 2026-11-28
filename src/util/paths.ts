import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Root of the Bullpen package (works from src/ and dist/). */
export function packageRoot(): string {
  return fileURLToPath(new URL("../../", import.meta.url));
}

/** ~/.bullpen, or BULLPEN_HOME when set (tests use a temp dir). */
export function bullpenHome(): string {
  const override = process.env.BULLPEN_HOME;
  if (override && override.trim() !== "") {
    return path.resolve(override);
  }
  return path.join(os.homedir(), ".bullpen");
}

/** Report paths with forward slashes on every platform. */
export function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}
