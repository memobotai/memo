"use client";

import {
  ComposerAddAttachment,
  ComposerAttachments,
  UserMessageAttachments,
} from "@/components/attachment";
import { ThreadFollowupSuggestions } from "@/components/follow-up-suggestions";
import { PermissionPrompt } from "@/components/permission-dialog";
import { MarkdownText } from "@/components/markdown-text";
import {
  Reasoning,
  ReasoningContent,
  ReasoningRoot,
  ReasoningText,
  ReasoningTrigger,
} from "@/components/reasoning";
import { ToolFallback } from "@/components/tool-fallback";
import {
  ToolGroupContent,
  ToolGroupRoot,
  ToolGroupTrigger,
} from "@/components/tool-group";
import { TooltipIconButton } from "@/components/tooltip-icon-button";
import { Button } from "@/components/ui/button";
import { ContextMenu } from "@/components/ui/context-menu";
import { ComposerVoiceButton } from "@/components/voice";
import { useAgents } from "@/agents/agent-provider";
import { getBotSettings } from "@/agents/bot-settings";
import {
  threadModelKey,
  useThreadModels,
  type PermissionMode,
  type ThinkingMode,
} from "@/agents/thread-model-provider";
import { cn } from "@/lib/utils";
import {
  ActionBarMorePrimitive,
  ActionBarPrimitive,
  AuiIf,
  type AssistantState,
  BranchPickerPrimitive,
  ComposerPrimitive,
  ErrorPrimitive,
  groupPartByType,
  MessagePrimitive,
  SuggestionPrimitive,
  ThreadPrimitive,
  type ToolCallMessagePartComponent,
  useAuiState,
  useMessageRuntime,
} from "@assistant-ui/react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  AudioLinesIcon,
  BrainIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  MoreHorizontalIcon,
  PencilIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  ShieldQuestionIcon,
  SquareIcon,
  StopCircleIcon,
} from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type FC,
  type PropsWithChildren,
} from "react";

export type ThreadGroupPart = MessagePrimitive.GroupedParts.GroupPart;

/**
 * Optional component overrides for the thread. `AssistantMessage` and
 * `Welcome` replace whole sections; the remaining slots override how the
 * assistant message renders tool calls and part groups. Tool UIs registered
 * by name (toolkit `render`, `useAssistantDataUI`) take precedence over
 * `ToolFallback`.
 */
export type ThreadComponents = {
  AssistantMessage?: ComponentType | undefined;
  Welcome?: ComponentType | undefined;
  ToolFallback?: ToolCallMessagePartComponent | undefined;
  ToolGroup?:
    ComponentType<PropsWithChildren<{ group: ThreadGroupPart }>> | undefined;
  ReasoningGroup?:
    ComponentType<PropsWithChildren<{ group: ThreadGroupPart }>> | undefined;
};

export type ThreadProps = {
  components?: ThreadComponents | undefined;
};

const EMPTY_COMPONENTS: ThreadComponents = {};

const ThreadComponentsContext =
  createContext<ThreadComponents>(EMPTY_COMPONENTS);

// Startup exposes a loading placeholder thread; treat it as a new chat so
// the composer mounts centered. Loads after startup keep the docked layout.
const isNewChatView = (s: AssistantState) =>
  s.thread.messages.length === 0 &&
  (!s.thread.isLoading || s.threads.isLoading);

export const Thread: FC<ThreadProps> = ({ components = EMPTY_COMPONENTS }) => {
  return (
    <ThreadComponentsContext.Provider value={components}>
      <ThreadRoot />
    </ThreadComponentsContext.Provider>
  );
};

