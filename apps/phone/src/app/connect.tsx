import {
  Host,
  Row,
  Text as NativeText,
  TextInput as NativeTextInput,
  type TextInputRef,
} from "@expo/ui";
import { ChevronDown, ChevronUp } from "lucide-react-native";
import { useRef, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppIcon } from "@/src/components/app-icon";
import { NativeButton } from "@/src/components/native-button";
import { PairingScanner } from "@/src/components/pairing-scanner";
import {
  hapticError,
  hapticImpact,
  hapticSuccess,
} from "@/src/haptics";
import {
  normalizeGatewayUrl,
  usePhone,
} from "@/src/providers/phone-provider";
import {
  pairingInputProblemText,
  readPairingInput,
} from "@/src/pairing-code";
import { usePhoneTheme } from "@/src/theme-provider";

export default function ConnectScreen() {
  const insets = useSafeAreaInsets();
  const { palette, nativeScheme } = usePhoneTheme();
  const {
    gatewayUrl,
    gatewayStatus,
    computers,
    activeComputer,
    computerStatuses,
    selectComputer,
    refresh,
    paired,
    pairWithCode,
    unpair,
  } = usePhone();
  const [code, setCode] = useState("");
  const codeInputRef = useRef<TextInputRef>(null);
  const [gatewayDraftState, setGatewayDraftState] = useState<{
    savedUrl: string;
    value: string;
  } | null>(null);
  const gatewayDraft =
    gatewayDraftState?.savedUrl === gatewayUrl
      ? gatewayDraftState.value
      : gatewayUrl;
  const setGatewayDraft = (value: string) =>
    setGatewayDraftState({ savedUrl: gatewayUrl, value });
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [unpairing, setUnpairing] = useState(false);

  const submitCode = async (value = code) => {
    if (pairing) return;
    const parsed = readPairingInput(value);
    if (parsed.kind === "empty") {
      hapticError();
      setPairError("Enter a pairing code, or scan the QR code.");
      return;
    }
    if (parsed.kind === "wrong") {
      hapticError();
      setPairError(pairingInputProblemText(parsed.problem));
      return;
    }
    setPairing(true);
    setPairError("");
    try {
      const targetGatewayUrl = parsed.address
        ? normalizeGatewayUrl(parsed.address)
        : normalizeGatewayUrl(gatewayDraft);
      if (parsed.address) setGatewayDraft(targetGatewayUrl);
      await pairWithCode(parsed.code, targetGatewayUrl);
      hapticSuccess();
      setCode("");
      codeInputRef.current?.clear();
    } catch (reason) {
      hapticError();
      setPairError(reason instanceof Error ? reason.message : "Could not pair.");
    } finally {
      setPairing(false);
    }
  };

  const submitScannedPairing = (value: string) => {
    setScannerOpen(false);
    void submitCode(value);
  };

  const removePairing = async () => {
    if (unpairing || pairing) return;
    setUnpairing(true);
    setPairError("");
    try {
      await unpair();
      hapticSuccess();
    } catch (reason) {
      hapticError();
      setPairError(
        reason instanceof Error ? reason.message : "Could not unpair.",
      );
    } finally {
      setUnpairing(false);
    }
  };

  const confirmUnpair = () => {
    if (unpairing || pairing) return;
    Alert.alert(
      "Remove this computer?",
      "You will need to scan a new QR code to connect it again.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Unpair",
          style: "destructive",
          onPress: () => void removePairing(),
        },
      ],
    );
  };

  const nativeHostProps = {
    colorScheme: nativeScheme,
    seedColor: palette.brand,
  } as const;

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: palette.background }]}
      behavior="padding"
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: insets.top + 44,
            paddingBottom: insets.bottom + 32,
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.column}>
          <View style={styles.hero}>
            <View
              style={[styles.heroIcon, { backgroundColor: palette.brandSoft }]}
            >
              <Host matchContents {...nativeHostProps}>
                <AppIcon name="server" size={30} color={palette.brand} />
              </Host>
            </View>
            <Text style={[styles.title, { color: palette.foreground }]}>
              Connect to Memo
            </Text>
            <Text
              style={[styles.subtitle, { color: palette.mutedForeground }]}
            >
              Scan the QR code on your computer to set up this device.
            </Text>
          </View>

          <NativeButton
            variant="filled"
            fullWidth
            height={50}
            borderRadius={25}
            paddingHorizontal={16}
            onPress={() => {
              hapticImpact();
              setScannerOpen(true);
            }}
            disabled={pairing}
            colorScheme={nativeScheme}
            seedColor={palette.brand}
            palette={palette}
          >
            <Row spacing={8} alignment="center">
              <AppIcon
                name="smartphone"
                size={19}
                color={palette.brandForeground}
              />
              <NativeText
                textStyle={{
                  color: palette.brandForeground,
                  fontSize: 17,
                  fontWeight: "600",
                }}
              >
                Scan QR Code
              </NativeText>
            </Row>
          </NativeButton>
          <Text style={[styles.hint, { color: palette.mutedForeground }]}>
            On your computer, open Memo → Settings → Devices → New QR code.
          </Text>

          {pairError ? (
            <Text style={[styles.error, { color: palette.destructive }]}>
              {pairError}
            </Text>
          ) : null}

          {paired && gatewayStatus !== "online" ? (
            <View
              style={[
                styles.statusCard,
                {
                  backgroundColor: palette.card,
                  borderColor: palette.border,
                },
              ]}
            >
              <Text
                style={[styles.statusTitle, { color: palette.foreground }]}
              >
                {gatewayStatus === "checking"
                  ? "Connecting…"
                  : "Can’t reach Memo gateway"}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.statusDetail, { color: palette.mutedForeground }]}
              >
                {gatewayUrl}
              </Text>
              {gatewayStatus === "offline" ? (
                <Text
                  style={[
                    styles.statusDetail,
                    { color: palette.mutedForeground },
                  ]}
                >
                  Check that Memo is open on your computer and both devices are
                  on the same Wi-Fi.
                </Text>
              ) : null}
              {computers.length > 1 ? (
                <View style={styles.computerList}>
                  <Text
                    style={[
                      styles.computerListTitle,
                      { color: palette.mutedForeground },
                    ]}
                  >
                    Saved computers
                  </Text>
                  {computers.map((computer) => {
                    const status =
                      computerStatuses[computer.id] ?? "checking";
                    const selected = computer.id === activeComputer?.id;
                    return (
                      <Pressable
                        key={computer.id}
                        accessibilityRole="button"
                        accessibilityLabel={`Use ${computer.name}`}
                        onPress={() => {
                          if (!selected) void selectComputer(computer.id);
                        }}
                        style={[
                          styles.computerRow,
                          {
                            backgroundColor: selected
                              ? palette.brandSoft
                              : palette.background,
                            borderColor: palette.border,
                          },
                        ]}
                      >
                        <View style={styles.computerText}>
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.computerName,
                              { color: palette.foreground },
                            ]}
                          >
                            {computer.name}
                          </Text>
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.computerUrl,
                              { color: palette.mutedForeground },
                            ]}
                          >
                            {computer.gatewayUrl}
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.computerStatus,
                            {
                              color:
                                status === "online"
                                  ? palette.success
                                  : palette.mutedForeground,
                            },
                          ]}
                        >
                          {status === "online"
                            ? "Connected"
                            : status === "checking"
                              ? "Connecting…"
                              : "Offline"}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
              <View style={styles.statusActions}>
                <View style={styles.statusAction}>
                  <NativeButton
                    variant="outlined"
                    fullWidth
                    height={42}
                    paddingHorizontal={12}
                    onPress={() => void refresh()}
                    disabled={gatewayStatus === "checking" || unpairing}
                    colorScheme={nativeScheme}
                    seedColor={palette.brand}
                    palette={palette}
                    borderColor={palette.border}
                  >
                    <NativeText
                      textStyle={{ color: palette.foreground, fontSize: 15 }}
                    >
                      Refresh
                    </NativeText>
                  </NativeButton>
                </View>
                <View style={styles.statusAction}>
                  <NativeButton
                    variant="outlined"
                    fullWidth
                    height={42}
                    paddingHorizontal={12}
                    onPress={confirmUnpair}
                    disabled={unpairing || pairing}
                    colorScheme={nativeScheme}
                    seedColor={palette.brand}
                    palette={palette}
                    borderColor={palette.border}
                  >
                    <NativeText
                      textStyle={{ color: palette.foreground, fontSize: 15 }}
                    >
                      {unpairing ? "Removing…" : "Remove"}
                    </NativeText>
                  </NativeButton>
                </View>
              </View>
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: manualOpen }}
            hitSlop={8}
            onPress={() => setManualOpen((open) => !open)}
            style={styles.manualToggle}
          >
            <Text
              style={[styles.manualToggleText, { color: palette.brand }]}
            >
              {manualOpen ? "Hide manual setup" : "Enter code instead"}
            </Text>
            {manualOpen ? (
              <ChevronUp size={16} color={palette.brand} strokeWidth={2.2} />
            ) : (
              <ChevronDown size={16} color={palette.brand} strokeWidth={2.2} />
            )}
          </Pressable>

          {manualOpen ? (
            <View
              style={[
                styles.manualCard,
                {
                  backgroundColor: palette.card,
                  borderColor: palette.border,
                },
              ]}
            >
              <Text
                style={[styles.fieldLabel, { color: palette.mutedForeground }]}
              >
                Gateway address
              </Text>
              <Host
                matchContents={{ vertical: true }}
                style={styles.fullWidth}
                {...nativeHostProps}
              >
                <NativeTextInput
                  key={gatewayUrl}
                  defaultValue={gatewayDraft}
                  onChangeText={setGatewayDraft}
                  placeholder="http://192.168.1.20:4010"
                  placeholderTextColor={palette.mutedForeground}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  editable={!pairing}
                  onSubmitEditing={(value) => {
                    setGatewayDraft(value);
                  }}
                  returnKeyType="done"
                  accessibilityLabel="Gateway address"
                  style={{
                    width: "100%",
                    height: 44,
                    borderWidth: 1,
                    borderColor: palette.border,
                    backgroundColor: palette.background,
                    borderRadius: 10,
                    paddingHorizontal: 12,
                  }}
                  textStyle={{
                    color: palette.foreground,
                    fontSize: 16,
                  }}
                />
              </Host>

              <Text
                style={[styles.fieldLabel, { color: palette.mutedForeground }]}
              >
                Pairing code or link
              </Text>
              <Host
                matchContents={{ vertical: true }}
                style={styles.fullWidth}
                {...nativeHostProps}
              >
                <NativeTextInput
                  ref={codeInputRef}
                  onChangeText={setCode}
                  placeholder="ABCD-EFGH"
                  placeholderTextColor={palette.mutedForeground}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  editable={!pairing}
                  onSubmitEditing={(value) => {
                    setCode(value);
                    void submitCode(value);
                  }}
                  returnKeyType="done"
                  accessibilityLabel="Pairing code"
                  textAlign="center"
                  style={{
                    width: "100%",
                    height: 44,
                    borderWidth: 1,
                    borderColor: palette.border,
                    backgroundColor: palette.background,
                    borderRadius: 10,
                    paddingHorizontal: 12,
                  }}
                  textStyle={{
                    color: palette.foreground,
                    fontSize: 17,
                    fontWeight: "600",
                    letterSpacing: 2,
                    textAlign: "center",
                  }}
                />
              </Host>

              <NativeButton
                variant="filled"
                fullWidth
                height={46}
                paddingHorizontal={12}
                onPress={() => void submitCode()}
                disabled={pairing || !code.trim()}
                colorScheme={nativeScheme}
                seedColor={palette.brand}
                palette={palette}
              >
                <NativeText
                  textStyle={{
                    color: palette.brandForeground,
                    fontSize: 16,
                    fontWeight: "600",
                  }}
                >
                  {pairing ? "Pairing…" : "Pair"}
                </NativeText>
              </NativeButton>
            </View>
          ) : null}
        </View>
      </ScrollView>
      {scannerOpen ? (
        <PairingScanner
          visible
          onClose={() => setScannerOpen(false)}
          onScanned={submitScannedPairing}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flex: 1 },
  content: {
    paddingHorizontal: 20,
    alignItems: "center",
  },
  column: {
    width: "100%",
    maxWidth: 440,
  },
  hero: {
    alignItems: "center",
    marginBottom: 28,
  },
  heroIcon: {
    width: 64,
    height: 64,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  title: {
    fontSize: 32,
    fontWeight: "700",
    letterSpacing: -0.6,
    textAlign: "center",
  },
  subtitle: {
    marginTop: 8,
    fontSize: 16,
    lineHeight: 22,
    textAlign: "center",
  },
  hint: {
    marginTop: 12,
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
  error: {
    marginTop: 14,
    fontSize: 14,
    lineHeight: 19,
    textAlign: "center",
  },
  statusCard: {
    marginTop: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 16,
  },
  statusTitle: {
    fontSize: 17,
    fontWeight: "600",
  },
  computerList: {
    marginTop: 14,
    gap: 8,
  },
  computerListTitle: {
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.6,
  },
  computerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  computerText: {
    flex: 1,
    minWidth: 0,
  },
  computerName: {
    fontSize: 16,
    fontWeight: "600",
  },
  computerUrl: {
    marginTop: 1,
    fontSize: 12,
  },
  computerStatus: {
    fontSize: 13,
    fontWeight: "500",
  },
  statusDetail: {
    marginTop: 4,
    fontSize: 14,
    lineHeight: 19,
  },
  statusActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 14,
  },
  statusAction: {
    flex: 1,
  },
  manualToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    marginTop: 22,
    paddingVertical: 8,
  },
  manualToggleText: {
    fontSize: 16,
    fontWeight: "500",
  },
  manualCard: {
    marginTop: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 16,
    gap: 10,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: "500",
  },
  fullWidth: {
    width: "100%",
  },
});
