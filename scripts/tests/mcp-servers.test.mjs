import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const panel = readFileSync(
  "apps/desktop/src/components/mcp-servers-panel.tsx",
  "utf8",
);
const composioPanel = readFileSync(
  "apps/desktop/src/components/composio-panel.tsx",
  "utf8",
);
const botPanel = readFileSync(
  "apps/desktop/src/components/bot-settings-panel.tsx",
  "utf8",
);
const settingsDialog = readFileSync(
  "apps/desktop/src/components/settings-dialog.tsx",
  "utf8",
);
const assistantPanel = readFileSync(
  "apps/desktop/src/components/assistant-panel.tsx",
  "utf8",
);
const mcpHelpers = readFileSync("apps/desktop/src/agents/mcp-servers.ts", "utf8");

test("settings expose custom MCP server management in App connections", () => {
  assert.match(composioPanel, /McpServersPanel/);
  assert.match(settingsDialog, /ComposioPanel/);
  assert.match(settingsDialog, /App connections/);
  assert.doesNotMatch(settingsDialog, /McpServersPanel/);
  assert.match(panel, /Add MCP server/);
  assert.match(panel, /Delete MCP server/);
  assert.match(panel, /ConfirmDialog/);
  assert.match(panel, /useMcpServers/);
  assert.match(panel, /stdio|http|sse/);
  assert.doesNotMatch(panel, /window\.confirm/);
});

test("bot settings and assistant panel allow MCP servers per agent", () => {
  assert.match(botPanel, /Allowed MCP servers/);
  assert.match(botPanel, /useMcpServers/);
  assert.match(botPanel, /toggleMcpServer/);
  assert.match(assistantPanel, /function McpTab/);
  assert.match(assistantPanel, /ServerIcon/);
  assert.match(mcpHelpers, /parseKeyValues/);
  assert.match(mcpHelpers, /parseArgs/);
});

test("agent UI redesign keeps confirmation and section labels", () => {
  assert.match(botPanel, /Team leadership/);
  assert.match(botPanel, /Tool access/);
  assert.match(botPanel, /Permissions/);
  assert.match(botPanel, /role="tablist"/);
});
