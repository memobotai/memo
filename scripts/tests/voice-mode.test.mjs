import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const main = readFileSync("apps/desktop/src/electron/main.ts", "utf8");
const voice = readFileSync("apps/desktop/src/components/voice.tsx", "utf8");
const gateway = readFileSync("utils/gateway/api.py", "utf8");
const realtime = readFileSync("utils/gateway/realtime.py", "utf8");
const gemini = readFileSync("apps/desktop/src/lib/gemini-live.ts", "utf8");
  const keysPanel = readFileSync(
    "apps/desktop/src/components/api-keys-panel.tsx",
    "utf8",
  );
  const voiceTools = readFileSync("apps/desktop/src/lib/voice-tools.ts", "utf8");
  const chatApi = readFileSync("apps/desktop/src/electron/chat-api.ts", "utf8");
  const gatewayApi = readFileSync("utils/gateway/api.py", "utf8");
const preload = readFileSync("apps/desktop/src/electron/preload.ts", "utf8");
const tts = readFileSync("utils/tools/tts.py", "utf8");
const permissionRequests = readFileSync(
  "apps/desktop/src/lib/permission-requests.ts",
  "utf8",
);
const permissionDialog = readFileSync(
  "apps/desktop/src/components/permission-dialog.tsx",
  "utf8",
);
const voiceApproval = readFileSync(
  "apps/desktop/src/lib/voice-approval.ts",
  "utf8",
);
const phoneVoiceMode = readFileSync(
  "apps/phone/src/components/voice-mode.tsx",
  "utf8",
);
const phoneVoiceLive = readFileSync(
  "apps/phone/src/voice-live.ts",
  "utf8",
);
const { parseApprovalPhrase, isInjectedVoiceNotice } = await import(
  "../../apps/desktop/src/lib/voice-approval.ts"
);

test("Electron allows microphone access for the app window", () => {
  assert.match(main, /setPermissionCheckHandler/);
  assert.match(main, /setPermissionRequestHandler/);
  assert.match(main, /askForMediaAccess\("microphone"\)/);
  assert.match(main, /isAppContentUrl/);
});

test("gateway speech falls back to local PocketTTS with WAV audio", () => {
  assert.match(gateway, /LocalPocketTTS/);
  assert.match(gateway, /_synthesize_speech/);
  assert.match(gateway, /audio\/wav/);
  assert.match(tts, /DEFAULT_DEVICE = "auto"/);
  assert.match(tts, /PocketTTS CUDA initialization failed; using CPU/);
});

test("voice mode sends transcripts after self-stopped dictation and retries", () => {
  assert.match(voice, /hadDictationRef/);
  assert.match(voice, /speechMeter\.getSnapshot\(\)\.phase !== "error"/);
  assert.match(voice, /Try again/);
  assert.match(voice, /composer\.send\(\)/);
});

test("voice mode uses Gemini Live by default with PCM audio and captions", () => {
  assert.match(voice, /useState\(true\)/);
  assert.match(voice, /getGeminiKeyStatus/);
  assert.match(voice, /geminiLines/);
  assert.match(voice, /Use STT\/TTS/);
  assert.match(gemini, /realtimeInput/);
  assert.match(gemini, /audio\/pcm;rate=/);
  assert.match(gemini, /inputAudioTranscription/);
  assert.match(gemini, /outputAudioTranscription/);
  assert.match(gemini, /responseModalities/);
  assert.match(gemini, /getChannelData/);
});

test("voice mode lets the user select a microphone for both paths", () => {
  const audioInput = readFileSync("apps/desktop/src/lib/audio-input.ts", "utf8");
  const dictation = readFileSync(
    "apps/desktop/src/lib/native-speech-dictation.ts",
    "utf8",
  );
  assert.match(audioInput, /enumerateDevices/);
  assert.match(audioInput, /deviceId = \{ exact: selected \}/);
  assert.match(audioInput, /memo:voice-microphone-id/);
  assert.match(gemini, /setAudioDevice/);
  assert.match(gemini, /audio: microphoneConstraints\(this\.audioDeviceId\)/);
  assert.match(dictation, /microphoneConstraints\(getSavedMicrophoneId\(\)\)/);
  assert.match(voice, /aria-label="Microphone"/);
  assert.match(voice, /System default/);
  assert.match(voice, /selectMicrophone/);
});

