// Shared types for pier.

export type LogLevel = "info" | "warn" | "error" | "request" | "system";

export type LogLine = {
  ts: number;
  level: LogLevel;
  text: string;
};

export type ServerSource = "discovered" | "managed";

export type ServerStatus = "starting" | "running" | "stopped" | "crashed";

export type ServerEntry = {
  /** Stable id: pid for discovered processes, generated id for managed. */
  id: string;
  source: ServerSource;
  pid?: number;
  command: string;
  cmdline?: string;
  cwd?: string;
  ports: number[];
  status: ServerStatus;
  /** ms epoch */
  startedAt?: number;
  /** ms epoch — last stdout/stderr line for managed, or last lsof refresh for discovered */
  lastActivityAt?: number;
  /** Managed-only — captured stdout/stderr ring buffer */
  logs?: LogLine[];
  /** Managed-only — original project config */
  projectId?: string;
  projectLabel?: string;
  /** Managed-only — counters since boot */
  counts?: { errors: number; warnings: number };
  /**
   * Managed-only — the actual server pid (e.g. node), as opposed to `pid`
   * which is the spawned shell. Populated by reconcileWithLsof once the
   * tree settles. Use this for metrics + browser-open targeting.
   */
  serverPid?: number;
  /** Resource metrics, refreshed periodically. RSS in bytes, CPU in %. */
  rssBytes?: number;
  cpuPercent?: number;
  /** Idle-detection helpers — last time we observed an ESTABLISHED conn. */
  lastConnectionAt?: number;
};

export type ProjectConfig = {
  id: string;
  label: string;
  cwd: string;
  /** e.g. "pnpm dev" — run via shell so user's existing scripts work */
  command: string;
  /** Expected port (informational; we still detect actual port via lsof) */
  port?: number;
  /** Override idle timeout in minutes (default 15) */
  idleMinutes?: number;
};

export type PierConfig = {
  /** Default idle timeout in minutes — 0 disables auto-stop */
  idleMinutes: number;
  projects: ProjectConfig[];
};
