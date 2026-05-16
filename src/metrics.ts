// Sample RAM + CPU for a set of PIDs via a single `ps` invocation.
//
// Why one ps call for all pids (not one per managed entry):
//   - On macOS, fork+exec is ~5ms; doing it per-pid per-tick scales badly
//     when each managed server has a tree of 4–6 descendants.
//   - `ps -p p1,p2,p3 -o pid=,rss=,pcpu=` returns one line per pid; we
//     map by pid and the registry sums across each entry's tree.
//
// Units:
//   - RSS is reported by ps in kilobytes on macOS → convert to bytes.
//   - %CPU is "current" — averaged over the last ~5 seconds of scheduling
//     by macOS, NOT total CPU since spawn. That's what we want.
//
// Caveat: %CPU can exceed 100 on multi-core systems (one core = 100%).
// A Next.js dev hitting all cores during a full rebuild will momentarily
// show 400%+. We pass it through unmodified — that's useful information.

import { execa } from "execa";

export type PidMetrics = {
  rssBytes: number;
  cpuPercent: number;
};

/** Returns a map of pid → metrics for the requested pids that still exist. */
export const samplePids = async (pids: ReadonlyArray<number>): Promise<Map<number, PidMetrics>> => {
  const out = new Map<number, PidMetrics>();
  if (pids.length === 0) return out;

  // De-dupe and cap. Past ~512 pids per call you start hitting argv
  // length limits on some systems; pier will never realistically get there.
  const uniq = Array.from(new Set(pids)).slice(0, 512);

  try {
    const { stdout } = await execa(
      "ps",
      ["-p", uniq.join(","), "-o", "pid=,rss=,pcpu="],
      { reject: false, timeout: 1500 },
    );
    for (const line of stdout.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      // ps prints multiple spaces between columns; split on whitespace.
      const parts = trimmed.split(/\s+/);
      if (parts.length < 3) continue;
      const pid = Number(parts[0]);
      const rssKb = Number(parts[1]);
      const cpu = Number(parts[2]);
      if (!pid || Number.isNaN(rssKb) || Number.isNaN(cpu)) continue;
      out.set(pid, { rssBytes: rssKb * 1024, cpuPercent: cpu });
    }
  } catch {
    /* ignore — surface as "metrics unavailable" rather than crash */
  }

  return out;
};

/** Human format for RSS bytes: 384 MB, 1.2 GB, etc. */
export const formatBytes = (bytes: number | undefined): string => {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
};

export const formatCpu = (pct: number | undefined): string => {
  if (pct === undefined) return "—";
  if (pct < 10) return `${pct.toFixed(1)}%`;
  return `${Math.round(pct)}%`;
};
