import { defineConfig } from "tsup";

// Bundle src/ into dist/cli.js. We externalise everything in
// package.json `dependencies` (the tsup default) so the consumer's
// package manager fetches ink/react/execa/etc. normally — the standard
// CLI distribution pattern. dist/cli.js stays tiny (~50 KB).

export default defineConfig({
  entry: ["src/cli.tsx"],
  outDir: "dist",
  format: ["esm"],
  target: "node18",
  platform: "node",
  clean: true,
  splitting: false,
  sourcemap: false,
  minify: false,
});
