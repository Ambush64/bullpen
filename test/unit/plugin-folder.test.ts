import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { packageRoot } from "../../src/util/paths.js";

// plugin/ is what gets submitted to the Claude plugin directory, which takes no
// hooks, scripts or package files from an unverified organization.
const folder = path.join(packageRoot(), "plugin");

async function files(dir = folder): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory()
        ? files(full)
        : Promise.resolve([path.relative(folder, full).replaceAll("\\", "/")]);
    }),
  );
  return nested.flat().sort();
}

const text = async (file: string): Promise<string> =>
  (await readFile(path.join(packageRoot(), file), "utf8")).replace(/\r\n/g, "\n");

describe("directory plugin folder", () => {
  it("holds only the manifest, icon, skill, command and documents", async () => {
    expect(await files()).toEqual([
      ".claude-plugin/icon.png",
      ".claude-plugin/plugin.json",
      "LICENSE",
      "README.md",
      "commands/bullpen.md",
      "skills/bullpen/SKILL.md",
      "skills/bullpen/references/brief-template.md",
      "skills/bullpen/references/reference.md",
    ]);
  });

  it("keeps the licence the same as the original", async () => {
    expect(await text("plugin/LICENSE")).toBe(await text("LICENSE"));
  });

  // The directory rejects install steps, shell and package-manager text, variables,
  // settings and credential file names, hook names and agent file names.
  it.each([
    ".claude-plugin/plugin.json",
    "README.md",
    "commands/bullpen.md",
    "skills/bullpen/SKILL.md",
    "skills/bullpen/references/brief-template.md",
    "skills/bullpen/references/reference.md",
  ])("keeps %s free of text the directory rejects", async (file) => {
    const body = await text(`plugin/${file}`);

    expect(body).not.toMatch(/\bnpm\b|\bnpx\b|curl |git clone|install|```(bash|sh)/i);
    expect(body).not.toMatch(/\$[A-Za-z_{]|\.env\b|\.mcp|settings\.json|CLAUDE\.md|AGENTS\.md/);
    expect(body).not.toMatch(/SessionStart|UserPromptSubmit|allowedTools|hooks?\b/i);
  });

  it("has the same name and version as the package", async () => {
    const manifest = JSON.parse(await text("plugin/.claude-plugin/plugin.json"));
    const pkg = JSON.parse(await text("package.json"));

    expect(manifest.name).toBe("bullpen");
    expect(manifest.version).toBe(pkg.version);
    expect(manifest).not.toHaveProperty("hooks");
  });

  it("shows no install command or key variable in its readme", async () => {
    const readme = await text("plugin/README.md");

    expect(readme).not.toMatch(/npm |curl |git clone|\$[A-Z_]+/);
  });

  // The directory requires saying that another model writes the answer, and whose.
  it("names who runs the other models, in the readme and the listing", async () => {
    const readme = await text("plugin/README.md");
    const { description } = JSON.parse(await text("plugin/.claude-plugin/plugin.json"));

    expect(readme).toMatch(/another AI model writes/i);
    expect(description).toMatch(/another AI model writes/i);
    for (const who of [
      "Anomaly",
      "Kilo Code",
      "OpenRouter",
      "OpenAI",
      "Moonshot AI",
      "Google",
      "Alibaba",
      "Mistral AI",
      "Anthropic",
      "Ollama",
    ]) {
      expect(readme).toContain(who);
    }
    for (const who of ["Anomaly", "Kilo Code", "OpenRouter", "OpenAI", "Google"]) {
      expect(description).toContain(who);
    }
  });

  // A new worker definition must be added to the notice.
  it("has a notice row for every worker", async () => {
    const readme = await text("plugin/README.md");
    const ids = (await readdir(path.join(packageRoot(), "backends")))
      .map((file) => file.replace(/\.yaml$/, ""))
      .filter((id) => id !== "fake");

    for (const id of ids) expect(readme).toContain(`\`${id}\``);
  });

  it("has a square PNG icon the directory accepts", async () => {
    const png = await readFile(path.join(folder, ".claude-plugin", "icon.png"));

    expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
    const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    expect(width).toBe(height);
    expect(width).toBeGreaterThanOrEqual(512);
    expect(width).toBeLessThanOrEqual(2048);
    expect(png.length).toBeLessThan(2_000_000);
  });
});
