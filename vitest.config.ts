import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@ruankao-buddy/db": path.resolve(import.meta.dirname, "packages/db/src/index.ts"),
      "@ruankao-buddy/core": path.resolve(import.meta.dirname, "packages/core/src/index.ts"),
      "@ruankao-buddy/charts": path.resolve(import.meta.dirname, "packages/charts/src/index.ts"),
      "@ruankao-buddy/server": path.resolve(import.meta.dirname, "packages/server/src/index.ts"),
      "@ruankao-buddy/mcp": path.resolve(import.meta.dirname, "packages/mcp/src/index.ts")
    }
  },
  test: {
    include: ["packages/*/test/**/*.test.ts", "contract-tests/**/*.test.ts"],
    environment: "node"
  }
});
