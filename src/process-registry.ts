// The ManagedRegistry — single source of truth for processes pier owns.
//
// Why a registry instead of letting React own child process refs:
//   - Ink re-renders frequently; spawn lifecycle shouldn't ride those.
//   - On Ctrl+C we need a guaranteed cleanup path that kills every
//     child even if the React tree has already torn down.
//   - The registry doubles as the source of truth for managed entries
//     surfaced to React via subscribe().

import { randomUUID } from "node:crypto";
import { saveSession } from "./session.js";
import { spawnManagedProcess, type Managed } from "./process-spawn.js";
import {
  applyMetricsToTree,
  bucketDiscovered,
  noteConnection,
  refreshDescendantTrees,
  type PidMetrics,
} from "./process-reconcile.js";
import type { ProjectConfig, ServerEntry } from "./types.js";

type Listener = (entries: ServerEntry[]) => void;

class ManagedRegistry {
  private byId = new Map<string, Managed>();
  private listeners = new Set<Listener>();

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    l(this.snapshot());
    return () => this.listeners.delete(l);
  }

  snapshot(): ServerEntry[] {
    return Array.from(this.byId.values()).map((m) => ({
      ...m.entry,
      logs: [...(m.entry.logs ?? [])],
    }));
  }

  /** Shell PIDs + every descendant — used to dedupe lsof results. */
  getAllPids(): Set<number> {
    const set = new Set<number>();
    for (const m of this.byId.values()) {
      if (m.entry.pid) set.add(m.entry.pid);
      for (const d of m.descendants) set.add(d);
    }
    return set;
  }

  /** Currently-running project labels — used by session save/restore. */
  runningProjects(): ProjectConfig[] {
    const out: ProjectConfig[] = [];
    for (const m of this.byId.values()) {
      if (m.entry.status !== "running" && m.entry.status !== "starting") continue;
      if (!m.entry.projectId) continue;
      out.push({
        id: m.entry.projectId,
        label: m.entry.projectLabel ?? m.entry.projectId,
        cwd: m.entry.cwd ?? process.cwd(),
        command: m.entry.cmdline ?? "",
        port: m.entry.ports[0],
      });
    }
    return out;
  }

  start(project: ProjectConfig): string {
    const id = randomUUID();
    const m = spawnManagedProcess(
      project,
      id,
      () => this.emit(),
      (managed, code, signal) => {
        managed.entry.status =
          code === 0 || signal === "SIGTERM" ? "stopped" : "crashed";
        managed.entry.logs?.push({
          ts: Date.now(),
          level: "system",
          text: `── process exited (code=${code} signal=${signal}) ──`,
        });
        managed.entry.serverPid = undefined;
        managed.descendants.clear();
        this.emit();
      },
    );
    this.byId.set(id, m);
    this.emit();
    return id;
  }

  async reconcileWithLsof(rawDiscovered: ServerEntry[]): Promise<ServerEntry[]> {
    await refreshDescendantTrees(this.byId);
    const { remaining, anyChanged } = bucketDiscovered(rawDiscovered, this.byId);
    if (anyChanged) this.emit();
    return remaining;
  }

  applyMetrics(metricsByPid: Map<number, PidMetrics>): void {
    if (applyMetricsToTree(this.byId, metricsByPid)) this.emit();
  }

  touchConnection(id: string): void {
    noteConnection(this.byId, id);
    // No emit — the idle tick already follows this with a snapshot read.
  }

  async stop(id: string): Promise<void> {
    const m = this.byId.get(id);
    if (!m) return;
    if (m.entry.status === "stopped" || m.entry.status === "crashed") return;

    try {
      m.child.kill("SIGTERM");
    } catch {
      /* ignore */
    }

    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        try {
          m.child.kill("SIGKILL");
        } catch {
          /* ignore */
        }
        resolve();
      }, 3000);
      m.child.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  async restart(id: string): Promise<string | null> {
    const m = this.byId.get(id);
    if (!m || !m.entry.projectId) return null;
    const project: ProjectConfig = {
      id: m.entry.projectId,
      label: m.entry.projectLabel ?? m.entry.projectId,
      cwd: m.entry.cwd ?? process.cwd(),
      command: m.entry.cmdline ?? "",
      port: m.entry.ports[0],
    };
    await this.stop(id);
    this.byId.delete(id);
    this.emit();
    return this.start(project);
  }

  /** Drop a managed entry from the registry (only if not running). */
  forget(id: string): void {
    const m = this.byId.get(id);
    if (!m) return;
    if (m.entry.status === "running" || m.entry.status === "starting") return;
    this.byId.delete(id);
    this.emit();
  }

  async stopAll(): Promise<void> {
    await Promise.all(Array.from(this.byId.keys()).map((id) => this.stop(id)));
  }

  emit(): void {
    const snap = this.snapshot();
    for (const l of this.listeners) l(snap);
  }
}

export const managed = new ManagedRegistry();

// Belt-and-suspenders cleanup: if the user Ctrl+C's or the process is
// killed, make sure we don't leave orphaned dev servers behind.
const cleanup = async () => {
  try {
    // Snapshot what was running BEFORE stopping (after stop, status is
    // "stopped" and runningProjects() returns nothing).
    await saveSession(managed.runningProjects());
    await managed.stopAll();
  } finally {
    process.exit(0);
  }
};
process.once("SIGINT", cleanup);
process.once("SIGTERM", cleanup);
