// Persist the set of managed servers across pier invocations.
//
// On graceful quit (q or Ctrl+C through the cleanup handler), we drop a
// snapshot of running projects to ~/.pier/session.json. On startup, if
// that file is recent enough we offer to relaunch them.
//
// "Recent enough": 4 hours. After that we assume you've moved on. The
// snapshot is intentionally minimal — just enough to reconstruct each
// ProjectConfig — so it stays a few hundred bytes.

import { existsSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ProjectConfig } from "./types.js";

const SESSION_DIR = join(homedir(), ".pier");
const SESSION_FILE = join(SESSION_DIR, "session.json");
const MAX_AGE_MS = 4 * 60 * 60 * 1000;

export type SavedSession = {
  savedAt: number;
  projects: ProjectConfig[];
};

const ensureDir = async (): Promise<void> => {
  if (!existsSync(SESSION_DIR)) await mkdir(SESSION_DIR, { recursive: true });
};

export const saveSession = async (projects: ProjectConfig[]): Promise<void> => {
  if (projects.length === 0) {
    await clearSession();
    return;
  }
  try {
    await ensureDir();
    const data: SavedSession = { savedAt: Date.now(), projects };
    await writeFile(SESSION_FILE, JSON.stringify(data, null, 2), "utf8");
  } catch {
    // Best-effort. If we can't persist, the user just doesn't get
    // restore — they're not blocked from quitting.
  }
};

/** Load and return the saved session if it exists and isn't stale. */
export const loadSession = async (): Promise<SavedSession | null> => {
  if (!existsSync(SESSION_FILE)) return null;
  try {
    const raw = await readFile(SESSION_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<SavedSession>;
    if (!parsed.savedAt || !parsed.projects?.length) return null;
    if (Date.now() - parsed.savedAt > MAX_AGE_MS) return null;
    return parsed as SavedSession;
  } catch {
    return null;
  }
};

export const clearSession = async (): Promise<void> => {
  try {
    if (existsSync(SESSION_FILE)) await unlink(SESSION_FILE);
  } catch {
    /* ignore */
  }
};
