import { Stack, Tabs } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { MessageCircle, Settings, Users } from "lucide-react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useColorScheme, useWindowDimensions } from "react-native";
import { PhoneProvider } from "@/src/providers/phone-provider";
import { colors } from "@/src/theme";

export default function RootLayout() {
  const { width } = useWindowDimensions();
  const scheme = useColorScheme();
  const palette = colors[scheme === "dark" ? "dark" : "light"];
  const isPhoneLayout = width < 600;

  return (
    <SafeAreaProvider>
      <PhoneProvider>
        <StatusBar style={scheme === "dark" ? "light" : "dark"} />
        {isPhoneLayout ? (
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: palette.background },
            }}
          >
            <Stack.Screen name="index" />
            <Stack.Screen name="chat" />
            <Stack.Screen name="models" />
            <Stack.Screen name="settings" />
          </Stack>
        ) : (
          <Tabs
            screenOptions={{
              headerShown: false,
              sceneStyle: { backgroundColor: palette.background },
              tabBarStyle: {
                height: 72,
                paddingTop: 8,
                backgroundColor: palette.sidebar,
                borderTopColor: palette.border,
              },
              tabBarActiveTintColor: palette.brand,
              tabBarInactiveTintColor: palette.mutedForeground,
              tabBarLabelStyle: { fontSize: 11, fontWeight: "700" },
            }}
          >
            <Tabs.Screen
              name="index"
              options={{
                title: "Chat",
                tabBarIcon: ({ color, size }) => (
                  <MessageCircle size={size} color={color} />
                ),
              }}
            />
            <Tabs.Screen
              name="chat"
              options={{ href: null }}
            />
            <Tabs.Screen
              name="models"
              options={{
                title: "Models",
                tabBarIcon: ({ color, size }) => (
                  <Users size={size} color={color} />
                ),
              }}
            />
            <Tabs.Screen
              name="settings"
              options={{
                title: "Settings",
                tabBarIcon: ({ color, size }) => (
                  <Settings size={size} color={color} />
                ),
              }}
            />
          </Tabs>
        )}
      </PhoneProvider>
    </SafeAreaProvider>
  );
}
