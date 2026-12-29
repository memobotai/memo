import { useSyncExternalStore } from "react";

let requests: PermissionRequest[] = [];
const listeners = new Set<() => void>();
let listening = false;

const isPermissionRequest = (value: unknown): value is PermissionRequest =>
  Boolean(
    value &&
      typeof value === "object" &&
      "id" in value &&
      typeof value.id === "string" &&
      "kind" in value &&
      value.kind === "computer_control" &&
      "command" in value &&
      typeof value.command === "string" &&
      "cwd" in value &&
      typeof value.cwd === "string",
  );

function notify() {
  listeners.forEach((listener) => listener());
}

function ensureListening() {
  if (listening) return;
  if (!window.desktopApi?.onPermissionRequest) return;
  listening = true;
  window.desktopApi.onPermissionRequest((incoming) => {
    if (!isPermissionRequest(incoming)) return;
    if (requests.some(({ id }) => id === incoming.id)) return;
    requests = [...requests, incoming];
    notify();
  });
  window.desktopApi.onPermissionResolved?.((id) => {
    if (typeof id !== "string") return;
    if (!requests.some((request) => request.id === id)) return;
    requests = requests.filter((request) => request.id !== id);
    notify();
  });
}

function subscribe(listener: () => void) {
  ensureListening();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => requests;

export function usePermissionRequests(): readonly PermissionRequest[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function respondToPermission(id: string, allowed: boolean): void {
  ensureListening();
  window.desktopApi.respondPermission({ id, allowed });
  if (!requests.some((request) => request.id === id)) return;
  requests = requests.filter((request) => request.id !== id);
  notify();
}

if (typeof window !== "undefined") {
  ensureListening();
}
