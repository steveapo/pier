# Contributing to pier

Thanks for the interest — pier is a small project and contributions are welcome.

## Develop

```bash
git clone https://github.com/steveapo/pier.git
cd pier
pnpm install         # installs deps + builds dist/ via `prepare`
pnpm dev             # runs src/ directly via tsx (no rebuild needed)
pnpm typecheck       # tsc --noEmit
pnpm test            # node:test against tests/*.test.ts
pnpm build           # produce dist/cli.js for distribution
```

Use **pnpm** — that's what the lockfile tracks. npm and yarn will work but may drift.

## Code conventions

- TypeScript strict mode is on; no `any` unless commented and unavoidable.
- Default to **arrow functions** for module-level utilities, classes only when state and lifecycle warrant.
- Keep files under ~300 lines. If something grows past that, split it (the `process-*.ts` decomposition is the template — feel free to follow that pattern).
- Comment **why**, not what. Hidden constraints, performance trade-offs, macOS quirks — yes. "increments counter" — no.
- No emojis in source files unless they're part of UI output the user sees.

## What's worth a PR

**Always welcome**:
- Bug fixes with a reproduction in the PR description.
- Cross-platform compatibility (Linux is best-effort; macOS-specific code with Linux paths bolted on welcome).
- Tests for currently-untested modules (`session.ts`, `subcommands.ts`, `procfile.ts`, `linker.ts`, `metrics.ts`).
- Documentation fixes and README clarifications.

**Discuss in an issue first**:
- New features. Pier's scope is intentionally small ("dashboard for local dev servers, not Kubernetes"). Open an issue describing the use case before implementing.
- Adding runtime dependencies. We're at 5; that's a feature.

## Pull requests

1. Branch from `main`. Name it descriptively (`fix-flicker-on-respawn`, `feat-claim-by-port`).
2. Run `pnpm typecheck && pnpm test && pnpm build` locally before pushing.
3. Update `CHANGELOG.md` under `## [Unreleased]` with a one-line entry.
4. PR description should explain *why*; the diff explains *what*.

CI runs typecheck + test + build on every PR. Green CI is the bar for merge.

## Reporting bugs

Open an issue using the bug report template. The template requests:
- pier version (`pier --version`)
- `pier doctor` output
- macOS or Linux + version
- exact command sequence that reproduces

The `pier doctor` output alone resolves about a third of "it doesn't work" reports.

## License

By contributing, you agree your contributions are licensed under the [MIT License](LICENSE).
