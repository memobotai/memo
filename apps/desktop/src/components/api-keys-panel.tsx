import { useEffect, useState } from "react";
import { KeyRoundIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function ApiKeysPanel() {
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
