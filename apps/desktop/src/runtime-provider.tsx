import { useEffect, useMemo, useRef, type ReactNode } from "react";
import {
  AssistantRuntimeProvider,
  type AttachmentAdapter,
  type ChatModelAdapter,
  CompositeAttachmentAdapter,
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
  type ThreadAssistantMessagePart,
  type ThreadUserMessagePart,
  type ToolCallMessagePart,
  useAssistantRuntime,
  useLocalRuntime,
  useRemoteThreadListRuntime,
} from "@assistant-ui/react";
import type { ReadonlyJSONObject } from "assistant-stream/utils";
import {
  createLocalStorageAdapter,
  createSimpleTitleAdapter,
} from "@assistant-ui/core/react";
import { gatewaySpeechAdapter } from "@/lib/gateway-speech-adapter";
import { nativeSpeechDictationAdapter } from "@/lib/native-speech-dictation";
import {
  chatMessagesSignature,
  parseStoredChatMessages,
} from "@/lib/chat-history-sync";
import { agentSystemPrompt } from "@/agents/agent-personality";
import { useAgents } from "@/agents/agent-provider";
import type { AgentProfile } from "@/agents/agent-provider";
import { setAgentActivity } from "@/agents/agent-activity";
import { useTaskActivity } from "@/agents/task-activity";
import {
  ThreadModelProvider,
  threadModelKey,
  useThreadModels,
  DEFAULT_THINKING_MODE,
  type PermissionMode,
  type ThinkingMode,
} from "@/agents/thread-model-provider";
import { botSystemPrompt, getBotSettings } from "@/agents/bot-settings";
import { useAgentGroups } from "@/agents/agent-groups";
import { useWorkspaceStatus, type WorkspaceRunResult } from "@/agents/workspace-status";

const fileToDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () =>
      reject(reader.error ?? new Error("Unable to read file."));
    reader.readAsDataURL(file);
  });

const documentAttachmentAdapter: AttachmentAdapter = {
  accept:
    "application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx",
  async add({ file }) {
    return {
      id: crypto.randomUUID(),
      type: "document",
      name: file.name,
      contentType: file.type,
      file,
      status: { type: "requires-action", reason: "composer-send" },
    };
  },
  async send(attachment) {
    return {
      ...attachment,
      status: { type: "complete" },
      content: [
        {
          type: "file",
          filename: attachment.name,
          mimeType: attachment.contentType || "application/octet-stream",
          data: await fileToDataUrl(attachment.file),
        },
      ],
    };
  },
  async remove() {},
};

const imageAttachmentAdapter = new SimpleImageAttachmentAdapter();
imageAttachmentAdapter.accept = "image/*,.png,.jpg,.jpeg,.jfif,.webp,.gif";

const textAttachmentAdapter = new SimpleTextAttachmentAdapter();
textAttachmentAdapter.accept =
  "text/plain,text/html,text/markdown,text/csv,text/xml,text/json,application/json,text/css,.txt,.md,.markdown,.csv,.json,.html,.htm,.xml,.css";

const attachmentAdapter = new CompositeAttachmentAdapter([
  imageAttachmentAdapter,
  textAttachmentAdapter,
  documentAttachmentAdapter,
]);

const createThreadListAdapter = (scope: string, migrateLegacy = false) =>
  createLocalStorageAdapter({
    storage: {
    getItem: async (key) => {
      const stored = await window.desktopApi.chatHistory.getItem(key);
      if (stored !== null) return stored;

      if (migrateLegacy) {
        const legacyKey = key.replace(/^memo\.agent\.memo/, "memo");
        const legacyStored = await window.desktopApi.chatHistory.getItem(legacyKey);
        if (legacyStored !== null) {
          await window.desktopApi.chatHistory.setItem(key, legacyStored);
          return legacyStored;
        }
        const legacyLocal = window.localStorage.getItem(legacyKey);
        if (legacyLocal !== null) {
          await window.desktopApi.chatHistory.setItem(key, legacyLocal);
          window.localStorage.removeItem(legacyKey);
          return legacyLocal;
        }
      }

      // Migrate a previously saved localStorage entry the first time it is read.
      const legacy = window.localStorage.getItem(key);
      if (legacy !== null) {
        await window.desktopApi.chatHistory.setItem(key, legacy);
        window.localStorage.removeItem(key);
      }
      return legacy;
    },
    setItem: async (key, value) => {
      await window.desktopApi.chatHistory.setItem(key, value);
      window.localStorage.removeItem(key);
    },
    removeItem: async (key) => {
      await window.desktopApi.chatHistory.removeItem(key);
      window.localStorage.removeItem(key);
    },
    },
    prefix: `memo.${scope}`,
    titleGenerator: createSimpleTitleAdapter(),
  });

type DesktopContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
  | {
      type: "file";
      file: { filename: string; file_data: string };
    };

const appendModelPart = (
  content: DesktopContentPart[],
  part: ThreadUserMessagePart | ThreadAssistantMessagePart,
) => {
  if (part.type === "text") {
    if (part.text) content.push({ type: "text", text: part.text });
  } else if (part.type === "image") {
    content.push({
      type: "image_url",
      image_url: { url: part.image },
    });
  } else if (part.type === "file") {
    content.push({
      type: "file",
      file: {
        filename: part.filename ?? "attachment",
        file_data: part.data,
      },
    });
  }
};

const createModelAdapter = (
  agent: AgentProfile,
  collaborationContext = "",
  workspace?: Readonly<{ scope: string; label: string }>,
  onFinish?: (result: WorkspaceRunResult) => void,
  permissionModeOverride?: PermissionMode,
  thinkingModeOverride?: ThinkingMode,
): ChatModelAdapter => ({
  async *run({ messages, abortSignal }) {
    setAgentActivity(agent.id, "loading");
    const requestId = crypto.randomUUID();
    const activity = useTaskActivity.getState();
    const lastUserMessage = [...messages]
      .reverse()
      .find((message) => message.role === "user");
    const titlePart = lastUserMessage?.content.find(
      (part) => part.type === "text",
    );
    activity.start({
      id: requestId,
      agentId: agent.id,
      title:
        titlePart?.type === "text" ? titlePart.text.slice(0, 80) : "Agent task",
      status: "running",
      startedAt: Date.now(),
      tools: [],
    });
    if (workspace) useWorkspaceStatus.getState().start(workspace.scope);
    const botSettings = getBotSettings(agent);
    const botPrompt = botSystemPrompt(agent);
    const botUsesExistingApps = botSettings.allowedComposioApps.includes("*");
    const botComposioApps = botUsesExistingApps
      ? agent.composioToolkits
      : botSettings.allowedComposioApps;
    const request = {
      id: requestId,
      agent: {
        id: agent.id,
        name: agent.name,
        isChiefOfStaff: agent.isChiefOfStaff === true,
        cli: agent.cli,
        model: agent.model,
        composioEnabled:
          botSettings.allowedTools.includes("integrations") &&
          (botUsesExistingApps
            ? agent.composioEnabled
            : botComposioApps.length > 0),
        composioUserId: agent.composioUserId,
        composioToolkits: botComposioApps,
        computerTarget: agent.computerTarget,
        allowedTools: botSettings.allowedTools,
        permissionMode: permissionModeOverride ?? botSettings.permissionMode,
        thinkingMode: thinkingModeOverride ?? DEFAULT_THINKING_MODE,
        allowedComposioTools: botSettings.allowedComposioTools,
        allowedMcpServers: botSettings.allowedMcpServers,
      },
      messages: [
        {
          role: "system" as const,
          content: [agentSystemPrompt(agent), botPrompt]
            .concat(collaborationContext)
            .filter(Boolean)
            .join("\n\n"),
        },
        ...messages
          .map((message) => {
            const content: DesktopContentPart[] = [];
            for (const part of message.content) {
              appendModelPart(content, part);
            }
            if (message.role === "user") {
              for (const attachment of message.attachments) {
                for (const part of attachment.content) {
                  appendModelPart(content, part);
                }
              }
            }

            const hasAttachment = content.some((part) => part.type !== "text");
            return {
              role: message.role,
              content: hasAttachment
                ? content
                : content
                    .flatMap((part) =>
                      part.type === "text" ? [part.text] : [],
                    )
                    .join("\n"),
            };
          })
          .filter((message) => message.content.length > 0),
      ],
    };

    const events: ChatStreamEvent[] = [];
    let wake: (() => void) | undefined;
    let streamClosed = false;
    const enqueue = (event: ChatStreamEvent) => {
      if (streamClosed) return;
      events.push(event);
      wake?.();
      wake = undefined;
    };
    const nextEvent = async () => {
      if (events.length > 0) return events.shift()!;
      if (abortSignal.aborted) {
        return { id: requestId, type: "done" } satisfies ChatStreamEvent;
      }
      return await new Promise<ChatStreamEvent>((resolve, reject) => {
        const onAbort = () => {
          abortSignal.removeEventListener("abort", onAbort);
          resolve({ id: requestId, type: "done" });
        };
        abortSignal.addEventListener("abort", onAbort, { once: true });
        wake = () => {
          abortSignal.removeEventListener("abort", onAbort);
          const event = events.shift();
          if (event) resolve(event);
          else reject(new Error("Chat stream woke without an event."));
        };
      });
    };

    const unsubscribe = window.desktopApi.streamChat(request, enqueue);

    const cancel = () => {
      window.desktopApi.cancelChat(requestId);
      enqueue({ id: requestId, type: "done" });
    };
    abortSignal.addEventListener("abort", cancel, { once: true });

    const content: ThreadAssistantMessagePart[] = [];
    const toolPartIndexes = new Map<string, number>();
    let textPartIndex: number | undefined;
    let text = "";
    try {
      while (!abortSignal.aborted) {
        const event = await nextEvent();
        if (event.type === "delta") {
          text += event.content;
          const textPart = { type: "text" as const, text };
          if (textPartIndex === undefined) {
            textPartIndex = content.length;
            content.push(textPart);
          } else {
            content[textPartIndex] = textPart;
          }
          yield { content: [...content] };
        } else if (event.type === "tool-call") {
          const { toolCall } = event;
          const part: ToolCallMessagePart = {
            type: "tool-call",
            toolCallId: toolCall.id,
            toolName: toolCall.name,
            args: toolCall.arguments as ReadonlyJSONObject,
            argsText: JSON.stringify(toolCall.arguments),
            ...("result" in toolCall ? { result: toolCall.result } : {}),
            ...(toolCall.isError !== undefined
              ? { isError: toolCall.isError }
              : {}),
          };
          const index = toolPartIndexes.get(toolCall.id);
          activity.tool(requestId, {
            id: toolCall.id,
            name: toolCall.name,
            status: toolCall.isError
              ? "error"
              : "result" in toolCall
                ? "done"
                : "running",
          });
          if (index === undefined) {
            toolPartIndexes.set(toolCall.id, content.length);
            content.push(part);
          } else {
            content[index] = part;
          }
          yield { content: [...content] };
        } else if (event.type === "image") {
          content.push({
            type: "image",
            image: event.image,
          });
          yield { content: [...content] };
        } else if (event.type === "error") {
          throw new Error(event.message);
        } else if (event.type === "done") {
          break;
        } else {
          break;
        }
      }
      const externallyCancelled = useTaskActivity.getState().items.find((item) => item.id === requestId)?.status === "cancelled";
      const result: WorkspaceRunResult = abortSignal.aborted || externallyCancelled ? "cancelled" : "done";
      setAgentActivity(agent.id, result === "cancelled" ? "idle" : "done");
      activity.finish(requestId, result);
      if (workspace) useWorkspaceStatus.getState().finish(workspace.scope, workspace.label, result);
      onFinish?.(result);
    } catch (error) {
      const externallyCancelled = useTaskActivity.getState().items.find((item) => item.id === requestId)?.status === "cancelled";
      const result: WorkspaceRunResult = abortSignal.aborted || externallyCancelled ? "cancelled" : "error";
      setAgentActivity(agent.id, result === "cancelled" ? "idle" : "error");
      activity.finish(
        requestId,
        result,
        error instanceof Error ? error.message : String(error),
      );
      if (workspace) useWorkspaceStatus.getState().finish(workspace.scope, workspace.label, result);
      onFinish?.(result);
      throw error;
    } finally {
      streamClosed = true;
      wake = undefined;
      abortSignal.removeEventListener("abort", cancel);
      unsubscribe();
    }
  },
});