const ThreadRoot: FC = () => {
  const { Welcome = ThreadWelcome } = useContext(ThreadComponentsContext);

  return (
    <ThreadPrimitive.Root
      className="aui-root aui-thread-root @container flex h-full min-h-0 flex-col overflow-hidden bg-transparent"
      style={{
        ["--thread-max-width" as string]: "var(--memo-thread-max-width)",
        ["--composer-bg" as string]: "var(--color-muted)",
        ["--composer-radius" as string]: "var(--memo-composer-radius)",
        ["--composer-padding" as string]: "var(--memo-composer-padding)",
      }}
    >
      <ThreadModelSync />
      <ThreadPrimitive.Viewport
        turnAnchor="top"
        data-slot="aui_thread-viewport"
        className="chat-scrollbar memo-thread-viewport relative flex min-h-0 w-full max-w-none flex-1 flex-col overflow-x-hidden overflow-y-auto scroll-smooth"
      >
        <div
          className={cn(
            "memo-thread-content mx-auto flex w-full max-w-(--thread-max-width) flex-1 flex-col px-4 pt-16",
          )}
        >
          <AuiIf condition={isNewChatView}>
            <Welcome />
          </AuiIf>

          <div
            data-slot="aui_message-group"
            className="mb-14 flex flex-col gap-y-3 empty:hidden"
          >
            <ThreadPrimitive.Messages>
              {() => <ThreadMessage />}
            </ThreadPrimitive.Messages>
          </div>

          <ThreadPrimitive.ViewportFooter
            className={cn(
              "aui-thread-viewport-footer relative flex flex-col gap-4 overflow-visible pb-8 md:pb-10",
              "sticky bottom-0 mt-auto rounded-t-(--composer-radius)",
            )}
          >
            <ThreadScrollToBottom />
            <ThreadFollowupSuggestions />
            <PermissionPrompt />
            <Composer />
            <AuiIf condition={(s) => isNewChatView(s) && s.composer.isEmpty}>
              <ThreadSuggestions />
            </AuiIf>
          </ThreadPrimitive.ViewportFooter>
        </div>
      </ThreadPrimitive.Viewport>
    </ThreadPrimitive.Root>
  );
};

const ThreadModelSync: FC = () => {
  const threadId = useAuiState((s) => s.threads.mainThreadId);
  const { setActiveThreadId } = useThreadModels();
  useEffect(() => {
    setActiveThreadId(threadId);
  }, [threadId, setActiveThreadId]);
  return null;
};

const ThreadMessage: FC = () => {
  const { AssistantMessage: AssistantMessageComponent = AssistantMessage } =
    useContext(ThreadComponentsContext);
  const role = useAuiState((s) => s.message.role);
  const isEditing = useAuiState((s) => s.message.composer.isEditing);

  if (isEditing) return <EditComposer />;
  if (role === "user") return <UserMessage />;
  return <AssistantMessageComponent />;
};

const ThreadScrollToBottom: FC = () => {
  return (
    <ThreadPrimitive.ScrollToBottom
      render={
        <TooltipIconButton
          tooltip="Scroll to bottom"
          variant="outline"
          className="aui-thread-scroll-to-bottom absolute -top-10 z-10 self-center border border-border bg-background p-2 hover:bg-muted disabled:invisible"
        />
      }
    >
      <ArrowDownIcon className="size-4" />
    </ThreadPrimitive.ScrollToBottom>
  );
};


const ThreadWelcome: FC = () => {
  return (
    <section className="memo-welcome mx-auto mb-6 flex w-full max-w-xl flex-col items-start text-left">
      <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground">
        What can I help you with today?
      </h1>
    </section>
  );
};

const ThreadSuggestions: FC = () => {
  return (
    <div className="aui-thread-welcome-suggestions flex w-full flex-wrap items-center justify-center gap-2 px-4">
      <ThreadPrimitive.Suggestions>
        {() => <ThreadSuggestionItem />}
      </ThreadPrimitive.Suggestions>
    </div>
  );
};

const ThreadSuggestionItem: FC = () => {
  return (
    <div className="aui-thread-welcome-suggestion-display">
      <SuggestionPrimitive.Trigger
        send
        render={
          <Button
            variant="ghost"
            className="aui-thread-welcome-suggestion text-foreground hover:bg-muted h-auto gap-1.5 px-3 py-1.5 font-mono text-xs font-normal whitespace-nowrap"
          />
        }
      >
        <SuggestionPrimitive.Title className="aui-thread-welcome-suggestion-text-1" />
        <SuggestionPrimitive.Description className="aui-thread-welcome-suggestion-text-2 empty:hidden" />
      </SuggestionPrimitive.Trigger>
    </div>
  );
};

