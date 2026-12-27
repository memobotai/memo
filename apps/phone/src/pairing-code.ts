/**
 * Pairing input handling adapted from copy/packages/phone-protocol/src/pairing-code.ts.
 * Memo gateway codes are 8 symbols from PAIRING_ALPHABET and are shown as ABCD-EFGH.
 */
export const PAIRING_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const PAIRING_CODE_LENGTH = 8;

export type PairingInputProblem = "emailCode" | "oldCode" | "notACode";

export type PairingInput =
  | { kind: "code"; code: string; address?: string }
  | { kind: "wrong"; problem: PairingInputProblem }
  | { kind: "empty" };

const PROBLEM_TEXT: Record<PairingInputProblem, string> = {
  emailCode:
    "That is a sign-in code from an email. Pairing needs an 8-character code like ABCD-EFGH.",
  oldCode:
    "That is an old 6-digit code. Pairing needs an 8-character code like ABCD-EFGH.",
  notACode:
    "That is not a pairing code. Pairing needs an 8-character code like ABCD-EFGH.",
};

export function pairingInputProblemText(problem: PairingInputProblem) {
  return PROBLEM_TEXT[problem];
}

export function normalizePairingCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function formatPairingCode(code: string): string {
  return normalizePairingCode(code).match(/.{1,4}/g)?.join("-") ?? code;
}

function fromLink(raw: string): { code: string; address?: string } | null {
  const codeMatch = /[?&#](?:code|token)=([^&#]+)/i.exec(raw);
  if (!codeMatch) return null;
  const code = decodeURIComponent(codeMatch[1]);
  const addressMatch = /[?&#]address=([^&#]+)/i.exec(raw);
  if (addressMatch) {
    return { code, address: decodeURIComponent(addressMatch[1]) };
  }
  try {
    const url = new URL(raw);
    if (url.protocol === "http:" || url.protocol === "https:") {
      return { code, address: `${url.protocol}//${url.host}` };
    }
  } catch {
    // Not a URL; keep the code alone.
  }
  return { code };
}

/** Reads a typed code or a pairing link that carries the code and gateway address. */
export function readPairingInput(raw: string): PairingInput {
  let value = raw.trim();
  if (!value) return { kind: "empty" };

  let address: string | undefined;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    const carried = fromLink(value);
    if (!carried) return { kind: "wrong", problem: "notACode" };
    value = carried.code.trim();
    address = carried.address;
  }

  const digits = value.replace(/[\s-]/g, "");
  if (/^\d{8}$/.test(digits)) return { kind: "wrong", problem: "emailCode" };
  if (/^\d{6}$/.test(digits)) return { kind: "wrong", problem: "oldCode" };

  const code = normalizePairingCode(value);
  if (
    code.length !== PAIRING_CODE_LENGTH ||
    [...code].some((symbol) => !PAIRING_CODE_ALPHABET.includes(symbol))
  ) {
    return { kind: "wrong", problem: "notACode" };
  }
  return address
    ? { kind: "code", code, address }
    : { kind: "code", code };
}
