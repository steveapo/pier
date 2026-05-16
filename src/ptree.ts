// Walk a process tree.
//
// Why this exists: when pier spawns a project with `shell: true`, the
// immediate child is /bin/sh — not the actual dev server. The shell
// forks node/next/vite/etc., which is the process that binds to the port.
// Without walking descendants, the lsof scanner sees the Node PID, our
// exclude list only has the shell PID, and the same server appears twice
// (once "managed", once "discovered").
//
// We use `pgrep -P` (one-level descendants) recursively rather than
// parsing `ps -ef`. `pgrep` is faster and shorter to parse, and the
// extra fork cost is negligible — the tree is rarely deeper than 3.

import { execa } from "execa";

/** All descendants (children, grandchildren, …) of the given PID. */
export const descendantPids = async (root: number): Promise<Set<number>> => {
  const out = new Set<number>();
  const queue = [root];
  // Cap at 64 to defend against pathological process trees.
  let safety = 64;
  while (queue.length && safety-- > 0) {
    const cur = queue.pop()!;
    try {
      const { stdout } = await execa("pgrep", ["-P", String(cur)], {
        reject: false,
        timeout: 1000,
      });
      for (const line of stdout.split("\n")) {
        const pid = Number(line.trim());
        if (!pid || pid === cur) continue;
        if (out.has(pid)) continue;
        out.add(pid);
        queue.push(pid);
      }
    } catch {
      /* ignore — process may have exited mid-walk */
    }
  }
  return out;
};

/** root + every descendant. Convenience for "all pids belonging to this server". */
export const wholeTree = async (root: number): Promise<Set<number>> => {
  const tree = await descendantPids(root);
  tree.add(root);
  return tree;
};
