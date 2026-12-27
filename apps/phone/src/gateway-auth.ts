// Bearer token for the Memo gateway. Priority: a token redeemed through the
// pairing flow (kept in AsyncStorage by the provider), then
// EXPO_PUBLIC_MEMO_GATEWAY_TOKEN for dev builds.
let pairedToken = "";

export const GATEWAY_TOKEN_STORAGE_KEY = "memo.gateway.token";

export function setPairedGatewayToken(token: string) {
  pairedToken = token.trim();
}

export function clearPairedGatewayToken() {
  pairedToken = "";
}

export function gatewayAuthToken(): string {
  return (
    pairedToken || process.env.EXPO_PUBLIC_MEMO_GATEWAY_TOKEN?.trim() || ""
  );
}

export function gatewayAuthHeaders(): Record<string, string> {
  const token = gatewayAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
