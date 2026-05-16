// Native macOS notifications via `osascript`. No companion app needed.
//
// Triggers we use:
//   - on first error after a clean run (e.g. dev server started fine,
//     then a save broke compilation)
//   - on crash (non-zero exit)
//   - on idle auto-stop
//
// Caveats:
//   - First notification per shell may show "Terminal would like to send
//     notifications" — user has to allow once. After that it's silent.
//   - We fire-and-forget; failure is logged to stderr but doesn't crash.
//   - We dedupe within the calling sites, not here — this module just
//     wraps the syscall.

import { execa } from "execa";

const escapeAppleScript = (s: string): string =>
  s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

export type NotifyOptions = {
  title: string;
  /** Sub-line shown under the title. */
  subtitle?: string;
  /** Body of the notification. */
  message: string;
  /** macOS plays this sound. Use "Glass" / "Hero" / "Funk" / "Frog" / etc. */
  sound?: string;
};

export const notify = async (opts: NotifyOptions): Promise<void> => {
  const parts: string[] = [`display notification "${escapeAppleScript(opts.message)}"`];
  parts.push(`with title "${escapeAppleScript(opts.title)}"`);
  if (opts.subtitle) parts.push(`subtitle "${escapeAppleScript(opts.subtitle)}"`);
  if (opts.sound) parts.push(`sound name "${escapeAppleScript(opts.sound)}"`);

  try {
    await execa("osascript", ["-e", parts.join(" ")], { reject: false, timeout: 3000 });
  } catch {
    /* swallow — notifications are optional */
  }
};
