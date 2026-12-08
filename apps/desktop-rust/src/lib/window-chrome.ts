import { useEffect, useState } from "react";

const STORAGE_KEY = "memo.native-titlebar";
const CHANGE_EVENT = "memo:window-chrome-change";

export function nativeTitlebarEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export async function setNativeTitlebar(enabled: boolean): Promise<void> {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Preference persistence is best-effort; decorations still apply.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
  await window.desktopApi?.windowControls?.setDecorations(enabled);
}

export function applyWindowChrome(): void {
  const native = nativeTitlebarEnabled();
  if (native) {
    void window.desktopApi?.windowControls?.setDecorations(true).catch(() => {});
  }
  syncChromeOffset(
    !(window.desktopApi?.platform === "darwin" || native),
  );
}

export function syncChromeOffset(windowStripVisible: boolean): void {
  const root = document.documentElement.style;
  root.setProperty("--memo-chrome-offset", windowStripVisible ? "5.25rem" : "3rem");
  root.setProperty("--memo-strip-height", windowStripVisible ? "2.25rem" : "0rem");
}

export function useNativeTitlebar(): boolean {
  const [enabled, setEnabled] = useState(nativeTitlebarEnabled);
  useEffect(() => {
    const sync = () => setEnabled(nativeTitlebarEnabled());
    window.addEventListener(CHANGE_EVENT, sync);
    void window.desktopApi?.windowControls
      ?.isDecorated()
      .then(setEnabled)
      .catch(() => {});
    return () => window.removeEventListener(CHANGE_EVENT, sync);
  }, []);
  return enabled;
}
