// Idle auto-stop policy.
//
// v2 signal: a managed server is considered idle when BOTH are true for N minutes:
//   1. no stdout/stderr line written
//   2. no ESTABLISHED TCP connection to its listening port(s)
//
// Why AND, not OR:
//   - stdout-silent + serving = "a worker quietly handling cron" → keep
//   - stdout-noisy + no connections = "spinning on a watch loop" → keep
//   - silent + no connections for 15 min = "yeah, nobody's using this" → stop
//
// The connection check uses lsof per server, called from cli.tsx every
// ~30s. That's the same cadence as the idle check; we don't need to be
// faster — the threshold is in minutes.

import { execa } from "execa";
import type { ServerEntry } from "./types.js";

export type IdleHit = { id: string; idleMs: number };

/**
 * Count ESTABLISHED TCP connections to any of the given local ports.
 * Used to decide whether a managed server has live traffic.
 */
export const countEstablishedConnections = async (ports: ReadonlyArray<number>): Promise<number> => {
  if (ports.length === 0) return 0;
  try {
    const portArgs = ports.flatMap((p) => ["-iTCP:" + p]);
    const { stdout } = await execa(
      "lsof",
      ["-nP", "-sTCP:ESTABLISHED", ...portArgs],
      { reject: false, timeout: 2000 },
    );
    // Header row + one row per established conn. Count non-empty body lines.
    const lines = stdout.split("\n").filter(Boolean);
    return Math.max(0, lines.length - 1);
  } catch {
    return 0;
  }
};

/**
 * Pick managed entries that are idle by BOTH the stdout and the connection
 * signal. Caller is expected to have already updated entry.lastConnectionAt
 * via a recent connection sweep (see refreshConnections).
 */
export const findIdle = (
  entries: ReadonlyArray<ServerEntry>,
  idleMinutes: number,
  now = Date.now(),
): IdleHit[] => {
  if (idleMinutes <= 0) return [];
  const thresholdMs = idleMinutes * 60 * 1000;
  const hits: IdleHit[] = [];
  for (const e of entries) {
    if (e.source !== "managed") continue;
    if (e.status !== "running") continue;

    const stdoutSilentMs = now - (e.lastActivityAt ?? e.startedAt ?? now);
    const connSilentMs = now - (e.lastConnectionAt ?? e.startedAt ?? now);
    // Both must exceed the threshold.
    const idleMs = Math.min(stdoutSilentMs, connSilentMs);
    if (stdoutSilentMs >= thresholdMs && connSilentMs >= thresholdMs) {
      hits.push({ id: e.id, idleMs });
    }
  }
  return hits;
};

export const formatDuration = (ms: number): string => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h${m}m`;
  if (m > 0) return `${m}m${sec}s`;
  return `${sec}s`;
};
