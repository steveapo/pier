// Classify a dev-server log line.
//
// v1 was a coarse `error|warn|info` regex. v2 is still pattern-based but
// recognises framework-specific signals so the classification is right
// for the formats we actually see in pier:
//
//   - Next.js dev: `× Error: …`, `⨯ Error: …`, "Failed to compile",
//     "Module not found", source markers like "  at app/.../page.tsx:42"
//   - Vite: "[vite] error", "[vite] hmr update", "[plugin:vite:…]"
//   - TypeScript: "error TS1234:" (always an error regardless of context)
//   - Python tracebacks: "Traceback (most recent call last):" + indented
//     "File "...", line N, in ..." follow-ups
//   - HTTP request logs: "GET /foo 200 in 12ms" style
//
// We're not building a full log SIEM. False positives cost a wrong row
// colour; false negatives default to "info". Both are recoverable.

import type { LogLevel } from "./types.js";

const ANSI_RE = /\x1b\[[0-9;]*m/g;
const stripAnsi = (s: string): string => s.replace(ANSI_RE, "");

// HTTP request markers — Next.js / Express / etc.
const HTTP_RE = /^\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\S+/i;
// Next.js compiled-route line: " ✓ Compiled /foo in 234ms"
const NEXT_COMPILED_RE = /✓\s+(Compiled|Ready|Compiling)/;
// Vite HMR ok messages: "[vite] hmr update /src/App.tsx"
const VITE_HMR_RE = /\[vite\]\s+(hmr|page reload|connected)/i;

// Error signals — strong (always error) then weak.
const STRONG_ERROR_RE =
  /\b(error\s+TS\d+|Failed to compile|Module not found|Cannot find module|SyntaxError|TypeError|ReferenceError|RangeError|UnhandledPromiseRejection|UnhandledRejection|uncaughtException|FATAL)\b/;
const NEXT_ERROR_PREFIX_RE = /^[\s│]*[×⨯✖]\s/u;
const VITE_ERROR_RE = /\[vite\]\s*error|\[plugin:[^\]]+\]\s*\(?error\)?/i;
const PY_TRACEBACK_START_RE = /^Traceback \(most recent call last\):/;
const PY_TRACEBACK_FRAME_RE = /^\s+File\s+"[^"]+",\s+line\s+\d+/;
const PY_FINAL_EXCEPTION_RE = /^[A-Z]\w*(Error|Exception):\s/;
// Generic error word — weakest signal; only fires if nothing else matched.
const WEAK_ERROR_RE = /\b(error|fatal|failed|exception)\b/i;

// Use prefix matches (no trailing \b) so camelCase like "DeprecationWarning"
// still triggers. Side-effect: "warmly" would match "warm" — but the
// alternatives are picked to be uncommon-as-prefixes-in-real-log-output.
const WARN_RE =
  /\b(warn|warning|deprecat|experimental|unstable)|⚠|\[vite\]\s*warn/i;

export const classifyLine = (line: string): LogLevel => {
  const clean = stripAnsi(line);

  // Strongest signals first.
  if (HTTP_RE.test(clean)) return "request";
  if (NEXT_COMPILED_RE.test(clean)) return "info";
  if (VITE_HMR_RE.test(clean)) return "info";

  if (STRONG_ERROR_RE.test(clean)) return "error";
  if (NEXT_ERROR_PREFIX_RE.test(clean)) return "error";
  if (VITE_ERROR_RE.test(clean)) return "error";
  if (PY_TRACEBACK_START_RE.test(clean)) return "error";
  if (PY_TRACEBACK_FRAME_RE.test(clean)) return "error";
  if (PY_FINAL_EXCEPTION_RE.test(clean)) return "error";

  if (WARN_RE.test(clean)) return "warn";

  // Last-resort generic error match.
  if (WEAK_ERROR_RE.test(clean)) return "error";

  return "info";
};

/** Split a chunk into lines without losing trailing partials between chunks. */
export class LineSplitter {
  private buf = "";
  push(chunk: string): string[] {
    this.buf += chunk;
    const parts = this.buf.split(/\r?\n/);
    this.buf = parts.pop() ?? "";
    return parts;
  }
  flush(): string[] {
    if (!this.buf) return [];
    const out = [this.buf];
    this.buf = "";
    return out;
  }
}
