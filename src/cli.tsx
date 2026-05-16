// Main Ink entry point.
//
// Views: list (default), logs, launcher, link.
// State is intentionally simple — a handful of useState hooks plus a few
// useEffects that merge discovered + managed entries on every tick. We
// don't need Redux/Zustand for a tool of this size.
//
// Cadences (chosen for: cheap on macOS, snappy enough to feel live):
//   - lsof discover + reconcile: every 2.5s
//   - ps metrics sweep:          every 3s
//   - connection sweep + idle:   every 30s (idle threshold is in minutes)

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box, Text, render, useApp, useInput, useStdout } from "ink";
import TextInput from "ink-text-input";
import { discoverServers, stopByPid } from "./discover.js";
import { openUrl } from "./open-url.js";
import { managed } from "./process.js";
import { loadConfig, saveConfig, getConfigPath } from "./config.js";
import { findIdle, countEstablishedConnections } from "./idle.js";
import {
  pickFolder,
  slugify,
  uniqueId,
  sniffExternalCommand,
  type PickedFolder,
} from "./linker.js";
import { samplePids } from "./metrics.js";
import { notify } from "./notify.js";
import { clearSession, loadSession, saveSession, type SavedSession } from "./session.js";
import { Header } from "./components/Header.js";
import { ServerList } from "./components/ServerList.js";
import { LogPane } from "./components/LogPane.js";
import { HelpBar } from "./components/HelpBar.js";
import type { LogLevel, PierConfig, ProjectConfig, ServerEntry } from "./types.js";

const DISCOVER_INTERVAL_MS = 2500;
const METRICS_INTERVAL_MS = 3000;
const IDLE_CHECK_INTERVAL_MS = 30_000;

export type View = "list" | "logs" | "launcher" | "link";

type LinkStage = "label" | "command";

