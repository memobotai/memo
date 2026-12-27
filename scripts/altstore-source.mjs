import { readFileSync, statSync, writeFileSync } from "node:fs";

const rootPackage = JSON.parse(readFileSync("package.json", "utf8"));
const phoneApp = JSON.parse(readFileSync("apps/phone/app.json", "utf8")).expo;
const version = rootPackage.version;
const tag = `v${version}`;
const ipaPath = process.env.ALTSTORE_IPA_PATH ?? `dist/memo-ios-${tag}.ipa`;
const outputPath = process.env.ALTSTORE_OUTPUT ?? "altstore-source.json";
const date = process.env.ALTSTORE_DATE ?? new Date().toISOString().slice(0, 10);
const size = statSync(ipaPath).size;

const repositoryURL = "https://github.com/memobotai/memo";
const rawBaseURL =
  "https://raw.githubusercontent.com/memobotai/memo/main";
const iconURL = `${rawBaseURL}/apps/phone/assets/icon.png`;
const cameraPlugin = (phoneApp.plugins ?? []).find(
  (plugin) => Array.isArray(plugin) && plugin[0] === "expo-camera",
);
const cameraPermission = Array.isArray(cameraPlugin)
  ? cameraPlugin[1]?.cameraPermission
  : undefined;
const microphonePermission =
  phoneApp.ios?.infoPlist?.NSMicrophoneUsageDescription;
const localNetworkPermission =
  phoneApp.ios?.infoPlist?.NSLocalNetworkUsageDescription;

if (!cameraPermission || !microphonePermission || !localNetworkPermission) {
  throw new Error("Phone app permission descriptions are incomplete.");
}

const buildVersion = phoneApp.ios?.buildNumber ?? version;
const bundleIdentifier = phoneApp.ios?.bundleIdentifier ?? "com.memo.phone";
const minOSVersion = phoneApp.ios?.deploymentTarget ?? "16.4";

const source = {
  name: "Memo",
  identifier: "com.memo.phone.source",
  subtitle: "Memo phone app for iPhone and iPad",
  description:
    "Memo connects to the Memo app on your computer. Chat, use voice mode, and run agents from your phone.",
  iconURL,
  headerURL: iconURL,
  website: repositoryURL,
  tintColor: "#000000",
  nsfw: false,
  featuredApps: [bundleIdentifier],
  apps: [
    {
      name: phoneApp.name ?? "Memo",
      bundleIdentifier,
      developerName: "Memo",
      subtitle: "Your Memo assistant on your phone",
      localizedDescription:
        "Memo connects to the Memo app on your computer. Scan the pairing QR code in Memo on your computer, then chat, use voice mode, and run agents from your phone.",
      iconURL,
      tintColor: "#000000",
      category: "utilities",
      versions: [
        {
          version,
          buildVersion,
          marketingVersion: version,
          date,
          localizedDescription: `Memo ${version} for iPhone and iPad.`,
          downloadURL: `${repositoryURL}/releases/download/${tag}/memo-ios-${tag}.ipa`,
          size,
          minOSVersion,
        },
      ],
      appPermissions: {
        entitlements: [],
        privacy: {
          NSCameraUsageDescription: cameraPermission,
          NSLocalNetworkUsageDescription: localNetworkPermission,
          NSMicrophoneUsageDescription: microphonePermission,
        },
      },
    },
  ],
  news: [],
};

writeFileSync(outputPath, `${JSON.stringify(source, null, 2)}\n`);
console.log(`Wrote ${outputPath} for ${tag}.`);
