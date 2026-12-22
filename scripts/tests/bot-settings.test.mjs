import assert from "node:assert/strict";
import test from "node:test";
import { botSystemPrompt } from "../../apps/desktop/src/agents/bot-settings.ts";
import { readFileSync } from "node:fs";

const panel = readFileSync(
  "apps/desktop/src/components/bot-settings-panel.tsx",
  "utf8",
);
const agentProvider = readFileSync(
  "apps/desktop/src/agents/agent-provider.tsx",
  "utf8",
);
const agentStore = readFileSync("utils/gateway/agents.py", "utf8");
const settings = readFileSync(
  "apps/desktop/src/agents/bot-settings.ts",
  "utf8",
);
const chatApi = readFileSync("apps/desktop/src/electron/chat-api.ts", "utf8");

test("enabled bot settings reach the agent system prompt", () => {
  const prompt = botSystemPrompt({
    name: "Builder",
    bot: {
      command: "builder",
      instructions: "Keep tasks moving.",
      allowedTools: ["browser", "computer"],
      permissionMode: "approve_for_me",
      allowedComposioTools: ["GITHUB_CREATE_ISSUE"],
      allowedComposioApps: ["github"],
      allowedMcpServers: ["github"],
    },
  });
  assert.match(prompt, /\/builder/);
  assert.match(prompt, /Builder/);
  assert.match(prompt, /Keep tasks moving\./);
  assert.match(prompt, /browser, computer/);
  assert.match(prompt, /approve_for_me/);
  assert.match(prompt, /GITHUB_CREATE_ISSUE/);
  assert.match(prompt, /github/);
});

test("agents without stored bot settings get the default bot prompt", () => {
  const prompt = botSystemPrompt({ name: "Builder" });
  assert.match(prompt, /Memo bot mode is enabled/);
  assert.match(prompt, /\/builder/);
  assert.match(prompt, /persistent task bot/);
});

test("the designated Chief of Staff can coordinate bots", () => {
  const prompt = botSystemPrompt({
    name: "Chief",
    cli: "codex",
    isChiefOfStaff: true,
  });
  assert.match(prompt, /Chief of Staff and leads the other bots/);
  assert.match(prompt, /list_bots/);
  assert.match(prompt, /delegate_to_bot/);
  assert.match(panel, /Team leadership/);
  assert.match(panel, /updateAgentChiefOfStaff/);
  assert.match(agentProvider, /isChiefOfStaff: false/);
});

test("bot settings expose controls and persist on the agent record", () => {
  assert.match(panel, /\/\{settings\.command\}/);
  assert.match(panel, /Bots/);
  assert.match(panel, /RuntimeModelPicker/);
  assert.match(panel, /Tool access/);
  assert.match(panel, /Permissions/);
  assert.match(panel, /Allowed Composio tools/);
  assert.match(panel, /Connected apps/);
  assert.match(panel, /getComposioConnections/);
  assert.match(panel, /Allowed MCP servers/);
  assert.match(agentProvider, /agents\.update\(id, \{ bot \}\)/);
  assert.match(agentStore, /result\["bot"\] = normalize_bot_config/);
  assert.match(chatApi, /memo_sign_in_url/);
  assert.match(chatApi, /shell\.openExternal/);
  for (const tool of ["Browser", "Computer control", "Connected apps"]) {
    assert.match(settings, new RegExp(tool));
  }
  assert.match(settings, /CUA Driver/);
});
