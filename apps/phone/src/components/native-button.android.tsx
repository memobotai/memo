import { Host } from "@expo/ui";
import { Button, Shape } from "@expo/ui/jetpack-compose";
import {
  border,
  fillMaxWidth,
  height as heightModifier,
  testID as testIDModifier,
  width as widthModifier,
  type ModifierConfig,
} from "@expo/ui/jetpack-compose/modifiers";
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
  contentColor,
  borderColor,
}: NativeButtonProps) {
  const height = heightProp ?? 36;
  const pad = paddingHorizontal ?? (variant === "text" ? 8 : 12);
  const containerColor =
    variant === "filled" ? backgroundColor ?? palette.brand : "transparent";
  const resolvedContentColor =
    contentColor ??
    (variant === "filled" ? palette.brandForeground : palette.foreground);

  const shape = Shape.RoundedCorner({
    cornerRadii: {
      topStart: borderRadius,
      topEnd: borderRadius,
      bottomStart: borderRadius,
      bottomEnd: borderRadius,
    },
  });
  const modifiers: ModifierConfig[] = [];
  if (fullWidth) modifiers.push(fillMaxWidth());
  else if (width != null) modifiers.push(widthModifier(width));
  modifiers.push(heightModifier(height));
  if (variant === "outlined") {
    modifiers.push(border(1, borderColor ?? palette.border));
  }
  if (testID) modifiers.push(testIDModifier(testID));

  const button = (
    <Button
      onClick={disabled ? undefined : onPress}
      enabled={!disabled}
      shape={shape}
      colors={{
        containerColor,
        contentColor: resolvedContentColor,
        disabledContainerColor:
          variant === "filled" && disabled ? palette.muted : containerColor,
        disabledContentColor: palette.mutedForeground,
      }}
      contentPadding={{ start: pad, end: pad, top: 0, bottom: 0 }}
      modifiers={modifiers}
    >
      {children}
    </Button>
  );

  if (fullWidth) {
    return (
      <Host
        style={[{ height, alignSelf: "stretch" }, hostStyle]}
        colorScheme={colorScheme}
        seedColor={seedColor}
      >
        {button}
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
      {button}
    </Host>
  );
}
