import { useEffect, useMemo, useState } from "react";
import { KeyRoundIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAgents } from "@/agents/agent-provider";

export function ApiKeysPanel() {
  const { builtInAgent } = useAgents();
  const [composioKey, setComposioKey] = useState("");
  const [hasComposioKey, setHasComposioKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [geminiKey, setGeminiKey] = useState("");
  const [hasGeminiKey, setHasGeminiKey] = useState(false);
  const [geminiBusy, setGeminiBusy] = useState(false);
  const [geminiMessage, setGeminiMessage] = useState("");
  const [geminiError, setGeminiError] = useState("");
  const [photonId, setPhotonId] = useState("");
  const [hasPhotonId, setHasPhotonId] = useState(false);
  const [photonIdBusy, setPhotonIdBusy] = useState(false);
  const [photonKey, setPhotonKey] = useState("");
  const [hasPhotonKey, setHasPhotonKey] = useState(false);
  const [photonKeyBusy, setPhotonKeyBusy] = useState(false);
  const [photonMessage, setPhotonMessage] = useState("");
  const [photonError, setPhotonError] = useState("");
  const [gatewayBots, setGatewayBots] = useState<{ id: string; name: string }[]>([]);
  const [photonBotId, setPhotonBotId] = useState("");
  const [photonBotBusy, setPhotonBotBusy] = useState(false);
  const [photonAllowed, setPhotonAllowed] = useState("");
  const [hasPhotonAllowed, setHasPhotonAllowed] = useState(false);
  const [photonAllowedBusy, setPhotonAllowedBusy] = useState(false);
  const [telegramToken, setTelegramToken] = useState("");
  const [hasTelegramToken, setHasTelegramToken] = useState(false);
  const [telegramTokenBusy, setTelegramTokenBusy] = useState(false);
  const [telegramMessage, setTelegramMessage] = useState("");
  const [telegramError, setTelegramError] = useState("");
  const [telegramBotId, setTelegramBotId] = useState("");
  const [telegramBotBusy, setTelegramBotBusy] = useState(false);
  const [telegramAllowed, setTelegramAllowed] = useState("");
  const [hasTelegramAllowed, setHasTelegramAllowed] = useState(false);
  const [telegramAllowedBusy, setTelegramAllowedBusy] = useState(false);
  const photonBots = useMemo(
    () => [
      { id: builtInAgent.id, name: builtInAgent.name || "Memo" },
      ...gatewayBots.filter((bot) => bot.id !== builtInAgent.id),
    ],
    [builtInAgent.id, builtInAgent.name, gatewayBots],
  );

  useEffect(() => {
    void window.desktopApi
      .getComposioKeyStatus()
      .then((status) => setHasComposioKey(status.hasKey))
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : "Could not read API key status."),
      );
    void window.desktopApi
      .getGeminiKeyStatus()
      .then((status) => setHasGeminiKey(status.hasKey))
      .catch((reason: unknown) =>
        setGeminiError(reason instanceof Error ? reason.message : "Could not read API key status."),
      );
    void window.desktopApi
      .getPhotonIdStatus()
      .then((status) => setHasPhotonId(status.hasKey))
      .catch((reason: unknown) =>
        setPhotonError(
          reason instanceof Error ? reason.message : "Could not read Photon project ID status.",
        ),
      );
    void window.desktopApi
      .getPhotonKeyStatus()
      .then((status) => setHasPhotonKey(status.hasKey))
      .catch((reason: unknown) =>
        setPhotonError(
          reason instanceof Error ? reason.message : "Could not read Photon API key status.",
        ),
      );
    void window.desktopApi
      .getPhotonBot()
      .then((status) => setPhotonBotId(status.botId || ""))
      .catch((reason: unknown) =>
        setPhotonError(
          reason instanceof Error ? reason.message : "Could not read the Photon bot choice.",
        ),
      );
    void window.desktopApi
      .getPhotonAllowed()
      .then((status) => {
        const entries = status.entries ?? [];
        setPhotonAllowed(entries.join("\n"));
        setHasPhotonAllowed(entries.length > 0);
      })
      .catch((reason: unknown) =>
        setPhotonError(
          reason instanceof Error
            ? reason.message
            : "Could not read the allowed Photon senders.",
        ),
      );
    void window.desktopApi
      .getTelegramTokenStatus()
      .then((status) => setHasTelegramToken(status.hasKey))
      .catch((reason: unknown) =>
        setTelegramError(
          reason instanceof Error ? reason.message : "Could not read Telegram token status.",
        ),
      );
    void window.desktopApi
      .getTelegramBot()
      .then((status) => setTelegramBotId(status.botId || ""))
      .catch((reason: unknown) =>
        setTelegramError(
          reason instanceof Error ? reason.message : "Could not read the Telegram bot choice.",
        ),
      );
    void window.desktopApi
      .getTelegramAllowed()
      .then((status) => {
        const entries = status.entries ?? [];
        setTelegramAllowed(entries.join("\n"));
        setHasTelegramAllowed(entries.length > 0);
      })
      .catch((reason: unknown) =>
        setTelegramError(
          reason instanceof Error
            ? reason.message
            : "Could not read the allowed Telegram senders.",
        ),
      );
    void window.desktopApi.agents
      .list()
      .then((list) => {
        const profiles = Array.isArray(list)
          ? (list as Array<{ id?: unknown; name?: unknown }>)
          : [];
        setGatewayBots(
          profiles
            .filter((item) => typeof item.id === "string" && item.id.trim())
            .map((item) => ({
              id: String(item.id),
              name:
                typeof item.name === "string" && item.name.trim()
                  ? item.name
                  : String(item.id),
            })),
        );
      })
      .catch(() => {
        /* the picker still shows the saved choice */
      });
  }, []);

  const saveComposio = async () => {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await window.desktopApi.setComposioKey(composioKey.trim());
      setComposioKey("");
      setHasComposioKey(true);
      setMessage("Composio API key saved securely.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save API key.");
    } finally {
      setBusy(false);
    }
  };

  const saveGemini = async () => {
    setGeminiBusy(true);
    setGeminiMessage("");
    setGeminiError("");
    try {
      await window.desktopApi.setGeminiKey(geminiKey.trim());
      setGeminiKey("");
      setHasGeminiKey(true);
      setGeminiMessage("Gemini API key saved securely. Voice mode uses Gemini Live.");
    } catch (reason) {
      setGeminiError(reason instanceof Error ? reason.message : "Could not save API key.");
    } finally {
      setGeminiBusy(false);
    }
  };

  const savePhotonId = async () => {
    setPhotonIdBusy(true);
    setPhotonMessage("");
    setPhotonError("");
    try {
      await window.desktopApi.setPhotonId(photonId.trim());
      setPhotonId("");
      setHasPhotonId(true);
      setPhotonMessage("Photon Project ID saved securely.");
    } catch (reason) {
      setPhotonError(
        reason instanceof Error ? reason.message : "Could not save Photon Project ID.",
      );
    } finally {
      setPhotonIdBusy(false);
    }
  };

  const savePhotonBot = async (botId: string) => {
    setPhotonBotId(botId);
    setPhotonBotBusy(true);
    setPhotonMessage("");
    setPhotonError("");
    try {
      await window.desktopApi.setPhotonBot(botId);
      const chosen = photonBots.find((bot) => bot.id === botId);
      setPhotonMessage(
        chosen
          ? `Photon messages will be answered by ${chosen.name}.`
          : "Photon replies are off.",
      );
    } catch (reason) {
      setPhotonError(
        reason instanceof Error
          ? reason.message
          : "Could not save the Photon bot choice.",
      );
    } finally {
      setPhotonBotBusy(false);
    }
  };

  const savePhotonAllowed = async () => {
    setPhotonAllowedBusy(true);
    setPhotonMessage("");
    setPhotonError("");
    try {
      const entries = photonAllowed
        .split(/[\n,;]+/)
        .map((entry) => entry.trim())
        .filter(Boolean);
      await window.desktopApi.setPhotonAllowed(entries);
      setPhotonAllowed(entries.join("\n"));
      setHasPhotonAllowed(entries.length > 0);
      setPhotonMessage(
        entries.length > 0
          ? "Allowed Photon senders saved."
          : "Allowed sender list cleared. Photon will answer everyone.",
      );
    } catch (reason) {
      setPhotonError(
        reason instanceof Error
          ? reason.message
          : "Could not save allowed Photon senders.",
      );
    } finally {
      setPhotonAllowedBusy(false);
    }
  };

  const savePhotonKey = async () => {
    setPhotonKeyBusy(true);
    setPhotonMessage("");
    setPhotonError("");
    try {
      await window.desktopApi.setPhotonKey(photonKey.trim());
      setPhotonKey("");
      setHasPhotonKey(true);
      setPhotonMessage("Photon API key saved securely.");
    } catch (reason) {
      setPhotonError(reason instanceof Error ? reason.message : "Could not save Photon API key.");
    } finally {
      setPhotonKeyBusy(false);
    }
  };

  const saveTelegramToken = async () => {
    setTelegramTokenBusy(true);
    setTelegramMessage("");
    setTelegramError("");
    try {
      await window.desktopApi.setTelegramToken(telegramToken.trim());
      setTelegramToken("");
      setHasTelegramToken(true);
      setTelegramMessage("Telegram bot token saved securely.");
    } catch (reason) {
      setTelegramError(
        reason instanceof Error ? reason.message : "Could not save Telegram bot token.",
      );
    } finally {
      setTelegramTokenBusy(false);
    }
  };

  const saveTelegramBot = async (botId: string) => {
    setTelegramBotId(botId);
    setTelegramBotBusy(true);
    setTelegramMessage("");
    setTelegramError("");
    try {
      await window.desktopApi.setTelegramBot(botId);
      const chosen = photonBots.find((bot) => bot.id === botId);
      setTelegramMessage(
        chosen
          ? `Telegram messages will be answered by ${chosen.name}.`
          : "Telegram replies are off.",
      );
    } catch (reason) {
      setTelegramError(
        reason instanceof Error
          ? reason.message
          : "Could not save the Telegram bot choice.",
      );
    } finally {
      setTelegramBotBusy(false);
    }
  };

  const saveTelegramAllowed = async () => {
    setTelegramAllowedBusy(true);
    setTelegramMessage("");
    setTelegramError("");
    try {
      const entries = telegramAllowed
        .split(/[\n,;]+/)
        .map((entry) => entry.trim())
        .filter(Boolean);
      await window.desktopApi.setTelegramAllowed(entries);
      setTelegramAllowed(entries.join("\n"));
      setHasTelegramAllowed(entries.length > 0);
      setTelegramMessage(
        entries.length > 0
          ? "Allowed Telegram senders saved."
          : "Allowed sender list cleared. Telegram will answer everyone.",
      );
    } catch (reason) {
      setTelegramError(
        reason instanceof Error
          ? reason.message
          : "Could not save allowed Telegram senders.",
      );
    } finally {
      setTelegramAllowedBusy(false);
    }
  };

  return (
    <div className="grid gap-3">
      <div className="rounded-xl border border-border/60 bg-muted/25 p-4">
        <div className="mb-3 flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-background">
            <KeyRoundIcon className="size-4" />
          </span>
          <div>
            <p className="text-sm font-medium">Gemini</p>
            <p className="text-xs text-muted-foreground">
              Used by voice mode with Gemini Live for real-time speech.
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <Input
            aria-label="Gemini API key"
            type="password"
            autoComplete="off"
            value={geminiKey}
            onChange={(event) => setGeminiKey(event.target.value)}
            placeholder={hasGeminiKey ? "Saved — enter a replacement" : "Enter Gemini API key"}
          />
          <Button
            type="button"
            disabled={!geminiKey.trim() || geminiBusy}
            onClick={() => void saveGemini()}
          >
            {geminiBusy ? "Saving…" : hasGeminiKey ? "Replace" : "Save"}
          </Button>
        </div>
        {geminiMessage && (
          <p role="status" className="mt-2 text-xs text-primary">
            {geminiMessage}
          </p>
        )}
        {geminiError && (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {geminiError}
          </p>
        )}
      </div>

      <div className="rounded-xl border border-border/60 bg-muted/25 p-4">
        <div className="mb-3 flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-background">
            <KeyRoundIcon className="size-4" />
          </span>
          <div>
            <p className="text-sm font-medium">Photon (beta)</p>
            <p className="text-xs text-muted-foreground">
              Used to send and receive messages on iMessage, SMS, WhatsApp, Telegram, and email.
              Pick the bot that answers Photon messages below. Only one bot can use Photon at a time.
            </p>
          </div>
        </div>
        <div className="grid gap-2">
          <div className="flex gap-2">
            <Input
              aria-label="Photon Project ID"
              type="text"
              autoComplete="off"
              value={photonId}
              onChange={(event) => setPhotonId(event.target.value)}
              placeholder={
                hasPhotonId ? "Saved — enter a replacement" : "Enter Photon Project ID (pho_prj_…)"
              }
            />
            <Button
              type="button"
              disabled={!photonId.trim() || photonIdBusy}
              onClick={() => void savePhotonId()}
            >
              {photonIdBusy ? "Saving…" : hasPhotonId ? "Replace" : "Save"}
            </Button>
          </div>
          <div className="flex gap-2">
            <Input
              aria-label="Photon API key"
              type="password"
              autoComplete="off"
              value={photonKey}
              onChange={(event) => setPhotonKey(event.target.value)}
              placeholder={
                hasPhotonKey ? "Saved — enter a replacement" : "Enter Photon API key (pho_sk_…)"
              }
            />
            <Button
              type="button"
              disabled={!photonKey.trim() || photonKeyBusy}
              onClick={() => void savePhotonKey()}
            >
              {photonKeyBusy ? "Saving…" : hasPhotonKey ? "Replace" : "Save"}
            </Button>
          </div>
          <div className="grid gap-1.5 pt-1">
            <label htmlFor="photon-bot" className="text-xs font-medium text-foreground">
              Bot that answers Photon messages
            </label>
            <select
              id="photon-bot"
              value={photonBotId}
              disabled={photonBotBusy}
              onChange={(event) => void savePhotonBot(event.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-xs shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <option value="">Off — do not answer messages</option>
              {photonBots.map((bot) => (
                <option key={bot.id} value={bot.id}>
                  {bot.name}
                </option>
              ))}
              {photonBotId &&
                !photonBots.some((bot) => bot.id === photonBotId) && (
                  <option value={photonBotId}>Saved selection (bot or group)</option>
                )}
            </select>
            <p className="text-[11px] text-muted-foreground">
              Only one bot can use Photon at a time.
            </p>
          </div>
          <div className="grid gap-1.5 pt-1">
            <label htmlFor="photon-allowed" className="text-xs font-medium text-foreground">
              Allowed emails or phone numbers
            </label>
            <textarea
              id="photon-allowed"
              rows={3}
              value={photonAllowed}
              onChange={(event) => setPhotonAllowed(event.target.value)}
              placeholder={
                hasPhotonAllowed
                  ? "Saved — edit to change the list"
                  : "One per line or comma separated. Leave empty to answer everyone."
              }
              className="min-h-16 w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-xs shadow-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] text-muted-foreground">
                Photon ignores messages from other senders.
              </p>
              <Button
                type="button"
                disabled={photonAllowedBusy}
                onClick={() => void savePhotonAllowed()}
              >
                {photonAllowedBusy
                  ? "Saving…"
                  : hasPhotonAllowed
                    ? "Update list"
                    : "Save list"}
              </Button>
            </div>
          </div>
        </div>
        {photonMessage && (
          <p role="status" className="mt-2 text-xs text-primary">
            {photonMessage}
          </p>
        )}
        {photonError && (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {photonError}
          </p>
        )}
      </div>

      <div className="rounded-xl border border-border/60 bg-muted/25 p-4">
        <div className="mb-3 flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-background">
            <KeyRoundIcon className="size-4" />
          </span>
          <div>
            <p className="text-sm font-medium">Telegram</p>
            <p className="text-xs text-muted-foreground">
              Used to send and receive Telegram messages with a bot token from @BotFather.
            </p>
          </div>
        </div>
        <div className="grid gap-2">
          <div className="flex gap-2">
            <Input
              aria-label="Telegram bot token"
              type="password"
              autoComplete="off"
              value={telegramToken}
              onChange={(event) => setTelegramToken(event.target.value)}
              placeholder={
                hasTelegramToken
                  ? "Saved — enter a replacement"
                  : "Enter Telegram bot token"
              }
            />
            <Button
              type="button"
              disabled={!telegramToken.trim() || telegramTokenBusy}
              onClick={() => void saveTelegramToken()}
            >
              {telegramTokenBusy ? "Saving…" : hasTelegramToken ? "Replace" : "Save"}
            </Button>
          </div>
          <div className="grid gap-1.5 pt-1">
            <label htmlFor="telegram-bot" className="text-xs font-medium text-foreground">
              Bot that answers Telegram messages
            </label>
            <select
              id="telegram-bot"
              value={telegramBotId}
              disabled={telegramBotBusy}
              onChange={(event) => void saveTelegramBot(event.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-xs shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <option value="">Off — do not answer messages</option>
              {photonBots.map((bot) => (
                <option key={bot.id} value={bot.id}>
                  {bot.name}
                </option>
              ))}
              {telegramBotId &&
                !photonBots.some((bot) => bot.id === telegramBotId) && (
                  <option value={telegramBotId}>Saved selection (bot or group)</option>
                )}
            </select>
          </div>
          <div className="grid gap-1.5 pt-1">
            <label htmlFor="telegram-allowed" className="text-xs font-medium text-foreground">
              Allowed Telegram user IDs or usernames
            </label>
            <textarea
              id="telegram-allowed"
              rows={3}
              value={telegramAllowed}
              onChange={(event) => setTelegramAllowed(event.target.value)}
              placeholder={
                hasTelegramAllowed
                  ? "Saved — edit to change the list"
                  : "One per line or comma separated. Leave empty to answer everyone."
              }
              className="min-h-16 w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-xs shadow-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] text-muted-foreground">
                Telegram ignores messages from other senders.
              </p>
              <Button
                type="button"
                disabled={telegramAllowedBusy}
                onClick={() => void saveTelegramAllowed()}
              >
                {telegramAllowedBusy
                  ? "Saving…"
                  : hasTelegramAllowed
                    ? "Update list"
                    : "Save list"}
              </Button>
            </div>
          </div>
        </div>
        {telegramMessage && (
          <p role="status" className="mt-2 text-xs text-primary">
            {telegramMessage}
          </p>
        )}
        {telegramError && (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {telegramError}
          </p>
        )}
      </div>

      <div className="rounded-xl border border-border/60 bg-muted/25 p-4">
        <div className="mb-3 flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-background">
            <KeyRoundIcon className="size-4" />
          </span>
          <div>
            <p className="text-sm font-medium">Composio</p>
            <p className="text-xs text-muted-foreground">
              Used to discover integrations, authorize accounts, and run connected-app tools.
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <Input
            aria-label="Composio API key"
            type="password"
            autoComplete="off"
            value={composioKey}
            onChange={(event) => setComposioKey(event.target.value)}
            placeholder={hasComposioKey ? "Saved — enter a replacement" : "Enter Composio API key"}
          />
          <Button type="button" disabled={!composioKey.trim() || busy} onClick={() => void saveComposio()}>
            {busy ? "Saving…" : hasComposioKey ? "Replace" : "Save"}
          </Button>
        </div>
        {message && (
          <p role="status" className="mt-2 text-xs text-primary">
            {message}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {error}
          </p>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        Keys are encrypted with the operating system credential store before being written to disk.
      </p>
    </div>
  );
}
