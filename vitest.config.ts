import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The eval fixture repo has node:test files that vitest must not collect.
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
