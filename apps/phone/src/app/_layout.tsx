import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StyleSheet, Text, View } from "react-native";
import { PhonePreferencesProvider } from "@/src/providers/phone-preferences";
import { PhoneProvider, usePhone } from "@/src/providers/phone-provider";
import { nativeStackScreenOptions } from "@/src/theme";
import {
  PhoneThemeProvider,
  usePhoneTheme,
} from "@/src/theme-provider";
import { ThreadControlsProvider } from "@/src/thread-controls";

export const unstable_settings = {
  initialRouteName: "index",
};

function RootNavigator() {
  const { palette, isDark, nativeScheme } = usePhoneTheme();
  const { hydrated, connected } = usePhone();

  if (!hydrated) {
    return (
      <View style={[styles.loading, { backgroundColor: palette.background }]}>
        <Text style={[styles.loadingText, { color: palette.mutedForeground }]}>
          Connecting…
        </Text>
      </View>
    );
  }

  return (
    <>
      <StatusBar style={isDark ? "light" : "dark"} />
      <ThreadControlsProvider>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: palette.background },
          }}
        >
          <Stack.Protected guard={!connected} redirectTo="/">
            <Stack.Screen name="connect" options={{ headerShown: false }} />
          </Stack.Protected>
          <Stack.Protected guard={connected} redirectTo="/connect">
            <Stack.Screen
              name="index"
              options={{
                ...nativeStackScreenOptions(palette, nativeScheme),
                title: "Agents",
              }}
            />
            <Stack.Screen
              name="chat"
              options={{
                ...nativeStackScreenOptions(palette, nativeScheme),
                title: "Chat",
              }}
            />
            <Stack.Screen
              name="history"
              options={{
                ...nativeStackScreenOptions(palette, nativeScheme),
                title: "Chat History",
              }}
            />
            <Stack.Screen
              name="agent"
              options={{
                ...nativeStackScreenOptions(palette, nativeScheme),
                title: "Agent",
              }}
            />
            <Stack.Screen
              name="mcp-servers"
              options={{
                ...nativeStackScreenOptions(palette, nativeScheme),
                title: "MCP Servers",
              }}
            />
            <Stack.Screen
              name="mcp-server"
              options={{
                ...nativeStackScreenOptions(palette, nativeScheme),
                title: "MCP Server",
              }}
            />
            <Stack.Screen
              name="connections"
              options={{
                ...nativeStackScreenOptions(palette, nativeScheme),
                title: "App Connections",
              }}
            />
            <Stack.Screen
              name="runtimes"
              options={{
                ...nativeStackScreenOptions(palette, nativeScheme),
                title: "AI Agents",
              }}
            />
            <Stack.Screen
              name="settings"
              options={{
                ...nativeStackScreenOptions(palette, nativeScheme),
                title: "Settings",
              }}
            />
            <Stack.Screen
              name="add-computer"
              options={{
                ...nativeStackScreenOptions(palette, nativeScheme),
                title: "Add Computer",
              }}
            />
          </Stack.Protected>
        </Stack>
      </ThreadControlsProvider>
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <PhoneThemeProvider>
        <PhonePreferencesProvider>
          <PhoneProvider>
            <RootNavigator />
          </PhoneProvider>
        </PhonePreferencesProvider>
      </PhoneThemeProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingText: {
    fontSize: 15,
  },
});
