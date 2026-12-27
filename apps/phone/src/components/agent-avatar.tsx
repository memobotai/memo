import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { MascotAvatar } from "@/src/components/mascot-avatar";
import type { PhoneAgent } from "@/src/providers/phone-provider";
import type { Palette } from "@/src/theme";

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const NAMED_COLORS: Record<string, string> = {
  red: "#ff0000",
  orange: "#ffa500",
  yellow: "#ffff00",
  green: "#008000",
  blue: "#0000ff",
  purple: "#800080",
  pink: "#ffc0cb",
  gray: "#808080",
  grey: "#808080",
  black: "#000000",
  white: "#ffffff",
  teal: "#008080",
  cyan: "#00ffff",
};

function resolveAgentColor(
  color: string | undefined,
  palette: Palette,
): string {
  const value = color?.trim() ?? "";
  if (HEX_COLOR.test(value)) return value;
  const named = NAMED_COLORS[value.toLowerCase()];
  if (named) return named;
  if (value.includes("var(--brand)") || value.includes("var(--ring)")) {
    return palette.brand;
  }
  if (value.includes("var(--primary)")) return palette.primary;
  return palette.brand;
}

export function AgentAvatar({
  agent,
  palette,
  size = 24,
}: Readonly<{
  agent: Pick<PhoneAgent, "id" | "name" | "avatarUrl" | "color">;
  palette: Palette;
  size?: number;
}>) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const avatarUrl = agent.avatarUrl;

  if (avatarUrl && failedUrl !== avatarUrl) {
    return (
      <Image
        source={{ uri: avatarUrl }}
        onError={() => setFailedUrl(avatarUrl)}
        resizeMode="cover"
        accessibilityLabel={`${agent.name} profile picture`}
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: palette.brandSoft,
        }}
      />
    );
  }

  return (
    <View
      accessibilityLabel={`${agent.name} avatar`}
      style={[styles.mascot, { width: size, height: size }]}
    >
      <MascotAvatar color={resolveAgentColor(agent.color, palette)} size={size} />
    </View>
  );
}

const styles = StyleSheet.create({
  mascot: {
    alignItems: "center",
    justifyContent: "center",
  },
});
