# Changelog

All notable changes to **@steveapo/pier** are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

_Nothing yet._

## [0.1.0] — 2026-05-16

Initial public release.

### Added

- **Auto-discovery** of dev servers listening on common dev ports
  (3000–9999 + outliers) via `lsof`, refreshed every 2.5s.
- **Process-tree dedup** — managed processes that fork children (e.g.
  Next.js dev = shell → node → swc → workers) are tracked as one entry
  via recursive `pgrep -P`, with a `cwd`-based fallback to cover the
  race window where `lsof` sees a new child before `pgrep` does.
- **Launcher** with saved projects at `~/.pier/projects.json`. Add new
  projects via native macOS folder picker (`osascript`) — start command
  is auto-suggested from lockfile + `package.json` scripts (`pnpm dev`,
  `npm run dev`, `yarn dev`, `bun dev`, Django, FastAPI, static).
- **Framework-aware log classification** — Next.js's `× / ⨯` error
  markers, Vite's `[vite] error`, TypeScript `error TS####`, Python
  tracebacks (`Traceback (most recent call last):` + frame markers),
  HTTP request lines, deprecation warnings. 20 cases tested.
- **Per-server metrics** — RSS + CPU% summed across the descendant
  tree, refreshed every 3s. Color-thresholded at 1 GB / 2 GB (RAM),
  80% / 200% (CPU).
- **HTTP-aware idle auto-stop** — a managed server is "idle" only when
  it has both no stdout activity *and* no ESTABLISHED TCP connection
  to its port for N minutes (default 15, configurable per-project).
- **In-pane log scroll + search** — `j`/`k`/`PgUp`/`PgDn` to scroll
  back; `g` to return to live tail; `/` to search; `n`/`N` to jump
  between matches across the buffer (5000-line ring buffer).
- **Persistent log files** at `~/.pier/logs/<id>.log` — every captured
  line is mirrored to disk so logs survive Ctrl+C and can be
  `tail -f`'d from another terminal.
- **Session restore** — running managed servers are saved on graceful
  quit to `~/.pier/session.json`; on next launch, a yellow banner
  offers `R` to relaunch them all (4-hour TTL).
- **Claim & restart** — for servers discovered but not started by
  pier, press `c` in the logs view to sniff the original command via
  `ps`, kill the external process, and respawn it as managed.
- **Native macOS notifications** via `osascript` on crashes, error
  spikes (throttled to one per 60s per server), and idle auto-stops.
- **Subcommands**: `pier list` (one-shot text listing), `pier kill <pid|:port>`,
  `pier doctor` (verify `lsof` / `ps` / `pgrep` / `node`), `pier --start <id>`
  (open dashboard with project pre-launched), `pier --procfile <path>`
  (launch every entry from a Heroku-style Procfile).
- **Flags**: `--version` / `-v`, `--help` / `-h`. Respects `NO_COLOR`.
- **Cross-platform browser open** — `open` on macOS, `xdg-open` on
  Linux, `start` on Windows (if anyone ever ports it).
- **Esc-to-quit double-tap** — first Esc shows a "press again" hint;
  second within 1.5s gracefully quits (stops managed servers + saves
  session).
- **Config validation** — `~/.pier/projects.json` is parsed by Zod;
  per-field error messages on bad input instead of silent fallback.

### Build / packaging

- `tsup` produces a single 68 KB ESM bundle (`dist/cli.js`).
- Tarball whitelist (`files` in `package.json`) ships exactly 5 files
  (LICENSE, README, package.json, bin/pier.js, dist/cli.js) totalling
  22 KB.
- `prepublishOnly` runs typecheck + build automatically.
- 20 parser tests via Node's built-in `node:test` runner.

[Unreleased]: https://github.com/steveapo/pier/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/steveapo/pier/releases/tag/v0.1.0
