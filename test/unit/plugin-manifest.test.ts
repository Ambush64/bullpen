import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { packageRoot } from "../../src/util/paths.js";

async function readJson<T>(relative: string): Promise<T> {
  return JSON.parse(await readFile(path.join(packageRoot(), relative), "utf8")) as T;
}

describe("Claude plugin packaging", () => {
  it("declares a valid manifest using the default component layout", async () => {
    const manifest = await readJson<{
      name: string;
      version: string;
      description: string;
      author: { name: string };
    }>(".claude-plugin/plugin.json");
    const pkg = await readJson<{ version: string; description: string }>("package.json");

    expect(manifest.name).toBe("bullpen");
    expect(manifest.version).toBe(pkg.version);
    expect(manifest.description).toBe(pkg.description);
    expect(manifest.author.name.length).toBeGreaterThan(0);
    await expect(access(path.join(packageRoot(), "skills", "bullpen", "SKILL.md"))).resolves.toBeUndefined();
    await expect(access(path.join(packageRoot(), "commands", "bullpen.md"))).resolves.toBeUndefined();
    await expect(access(path.join(packageRoot(), "hooks", "hooks.json"))).resolves.toBeUndefined();
  });

  it("exposes the repository as a marketplace with a relative plugin source", async () => {
    const marketplace = await readJson<{
      name: string;
      owner: { name: string };
      plugins: Array<{ name: string; source: string }>;
    }>(".claude-plugin/marketplace.json");

    expect(marketplace.name).toBe("bullpen");
    expect(marketplace.owner.name.length).toBeGreaterThan(0);
    expect(marketplace.plugins).toEqual([
      expect.objectContaining({ name: "bullpen", source: "./" }),
    ]);
  });

  it("wires the mode-aware hook through the plugin root", async () => {
    const hooks = await readJson<{
      hooks: {
        UserPromptSubmit: Array<{
          hooks: Array<{ type: string; command: string }>;
        }>;
      };
    }>("hooks/hooks.json");

    const command = hooks.hooks.UserPromptSubmit[0]?.hooks[0];
    expect(command?.type).toBe("command");
    expect(command?.command).toContain("${CLAUDE_PLUGIN_ROOT}");
    expect(command?.command).toContain("/hooks/user-prompt-submit.sh");
  });
});
