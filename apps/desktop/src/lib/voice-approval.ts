const APPROVE_PATTERN =
  /^(?:(?:yes|yeah|yep|yup)[,\s]+)?(?:please\s+)?(?:i\s+)?(?:approve|approved|approval|allow|allowed|go ahead|okay|ok|sure|do it|continue|proceed|please do|permission granted)\b/;

const DENY_PATTERN =
  /^(?:no|nope|nah|deny|denied|reject|rejected|decline|declined|cancel|stop|don't|do not|not now|never mind|i\s+(?:don't|do not)\s+(?:approve|allow))\b/;

export function parseApprovalPhrase(text: string): boolean | null {
  const segments = text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .split(/[.!?;\n]+/)
    .map((segment) => segment.replace(/^[\s,]+|[\s,]+$/g, ""))
    .filter(Boolean);
  for (const segment of segments) {
    if (DENY_PATTERN.test(segment)) return false;
    if (APPROVE_PATTERN.test(segment)) return true;
    if (/^(?:yes|yeah|yep|yup)$/.test(segment)) return true;
  }
  return null;
}

export function isInjectedVoiceNotice(text: string): boolean {
  const normalized = text.toLowerCase();
  return (
    normalized.includes("system notice:") ||
    normalized.includes("the memo agent is waiting for the user's approval") ||
    normalized.includes("the memo agent finished the task") ||
    normalized.includes("ask the user clearly") ||
    normalized.includes("approve or deny") ||
    normalized.includes("call resolve_approval") ||
    normalized.includes("approved true or false")
  );
}

export const APPROVAL_QUESTION =
  "Memo wants to run an action on your computer for this task. Say approve or deny.";

export function approvalPromptNotice(): string {
  return `System notice: The Memo agent is waiting for the user's approval to act on the computer. Ask the user clearly: "${APPROVAL_QUESTION}" Then wait for the answer. When the user answers, call resolve_approval with approved true or false. Do not call any other tool yet.`;
}

export function agentResultNotice(task: string, reply: string): string {
  return `System notice: The Memo agent finished the task.\nTask: ${task}\nResult:\n${reply}\nTell the user the result briefly in speech. Do not call any tools for this notice.`;
}
