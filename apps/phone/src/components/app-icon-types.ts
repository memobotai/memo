export type AppIconName =
  | "sidebarOpen"
  | "sidebarClose"
  | "back"
  | "agent"
  | "chevronDown"
  | "search"
  | "model"
  | "settings"
  | "check"
  | "send"
  | "stop"
  | "server"
  | "key"
  | "refresh"
  | "link"
  | "linkOff"
  | "smartphone"
  | "radio";

export type AppIconProps = Readonly<{
  name: AppIconName;
  size?: number;
  color: string;
}>;
