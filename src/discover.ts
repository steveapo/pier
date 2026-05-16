// Auto-discover dev servers via lsof.
//
// We use `lsof -iTCP -sTCP:LISTEN -P -n -F pcn` because:
//   - `-iTCP -sTCP:LISTEN` filters to TCP sockets in LISTEN state (i.e. servers).
//   - `-P` keeps port numbers as numbers (no /etc/services translation).
//   - `-n` skips DNS resolution (faster + no network).
//   - `-F pcn` outputs in machine-readable field form, with one field per line:
//       p<pid>     starts a process record
//       c<command> command name
//       n<addr>    listening address (one line per file descriptor)
//     This is much more robust than parsing the columnar form which can
//     break when COMMAND contains spaces.

import { execa } from "execa";
import type { ServerEntry } from "./types.js";

const DEV_COMMANDS = new Set([
  "node",
  "node",
  "deno",
  "bun",
  "python",
  "python3",
  "ruby",
  "rails",
  "puma",
  "uvicorn",
  "gunicorn",
  "hugo",
  "rustc",
  "cargo",
  "esbuild",
  "vite",
  "webpack",
]);

const DEV_PORT_RANGE: [number, number] = [3000, 9999];

const isDevPort = (port: number): boolean => {
  if (port >= DEV_PORT_RANGE[0] && port <= DEV_PORT_RANGE[1]) return true;
  // Common outliers worth surfacing
  return [80, 443, 1234, 1313, 2368, 19000, 19001, 19002].includes(port);
};

const isDevCommand = (cmd: string): boolean => {
  // lsof can truncate the command name; do a prefix-friendly check.
  const lower = cmd.toLowerCase();
  for (const c of DEV_COMMANDS) {
    if (lower === c || lower.startsWith(c)) return true;
  }
  return false;
};

type RawProcess = {
  pid: number;
  command: string;
  ports: number[];
};

const parseLsof = (output: string): RawProcess[] => {
  const procs: RawProcess[] = [];
  let cur: RawProcess | null = null;

  for (const line of output.split("\n")) {
    if (!line) continue;
    const tag = line[0];
    const rest = line.slice(1);

    if (tag === "p") {
      if (cur) procs.push(cur);
      cur = { pid: Number(rest), command: "", ports: [] };
    } else if (tag === "c" && cur) {
      cur.command = rest;
    } else if (tag === "n" && cur) {
      // "n" lines look like "*:3000", "127.0.0.1:5173", "[::1]:8080"
      const portMatch = rest.match(/:(\d+)$/);
      if (portMatch) {
        const port = Number(portMatch[1]);
        if (!cur.ports.includes(port)) cur.ports.push(port);
      }
    }
  }
  if (cur) procs.push(cur);
  return procs;
};

/** Best-effort cwd lookup for a pid. Returns null on failure. */
const getCwd = async (pid: number): Promise<string | null> => {
  try {
    const { stdout } = await execa("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], {
      reject: false,
      timeout: 1500,
    });
    for (const line of stdout.split("\n")) {
      if (line.startsWith("n")) return line.slice(1);
    }
  } catch {
    /* ignore */
  }
  return null;
};

/** Process start time in ms epoch, via `ps -o lstart=`. Null if unavailable. */
const getStartedAt = async (pid: number): Promise<number | null> => {
  try {
    const { stdout } = await execa("ps", ["-o", "lstart=", "-p", String(pid)], {
      reject: false,
      timeout: 1000,
    });
    const trimmed = stdout.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : null;
  } catch {
    return null;
  }
};

export type DiscoverOptions = {
  /** Skip these pids — usually the ones we manage ourselves. */
  excludePids?: Set<number>;
  /** Enrich with cwd + start time. Costs one lsof + one ps per pid. */
  enrich?: boolean;
};

export const discoverServers = async (opts: DiscoverOptions = {}): Promise<ServerEntry[]> => {
  const { excludePids = new Set(), enrich = true } = opts;

  let raw: string;
  try {
    const result = await execa("lsof", ["-iTCP", "-sTCP:LISTEN", "-P", "-n", "-F", "pcn"], {
      reject: false,
      timeout: 4000,
    });
    raw = result.stdout;
  } catch {
    return [];
  }

  const all = parseLsof(raw);
  const filtered = all.filter(
    (p) =>
      p.ports.some(isDevPort) && isDevCommand(p.command) && !excludePids.has(p.pid),
  );

  // Deduplicate by pid — lsof can repeat a process across IPv4/IPv6.
  const byPid = new Map<number, RawProcess>();
  for (const p of filtered) {
    const existing = byPid.get(p.pid);
    if (!existing) {
      byPid.set(p.pid, p);
    } else {
      for (const port of p.ports) {
        if (!existing.ports.includes(port)) existing.ports.push(port);
      }
    }
  }

  const entries: ServerEntry[] = [];
  const now = Date.now();
  for (const proc of byPid.values()) {
    const entry: ServerEntry = {
      id: `pid-${proc.pid}`,
      source: "discovered",
      pid: proc.pid,
      command: proc.command,
      ports: proc.ports.sort((a, b) => a - b),
      status: "running",
      lastActivityAt: now,
    };

    if (enrich) {
      const [cwd, startedAt] = await Promise.all([getCwd(proc.pid), getStartedAt(proc.pid)]);
      if (cwd) entry.cwd = cwd;
      if (startedAt) entry.startedAt = startedAt;
    }

    entries.push(entry);
  }

  return entries.sort((a, b) => (a.ports[0] ?? 0) - (b.ports[0] ?? 0));
};

/** Kill a discovered process. SIGTERM first, escalate to SIGKILL if still alive. */
export const stopByPid = async (pid: number): Promise<void> => {
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return; // already dead
  }
  // give it 3s, then SIGKILL
  await new Promise((r) => setTimeout(r, 3000));
  try {
    process.kill(pid, 0); // throws if dead — good
    process.kill(pid, "SIGKILL");
  } catch {
    /* dead, perfect */
  }
};
