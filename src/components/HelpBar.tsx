import React from "react";
import { Box, Text } from "ink";
import type { View } from "../cli.js";

type Props = { view: View };

const key = (k: string, label: string) => (
  <>
    <Text color="cyan" bold>{k}</Text>
    <Text> {label}</Text>
  </>
);

export const HelpBar: React.FC<Props> = ({ view }) => {
  return (
    <Box borderStyle="single" borderColor="gray" paddingX={1} justifyContent="space-between">
      {view === "list" && (
        <Box gap={2}>
          <Text>{key("↑↓", "select")}</Text>
          <Text>{key("n", "new")}</Text>
          <Text>{key("s", "stop")}</Text>
          <Text>{key("r", "restart")}</Text>
          <Text>{key("l", "logs")}</Text>
          <Text>{key("o", "open browser")}</Text>
          <Text>{key("x", "forget")}</Text>
          <Text>{key("q", "quit")}</Text>
        </Box>
      )}
      {view === "logs" && (
        <Box gap={2}>
          <Text>{key("Esc", "back")}</Text>
          <Text>{key("jk/PgUp", "scroll")}</Text>
          <Text>{key("g", "live")}</Text>
          <Text>{key("/", "search")}</Text>
          <Text>{key("n/N", "next/prev")}</Text>
          <Text>{key("aewh", "filter")}</Text>
          <Text>{key("s/r", "stop/restart")}</Text>
        </Box>
      )}
      {view === "launcher" && (
        <Box gap={2}>
          <Text>{key("↑↓", "select")}</Text>
          <Text>{key("Enter", "launch / add")}</Text>
          <Text>{key("D", "remove")}</Text>
          <Text>{key("Esc", "cancel")}</Text>
        </Box>
      )}
      {view === "link" && (
        <Box gap={2}>
          <Text>{key("Enter", "next field / save")}</Text>
          <Text>{key("Esc", "cancel link")}</Text>
        </Box>
      )}
    </Box>
  );
};