test("Gemini Live can read chat history and call Memo tools", () => {
  assert.match(voiceTools, /formatChatHistory/);
  assert.match(voiceTools, /get_chat_history/);
  assert.match(voiceTools, /route_to_agent/);
  assert.match(voiceTools, /browse_web/);
  assert.match(voiceTools, /composio_search_tools/);
  assert.match(voiceTools, /composio_execute/);
  assert.match(voiceTools, /parametersJsonSchema/);
  assert.match(voiceTools, /buildVoiceToolDeclarations/);
  assert.match(gemini, /handleToolCall/);
  assert.match(gemini, /toolResponse/);
  assert.match(gemini, /toolStatus/);
  assert.match(gemini, /chatHistory/);
  assert.match(voice, /useAgents/);
  assert.match(voice, /routeToAgent/);
  assert.match(voice, /callMemoTool/);
  assert.match(voice, /get_chat_history/);
  assert.match(preload, /callMemoTool/);
  assert.match(chatApi, /memo-tools:call/);
  assert.match(gatewayApi, /\/v1\/voice\/tools\/call/);
});

test("voice mode shows approvals and accepts spoken approve or deny", () => {
  assert.match(permissionRequests, /onPermissionRequest/);
  assert.match(permissionRequests, /respondPermission/);
  assert.match(permissionRequests, /usePermissionRequests/);
  assert.match(permissionDialog, /respondToPermission/);
  assert.match(voiceApproval, /parseApprovalPhrase/);
  assert.match(voice, /usePermissionRequests/);
  assert.match(voice, /respondToVoicePermission/);
  assert.match(voice, /parseApprovalPhrase/);
  assert.match(voice, /resolve_approval/);
  assert.match(voice, /approvalPromptNotice/);
  assert.match(voice, /agentResultNotice/);
  assert.match(voice, /Computer control approval/);
  assert.match(voice, /Approval needed/);
  assert.match(voice, /Approve/);
  assert.match(voice, /Deny/);
  assert.match(voiceTools, /resolve_approval/);
  assert.match(gemini, /sendText/);
});

test("voice approval phrases parse approve and deny", () => {
  assert.equal(parseApprovalPhrase("approve"), true);
  assert.equal(parseApprovalPhrase("Yes, approve it."), true);
  assert.equal(parseApprovalPhrase("I approve"), true);
  assert.equal(parseApprovalPhrase("Go ahead"), true);
  assert.equal(parseApprovalPhrase("deny"), false);
  assert.equal(parseApprovalPhrase("No, do not."), false);
  assert.equal(parseApprovalPhrase("I do not approve"), false);
  assert.equal(parseApprovalPhrase("What is this? Approve."), true);
  assert.equal(
    parseApprovalPhrase(
      "Memo wants to control your computer for this task. Say approve or deny.",
    ),
    null,
  );
  assert.equal(
    isInjectedVoiceNotice(
      "System notice: The Memo agent is waiting for the user's approval.",
    ),
    true,
  );
  assert.equal(isInjectedVoiceNotice("Approve or deny."), true);
  assert.equal(isInjectedVoiceNotice("Approve."), false);
});

test("voice mode can interrupt Gemini Live replies on phone and desktop", () => {
  assert.match(voice, /interruptGemini/);
  assert.match(voice, /Interrupt response/);
  assert.match(gemini, /interrupt\(\)/);
  assert.match(gemini, /suppressModelTurn/);
  assert.match(phoneVoiceMode, /interruptSpeech/);
  assert.match(phoneVoiceMode, /Interrupt response/);
  assert.match(phoneVoiceMode, /ALLOW_MIC_DURING_PLAYBACK/);
  assert.match(phoneVoiceMode, /useAudioPlaylist/);
  assert.match(phoneVoiceMode, /GEMINI_STREAM_CHUNK_BYTES/);
  assert.match(phoneVoiceLive, /realtimeInputConfig/);
  assert.match(phoneVoiceLive, /silenceDurationMs: 500/);
  assert.match(gemini, /realtimeInputConfig/);
  assert.match(gemini, /silenceDurationMs: 500/);
  assert.match(phoneVoiceLive, /interrupt\(\)/);
  assert.match(phoneVoiceLive, /suppressModelTurn/);
  assert.match(voice, /isInjectedVoiceNotice/);
  assert.match(phoneVoiceMode, /isInjectedVoiceNotice/);
});

test("gateway proxies Gemini Live with the current protocol", () => {
  assert.match(realtime, /from fastapi import WebSocket/);
  assert.match(realtime, /client_ws\.receive\(\)/);
  assert.match(realtime, /normalize_client_message/);
  assert.match(realtime, /gemini-live-1/);
  assert.doesNotMatch(realtime, /mediaChunks/);
  assert.match(keysPanel, /Gemini API key/);
  assert.match(preload, /getGeminiKeyStatus/);
  assert.match(preload, /setGeminiKey/);
});
