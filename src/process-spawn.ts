// Spawn a managed dev-server process and wire log capture.
//
// We keep this separate from the registry so the registry only has to
// say "create a Managed for this project and tell me when stuff happens
// to it" — without owning the spawn details or the stdout-parsing logic.
//
// The handler callbacks are the seam: the registry passes in `onLine`
// (for "re-render React") and `onExit` (for "update status + emit").
// Everything else — line splitting, classification, log buffer, counter
// bumps — happens inside this module.

import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, type WriteStream } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { LineSplitter, classifyLine } from "./parser.js";
import type { LogLine, ProjectConfig, ServerEntry } from "./types.js";

/** How many lines we keep in memory per managed entry. */
export const LOG_BUFFER_SIZE = 5000;

const LOG_DIR = join(homedir(), ".pier", "logs");

const ensureLogDir = (): void => {
  if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });
};

export const logPathFor = (id: string): string => join(LOG_DIR, `${id}.log`);

/** Internal record kept per managed process. */
export type Managed = {
  entry: ServerEntry;
  child: ChildProcess;
  stdoutSplitter: LineSplitter;
  stderrSplitter: LineSplitter;
  /** Cached descendant tree of `entry.pid`, refreshed each lsof tick. */
  descendants: Set<number>;
};

export type OnLineCallback = (m: Managed, line: LogLine) => void;
export type OnExitCallback = (
  m: Managed,
  code: number | null,
  signal: NodeJS.Signals | null,
) => void;

const initialEntry = (project: ProjectConfig, id: string): ServerEntry => ({
  id,
  source: "managed",
  command: project.command,
  cmdline: project.command,
  cwd: project.cwd,
  ports: project.port ? [project.port] : [],
  status: "starting",
  startedAt: Date.now(),
  lastActivityAt: Date.now(),
  logs: [],
  projectId: project.id,
  projectLabel: project.label,
  counts: { errors: 0, warnings: 0 },
});

/**
 * Spawn a project's command and return a Managed struct with handlers
 * wired up. The registry pushes it into its byId map and calls emit().
 */
export const spawnManagedProcess = (
  project: ProjectConfig,
  id: string,
  onLine: OnLineCallback,
  onExit: OnExitCallback,
): Managed => {
  const entry = initialEntry(project, id);

  const child = spawn(project.command, {
    cwd: project.cwd,
    shell: true,
    env: { ...process.env, FORCE_COLOR: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });

  entry.pid = child.pid;
  entry.status = "running";

  // Open a per-process log file. Best-effort — if we can't create the
  // log dir (rare) we keep going without file logging.
  let fileStream: WriteStream | null = null;
  try {
    ensureLogDir();
    fileStream = createWriteStream(logPathFor(id), { flags: "a" });
    fileStream.write(
      `── pier session ${new Date().toISOString()} · ${project.label} · ${project.cwd} ──\n`,
    );
  } catch {
    fileStream = null;
  }

  const managed: Managed = {
    entry,
    child,
    stdoutSplitter: new LineSplitter(),
    stderrSplitter: new LineSplitter(),
    descendants: new Set(),
  };

  const append = (text: string, fromStderr: boolean) => {
    const baseLevel = classifyLine(text);
    // stderr-info-looking lines are at least warnings: dev servers rarely
    // use stderr for happy-path output.
    const level = fromStderr && baseLevel === "info" ? "warn" : baseLevel;
    const line: LogLine = { ts: Date.now(), level, text };
    const logs = managed.entry.logs ?? [];
    logs.push(line);
    if (logs.length > LOG_BUFFER_SIZE) logs.splice(0, logs.length - LOG_BUFFER_SIZE);
    managed.entry.logs = logs;
    managed.entry.lastActivityAt = line.ts;
    if (line.level === "error") managed.entry.counts!.errors += 1;
    if (line.level === "warn") managed.entry.counts!.warnings += 1;
    // Mirror to disk so users can `tail -f ~/.pier/logs/<id>.log` and
    // so logs survive Ctrl+C / restart of pier itself.
    fileStream?.write(`${new Date(line.ts).toISOString()} [${line.level}] ${text}\n`);
    onLine(managed, line);
  };

  child.stdout?.on("data", (buf: Buffer) => {
    for (const line of managed.stdoutSplitter.push(buf.toString("utf8"))) append(line, false);
  });
  child.stderr?.on("data", (buf: Buffer) => {
    for (const line of managed.stderrSplitter.push(buf.toString("utf8"))) append(line, true);
  });

  child.on("exit", (code, signal) => {
    fileStream?.end(
      `── exited (code=${code} signal=${signal}) at ${new Date().toISOString()} ──\n`,
    );
    onExit(managed, code, signal);
  });

  return managed;
};
