import {
  Host,
  Row,
  Text as NativeText,
  TextInput as NativeTextInput,
  type TextInputRef,
} from "@expo/ui";
import { Stack, router } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { ChevronDown, ChevronUp } from "lucide-react-native";
import { useRef, useState } from "react";
import {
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
import { hapticError, hapticImpact, hapticSuccess } from "@/src/haptics";
import {
  pairingInputProblemText,
  readPairingInput,
} from "@/src/pairing-code";
import {
  normalizeGatewayUrl,
  usePhone,
} from "@/src/providers/phone-provider";
import { nativeHeaderStyle } from "@/src/theme";
import { usePhoneTheme } from "@/src/theme-provider";

export default function AddComputerScreen() {
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const { palette, nativeScheme } = usePhoneTheme();
  const { gatewayUrl, pairWithCode } = usePhone();
  const [code, setCode] = useState("");
  const codeInputRef = useRef<TextInputRef>(null);
  const [gatewayDraft, setGatewayDraft] = useState(gatewayUrl);
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);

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
      const targetGatewayUrl = normalizeGatewayUrl(
        parsed.address ?? gatewayDraft,
      );
      await pairWithCode(parsed.code, targetGatewayUrl);
      hapticSuccess();
      setPairing(false);
      router.back();
    } catch (reason) {
      hapticError();
      setPairing(false);
      setPairError(reason instanceof Error ? reason.message : "Could not pair.");
    }
  };

  const submitScannedPairing = (value: string) => {
    setScannerOpen(false);
    void submitCode(value);
  };

  const nativeHostProps = {
    colorScheme: nativeScheme,
    seedColor: palette.brand,
  } as const;

  return (
    <>
      <Stack.Screen
        options={{
          title: "Add Computer",
          headerStyle: nativeHeaderStyle(palette),
          contentStyle: { backgroundColor: palette.background },
        }}
      />
      <KeyboardAvoidingView
        style={[styles.root, { backgroundColor: palette.background }]}
        behavior="padding"
        keyboardVerticalOffset={headerHeight}
      >
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          style={styles.scroll}
          contentContainerStyle={[
            styles.content,
            { paddingBottom: insets.bottom + 32 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.column}>
            <View style={styles.hero}>
              <View
                style={[
                  styles.heroIcon,
                  { backgroundColor: palette.brandSoft },
                ]}
              >
                <Host matchContents {...nativeHostProps}>
                  <AppIcon name="server" size={28} color={palette.brand} />
                </Host>
              </View>
              <Text style={[styles.title, { color: palette.foreground }]}>
                Connect another computer
              </Text>
              <Text
                style={[styles.subtitle, { color: palette.mutedForeground }]}
              >
                Scan the QR code on your other computer. Memo keeps all your
                connected computers in one place.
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
              On that computer, open Memo → Settings → Devices → New QR code.
            </Text>

            {pairError ? (
              <Text style={[styles.error, { color: palette.destructive }]}>
                {pairError}
              </Text>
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
                <ChevronDown
                  size={16}
                  color={palette.brand}
                  strokeWidth={2.2}
                />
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
                    defaultValue={gatewayDraft}
                    onChangeText={setGatewayDraft}
                    placeholder="http://192.168.1.20:4010"
                    placeholderTextColor={palette.mutedForeground}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    editable={!pairing}
                    onSubmitEditing={(value) => setGatewayDraft(value)}
                    returnKeyType="done"
                    accessibilityLabel="Gateway address"
                    style={{
                      width: "100%",
                      height: 44,
                      borderWidth: 1,
                      borderColor: palette.border,
                      backgroundColor: palette.background,
                      borderRadius: 12,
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
                      borderRadius: 12,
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
                  borderRadius={23}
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
                    {pairing ? "Pairing…" : "Pair Computer"}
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
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flex: 1 },
  content: {
    paddingHorizontal: 20,
    paddingTop: 16,
    alignItems: "center",
  },
  column: {
    width: "100%",
    maxWidth: 440,
  },
  hero: {
    alignItems: "center",
    marginBottom: 24,
  },
  heroIcon: {
    width: 60,
    height: 60,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  title: {
    fontSize: 26,
    fontWeight: "700",
    letterSpacing: -0.4,
    textAlign: "center",
  },
  subtitle: {
    marginTop: 8,
    fontSize: 15,
    lineHeight: 21,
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
    borderRadius: 16,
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
