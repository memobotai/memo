import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const runtimeProvider = readFileSync(
  "apps/desktop/src/runtime-provider.tsx",
  "utf8",
);
const modelSidebar = readFileSync(
  "apps/desktop/src/agents/model-sidebar.tsx",
  "utf8",
);
const agentBackends = readFileSync(
  "apps/desktop/src/agents/agent-backends.ts",
  "utf8",
);
const threadModels = readFileSync(
  "apps/desktop/src/agents/thread-model-provider.tsx",
  "utf8",
);
const assistantPanel = readFileSync(
  "apps/desktop/src/components/assistant-panel.tsx",
  "utf8",
);
const createAgent = readFileSync(
  "apps/desktop/src/agents/create-agent-dialog.tsx",
  "utf8",
);
const botSettings = readFileSync(
  "apps/desktop/src/components/bot-settings-panel.tsx",
  "utf8",
);

test("each chat run reads the latest agent runtime and model", () => {
  assert.match(runtimeProvider, /membersRef\.current = effectiveMembers/);
  assert.match(
    runtimeProvider,
    /createModelAdapter\(membersRef\.current\[0\], "", \{ scope, label: membersRef\.current\[0\]\.name \}[^)]*\)\.run\(options\)/,
  );
});

test("assistant model tab reuses the runtime model picker", () => {
  assert.match(assistantPanel, /ModelSidebarContent/);
  assert.match(modelSidebar, /export function RuntimeModelPicker/);
  assert.match(modelSidebar, /export function ModelSidebarContent/);
});

test("model picker updates the active agent and current thread", () => {
  assert.match(modelSidebar, /updateAgentModel\(activeAgent\.id, next\.model\)/);
  assert.match(
    modelSidebar,
    /updateAgentRuntime\(activeAgent\.id, next\.cli, next\.model\)/,
  );
  assert.match(
    modelSidebar,
    /setSelection\(key, \{[\s\S]*cli: next\.cli[\s\S]*model: next\.model/,
  );
});

test("model picker exposes runtime status instead of hiding runtimes", () => {
  assert.match(agentBackends, /window\.desktopApi\.agents\s*\.backends\(/);
  assert.match(agentBackends, /memo\.agent-backends\.v1/);
  assert.match(modelSidebar, /useAgentBackends/);
  assert.match(modelSidebar, /CLI_OPTIONS\.map/);
  assert.match(modelSidebar, /backend\?\.usable/);
  assert.match(modelSidebar, /install_command/);
});

test("threads retain their runtime and model while the agent default advances", () => {
  assert.match(threadModels, /memo\.thread-agent-models\.v2/);
  assert.match(modelSidebar, /threadModelKey\(activeAgent\.id, activeThreadId\)/);
  assert.match(modelSidebar, /saved\?\.cli \?\? activeAgent\.cli/);
  assert.match(modelSidebar, /saved\?\.model \?\? activeAgent\.model/);
});

test("edit surfaces reuse the same runtime model picker", () => {
  assert.match(createAgent, /RuntimeModelPicker/);
  assert.match(botSettings, /RuntimeModelPicker/);
  assert.match(
    botSettings,
    /updateAgentRuntime\(editingAgent\.id, next\.cli, next\.model\)/,
  );
});
