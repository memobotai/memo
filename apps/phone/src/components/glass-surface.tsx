import { BlurView } from "expo-blur";
import { GlassView } from "expo-glass-effect";
import { useEffect, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Platform,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from "react-native";
import { supportsLiquidGlass } from "@/src/theme";
import { usePhoneTheme } from "@/src/theme-provider";

export type GlassSurfaceProps = Omit<ViewProps, "style"> &
  Readonly<{
    children?: ReactNode;
    style?: StyleProp<ViewStyle>;
    fallbackStyle?: StyleProp<ViewStyle>;
    glassEffectStyle?: "regular" | "clear";
    isInteractive?: boolean;
    fallbackColor?: string;
  }>;

/**
 * Uses native iOS 26 Liquid Glass when it is available, a system material on
 * older iOS versions, and a solid surface everywhere else. The native glass
 * keeps the system style and follows the app's light or dark appearance.
 */
export function GlassSurface({
  children,
  style,
  fallbackStyle,
  glassEffectStyle = "regular",
  isInteractive = false,
  fallbackColor,
  ...rest
}: GlassSurfaceProps) {
  const { palette, isDark, nativeScheme } = usePhoneTheme();
  const [liquidGlass] = useState(supportsLiquidGlass);
  const [reduceTransparency, setReduceTransparency] = useState(false);

  useEffect(() => {
    if (Platform.OS !== "ios") return;
    let mounted = true;
    void AccessibilityInfo.isReduceTransparencyEnabled()
      .then((enabled) => {
        if (mounted) setReduceTransparency(enabled);
      })
      .catch(() => {
        // Keep the system material when the setting cannot be read.
      });
    const subscription = AccessibilityInfo.addEventListener(
      "reduceTransparencyChanged",
      setReduceTransparency,
    );
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  if (liquidGlass && !reduceTransparency) {
    return (
      <GlassView
        {...rest}
        glassEffectStyle={glassEffectStyle}
        isInteractive={isInteractive}
        colorScheme={nativeScheme}
        style={style}
      >
        {children}
      </GlassView>
    );
  }

  if (Platform.OS === "ios" && !reduceTransparency) {
    return (
      <BlurView
        {...rest}
        tint={isDark ? "systemMaterialDark" : "systemMaterialLight"}
        intensity={80}
        style={[style, fallbackStyle]}
      >
        {children}
      </BlurView>
    );
  }

  return (
    <View
      {...rest}
      style={[
        style,
        fallbackStyle,
        { backgroundColor: fallbackColor ?? palette.card },
      ]}
    >
      {children}
    </View>
  );
}
