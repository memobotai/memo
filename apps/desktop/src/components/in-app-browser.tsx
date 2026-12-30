import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  GlobeIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";

type BrowserPanelState = {
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  connected: boolean;
  connecting: boolean;
  error: string;
};

type FrameMetadata = {
  deviceWidth: number;
  deviceHeight: number;
  pageScaleFactor?: number;
  offsetTop?: number;
  scrollOffsetX?: number;
  scrollOffsetY?: number;
  timestamp?: number;
};

type BrowserFrame = {
  image: string;
  metadata: FrameMetadata;
};

const INITIAL_STATE: BrowserPanelState = {
  url: "",
  title: "",
  canGoBack: false,
  canGoForward: false,
  connected: false,
  connecting: false,
  error: "",
};

function displayUrl(url: string) {
  return url.startsWith("data:") || url === "about:blank" ? "" : url;
}

function modifierBits(event: {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}) {
  return (
    (event.altKey ? 1 : 0) |
    (event.ctrlKey ? 2 : 0) |
    (event.metaKey ? 4 : 0) |
    (event.shiftKey ? 8 : 0)
  );
}

function sendInput(message: Record<string, unknown>) {
  window.desktopApi?.browserPanel?.input(message);
}

export function AgentBrowserPanel() {
  const [state, setState] = useState<BrowserPanelState>(INITIAL_STATE);
  const [frame, setFrame] = useState<BrowserFrame | null>(null);
  const [draft, setDraft] = useState("");
  const [navError, setNavError] = useState("");
  const [opening, setOpening] = useState(true);
  const viewportRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const frameRef = useRef<BrowserFrame | null>(null);
  const mouseDownRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const pendingMoveRef = useRef<Record<string, unknown> | null>(null);
  const moveFrameRef = useRef<number | null>(null);

  const mapPoint = useCallback((clientX: number, clientY: number) => {
    const element = viewportRef.current;
    const metadata = frameRef.current?.metadata;
    if (
      !element ||
      !metadata ||
      !metadata.deviceWidth ||
      !metadata.deviceHeight
    ) {
      return null;
    }
    const rect = element.getBoundingClientRect();
    const scale = Math.min(
      rect.width / metadata.deviceWidth,
      rect.height / metadata.deviceHeight,
    );
    if (scale <= 0) return null;
    const drawWidth = metadata.deviceWidth * scale;
    const drawHeight = metadata.deviceHeight * scale;
    const left = rect.left + (rect.width - drawWidth) / 2;
    const top = rect.top + (rect.height - drawHeight) / 2;
    const x = (clientX - left) / scale;
    const y = (clientY - top) / scale;
    if (x < 0 || y < 0 || x > metadata.deviceWidth || y > metadata.deviceHeight) {
      return null;
    }
    return { x: Math.round(x), y: Math.round(y) };
  }, []);

  useEffect(() => {
    if (!window.desktopApi?.browserPanel) {
      setOpening(false);
      return;
    }
    let cancelled = false;
    const offState = window.desktopApi.browserPanel.onState((next) => {
      setState(next);
      setNavError("");
    });
    const offFrame = window.desktopApi.browserPanel.onFrame((next) => {
      frameRef.current = next;
      setFrame(next);
      setOpening(false);
    });
    void window.desktopApi.browserPanel
      .start()
      .then((next) => {
        if (cancelled) return;
        setState(next);
        if (next.error) setOpening(false);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setNavError(
          reason instanceof Error
            ? reason.message
            : "Could not start the browser.",
        );
        setOpening(false);
      });
    return () => {
      cancelled = true;
      offState();
      offFrame();
      window.desktopApi.browserPanel.stop();
    };
  }, []);

  useEffect(() => {
    const frameId = requestAnimationFrame(() =>
      inputRef.current?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frameId);
  }, []);

  useEffect(() => {
    if (document.activeElement !== inputRef.current) {
      setDraft(displayUrl(state.url));
    }
  }, [state.url]);

  useEffect(() => {
    const release = (event: MouseEvent) => {
      if (!mouseDownRef.current) return;
      mouseDownRef.current = false;
      const point =
        mapPoint(event.clientX, event.clientY) ?? lastPointRef.current;
      if (!point) return;
      sendInput({
        type: "input_mouse",
        eventType: "mouseReleased",
        x: point.x,
        y: point.y,
        button: "left",
        clickCount: 1,
        modifiers: modifierBits(event),
      });
    };
    window.addEventListener("mouseup", release);
    return () => window.removeEventListener("mouseup", release);
  }, [mapPoint]);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      const point = mapPoint(event.clientX, event.clientY);
      if (!point) return;
      event.preventDefault();
      sendInput({
        type: "input_mouse",
        eventType: "mouseWheel",
        x: point.x,
        y: point.y,
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        modifiers: modifierBits(event),
      });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [mapPoint]);

  useEffect(() => {
    return () => {
      if (moveFrameRef.current !== null) {
        cancelAnimationFrame(moveFrameRef.current);
        moveFrameRef.current = null;
      }
      pendingMoveRef.current = null;
    };
  }, []);

  const run = async (
    command: "back" | "forward" | "reload" | "home" | "navigate",
    value?: string,
  ) => {
    setNavError("");
    try {
      const next = await window.desktopApi.browserPanel.command(
        command,
        value,
      );
      if (next) setState(next);
    } catch (reason) {
      setNavError(
        reason instanceof Error ? reason.message : "The browser action failed.",
      );
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = draft.trim();
    if (!value) return;
    inputRef.current?.blur();
    void run("navigate", value);
  };

  const onMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const point = mapPoint(event.clientX, event.clientY);
    if (!point) return;
    event.preventDefault();
    viewportRef.current?.focus({ preventScroll: true });
    mouseDownRef.current = true;
    lastPointRef.current = point;
    sendInput({
      type: "input_mouse",
      eventType: "mousePressed",
      x: point.x,
      y: point.y,
      button: "left",
      clickCount: 1,
      modifiers: modifierBits(event),
    });
  };

  const onMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!frameRef.current) return;
    const point = mapPoint(event.clientX, event.clientY);
    if (!point) return;
    lastPointRef.current = point;
    pendingMoveRef.current = {
      type: "input_mouse",
      eventType: "mouseMoved",
      x: point.x,
      y: point.y,
      button: mouseDownRef.current ? "left" : "none",
      modifiers: modifierBits(event),
    };
    if (moveFrameRef.current !== null) return;
    moveFrameRef.current = requestAnimationFrame(() => {
      moveFrameRef.current = null;
      const pending = pendingMoveRef.current;
      pendingMoveRef.current = null;
      if (pending) sendInput(pending);
    });
  };

  const onKey = (
    event: ReactKeyboardEvent<HTMLDivElement>,
    eventType: "keyDown" | "keyUp",
  ) => {
    const key = event.key;
    if (!key || key === "Unidentified" || key === "Dead" || key === "Process") {
      return;
    }
    const message: Record<string, unknown> = {
      type: "input_keyboard",
      eventType,
      key,
      code: event.code,
      modifiers: modifierBits(event),
      windowsVirtualKeyCode: event.keyCode,
      nativeVirtualKeyCode: event.keyCode,
    };
    if (eventType === "keyDown") {
      if (key.length === 1 && !event.ctrlKey && !event.metaKey) {
        message.text = key;
      } else if (key === "Enter") {
        message.text = "\r";
      }
    }
    event.preventDefault();
    event.stopPropagation();
    sendInput(message);
  };

  const error = state.error || navError;
  const busy = opening || state.connecting;

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-card">
      <form
        onSubmit={submit}
        className="flex h-11 shrink-0 items-center gap-1 border-b border-border/60 px-2"
      >
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Back"
          title="Back"
          disabled={!state.canGoBack}
          onClick={() => void run("back")}
        >
          <ArrowLeftIcon />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Forward"
          title="Forward"
          disabled={!state.canGoForward}
          onClick={() => void run("forward")}
        >
          <ArrowRightIcon />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Reload"
          title="Reload"
          onClick={() => void run("reload")}
        >
          <RefreshCwIcon />
        </Button>
        <div className="relative min-w-0 flex-1">
          <input
            ref={inputRef}
            type="text"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            aria-label="Web address"
            placeholder="Search or enter a web address"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            onBlur={() => setDraft(displayUrl(state.url))}
            className="h-8 w-full min-w-0 rounded-full border border-border bg-background px-3 text-xs text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-brand"
          />
          {busy && (
            <LoaderCircleIcon
              className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground"
              aria-hidden="true"
            />
          )}
        </div>
      </form>
      {error && (
        <p
          role="alert"
          className="shrink-0 border-b border-destructive/20 bg-destructive/5 px-3 py-1.5 text-[11px] text-destructive"
        >
          {error}
        </p>
      )}
      <div
        ref={viewportRef}
        tabIndex={0}
        role="application"
        aria-label="Agent browser page"
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onKeyDown={(event) => onKey(event, "keyDown")}
        onKeyUp={(event) => onKey(event, "keyUp")}
        onDragStart={(event) => event.preventDefault()}
        className="relative min-h-0 flex-1 overflow-hidden bg-neutral-900 outline-none"
      >
        {frame ? (
          <img
            src={frame.image}
            alt=""
            draggable={false}
            className="pointer-events-none absolute inset-0 size-full select-none object-contain"
          />
        ) : (
          <div className="absolute inset-0 grid place-items-center">
            {error ? (
              <div className="grid max-w-sm justify-items-center gap-2 px-6 text-center text-xs text-muted-foreground">
                <GlobeIcon className="size-6" aria-hidden="true" />
                <p className="text-sm font-medium text-foreground">
                  Browser
                </p>
                <p>{error}</p>
              </div>
            ) : (
              <div className="grid justify-items-center gap-2 px-6 text-center text-xs text-muted-foreground">
                <LoaderCircleIcon
                  className="size-6 animate-spin"
                  aria-hidden="true"
                />
                <p className="text-sm font-medium text-foreground">
                  Starting browser…
                </p>
              </div>
            )}
          </div>
        )}
        {frame && busy && (
          <div className="pointer-events-none absolute top-2 right-2 rounded-full bg-black/60 p-1.5 text-white">
            <LoaderCircleIcon className="size-3.5 animate-spin" />
          </div>
        )}
      </div>
    </div>
  );
}
