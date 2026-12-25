import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const activity = readFileSync(
  "apps/desktop/src/agents/agent-activity.tsx",
  "utf8",
);
const runtime = readFileSync("apps/desktop/src/runtime-provider.tsx", "utf8");
const titlebar = readFileSync(
  "apps/desktop/src/components/titlebar.tsx",
  "utf8",
);
const sidebar = readFileSync(
  "apps/desktop/src/agents/agent-sidebar-section.tsx",
  "utf8",
);
const mascot = readFileSync("apps/desktop/src/agents/mascot-body.tsx", "utf8");

test("desktop agent indicators reflect the real stream lifecycle", () => {
  assert.match(activity, /AgentAvatar/);
  assert.match(activity, /animate-pulse/);
  for (const face of ["[o_o]", "[^_^]", "[x_x]", "[.  ]"]) {
    assert.ok(!activity.includes(face));
  }
  assert.match(runtime, /setAgentActivity\(agent\.id, "loading"\)/);
  assert.match(runtime, /setAgentActivity\(agent\.id, result === "cancelled"/);
});

test("avatars replace profile initials in the titlebar and sidebar", () => {
  assert.match(titlebar, /AgentAvatar/);
  assert.match(sidebar, /AgentAvatar/);
  assert.match(titlebar, /body=\{activeAgent\.body\}/);
  assert.match(sidebar, /body=\{agent\.body\}/);
  assert.doesNotMatch(titlebar, /AgentActivityDot/);
  assert.doesNotMatch(sidebar, /AgentActivityDot/);
  assert.doesNotMatch(titlebar, /activeAgent\.name\.slice/);
  assert.doesNotMatch(sidebar, /agent\.name\.slice/);
});

test("mascots draw a face and accept a shape color", () => {
  assert.match(mascot, /<ellipse/);
  assert.match(mascot, /strokeLinecap="round"/);
  assert.match(mascot, /color\?: string/);
  assert.match(mascot, /definition\.anchor/);
});

test("deleting an agent requires confirmation", () => {
  assert.match(sidebar, /ConfirmDialog/);
  assert.match(sidebar, /This cannot be undone/);
  assert.match(sidebar, /Delete/);
  assert.doesNotMatch(sidebar, /window\.confirm/);
  assert.doesNotMatch(sidebar, /SidebarMenuAction/);
});
