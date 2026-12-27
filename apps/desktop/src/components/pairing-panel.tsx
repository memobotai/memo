import { useCallback, useEffect, useState } from "react";
import {
  CheckIcon,
  CopyIcon,
  QrCodeIcon,
  RefreshCwIcon,
  ShieldOffIcon,
  SmartphoneIcon,
  XIcon,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/components/ui/button";

function platformLabel(platform: string) {
  switch (platform.toLowerCase()) {
    case "ios":
      return "iOS";
    case "android":
      return "Android";
    case "web":
      return "Web";
    default:
      return platform || "Device";
  }
}

function pairedDate(createdAt: number | null) {
  if (!createdAt) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(createdAt * 1000));
  } catch {
    return "";
  }
}

type PairingCode = {
  code: string;
  expiresAt: number | null;
  gatewayUrl: string;
  pairingLink: string;
};

export function PairingPanel() {
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [error, setError] = useState("");
  const [devices, setDevices] = useState<PairedDevice[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(true);
  const [deviceError, setDeviceError] = useState("");
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const loadDevices = useCallback(async (silent = false) => {
    try {
      const result = await window.desktopApi.pairing.listDevices();
      setDevices(result.devices);
      setDeviceError("");
    } catch (reason) {
      if (!silent) {
        setDeviceError(
          reason instanceof Error
            ? reason.message
            : "Could not load paired phones.",
        );
      }
    } finally {
      if (!silent) setDevicesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDevices();
    const timer = setInterval(() => void loadDevices(true), 3000);
    return () => clearInterval(timer);
  }, [loadDevices]);

  const revokeDevice = async (device: PairedDevice) => {
    if (
      !window.confirm(
        `Revoke access from ${device.name}? The phone must scan a new QR code to connect again.`,
      )
    ) {
      return;
    }
    setRevokingId(device.id);
    setDeviceError("");
    try {
      await window.desktopApi.pairing.revokeDevice(device.id);
      setDevices((current) =>
        current.filter((item) => item.id !== device.id),
      );
    } catch (reason) {
      setDeviceError(
        reason instanceof Error
          ? reason.message
          : "Could not revoke device access.",
      );
    } finally {
      setRevokingId(null);
    }
  };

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

  const copyCode = async () => {
    if (!pairing) return;
    try {
      await navigator.clipboard.writeText(pairing.code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1500);
    } catch {
      setError("Could not copy the code.");
    }
  };

  const copyLink = async () => {
    if (!pairing?.pairingLink) return;
    try {
      await navigator.clipboard.writeText(pairing.pairingLink);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1500);
    } catch {
      setError("Could not copy the pairing link.");
    }
  };

  const shownCode = pairing
    ? `${pairing.code.slice(0, 4)}-${pairing.code.slice(4)}`
    : "";
  const gatewayUrl = pairing?.gatewayUrl ?? "";
  const pairingLink = pairing?.pairingLink ?? "";
  const gatewayIsLocal =
    gatewayUrl.includes("127.0.0.1") || gatewayUrl.includes("localhost");

  return (
    <div className="grid gap-3 rounded-xl bg-muted/35 p-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium">Connect a phone</p>
          <p className="text-xs text-muted-foreground">
            Creates one QR code with this computer's Wi-Fi address and a
            one-time pairing code. It expires in 5 minutes.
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
            {busy ? "Creating…" : "New QR code"}
          </Button>
        )}
      </div>
      {pairing && (
        <div className="grid gap-3 rounded-lg border border-border/60 bg-background p-3">
          <div className="flex justify-center rounded-xl bg-white p-3">
            {pairingLink ? (
              <QRCodeSVG
                value={pairingLink}
                size={220}
                level="M"
                marginSize={2}
                bgColor="#ffffff"
                fgColor="#111111"
              />
            ) : (
              <p className="px-4 py-10 text-center text-xs text-muted-foreground">
                Restart Memo to show the QR code.
              </p>
            )}
          </div>
          <div className="text-center">
            <p className="text-sm font-medium">
              Scan this QR code in Memo on your phone
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Open Memo, tap <span className="font-medium">Scan QR code</span>,
              and point the camera at this code. Your phone and computer must be
              on the same Wi-Fi.
            </p>
            {gatewayUrl ? (
              <p className="mt-2 break-all font-mono text-[11px] text-muted-foreground">
                {gatewayUrl}
              </p>
            ) : null}
            {gatewayIsLocal && (
              <p role="alert" className="mt-1 text-xs text-destructive">
                This computer has no local network address. Connect to Wi-Fi and
                create a new QR code.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
            <div className="flex items-center gap-1">
              <code className="font-mono text-sm font-semibold tracking-[0.15em]">
                {shownCode}
              </code>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Copy pairing code"
                onClick={() => void copyCode()}
              >
                {copiedCode ? (
                  <CheckIcon className="size-4 text-primary" />
                ) : (
                  <CopyIcon className="size-4" />
                )}
              </Button>
            </div>
            <div className="flex items-center gap-1">
              <span className="text-xs text-muted-foreground tabular-nums">
                {Math.floor(secondsLeft / 60)}:
                {String(secondsLeft % 60).padStart(2, "0")}
              </span>
              {pairingLink ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void copyLink()}
                >
                  {copiedLink ? (
                    <CheckIcon className="size-3.5 text-primary" />
                  ) : (
                    <CopyIcon className="size-3.5" />
                  )}
                  {copiedLink ? "Copied" : "Copy link"}
                </Button>
              ) : null}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            The code works once. You can also enter the code in the Memo app on
            your phone.
          </p>
        </div>
      )}
      {!pairing && !busy && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <RefreshCwIcon className="size-3" /> No active QR code.
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="grid gap-2 border-t border-border/60 pt-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium">Paired phones</p>
            <p className="text-xs text-muted-foreground">
              Phones that can access this computer.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Refresh paired phones"
            disabled={devicesLoading}
            onClick={() => void loadDevices()}
          >
            <RefreshCwIcon className="size-3.5" />
          </Button>
        </div>
        {devicesLoading ? (
          <p className="text-xs text-muted-foreground">Loading…</p>
        ) : devices.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No paired phones. Phones paired before this update must pair again
            to appear here.
          </p>
        ) : (
          <div className="grid gap-2">
            {devices.map((device) => {
              const date = pairedDate(device.createdAt);
              return (
                <div
                  key={device.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-background px-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <SmartphoneIcon className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {device.name}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {platformLabel(device.platform)}
                        {date ? ` · Paired ${date}` : ""}
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={revokingId === device.id}
                    onClick={() => void revokeDevice(device)}
                  >
                    <ShieldOffIcon className="size-3.5" />
                    {revokingId === device.id ? "Revoking…" : "Revoke"}
                  </Button>
                </div>
              );
            })}
          </div>
        )}
        {deviceError && (
          <p role="alert" className="text-xs text-destructive">
            {deviceError}
          </p>
        )}
      </div>
    </div>
  );
}
