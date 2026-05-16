// Procfile parser — heroku-style "name: command" per line.
//
// Format (a subset of the Heroku spec — we don't need the full thing):
//   web:      pnpm dev
//   worker:   pnpm worker
//   # comments and blank lines are ignored
//
// We translate each line into a transient ProjectConfig pier can launch.
// The id is the line's name; cwd is the procfile's directory.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { ProjectConfig } from "./types.js";

const LINE_RE = /^([A-Za-z0-9_-]+):\s*(.+?)\s*$/;

export const parseProcfile = (path: string): ProjectConfig[] => {
  const abs = resolve(path);
  const raw = readFileSync(abs, "utf8");
  const cwd = dirname(abs);
  const out: ProjectConfig[] = [];
  for (const rawLine of raw.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(LINE_RE);
    if (!m) continue;
    out.push({
      id: `procfile-${m[1]}`,
      label: m[1],
      cwd,
      command: m[2],
    });
  }
  return out;
};
