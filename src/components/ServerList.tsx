import React from "react";
import { Box, Text } from "ink";
import type { ServerEntry } from "../types.js";
import { formatDuration } from "../idle.js";
import { formatBytes, formatCpu } from "../metrics.js";

type Props = {
  entries: ServerEntry[];
  cursor: number;
};

const statusColor = (s: ServerEntry["status"]): string => {
  switch (s) {
    case "running":
      return "green";
    case "starting":
      return "yellow";
    case "crashed":
      return "red";
    case "stopped":
    default:
      return "gray";
  }
};

const truncate = (s: string, n: number): string => (s.length <= n ? s : "…" + s.slice(-(n - 1)));

const folderName = (cwd: string | undefined): string => {
  if (!cwd) return "—";
  const parts = cwd.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? cwd;
};

const cpuColor = (pct: number | undefined): string | undefined => {
  if (pct === undefined) return undefined;
  if (pct >= 200) return "red";
  if (pct >= 80) return "yellow";
  return undefined;
};

const ramColor = (bytes: number | undefined): string | undefined => {
  if (!bytes) return undefined;
  // > 1 GB = yellow, > 2 GB = red. Tuned for Next.js dev which sits ~400-800 MB.
  if (bytes >= 2 * 1024 ** 3) return "red";
  if (bytes >= 1 * 1024 ** 3) return "yellow";
  return undefined;
};

export const ServerList: React.FC<Props> = ({ entries, cursor }) => {
  if (entries.length === 0) {
    return (
      <Box paddingX={2} paddingY={1} flexDirection="column">
        <Text dimColor>No dev servers detected.</Text>
        <Text dimColor>Press <Text color="cyan">n</Text> to launch a project from your config.</Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      <Box>
        <Box width={2}><Text> </Text></Box>
        <Box width={3}><Text dimColor bold>·</Text></Box>
        <Box width={6}><Text dimColor bold>PORT</Text></Box>
        <Box width={20}><Text dimColor bold>PROJECT / CMD</Text></Box>
        <Box width={16}><Text dimColor bold>CWD</Text></Box>
        <Box width={7}><Text dimColor bold>PID</Text></Box>
        <Box width={8}><Text dimColor bold>UPTIME</Text></Box>
        <Box width={8}><Text dimColor bold>RAM</Text></Box>
        <Box width={7}><Text dimColor bold>CPU</Text></Box>
        <Box width={9}><Text dimColor bold>ERR/WRN</Text></Box>
        <Box><Text dimColor bold>SRC</Text></Box>
      </Box>
      {entries.map((e, i) => {
        const selected = i === cursor;
        const c = statusColor(e.status);
        const port = e.ports[0] ? String(e.ports[0]) : "—";
        const label = e.projectLabel ?? e.command ?? "—";
        const uptime = e.startedAt ? formatDuration(Date.now() - e.startedAt) : "—";
        const errs = e.counts ? `${e.counts.errors}/${e.counts.warnings}` : "—";
        // Show serverPid (real dev server) for managed entries when known —
        // it's the more meaningful number than the shell wrapper.
        const displayPid = e.serverPid ?? e.pid;

        return (
          <Box key={e.id}>
            <Box width={2}>
              <Text color="cyan">{selected ? "›" : " "}</Text>
            </Box>
            <Box width={3}>
              <Text color={c}>●</Text>
            </Box>
            <Box width={6}>
              <Text>{port}</Text>
            </Box>
            <Box width={20}>
              <Text bold={selected}>{truncate(label, 19)}</Text>
            </Box>
            <Box width={16}>
              <Text dimColor>{truncate(folderName(e.cwd), 15)}</Text>
            </Box>
            <Box width={7}>
              <Text dimColor>{displayPid ?? "—"}</Text>
            </Box>
            <Box width={8}>
              <Text dimColor>{uptime}</Text>
            </Box>
            <Box width={8}>
              <Text color={ramColor(e.rssBytes)} dimColor={!e.rssBytes}>
                {formatBytes(e.rssBytes)}
              </Text>
            </Box>
            <Box width={7}>
              <Text color={cpuColor(e.cpuPercent)} dimColor={e.cpuPercent === undefined}>
                {formatCpu(e.cpuPercent)}
              </Text>
            </Box>
            <Box width={9}>
              <Text color={e.counts && e.counts.errors > 0 ? "red" : "gray"}>{errs}</Text>
            </Box>
            <Box>
              <Text dimColor>{e.source}</Text>
            </Box>
          </Box>
        );
      })}
    </Box>
  );
};