async function* iterateModelRun(
  adapter: ChatModelAdapter,
  options: Parameters<ChatModelAdapter["run"]>[0],
) {
  const result = adapter.run(options);
  if (Symbol.asyncIterator in result) {
    yield* result;
  } else {
    yield await result;
  }
}

const createGroupModelAdapter = (
  groupName: string,
  members: readonly AgentProfile[],
  scope: string,
  permissionModeOverride?: PermissionMode,
  thinkingModeOverride?: ThinkingMode,
): ChatModelAdapter => ({
  async *run(options) {
    useWorkspaceStatus.getState().start(scope);
    let combined: ThreadAssistantMessagePart[] = [];
    let transcript = "";
    let groupResult: WorkspaceRunResult = "done";
    try {
      for (const member of members) {
        if (options.abortSignal.aborted) break;
        const context = [
          `You are collaborating in the agent group "${groupName}". Respond as ${member.name}, from your own role and expertise. Address useful points from the other agents and do not impersonate them.`,
          transcript ? `Earlier agent replies in this turn:\n${transcript}` : "You are the first agent to respond this turn.",
        ].join("\n\n");
        let latest: ThreadAssistantMessagePart[] = [];
        const memberResult: { current: WorkspaceRunResult } = { current: "done" };
        for await (const update of iterateModelRun(
          createModelAdapter(member, context, undefined, (result) => {
            memberResult.current = result;
          }, permissionModeOverride, thinkingModeOverride),
          options,
        )) {
          latest = [...update.content];
          yield {
            ...update,
            content: [
              ...combined,
              { type: "text" as const, text: `// ${member.name}\n` },
              ...latest,
            ],
          };
        }
        if (memberResult.current === "cancelled") {
          groupResult = "cancelled";
          break;
        }
        combined = [
          ...combined,
          { type: "text" as const, text: `// ${member.name}\n` },
          ...latest,
        ];
        const reply = latest
          .filter((part): part is Extract<ThreadAssistantMessagePart, { type: "text" }> => part.type === "text")
          .map((part) => part.text)
          .join("\n");
        if (reply) transcript += `${member.name}: ${reply}\n\n`;
      }
      useWorkspaceStatus.getState().finish(scope, groupName, options.abortSignal.aborted ? "cancelled" : groupResult);
    } catch (error) {
      useWorkspaceStatus.getState().finish(scope, groupName, options.abortSignal.aborted ? "cancelled" : "error");
      throw error;
    }
  },
});

