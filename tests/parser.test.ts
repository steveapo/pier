// Smoke test for the log line classifier.
//
// We use node:test (built-in since Node 18) so we don't pull a dev
// dependency on vitest/jest just for this. Run with:
//
//   pnpm test
//   # which expands to:
//   node --import tsx/esm --test tests/parser.test.ts
//
// What we're protecting against: framework output formats change. When
// Next.js or Vite shifts their error glyph or message prefix, the
// classifier silently degrades to "info" for lines that should be
// "error" — and the user only finds out when they miss a real bug. A
// 12-case smoke test catches that within seconds of a parser edit.

import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyLine } from "../src/parser.js";

type Case = [line: string, expected: ReturnType<typeof classifyLine>, label: string];

const cases: Case[] = [
  // request
  ["GET /api/users 200 in 14ms", "request", "Next.js / Express request log"],
  ["POST /api/auth 401 in 5ms", "request", "POST request"],

  // info
  [" ✓ Compiled /api/users in 234ms", "info", "Next.js compile success"],
  [" ✓ Ready in 1.2s", "info", "Next.js ready"],
  ["[vite] hmr update /src/App.tsx", "info", "Vite HMR ok"],
  ["[vite] connected.", "info", "Vite connect"],
  ["just some boring info", "info", "no signal"],

  // error
  ["[vite] error during build", "error", "Vite error"],
  ["[plugin:vite:react] Failed to resolve", "error", "Vite plugin error"],
  ["  × Error: Cannot find module 'foo'", "error", "Next.js × marker"],
  [" ⨯ TypeError: x.y is not a function", "error", "Next.js ⨯ marker"],
  ['error TS2304: Cannot find name "foo".', "error", "TS error code"],
  ["Failed to compile.", "error", "Next.js compile failure"],
  ["Traceback (most recent call last):", "error", "Python traceback start"],
  ['  File "main.py", line 12, in <module>', "error", "Python frame"],
  ["ValueError: invalid literal", "error", "Python exception"],
  ["Error", "error", "bare 'Error'"],

  // warn
  ["warning: deprecated API used", "warn", "generic warn"],
  ["(node:1234) [DEP0XXX] DeprecationWarning: foo", "warn", "Node deprecation"],
  ["⚠ next/image without width", "warn", "warn glyph"],
];

for (const [line, expected, label] of cases) {
  test(`classify · ${label} · "${line.slice(0, 40)}…"`, () => {
    assert.equal(classifyLine(line), expected);
  });
}
