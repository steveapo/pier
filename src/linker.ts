// Link a new project: pop a native macOS folder picker, sniff lockfiles
// for a reasonable default command, and return the pieces the UI needs.
//
// We shell out to `osascript` rather than build a TUI file-tree because:
//   - The native picker handles hidden folders, Spotlight, recent
//     locations, and ⌘+G for arbitrary paths — for free.
//   - Re-implementing it in Ink would be ~150 lines of mediocre code.
//   - Tradeoff: macOS-only, and the dialog briefly steals focus from the
//     terminal. We accept that.

import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { execa } from "execa";

export type PickedFolder = {
  path: string;
  /** Folder basename, used as a humane default for the project label. */
  defaultLabel: string;
  /** Best-guess start command (always editable in the form). */
  suggestedCommand: string;
};

/** Detect the package manager from lockfiles. Order matters — pnpm wins
 *  over npm because both ship a package-lock when pnpm is in mixed-mode. */
const detectPackageManager = (dir: string): "pnpm" | "yarn" | "bun" | "npm" | null => {
  if (existsSync(join(dir, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(dir, "bun.lockb"))) return "bun";
  if (existsSync(join(dir, "yarn.lock"))) return "yarn";
  if (existsSync(join(dir, "package-lock.json"))) return "npm";
  return null;
};

/** Pick a likely script name from package.json — dev > start > serve. */
const detectScript = (dir: string): string | null => {
  const pkgPath = join(dir, "package.json");
  if (!existsSync(pkgPath)) return null;
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      scripts?: Record<string, string>;
    };
    const scripts = pkg.scripts ?? {};
    if (scripts.dev) return "dev";
    if (scripts.start) return "start";
    if (scripts.serve) return "serve";
    return null;
  } catch {
    return null;
  }
};

const suggestCommand = (dir: string): string => {
  const pm = detectPackageManager(dir);
  const script = detectScript(dir);

  if (pm && script) {
    if (pm === "npm") return `npm run ${script}`;
    return `${pm} ${script}`;
  }

  // Python heuristic
  if (existsSync(join(dir, "manage.py"))) return "python manage.py runserver";
  if (existsSync(join(dir, "pyproject.toml"))) return "uvicorn app:app --reload";

  // Static site catch-all
  if (existsSync(join(dir, "index.html"))) return "python3 -m http.server 8000";

  return "";
};

/** Pop the native macOS folder picker. Returns null if the user cancels. */
export const pickFolder = async (): Promise<PickedFolder | null> => {
  // `with prompt` sets the dialog title. `default location` makes the
  // picker start somewhere useful instead of /Volumes.
  const script = `
    try
      set chosen to choose folder with prompt "Pier — pick the project root" default location (path to home folder)
      return POSIX path of chosen
    on error number -128
      -- user cancelled
      return ""
    end try
  `;

  let stdout: string;
  try {
    const result = await execa("osascript", ["-e", script], { reject: false, timeout: 60_000 });
    stdout = result.stdout.trim();
  } catch {
    return null;
  }

  if (!stdout) return null;

  // osascript returns POSIX paths with a trailing slash for folders.
  const path = stdout.replace(/\/$/, "");
  return {
    path,
    defaultLabel: basename(path),
    suggestedCommand: suggestCommand(path),
  };
};

/**
 * Sniff what an already-running PID was started with, so we can offer
 * "stop & restart under pier" — the only way to capture logs from a
 * server that wasn't launched by us.
 *
 * Returns null if the PID is gone or we can't read its command line.
 */
export const sniffExternalCommand = async (
  pid: number,
): Promise<{ cwd: string; command: string } | null> => {
  // ps -o command= prints the full argv joined by spaces. We use that
  // verbatim as the spawn command — it preserves the user's intent
  // (npx, node ..., python -m, etc.) better than trying to map it back
  // to a `pnpm dev`-style script.
  let command: string;
  try {
    const { execa } = await import("execa");
    const r = await execa("ps", ["-p", String(pid), "-o", "command="], {
      reject: false,
      timeout: 1000,
    });
    command = r.stdout.trim();
    if (!command) return null;
  } catch {
    return null;
  }

  // cwd via lsof — same trick used for discovery enrichment.
  let cwd = "";
  try {
    const { execa } = await import("execa");
    const r = await execa("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], {
      reject: false,
      timeout: 1500,
    });
    for (const line of r.stdout.split("\n")) {
      if (line.startsWith("n")) {
        cwd = line.slice(1);
        break;
      }
    }
  } catch {
    /* fall through */
  }
  if (!cwd) return null;

  return { cwd, command };
};

/** Generate a stable, filesystem-safe id from a label or folder name. */
export const slugify = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "project";

/** Ensure no id collision in the existing project list. */
export const uniqueId = (base: string, existing: ReadonlyArray<{ id: string }>): string => {
  const ids = new Set(existing.map((p) => p.id));
  if (!ids.has(base)) return base;
  let i = 2;
  while (ids.has(`${base}-${i}`)) i += 1;
  return `${base}-${i}`;
};