const App: React.FC = () => {
  const { exit } = useApp();
  const { stdout } = useStdout();

  const [config, setConfig] = useState<PierConfig | null>(null);
  const [discovered, setDiscovered] = useState<ServerEntry[]>([]);
  const [managedEntries, setManagedEntries] = useState<ServerEntry[]>([]);
  const [cursor, setCursor] = useState(0);
  const [view, setView] = useState<View>("list");
  const [logFilter, setLogFilter] = useState<LogLevel | "all">("all");
  const [logScrollOffset, setLogScrollOffset] = useState(0);
  const [searchMode, setSearchMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [launcherCursor, setLauncherCursor] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<NodeJS.Timeout | null>(null);

  // Link-flow state.
  const [picked, setPicked] = useState<PickedFolder | null>(null);
  const [linkStage, setLinkStage] = useState<LinkStage>("label");
  const [labelInput, setLabelInput] = useState("");
  const [commandInput, setCommandInput] = useState("");
  const [picking, setPicking] = useState(false);

  // Saved-session restore prompt.
  const [savedSession, setSavedSession] = useState<SavedSession | null>(null);

  // Bookkeeping for notifications — don't spam.
  const errorCountsRef = useRef<Map<string, number>>(new Map());
  const lastErrorNotifyRef = useRef<Map<string, number>>(new Map());
  const lastStatusRef = useRef<Map<string, string>>(new Map());

  // Latest discovered list as a ref, for use inside ticks without
  // forcing the tick effect to re-subscribe whenever discovered changes.
  const discoveredRef = useRef<ServerEntry[]>([]);
  useEffect(() => {
    discoveredRef.current = discovered;
  }, [discovered]);

  const flash = (msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2500);
  };

  // Esc-to-quit confirmation tracker.
  const lastEscAtRef = useRef<number>(0);

  // Load config + saved-session restore prompt once.
  // Also handle PIER_AUTOSTART_ID set by `--start <id>`.
  useEffect(() => {
    loadConfig().then((cfg) => {
      setConfig(cfg);
      const autostartId = process.env.PIER_AUTOSTART_ID;
      if (autostartId) {
        const project = cfg.projects.find((p) => p.id === autostartId);
        if (project) {
          managed.start(project);
          flash(`Started ${project.label}`);
        } else {
          flash(`No project with id "${autostartId}" in config`);
        }
      }
    });
    loadSession().then((s) => {
      if (s && s.projects.length > 0) setSavedSession(s);
    });
  }, []);

  /** Quit gracefully — save which managed servers were running. */
  const gracefulQuit = async () => {
    await saveSession(managed.runningProjects());
    await managed.stopAll();
    exit();
  };

  /** Re-launch every saved project from the prior session. */
  const restoreSavedSession = () => {
    if (!savedSession) return;
    for (const p of savedSession.projects) managed.start(p);
    flash(`Restored ${savedSession.projects.length} server(s)`);
    setSavedSession(null);
    void clearSession();
  };

  const dismissSavedSession = () => {
    setSavedSession(null);
    void clearSession();
  };

  // Subscribe to the managed registry so we re-render on log lines /
  // status changes — and trigger notifications on status / error spikes.
  useEffect(() => {
    return managed.subscribe((entries) => {
      setManagedEntries(entries);

      for (const e of entries) {
        // Crash detection — fire once per status transition.
        const prevStatus = lastStatusRef.current.get(e.id);
        if (prevStatus !== e.status) {
          lastStatusRef.current.set(e.id, e.status);
          if (prevStatus === "running" && e.status === "crashed") {
            void notify({
              title: "pier — crashed",
              subtitle: e.projectLabel ?? e.command,
              message: `${e.projectLabel ?? e.command} exited unexpectedly`,
              sound: "Funk",
            });
          }
        }

        // First-error-in-a-while detection.
        const prevErr = errorCountsRef.current.get(e.id) ?? 0;
        const curErr = e.counts?.errors ?? 0;
        if (curErr > prevErr) {
          const now = Date.now();
          const lastNotify = lastErrorNotifyRef.current.get(e.id) ?? 0;
          // Throttle: at most one "error spike" notification per 60s.
          if (now - lastNotify > 60_000) {
            lastErrorNotifyRef.current.set(e.id, now);
            void notify({
              title: "pier — error",
              subtitle: e.projectLabel ?? e.command,
              message: `${curErr - prevErr} new error line(s)`,
              sound: "Frog",
            });
          }
        }
        errorCountsRef.current.set(e.id, curErr);
      }
    });
  }, []);

  // Poll lsof for discovered servers, then hand the raw list to the
  // managed registry so it can fold matching descendants into managed
  // entries. What's left is truly external.
  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      const allRaw = await discoverServers({ enrich: true });
      if (cancelled) return;
      const trulyExternal = await managed.reconcileWithLsof(allRaw);
      if (cancelled) return;
      setDiscovered(trulyExternal);
    };
    void tick();
    const t = setInterval(tick, DISCOVER_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  // Metrics sweep: ps every managed-tree pid + every discovered server's
  // pid in one call, then route results to the right place.
  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      const managedPids = managed.getAllPids();
      const externalPids = discoveredRef.current
        .map((e) => e.pid)
        .filter((p): p is number => typeof p === "number");
      const all = [...managedPids, ...externalPids];
      if (all.length === 0) return;

      const sample = await samplePids(all);
      if (cancelled) return;

      managed.applyMetrics(sample);

      // Update discovered entries in-place (immutable copy).
      setDiscovered((prev) =>
        prev.map((e) => {
          if (!e.pid) return e;
          const m = sample.get(e.pid);
          if (!m) return e;
          if (e.rssBytes === m.rssBytes && e.cpuPercent === m.cpuPercent) return e;
          return { ...e, rssBytes: m.rssBytes, cpuPercent: m.cpuPercent };
        }),
      );
    };
    void tick();
    const t = setInterval(tick, METRICS_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  // Connection sweep + idle auto-stop. Runs together because the idle
  // decision needs fresh connection data.
  useEffect(() => {
    if (!config) return;
    let cancelled = false;
    const tick = async () => {
      // Refresh lastConnectionAt for each running managed entry.
      const snap = managed.snapshot();
      for (const e of snap) {
        if (e.source !== "managed" || e.status !== "running") continue;
        if (e.ports.length === 0) continue;
        const count = await countEstablishedConnections(e.ports);
        if (cancelled) return;
        if (count > 0) {
          // Update via direct mutation on the registry's internal entry,
          // then emit. We don't expose a method for this because it's a
          // one-caller pattern — keep it local.
          managed.touchConnection(e.id);
        }
      }

      const refreshed = managed.snapshot();
      const idle = findIdle(refreshed, config.idleMinutes);
      for (const hit of idle) {
        const entry = refreshed.find((e) => e.id === hit.id);
        flash(`Auto-stopping idle server (${Math.round(hit.idleMs / 60000)}m)`);
        void notify({
          title: "pier — auto-stopped",
          subtitle: entry?.projectLabel ?? entry?.command ?? "",
          message: `Idle for ${Math.round(hit.idleMs / 60000)} minutes`,
          sound: "Tink",
        });
        void managed.stop(hit.id);
      }
    };
    void tick();
    const t = setInterval(tick, IDLE_CHECK_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [config]);

  /**
   * Enrich discovered entries with a projectLabel when their cwd matches
   * a known project — answers the "why is my dev server showing as
   * `discovered` and not labelled?" confusion when you launched it
   * outside pier but it's registered in your config.
   */
  const allEntries = useMemo<ServerEntry[]>(() => {
    const projectsByCwd = new Map<string, string>();
    for (const p of config?.projects ?? []) projectsByCwd.set(p.cwd, p.label);
    const labelled = discovered.map((e) => {
      const label = e.cwd ? projectsByCwd.get(e.cwd) : undefined;
      return label ? { ...e, projectLabel: `${label} (external)` } : e;
    });
    return [...managedEntries, ...labelled];
  }, [managedEntries, discovered, config]);

  // Clamp cursor whenever list shrinks.
  useEffect(() => {
    if (cursor >= allEntries.length) setCursor(Math.max(0, allEntries.length - 1));
  }, [allEntries.length, cursor]);

  const selected = allEntries[cursor];

  const launcherRowCount = (config?.projects.length ?? 0) + 1;

  /** Kick off the native macOS folder picker, then enter the link view. */
  const startLink = async () => {
    if (picking) return;
    setPicking(true);
    try {
      const folder = await pickFolder();
      if (!folder) {
        flash("Link cancelled");
        return;
      }
      setPicked(folder);
      setLabelInput(folder.defaultLabel);
      setCommandInput(folder.suggestedCommand);
      setLinkStage("label");
      setView("link");
    } finally {
      setPicking(false);
    }
  };

  const submitLink = async () => {
    if (!config || !picked) return;
    const label = labelInput.trim() || picked.defaultLabel;
    const command = commandInput.trim();
    if (!command) {
      flash("Command can't be empty");
      return;
    }
    const id = uniqueId(slugify(label), config.projects);
    const project: ProjectConfig = { id, label, cwd: picked.path, command };
    const next: PierConfig = { ...config, projects: [...config.projects, project] };
    await saveConfig(next);
    setConfig(next);
    flash(`Linked ${label}`);
    setPicked(null);
    setLabelInput("");
    setCommandInput("");
    setLinkStage("label");
    setLauncherCursor(next.projects.length);
    setView("launcher");
  };

  const cancelLink = () => {
    setPicked(null);
    setLabelInput("");
    setCommandInput("");
    setLinkStage("label");
    setView("launcher");
  };

  /** Delete the project at the given launcher row (1-indexed; row 0 is +Add). */
  const removeProject = async (row: number) => {
    if (!config) return;
    const idx = row - 1;
    if (idx < 0 || idx >= config.projects.length) return;
    const removed = config.projects[idx];
    const next: PierConfig = {
      ...config,
      projects: config.projects.filter((_, i) => i !== idx),
    };
    await saveConfig(next);
    setConfig(next);
    setLauncherCursor(Math.min(row, next.projects.length)); // stay near where we were
    flash(`Removed ${removed.label}`);
  };

  /**
   * Claim an externally-launched server: stop it and respawn it as a
   * managed process so logs flow into pier. We sniff the original argv
   * and cwd from ps + lsof.
   */
  const claimDiscovered = async (entry: ServerEntry) => {
    if (entry.source !== "discovered" || !entry.pid) return;
    flash(`Claiming pid ${entry.pid}…`);
    const sniffed = await sniffExternalCommand(entry.pid);
    if (!sniffed) {
      flash("Couldn't sniff the original command — claim aborted");
      return;
    }
    // Stop the external process first so it frees the port.
    await stopByPid(entry.pid);
    // Wait briefly for the port to free.
    await new Promise((r) => setTimeout(r, 500));
    managed.start({
      id: `claimed-${entry.pid}`,
      label: `${entry.command} (claimed)`,
      cwd: sniffed.cwd,
      command: sniffed.command,
      port: entry.ports[0],
    });
    flash(`Restarted under pier — logs are live now`);
    setView("logs");
  };

  useInput((input, k) => {
    if (picking) return;

    if (view === "link") {
      if (k.escape) cancelLink();
      return;
    }

    if (view !== "launcher" && (input === "q" || (k.ctrl && input === "c"))) {
      void gracefulQuit();
      return;
    }

    if (view === "list") {
      // Restore banner is modal-ish: R restores, Esc dismisses. Other
      // keys still work — banner is non-blocking.
      // Capital R only — lowercase `r` is bound to "restart selected" below.
      if (savedSession) {
        if (input === "R") {
          restoreSavedSession();
          return;
        }
        if (k.escape) {
          dismissSavedSession();
          return;
        }
      }

      // Esc-to-quit: double-tap pattern. First Esc flashes the hint,
      // second Esc within 1.5s actually quits. Easier to discover than
      // "press q" and reversible on accidental press.
      if (k.escape) {
        const now = Date.now();
        if (now - lastEscAtRef.current < 1500) {
          void gracefulQuit();
          return;
        }
        lastEscAtRef.current = now;
        flash("Press Esc again to quit");
        return;
      }

      if (k.upArrow) setCursor((c) => Math.max(0, c - 1));
      else if (k.downArrow) setCursor((c) => Math.min(allEntries.length - 1, c + 1));
      else if (input === "l" && selected) setView("logs");
      else if (input === "n") {
        setLauncherCursor(0);
        setView("launcher");
      } else if (input === "s" && selected) {
        if (selected.source === "managed") void managed.stop(selected.id);
        else if (selected.pid) {
          flash(`Stopping pid ${selected.pid}…`);
          void stopByPid(selected.pid);
        }
      } else if (input === "r" && selected && selected.source === "managed") {
        void managed.restart(selected.id);
      } else if (input === "x" && selected && selected.source === "managed") {
        managed.forget(selected.id);
      } else if (input === "o" && selected && selected.ports[0]) {
        openUrl(`http://localhost:${selected.ports[0]}`);
      }
      return;
    }

    if (view === "logs") {
      // Search-input mode: TextInput owns most keys. Only intercept Esc
      // (cancel search, keep query) and let everything else through.
      if (searchMode) {
        if (k.escape) {
          setSearchMode(false);
        }
        return;
      }

      if (k.escape) {
        // First Esc closes search highlight if present, else returns to list.
        if (searchQuery) {
          setSearchQuery("");
        } else {
          setView("list");
          setLogScrollOffset(0);
        }
        return;
      }

      // Discovered → claim flow takes priority over filter-clear shortcut.
      if (input === "c" && selected?.source === "discovered") {
        void claimDiscovered(selected);
        return;
      }

      // Scroll navigation.
      if (input === "j" || k.downArrow) {
        setLogScrollOffset((o) => Math.max(0, o - 1));
        return;
      }
      if (input === "k" || k.upArrow) {
        setLogScrollOffset((o) => o + 1);
        return;
      }
      if (k.pageDown) {
        setLogScrollOffset((o) => Math.max(0, o - 10));
        return;
      }
      if (k.pageUp) {
        setLogScrollOffset((o) => o + 10);
        return;
      }
      if (input === "G" || input === "g") {
        // G = jump to live (vim convention: G = end of file).
        setLogScrollOffset(0);
        return;
      }

      // Search.
      if (input === "/") {
        setSearchMode(true);
        return;
      }
      // n / N = jump to next / prev match by shifting scrollOffset.
      if ((input === "n" || input === "N") && searchQuery && selected?.logs) {
        const filtered =
          logFilter === "all"
            ? selected.logs
            : selected.logs.filter((l) => l.level === logFilter);
        const direction = input === "n" ? -1 : 1; // n = older (back), N = newer
        const startIdx = filtered.length - 1 - logScrollOffset + direction;
        const q = searchQuery.toLowerCase();
        let found = -1;
        if (direction === -1) {
          for (let i = startIdx; i >= 0; i--) {
            if (filtered[i]?.text.toLowerCase().includes(q)) {
              found = i;
              break;
            }
          }
        } else {
          for (let i = startIdx; i < filtered.length; i++) {
            if (filtered[i]?.text.toLowerCase().includes(q)) {
              found = i;
              break;
            }
          }
        }
        if (found !== -1) {
          setLogScrollOffset(filtered.length - 1 - found);
        }
        return;
      }

      // Filter switches.
      if (input === "a") setLogFilter("all");
      else if (input === "e") setLogFilter("error");
      else if (input === "w") setLogFilter("warn");
      else if (input === "h") setLogFilter("request");
      // c (default) clears filter — only fires when not on discovered.
      else if (input === "c") {
        setLogFilter("all");
        setSearchQuery("");
      } else if (input === "s" && selected) {
        if (selected.source === "managed") void managed.stop(selected.id);
        else if (selected.pid) void stopByPid(selected.pid);
      } else if (input === "r" && selected && selected.source === "managed") {
        void managed.restart(selected.id);
      }
      return;
    }

    if (view === "launcher" && config) {
      if (k.escape) {
        setView("list");
        return;
      }
      if (k.upArrow) setLauncherCursor((c) => Math.max(0, c - 1));
      else if (k.downArrow)
        setLauncherCursor((c) => Math.min(launcherRowCount - 1, c + 1));
      else if ((input === "d" || input === "D") && launcherCursor > 0) {
        void removeProject(launcherCursor);
      } else if (k.return) {
        if (launcherCursor === 0) {
          void startLink();
          return;
        }
        const project = config.projects[launcherCursor - 1];
        if (project) {
          managed.start(project);
          flash(`Started ${project.label}`);
          setView("list");
        }
      }
      return;
    }
  });

  if (!config) {
    return <Text>Loading config…</Text>;
  }

  if (
    config.projects.length === 0 &&
    managedEntries.length === 0 &&
    discovered.length === 0 &&
    view === "list"
  ) {
    return (
      <Box flexDirection="column" padding={1}>
        <Text bold color="cyan">pier</Text>
        <Text>No projects configured and no running dev servers detected.</Text>
        <Text>
          Press <Text color="cyan">n</Text> to open the launcher, then <Text color="cyan">Enter</Text> on{" "}
          <Text color="yellow">+ Add new project…</Text> to link one.
        </Text>
        <Text dimColor>Or hand-edit {getConfigPath()}</Text>
      </Box>
    );
  }

  const terminalRows = stdout?.rows ?? 30;
  const logHeight = Math.max(8, terminalRows - 10);

  return (
    <Box flexDirection="column">
      <Header entries={allEntries} idleMinutes={config.idleMinutes} />

      {savedSession && view === "list" && (
        <Box borderStyle="round" borderColor="yellow" paddingX={1} flexDirection="column">
          <Text>
            <Text color="yellow">↻</Text> Last session had{" "}
            <Text bold>{savedSession.projects.length}</Text> server(s) running:{" "}
            <Text dimColor>{savedSession.projects.map((p) => p.label).join(", ")}</Text>
          </Text>
          <Text dimColor>
            Press <Text color="cyan" bold>R</Text> to restore · <Text color="cyan" bold>Esc</Text> to dismiss
          </Text>
        </Box>
      )}

      {view === "list" && <ServerList entries={allEntries} cursor={cursor} />}

      {view === "logs" && (
        <LogPane
          entry={selected}
          filter={logFilter}
          height={logHeight}
          scrollOffset={logScrollOffset}
          searchMode={searchMode}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onSearchSubmit={() => setSearchMode(false)}
        />
      )}

      {view === "launcher" && (
        <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
          <Text bold color="cyan">Launch a project</Text>

          <Box>
            <Text color={launcherCursor === 0 ? "cyan" : "yellow"} bold={launcherCursor === 0}>
              {launcherCursor === 0 ? "› " : "  "}
              + Add new project…
            </Text>
            <Text dimColor>  · opens folder picker</Text>
          </Box>

          {config.projects.length === 0 ? (
            <Text dimColor>  (no projects yet — pick the row above)</Text>
          ) : (
            config.projects.map((p, i) => {
              const rowIdx = i + 1;
              const isSel = rowIdx === launcherCursor;
              return (
                <Box key={p.id}>
                  <Text color={isSel ? "cyan" : undefined} bold={isSel}>
                    {isSel ? "› " : "  "}
                    {p.label}
                  </Text>
                  <Text dimColor>  · {p.command} · {p.cwd}</Text>
                </Box>
              );
            })
          )}
        </Box>
      )}

      {view === "link" && picked && (
        <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
          <Text bold color="cyan">Link project</Text>
          <Box>
            <Text dimColor>folder: </Text>
            <Text>{picked.path}</Text>
          </Box>

          <Box>
            <Text color={linkStage === "label" ? "cyan" : "gray"}>label: </Text>
            {linkStage === "label" ? (
              <TextInput
                value={labelInput}
                onChange={setLabelInput}
                onSubmit={() => setLinkStage("command")}
                placeholder={picked.defaultLabel}
              />
            ) : (
              <Text dimColor>{labelInput || picked.defaultLabel}</Text>
            )}
          </Box>

          <Box>
            <Text color={linkStage === "command" ? "cyan" : "gray"}>command: </Text>
            {linkStage === "command" ? (
              <TextInput
                value={commandInput}
                onChange={setCommandInput}
                onSubmit={() => void submitLink()}
                placeholder={picked.suggestedCommand || "e.g. pnpm dev"}
              />
            ) : (
              <Text dimColor>{commandInput || "(empty)"}</Text>
            )}
          </Box>

          <Text dimColor>
            Enter advances · Esc cancels · auto-detected:{" "}
            {picked.suggestedCommand ? <Text color="green">{picked.suggestedCommand}</Text> : "—"}
          </Text>
        </Box>
      )}

      {picking && (
        <Box paddingX={1}>
          <Text color="cyan">▸ Opening folder picker… (check your menubar for the dialog)</Text>
        </Box>
      )}

      <HelpBar view={view} />

      {toast && (
        <Box paddingX={1}>
          <Text color="magenta">▸ {toast}</Text>
        </Box>
      )}
    </Box>
  );
};

// ────────────────────────────────────────────────────────────────────
// Subcommand dispatch — runs BEFORE Ink mounts so one-shot commands
// (list, kill, doctor) skip the TUI entirely and exit fast.
// --start <id> and --procfile <path> are pre-launch hooks: they spawn
// projects up front, then fall through into the normal interactive UI.
// ────────────────────────────────────────────────────────────────────

const argv = process.argv.slice(2);
const positional = argv.filter((a) => !a.startsWith("-"));
const getFlag = (...names: string[]): string | undefined => {
  for (const n of names) {
    const i = argv.indexOf(n);
    if (i !== -1 && argv[i + 1] && !argv[i + 1].startsWith("-")) return argv[i + 1];
  }
  return undefined;
};

const sub = positional[0];

if (sub === "list" || (!process.stdin.isTTY && !sub && argv.length === 0)) {
  const { runList } = await import("./subcommands.js");
  process.exit(await runList());
}
if (sub === "kill") {
  const { runKill } = await import("./subcommands.js");
  process.exit(await runKill(positional[1]));
}
if (sub === "doctor") {
  const { runDoctor } = await import("./subcommands.js");
  process.exit(await runDoctor());
}

// --start <project-id> and --procfile <path> pre-launch projects, then
// fall through into the normal render flow.
const startId = getFlag("--start");
const procfilePath = getFlag("--procfile");

if (startId) {
  // We can't load config synchronously here; defer to App's mount
  // which we signal via an env var.
  process.env.PIER_AUTOSTART_ID = startId;
}
if (procfilePath) {
  const { parseProcfile } = await import("./procfile.js");
  try {
    const projects = parseProcfile(procfilePath);
    if (projects.length === 0) {
      console.error(`pier: no entries parsed from ${procfilePath}`);
      process.exit(1);
    }
    for (const p of projects) managed.start(p);
  } catch (err) {
    console.error(`pier: failed to read procfile — ${(err as Error).message}`);
    process.exit(1);
  }
}

// Non-TTY fallback (e.g. `pier > out.log` without an explicit subcommand)
// — defer to `list` so the output is useful.
if (!process.stdin.isTTY) {
  const { runList } = await import("./subcommands.js");
  process.exit(await runList());
}

render(<App />);
