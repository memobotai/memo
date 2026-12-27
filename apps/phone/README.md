# Memo Phone

An Expo / React Native phone app for Memo, built with `@assistant-ui/react-native` and Expo Router.

## Run with Expo Go

The app uses only modules included in Expo Go for SDK 58, so no development build is needed.

1. Install **Expo Go** from the App Store or Google Play. Make sure it is the SDK 58 version from `expo.dev/go` if your store still has an older version.
2. Start the dev server:

   ```sh
   pnpm --filter @memo/phone start:go
   ```

3. Open the QR code with Expo Go. On Android, scan it inside Expo Go. On iOS, use the Camera app. The phone and computer must be on the same Wi-Fi network. On a physical iOS device, sign in to Expo Go and the Expo CLI with the same Expo account.
4. If the phone cannot reach your computer on the local network, start with a tunnel: `pnpm --filter @memo/phone exec expo start --go --tunnel`. SDK 58 tunnels need `npx expo login` on the computer first.

The phone needs a reachable Memo gateway. Use your computer's LAN address, such as `http://192.168.1.20:4010`, not `127.0.0.1`. The gateway must listen on the LAN interface or be exposed through an HTTPS tunnel.

## Connect to Memo

Memo needs a connected gateway. If the gateway is offline, unpaired, or later disconnects, the app opens the **Connect to Memo** screen and blocks the chat until the connection works again.

1. Connect the phone or tablet and the computer to the same Wi-Fi network.
2. Start Memo on the computer and open **Memo → Settings → Devices**.
3. Press **New QR code**. Memo shows a QR code with the computer's local network address.
4. In the phone app, tap **Scan QR code** and point the camera at the QR code. Allow camera access when asked.
5. If the camera cannot read the QR code, enter the gateway address and the 8-character code shown under the QR code, then press **Pair**.

`EXPO_PUBLIC_MEMO_GATEWAY_URL` sets the default gateway address for development. The value saved on the phone takes priority. You can also open **Settings** after connecting to change the address, refresh the connection, or unpair the device.
