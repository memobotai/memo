import { router } from "expo-router";
import { ChatThread } from "@/src/app";
import { PhoneRuntimeProvider } from "@/src/hooks/use-app-runtime";

export default function PhoneChatRoute() {
  return (
    <PhoneRuntimeProvider>
      <ChatThread onBack={() => router.back()} />
    </PhoneRuntimeProvider>
  );
}
