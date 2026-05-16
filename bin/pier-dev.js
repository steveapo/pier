#!/usr/bin/env node
// Dev entry point — always uses tsx against src/. Used by `pnpm dev`
// for friction-free iteration without rebuilding.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const entry = resolve(root, "src/cli.tsx");

const require = createRequire(import.meta.url);
const tsxBin = require.resolve("tsx/cli", { paths: [root] });

const child = spawn(process.execPath, [tsxBin, entry, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: process.env,
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