const Composer: FC = () => {
  return (
    <ComposerPrimitive.Root className="aui-composer-root relative flex w-full flex-col">
      <ComposerPrimitive.AttachmentDropzone
        render={
          <div
            data-slot="aui_composer-shell"
            className="border-border data-[dragging=true]:border-brand focus-within:border-brand flex w-full flex-col gap-1 border bg-card p-(--composer-padding) data-[dragging=true]:border-dashed data-[dragging=true]:bg-accent/40"
          />
        }
      >
        <ComposerAttachments />
        <div className="flex items-end gap-1">
          <ComposerAddAttachment />
          <ComposerPrimitive.Input
            placeholder="Ask Memo anything…"
            className="aui-composer-input caret-primary placeholder:text-muted-foreground/80 max-h-32 min-h-8 min-w-0 flex-1 resize-none bg-transparent px-1 py-1 text-sm outline-none"
            rows={1}
            autoFocus
            enterKeyHint="send"
            aria-label="Message input"
          />
          <ComposerAction />
        </div>
      </ComposerPrimitive.AttachmentDropzone>
    </ComposerPrimitive.Root>
  );
};

const PERMISSION_MODES: ReadonlyArray<{
  id: PermissionMode;
  label: string;
  description: string;
  tag: string;
  icon: typeof ShieldQuestionIcon;
}> = [
  {
    id: "always_ask",
    label: "Always ask",
    description: "Ask before desktop control.",
    tag: "ask",
    icon: ShieldQuestionIcon,
  },
  {
    id: "approve_for_me",
    label: "Approve for me",
    description: "Ask before desktop control.",
    tag: "auto",
    icon: ShieldAlertIcon,
  },
  {
    id: "full_access",
    label: "Full access",
    description: "Run tools without asking.",
    tag: "all",
    icon: ShieldCheckIcon,
  },
];

