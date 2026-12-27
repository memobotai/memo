import * as Haptics from "expo-haptics";

let enabled = true;

export function setHapticsEnabled(value: boolean) {
  enabled = value;
}

export function hapticSelection() {
  if (!enabled) return;
  void Haptics.selectionAsync().catch(() => undefined);
}

export function hapticImpact() {
  if (!enabled) return;
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
    () => undefined,
  );
}

export function hapticSuccess() {
  if (!enabled) return;
  void Haptics.notificationAsync(
    Haptics.NotificationFeedbackType.Success,
  ).catch(() => undefined);
}

export function hapticError() {
  if (!enabled) return;
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
    () => undefined,
  );
}
