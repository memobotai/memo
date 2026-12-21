import { useEffect, useState } from "react";
import { CheckIcon, CopyIcon, QrCodeIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

type PairingCode = { code: string; expiresAt: number | null };

export function PairingPanel() {
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  const create = async () => {
    setBusy(true);
    setError("");
    try {
      setPairing(await window.desktopApi.pairing.createCode());
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not create a code.",
      );
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    setBusy(true);
    setError("");
    try {
      await window.desktopApi.pairing.revoke();
      setPairing(null);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not revoke the code.",
      );
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!pairing?.expiresAt) return;
    const tick = () =>
      setSecondsLeft(Math.max(0, Math.ceil(pairing.expiresAt! - Date.now() / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [pairing]);

  useEffect(() => {
    if (pairing?.expiresAt && secondsLeft <= 0) setPairing(null);
  }, [pairing, secondsLeft]);

  const copy = async () => {
    if (!pairing) return;
    try {
      await navigator.clipboard.writeText(pairing.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Could not copy the code.");
    }
  };

  return (
    <div className="grid gap-3 rounded-xl bg-muted/35 p-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium">Pair a phone or web app</p>
          <p className="text-xs text-muted-foreground">
            Generates a one-time code that connects another device to this
            gateway. It expires in 5 minutes.
          </p>
        </div>
        {pairing ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void revoke()}
          >
            <XIcon className="size-3.5" /> Revoke
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => void create()}
          >
            <QrCodeIcon className="size-3.5" />
            {busy ? "Creating…" : "New code"}
          </Button>
        )}
      </div>
      {pairing && (
        <div className="grid gap-2 rounded-lg border border-border/60 bg-background p-3">
          <div className="flex items-center justify-between gap-2">
            <code className="text-2xl font-semibold tracking-[0.3em]">
              {pairing.code}
            </code>
            <div className="flex items-center gap-1">
              <span className="text-xs text-muted-foreground tabular-nums">
                {Math.floor(secondsLeft / 60)}:
                {String(secondsLeft % 60).padStart(2, "0")}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Copy pairing code"
                onClick={() => void copy()}
              >
                {copied ? (
                  <CheckIcon className="size-4 text-primary" />
                ) : (
                  <CopyIcon className="size-4" />
                )}
              </Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Enter this code in the Memo app on your phone or web app to connect
            it to this gateway. The code works once.
          </p>
        </div>
      )}
      {!pairing && !busy && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <RefreshCwIcon className="size-3" /> No active code.
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
