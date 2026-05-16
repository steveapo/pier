#!/usr/bin/env node
// Production entry point.
//
// Handle --version and --help BEFORE booting Ink — Ink swallows argv
// and renders a TUI, which is the wrong UX for a one-shot flag.
//
// Then import the bundled dist. We use dynamic import (not `node dist/cli.js`
// via spawn) so signals and exit codes propagate cleanly.

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const distPath = resolve(root, "dist/cli.js");
const srcPath = resolve(root, "src/cli.tsx");
const pkgPath = resolve(root, "package.json");

// --- one-shot flags --------------------------------------------------

const args = process.argv.slice(2);
const hasFlag = (...names) => names.some((n) => args.includes(n));

if (hasFlag("--version", "-v")) {
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    console.log(pkg.version);
  } catch {
    console.log("unknown");
  }
  process.exit(0);
}

if (hasFlag("--help", "-h")) {
  console.log(`pier — TUI dashboard for local dev servers

Usage:
  pier                        Open the dashboard
  pier list                   Print discovered dev servers as text, exit
  pier kill <pid>             Stop a server by pid
  pier kill :<port>           Stop the server listening on <port>
  pier doctor                 Check required tools (lsof, ps, pgrep, …)
  pier --start <project-id>   Open dashboard with this project pre-launched
  pier --procfile <path>      Launch every entry from a Heroku-style Procfile
  pier --version, -v          Print version and exit
  pier --help, -h             Print this help and exit

In the dashboard:
  list view    ↑↓ select · n launcher · s stop · r restart · l logs · o browser
               x forget · q / Esc Esc quit
  logs view    j/k or PgUp/PgDn scroll · g jump to live · / search · n/N next/prev
               a/e/w/h filter (all/errors/warns/http) · s stop · r restart
  launcher     ↑↓ select · Enter launch / open picker · D remove · Esc back

Config: ~/.pier/projects.json (created on first run)
Logs:   ~/.pier/logs/<id>.log (one file per managed process)
Env:    NO_COLOR=1 disables colour output
Docs:   https://github.com/steveapo/pier
`);
  process.exit(0);
}

// --- main launch -----------------------------------------------------

if (existsSync(distPath)) {
  // Normal path — installed from npm or after `pnpm build`.
  await import(distPath);
} else if (existsSync(srcPath)) {
  // Dev path — someone cloned the repo and ran `pier` without building.
  // Try tsx + source so they can iterate without a build step.
  const { spawn } = await import("node:child_process");
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);

  let tsxBin;
  try {
    tsxBin = require.resolve("tsx/cli", { paths: [root] });
  } catch {
    console.error(
      "pier: dist/ is missing and tsx isn't installed.\n" +
        "Run `pnpm install && pnpm build` in the project root.",
    );
    process.exit(1);
  }

  const child = spawn(process.execPath, [tsxBin, srcPath, ...args], {
    stdio: "inherit",
    env: process.env,
  });
  child.on("exit", (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else process.exit(code ?? 0);
  });
} else {
  // Published install where dist somehow vanished — reinstall is the cure.
  console.error(
    "pier: this install is broken — neither dist/cli.js nor src/ are present.\n" +
      "Try `pnpm install -g @steveapo/pier` again, or report the issue at\n" +
      "https://github.com/steveapo/pier/issues",
  );
  process.exit(1);
}
