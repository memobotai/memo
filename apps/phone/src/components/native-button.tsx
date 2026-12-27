import { Button, Host } from "@expo/ui";
import type { NativeButtonProps } from "./native-button-types";

export function NativeButton({
  children,
  variant = "filled",
  onPress,
  disabled = false,
  testID,
  colorScheme,
  seedColor,
  palette,
  width,
  height: heightProp,
  fullWidth = false,
  paddingHorizontal,
  borderRadius = 12,
  hostStyle,
  backgroundColor,
  borderColor,
}: NativeButtonProps) {
  const height = heightProp ?? 36;
  const pad = paddingHorizontal ?? (variant === "text" ? 8 : 12);
  const fill = backgroundColor ?? palette.brand;
  const buttonStyle = {
    height,
    ...(width != null ? { width } : {}),
    ...(fullWidth ? { width: "100%" as const } : {}),
    paddingHorizontal: pad,
    borderRadius,
    backgroundColor: variant === "filled" ? fill : "transparent",
    ...(variant === "outlined"
      ? { borderWidth: 1, borderColor: borderColor ?? palette.border }
      : {}),
  };

  if (fullWidth) {
    return (
      <Host
        style={[{ height, alignSelf: "stretch" }, hostStyle]}
        colorScheme={colorScheme}
        seedColor={seedColor}
      >
        <Button
          variant={variant}
          onPress={onPress}
          disabled={disabled}
          testID={testID}
          style={buttonStyle}
        >
          {children}
        </Button>
      </Host>
    );
  }

  return (
    <Host
      matchContents
      style={hostStyle}
      colorScheme={colorScheme}
      seedColor={seedColor}
    >
      <Button
        variant={variant}
        onPress={onPress}
        disabled={disabled}
        testID={testID}
        style={buttonStyle}
      >
        {children}
      </Button>
    </Host>
  );
}
