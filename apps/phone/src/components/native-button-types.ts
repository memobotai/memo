import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import type { Palette } from "@/src/theme";

export type NativeButtonVariant = "filled" | "outlined" | "text";

export type NativeButtonProps = Readonly<{
  children: ReactNode;
  variant?: NativeButtonVariant;
  onPress?: () => void;
  disabled?: boolean;
  testID?: string;
  colorScheme: "light" | "dark";
  seedColor: string;
  palette: Palette;
  width?: number;
  height?: number;
  fullWidth?: boolean;
  paddingHorizontal?: number;
  borderRadius?: number;
  hostStyle?: StyleProp<ViewStyle>;
  backgroundColor?: string;
  contentColor?: string;
  borderColor?: string;
}>;
