import {
  AssistantRuntimeProvider,
  useLocalRuntime,
  type ChatModelAdapter,
  type ThreadAssistantMessagePart,
  type ThreadMessage,
} from "@assistant-ui/react-native";
import { useMemo, type ReactNode } from "react";
import { usePhone } from "@/src/providers/phone-provider";

function textContent(messages: readonly ThreadMessage[]) {
  return messages
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => ({
      role: message.role,
      content: message.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n"),
    }))
    .filter((message) => message.content.length > 0);
}

function parseSseContent(body: string) {
  let text = "";

  for (const block of body.replaceAll("\r\n", "\n").split("\n\n")) {
    for (const line of block.split("\n")) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;

      try {
        const payload = JSON.parse(data) as {
          choices?: { delta?: { content?: unknown } }[];
        };
        const content = payload.choices?.[0]?.delta?.content;
        if (typeof content === "string") text += content;
      } catch {
        // Ignore malformed or heartbeat frames.
      }
    }
  }

  return text;
}

export function createMemoModelAdapter(
  gatewayUrl: string,
  agentId: string,
  model: string,
): ChatModelAdapter {
  return {
    async *run({ messages, abortSignal }) {
      const response = await fetch(`${gatewayUrl}/v1/chat/completions`, {
        method: "POST",
        headers: {
          Accept: "text/event-stream",
          "Content-Type": "application/json",
          "X-Memo-Desktop": "1",
        },
        body: JSON.stringify({
          model,
          memo_agent: agentId,
          messages: textContent(messages),
          stream: true,
        }),
        signal: abortSignal,
      });

      if (!response.ok) {
        const payload = await response.text();
        throw new Error(
          payload.trim() || `Memo gateway request failed (${response.status}).`,
        );
      }

      const body = await response.text();
      const text = parseSseContent(body);
      const content: ThreadAssistantMessagePart[] = [
        { type: "text", text: text || "The gateway returned no response." },
      ];

      yield { content };
    },
  };
}

export function PhoneRuntimeProvider({
  children,
}: Readonly<{ children: ReactNode }>) {
  const { gatewayUrl, activeAgent, activeModel } = usePhone();
  const adapter = useMemo(
    () =>
      createMemoModelAdapter(gatewayUrl, activeAgent.id, activeModel),
    [gatewayUrl, activeAgent.id, activeModel],
  );
  const runtime = useLocalRuntime(adapter);
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      {children}
    </AssistantRuntimeProvider>
  );
}
