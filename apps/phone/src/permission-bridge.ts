import { useSyncExternalStore } from "react";

export type PendingPermission = Readonly<{
  id: string;
  kind: "computer_control";
  command: string;
  cwd: string;
  osIsolated: boolean;
}>;

let pending: readonly PendingPermission[] = [];
const resolvers = new Map<string, (allowed: boolean) => void>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return pending;
}

export function requestPermission(
  permission: PendingPermission,
  abortSignal?: AbortSignal,
): Promise<boolean> {
  if (abortSignal?.aborted) return Promise.resolve(false);
  if (!pending.some((item) => item.id === permission.id)) {
    pending = [...pending, permission];
    notify();
  }
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (allowed: boolean) => {
      if (settled) return;
      settled = true;
      resolvers.delete(permission.id);
      pending = pending.filter((item) => item.id !== permission.id);
      notify();
      resolve(allowed);
    };
    resolvers.set(permission.id, finish);
    abortSignal?.addEventListener(
      "abort",
      () => {
        // Keep the resolver in place only while the request is pending.
        if (resolvers.get(permission.id) === finish) {
          resolvers.delete(permission.id);
          pending = pending.filter((item) => item.id !== permission.id);
          notify();
        }
        if (!settled) {
          settled = true;
          resolve(false);
        }
      },
      { once: true },
    );
  });
}

export function respondToPermission(id: string, allowed: boolean) {
  const resolve = resolvers.get(id);
  if (!resolve) return;
  resolve(allowed);
}

export function cancelPendingPermissions() {
  for (const item of pending) {
    const resolve = resolvers.get(item.id);
    if (resolve) resolve(false);
  }
  pending = [];
  resolvers.clear();
  notify();
}

export function usePendingPermission() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)[0] ?? null;
}
