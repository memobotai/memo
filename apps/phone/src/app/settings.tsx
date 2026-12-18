import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChevronRight, RefreshCw, Server, Smartphone } from "lucide-react-native";
import { usePhone } from "@/src/providers/phone-provider";
import { colors, displayFont } from "@/src/theme";

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const scheme = useColorScheme();
  const palette = colors[scheme === "dark" ? "dark" : "light"];
  const { gatewayUrl, gatewayStatus, activeAgent, activeModel, refresh } =
    usePhone();

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.background }}
      contentContainerStyle={{
        paddingTop: insets.top + 12,
        paddingHorizontal: 12,
        paddingBottom: insets.bottom + 24,
      }}
    >
      <View style={styles.heading}>
        <Text style={[styles.eyebrow, { color: palette.mutedForeground }]}>
          SYSTEM
        </Text>
        <Text style={[styles.title, { color: palette.foreground, fontFamily: displayFont }]}>Settings</Text>
      </View>

      <Text style={[styles.sectionLabel, { color: palette.mutedForeground }]}>
        CONNECTION
      </Text>
      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.row}>
          <View style={[styles.iconBox, { backgroundColor: palette.bubbleAssistant }]}>
            <Server size={16} color={palette.bubbleUser} />
          </View>
          <View style={styles.rowCopy}>
            <Text style={[styles.rowTitle, { color: palette.foreground }]}>Memo gateway</Text>
            <Text numberOfLines={1} style={[styles.rowDetail, { color: palette.mutedForeground }]}>
              {gatewayUrl}
            </Text>
          </View>
          <View
            style={[
              styles.statusDot,
              {
                backgroundColor:
                  gatewayStatus === "online" ? "#55a67a" : palette.mutedForeground,
              },
            ]}
          />
        </View>
        <Pressable
          onPress={() => void refresh()}
          style={[styles.actionRow, { borderTopColor: palette.border }]}
        >
          <RefreshCw size={16} color={palette.bubbleUser} />
          <Text style={[styles.actionText, { color: palette.foreground }]}>Refresh connection</Text>
          <ChevronRight size={16} color={palette.bubbleUser} />
        </Pressable>
      </View>

      <Text style={[styles.sectionLabel, { color: palette.mutedForeground }]}>ACTIVE SESSION</Text>
      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={[styles.summaryRow, { borderBottomColor: palette.border }]}>
          <View style={[styles.iconBox, { backgroundColor: palette.bubbleAssistant }]}>
            <Smartphone size={16} color={palette.bubbleUser} />
          </View>
          <View style={styles.rowCopy}>
            <Text style={[styles.rowTitle, { color: palette.foreground }]}>Agent</Text>
            <Text style={[styles.rowDetail, { color: palette.mutedForeground }]}>
              {activeAgent.name}
            </Text>
          </View>
        </View>
        <View style={styles.summaryRow}>
          <View style={[styles.iconBox, { backgroundColor: palette.bubbleAssistant }]}>
            <Server size={16} color={palette.bubbleUser} />
          </View>
          <View style={styles.rowCopy}>
            <Text style={[styles.rowTitle, { color: palette.foreground }]}>Model</Text>
            <Text numberOfLines={1} style={[styles.rowDetail, { color: palette.mutedForeground }]}>
              {activeModel}
            </Text>
          </View>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  heading: { paddingHorizontal: 6, paddingBottom: 18 },
  eyebrow: { fontSize: 9, fontWeight: "800", letterSpacing: 1.8 },
  title: { marginTop: 3, fontSize: 26, fontWeight: "500", letterSpacing: -0.3 },
  sectionLabel: {
    marginBottom: 7,
    paddingHorizontal: 6,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1,
  },
  card: {
    borderWidth: 1,
    borderRadius: 12,
    marginBottom: 22,
    overflow: "hidden",
  },
  row: {
    minHeight: 66,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
  },
  iconBox: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
  },
  rowCopy: { flex: 1 },
  rowTitle: { fontSize: 14, fontWeight: "700" },
  rowDetail: { marginTop: 3, fontSize: 11 },
  statusDot: { width: 8, height: 8, borderRadius: 999 },
  actionRow: {
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    borderTopWidth: 1,
    paddingHorizontal: 12,
  },
  actionText: { flex: 1, fontSize: 13, fontWeight: "700" },
  summaryRow: {
    minHeight: 62,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderBottomWidth: 1,
    paddingHorizontal: 12,
  },
});
