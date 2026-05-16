// Stateless helpers that operate on a registry's `byId` map.
//
// These all take the map as a parameter (rather than living on the
// registry class) so they're individually testable and don't carry the
// class's hidden listener state.

import { descendantPids } from "./ptree.js";
import type { ServerEntry } from "./types.js";
import type { Managed } from "./process-spawn.js";

export type PidMetrics = { rssBytes: number; cpuPercent: number };

/**
 * Walk pgrep descendants for every running managed entry, replacing
 * each entry's `descendants` set. Crashed/stopped entries get their
 * sets cleared.
 */
export const refreshDescendantTrees = async (byId: Map<string, Managed>): Promise<void> => {
  await Promise.all(
    Array.from(byId.values()).map(async (m) => {
      if (m.entry.status !== "running" && m.entry.status !== "starting") {
        m.descendants.clear();
        return;
      }
      if (!m.entry.pid) return;
      m.descendants = await descendantPids(m.entry.pid);
    }),
  );
};

/** Find a managed entry that owns this pid by direct match or descendant tree. */
export const findOwnerByPid = (byId: Map<string, Managed>, pid: number): Managed | null => {
  for (const m of byId.values()) {
    if (m.entry.pid === pid) return m;
    if (m.descendants.has(pid)) return m;
  }
  return null;
};

/**
 * Find a managed entry whose cwd matches the given path. Used as a
 * fallback when the descendant tree hasn't caught up yet — covers the
 * brief window after spawn before pgrep walks pick up the new child.
 * Prefers entries without a `serverPid` (freshly spawned).
 */
export const findOwnerByCwd = (
  byId: Map<string, Managed>,
  cwd: string | undefined,
): Managed | null => {
  if (!cwd) return null;
  let best: Managed | null = null;
  for (const m of byId.values()) {
    if (m.entry.status !== "running" && m.entry.status !== "starting") continue;
    if (m.entry.cwd !== cwd) continue;
    if (!m.entry.serverPid) return m;
    best = best ?? m;
  }
  return best;
};

/**
 * Bucket each raw discovered entry into either a managed owner (folding
 * port + serverPid into the managed entry) or the "truly external" list.
 * Returns the external list plus whether any managed entries changed.
 */
export const bucketDiscovered = (
  rawDiscovered: ServerEntry[],
  byId: Map<string, Managed>,
): { remaining: ServerEntry[]; anyChanged: boolean } => {
  const remaining: ServerEntry[] = [];
  let anyChanged = false;

  for (const d of rawDiscovered) {
    if (!d.pid) {
      remaining.push(d);
      continue;
    }
    const owner = findOwnerByPid(byId, d.pid) ?? findOwnerByCwd(byId, d.cwd);
    if (!owner) {
      remaining.push(d);
      continue;
    }
    // Adopt the pid into the descendant set so subsequent ticks hit
    // the fast path even before the next pgrep walk.
    owner.descendants.add(d.pid);

    const ports = Array.from(new Set([...(owner.entry.ports ?? []), ...d.ports]));
    const portsChanged = ports.length !== (owner.entry.ports?.length ?? 0);
    const pidChanged = owner.entry.serverPid !== d.pid;

    if (portsChanged || pidChanged) {
      owner.entry.ports = ports.sort((a, b) => a - b);
      owner.entry.serverPid = d.pid;
      anyChanged = true;
    }
  }

  return { remaining, anyChanged };
};

/**
 * Apply RSS + CPU samples to every running managed entry, summing
 * across each entry's descendant tree so users see the *total* footprint
 * (Next.js dev = node + swc + esbuild workers).
 *
 * Returns true if any entry's metrics actually changed.
 */
export const applyMetricsToTree = (
  byId: Map<string, Managed>,
  metricsByPid: Map<number, PidMetrics>,
): boolean => {
  let changed = false;
  for (const m of byId.values()) {
    if (m.entry.status !== "running") continue;

    let rss = 0;
    let cpu = 0;
    const pids = [m.entry.pid, ...m.descendants];
    for (const pid of pids) {
      if (!pid) continue;
      const v = metricsByPid.get(pid);
      if (!v) continue;
      rss += v.rssBytes;
      cpu += v.cpuPercent;
    }
    const nextRss = rss || undefined;
    const nextCpu = cpu || undefined;
    if (nextRss !== m.entry.rssBytes || nextCpu !== m.entry.cpuPercent) {
      m.entry.rssBytes = nextRss;
      m.entry.cpuPercent = nextCpu;
      changed = true;
    }
  }
  return changed;
};

/** Record that an ESTABLISHED connection was just seen for this entry. */
export const noteConnection = (byId: Map<string, Managed>, id: string): void => {
  const m = byId.get(id);
  if (!m) return;
  m.entry.lastConnectionAt = Date.now();
};
