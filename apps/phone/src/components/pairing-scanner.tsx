import {
  CameraView,
  useCameraPermissions,
  type BarcodeScanningResult,
} from "expo-camera";
import { QrCode, X } from "lucide-react-native";
import { useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { hapticImpact } from "../haptics";
import { usePhoneTheme } from "../theme-provider";

export type PairingScannerProps = Readonly<{
  visible: boolean;
  onClose: () => void;
  onScanned: (value: string) => void;
}>;

export function PairingScanner({
  visible,
  onClose,
  onScanned,
}: PairingScannerProps) {
  const { palette } = usePhoneTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [failed, setFailed] = useState(false);
  const scanLock = useRef(false);

  const close = () => {
    scanLock.current = false;
    setScanned(false);
    setFailed(false);
    onClose();
  };

  const handleBarcodeScanned = ({ data }: BarcodeScanningResult) => {
    if (scanLock.current || !data) return;
    scanLock.current = true;
    hapticImpact();
    setScanned(true);
    onScanned(data);
  };

  const cameraReady = Boolean(permission?.granted) && !failed;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={close}
    >
      <View
        style={[styles.root, { backgroundColor: palette.background }]}
      >
        {cameraReady ? (
          <>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={scanned ? undefined : handleBarcodeScanned}
              onMountError={() => setFailed(true)}
            />
            <SafeAreaView
              style={styles.overlay}
              edges={["top", "bottom"]}
            >
              <View style={styles.topBar}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close scanner"
                  hitSlop={10}
                  onPress={close}
                  style={styles.closeButton}
                >
                  <X size={22} color="#ffffff" strokeWidth={2.4} />
                </Pressable>
                <Text style={styles.scanTitle}>Scan QR Code</Text>
                <View style={styles.closeButton} />
              </View>

              <View style={styles.center}>
                <View style={styles.frame} />
                <Text style={styles.scanHint}>
                  Point your camera at the QR code on your computer.
                </Text>
              </View>

              <View style={styles.footer}>
                {scanned ? (
                  <ActivityIndicator color="#ffffff" />
                ) : null}
              </View>
            </SafeAreaView>
          </>
        ) : (
          <SafeAreaView
            style={[
              styles.permissionRoot,
              { backgroundColor: palette.background },
            ]}
            edges={["top", "bottom"]}
          >
            <View style={styles.permissionHeader}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close scanner"
                hitSlop={10}
                onPress={close}
                style={styles.permissionClose}
              >
                <X size={24} color={palette.foreground} strokeWidth={2.2} />
              </Pressable>
            </View>
            <View style={styles.permissionContent}>
              {!permission ? (
                <ActivityIndicator color={palette.brand} />
              ) : (
                <>
                  <View
                    style={[
                      styles.permissionIcon,
                      { backgroundColor: palette.brandSoft },
                    ]}
                  >
                    <QrCode size={32} color={palette.brand} strokeWidth={2} />
                  </View>
                  <Text
                    style={[
                      styles.permissionTitle,
                      { color: palette.foreground },
                    ]}
                  >
                    {failed ? "Can’t start camera" : "Camera access needed"}
                  </Text>
                  <Text
                    style={[
                      styles.permissionText,
                      { color: palette.mutedForeground },
                    ]}
                  >
                    {failed
                      ? "Close the scanner and try again, or enter the pairing code manually."
                      : permission.granted
                        ? "Allow camera access to scan the QR code on your computer."
                        : "Memo uses the camera only to scan the pairing QR code on your computer."}
                  </Text>
                  {failed && permission.granted ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        scanLock.current = false;
                        setScanned(false);
                        setFailed(false);
                      }}
                      style={({ pressed }) => [
                        styles.permissionButton,
                        {
                          backgroundColor: palette.brand,
                          opacity: pressed ? 0.8 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.permissionButtonText,
                          { color: palette.brandForeground },
                        ]}
                      >
                        Try Again
                      </Text>
                    </Pressable>
                  ) : !permission.granted ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        if (permission.canAskAgain) {
                          void requestPermission();
                        } else {
                          void Linking.openSettings();
                        }
                      }}
                      style={({ pressed }) => [
                        styles.permissionButton,
                        {
                          backgroundColor: palette.brand,
                          opacity: pressed ? 0.8 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.permissionButtonText,
                          { color: palette.brandForeground },
                        ]}
                      >
                        {permission.canAskAgain ? "Continue" : "Open Settings"}
                      </Text>
                    </Pressable>
                  ) : null}
                </>
              )}
            </View>
          </SafeAreaView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  overlay: {
    flex: 1,
    justifyContent: "space-between",
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  closeButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  scanTitle: {
    color: "#ffffff",
    fontSize: 17,
    fontWeight: "600",
  },
  center: {
    alignItems: "center",
    paddingHorizontal: 32,
  },
  frame: {
    width: 240,
    height: 240,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.9)",
  },
  scanHint: {
    marginTop: 20,
    color: "#ffffff",
    fontSize: 15,
    lineHeight: 21,
    textAlign: "center",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  footer: {
    height: 56,
    alignItems: "center",
    justifyContent: "center",
  },
  permissionRoot: {
    flex: 1,
  },
  permissionHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingTop: 4,
  },
  permissionClose: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  permissionContent: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    paddingBottom: 60,
  },
  permissionIcon: {
    width: 68,
    height: 68,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 18,
  },
  permissionTitle: {
    fontSize: 24,
    fontWeight: "700",
    letterSpacing: -0.4,
    textAlign: "center",
  },
  permissionText: {
    marginTop: 8,
    fontSize: 15,
    lineHeight: 21,
    textAlign: "center",
  },
  permissionButton: {
    marginTop: 24,
    minWidth: 200,
    height: 50,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  permissionButtonText: {
    fontSize: 17,
    fontWeight: "600",
  },
});
