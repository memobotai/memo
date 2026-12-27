import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  Cpu,
  KeyRound,
  Link2,
  Link2Off,
  Menu,
  Radio,
  RefreshCw,
  Search,
  Server,
  Settings,
  Smartphone,
  Square,
  X,
} from "lucide-react-native";
import type { AppIconName, AppIconProps } from "./app-icon-types";

const ICONS = {
  sidebarOpen: Menu,
  sidebarClose: X,
  back: ArrowLeft,
  agent: Smartphone,
  chevronDown: ChevronDown,
  search: Search,
  model: Cpu,
  settings: Settings,
  check: Check,
  send: ArrowUp,
  stop: Square,
  server: Server,
  key: KeyRound,
  refresh: RefreshCw,
  link: Link2,
  linkOff: Link2Off,
  smartphone: Smartphone,
  radio: Radio,
} satisfies Record<AppIconName, typeof Menu>;

export function AppIcon({
  name,
  size = 16,
  color,
}: AppIconProps) {
  const IconComponent = ICONS[name];
  return <IconComponent size={size} color={color} />;
}