function ThreadListSync({ active }: { active: boolean }): null {
  const runtime = useAssistantRuntime();
  useEffect(() => {
    if (!active || !window.desktopApi?.chatHistory?.version) return;
    let cancelled = false;
    let lastVersion: number | null = null;
    const check = async (force = false): Promise<void> => {
      try {
        const version = await window.desktopApi.chatHistory.version();
        if (cancelled) return;
        if (force || (lastVersion !== null && version !== lastVersion)) {
          await runtime.threads.reload();
        }
        if (!cancelled) lastVersion = version;
      } catch {
        // Keep the current list if the shared history store cannot be read.
      }
    };
    void check(true);
    const timer = window.setInterval((): void => {
      void check();
    }, 2000);
    const onFocus = (): void => {
      void check();
    };
    window.addEventListener("focus", onFocus);
    return (): void => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [active, runtime]);
  return null;
}

function ThreadMessageSync({
  active,
  scope,
}: {
  active: boolean;
  scope: string;
}): null {
  const runtime = useAssistantRuntime();
  useEffect(() => {
    if (!active || !window.desktopApi?.chatHistory?.getItem) return;
    let cancelled = false;
    let checking = false;
    let currentKey: string | null = null;
    let lastRaw: string | null = null;

    const check = async (force = false): Promise<void> => {
      if (cancelled || checking) return;
      const threadState = runtime.thread.getState();
      if (threadState.isLoading || threadState.isRunning) return;
      const lastMessage = threadState.messages.at(-1);
      if (
        lastMessage?.role === "assistant" &&
        lastMessage.status?.type === "running"
      ) {
        return;
      }
      const remoteId = threadState.metadata?.remoteId;
      if (!remoteId) return;
      const key = `memo.${scope}messages:${remoteId}`;
      if (key !== currentKey) {
        currentKey = key;
        lastRaw = null;
      }
      checking = true;
      try {
        const raw = await window.desktopApi.chatHistory.getItem(key);
        if (cancelled || key !== currentKey) return;
        if (!force && raw === lastRaw) return;
        lastRaw = raw;
        const messages = parseStoredChatMessages(raw);
        if (messages.length === 0) return;
        const currentMessages = runtime.thread.getState().messages;
        if (
          chatMessagesSignature(currentMessages) ===
          chatMessagesSignature(messages)
        ) {
          return;
        }
        const latest = runtime.thread.getState();
        if (latest.isLoading || latest.isRunning) return;
        runtime.thread.reset(messages);
      } catch {
        // Keep the current messages if the shared history store cannot be read.
      } finally {
        checking = false;
      }
    };

    void check(true);
    const timer = window.setInterval((): void => {
      void check();
    }, 1500);
    const onFocus = (): void => {
      void check();
    };
    window.addEventListener("focus", onFocus);
    return (): void => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [active, runtime, scope]);
  return null;
}

function RuntimeSessionContent({
  children,
  scope,
  members,
  primaryAgent,
  groupName,
  active,
}: Readonly<{
  children: ReactNode;
  scope: string;
  members: readonly AgentProfile[];
  primaryAgent: AgentProfile;
  groupName?: string;
  active: boolean;
}>) {
  const { activeThreadId, selections } = useThreadModels();
  const saved = selections[threadModelKey(primaryAgent.id, activeThreadId)];
  const effectiveAgent = {
    ...primaryAgent,
    cli: saved?.cli ?? primaryAgent.cli,
    model: saved?.model ?? primaryAgent.model,
  };
  const permissionModeOverride = saved?.permissionMode;
  const thinkingModeOverride = saved?.thinkingMode ?? DEFAULT_THINKING_MODE;
  const effectiveMembers = groupName
    ? members.map((member) => ({
        ...member,
        cli: saved?.cli ?? member.cli,
        model: saved?.model ?? member.model,
      }))
    : [effectiveAgent];
  const membersRef = useRef(effectiveMembers);
  membersRef.current = effectiveMembers;
  const modelAdapter = useMemo<ChatModelAdapter>(
    () => ({
      run: (options) =>
        groupName
          ? createGroupModelAdapter(groupName, membersRef.current, scope, permissionModeOverride, thinkingModeOverride).run(options)
          : createModelAdapter(membersRef.current[0], "", { scope, label: membersRef.current[0].name }, undefined, permissionModeOverride, thinkingModeOverride).run(options),
    }),
    [groupName, scope, permissionModeOverride, thinkingModeOverride],
  );
  const adapter = useMemo(
    () => createThreadListAdapter(scope, scope === "agent.memo"),
    [scope],
  );
  const runtime = useRemoteThreadListRuntime({
    adapter,
    runtimeHook: () =>
      useLocalRuntime(modelAdapter, {
        adapters: {
          attachments: attachmentAdapter,
          dictation: nativeSpeechDictationAdapter,
          speech: gatewaySpeechAdapter,
        },
      }),
  });

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadListSync active={active} />
      <ThreadMessageSync active={active} scope={scope} />
      {children}
    </AssistantRuntimeProvider>
  );
}

function RuntimeSession(props: Readonly<{
  children: ReactNode;
  scope: string;
  members: readonly AgentProfile[];
  primaryAgent: AgentProfile;
  groupName?: string;
  active: boolean;
}>) {
  return (
    <ThreadModelProvider>
      <RuntimeSessionContent {...props} />
    </ThreadModelProvider>
  );
}

type RuntimeTarget = Readonly<{
  scope: string;
  primaryAgent: AgentProfile;
  members: readonly AgentProfile[];
  groupName?: string;
  active: boolean;
}>;

export function RuntimeProvider({
  children,
}: Readonly<{ children: ReactNode }>) {
  const { agents, activeAgent, builtInAgent } = useAgents();
  const { groups, activeGroup } = useAgentGroups();
  const allAgents = [builtInAgent, ...agents].filter(
    (agent, index, values) => values.findIndex((item) => item.id === agent.id) === index,
  );
  const activeScope = activeGroup
    ? `group.${activeGroup.id}`
    : `agent.${activeAgent.id}`;
  const targets: RuntimeTarget[] = [
    ...allAgents.map((agent) => ({
      scope: `agent.${agent.id}`,
      primaryAgent: agent,
      members: [agent] as readonly AgentProfile[],
      active: `agent.${agent.id}` === activeScope,
    })),
    ...groups.flatMap((group) => {
      const members = group.memberIds.flatMap((id) =>
        allAgents.filter((agent) => agent.id === id),
      );
      return members.length
        ? [{
            scope: `group.${group.id}`,
            primaryAgent: members[0],
            members,
            groupName: group.name,
            active: `group.${group.id}` === activeScope,
          }]
        : [];
    }),
  ];
  useEffect(() => {
    useWorkspaceStatus.getState().setActiveScope(activeScope);
  }, [activeScope]);

  return (
    <>
      {targets.map((target) => (
        <div
          key={target.scope}
          className={target.scope === activeScope ? "contents" : "hidden"}
          aria-hidden={target.scope === activeScope ? undefined : true}
        >
          <RuntimeSession {...target}>{children}</RuntimeSession>
        </div>
      ))}
    </>
  );
}
