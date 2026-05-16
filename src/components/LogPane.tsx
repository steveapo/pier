import React from "react";
import { Box, Text } from "ink";
import TextInput from "ink-text-input";
import type { LogLevel, ServerEntry } from "../types.js";
import { logPathFor } from "../process-spawn.js";

type Props = {
  entry: ServerEntry | undefined;
  filter: LogLevel | "all";
  height: number;
  /** Lines scrolled back from the live tail. 0 = following. */
  scrollOffset: number;
  /** When true, search input is focused and we render highlights. */
  searchMode: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSearchSubmit: () => void;
};

const levelColor = (l: LogLevel): string => {
  switch (l) {
    case "error":
      return "red";
    case "warn":
      return "yellow";
    case "request":
      return "blue";
    case "system":
      return "magenta";
    case "info":
    default:
      return "white";
  }
};

const fmtTime = (ts: number): string => {
  const d = new Date(ts);
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
};

/**
 * Render a single log line, with matches of `q` wrapped in a highlight.
 * Substring, case-insensitive. Not regex — avoids catastrophic
 * backtracking on weird user input.
 */
const HighlightedLine: React.FC<{ text: string; q: string; color: string }> = ({
  text,
  q,
  color,
}) => {
  if (!q) return <Text color={color}>{text}</Text>;
  const needle = q.toLowerCase();
  const haystack = text.toLowerCase();
  const parts: React.ReactNode[] = [];
  let i = 0;
  let last = 0;
  while ((i = haystack.indexOf(needle, last)) !== -1) {
    if (i > last)
      parts.push(<Text color={color} key={parts.length}>{text.slice(last, i)}</Text>);
    parts.push(
      <Text key={parts.length} color="black" backgroundColor="yellow" bold>
        {text.slice(i, i + q.length)}
      </Text>,
    );
    last = i + q.length;
  }
  if (last < text.length)
    parts.push(<Text color={color} key={parts.length}>{text.slice(last)}</Text>);
  return <>{parts}</>;
};

export const LogPane: React.FC<Props> = ({
  entry,
  filter,
  height,
  scrollOffset,
  searchMode,
  searchQuery,
  onSearchChange,
  onSearchSubmit,
}) => {
  if (!entry) {
    return (
      <Box borderStyle="round" borderColor="gray" paddingX={1}>
        <Text dimColor>
          Select a server with ↑/↓, then press <Text color="cyan">l</Text> to view logs.
        </Text>
      </Box>
    );
  }
  if (entry.source === "discovered") {
    return (
      <Box borderStyle="round" borderColor="yellow" paddingX={1} flexDirection="column">
        <Text>
          <Text color="yellow">⚠</Text> Logs aren't being captured —{" "}
          <Text bold>{entry.command}</Text> (pid {entry.pid}) was started outside pier.
        </Text>
        <Text dimColor>
          macOS doesn't let pier tap into another terminal's stdout retroactively.
        </Text>
        <Box marginTop={1}>
          <Text>Options:</Text>
        </Box>
        <Text>
          {"  "}<Text color="cyan" bold>c</Text> claim & restart under pier (logs become available)
        </Text>
        <Text>
          {"  "}<Text color="cyan" bold>s</Text> stop · <Text color="cyan" bold>o</Text> open browser ·{" "}
          <Text color="cyan" bold>Esc</Text> back
        </Text>
      </Box>
    );
  }

  const logs = entry.logs ?? [];
  const filtered = filter === "all" ? logs : logs.filter((l) => l.level === filter);
  // Reserve 2 lines for header/footer + 1 for search bar when active.
  const usable = Math.max(1, height - (searchMode ? 4 : 3));
  const end = filtered.length - scrollOffset;
  const start = Math.max(0, end - usable);
  const view = filtered.slice(start, end);

  const isLive = scrollOffset === 0;
  const matchCount = searchQuery
    ? filtered.filter((l) => l.text.toLowerCase().includes(searchQuery.toLowerCase())).length
    : 0;

  return (
    <Box borderStyle="round" borderColor={isLive ? "cyan" : "yellow"} paddingX={1} flexDirection="column">
      <Box justifyContent="space-between">
        <Text bold color={isLive ? "cyan" : "yellow"}>
          logs · {entry.projectLabel ?? entry.command}
          {entry.ports[0] ? ` · :${entry.ports[0]}` : ""}
          {!isLive && <Text color="yellow"> · PAUSED (back {scrollOffset})</Text>}
        </Text>
        <Text dimColor>
          filter: {filter}
          {searchQuery && <Text color="yellow"> · "{searchQuery}" ({matchCount})</Text>}
        </Text>
      </Box>
      {view.length === 0 ? (
        <Text dimColor>(no lines matching filter)</Text>
      ) : (
        view.map((l, i) => (
          <Box key={start + i}>
            <Text dimColor>{fmtTime(l.ts)} </Text>
            <HighlightedLine text={l.text} q={searchQuery} color={levelColor(l.level)} />
          </Box>
        ))
      )}
      <Text dimColor>
        {filtered.length} line(s) · file: <Text>{logPathFor(entry.id)}</Text>
      </Text>
      {searchMode && (
        <Box>
          <Text color="yellow">/ </Text>
          <TextInput value={searchQuery} onChange={onSearchChange} onSubmit={onSearchSubmit} />
        </Box>
      )}
    </Box>
  );
};
