import React from "react";
import { Box, Text } from "ink";
import type { ServerEntry } from "../types.js";

type Props = {
  entries: ServerEntry[];
  idleMinutes: number;
};

export const Header: React.FC<Props> = ({ entries, idleMinutes }) => {
  const running = entries.filter((e) => e.status === "running").length;
  const managed = entries.filter((e) => e.source === "managed").length;
  const discovered = entries.filter((e) => e.source === "discovered").length;
  const errors = entries.reduce((n, e) => n + (e.counts?.errors ?? 0), 0);
  const warnings = entries.reduce((n, e) => n + (e.counts?.warnings ?? 0), 0);

  return (
    <Box
      borderStyle="round"
      borderColor="cyan"
      paddingX={1}
      justifyContent="space-between"
    >
      <Box>
        <Text bold color="cyan">pier </Text>
        <Text dimColor>· local dev server dashboard</Text>
      </Box>
      <Box gap={2}>
        <Text>running <Text bold color="green">{running}</Text></Text>
        <Text dimColor>managed {managed} · discovered {discovered}</Text>
        <Text>
          <Text color="red">err {errors}</Text>
          <Text> · </Text>
          <Text color="yellow">warn {warnings}</Text>
        </Text>
        <Text dimColor>idle-stop {idleMinutes}m</Text>
      </Box>
    </Box>
  );
};