const ComposerPermissionMode: FC = () => {
  const { activeAgent } = useAgents();
  const threadId = useAuiState((s) => s.threads.mainThreadId);
  const { selections, setSelection } = useThreadModels();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const key = threadModelKey(activeAgent.id, threadId);
  const saved = selections[key];
  const botSettings = getBotSettings(activeAgent);
  const fallback: PermissionMode = botSettings.permissionMode;
  const current = saved?.permissionMode ?? fallback;
  const active =
    PERMISSION_MODES.find((mode) => mode.id === current) ??
    PERMISSION_MODES[0];
  const ActiveIcon = active.icon;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const choose = (permissionMode: PermissionMode) => {
    setSelection(key, {
      cli: saved?.cli ?? activeAgent.cli,
      model: saved?.model ?? activeAgent.model,
      permissionMode,
      thinkingMode: saved?.thinkingMode,
    });
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "flex h-7 items-center gap-1 border px-1.5 font-mono text-[10px]",
          open
            ? "border-brand bg-accent text-foreground"
            : "border-border text-muted-foreground hover:border-brand hover:text-foreground",
        )}
        aria-label={`Permission mode: ${active.label}`}
        aria-expanded={open}
        title={`Permissions: ${active.label}`}
      >
        <ActiveIcon className="size-3.5" />
        {active.tag}
      </button>
      {open && (
        <div
          role="menu"
          className="border-border bg-popover absolute bottom-9 left-0 z-50 w-64 border p-1.5"
        >
          <p className="text-muted-foreground px-2 pt-1 pb-1.5 font-mono text-[10px]">
            permissions
          </p>
          {PERMISSION_MODES.map((mode) => {
            const ModeIcon = mode.icon;
            const selected = mode.id === current;
            return (
              <button
                key={mode.id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => choose(mode.id)}
                className={cn(
                  "flex w-full items-start gap-2 px-2 py-1.5 text-left",
                  selected ? "bg-accent" : "hover:bg-accent/60",
                )}
              >
                <ModeIcon className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 font-mono text-xs font-medium">
                    {mode.tag} / {mode.label}
                    {selected && (
                      <CheckIcon className="text-brand size-3.5" />
                    )}
                  </span>
                  <span className="text-muted-foreground mt-0.5 block text-[11px] leading-snug">
                    {mode.description}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

const THINKING_MODES: ReadonlyArray<{
  id: ThinkingMode;
  label: string;
  description: string;
  tag: string;
}> = [
  {
    id: "off",
    label: "Off",
    description: "Use the model default.",
    tag: "off",
  },
  {
    id: "low",
    label: "Low",
    description: "Short reasoning.",
    tag: "low",
  },
  {
    id: "medium",
    label: "Medium",
    description: "Balanced reasoning.",
    tag: "med",
  },
  {
    id: "high",
    label: "High",
    description: "Deep reasoning.",
    tag: "high",
  },
];

const ComposerThinkingMode: FC = () => {
  const { activeAgent } = useAgents();
  const threadId = useAuiState((s) => s.threads.mainThreadId);
  const { selections, setSelection } = useThreadModels();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const key = threadModelKey(activeAgent.id, threadId);
  const saved = selections[key];
  const current = saved?.thinkingMode ?? "off";
  const active =
    THINKING_MODES.find((mode) => mode.id === current) ?? THINKING_MODES[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const choose = (thinkingMode: ThinkingMode) => {
    setSelection(key, {
      cli: saved?.cli ?? activeAgent.cli,
      model: saved?.model ?? activeAgent.model,
      permissionMode: saved?.permissionMode,
      thinkingMode,
    });
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "flex h-7 items-center gap-1 border px-1.5 font-mono text-[10px]",
          open
            ? "border-brand bg-accent text-foreground"
            : "border-border text-muted-foreground hover:border-brand hover:text-foreground",
        )}
        aria-label={`Thinking mode: ${active.label}`}
        aria-expanded={open}
        title={`Thinking: ${active.label}`}
      >
        <BrainIcon className="size-3.5" />
        {active.tag}
      </button>
      {open && (
        <div
          role="menu"
          className="border-border bg-popover absolute right-0 bottom-9 z-50 w-56 border p-1.5"
        >
          <p className="text-muted-foreground px-2 pt-1 pb-1.5 font-mono text-[10px]">
            thinking
          </p>
          {THINKING_MODES.map((mode) => {
            const selected = mode.id === current;
            return (
              <button
                key={mode.id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => choose(mode.id)}
                className={cn(
                  "flex w-full items-start gap-2 px-2 py-1.5 text-left",
                  selected ? "bg-accent" : "hover:bg-accent/60",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 font-mono text-xs font-medium">
                    {mode.tag} / {mode.label}
                    {selected && (
                      <CheckIcon className="text-brand size-3.5" />
                    )}
                  </span>
                  <span className="text-muted-foreground mt-0.5 block text-[11px] leading-snug">
                    {mode.description}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

const copyMessageText = (text: string) => {
  void navigator.clipboard?.writeText(text).catch(() => {});
};

const MessageContextMenu: FC<
  PropsWithChildren<{
    kind: "user" | "assistant";
    className?: string;
  }>
> = ({ kind, className, children }) => {
  const messageRuntime = useMessageRuntime();
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const items =
    kind === "user"
      ? [
          {
            label: "Copy message",
            onClick: () =>
              copyMessageText(messageRuntime.unstable_getCopyText()),
          },
          {
            label: "Edit message",
            onClick: () => messageRuntime.composer.beginEdit(),
          },
        ]
      : [
          {
            label: "Copy message",
            onClick: () =>
              copyMessageText(messageRuntime.unstable_getCopyText()),
          },
          {
            label: "Regenerate",
            onClick: () => messageRuntime.reload(),
            disabled: isRunning,
          },
        ];
  return (
    <ContextMenu className={className} items={items}>
      {children}
    </ContextMenu>
  );
};

const ComposerAction: FC = () => {
  return (
    <div className="aui-composer-action-wrapper flex shrink-0 items-center gap-1">
      <ComposerThinkingMode />
      <ComposerPermissionMode />
      <AuiIf condition={(s) => s.thread.capabilities.dictation}>
        <ComposerVoiceButton />
      </AuiIf>
      <AuiIf condition={(s) => !s.thread.isRunning}>
        <ComposerPrimitive.Send
          render={
            <TooltipIconButton
              tooltip="Send message"
              side="bottom"
              type="button"
              variant="default"
              size="icon"
              className="aui-composer-send size-7 border border-brand bg-brand p-0 text-brand-foreground hover:bg-brand/90"
              aria-label="Send message"
            />
          }
        >
          <ArrowUpIcon className="aui-composer-send-icon size-4.5" />
        </ComposerPrimitive.Send>
      </AuiIf>
      <AuiIf condition={(s) => s.thread.isRunning}>
        <ComposerPrimitive.Cancel
          render={
            <Button
              type="button"
              variant="default"
              size="icon"
              className="aui-composer-cancel size-7 p-0"
              aria-label="Stop generating"
            />
          }
        >
          <SquareIcon className="aui-composer-cancel-icon size-3.5 fill-current" />
        </ComposerPrimitive.Cancel>
      </AuiIf>
    </div>
  );
};

const MessageError: FC = () => {
  return (
    <MessagePrimitive.Error>
      <ErrorPrimitive.Root className="aui-message-error-root border-destructive bg-destructive/10 text-destructive dark:bg-destructive/5 mt-2 border p-2 font-mono text-xs dark:text-red-200">
        <ErrorPrimitive.Message className="aui-message-error-message line-clamp-2" />
      </ErrorPrimitive.Root>
    </MessagePrimitive.Error>
  );
};

const AssistantMessage: FC = () => {
  const {
    ToolFallback: ToolFallbackComponent = ToolFallback,
    ToolGroup,
    ReasoningGroup,
  } = useContext(ThreadComponentsContext);

  const ACTION_BAR_PT = "pt-1.5";
  // Keep the action bar inside the contained root's paint box, then cancel its reserved space in flow.
  const ACTION_BAR_HEIGHT = `min-h-7.5 ${ACTION_BAR_PT}`;

  return (
    <MessagePrimitive.Root
      data-slot="aui_assistant-message-root"
      data-role="assistant"
      className="fade-in slide-in-from-bottom-1 animate-in relative -mb-7.5 pb-7.5 duration-150 [contain-intrinsic-size:auto_200px] [content-visibility:auto]"
    >
      <MessageContextMenu kind="assistant">
        <div
          data-slot="aui_assistant-message-content"
          className="aui-assistant-bubble relative w-full max-w-none border-l-2 border-border py-1 pl-3 text-[14px] text-foreground leading-relaxed wrap-break-word"
        >
        <MessagePrimitive.GroupedParts
          groupBy={groupPartByType<
            "group-chainOfThought" | "group-reasoning" | "group-tool"
          >({
            reasoning: ["group-chainOfThought", "group-reasoning"],
            "tool-call": ["group-chainOfThought", "group-tool"],
            "standalone-tool-call": [],
          })}
        >
          {({ part, children }) => {
            switch (part.type) {
              case "group-chainOfThought":
                return <div data-slot="aui_chain-of-thought">{children}</div>;
              case "group-tool":
                if (ToolGroup) {
                  return <ToolGroup group={part}>{children}</ToolGroup>;
                }
                return (
                  <ToolGroupRoot variant="ghost">
                    <ToolGroupTrigger
                      count={part.indices.length}
                      active={part.status.type === "running"}
                    />
                    <ToolGroupContent>{children}</ToolGroupContent>
                  </ToolGroupRoot>
                );
              case "group-reasoning": {
                if (ReasoningGroup) {
                  return (
                    <ReasoningGroup group={part}>{children}</ReasoningGroup>
                  );
                }
                const running = part.status.type === "running";
                return (
                  <ReasoningRoot streaming={running}>
                    <ReasoningTrigger active={running} />
                    <ReasoningContent aria-busy={running}>
                      <ReasoningText>{children}</ReasoningText>
                    </ReasoningContent>
                  </ReasoningRoot>
                );
              }
              case "text":
                return <MarkdownText />;
              case "image":
                return (
                  <img
                    src={part.image}
                    alt="AI-generated"
                    className="border-border my-3 max-h-[70vh] w-auto max-w-full border object-contain"
                  />
                );
              case "reasoning":
                return <Reasoning {...part} />;
              case "tool-call":
                return part.toolUI ?? <ToolFallbackComponent {...part} />;
              case "data":
                return part.dataRendererUI;
              case "indicator":
                return (
                  <span
                    data-slot="aui_assistant-message-indicator"
                    className="aui-typing-dots inline-flex items-center py-1"
                    aria-label="Assistant is working"
                  >
                    ...
                  </span>
                );
              default:
                return null;
            }
          }}
          </MessagePrimitive.GroupedParts>
          <MessageError />
        </div>
      </MessageContextMenu>

      <div
        data-slot="aui_assistant-message-footer"
        className={cn("ms-2 flex items-center", ACTION_BAR_HEIGHT)}
      >
        <BranchPicker />
        <AssistantActionBar />
      </div>
    </MessagePrimitive.Root>
  );
};

const AssistantActionBar: FC = () => {
  return (
    <ActionBarPrimitive.Root
      hideWhenRunning
      autohide="not-last"
      className="aui-assistant-action-bar-root text-muted-foreground animate-in fade-in col-start-3 row-start-2 -ms-1 flex gap-1 duration-200"
    >
      <ActionBarPrimitive.Copy render={<TooltipIconButton tooltip="Copy" />}>
        <AuiIf condition={(s) => s.message.isCopied}>
          <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
        </AuiIf>
        <AuiIf condition={(s) => !s.message.isCopied}>
          <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
        </AuiIf>
      </ActionBarPrimitive.Copy>
      <AuiIf condition={(s) => s.message.speech == null}>
        <ActionBarPrimitive.Speak
          render={<TooltipIconButton tooltip="Read aloud" />}
        >
          <AudioLinesIcon />
        </ActionBarPrimitive.Speak>
      </AuiIf>
      <AuiIf condition={(s) => s.message.speech != null}>
        <ActionBarPrimitive.StopSpeaking
          render={<TooltipIconButton tooltip="Stop reading" />}
        >
          <StopCircleIcon />
        </ActionBarPrimitive.StopSpeaking>
      </AuiIf>
      <ActionBarPrimitive.Reload
        render={<TooltipIconButton tooltip="Refresh" />}
      >
        <RefreshCwIcon />
      </ActionBarPrimitive.Reload>
      <ActionBarMorePrimitive.Root>
        <ActionBarMorePrimitive.Trigger
          render={
            <TooltipIconButton
              tooltip="More"
              className="data-[state=open]:bg-accent"
            />
          }
        >
          <MoreHorizontalIcon />
        </ActionBarMorePrimitive.Trigger>
        <ActionBarMorePrimitive.Content
          side="bottom"
          align="start"
          sideOffset={6}
          className="aui-action-bar-more-content bg-popover/95 text-popover-foreground data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=open]:animate-in data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=closed]:animate-out data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 min-w-[8rem] overflow-hidden rounded-xl border p-1.5 shadow-lg backdrop-blur-sm"
        >
          <ActionBarPrimitive.ExportMarkdown
            render={
              <ActionBarMorePrimitive.Item className="aui-action-bar-more-item hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none" />
            }
          >
            <DownloadIcon className="size-4" />
            Export as Markdown
          </ActionBarPrimitive.ExportMarkdown>
        </ActionBarMorePrimitive.Content>
      </ActionBarMorePrimitive.Root>
    </ActionBarPrimitive.Root>
  );
};

const UserMessage: FC = () => {
  return (
    <MessagePrimitive.Root
      data-slot="aui_user-message-root"
      className="fade-in slide-in-from-bottom-1 animate-in grid auto-rows-auto grid-cols-[minmax(0,1fr)_minmax(0,78%)] content-start gap-y-2 px-2 duration-150 [contain-intrinsic-size:auto_200px] [content-visibility:auto] [&>:where(*)]:col-start-2"
      data-role="user"
    >
      <UserMessageAttachments />

      <MessageContextMenu
        kind="user"
        className="relative col-start-2 w-fit max-w-full justify-self-end"
      >
        <div className="aui-user-message-content-wrapper relative w-fit max-w-full">
          <div className="aui-user-message-content peer relative border-l-2 border-brand bg-muted/50 px-3 py-2 text-[14px] text-foreground whitespace-pre-wrap wrap-break-word empty:hidden">
            <MessagePrimitive.Parts />
          </div>
          <div className="aui-user-action-bar-wrapper absolute start-0 top-1/2 -translate-x-full -translate-y-1/2 pe-2 peer-empty:hidden rtl:translate-x-full">
            <UserActionBar />
          </div>
        </div>
      </MessageContextMenu>

      <BranchPicker
        data-slot="aui_user-branch-picker"
        className="col-span-full col-start-1 row-start-3 -me-1 justify-end"
      />
    </MessagePrimitive.Root>
  );
};

const UserActionBar: FC = () => {
  return (
    <ActionBarPrimitive.Root
      hideWhenRunning
      autohide="not-last"
      className="aui-user-action-bar-root flex flex-col items-end"
    >
      <ActionBarPrimitive.Edit
        render={
          <TooltipIconButton tooltip="Edit" className="aui-user-action-edit" />
        }
      >
        <PencilIcon />
      </ActionBarPrimitive.Edit>
    </ActionBarPrimitive.Root>
  );
};

const EditComposer: FC = () => {
  return (
    <MessagePrimitive.Root
      data-slot="aui_edit-composer-wrapper"
      className="flex flex-col px-2 [contain-intrinsic-size:auto_200px] [content-visibility:auto]"
    >
      <ComposerPrimitive.Root className="aui-edit-composer-root border-border ms-auto flex w-full max-w-[85%] flex-col border bg-card">
        <ComposerPrimitive.Input
          className="aui-edit-composer-input text-foreground min-h-14 w-full resize-none bg-transparent px-3 pt-2 pb-1 text-sm outline-none"
          autoFocus
        />
        <div className="aui-edit-composer-footer mx-2.5 mb-2.5 flex items-center gap-1.5 self-end">
          <ComposerPrimitive.Cancel
            render={
              <Button
                variant="ghost"
                size="sm"
                className="h-8 px-3 font-mono text-xs"
              />
            }
          >
            Cancel
          </ComposerPrimitive.Cancel>
          <ComposerPrimitive.Send
            render={<Button size="sm" className="h-8 px-3 font-mono text-xs" />}
          >
            Update
          </ComposerPrimitive.Send>
        </div>
      </ComposerPrimitive.Root>
    </MessagePrimitive.Root>
  );
};

const BranchPicker: FC<BranchPickerPrimitive.Root.Props> = ({
  className,
  ...rest
}) => {
  return (
    <BranchPickerPrimitive.Root
      hideWhenSingleBranch
      className={cn(
        "aui-branch-picker-root text-muted-foreground -ms-2 me-2 inline-flex items-center text-xs",
        className,
      )}
      {...rest}
    >
      <BranchPickerPrimitive.Previous
        render={<TooltipIconButton tooltip="Previous" />}
      >
        <ChevronLeftIcon />
      </BranchPickerPrimitive.Previous>
      <span className="aui-branch-picker-state font-medium">
        <BranchPickerPrimitive.Number /> / <BranchPickerPrimitive.Count />
      </span>
      <BranchPickerPrimitive.Next render={<TooltipIconButton tooltip="Next" />}>
        <ChevronRightIcon />
      </BranchPickerPrimitive.Next>
    </BranchPickerPrimitive.Root>
  );
};
