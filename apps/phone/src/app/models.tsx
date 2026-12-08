import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Check, Radio } from "lucide-react-native";
import { usePhone } from "@/src/providers/phone-provider";
import { colors } from "@/src/theme";

export default function ModelsScreen() {
  const insets = useSafeAreaInsets();
  const scheme = useColorScheme();
  const palette = colors[scheme === "dark" ? "dark" : "light"];
  const { models, activeModel, selectModel } = usePhone();

  return (
    <View
      style={[
        styles.screen,
        { paddingTop: insets.top + 12, backgroundColor: palette.background },
      ]}
    >
      <View style={styles.heading}>
        <Text style={[styles.eyebrow, { color: palette.mutedForeground }]}>
          PROVIDER
        </Text>
        <Text style={[styles.title, { color: palette.foreground }]}>Models</Text>
      </View>
      <FlatList
        data={models}
        keyExtractor={(item) => item}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => {
          const selected = item === activeModel;
          return (
            <Pressable
              onPress={() => selectModel(item)}
              style={[
                styles.modelRow,
                {
                  backgroundColor: palette.card,
                  borderColor: selected ? palette.brand : palette.border,
                },
              ]}
            >
              <View style={[styles.providerIcon, { backgroundColor: palette.muted }]}>
                <Radio size={16} color={palette.brand} />
              </View>
              <View style={styles.modelCopy}>
                <Text style={[styles.modelName, { color: palette.foreground }]}>
                  {item}
                </Text>
                <Text style={[styles.modelMeta, { color: palette.mutedForeground }]}>
                  Available model
                </Text>
              </View>
              {selected ? <Check size={18} color={palette.brand} /> : null}
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  heading: { paddingHorizontal: 18, paddingBottom: 14 },
  eyebrow: { fontSize: 9, fontWeight: "800", letterSpacing: 1.8 },
  title: { marginTop: 3, fontSize: 24, fontWeight: "700" },
  list: { paddingHorizontal: 12, paddingBottom: 24, gap: 8 },
  modelRow: {
    minHeight: 68,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
  },
  providerIcon: {
    width: 38,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
  },
  modelCopy: { flex: 1 },
  modelName: { fontSize: 14, fontWeight: "700" },
  modelMeta: { marginTop: 3, fontSize: 11 },
});
