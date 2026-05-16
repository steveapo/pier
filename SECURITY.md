# Security Policy

## Reporting a vulnerability

If you discover a security issue in pier, please **do not open a public GitHub issue**.

Instead, email **steveapo123@gmail.com** with:
- A description of the vulnerability and its impact
- Steps to reproduce
- (Optional) suggested mitigation

I'll acknowledge receipt within 7 days and aim to ship a fix within 30 days for confirmed issues.

## What's in scope

- Shell injection / arg smuggling via flags, subcommands, or config (`projects.json`, Procfile).
- Path traversal in the folder picker or session/log file handling.
- Privilege-escalation paths: pier spawns shell commands, but only ones the user has explicitly written into config or invoked via flags.

## What's out of scope

- Bugs that require the attacker to already have shell access to the user's machine (pier is a personal dev tool, not a security boundary).
- Vulnerabilities in upstream dependencies — please report those to the relevant project (`ink`, `react`, `zod`, etc.). pier will pick up patches via dependency bumps.
- Issues affecting only unsupported platforms (Windows is not officially supported).

## Disclosure

Once a fix is released, I'll publish a brief advisory in `CHANGELOG.md` and a GitHub Security Advisory.
