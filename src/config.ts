// Load and persist pier config at ~/.pier/projects.json.
//
// Validation: we use zod to parse the file. If validation fails we
// log a *clear* per-field error to stderr (instead of silently falling
// back to defaults, which used to swallow typos like `cwd` vs `cwd:`).
// Bad config still doesn't crash the TUI — we fall back to an empty
// projects list so the user can edit the file from the launcher.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import type { PierConfig, ProjectConfig } from "./types.js";

const CONFIG_DIR = join(homedir(), ".pier");
const CONFIG_FILE = join(CONFIG_DIR, "projects.json");

const ProjectSchema = z.object({
  id: z.string().min(1, "id is required"),
  label: z.string().min(1, "label is required"),
  cwd: z.string().min(1, "cwd is required"),
  command: z.string().min(1, "command is required (e.g. 'pnpm dev')"),
  port: z.number().int().positive().optional(),
  idleMinutes: z.number().int().min(0).optional(),
});

const ConfigSchema = z.object({
  idleMinutes: z.number().int().min(0).default(15),
  projects: z.array(ProjectSchema).default([]),
});

const DEFAULTS: PierConfig = {
  idleMinutes: 15,
  projects: [
    {
      id: "example",
      label: "Example — replace me",
      cwd: resolve(homedir(), "Desktop"),
      command: "echo 'edit ~/.pier/projects.json to add real projects'",
    },
  ],
};

const ensureDir = async (): Promise<void> => {
  if (!existsSync(CONFIG_DIR)) await mkdir(CONFIG_DIR, { recursive: true });
};

const formatZodIssues = (err: z.ZodError): string =>
  err.issues
    .map((i) => `  · ${i.path.join(".") || "<root>"}: ${i.message}`)
    .join("\n");

export const loadConfig = async (): Promise<PierConfig> => {
  await ensureDir();
  if (!existsSync(CONFIG_FILE)) {
    await writeFile(CONFIG_FILE, JSON.stringify(DEFAULTS, null, 2), "utf8");
    return DEFAULTS;
  }
  let raw: string;
  try {
    raw = await readFile(CONFIG_FILE, "utf8");
  } catch (err) {
    console.error(`pier: couldn't read ${CONFIG_FILE} — ${(err as Error).message}`);
    return { idleMinutes: 15, projects: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    console.error(
      `pier: ${CONFIG_FILE} contains invalid JSON — ${(err as Error).message}`,
    );
    return { idleMinutes: 15, projects: [] };
  }
  const result = ConfigSchema.safeParse(parsed);
  if (!result.success) {
    console.error(
      `pier: config validation failed in ${CONFIG_FILE}\n${formatZodIssues(result.error)}`,
    );
    return { idleMinutes: 15, projects: [] };
  }
  return result.data;
};

export const saveConfig = async (cfg: PierConfig): Promise<void> => {
  await ensureDir();
  await writeFile(CONFIG_FILE, JSON.stringify(cfg, null, 2), "utf8");
};

export const getConfigPath = (): string => CONFIG_FILE;

export const findProject = (cfg: PierConfig, id: string): ProjectConfig | undefined =>
  cfg.projects.find((p) => p.id === id);
