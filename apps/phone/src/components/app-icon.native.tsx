import { Icon } from "@expo/ui";
import type { AppIconProps, AppIconName } from "./app-icon-types";

const ICONS = {
  sidebarOpen: Icon.select({
    ios: "line.3.horizontal",
    android: import("@expo/material-symbols/menu.xml"),
  }),
  sidebarClose: Icon.select({
    ios: "xmark",
    android: import("@expo/material-symbols/left_panel_close.xml"),
  }),
  back: Icon.select({
    ios: "chevron.left",
    android: import("@expo/material-symbols/arrow_back.xml"),
  }),
  agent: Icon.select({
    ios: "person.crop.square",
    android: import("@expo/material-symbols/account_circle.xml"),
  }),
  chevronDown: Icon.select({
    ios: "chevron.down",
    android: import("@expo/material-symbols/keyboard_arrow_down.xml"),
  }),
  search: Icon.select({
    ios: "magnifyingglass",
    android: import("@expo/material-symbols/search.xml"),
  }),
  model: Icon.select({
    ios: "cpu",
    android: import("@expo/material-symbols/memory.xml"),
  }),
  settings: Icon.select({
    ios: "gearshape",
    android: import("@expo/material-symbols/settings.xml"),
  }),
  check: Icon.select({
    ios: "checkmark",
    android: import("@expo/material-symbols/check.xml"),
  }),
  send: Icon.select({
    ios: "arrow.up",
    android: import("@expo/material-symbols/arrow_upward.xml"),
  }),
  stop: Icon.select({
    ios: "stop.fill",
    android: import("@expo/material-symbols/stop.xml"),
  }),
  server: Icon.select({
    ios: "server.rack",
    android: import("@expo/material-symbols/dns.xml"),
  }),
  key: Icon.select({
    ios: "key.fill",
    android: import("@expo/material-symbols/key.xml"),
  }),
  refresh: Icon.select({
    ios: "arrow.clockwise",
    android: import("@expo/material-symbols/refresh.xml"),
  }),
  link: Icon.select({
    ios: "link",
    android: import("@expo/material-symbols/link.xml"),
  }),
  linkOff: Icon.select({
    ios: "xmark.circle",
    android: import("@expo/material-symbols/link_off.xml"),
  }),
  smartphone: Icon.select({
    ios: "iphone",
    android: import("@expo/material-symbols/devices.xml"),
  }),
  radio: Icon.select({
    ios: "circle",
    android: import("@expo/material-symbols/radio_button_checked.xml"),
  }),
} satisfies Record<AppIconName, ReturnType<typeof Icon.select>>;

export function AppIcon({
  name,
  size = 16,
  color,
}: AppIconProps) {
  return <Icon name={ICONS[name]} size={size} color={color} />;
}
