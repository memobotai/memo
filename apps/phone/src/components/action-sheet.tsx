import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { GlassSurface } from "@/src/components/glass-surface";
import { usePhoneTheme } from "@/src/theme-provider";

export type ActionSheetItem = Readonly<{
  label: string;
  destructive?: boolean;
  disabled?: boolean;
  onPress: () => void;
}>;

export function ActionSheet({
  visible,
  title,
  message,
  actions,
  onClose,
}: Readonly<{
  visible: boolean;
  title?: string;
  message?: string;
  actions: readonly ActionSheetItem[];
  onClose: () => void;
}>) {
  const insets = useSafeAreaInsets();
  const { palette, isDark } = usePhoneTheme();

  const runAction = (action: ActionSheetItem) => {
    if (action.disabled) return;
    onClose();
    action.onPress();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={styles.root}>
        <Pressable
          accessibilityLabel="Close menu"
          style={styles.backdrop}
          onPress={onClose}
        />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, 12) + 6 },
          ]}
        >
          {title || message ? (
            <GlassSurface
              style={styles.header}
              fallbackStyle={[styles.glassBorder, { borderColor: palette.border }]}
            >
              {title ? (
                <Text style={[styles.title, { color: palette.foreground }]}>
                  {title}
                </Text>
              ) : null}
              {message ? (
                <Text
                  style={[styles.message, { color: palette.mutedForeground }]}
                >
                  {message}
                </Text>
              ) : null}
            </GlassSurface>
          ) : null}
          <GlassSurface
            style={styles.group}
            fallbackStyle={[styles.glassBorder, { borderColor: palette.border }]}
          >
            {actions.map((action, index) => (
              <View key={`${index}:${action.label}`}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                  disabled={action.disabled}
                  onPress={() => runAction(action)}
                  style={({ pressed }) => [
                    styles.actionButton,
                    {
                      backgroundColor: pressed
                        ? isDark
                          ? "rgba(255, 255, 255, 0.12)"
                          : "rgba(0, 0, 0, 0.06)"
                        : "transparent",
                      opacity: action.disabled ? 0.4 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.actionLabel,
                      {
                        color: action.destructive
                          ? palette.destructive
                          : palette.brand,
                      },
                    ]}
                  >
                    {action.label}
                  </Text>
                </Pressable>
                {index < actions.length - 1 ? (
                  <View
                    style={[
                      styles.separator,
                      { backgroundColor: palette.border },
                    ]}
                  />
                ) : null}
              </View>
            ))}
          </GlassSurface>
          <GlassSurface
            style={styles.group}
            fallbackStyle={[styles.glassBorder, { borderColor: palette.border }]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel"
              onPress={onClose}
              style={({ pressed }) => [
                styles.actionButton,
                {
                  backgroundColor: pressed
                    ? isDark
                      ? "rgba(255, 255, 255, 0.12)"
                      : "rgba(0, 0, 0, 0.06)"
                    : "transparent",
                },
              ]}
            >
              <Text
                style={[styles.cancelLabel, { color: palette.foreground }]}
              >
                Cancel
              </Text>
            </Pressable>
          </GlassSurface>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0, 0, 0, 0.4)",
  },
  sheet: {
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
    paddingHorizontal: 10,
    gap: 8,
  },
  header: {
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
    alignItems: "center",
    gap: 3,
  },
  title: {
    fontSize: 13,
    fontWeight: "600",
    textAlign: "center",
  },
  message: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
  },
  group: {
    borderRadius: 14,
    overflow: "hidden",
  },
  glassBorder: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  actionButton: {
    minHeight: 56,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  actionLabel: {
    fontSize: 20,
    fontWeight: "400",
  },
  cancelLabel: {
    fontSize: 20,
    fontWeight: "600",
  },
  separator: {
    height: StyleSheet.hairlineWidth,
  },
});
