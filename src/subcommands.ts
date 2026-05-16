// One-shot subcommands that exit without opening the TUI.
//
// Each handler returns a promise; the caller in cli.tsx awaits it and
// then process.exit(). Booting Ink for these would be wasteful — the
// whole point is "do one thing and get out."

import { execa } from "execa";
import { discoverServers, stopByPid } from "./discover.js";

/** `pier list` — print discovered dev servers as text, exit. */
export const runList = async (): Promise<number> => {
  const entries = await discoverServers({ enrich: true });
  if (entries.length === 0) {
    console.log("pier: no dev servers detected on common ports.");
    return 0;
  }
  console.log(`pier: ${entries.length} dev server(s) listening`);
  for (const e of entries) {
    const port = e.ports[0] ? `:${e.ports[0]}` : "—";
    const cwd = e.cwd ? ` (${e.cwd})` : "";
    console.log(`  pid ${e.pid}  ${e.command}${port}${cwd}`);
  }
  return 0;
};

/** `pier kill <pid|:port>` — stop a specific server, exit. */
export const runKill = async (target: string | undefined): Promise<number> => {
  if (!target) {
    console.error("pier kill: missing argument — pass a pid or :port.");
    return 1;
  }
  let pid: number | undefined;

  if (target.startsWith(":")) {
    // Port lookup.
    const port = Number(target.slice(1));
    if (!Number.isInteger(port) || port <= 0) {
      console.error(`pier kill: invalid port "${target}"`);
      return 1;
    }
    const entries = await discoverServers({ enrich: false });
    const hit = entries.find((e) => e.ports.includes(port));
    if (!hit) {
      console.error(`pier kill: no dev server listening on port ${port}`);
      return 1;
    }
    pid = hit.pid;
  } else {
    pid = Number(target);
    if (!Number.isInteger(pid) || pid <= 0) {
      console.error(`pier kill: "${target}" is not a valid pid or :port`);
      return 1;
    }
  }

  if (!pid) return 1;
  console.log(`pier: stopping pid ${pid}…`);
  await stopByPid(pid);
  console.log(`pier: pid ${pid} stopped.`);
  return 0;
};

/** `pier doctor` — verify required external tools are present + report versions. */
export const runDoctor = async (): Promise<number> => {
  // Just check the binary is on PATH (via `which`) rather than invoking
  // it with a version flag. `ps`/`pgrep` have different flags on BSD vs
  // GNU and we'd false-positive depending on platform.
  type Check = { name: string; required: boolean };
  const checks: Check[] = [
    { name: "lsof", required: true },
    { name: "ps", required: true },
    { name: "pgrep", required: true },
    { name: "node", required: true },
    { name: "osascript", required: false }, // macOS only
    { name: "open", required: false }, // macOS browser-open
    { name: "xdg-open", required: false }, // Linux browser-open
  ];

  let failedRequired = 0;
  console.log("pier doctor — checking required tools…\n");

  for (const c of checks) {
    try {
      const r = await execa("which", [c.name], { reject: false, timeout: 1500 });
      const path = r.stdout.trim();
      if (r.exitCode === 0 && path) {
        console.log(`  ✓ ${c.name.padEnd(12)} ${path}`);
      } else {
        console.log(
          `  ${c.required ? "✗" : "·"} ${c.name.padEnd(12)} (not on PATH)${c.required ? "  REQUIRED MISSING" : "  (optional)"}`,
        );
        if (c.required) failedRequired++;
      }
    } catch {
      console.log(
        `  ${c.required ? "✗" : "·"} ${c.name.padEnd(12)} (lookup failed)${c.required ? "  REQUIRED MISSING" : ""}`,
      );
      if (c.required) failedRequired++;
    }
  }

  console.log(
    `\nNode: ${process.version}  ·  platform: ${process.platform}  ·  arch: ${process.arch}`,
  );
  console.log(
    failedRequired === 0
      ? "\nAll required tools present."
      : `\n${failedRequired} required tool(s) missing — pier will not work fully.`,
  );
  return failedRequired === 0 ? 0 : 1;
};
