// Open a URL in the user's default browser, cross-platform.
//
// macOS:   `open <url>` (built-in)
// Linux:   `xdg-open <url>` (standard freedesktop tool, present on every
//          mainstream distro)
// Windows: `start "" <url>` (cmd.exe builtin; the empty title arg is
//          required because `start` treats a quoted first arg as a
//          window title)
//
// We could install the `open` npm package which does this for us — but
// pulling a dep for one shell-out feels disproportionate.

import { exec } from "node:child_process";

export const openUrl = (url: string): void => {
  let cmd: string;
  switch (process.platform) {
    case "darwin":
      cmd = `open ${JSON.stringify(url)}`;
      break;
    case "linux":
      cmd = `xdg-open ${JSON.stringify(url)}`;
      break;
    case "win32":
      // The empty quoted string is the window title — required by `start`.
      cmd = `start "" ${JSON.stringify(url)}`;
      break;
    default:
      // No idea what platform this is. Print so the user can copy it.
      console.log(`Open in browser: ${url}`);
      return;
  }
  exec(cmd, (err) => {
    if (err) console.error(`pier: couldn't open browser — ${err.message}`);
  });
};
