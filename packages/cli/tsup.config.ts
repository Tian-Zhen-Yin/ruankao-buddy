import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/cli.ts", "src/index.ts"],
  format: ["esm"],
  platform: "node",
  target: "node24",
  outDir: "dist",
  clean: true,
  dts: true,
  // 打包为全自包含单文件：买家包（dist/agent-kit）内嵌引擎时无需 node_modules / npm 发布
  noExternal: [
    /^@ruankao-buddy\//,
    "hono",
    "@hono/node-server",
    "zod",
    /^@modelcontextprotocol\//
  ]
});
