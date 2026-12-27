export type AudioInputDevice = {
  id: string;
  label: string;
};

const MICROPHONE_STORAGE_KEY = "memo:voice-microphone-id";

export function getSavedMicrophoneId(): string {
  try {
    return window.localStorage.getItem(MICROPHONE_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveMicrophoneId(deviceId: string): void {
  try {
    if (deviceId) {
      window.localStorage.setItem(MICROPHONE_STORAGE_KEY, deviceId);
    } else {
      window.localStorage.removeItem(MICROPHONE_STORAGE_KEY);
    }
  } catch {
    // Storage is best-effort; the selected microphone still works this session.
  }
}

export async function listAudioInputDevices(): Promise<AudioInputDevice[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  let index = 0;
  return devices
    .filter((device) => device.kind === "audioinput" && device.deviceId)
    .map((device) => {
      index += 1;
      return {
        id: device.deviceId,
        label: device.label.trim() || `Microphone ${index}`,
      };
    });
}

export function microphoneConstraints(deviceId?: string): MediaTrackConstraints {
  const constraints: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
  };
  const selected = deviceId?.trim();
  if (selected) constraints.deviceId = { exact: selected };
  return constraints;
}

export function describeMicrophoneError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      return "Microphone access was denied. Allow the microphone and try again.";
    }
    if (
      error.name === "NotFoundError" ||
      error.name === "OverconstrainedError"
    ) {
      return "The selected microphone is not available. Choose another microphone and try again.";
    }
    if (error.name === "NotReadableError") {
      return "The selected microphone is busy or cannot be read. Choose another microphone and try again.";
    }
  }
  return error instanceof Error && error.message
    ? error.message
    : "Could not open the microphone.";
}
